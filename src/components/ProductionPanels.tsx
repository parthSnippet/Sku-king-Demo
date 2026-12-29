import React, { useState } from 'react';
import { CircleCheckBig, TriangleAlert } from 'lucide-react';
import { WASTAGE_REASONS } from '../actions/production';
import { useErp } from '../context/ErpContext';
import { formatINR, formatNum, formatQty, formatSignedINR, getStatusStyle } from '../data/initialErpData';
import { CustomerOrder, WorkOrder } from '../types/erp';
import { buildEstimatedVsActualComparison, computeEstimateSummary } from '../utils/estimationEngine';
import { calculateOrderCostBreakdown } from '../utils/costingEngine';
import {
  getMaterialFlow,
  getMaterialPositions,
  getOperationProgress,
  getOrderEstimate,
  getOrderProgress,
  getOrderWorkOrders,
  isReleasedForProduction,
  MaterialPosition,
  qtyNeedingProduction,
  round2,
} from '../utils/orderProgress';
import { ActionForm, Badge, Btn, Card, DataTable, Notice, Stat } from './ui';

const STEP_STYLE: Record<string, string> = {
  Completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'In Progress': 'bg-blue-50 text-blue-800 border-blue-200',
  Ready: 'bg-amber-50 text-amber-800 border-amber-200',
  Waiting: 'bg-slate-100 text-slate-700 border-slate-200',
};

/** A zero that a phone leaves out, to keep the cards short. */
const orZero = (v: number, text: React.ReactNode) => (v ? text : <span className="phone-hide text-slate-600">{text}</span>);

/** Planned against actual figures of a running order. */
export function ExecutionSummary({ order }: { order: CustomerOrder }) {
  const { state } = useErp();
  const p = getOrderProgress(state, order);
  const b = calculateOrderCostBreakdown(order, state);
  const est = getOrderEstimate(state, order.orderId);
  const plan = est ? computeEstimateSummary(est, order, state) : null;
  const materials = getMaterialPositions(state, order);
  const plannedMaterial = materials.reduce((s, m) => s + m.plannedIssueQty * m.unitCost, 0);
  const actualMaterial = materials.reduce((s, m) => s + m.netIssuedValue, 0);
  const pct = p.targetQty > 0 ? Math.min(100, Math.floor((p.producedQty / p.targetQty) * 100)) : 0;
  const n = (v: number) => v.toLocaleString('en-IN');
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
      <Stat label="Planned quantity" value={n(p.targetQty)} />
      <Stat label="Produced" value={n(p.producedQty)} note={`${pct}% complete`} />
      <Stat label="Accepted" value={n(p.acceptedQty)} tone="text-emerald-700" />
      <Stat label="Rejected" value={n(round2(p.rejectedQty + p.processRejectedQty))} tone="text-rose-700" />
      <Stat label="Rework pending" value={n(p.reworkPendingQty)} />
      <Stat label="Remaining" value={n(p.remainingQty)} />
      <Stat label="Material issued" value={formatINR(actualMaterial)} note={`Plan ${formatINR(plannedMaterial)}`} />
      <Stat label="Labour hours" value={n(b.labourHours)} note={`Plan ${n(plan?.totalLabourHours || 0)}`} />
      <Stat label="Machine hours" value={n(b.machineHours)} note={`Plan ${n(plan?.totalMachineHours || 0)}`} />
      <Stat label="Wastage" value={formatINR(b.wastageCost)} note={`Plan ${formatINR(plan?.wastageCost || 0)}`} />
      <Stat label="Actual cost" value={formatINR(b.totalActualOrderCost)} note={`Plan ${formatINR(b.estimatedTotalCost)}`} />
      <Stat label="Waiting for quality check" value={n(p.awaitingQcQty)} note={p.onHoldQty > 0 ? `${n(p.onHoldQty)} on hold` : undefined} />
    </div>
  );
}

/** Work orders of an order, with their release. */
export function WorkOrderPanel({ order }: { order: CustomerOrder }) {
  const { state, createWorkOrderForOrder, openMesForWorkOrder, can, canOpen } = useErp();
  const wos = getOrderWorkOrders(state, order);
  const released = isReleasedForProduction(state, order);
  const open = getOrderProgress(state, order).products.filter((p) => qtyNeedingProduction(p) > 0);
  return (
    <Card step="release" title="Work orders" note={released ? undefined : 'A work order can be released once the cost estimate is approved.'}>
      <DataTable
        rows={wos}
        rowKey={(w) => w.woNumber}
        empty="No work order released yet."
        onRowClick={canOpen('mes') ? (w) => openMesForWorkOrder(w.woNumber) : undefined}
        columns={[
          { label: 'Work order', render: (w) => <strong className="text-blue-800">{w.woNumber}</strong> },
          { label: 'Batch', render: (w) => w.batchNumber },
          { label: 'Product', render: (w) => state.items.find((i) => i.code === w.productCode)?.name || w.productCode },
          { label: 'Machine', render: (w) => state.machines.find((m) => m.id === w.machineId)?.name || w.machineId || '-' },
          { label: 'Status', render: (w) => <Badge className={getStatusStyle(w.status)}>{w.status}</Badge> },
          { label: 'Quantity', num: true, render: (w) => `${formatQty(w.requiredQty, w.uom)} ${w.uom}` },
        ]}
      />
      {open.length > 0 && can('manage_production') && (
        <ActionForm
          fields={(v) => {
            const p = open.find((x) => x.productCode === v.productCode) || open[0];
            return [
              { name: 'productCode', label: 'Product', type: 'select', options: open.map((x) => ({ value: x.productCode, label: x.productName })) },
              { name: 'qty', label: `Batch quantity (${p.uom})`, type: 'number', value: qtyNeedingProduction(p), required: true, hint: 'Lower it to split the order into batches' },
              { name: 'machineId', label: 'Main machine', type: 'select', options: [{ value: '', label: 'From the plan' }, ...state.machines.map((m) => ({ value: m.id, label: `${m.name} (${m.status})` }))] },
            ];
          }}
          submitLabel="Release to production"
          disabledReason={released ? undefined : 'The cost estimate is not approved yet.'}
          onSubmit={(v) => createWorkOrderForOrder(order.orderId, { productCode: v.productCode, qty: Number(v.qty), machineId: v.machineId || undefined })}
        />
      )}
    </Card>
  );
}

/** Operations of one work order, with the progress entry for supervisors. */
export function OperationsPanel({ wo }: { wo: WorkOrder }) {
  const { state, recordOperationProgress, updateWorkOrderStatus, can } = useErp();
  const ops = getOperationProgress(state, wo);
  const est = wo.orderId ? getOrderEstimate(state, wo.orderId) : undefined;
  const ready = ops.filter((o) => o.availableQty > 0);
  const running = !['Closed', 'Cancelled'].includes(wo.status);
  const q = (v: number) => formatQty(v, wo.uom);
  const plan = (seq: number) => {
    const m = est?.machines.find((x) => x.opSeq === seq && (!x.parentCode || x.parentCode === wo.productCode));
    return m ? round2(m.plannedHours + m.setupMinutes / 60 + m.downtimeHours) : undefined;
  };
  return (
    <Card
      step="progress resume"
      title={`Operations of ${wo.woNumber}`}
      note={`Batch ${wo.batchNumber}. A quantity can move on only after the operation before it is done.`}
      action={
        running && can('manage_production') ? (
          <Btn onClick={() => updateWorkOrderStatus(wo.woNumber, wo.status === 'On Hold' ? 'In Progress' : 'On Hold')}>
            {wo.status === 'On Hold' ? 'Resume' : 'Put on hold'}
          </Btn>
        ) : undefined
      }
    >
      {running && can('record_production') && ready.length > 0 && (
        <ActionForm
          fields={(v) => {
            const op = ready.find((o) => String(o.step.seqNo) === v.opSeq) || ready[0];
            const left = Math.max(0, op.availableQty - (Number(v.rejectedQty) || 0) - (Number(v.reworkQty) || 0));
            return [
              { name: 'opSeq', label: 'Operation', type: 'select', options: ready.map((o) => ({ value: String(o.step.seqNo), label: `${o.step.seqNo}. ${o.step.opName} (${q(o.availableQty)} ready)` })), wide: true },
              { name: 'okQty', label: 'Completed OK', type: 'number', value: round2(left), required: true },
              { name: 'rejectedQty', label: 'Rejected', type: 'number', value: 0 },
              { name: 'reworkQty', label: 'Rework', type: 'number', value: 0 },
              { name: 'operator', label: 'Operator', type: 'select', options: state.employees.filter((e) => e.status === 'Active').map((e) => e.name) },
              { name: 'remarks', label: 'Remarks', wide: true },
            ];
          }}
          submitLabel="Save progress"
          disabledReason={wo.status === 'On Hold' ? 'The work order is on hold.' : undefined}
          onSubmit={(v) =>
            recordOperationProgress({
              woNumber: wo.woNumber, opSeq: Number(v.opSeq), okQty: Number(v.okQty), rejectedQty: Number(v.rejectedQty), reworkQty: Number(v.reworkQty), operator: v.operator, remarks: v.remarks,
            })
          }
        />
      )}
      <DataTable
        rows={ops}
        rowKey={(o) => String(o.step.seqNo)}
        empty="This work order has no operations."
        columns={[
          {
            label: 'Operation',
            render: (o) => (
              <>
                <strong>{o.step.seqNo}. {o.step.opName}</strong>
                <span className="block text-slate-600">{[state.machines.find((m) => m.id === o.step.workCentre)?.name || o.step.workCentre, o.step.manpowerRole].filter(Boolean).join(', ')}</span>
              </>
            ),
          },
          {
            label: 'Status',
            render: (o) => {
              const status = running || o.status === 'Completed' ? o.status : o.okQty + o.rejectedQty > 0 ? 'Partly recorded' : 'Not recorded';
              return <Badge className={STEP_STYLE[status]}>{status}</Badge>;
            },
          },
          { label: 'Planned', num: true, render: (o) => q(o.plannedQty) },
          { label: 'Ready now', num: true, render: (o) => (o.availableQty > 0 ? <strong>{q(o.availableQty)}</strong> : '0') },
          { label: 'Completed', num: true, render: (o) => q(o.okQty) },
          { label: 'Rejected', num: true, render: (o) => orZero(o.rejectedQty, <span className={o.rejectedQty > 0 ? 'font-bold text-rose-700' : ''}>{q(o.rejectedQty)}</span>) },
          { label: 'Rework', num: true, render: (o) => orZero(o.reworkQty, q(o.reworkQty)) },
          {
            label: 'Hours',
            num: true,
            render: (o) => {
              const hours = o.machineHours || o.labourHours || 0;
              const planned = plan(o.step.seqNo);
              return orZero(hours + (planned || 0), <>{formatNum(hours)}{planned !== undefined && <span className="block text-slate-600">plan {formatNum(planned)}</span>}</>);
            },
          },
          { label: 'Labour cost', num: true, render: (o) => orZero(o.labourCost, formatINR(o.labourCost)) },
          { label: 'Machine cost', num: true, render: (o) => orZero(o.machineCost, formatINR(o.machineCost)) },
          { label: 'Employees', render: (o) => orZero(o.employees.length, o.employees.join(', ') || '-') },
        ]}
      />
    </Card>
  );
}

const qtyText = (m: MaterialPosition, v: number) => formatQty(v, m.uom);

/** Planned, issued, used, wasted and returned quantity of every material. */
export function ConsumptionPanel({ order }: { order: CustomerOrder }) {
  const { state } = useErp();
  const rows = getMaterialPositions(state, order);
  return (
    <Card title="Material consumption" note="Remaining is material that is issued but not used, wasted or returned yet.">
      <DataTable
        rows={rows}
        rowKey={(m) => m.itemCode}
        empty="This order has no materials."
        columns={[
          { label: 'Material', render: (m) => <><strong>{m.itemName}</strong><span className="block text-slate-600">{m.itemCode} ({m.uom})</span></> },
          { label: 'Planned net', num: true, render: (m) => qtyText(m, m.plannedNetQty) },
          { label: 'Planned wastage', num: true, render: (m) => qtyText(m, m.plannedWastageQty) },
          { label: 'Approved issue', num: true, render: (m) => qtyText(m, m.plannedIssueQty) },
          { label: 'Issued', num: true, render: (m) => qtyText(m, m.issuedQty) },
          { label: 'Used', num: true, render: (m) => qtyText(m, m.usedQty) },
          { label: 'Wastage', num: true, render: (m) => <span className={m.wastageQty > m.plannedWastageQty ? 'text-rose-700 font-bold' : ''}>{qtyText(m, m.wastageQty)}</span> },
          { label: 'Returned', num: true, render: (m) => qtyText(m, m.returnedQty) },
          { label: 'Remaining', num: true, render: (m) => qtyText(m, m.onFloorQty) },
          { label: 'Cost variance', num: true, render: (m) => (m.issuedQty > 0 ? <span className={m.costVariance > 0 ? 'text-rose-700' : ''}>{formatSignedINR(m.costVariance)}</span> : '-') },
        ]}
      />
      {rows
        .filter((m) => m.netIssuedQty > m.plannedIssueQty + 0.0005 || m.wastageQty > m.plannedWastageQty + 0.0005)
        .map((m) => (
          <Notice key={m.itemCode} tone="error">
            <strong>{m.itemName}:</strong>{' '}
            {[
              m.netIssuedQty > m.plannedIssueQty + 0.0005 && `issued ${qtyText(m, round2(m.netIssuedQty - m.plannedIssueQty))} ${m.uom} more than approved`,
              m.wastageQty > m.plannedWastageQty + 0.0005 && `wastage is ${qtyText(m, round2(m.wastageQty - m.plannedWastageQty))} ${m.uom} above plan`,
            ].filter(Boolean).join(', ')}
            .
          </Notice>
        ))}
    </Card>
  );
}

/** Issue, use, waste and return material on one work order. */
export function MaterialActions({ order, wo }: { order: CustomerOrder; wo: WorkOrder }) {
  const { state, issueMaterial, issuePlannedMaterials, returnMaterial, logMaterialUsage, can } = useErp();
  // Once all material is given out, its use is the next thing to enter.
  const [chosen, setMode] = useState<'issue' | 'usage' | 'return' | null>(null);
  if (!can('manage_inventory') && !can('manage_production')) return null;
  const plan = getOrderEstimate(state, order.orderId);
  const released = isReleasedForProduction(state, order);
  const ownCodes = new Set((plan?.materials || order.bomSnapshot).filter((m) => !m.parentCode || m.parentCode === wo.productCode).map((m) => m.childItemCode));
  const materials = getMaterialPositions(state, order).filter((m) => ownCodes.has(m.itemCode));
  const floor = (code: string) => getMaterialFlow(state, code, { woNumbers: new Set([wo.woNumber]) }).onFloorQty;
  const onFloor = materials.filter((m) => floor(m.itemCode) > 0);
  const toIssue = materials.filter((m) => m.balanceToIssue > 0);
  const mode = chosen || (onFloor.length > 0 && toIssue.length === 0 ? 'usage' : 'issue');
  const shown = mode === 'issue' ? materials : onFloor;
  const closed = ['Closed', 'Cancelled'].includes(wo.status);
  return (
    <Card
      step="issue floor"
      title={`Material entries on ${wo.woNumber}`}
      action={
        <span className="flex flex-wrap gap-1.5">
          {(['issue', 'usage', 'return'] as const).map((m) => (
            <Btn key={m} tone={mode === m ? 'primary' : 'plain'} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === 'issue' ? 'Issue' : m === 'usage' ? 'Use and wastage' : 'Return'}
            </Btn>
          ))}
        </span>
      }
    >
      {closed ? (
        <p className="text-sm text-slate-700">This work order is {wo.status.toLowerCase()}.</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-slate-700">{toIssue.length === materials.length ? 'No material was given to this work order yet. Issue it first.' : 'No material of this work order is left in production.'}</p>
      ) : !chosen && mode === 'issue' && toIssue.length === 0 ? (
        <p className="text-sm text-slate-700">All material is given out and accounted for. Select Issue if more is needed.</p>
      ) : (
        <>
          {mode === 'issue' && toIssue.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3 border-b border-slate-100">
              <Btn tone="primary" onClick={() => issuePlannedMaterials(wo.woNumber)} disabled={!released}>
                Issue all planned material
              </Btn>
              <span className="text-xs text-slate-700">{toIssue.length} {toIssue.length === 1 ? 'material' : 'materials'} at once, as planned. Or give out a single one:</span>
            </div>
          )}
          <ActionForm
            key={mode}
            columns="sm:grid-cols-3 lg:grid-cols-4"
            submitTone={mode === 'issue' && toIssue.length > 0 ? 'plain' : 'primary'}
            submitLabel={mode === 'issue' ? 'Issue material' : mode === 'usage' ? 'Save use and wastage' : 'Return to store'}
            disabledReason={!released && mode === 'issue' ? 'The plan of this order is not approved.' : undefined}
            fields={(v) => {
              const m = shown.find((x) => x.itemCode === v.itemCode) || shown[0];
              const held = floor(m.itemCode);
              const select = { name: 'itemCode', label: 'Material', type: 'select' as const, options: shown.map((x) => ({ value: x.itemCode, label: x.itemName })) };
              if (mode === 'issue') {
                return [
                  select,
                  { name: 'qty', label: `Quantity (${m.uom})`, type: 'number', value: round2(Math.min(m.balanceToIssue, m.availableForOrder)), required: true, hint: `Left in plan ${qtyText(m, m.balanceToIssue)}, available ${qtyText(m, m.availableForOrder)}` },
                  { name: 'reason', label: 'Reason', hint: 'Required above the approved quantity', required: Number(v.qty) > m.balanceToIssue },
                ];
              }
              if (mode === 'return') {
                return [
                  select,
                  { name: 'qty', label: `Quantity (${m.uom})`, type: 'number', value: held, required: true, hint: `In production ${qtyText(m, held)}` },
                  { name: 'reason', label: 'Reason', value: 'Unused material' },
                ];
              }
              const waste = Number(v.wastageQty) || 0;
              return [
                select,
                { name: 'usedQty', label: `Used (${m.uom})`, type: 'number', value: round2(Math.max(0, held - waste)), required: true, hint: `In production ${qtyText(m, held)}` },
                { name: 'wastageQty', label: `Wastage (${m.uom})`, type: 'number', value: 0 },
                { name: 'reason', label: 'Wastage reason', type: 'select', options: [{ value: '', label: 'Select a reason' }, ...WASTAGE_REASONS.map((r) => ({ value: r, label: r }))], required: waste > 0 },
                { name: 'recoverableQty', label: 'Of which recoverable scrap', type: 'number', value: 0 },
                { name: 'scrapValue', label: 'Scrap value (₹)', type: 'number', value: 0 },
                { name: 'opCode', label: 'Operation', type: 'select', options: wo.routing.map((r) => ({ value: r.opCode, label: r.opName })) },
                { name: 'remarks', label: 'Remarks' },
              ];
            }}
            onSubmit={(v) => {
              if (mode === 'issue') return issueMaterial({ woNumber: wo.woNumber, itemCode: v.itemCode, qty: Number(v.qty), reason: v.reason });
              if (mode === 'return') return returnMaterial({ woNumber: wo.woNumber, itemCode: v.itemCode, qty: Number(v.qty), reason: v.reason });
              return logMaterialUsage({
                woNumber: wo.woNumber, itemCode: v.itemCode, usedQty: Number(v.usedQty), wastageQty: Number(v.wastageQty), reason: (v.reason || undefined) as (typeof WASTAGE_REASONS)[number] | undefined,
                recoverableQty: Number(v.recoverableQty), scrapValue: Number(v.scrapValue), opCode: v.opCode, remarks: v.remarks,
              });
            }}
          />
        </>
      )}
    </Card>
  );
}

export function EstimatedVsActual({ order }: { order: CustomerOrder }) {
  const { state } = useErp();
  const est = getOrderEstimate(state, order.orderId);
  if (!est) return <p className="text-sm text-slate-700">This order has no estimate, so there is nothing to compare.</p>;
  return <VarianceCard order={order} comparison={buildEstimatedVsActualComparison(order, computeEstimateSummary(est, order, state), calculateOrderCostBreakdown(order, state), state)} />;
}

/** Estimated and actual cost side by side, with a warning for whatever went over. */
export function VarianceCard({ order, comparison: { rows, alerts } }: { order: CustomerOrder; comparison: ReturnType<typeof buildEstimatedVsActualComparison> }) {
  const spent = rows.some((r) => r.actual !== 0);
  const finished = ['Delivered', 'Closed', 'Cancelled'].includes(order.status);
  return (
    <Card
      title="Estimated against actual cost"
      note={`Variance is actual less estimated. ${!spent ? 'Nothing is spent yet.' : finished ? 'With a plus the order cost more than planned.' : 'The order is still running, so a minus can also be a cost that is not entered yet.'}`}
    >
      {alerts.map((a, i) => (
        <Notice key={i} tone={a.level === 'error' ? 'error' : 'warn'}><strong>{a.title}:</strong> {a.detail}</Notice>
      ))}
      <DataTable
        rows={rows}
        rowKey={(r) => r.category}
        empty="No figures yet."
        columns={[
          { label: 'Cost', render: (r) => (r.category === 'Total' ? <strong>Total</strong> : r.category) },
          { label: 'Estimated', num: true, render: (r) => formatINR(r.estimated) },
          { label: 'Actual', num: true, render: (r) => formatINR(r.actual) },
          { label: 'Variance', num: true, render: (r) => (spent ? formatSignedINR(r.variance) : '-') },
          { label: 'Variance %', num: true, render: (r) => (spent ? `${r.variancePct > 0 ? '+' : ''}${round2(r.variancePct)}%` : '-') },
          {
            label: 'Result',
            render: (r) =>
              r.variance > 0 ? (
                <span className="inline-flex items-center gap-1 font-semibold text-rose-700"><TriangleAlert className="w-4 h-4" /> Over the estimate</span>
              ) : r.actual === 0 && !finished ? (
                <span className="text-slate-600">Nothing spent yet</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-emerald-800"><CircleCheckBig className="w-4 h-4" /> Within the estimate{finished ? '' : ' so far'}</span>
              ),
          },
        ]}
      />
    </Card>
  );
}
