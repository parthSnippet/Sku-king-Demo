import { useState } from 'react';
import { PackageCheck, Plus } from 'lucide-react';
import { ActionForm, Badge, Btn, Card, DataTable, inputClass, LinkBtn, Modal, Notice, PageTitle, ReasonButton, SubTabs } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, formatRate } from '../data/initialErpData';
import { PurchaseOrder, PurchaseOrderItem, PurchaseRequisition, Supplier } from '../types/erp';
import { addDays, TODAY_ISO } from '../utils/today';

type Section = 'orders' | 'requisitions' | 'receipts' | 'suppliers';

const PO_STYLE: Record<PurchaseOrder['status'], string> = {
  Draft: 'bg-slate-100 text-slate-700 border-slate-300',
  Ordered: 'bg-blue-50 text-blue-800 border-blue-200',
  'Partially Received': 'bg-amber-50 text-amber-900 border-amber-300',
  Received: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Cancelled: 'bg-slate-100 text-slate-700 border-slate-300',
};
const PR_STYLE: Record<PurchaseRequisition['status'], string> = {
  Open: 'bg-amber-50 text-amber-900 border-amber-300',
  'Converted to PO': 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Cancelled: 'bg-slate-100 text-slate-700 border-slate-300',
};

const isOpen = (po: PurchaseOrder) => !['Received', 'Cancelled'].includes(po.status);
const openQty = (l: PurchaseOrderItem) => Math.max(0, Number((l.orderedQty - l.receivedQty).toFixed(3)));

/** A new purchase order. From a requisition it comes filled in. */
function PurchaseOrderDialog({ request, onClose, onDone }: { request?: PurchaseRequisition; onClose: () => void; onDone: () => void }) {
  const { state, createPurchaseOrder } = useErp();
  const items = state.items.filter((i) => i.type === 'raw' || i.type === 'part' || i.makeOrBuy === 'buy' || i.code === request?.itemCode);
  const itemOf = (code: string) => state.items.find((i) => i.code === code);

  return (
    <Modal title={request ? `Purchase order for ${request.id}` : 'New purchase order'} onClose={onClose} wide>
      <ActionForm
        columns="sm:grid-cols-2 lg:grid-cols-4"
        submitLabel="Issue PO"
        onCancel={onClose}
        disabledReason={state.suppliers.length === 0 ? 'Add a supplier first.' : undefined}
        fields={(v) => {
          const item = itemOf(v.itemCode || request?.itemCode || items[0]?.code);
          return [
            { name: 'itemCode', label: 'Item', type: 'select', wide: true, value: request?.itemCode, options: items.map((i) => ({ value: i.code, label: `${i.name} (${i.code})` })) },
            {
              name: 'supplierId', label: 'Supplier', type: 'select', wide: true,
              value: state.suppliers.find((s) => s.name === item?.supplier)?.id || state.suppliers[0]?.id,
              options: state.suppliers.map((s) => ({ value: s.id, label: s.name })),
            },
            { name: 'qty', label: `Quantity (${item?.uom || 'pcs'})`, type: 'number', required: true, value: request?.requestedQty },
            { name: 'price', label: `Price per ${item?.uom || 'pcs'} (₹)`, type: 'number', required: true, value: request && request.itemCode === item?.code ? request.estimatedUnitCost : item?.unitRate },
            { name: 'freight', label: 'Transport (₹)', type: 'number', value: 0 },
            { name: 'tax', label: 'Tax (₹)', type: 'number', value: 0 },
            { name: 'expected', label: 'Expected delivery', type: 'date', required: true, value: addDays(TODAY_ISO, item?.leadTimeDays || 7) },
            {
              name: 'orderId', label: 'For which order?', type: 'select', value: request?.orderId || '',
              options: [
                { value: '', label: 'General stock' },
                ...state.customerOrders
                  .filter((o) => !['Closed', 'Cancelled'].includes(o.status) || o.orderId === request?.orderId)
                  .map((o) => ({ value: o.orderId, label: `${o.orderId}, ${o.customerName}` })),
              ],
            },
            { name: 'invoiceNo', label: 'Invoice or quote number', wide: true },
          ];
        }}
        onSubmit={(v) => {
          const res = createPurchaseOrder({
            supplierId: v.supplierId,
            orderId: v.orderId || undefined,
            expectedDelivery: v.expected,
            items: [{ itemCode: v.itemCode, orderedQty: Number(v.qty), unitPrice: Number(v.price) }],
            taxAmount: Number(v.tax),
            freightCost: Number(v.freight),
            otherExpense: 0,
            invoiceNo: v.invoiceNo.trim(),
            remarks: request ? `Converted from ${request.id}` : 'Direct Purchase Order',
            fromPrId: request?.id,
          });
          if (res.ok) onDone();
          return res;
        }}
      >
        {(v) => (
          <p className="text-sm text-slate-700">
            Total: <strong className="tabular-nums text-slate-900">{formatINR((Number(v.qty) || 0) * (Number(v.price) || 0) + (Number(v.freight) || 0) + (Number(v.tax) || 0))}</strong>
          </p>
        )}
      </ActionForm>
    </Modal>
  );
}

function ReceiveDialog({ po, line, onClose }: { po: PurchaseOrder; line: PurchaseOrderItem; onClose: () => void }) {
  const { state, receivePurchaseOrderItem } = useErp();
  const name = state.items.find((i) => i.code === line.itemCode)?.name || line.itemCode;
  return (
    <Modal title={`Receive ${name}`} onClose={onClose}>
      <p className="text-sm text-slate-700">
        {po.poId} from {po.supplierName}: {formatQty(line.receivedQty, line.uom)} of {formatQty(line.orderedQty, line.uom)} {line.uom} received so far.
      </p>
      <ActionForm
        columns="sm:grid-cols-2"
        submitLabel="Post GRN"
        onCancel={onClose}
        fields={[
          { name: 'accepted', label: `Accepted (${line.uom})`, type: 'number', required: true, value: openQty(line), hint: 'Goes into stock now.' },
          { name: 'rejected', label: `Rejected (${line.uom})`, type: 'number', required: true, value: 0, hint: 'Damaged or wrong. Does not go into stock.' },
          { name: 'remarks', label: 'Remarks', wide: true },
        ]}
        onSubmit={(v) => {
          const accepted = Number(v.accepted) || 0;
          const rejected = Number(v.rejected) || 0;
          const res = receivePurchaseOrderItem({
            poId: po.poId, itemCode: line.itemCode, receivedQty: accepted + rejected, acceptedQty: accepted, rejectedQty: rejected, remarks: v.remarks.trim() || 'Goods received',
          });
          if (res.ok) onClose();
          return res;
        }}
      />
    </Modal>
  );
}

function SupplierDialog({ supplier, onClose }: { supplier?: Supplier; onClose: () => void }) {
  const { upsertSupplier } = useErp();
  return (
    <Modal title={supplier ? supplier.name : 'New supplier'} onClose={onClose}>
      <ActionForm
        columns="sm:grid-cols-2"
        submitLabel={supplier ? 'Save supplier' : 'Add supplier'}
        onCancel={onClose}
        fields={[
          { name: 'name', label: 'Supplier name', required: true, wide: true, value: supplier?.name },
          { name: 'contactPerson', label: 'Contact person', value: supplier?.contactPerson },
          { name: 'phone', label: 'Phone', value: supplier?.phone },
          { name: 'email', label: 'Email', type: 'email', value: supplier?.email },
          { name: 'address', label: 'City or address', value: supplier?.address },
          { name: 'paymentTerms', label: 'Payment terms', value: supplier?.paymentTerms ?? 'Net 30', hint: 'Net 30 means: pay within 30 days.' },
          { name: 'leadTimeDays', label: 'Delivers within (days)', type: 'number', value: supplier?.leadTimeDays ?? 5 },
        ]}
        onSubmit={(v) => {
          const res = upsertSupplier({
            id: supplier?.id, name: v.name.trim(), contactPerson: v.contactPerson.trim() || v.name.trim(), phone: v.phone.trim(), email: v.email.trim(), address: v.address.trim(),
            paymentTerms: v.paymentTerms.trim(), leadTimeDays: Math.max(0, Math.round(Number(v.leadTimeDays) || 0)),
          });
          if (res.ok) onClose();
          return res;
        }}
      />
    </Modal>
  );
}

export function ProcurementPage() {
  const erp = useErp();
  const { state, view, show, can, openOrderDetails } = erp;
  const [creating, setCreating] = useState<{ request?: PurchaseRequisition } | null>(null);
  const [receiving, setReceiving] = useState<{ po: PurchaseOrder; line: PurchaseOrderItem } | null>(null);
  const [supplier, setSupplier] = useState<{ record?: Supplier } | null>(null);
  const [filter, setFilter] = useState<'all' | 'open' | 'unpaid'>('all');

  const mayBuy = can('manage_procurement');
  const mayReceive = mayBuy || can('manage_inventory');
  const mayPay = mayBuy || can('manage_finance');
  const requests = state.purchaseRequisitions.filter((r) => r.status === 'Open').length;
  const items = [
    { id: 'orders', label: 'Purchase Orders' },
    { id: 'requisitions', label: requests > 0 ? `Requisitions (${requests})` : 'Requisitions' },
    { id: 'receipts', label: 'Goods Receipts' },
    { id: 'suppliers', label: 'Suppliers' },
  ] as const;
  const section = items.find((t) => t.id === view.section)?.id || 'orders';
  const open = (s: Section) => show({ tab: 'procurement', section: s });
  const itemName = (code: string) => state.items.find((i) => i.code === code)?.name || code;
  const forOrder = (orderId?: string) =>
    orderId ? <LinkBtn onClick={() => openOrderDetails(orderId, 'purchase')}>{orderId}</LinkBtn> : 'General stock';

  const orders = state.purchaseOrders.filter((p) => (filter === 'open' ? isOpen(p) : filter === 'unpaid' ? p.status !== 'Cancelled' && p.paymentStatus !== 'Paid' : true));

  return (
    <div className="space-y-5">
      <PageTitle title="Purchases" note="Order missing material from the supplier, and enter it here when it arrives. Then it is in stock.">
        {mayBuy && <Btn tone="primary" onClick={() => setCreating({})}><Plus className="w-4 h-4" /> New purchase order</Btn>}
      </PageTitle>
      <SubTabs label="Parts of the purchases" items={items} value={section} onChange={open} />

      {section === 'orders' && (
        <>
          {requests > 0 && (
            <Notice tone="warn" action={<Btn onClick={() => open('requisitions')}>Open requisitions</Btn>}>
              {requests === 1 ? '1 requisition is' : `${requests} requisitions are`} waiting for a purchase order.
            </Notice>
          )}
          <Card
            title="Purchase orders"
            action={
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                Show
                <select className={`${inputClass} w-auto font-normal`} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
                  <option value="all">All</option>
                  <option value="open">Not fully received</option>
                  <option value="unpaid">Not fully paid</option>
                </select>
              </label>
            }
          >
            <DataTable
              rows={orders}
              rowKey={(p) => p.poId}
              empty={filter === 'all' ? 'No purchase order yet.' : 'No purchase order fits this choice.'}
              columns={[
                { label: 'Purchase order', render: (p) => <><strong className="whitespace-nowrap text-slate-900">{p.poId}</strong><span className="block text-slate-600">{formatDateDDMMMYYYY(p.orderDate)}</span></> },
                { label: 'Supplier', render: (p) => <>{p.supplierName}{p.invoiceNo && <span className="block text-slate-600">Ref. {p.invoiceNo}</span>}</> },
                {
                  label: 'Items',
                  render: (p) => p.items.map((l) => (
                    <span key={l.itemCode} className="block">
                      {itemName(l.itemCode)}
                      <span className="block text-slate-600">{formatQty(l.receivedQty, l.uom)} of {formatQty(l.orderedQty, l.uom)} {l.uom} received, {formatRate(l.unitPrice)} per {l.uom}</span>
                    </span>
                  )),
                },
                { label: 'For', render: (p) => forOrder(p.orderId) },
                { label: 'Expected', render: (p) => <span className={`whitespace-nowrap ${isOpen(p) && p.expectedDelivery < TODAY_ISO ? 'font-bold text-rose-700' : ''}`}>{formatDateDDMMMYYYY(p.expectedDelivery)}{isOpen(p) && p.expectedDelivery < TODAY_ISO && <span className="block">late</span>}</span> },
                { label: 'Status', render: (p) => <Badge className={PO_STYLE[p.status]}>{p.status}</Badge> },
                { label: 'Total', num: true, render: (p) => formatINR(p.totalAmount) },
                {
                  label: 'Payment',
                  render: (p) =>
                    mayPay && p.status !== 'Cancelled' ? (
                      <select aria-label={`Payment of ${p.poId}`} value={p.paymentStatus} onChange={(e) => erp.updatePoPaymentStatus(p.poId, e.target.value as PurchaseOrder['paymentStatus'])} className={`${inputClass} min-w-26 px-2 text-xs`}>
                        <option value="Unpaid">Unpaid</option>
                        <option value="Partial">Partial</option>
                        <option value="Paid">Paid</option>
                      </select>
                    ) : (
                      p.paymentStatus
                    ),
                },
                {
                  label: '',
                  render: (p) => isOpen(p) && (mayReceive || mayBuy) && (
                    <div className="flex flex-wrap gap-1.5">
                      {mayReceive && p.items.filter((l) => openQty(l) > 0).map((l) => (
                        <Btn key={l.itemCode} tone="primary" onClick={() => setReceiving({ po: p, line: l })}>
                          <PackageCheck className="w-4 h-4" /> {p.items.length > 1 ? `Receive ${itemName(l.itemCode)}` : 'Receive goods'}
                        </Btn>
                      ))}
                      {mayBuy && p.items.every((l) => l.receivedQty === 0) && <ReasonButton label="Cancel order" tone="danger" title={`Cancel ${p.poId}`} onConfirm={(r) => erp.cancelPurchaseOrder(p.poId, r)} />}
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        </>
      )}

      {section === 'requisitions' && (
        <Card title="Requisitions" note="Material that somebody asked for. Make a purchase order out of each one.">
          <DataTable
            rows={state.purchaseRequisitions}
            rowKey={(r) => r.id}
            empty="Nobody has asked for material yet. Missing material of an order is requested on the page of the order."
            columns={[
              { label: 'Requisition', render: (r) => <><strong className="whitespace-nowrap text-slate-900">{r.id}</strong><span className="block text-slate-600">{formatDateDDMMMYYYY(r.createdAt)}</span></> },
              { label: 'Item', render: (r) => <><strong>{itemName(r.itemCode)}</strong><span className="block text-slate-600">{r.itemCode}</span></> },
              { label: 'Quantity', num: true, render: (r) => `${formatQty(r.requestedQty, r.uom)} ${r.uom}` },
              { label: 'Expected cost', num: true, render: (r) => formatINR(r.requestedQty * r.estimatedUnitCost) },
              { label: 'For', render: (r) => forOrder(r.orderId) },
              { label: 'Asked by', render: (r) => r.requestedBy },
              { label: 'Status', render: (r) => <Badge className={PR_STYLE[r.status]}>{r.status}</Badge> },
              {
                label: '',
                render: (r) => r.status === 'Open' && mayBuy && (
                  <div className="flex flex-wrap gap-1.5">
                    <Btn tone="primary" onClick={() => setCreating({ request: r })}>Convert to PO</Btn>
                    <ReasonButton ask={false} label="Cancel" title={`Cancel ${r.id}`} onConfirm={() => erp.cancelPurchaseRequisition(r.id)}>
                      <p className="text-sm text-slate-700">{formatQty(r.requestedQty, r.uom)} {r.uom} of {itemName(r.itemCode)} will not be bought.</p>
                    </ReasonButton>
                  </div>
                ),
              },
            ]}
          />
        </Card>
      )}

      {section === 'receipts' && (
        <Card title="Goods receipts" note="Everything that arrived. Accepted goods went into stock.">
          <DataTable
            rows={state.goodsReceipts}
            rowKey={(g) => g.grnId}
            empty="Nothing was received yet."
            columns={[
              { label: 'Receipt', render: (g) => <><strong className="whitespace-nowrap text-slate-900">{g.grnId}</strong><span className="block text-slate-600">{formatDateDDMMMYYYY(g.receiptDate)}</span></> },
              { label: 'Item', render: (g) => <><strong>{itemName(g.itemCode)}</strong><span className="block text-slate-600">{g.itemCode}</span></> },
              { label: 'Purchase order', render: (g) => g.poId },
              { label: 'For', render: (g) => forOrder(g.orderId) },
              { label: 'Accepted', num: true, render: (g) => `${formatQty(g.acceptedQty, g.uom)} ${g.uom}` },
              { label: 'Rejected', num: true, render: (g) => <span className={g.rejectedQty > 0 ? 'font-bold text-rose-700' : ''}>{formatQty(g.rejectedQty, g.uom)}</span> },
              { label: 'Price per unit', num: true, render: (g) => formatRate(g.effectiveUnitCost) },
              { label: 'Received by', render: (g) => <>{g.receivedBy}{g.remarks && <span className="block text-slate-600">{g.remarks}</span>}</> },
            ]}
          />
        </Card>
      )}

      {section === 'suppliers' && (
        <Card title="Suppliers" action={mayBuy ? <Btn tone="primary" onClick={() => setSupplier({})}><Plus className="w-4 h-4" /> New supplier</Btn> : undefined}>
          <DataTable
            rows={state.suppliers}
            rowKey={(s) => s.id}
            empty="No supplier yet."
            onRowClick={mayBuy ? (s) => setSupplier({ record: s }) : undefined}
            columns={[
              { label: 'Supplier', render: (s) => <><strong className="text-slate-900">{s.name}</strong><span className="block text-slate-600">{s.id}</span></> },
              { label: 'Contact', render: (s) => [s.contactPerson, s.phone].filter(Boolean).join(', ') || '-' },
              { label: 'Email', render: (s) => s.email || '-' },
              { label: 'Address', render: (s) => s.address || '-' },
              { label: 'Payment terms', render: (s) => s.paymentTerms || '-' },
              { label: 'Delivers within', num: true, render: (s) => `${s.leadTimeDays} days` },
            ]}
          />
        </Card>
      )}

      {creating && <PurchaseOrderDialog request={creating.request} onClose={() => setCreating(null)} onDone={() => { setCreating(null); open('orders'); }} />}
      {receiving && <ReceiveDialog {...receiving} onClose={() => setReceiving(null)} />}
      {supplier && <SupplierDialog supplier={supplier.record} onClose={() => setSupplier(null)} />}
    </div>
  );
}
