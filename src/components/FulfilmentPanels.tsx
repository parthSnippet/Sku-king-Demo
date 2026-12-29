import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatNum, formatRate } from '../data/initialErpData';
import { CustomerOrder, QcTemplateParam, QualityInspection } from '../types/erp';
import { getOrderProgress, getOrderWorkOrders, orderLines, round2 } from '../utils/orderProgress';
import { ActionForm, Badge, Btn, Card, DataTable, inputClass, ReasonButton, RecordId } from './ui';

const itemName = (order: CustomerOrder, code: string) => orderLines(order).find((l) => l.productCode === code)?.productName || code;
const isOpen = (order: CustomerOrder) => !['Closed', 'Cancelled'].includes(order.status);

/** A measured value decides the check by itself when the template has limits. */
function limitResult(p: QcTemplateParam, actual: string): boolean | null {
  if (p.min === undefined && p.max === undefined) return null;
  const v = Number(actual);
  if (actual.trim() === '' || !Number.isFinite(v)) return null;
  return (p.min === undefined || v >= p.min) && (p.max === undefined || v <= p.max);
}

export function QualityPanel({ order }: { order: CustomerOrder }) {
  const { state, recordQualityInspection, decideHeldBatch, reverseEntry, can } = useErp();
  const progress = getOrderProgress(state, order).products;
  const [checks, setChecks] = useState<Record<string, { actual: string; passed: boolean }>>({});
  const waiting = progress.flatMap((p) => [
    ...(p.awaitingQcQty > 0 ? [{ key: `${p.productCode}|Production`, p, source: 'Production' as const, qty: p.awaitingQcQty }] : []),
    ...(p.reworkPendingQty > 0 ? [{ key: `${p.productCode}|Rework`, p, source: 'Rework' as const, qty: p.reworkPendingQty }] : []),
  ]);
  const rows = state.qualityInspections.filter((q) => q.orderId === order.orderId);
  const templatesFor = (code: string) => {
    const own = state.qcTemplates.filter((t) => t.productCode === code);
    return own.length > 0 ? own : state.qcTemplates.filter((t) => t.productCode === '*');
  };

  return (
    <>
      <Card title="Record inspection" note="Only approved units enter finished goods. Failed or held batches stay out until a manager releases them.">
        {waiting.length === 0 ? (
          <p className="text-sm text-slate-700">No finished units are waiting for inspection.</p>
        ) : !can('manage_qc') ? (
          <p className="text-sm text-slate-700">{waiting.map((w) => `${w.qty} ${w.p.uom} of ${w.p.productName}`).join(', ')} waiting for the quality inspector.</p>
        ) : (
          <ActionForm
            submitLabel="Save inspection"
            fields={(v) => {
              const w = waiting.find((x) => x.key === v.batch) || waiting[0];
              const inspected = Number(v.inspectedQty) || 0;
              const bad = (Number(v.rejectedQty) || 0) + (Number(v.reworkQty) || 0);
              return [
                { name: 'batch', label: 'Batch', type: 'select', options: waiting.map((x) => ({ value: x.key, label: `${x.p.productName}, ${x.source === 'Rework' ? 'after rework' : 'new'} (${formatNum(x.qty)})` })) },
                { name: 'template', label: 'Check list', type: 'select', options: templatesFor(w.p.productCode).map((t) => ({ value: t.id, label: t.name })) },
                { name: 'inspectedQty', label: `Inspected (${w.p.uom})`, type: 'number', value: w.qty, required: true },
                { name: 'acceptedQty', label: 'Accepted', type: 'number', value: round2(Math.max(0, inspected - bad)), required: true },
                { name: 'rejectedQty', label: 'Rejected', type: 'number', value: 0 },
                { name: 'reworkQty', label: 'Rework', type: 'number', value: 0 },
                { name: 'defectCategory', label: 'Defect', required: bad > 0, placeholder: bad > 0 ? 'Required' : 'None' },
                { name: 'status', label: 'Decision', type: 'select', options: ['Approved', 'On Hold', 'Conditionally Approved', 'Rework Required', 'Rejected'] },
                { name: 'inspector', label: 'Inspector', type: 'select', options: state.employees.filter((e) => e.status === 'Active').map((e) => e.name) },
                { name: 'remarks', label: 'Remarks', wide: true },
              ];
            }}
            onSubmit={(v) => {
              const w = waiting.find((x) => x.key === v.batch) || waiting[0];
              const tpl = state.qcTemplates.find((t) => t.id === v.template);
              const res = recordQualityInspection({
                orderId: order.orderId,
                woNumber: getOrderWorkOrders(state, order).find((x) => x.productCode === w.p.productCode)?.woNumber || '',
                itemCode: w.p.productCode,
                inspectedQty: Number(v.inspectedQty),
                acceptedQty: Number(v.acceptedQty),
                rejectedQty: Number(v.rejectedQty),
                reworkQty: Number(v.reworkQty),
                defectCategory: v.defectCategory,
                status: v.status as QualityInspection['status'],
                inspector: v.inspector,
                remarks: v.remarks,
                source: w.source,
                checklist: (tpl?.params || []).map((p) => {
                  const c = checks[`${tpl!.id}|${p.parameter}`];
                  const actual = c?.actual || '';
                  return { parameter: p.parameter, specification: p.specification, actual, passed: limitResult(p, actual) ?? c?.passed ?? false };
                }),
              });
              if (res.ok) setChecks({});
              return res;
            }}
          >
            {(v) => {
              const tpl = state.qcTemplates.find((t) => t.id === v.template);
              if (!tpl) return <p className="text-sm text-amber-900">No check list for this product. Add one in Products & Setup.</p>;
              return (
                <DataTable
                  rows={tpl.params.map((p) => {
                    const key = `${tpl.id}|${p.parameter}`;
                    const c = checks[key] || { actual: '', passed: false };
                    const auto = limitResult(p, c.actual);
                    const passed = auto ?? c.passed;
                    return { p, key, c, auto, passed, checked: c.actual.trim() !== '' || passed };
                  })}
                  rowKey={(r) => r.key}
                  empty="This check list has no points."
                  columns={[
                    { label: 'Point to check', render: ({ p }) => <strong>{p.parameter}</strong> },
                    { label: 'Required', render: ({ p }) => p.specification || [[p.min !== undefined && `min ${p.min}`, p.max !== undefined && `max ${p.max}`].filter(Boolean).join(', '), p.unit].filter(Boolean).join(' ') },
                    {
                      label: 'Actual',
                      render: ({ p, key, c }) => <input aria-label={`Actual ${p.parameter}`} className={inputClass} required value={c.actual} onChange={(e) => setChecks((x) => ({ ...x, [key]: { ...c, actual: e.target.value } }))} />,
                    },
                    {
                      label: 'Result',
                      render: ({ key, c, auto, passed, checked }) => (
                        <label className={`inline-flex min-h-9 items-center gap-2 font-semibold ${!checked ? 'text-slate-600' : passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                          <input type="checkbox" checked={passed} disabled={auto !== null} onChange={(e) => setChecks((x) => ({ ...x, [key]: { ...c, passed: e.target.checked } }))} />
                          {!checked ? 'Not checked' : passed ? 'Pass' : 'Fail'}
                        </label>
                      ),
                    },
                  ]}
                />
              );
            }}
          </ActionForm>
        )}
      </Card>
      <Card title="Inspections" step="held">
        <DataTable
          rows={rows}
          rowKey={(q) => q.id}
          empty="No inspection recorded yet."
          columns={[
            { label: 'Inspection', render: (q) => <RecordId id={q.id} date={formatDateDDMMMYYYY(q.date)}>{q.inspector}{q.source === 'Rework' && ', after rework'}</RecordId> },
            { label: 'Product and batch', render: (q) => <>{itemName(order, q.itemCode)}{q.batchNo && <span className="block text-slate-600">{q.batchNo}</span>}</> },
            { label: 'Decision', render: (q) => <><Badge>{q.reversed ? 'Reversed' : q.status}</Badge>{q.releasedBy && <span className="block text-slate-600 mt-0.5">{q.releasedBy}: {q.releaseRemarks}</span>}</> },
            { label: 'Inspected', num: true, render: (q) => formatNum(q.inspectedQty) },
            { label: 'Accepted', num: true, render: (q) => formatNum(q.acceptedQty) },
            { label: 'Rejected', num: true, render: (q) => formatNum(q.rejectedQty) },
            { label: 'Rework', num: true, render: (q) => formatNum(q.reworkQty) },
            {
              label: 'Checks and remarks',
              render: (q) => (
                <span className="block sm:min-w-36">
                  {q.checklist.map((c) => (
                    <span key={c.parameter} className={`flex items-start gap-1 max-sm:justify-end ${c.passed ? '' : 'text-rose-700 font-semibold'}`}>
                      {c.passed ? <Check aria-label="Passed" className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-700" /> : <X aria-label="Failed" className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
                      <span>{c.parameter}: {c.actual || '-'}</span>
                    </span>
                  ))}
                  <span className="block text-slate-600">{[q.defectCategory, q.remarks].filter(Boolean).join('. ')}</span>
                </span>
              ),
            },
            {
              label: '',
              render: (q) =>
                isOpen(order) && can('release_qc') && !q.reversed && !q.reversalOf && (
                  <span className="flex flex-wrap gap-1.5">
                    {q.status === 'On Hold' && (
                      <>
                        <ReasonButton label="Release" tone="success" title={`Release ${q.id} to finished goods`} onConfirm={(r) => decideHeldBatch(q.id, 'release', r)} />
                        <ReasonButton label="Reject" tone="danger" title={`Reject ${q.id}`} onConfirm={(r) => decideHeldBatch(q.id, 'reject', r)} />
                      </>
                    )}
                    <ReasonButton label="Reverse" title={`Reverse ${q.id}`} onConfirm={(r) => reverseEntry('qc', q.id, r)} />
                  </span>
                ),
            },
          ]}
        />
      </Card>
    </>
  );
}

export function FinishedGoodsPanel({ order }: { order: CustomerOrder }) {
  const { state } = useErp();
  const batches = state.qualityInspections.filter((q) => q.orderId === order.orderId && q.postedToFg && !q.reversed && !q.reversalOf);
  return (
    <>
      <Card title="Finished goods of this order">
        <DataTable
          rows={getOrderProgress(state, order).products}
          rowKey={(p) => p.productCode}
          empty="No products."
          columns={[
            { label: 'Product', render: (p) => <strong>{p.productName}</strong> },
            { label: 'Ordered', num: true, render: (p) => formatNum(p.orderedQty) },
            { label: 'Produced', num: true, render: (p) => formatNum(p.producedQty) },
            { label: 'Accepted into stock', num: true, render: (p) => formatNum(p.acceptedQty) },
            { label: 'Rejected', num: true, render: (p) => formatNum(p.rejectedQty + p.processRejectedQty) },
            { label: 'Rework pending', num: true, render: (p) => formatNum(p.reworkPendingQty) },
            { label: 'On hold', num: true, render: (p) => formatNum(p.onHoldQty) },
            { label: 'Dispatched', num: true, render: (p) => formatNum(p.dispatchedQty) },
            { label: 'Held for this order', num: true, render: (p) => formatNum(order.fgReserved?.[p.productCode] || 0) },
          ]}
        />
      </Card>
      <Card title="Approved batches" note="Each batch can be traced back to its work order and inspection.">
        <DataTable
          rows={batches}
          rowKey={(q) => q.id}
          empty="No unit is approved yet."
          columns={[
            { label: 'Batch', render: (q) => <strong>{q.batchNo || 'No batch number'}</strong> },
            { label: 'Work order', render: (q) => q.woNumber || '-' },
            { label: 'Inspection', render: (q) => q.id },
            { label: 'Date', render: (q) => formatDateDDMMMYYYY(q.date) },
            { label: 'Accepted', num: true, render: (q) => formatNum(q.acceptedQty) },
            { label: 'Value per unit', num: true, render: (q) => (q.fgUnitCost ? formatRate(q.fgUnitCost) : '-') },
          ]}
        />
      </Card>
    </>
  );
}

export function PackagingPanel({ order }: { order: CustomerOrder }) {
  const { state, recordPackaging, reverseEntry, can } = useErp();
  const ready = getOrderProgress(state, order).products.map((p) => ({ ...p, open: round2(p.acceptedQty - p.packedQty) })).filter((p) => p.open > 0);
  const boxes = state.items.filter((i) => i.category === 'Packaging Materials' && i.status !== 'Inactive');
  const may = can('manage_dispatch') || can('manage_production');
  return (
    <>
      <Card title="Pack approved units">
        {ready.length === 0 ? (
          <p className="text-sm text-slate-700">No approved unit is waiting to be packed.</p>
        ) : (
          <ActionForm
            submitLabel="Save packing"
            disabledReason={may ? undefined : 'Your role cannot record packing.'}
            fields={(v) => {
              const p = ready.find((x) => x.productCode === v.itemCode) || ready[0];
              const own = boxes.find((b) => b.code.slice(0, 3) === p.productCode.slice(0, 3)) || boxes[0];
              const box = boxes.find((b) => b.code === v.packagingItemCode);
              return [
                { name: 'itemCode', label: 'Product', type: 'select', options: ready.map((x) => ({ value: x.productCode, label: `${x.productName} (${formatNum(x.open)})` })) },
                { name: 'packedQty', label: `Quantity (${p.uom})`, type: 'number', value: p.open, required: true },
                { name: 'batchNo', label: 'Batch', value: getOrderWorkOrders(state, order).find((w) => w.productCode === p.productCode)?.batchNumber || '' },
                { name: 'packagingItemCode', label: 'Packing material', type: 'select', value: own?.code || '', options: [{ value: '', label: 'None' }, ...boxes.map((b) => ({ value: b.code, label: b.name }))] },
                { name: 'packagingQtyUsed', label: 'Packing material used', type: 'number', value: Number(v.packedQty) || 0, hint: box ? `In stock ${formatNum(box.stockFree)} ${box.uom}` : undefined },
                { name: 'packagingLabourCost', label: 'Packing labour cost (₹)', type: 'number', value: 0 },
                { name: 'responsibleEmployee', label: 'Packed by', type: 'select', options: state.employees.filter((e) => e.status === 'Active').map((e) => e.name) },
                { name: 'remarks', label: 'Remarks' },
              ];
            }}
            onSubmit={(v) =>
              recordPackaging({
                orderId: order.orderId, batchNo: v.batchNo, itemCode: v.itemCode, packedQty: Number(v.packedQty), packagingItemCode: v.packagingItemCode || undefined,
                packagingQtyUsed: Number(v.packagingQtyUsed), packagingLabourCost: Number(v.packagingLabourCost), responsibleEmployee: v.responsibleEmployee, remarks: v.remarks,
              })
            }
          />
        )}
      </Card>
      <Card title="Packing entries">
        <DataTable
          rows={state.packagingRecords.filter((p) => p.orderId === order.orderId)}
          rowKey={(p) => p.id}
          empty="Nothing is packed yet."
          columns={[
            { label: 'Entry', render: (p) => <RecordId id={p.id} date={formatDateDDMMMYYYY(p.date)} /> },
            { label: 'Product and batch', render: (p) => <>{itemName(order, p.itemCode)}<br /><span className="text-slate-600">{p.batchNo}</span></> },
            { label: 'Packed', num: true, render: (p) => formatNum(p.packedQty) },
            { label: 'Material', render: (p) => (p.packagingItemCode ? `${formatNum(p.packagingQtyUsed)} x ${state.items.find((i) => i.code === p.packagingItemCode)?.name || p.packagingItemCode}` : '-') },
            { label: 'Material cost', num: true, render: (p) => formatINR(p.packagingMaterialCost) },
            { label: 'Labour cost', num: true, render: (p) => formatINR(p.packagingLabourCost) },
            { label: 'Total', num: true, render: (p) => formatINR(p.totalPackagingCost) },
            { label: 'Packed by', render: (p) => <>{p.responsibleEmployee}<br /><span className="text-slate-600">{p.remarks}</span></> },
            {
              label: '',
              render: (p) =>
                p.reversed || p.reversalOf ? <Badge>{p.reversed ? 'Reversed' : 'Reversal'}</Badge> : isOpen(order) && may && <ReasonButton label="Reverse" title={`Reverse ${p.id}`} onConfirm={(r) => reverseEntry('packaging', p.id, r)} />,
            },
          ]}
        />
      </Card>
    </>
  );
}

export function DispatchPanel({ order }: { order: CustomerOrder }) {
  const { state, recordDispatch, confirmDelivery, cancelDispatch, can } = useErp();
  const [delivering, setDelivering] = useState<string | null>(null);
  const ready = getOrderProgress(state, order).products.map((p) => ({ ...p, open: round2(p.packedQty - p.dispatchedQty) })).filter((p) => p.open > 0);
  const rows = state.dispatchRecords.filter((d) => d.orderId === order.orderId);
  const current = rows.find((d) => d.dispatchId === delivering && d.status !== 'Delivered' && d.status !== 'Cancelled');
  const may = can('manage_dispatch');
  return (
    <>
      <Card title="Dispatch packed goods" note={`Deliver to: ${order.customerAddress || 'no address'}. Finished goods stock goes down only when you save the dispatch.`}>
        {ready.length === 0 ? (
          <p className="text-sm text-slate-700">No packed unit is waiting for dispatch.</p>
        ) : (
          <ActionForm
            submitLabel="Confirm dispatch"
            disabledReason={may ? undefined : 'Your role cannot dispatch goods.'}
            fields={(v) => {
              const p = ready.find((x) => x.productCode === v.itemCode) || ready[0];
              return [
                { name: 'itemCode', label: 'Product', type: 'select', options: ready.map((x) => ({ value: x.productCode, label: `${x.productName} (${formatNum(x.open)})` })) },
                { name: 'quantity', label: `Quantity (${p.uom})`, type: 'number', value: p.open, required: true, hint: 'Lower it for a partial dispatch' },
                { name: 'transportCompany', label: 'Transporter', required: true },
                { name: 'vehicleNumber', label: 'Vehicle number', required: true },
                { name: 'invoiceNo', label: 'Invoice number' },
                { name: 'trackingNo', label: 'Tracking number' },
                { name: 'shippingCost', label: 'Shipping cost (₹)', type: 'number', value: 0 },
                { name: 'deliveryExpense', label: 'Loading and other (₹)', type: 'number', value: 0 },
                { name: 'remarks', label: 'Remarks', wide: true },
              ];
            }}
            onSubmit={(v) =>
              recordDispatch({
                orderId: order.orderId, itemCode: v.itemCode, quantity: Number(v.quantity), transportCompany: v.transportCompany, vehicleNumber: v.vehicleNumber, shippingCost: Number(v.shippingCost),
                deliveryExpense: Number(v.deliveryExpense), invoiceNo: v.invoiceNo, trackingNo: v.trackingNo, remarks: v.remarks,
              })
            }
          />
        )}
      </Card>
      <Card title="Dispatches and deliveries" step="deliver">
        <DataTable
          rows={rows}
          rowKey={(d) => d.dispatchId}
          empty="Nothing is dispatched yet."
          columns={[
            { label: 'Dispatch', render: (d) => <RecordId id={d.dispatchId} date={formatDateDDMMMYYYY(d.dispatchDate)} /> },
            { label: 'Product', render: (d) => itemName(order, d.itemCode) },
            { label: 'Transport', render: (d) => <>{d.transportCompany}<span className="block text-slate-600">{d.vehicleNumber}</span><span className="block text-slate-600">{[d.invoiceNo && `Invoice ${d.invoiceNo}`, d.trackingNo && `Tracking ${d.trackingNo}`].filter(Boolean).join(', ')}</span></> },
            { label: 'Cost', num: true, render: (d) => formatINR(d.status === 'Cancelled' ? 0 : d.shippingCost + d.deliveryExpense) },
            { label: 'Dispatched', num: true, render: (d) => formatNum(d.quantity) },
            { label: 'Delivered', num: true, render: (d) => formatNum(d.deliveredQty) },
            { label: 'Pending', num: true, render: (d) => formatNum(d.status === 'Cancelled' ? 0 : d.quantity - d.deliveredQty) },
            { label: 'Status', render: (d) => <Badge>{d.status}</Badge> },
            { label: 'Proof of delivery', render: (d) => (d.deliveries?.length ? d.deliveries.map((e) => <span key={e.id} className="block">{formatDateDDMMMYYYY(e.date)}: {formatNum(e.qty)}, {e.acknowledgement}, {e.podRef}</span>) : d.podRef || '-') },
            {
              label: '',
              render: (d) =>
                may && isOpen(order) && d.status !== 'Delivered' && d.status !== 'Cancelled' && (
                  <span className="flex flex-wrap gap-1.5">
                    <Btn tone="success" onClick={() => setDelivering(d.dispatchId)}>Record delivery</Btn>
                    {d.deliveredQty === 0 && <ReasonButton label="Cancel" tone="danger" title={`Cancel ${d.dispatchId}`} onConfirm={(r) => cancelDispatch(d.dispatchId, r)} />}
                  </span>
                ),
            },
          ]}
        />
        {current && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2">
            <p className="text-sm font-bold">Delivery of {current.dispatchId}</p>
            <ActionForm
              key={current.dispatchId}
              columns="sm:grid-cols-3"
              submitLabel="Confirm delivery"
              onCancel={() => setDelivering(null)}
              fields={[
                { name: 'qty', label: 'Delivered quantity', type: 'number', value: round2(current.quantity - current.deliveredQty), required: true },
                { name: 'ack', label: 'Received by', required: true },
                { name: 'pod', label: 'Proof of delivery number', required: true },
              ]}
              onSubmit={(v) => {
                const res = confirmDelivery(current.dispatchId, Number(v.qty), v.ack, v.pod);
                if (res.ok) setDelivering(null);
                return res;
              }}
            />
          </div>
        )}
      </Card>
    </>
  );
}
