import { useMemo, useState } from 'react';
import { ArrowRightLeft, ChevronDown, ChevronRight, CircleCheckBig, Plus, TriangleAlert } from 'lucide-react';
import { ConsumptionPanel, ExecutionSummary, MaterialActions, OperationsPanel } from '../components/ProductionPanels';
import { Badge, Btn, Card, DataTable, Field, inputClass, Notice, PageTitle, Stat, SubTabs } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, getStatusStyle } from '../data/initialErpData';
import { WorkOrder } from '../types/erp';
import {
  buildLotTreesForWorkOrder,
  buildWorkOrderWipMatrix,
  getWorkOrderClosureReadiness,
  getWorkOrderCompletionStats,
  isOpenWorkOrder,
  LotTreeNode,
  PartMatrixRow,
} from '../utils/lotEngine';

const SECTIONS = [
  { id: 'production', label: 'Production' },
  { id: 'units', label: 'Where the units are' },
  { id: 'lots', label: 'Lots' },
  { id: 'close', label: 'Close and history' },
] as const;
type Section = (typeof SECTIONS)[number]['id'];

/** The name of a place in the work order: before the start, in an operation, or finished. */
const placeName = (wo: WorkOrder, seq: number) =>
  seq === 0 ? 'Waiting to start' : seq === 9999 ? 'Finished goods' : wo.routing.find((r) => r.seqNo === seq)?.opName || `Operation ${seq}`;

export function MesPipelinePage() {
  const { user } = useAuth();
  const { state, view, show, openMesForWorkOrder, openMoveModal, setIsNewOrderModalOpen, closeWorkOrder, reconciliationAudit, openOrderDetails, canOpen, can } = useErp();

  const wanted = view.id || state.selectedWoId;
  const ofYear = state.workOrders.filter((w) => w.fy === state.selectedFy);
  const wo = state.workOrders.find((w) => w.woNumber === wanted) || ofYear[0] || state.workOrders[0];
  const section = SECTIONS.find((s) => s.id === view.section)?.id || 'production';

  const figures = useMemo(
    () =>
      wo && {
        stats: getWorkOrderCompletionStats(wo, state.jobLots, state.items),
        parts: buildWorkOrderWipMatrix(wo, state.jobLots, state.items),
        lots: buildLotTreesForWorkOrder(wo, state.jobLots, state.operations),
        closing: getWorkOrderClosureReadiness(wo, state.jobLots, state.items),
        history: state.lotTransactions.filter((t) => t.woNo === wo.woNumber),
      },
    [wo, state.jobLots, state.items, state.operations, state.lotTransactions]
  );

  const newButton = can('manage_production') && (
    <Btn tone="primary" className="px-4 sm:text-sm" onClick={() => setIsNewOrderModalOpen(true)}><Plus className="w-4 h-4" /> New Work Order</Btn>
  );
  const title = (
    <PageTitle title="Work orders" note="A work order makes one product in one batch. Record here what is done in each operation, and the material that is used.">
      {newButton}
    </PageTitle>
  );
  if (!wo || !figures) {
    return (
      <div className="space-y-5">
        {title}
        <Card><p className="text-sm text-slate-700">There is no work order yet. It is released in the customer order, under Production Schedule, after the plan is approved.</p></Card>
      </div>
    );
  }

  const { stats, parts, lots, closing, history } = figures;
  const itemName = (code: string) => state.items.find((i) => i.code === code)?.name || code;
  const order = state.customerOrders.find((o) => o.orderId === wo.orderId);
  const wrong = reconciliationAudit.identities.filter((x) => x.woNo === wo.woNumber && !x.isValid);
  const canMove = can('record_production') && isOpenWorkOrder(wo);
  const openSection = (id: Section) => show({ tab: 'mes', id: wo.woNumber, section: id });
  const option = (w: WorkOrder) => (
    <option key={w.woNumber} value={w.woNumber}>
      {w.woNumber}: {w.customer}, {formatQty(w.requiredQty, w.uom)} {itemName(w.productCode)}
    </option>
  );
  const others = state.workOrders.filter((w) => w.fy !== state.selectedFy);

  const places: Array<{ key: string; name: string; note?: string; qty: (p: PartMatrixRow) => number; rework?: (p: PartMatrixRow) => number }> = [
    { key: 'free', name: placeName(wo, 0), qty: (p) => p.freeQty },
    ...wo.routing.map((s) => ({
      key: String(s.seqNo),
      name: `${s.seqNo}. ${s.opName}`,
      note: `${state.machines.find((m) => m.id === s.workCentre)?.name || s.workCentre}, ${s.cycleTimePerPcSec} s per unit, ${s.manpowerCount || 1} ${(s.manpowerCount || 1) === 1 ? 'worker' : 'workers'}`,
      qty: (p: PartMatrixRow) => p.wipByOp[s.seqNo] || 0,
      rework: (p: PartMatrixRow) => p.reworkByOp[s.seqNo] || 0,
    })),
    { key: 'done', name: placeName(wo, 9999), qty: (p) => p.deliveredQty },
    { key: 'scrap', name: 'Rejected', qty: (p) => p.scrapQty },
    { key: 'returned', name: 'Returned to the store', qty: (p) => p.returnedQty },
  ];

  return (
    <div className="space-y-5">
      {title}

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Work order" className="flex-1 basis-72 max-w-3xl">
          <select id="wo-wip-select" value={wo.woNumber} onChange={(e) => openMesForWorkOrder(e.target.value)} className={`${inputClass} font-semibold`}>
            {ofYear.length > 0 && <optgroup label={state.selectedFy}>{ofYear.map(option)}</optgroup>}
            {others.length > 0 && <optgroup label="Other years">{others.map(option)}</optgroup>}
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          {order && canOpen('orders') && <Btn onClick={() => openOrderDetails(order.orderId, 'schedule')}>Open order {order.orderId}</Btn>}
          {canMove && <Btn onClick={() => openMoveModal(wo.woNumber)}><ArrowRightLeft className="w-4 h-4" /> Move units</Btn>}
        </div>
      </div>

      <dl className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs [&_dt]:text-slate-600 [&_dd]:font-semibold [&>div]:flex [&>div]:gap-1.5">
        <div><dt>Status</dt><dd className={`border rounded-md px-2 ${getStatusStyle(wo.status)}`}>{wo.status}</dd></div>
        <div><dt>Product</dt><dd>{itemName(wo.productCode)}</dd></div>
        <div><dt>Batch</dt><dd>{wo.batchNumber}</dd></div>
        {wo.soRef && wo.soRef !== wo.orderId && <div><dt>Reference</dt><dd>{wo.soRef}</dd></div>}
        <div><dt>Created</dt><dd>{formatDateDDMMMYYYY(wo.createdAt)}</dd></div>
        <div><dt>Supervisor</dt><dd>{wo.supervisor}</dd></div>
      </dl>

      <section className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3" aria-label="Units of this work order">
        <Stat label="Needed" value={`${formatQty(wo.requiredQty, wo.uom)} ${wo.uom}`} />
        <Stat label="Waiting to start" value={formatQty(stats.freeQty, wo.uom)} onClick={() => openSection('units')} />
        <Stat label="In work" value={formatQty(stats.wipQty, wo.uom)} note={`Worth ${formatINR(stats.wipValueInr)}`} onClick={() => openSection('units')} />
        <Stat label="Finished" value={formatQty(stats.completedQty, wo.uom)} note={`${stats.completionPct}% of the needed quantity`} tone="text-emerald-700" onClick={() => openSection('units')} />
        <Stat label="Rejected" value={formatQty(stats.scrapQty, wo.uom)} tone={stats.scrapQty > 0 ? 'text-rose-700' : undefined} onClick={() => openSection('close')} />
        <Stat
          label="Unit count"
          value={
            <span className="inline-flex items-center gap-1.5">
              {wrong.length === 0 ? <CircleCheckBig className="w-5 h-5 text-emerald-700" /> : <TriangleAlert className="w-5 h-5 text-rose-700" />}
              {wrong.length === 0 ? 'Correct' : 'Wrong'}
            </span>
          }
          note="All units together must give what was started"
        />
      </section>
      {wrong.map((x) => (
        <Notice key={x.rootLotId} tone="error">
          <strong>{itemName(x.itemCode)}, lot {x.rootLotId}:</strong> {formatQty(x.accountedTotal, x.uom)} of {formatQty(x.originalQty, x.uom)} {x.uom} are found. Check the last moves of this work order under Close and history.
        </Notice>
      ))}

      <SubTabs label="Parts of the work order" items={SECTIONS} value={section} onChange={openSection} />

      {section === 'production' && (
        <div className="space-y-5">
          <OperationsPanel key={wo.woNumber} wo={wo} />
          {order && isOpenWorkOrder(wo) && <MaterialActions key={`m-${wo.woNumber}`} order={order} wo={wo} />}
          {order && <ConsumptionPanel order={order} />}
          {order ? (
            <div className="space-y-3">
              <h3 className="text-base font-bold text-slate-900">The whole order {order.orderId}: actual and plan</h3>
              <ExecutionSummary order={order} />
            </div>
          ) : (
            <Notice action={canOpen('materials') ? <Btn onClick={() => show({ tab: 'materials' })}>Open Stock &amp; Wastage</Btn> : undefined}>
              This work order has no customer order. Enter its material and wastage on the page Stock &amp; Wastage.
            </Notice>
          )}
        </div>
      )}

      {section === 'units' && (
        <Card title="Where the units are now">
          <DataTable
            rows={places}
            rowKey={(p) => p.key}
            empty=""
            columns={[
              { label: 'Place', render: (p) => <><strong>{p.name}</strong>{p.note && <span className="block font-normal text-slate-600">{p.note}</span>}</> },
              ...parts.map((part) => ({
                label: `${part.itemName} (${part.uom})`,
                num: true,
                render: (p: (typeof places)[number]) => {
                  const qty = p.qty(part);
                  const rework = p.rework?.(part) || 0;
                  return qty > 0 ? <strong>{formatQty(qty, part.uom)}{rework > 0 && <span className="block font-normal text-amber-900">{formatQty(rework, part.uom)} for rework</span>}</strong> : <span className="text-slate-600">0</span>;
                },
              })),
            ]}
            footer={
              <tr>
                <td className="py-2.5 px-2.5">Total</td>
                {parts.map((p) => (
                  <td key={p.itemCode} data-label={p.itemName} className={`py-2.5 px-2.5 text-right tabular-nums ${p.reconciles ? '' : 'text-rose-700'}`}>
                    {formatQty(p.rowTotal, p.uom)} of {formatQty(p.requiredQty, p.uom)}
                  </td>
                ))}
              </tr>
            }
          />
        </Card>
      )}

      {section === 'lots' && (
        <Card title={`Lots of ${wo.woNumber}`} note="When only a part of a lot moves on, those units get a lot number of their own. It is shown below the lot they came from.">
          {lots.length === 0 && <p className="text-sm text-slate-700">This work order has no lots.</p>}
          {lots.map((node) => (
            <LotRow key={node.lot.lotId} node={node} depth={0} itemName={itemName} onMove={canMove ? (lotId) => openMoveModal(wo.woNumber, lotId) : undefined} />
          ))}
        </Card>
      )}

      {section === 'close' && (
        <>
          <ClosingCard key={wo.woNumber} wo={wo} closing={closing} approver={user?.displayName || ''} canClose={can('manage_production')} onClose={(name) => closeWorkOrder(wo.woNumber, name)} />
          <Card title={`Moves of this work order (${history.length})`} note="Moves are never changed or deleted.">
            <DataTable
              rows={history}
              rowKey={(t) => t.txnId}
              empty="Nothing was moved yet."
              columns={[
                { label: 'From and to', render: (t) => <><strong>{placeName(wo, t.fromOp)} → {t.toOp === 0 ? 'Store' : placeName(wo, t.toOp)}</strong><span className="block font-normal text-slate-600">{itemName(t.itemCode)}, {t.lotId}</span></> },
                { label: 'Moved', num: true, render: (t) => `${formatQty(t.qtyMoved, t.uom)} ${t.uom}` },
                { label: 'OK', num: true, render: (t) => formatQty(t.qtyOk, t.uom) },
                { label: 'Rejected', num: true, render: (t) => <span className={t.qtyRejected > 0 ? 'font-bold text-rose-700' : ''}>{formatQty(t.qtyRejected, t.uom)}</span> },
                { label: 'Rework', num: true, render: (t) => formatQty(t.qtyRework, t.uom) },
                { label: 'Time', render: (t) => `${t.actualCycleSec} s per unit, ${t.actualSetupMin} min setup, ${t.manpowerActual || 1} ${(t.manpowerActual || 1) === 1 ? 'worker' : 'workers'}` },
                { label: 'By', render: (t) => <span>{t.operator}<span className="block text-slate-600 whitespace-nowrap">{formatDateDDMMMYYYY(t.txnDate)}</span></span> },
                { label: 'Entry', render: (t) => <span>{t.peCode}{t.remarks && <span className="block text-slate-600">{t.remarks}</span>}</span> },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}

function LotRow({ node, depth, itemName, onMove }: { node: LotTreeNode; depth: number; itemName: (code: string) => string; onMove?: (lotId: string) => void }) {
  const [open, setOpen] = useState(true);
  const { lot, children, nodeActiveQty } = node;
  const q = (n: number) => `${formatQty(n, lot.uom)} ${lot.uom}`;
  const facts = [
    `Started with ${q(lot.initialQty)}`,
    lot.deliveredQty > 0 && `finished ${q(lot.deliveredQty)}`,
    lot.scrapQty > 0 && `rejected ${q(lot.scrapQty)}`,
    lot.returnedQty > 0 && `returned ${q(lot.returnedQty)}`,
  ].filter(Boolean);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-slate-200 px-3 py-2 text-xs" style={{ marginLeft: `min(${depth * 1.25}rem, 20%)` }}>
        {children.length > 0 && (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Lots made from ${lot.lotId}`} className="inline-flex min-w-9 min-h-9 -ml-1.5 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer">
            {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        )}
        <div className="min-w-0 flex-1 basis-40 sm:basis-56">
          <p><strong>{itemName(lot.itemCode)}</strong> <span className="whitespace-nowrap text-slate-600">{lot.lotId}</span></p>
          <p className="text-slate-600">{facts.join(', ')}</p>
        </div>
        <p className="tabular-nums"><strong>{q(nodeActiveQty)}</strong> now in: {lot.currentOpSeq === 0 ? 'Waiting to start' : node.opLabel.replace(/^.* · /, '')}</p>
        {lot.status === 'Rework' && <Badge className="bg-amber-50 text-amber-900 border-amber-300">Rework</Badge>}
        {onMove && nodeActiveQty > 0 && <Btn onClick={() => onMove(lot.lotId)}><ArrowRightLeft className="w-3.5 h-3.5" /> Move units</Btn>}
      </div>
      {open && children.map((c) => <LotRow key={c.lot.lotId} node={c} depth={depth + 1} itemName={itemName} onMove={onMove} />)}
    </div>
  );
}

function ClosingCard({
  wo,
  closing,
  approver,
  canClose,
  onClose,
}: {
  wo: WorkOrder;
  closing: ReturnType<typeof getWorkOrderClosureReadiness>;
  approver: string;
  canClose: boolean;
  onClose: (approvedBy: string) => { ok: boolean };
}) {
  const [name, setName] = useState(approver);
  return (
    <Card title="Close the work order" note="It can be closed when every unit is finished, rejected or returned.">
      <DataTable
        rows={closing.partChecks}
        rowKey={(p) => p.itemCode}
        empty=""
        columns={[
          { label: 'Product or part', render: (p) => <strong>{p.itemName}</strong> },
          { label: 'Needed', num: true, render: (p) => `${formatQty(p.requiredQty, p.uom)} ${p.uom}` },
          { label: 'Finished', num: true, render: (p) => formatQty(p.completedQty, p.uom) },
          { label: 'Rejected', num: true, render: (p) => formatQty(p.rejectedQty, p.uom) },
          { label: 'Returned', num: true, render: (p) => formatQty(p.returnedQty, p.uom) },
          {
            label: 'Result',
            render: (p) =>
              p.shortQty === 0 ? (
                <span className="inline-flex items-center gap-1 text-emerald-800"><CircleCheckBig className="w-4 h-4" /> Complete</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-900"><TriangleAlert className="w-4 h-4" /> {formatQty(p.shortQty, p.uom)} {p.uom} still open</span>
              ),
          },
        ]}
      />
      {wo.status === 'Cancelled' ? (
        <p className="text-sm text-slate-700">Cancelled with its customer order. Nothing more can be recorded.</p>
      ) : wo.status === 'Closed' ? (
        <p className="text-sm text-slate-700">Closed on <strong>{formatDateDDMMMYYYY(wo.closedAt || '')}</strong>, approved by <strong>{wo.approvedBy || wo.supervisor}</strong>.</p>
      ) : !closing.canClose ? (
        <p className="text-sm text-slate-700">
          Not ready yet: {closing.shortParts.map((p) => `${formatQty(p.shortQty, p.uom)} ${p.uom} of ${p.itemName}`).join(', ')} still open.
        </p>
      ) : (
        canClose && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); onClose(name); }}>
            <Field label="Approved by" required className="w-64">
              <input id="close-approver" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} required />
            </Field>
            <Btn type="submit" tone="success">Approve &amp; Close Work Order</Btn>
          </form>
        )
      )}
    </Card>
  );
}
