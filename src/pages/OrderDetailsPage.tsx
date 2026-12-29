import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Calculator, Pencil, TriangleAlert } from 'lucide-react';
import { AttachmentPicker, DocumentLink, PickedFile } from '../components/Attachments';
import { DispatchPanel, FinishedGoodsPanel, PackagingPanel, QualityPanel } from '../components/FulfilmentPanels';
import { OrderCharts } from '../components/OrderCharts';
import { OrderFormModal } from '../components/OrderFormModal';
import { ConsumptionPanel, EstimatedVsActual, ExecutionSummary, MaterialActions, OperationsPanel, WorkOrderPanel } from '../components/ProductionPanels';
import { ActionForm, Badge, Btn, Card, DataTable, GroupedTabs, inputClass, Meter, Notice, ReasonButton, RecordId, Stat, TabGroup, whole } from '../components/ui';
import { OrderNextStep } from '../components/WorkflowPanels';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatDateTime, formatINR, formatQty, formatRate, formatSignedINR, plainWords } from '../data/initialErpData';
import { CustomerOrder, ExpenseCategory, OrderPayment } from '../types/erp';
import { calculateOrderCostBreakdown, getOrderStatusStyle } from '../utils/costingEngine';
import { canDeleteCustomerOrder } from '../utils/erpTransactions';
import { computeEstimateSummary, computeOrderStageMeters } from '../utils/estimationEngine';
import { getMaterialPositions, getOrderEstimate, getOrderProgress, getOrderWorkOrders, netOrderValue, newestFirst, newestTransactions, orderLines, round2 } from '../utils/orderProgress';
import { TODAY_ISO } from '../utils/today';

/** The parts of an order, grouped in the order of the work. */
const GROUPS: TabGroup[] = [
  {
    id: 'summary',
    label: 'Summary',
    tabs: [
      { id: 'overview', label: 'Overview' },
      { id: 'customer', label: 'Customer Details' },
      { id: 'documents', label: 'Documents' },
      { id: 'timeline', label: 'Activity Timeline' },
    ],
  },
  {
    id: 'plan',
    label: 'Plan',
    tabs: [
      { id: 'estimation', label: 'Production Estimation' },
      { id: 'bom', label: 'BOM & Components' },
      { id: 'planning', label: 'Material Planning' },
      { id: 'purchase', label: 'Purchase Requirements' },
      { id: 'inventory', label: 'Inventory' },
    ],
  },
  {
    id: 'production',
    label: 'Production',
    tabs: [
      { id: 'schedule', label: 'Production Schedule' },
      { id: 'consumption', label: 'Material Consumption' },
      { id: 'employees', label: 'Employees' },
      { id: 'machines', label: 'Machines' },
      { id: 'wastage', label: 'Wastage' },
    ],
  },
  {
    id: 'delivery',
    label: 'Quality and delivery',
    tabs: [
      { id: 'quality', label: 'Quality Control' },
      { id: 'finished', label: 'Finished Goods' },
      { id: 'packaging', label: 'Packaging' },
      { id: 'dispatch', label: 'Dispatch & Delivery' },
    ],
  },
  {
    id: 'money',
    label: 'Costs',
    tabs: [
      { id: 'costs', label: 'Cost Analysis' },
      { id: 'expenses', label: 'Expenses' },
    ],
  },
];

/** Stage meters open the tab where that stage is worked on. */
const METER_TABS = ['purchase', 'planning', 'schedule', 'quality', 'packaging', 'dispatch', 'dispatch'];

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Electricity', 'Consumables', 'Maintenance', 'Tooling', 'Outsourced Processing', 'Production Overhead', 'Packaging', 'Delivery', 'Procurement & Logistics', 'Other',
];

function Entry({ rec, children }: { rec: { reversed?: boolean; reversalOf?: string }; children: React.ReactNode }) {
  if (rec.reversed) return <Badge>Reversed</Badge>;
  if (rec.reversalOf) return <Badge>Reversal</Badge>;
  return <>{children}</>;
}

/** One of the ten key figures. It opens the part of the order that explains it. */
function Figure({ label, value, note, tone = 'text-slate-900', onClick }: { label: string; value: React.ReactNode; note?: React.ReactNode; tone?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col justify-start bg-white px-3 sm:px-4 py-2.5 text-left min-w-0 hover:bg-blue-50 cursor-pointer">
      <span className="block text-xs text-slate-600">{label}</span>
      <span className={`block text-base font-bold tabular-nums break-words ${tone}`}>{value}</span>
      {note && <span className="block text-xs text-slate-600">{whole(note)}</span>}
    </button>
  );
}

export function OrderDetailsPage({ order, onBack }: { order: CustomerOrder; onBack: () => void }) {
  const erp = useErp();
  const { state, view, show, can, canOpen, openEstimate, reverseEntry } = erp;
  const [editing, setEditing] = useState(false);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const tab = GROUPS.flatMap((g) => g.tabs).find((t) => t.id === view.section)?.id || 'overview';

  const sections = useRef<HTMLDivElement>(null);
  /** Shows the card of a to-do, or else the opened part from its top. */
  const bringIntoView = (step?: string, smooth = true) => {
    const card = step && document.querySelector(`[data-step~="${step}"]`);
    const still = !smooth || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    (card || sections.current)?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
  };
  // Somebody who comes from a to-do wants its form, not the figures above it.
  useEffect(() => {
    if (view.step || tab !== 'overview') bringIntoView(view.step, false);
  }, []);
  // The same for the button in a message.
  useEffect(() => {
    if (view.step) bringIntoView(view.step);
  }, [view]);
  const openTab = (id: string) => show({ tab: 'orders', id: order.orderId, section: id });
  /** For links outside the tab bar: also brings the opened part into view. */
  const goTo = (id: string, step?: string) => {
    openTab(id);
    requestAnimationFrame(() => bringIntoView(step));
  };

  const est = getOrderEstimate(state, order.orderId);
  const summary = est ? computeEstimateSummary(est, order, state) : null;
  const cost = calculateOrderCostBreakdown(order, state);
  const progress = getOrderProgress(state, order);
  const materials = getMaterialPositions(state, order);
  const meters = computeOrderStageMeters(order, state);
  const workOrders = getOrderWorkOrders(state, order);
  const woSet = new Set(workOrders.map((w) => w.woNumber));
  const mine = (r: { orderId?: string; woNumber?: string }) => r.orderId === order.orderId || (r.woNumber !== undefined && woSet.has(r.woNumber));
  const lines = orderLines(order);
  const open = !['Closed', 'Cancelled'].includes(order.status);
  const needsMaterial = open && !['Dispatched', 'Delivered'].includes(order.status);
  const short = materials.filter((m) => m.shortageQty > 0);
  const mayRequest = can('manage_procurement') || can('manage_inventory') || can('manage_production') || can('manage_estimates');
  const notAsked = short.some((m) => m.shortageQty - m.onOrderQty > 0.0005);
  const plannedMaterial = materials.reduce((s, m) => s + m.netIssuedValue, 0);
  const wastagePct = plannedMaterial > 0 ? round2((cost.wastageCost / plannedMaterial) * 100) : 0;
  const customer = state.customers.find((c) => c.id === order.customerId);
  /** The day the last goods arrived, once the whole order is delivered. */
  const deliveredOn = ['Delivered', 'Closed'].includes(order.status)
    ? state.dispatchRecords.filter((d) => d.orderId === order.orderId && d.status !== 'Cancelled').map((d) => d.deliveryDate || d.dispatchDate).sort().pop()
    : undefined;
  const late = (deliveredOn || summary?.completionDate || '') > order.expectedDeliveryDate;
  /** Wastage that was entered at an operation and not as use of material. */
  const lineWaste = state.wastageLogs.filter((w) => woSet.has(w.woNumber) && !w.usageId);
  const stepName = (woNumber: string, opCode?: string) => workOrders.find((w) => w.woNumber === woNumber)?.routing.find((r) => r.opCode === opCode)?.opName || opCode;
  const openWos = workOrders.filter((w) => !['Closed', 'Cancelled'].includes(w.status));
  const activeStaff = state.employees.filter((e) => e.status === 'Active');
  const reverseBtn = (kind: Parameters<typeof reverseEntry>[0], id: string, allowed: boolean) =>
    open && allowed && <ReasonButton label="Reverse" title={`Reverse ${id}`} onConfirm={(r) => reverseEntry(kind, id, r)} />;

  /** Shop-floor entries need an open work order. This says what is missing instead of showing a dead form. */
  const notYet = (what: string) =>
    openWos.length === 0 && open && (
      <Notice tone="warn" action={workOrders.length === 0 ? <Btn onClick={() => goTo('schedule')}>Open Production Schedule</Btn> : undefined}>
        {workOrders.length === 0 ? `${what} when the order is released to production.` : 'The work orders of this order are closed, so nothing can be added here.'}
      </Notice>
    );

  const stepOptions = (woNumber?: string) =>
    (workOrders.find((w) => w.woNumber === woNumber) || openWos[0])?.routing.map((r) => ({ value: r.opCode, label: `${r.seqNo} ${r.opName}` })) || [];

  const content: Record<string, () => React.ReactNode> = {
    overview: () => {
      const details = (
        <Card title="Order" key="order">
          <DataTable
            rows={lines}
            rowKey={(l) => l.productCode}
            empty="No products."
            columns={[
              { label: 'Product', render: (l) => <><strong>{l.productName}</strong><br /><span className="text-slate-600">{l.productCode}</span></> },
              { label: 'Specification', render: (l) => l.spec || '-' },
              { label: 'Quantity', num: true, render: (l) => `${formatQty(l.qty, l.uom)} ${l.uom}` },
              { label: 'Unit price', num: true, render: (l) => formatRate(l.unitPrice) },
              { label: 'Total', num: true, render: (l) => formatINR(l.qty * l.unitPrice) },
            ]}
          />
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {[
              ['Order date', formatDateDDMMMYYYY(order.orderDate)],
              ['Required delivery', formatDateDDMMMYYYY(order.expectedDeliveryDate)],
              ['Priority', order.priority],
              ['Payment terms', order.paymentTerms || '-'],
              ['Discount', formatINR(order.discountAmount)],
              ['Received', formatINR(cost.totalPaymentsReceived)],
              cost.totalPaymentsReceived > cost.netOrderRevenue + 0.005 && order.status !== 'Cancelled'
                ? ['To refund', formatINR(cost.totalPaymentsReceived - cost.netOrderRevenue)]
                : ['Balance to receive', formatINR(cost.balanceReceivable)],
              ['Delivery instructions', order.specialInstructions || '-'],
            ].map(([k, v]) => (
              <div key={k}><dt className="text-slate-600">{k}</dt><dd className="font-semibold text-slate-900">{v}</dd></div>
            ))}
          </dl>
          {can('manage_orders') && open && (
            <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-100">
              {progress.deliveredQty > 0 && progress.deliveredQty < progress.targetQty && (
                <ReasonButton label="Close short" title={`Close ${order.orderId} with less than ordered`} onConfirm={(r) => erp.shortCloseOrder(order.orderId, r)}>
                  <p className="text-xs text-slate-600">Use this when the customer accepts less than the ordered quantity.</p>
                </ReasonButton>
              )}
              {order.status === 'Delivered' && <ReasonButton label="Close order" title={`Close ${order.orderId}`} onConfirm={(r) => erp.updateOrderStatus(order.orderId, 'Closed', r)} />}
              {progress.dispatchedQty === 0 && (
                <ReasonButton label="Cancel order" tone="danger" title={`Cancel ${order.orderId}`} onConfirm={(r) => erp.updateOrderStatus(order.orderId, 'Cancelled', r)}>
                  <p className="text-sm text-slate-700">The order stays in the list as cancelled. Reserved material goes back to free stock.</p>
                </ReasonButton>
              )}
              {canDeleteCustomerOrder(order, state).ok && (
                <ReasonButton
                  label="Delete order"
                  tone="danger"
                  title={`Delete ${order.orderId}`}
                  onConfirm={(r) => {
                    const res = erp.deleteCustomerOrder(order.orderId, r);
                    if (res.ok) onBack();
                    return res;
                  }}
                >
                  <p className="text-sm text-slate-700">The order and its estimate are removed. Only the reason stays in the activity log.</p>
                </ReasonButton>
              )}
            </div>
          )}
        </Card>
      );
      const payments = (
        <Card title="Payments" key="payments" step="collect">
          <DataTable
            rows={order.payments}
            rowKey={(p) => p.id}
            empty="No payment recorded yet."
            columns={[
              { label: 'Date', render: (p) => formatDateDDMMMYYYY(p.date) },
              { label: 'Type', render: (p) => p.type },
              { label: 'Method and reference', render: (p) => `${p.method} ${p.reference}` },
              { label: 'Amount', num: true, render: (p) => formatINR(p.amount) },
              { label: '', render: (p) => <Entry rec={p}>{reverseBtn('payment', p.id, can('manage_finance'))}</Entry> },
            ]}
          />
          {(can('manage_finance') || can('manage_orders')) && order.status !== 'Cancelled' && (
            <ActionForm
              fields={(v) => {
                const due = cost.balanceReceivable;
                const all = due > 0 && Number(v.amount) >= due - 0.005;
                return [
                  { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, value: order.status === 'Delivered' && due > 0 ? due : undefined, hint: due > 0 ? `Balance ${formatINR(due)}` : 'Everything is paid' },
                  { name: 'type', label: 'Type', type: 'select', value: all ? 'Final' : progress.dispatchedQty > 0 ? 'Partial' : 'Advance', options: ['Partial', 'Advance', 'Final', 'Refund'] },
                  { name: 'method', label: 'Method', type: 'select', options: ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'] },
                  { name: 'reference', label: 'Reference' },
                ];
              }}
              submitLabel="Add payment"
              onSubmit={(v) => erp.addOrderPayment(order.orderId, { date: TODAY_ISO, amount: Number(v.amount), type: v.type as OrderPayment['type'], method: v.method, reference: v.reference })}
            />
          )}
        </Card>
      );
      const toCollect = order.status === 'Delivered' && cost.balanceReceivable > 0.005;
      return (
        <>
          {toCollect ? [payments, details] : [details, payments]}
          <Card title="Progress of each stage" note="Worked out from the saved entries. Select a stage to open it.">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
              {meters.map((m, i) => <Meter key={m.label} label={m.label} pct={m.pct} detail={m.detail} onClick={() => goTo(METER_TABS[i])} />)}
            </div>
          </Card>
        </>
      );
    },

    customer: () => (
      <Card title={order.customerName}>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {[
            ['Customer ID', order.customerId], ['Contact on this order', order.customerContact], ['Deliver to', order.customerAddress], ['Email', customer?.email], ['GST number', customer?.gstNo], ['Customer type', customer?.customerType],
            ['Billing address', customer?.billingAddress || customer?.address], ['Payment terms', customer?.paymentTerms], ['Notes', customer?.notes],
          ].map(([k, v]) => (
            <div key={k}><dt className="text-slate-600">{k}</dt><dd className="font-semibold text-slate-900 break-words">{v || '-'}</dd></div>
          ))}
        </dl>
        <DataTable
          rows={state.customerOrders.filter((o) => o.customerId === order.customerId && o.orderId !== order.orderId)}
          rowKey={(o) => o.orderId}
          empty="This customer has no other order."
          onRowClick={(o) => erp.openOrderDetails(o.orderId)}
          columns={[
            { label: 'Other orders', render: (o) => <strong className="text-blue-800">{o.orderId}</strong> },
            { label: 'Product', render: (o) => o.productName },
            { label: 'Status', render: (o) => <Badge>{o.status}</Badge> },
            { label: 'Value', num: true, render: (o) => formatINR(netOrderValue(o)) },
          ]}
        />
      </Card>
    ),

    bom: () => (
      <Card title="Material list (BOM) of this order" note={`Version ${order.bomVersionSnapshot || 'none'}, as it was when the order was created. Later changes to the product do not change this order.`}>
        <DataTable
          rows={order.bomSnapshot}
          rowKey={(l, i) => `${l.childItemCode}-${i}`}
          empty="The product had no approved material list when the order was created."
          columns={[
            ...(lines.length > 1 ? [{ label: 'Product', render: (l: (typeof order.bomSnapshot)[number]) => lines.find((x) => x.productCode === l.parentCode)?.productName || l.parentCode || '-' }] : []),
            { label: 'Component', render: (l) => <><strong>{l.itemName}</strong><br /><span className="text-slate-600">{l.childItemCode}</span></> },
            { label: 'Per unit', num: true, render: (l) => `${l.qtyPer} ${l.uom}` },
            { label: 'Standard wastage', num: true, render: (l) => `${l.scrapPct}%` },
            { label: 'Recoverable', num: true, render: (l) => `${l.recoverablePct || 0}%` },
            { label: 'Needed with wastage', num: true, render: (l) => `${formatQty(l.totalRequiredQty, l.uom)} ${l.uom}` },
            { label: 'Cost at order', num: true, render: (l) => formatRate(l.unitCostSnapshot) },
          ]}
        />
      </Card>
    ),

    estimation: () =>
      est && summary ? (
        <>
          <Card
            title={`Estimate version ${est.version}: ${est.status}`}
            note={est.approvedBy ? `Approved by ${est.approvedBy}, ${formatDateTime(est.approvedAt)}` : est.rejectedReason ? `Rejected: ${est.rejectedReason}` : undefined}
            action={canOpen('estimation') ? <Btn tone="primary" onClick={() => openEstimate(order.orderId)}>Open estimate</Btn> : undefined}
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Stat label="Material with wastage" value={formatINR(summary.totalMaterialWithWastage)} />
              <Stat label="Labour" value={formatINR(summary.labourCost)} note={`${summary.totalLabourHours} hours`} />
              <Stat label="Machine" value={formatINR(summary.machineCost)} note={`${summary.totalMachineHours} hours`} />
              <Stat label="Other costs" value={formatINR(round2(summary.totalEstimatedCost - summary.totalMaterialWithWastage - summary.labourCost - summary.machineCost))} />
              <Stat label="Total cost" value={formatINR(summary.totalEstimatedCost)} />
              <Stat label="Cost per unit" value={formatRate(summary.estimatedCostPerUnit)} />
              <Stat label="Revenue" value={formatINR(summary.expectedRevenue)} />
              <Stat label="Profit" value={formatINR(summary.expectedProfit)} note={`${summary.expectedMarginPct}%`} />
            </div>
          </Card>
          <Card title="Revisions">
            <DataTable
              rows={[...est.revisions].reverse()}
              rowKey={(r) => String(r.revNo)}
              empty="The estimate was not changed."
              columns={[
                { label: 'No.', render: (r) => r.revNo },
                { label: 'When', render: (r) => formatDateTime(r.timestamp) },
                { label: 'By', render: (r) => r.updatedBy },
                { label: 'Reason', render: (r) => r.reason },
                { label: 'Cost before', num: true, render: (r) => formatINR(r.prevTotalCost) },
                { label: 'Cost after', num: true, render: (r) => formatINR(r.newTotalCost) },
                { label: 'Profit before', num: true, render: (r) => formatINR(r.prevExpectedProfit) },
                { label: 'Profit after', num: true, render: (r) => formatINR(r.newExpectedProfit) },
              ]}
            />
          </Card>
        </>
      ) : (
        <Card title="Estimate"><p className="text-sm text-slate-700">This order was made before cost estimation existed.</p></Card>
      ),

    planning: () => (
      <Card
        title="Material planning"
        note="Material is reserved when the plan is approved. It leaves stock only when it is issued."
        action={est?.status === 'Approved' && needsMaterial && short.length > 0 && (can('manage_inventory') || can('manage_estimates') || can('manage_production')) ? <Btn onClick={() => erp.reserveOrderMaterials(order.orderId)}>Reserve free stock</Btn> : undefined}
      >
        <DataTable
          rows={materials}
          rowKey={(m) => m.itemCode}
          empty="No materials."
          columns={[
            { label: 'Material', render: (m) => <><strong>{m.itemName}</strong><br /><span className="text-slate-600">{m.itemCode} ({m.uom})</span></> },
            { label: 'Net need', num: true, render: (m) => formatQty(m.plannedNetQty, m.uom) },
            { label: 'Wastage', num: true, render: (m) => formatQty(m.plannedWastageQty, m.uom) },
            { label: 'To issue', num: true, render: (m) => formatQty(m.plannedIssueQty, m.uom) },
            { label: 'Physical stock', num: true, render: (m) => formatQty(m.physicalStock, m.uom) },
            { label: 'Available', num: true, render: (m) => formatQty(m.availableForOrder, m.uom) },
            { label: 'Reserved', num: true, render: (m) => formatQty(m.reservedQty, m.uom) },
            { label: 'Issued', num: true, render: (m) => formatQty(m.netIssuedQty, m.uom) },
            { label: 'Short', num: true, render: (m) => <span className={m.shortageQty > 0 ? 'text-rose-700 font-bold' : 'text-emerald-700'}>{formatQty(m.shortageQty, m.uom)}</span> },
            { label: 'On order', num: true, render: (m) => formatQty(m.onOrderQty, m.uom) },
          ]}
        />
      </Card>
    ),

    inventory: () => (
      <Card title="Stock movements of this order">
        <DataTable
          rows={newestTransactions(state).filter(mine)}
          rowKey={(t) => t.id}
          empty="No stock movement yet."
          columns={[
            { label: 'Entry', render: (t) => <RecordId id={t.id} date={formatDateTime(t.timestamp)} /> },
            { label: 'Type', render: (t) => t.type },
            { label: 'Item', render: (t) => state.items.find((i) => i.code === t.itemCode)?.name || t.itemCode },
            { label: 'Stock change', num: true, render: (t) => formatQty(t.qtyChange, t.uom) },
            { label: 'Reserve change', num: true, render: (t) => (t.reserveChange ? formatQty(t.reserveChange, t.uom) : '-') },
            { label: 'Stock after', num: true, render: (t) => formatQty(t.afterQty, t.uom) },
            { label: 'Value', num: true, render: (t) => formatINR(t.totalValue) },
            { label: 'Reference', render: (t) => <><span className="whitespace-nowrap">{t.referenceId}</span><span className="block text-slate-600">{t.performedBy}. {t.remarks}</span></> },
          ]}
        />
      </Card>
    ),

    purchase: () => (
      <>
        <Card
          title="Shortages"
          note={short.length > 0 && !notAsked ? 'The missing quantity is already requested or ordered.' : undefined}
          action={notAsked && needsMaterial && mayRequest ? <Btn tone="primary" onClick={() => erp.requestShortages(order.orderId)}>Request all shortages</Btn> : undefined}
        >
          <DataTable
            rows={short}
            rowKey={(m) => m.itemCode}
            empty="Nothing is short for this order."
            columns={[
              { label: 'Material', render: (m) => <strong>{m.itemName}</strong> },
              { label: 'Short', num: true, render: (m) => `${formatQty(m.shortageQty, m.uom)} ${m.uom}` },
              { label: 'Requested or ordered', num: true, render: (m) => `${formatQty(m.onOrderQty, m.uom)} ${m.uom}` },
              { label: 'Expected cost', num: true, render: (m) => formatINR(m.shortageQty * m.unitCost) },
              { label: 'Supplier', render: (m) => state.items.find((i) => i.code === m.itemCode)?.supplier || '-' },
            ]}
          />
        </Card>
        <Card title="Purchase requests and orders" action={canOpen('procurement') ? <Btn onClick={() => erp.setActiveTab('procurement')}>Open purchases</Btn> : undefined}>
          <DataTable
            rows={state.purchaseRequisitions.filter((p) => p.orderId === order.orderId)}
            rowKey={(p) => p.id}
            empty="No purchase request."
            columns={[
              { label: 'Request', render: (p) => <strong>{p.id}</strong> },
              { label: 'Item', render: (p) => state.items.find((i) => i.code === p.itemCode)?.name || p.itemCode },
              { label: 'Quantity', num: true, render: (p) => `${formatQty(p.requestedQty, p.uom)} ${p.uom}` },
              { label: 'Status', render: (p) => <Badge>{p.status}</Badge> },
              { label: 'Requested by', render: (p) => p.requestedBy },
            ]}
          />
          <DataTable
            rows={state.purchaseOrders.filter((p) => p.orderId === order.orderId)}
            rowKey={(p) => p.poId}
            empty="No purchase order."
            columns={[
              { label: 'Purchase order', render: (p) => <strong>{p.poId}</strong> },
              { label: 'Supplier', render: (p) => p.supplierName },
              { label: 'Items', render: (p) => p.items.map((i) => <span key={i.itemCode} className="block">{state.items.find((x) => x.code === i.itemCode)?.name || i.itemCode}: {i.receivedQty} of {i.orderedQty} received</span>) },
              { label: 'Status', render: (p) => <Badge>{p.status}</Badge> },
              { label: 'Total', num: true, render: (p) => formatINR(p.totalAmount) },
            ]}
          />
        </Card>
      </>
    ),

    schedule: () => (
      <>
        <ExecutionSummary order={order} />
        <WorkOrderPanel order={order} />
        {workOrders.map((w) => <OperationsPanel key={w.woNumber} wo={w} />)}
        {summary && (
          <Card title="Planned schedule" note={`Completion ${formatDateDDMMMYYYY(summary.completionDate)}, ${summary.workingDays} working days`}>
            {summary.scheduleConflicts.map((c) => <p key={c} className="flex items-start gap-2 text-xs text-amber-900"><TriangleAlert className="w-4 h-4 shrink-0" /> {c}</p>)}
            <DataTable
              rows={summary.timeline}
              rowKey={(t, i) => `${t.opSeq}-${i}`}
              empty="No operations planned."
              columns={[
                { label: 'Operation', render: (t) => <><strong>{t.opName}</strong>{t.parallelWithPrev && <span className="text-slate-600"> (parallel)</span>}</> },
                { label: 'Machine', render: (t) => state.machines.find((m) => m.id === t.machineId)?.name || 'Manual' },
                { label: 'Start', render: (t) => formatDateTime(t.start) },
                { label: 'End', render: (t) => formatDateTime(t.end) },
                { label: 'Hours', num: true, render: (t) => t.totalHours },
              ]}
            />
          </Card>
        )}
      </>
    ),

    employees: () => (
      <Card title="Labour hours" note={`${cost.labourHours} hours, ${formatINR(cost.labourCost)}`}>
        {can('manage_workforce') && notYet('Hours can be entered')}
        {can('manage_workforce') && open && openWos.length > 0 && (
          <ActionForm
            submitLabel="Add hours"
            fields={(v) => [
              { name: 'woNumber', label: 'Work order', type: 'select', options: openWos.map((w) => w.woNumber) },
              { name: 'operationCode', label: 'Operation', type: 'select', options: stepOptions(v.woNumber) },
              { name: 'employeeId', label: 'Employee', type: 'select', options: activeStaff.map((e) => ({ value: e.id, label: `${e.name} (${formatRate(e.hourlyRate)}/h)` })) },
              { name: 'date', label: 'Date', type: 'date', value: TODAY_ISO, required: true },
              { name: 'shift', label: 'Shift', type: 'select', options: ['Shift A (8h)', 'Shift B (8h)', 'Shift C (8h)'] },
              { name: 'regularHours', label: 'Regular hours', type: 'number', value: 8 },
              { name: 'overtimeHours', label: 'Overtime hours', type: 'number', value: 0 },
              { name: 'completedQty', label: 'Completed quantity', type: 'number', value: 0 },
              { name: 'remarks', label: 'Remarks' },
            ]}
            onSubmit={(v) =>
              erp.addLabourEntry({
                orderId: order.orderId, woNumber: v.woNumber, operationCode: v.operationCode, employeeId: v.employeeId, date: v.date, shift: v.shift, regularHours: Number(v.regularHours),
                overtimeHours: Number(v.overtimeHours), completedQty: Number(v.completedQty), remarks: v.remarks,
              })
            }
          />
        )}
        <DataTable
          rows={state.labourEntries.filter(mine)}
          rowKey={(l) => l.id}
          empty="No hours recorded yet."
          columns={[
            { label: 'Date', render: (l) => formatDateDDMMMYYYY(l.date) },
            { label: 'Employee', render: (l) => <strong>{l.employeeName}</strong> },
            { label: 'Work order and operation', render: (l) => <RecordId id={l.woNumber}>{stepName(l.woNumber, l.operationCode)}</RecordId> },
            { label: 'Regular', num: true, render: (l) => l.regularHours },
            { label: 'Overtime', num: true, render: (l) => l.overtimeHours },
            { label: 'Rate', num: true, render: (l) => formatRate(l.hourlyRate) },
            { label: 'Cost', num: true, render: (l) => formatINR(l.totalCost) },
            { label: 'Remarks', render: (l) => l.remarks || '-' },
            { label: '', render: (l) => <Entry rec={l}>{reverseBtn('labour', l.id, can('manage_workforce'))}</Entry> },
          ]}
        />
      </Card>
    ),

    machines: () => (
      <Card title="Machine hours" note={`${cost.machineHours} hours, ${formatINR(cost.machineCost)}`}>
        {can('manage_production') && notYet('Machine hours can be entered')}
        {can('manage_production') && open && openWos.length > 0 && (
          <ActionForm
            submitLabel="Add machine hours"
            fields={(v) => {
              const m = state.machines.find((x) => x.id === v.machineId);
              return [
                { name: 'woNumber', label: 'Work order', type: 'select', options: openWos.map((w) => w.woNumber) },
                { name: 'operationCode', label: 'Operation', type: 'select', options: stepOptions(v.woNumber) },
                { name: 'machineId', label: 'Machine', type: 'select', value: openWos[0]?.machineId, options: state.machines.map((x) => ({ value: x.id, label: x.name })) },
                { name: 'date', label: 'Date', type: 'date', value: TODAY_ISO, required: true },
                { name: 'startTime', label: 'Start', type: 'time', value: '08:00' },
                { name: 'endTime', label: 'End', type: 'time', value: '16:00' },
                { name: 'actualHours', label: 'Running hours', type: 'number', value: 8, required: true },
                { name: 'downtimeHours', label: 'Downtime hours', type: 'number', value: 0 },
                { name: 'energyKwh', label: 'Energy (kWh)', type: 'number', value: round2((Number(v.actualHours) || 0) * (m?.powerKw || 0)) },
                { name: 'maintenanceCost', label: 'Maintenance (₹)', type: 'number', value: 0 },
                { name: 'remarks', label: 'Remarks' },
              ];
            }}
            onSubmit={(v) =>
              erp.addMachineUsageLog({
                orderId: order.orderId, woNumber: v.woNumber, operationCode: v.operationCode, machineId: v.machineId, date: v.date, startTime: v.startTime, endTime: v.endTime,
                actualHours: Number(v.actualHours), downtimeHours: Number(v.downtimeHours), energyKwh: Number(v.energyKwh), maintenanceCost: Number(v.maintenanceCost), remarks: v.remarks,
              })
            }
          />
        )}
        <DataTable
          rows={state.machineUsageLogs.filter(mine)}
          rowKey={(m) => m.id}
          empty="No machine hours recorded yet."
          columns={[
            { label: 'Date', render: (m) => formatDateDDMMMYYYY(m.date) },
            { label: 'Machine', render: (m) => <strong>{m.machineName}</strong> },
            { label: 'Work order and operation', render: (m) => <RecordId id={m.woNumber}>{stepName(m.woNumber, m.operationCode)}</RecordId> },
            { label: 'Hours', num: true, render: (m) => m.actualHours },
            { label: 'Downtime', num: true, render: (m) => m.downtimeHours },
            { label: 'kWh', num: true, render: (m) => m.energyKwh },
            { label: 'Running cost', num: true, render: (m) => formatINR(m.operatingCost) },
            { label: 'Energy cost', num: true, render: (m) => formatINR(m.energyCost || 0) },
            { label: 'Maintenance', num: true, render: (m) => formatINR(m.maintenanceCost) },
            { label: '', render: (m) => <Entry rec={m}>{reverseBtn('machine', m.id, can('manage_production'))}</Entry> },
          ]}
        />
      </Card>
    ),

    consumption: () => (
      <>
        {notYet('Material can be given out')}
        {open && openWos.map((w) => <MaterialActions key={w.woNumber} order={order} wo={w} />)}
        <ConsumptionPanel order={order} />
      </>
    ),

    wastage: () => (
      <>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Wastage cost" value={formatINR(cost.wastageCost)} note={`Plan ${formatINR(summary?.wastageCost || 0)}`} />
          <Stat label="Wastage of issued material" value={`${wastagePct}%`} />
          <Stat label="Scrap recovered" value={formatINR(cost.scrapRecoveries)} />
          <Stat label="Lost in rejected units" value={formatINR(cost.rejectionLossValue)} />
        </div>
        <Card title="Use and wastage entries" action={open && openWos.length > 0 && (can('manage_production') || can('manage_inventory')) ? <Btn onClick={() => goTo('consumption')}>Add entry</Btn> : undefined}>
          <DataTable
            rows={(state.materialUsageLogs || []).filter(mine)}
            rowKey={(u) => u.id}
            empty={lineWaste.length > 0 ? '' : 'No use or wastage recorded yet.'}
            columns={[
              { label: 'Date', render: (u) => formatDateDDMMMYYYY(u.date) },
              { label: 'Material', render: (u) => <strong>{state.items.find((i) => i.code === u.itemCode)?.name || u.itemCode}</strong> },
              { label: 'Used', num: true, render: (u) => `${formatQty(u.usedQty, u.uom)} ${u.uom}` },
              { label: 'Wastage', num: true, render: (u) => `${formatQty(u.wastageQty, u.uom)} ${u.uom}` },
              { label: 'Reason', render: (u) => u.reason || '-' },
              { label: 'Recoverable', num: true, render: (u) => formatQty(u.recoverableQty, u.uom) },
              { label: 'Scrap value', num: true, render: (u) => formatINR(u.scrapValue) },
              { label: 'By', render: (u) => `${u.loggedBy}. ${u.remarks}` },
              { label: '', render: (u) => <Entry rec={u}>{reverseBtn('usage', u.id, can('manage_production') || can('manage_inventory'))}</Entry> },
            ]}
          />
          <DataTable
            rows={lineWaste}
            rowKey={(w) => w.id}
            empty=""
            columns={[
              { label: 'Lost at an operation', render: (w) => <RecordId id={w.id} date={formatDateDDMMMYYYY(w.loggedAt)} /> },
              { label: 'Item', render: (w) => <strong>{state.items.find((i) => i.code === w.itemCode)?.name || w.itemCode}</strong> },
              { label: 'Wastage', num: true, render: (w) => `${formatQty(w.wastageQty, w.uom)} ${w.uom}` },
              { label: 'Where and why', render: (w) => [w.stageName, w.category].filter(Boolean).join(', ') },
              { label: 'Cost', num: true, render: (w) => formatINR(w.wastageQty * w.ratePerUnit) },
            ]}
          />
        </Card>
      </>
    ),

    quality: () => <QualityPanel order={order} />,
    finished: () => <FinishedGoodsPanel order={order} />,

    expenses: () => (
      <Card title="Order expenses" note="Enter only costs that are not recorded elsewhere. Labour, machine hours, packing and shipping are added by their own entries.">
        {can('manage_finance') && open && (
          <ActionForm
            submitLabel="Add expense"
            fields={[
              { name: 'category', label: 'Category', type: 'select', options: EXPENSE_CATEGORIES },
              { name: 'description', label: 'Description', required: true },
              { name: 'amount', label: 'Amount (₹)', type: 'number', required: true },
              { name: 'date', label: 'Date', type: 'date', value: TODAY_ISO, required: true },
              { name: 'vendorOrEmployee', label: 'Paid to' },
              { name: 'documentRef', label: 'Bill number' },
              { name: 'paymentStatus', label: 'Payment', type: 'select', options: ['Pending', 'Paid'] },
            ]}
            onSubmit={(v) =>
              erp.addOrderExpense({
                orderId: order.orderId, category: v.category as ExpenseCategory, description: v.description, amount: Number(v.amount), date: v.date, vendorOrEmployee: v.vendorOrEmployee,
                documentRef: v.documentRef, paymentStatus: v.paymentStatus as 'Pending' | 'Paid',
              })
            }
          />
        )}
        <DataTable
          rows={state.orderExpenses.filter((e) => e.orderId === order.orderId)}
          rowKey={(e) => e.id}
          empty="No expense recorded yet."
          columns={[
            { label: 'Date', render: (e) => formatDateDDMMMYYYY(e.date) },
            { label: 'Category', render: (e) => e.category },
            { label: 'Description', render: (e) => <><strong>{e.description}</strong><br /><span className="text-slate-600">{[e.vendorOrEmployee, e.documentRef].filter(Boolean).join(', ')}</span></> },
            { label: 'Amount', num: true, render: (e) => formatINR(e.amount) },
            {
              label: 'Payment',
              render: (e) =>
                can('manage_finance') && !e.reversed && !e.reversalOf ? (
                  <select aria-label={`Payment of ${e.description}`} value={e.paymentStatus} onChange={(ev) => erp.setExpensePaymentStatus(e.id, ev.target.value as 'Pending' | 'Paid')} className={`${inputClass} min-w-28 px-2 text-xs`}>
                    <option>Pending</option>
                    <option>Paid</option>
                  </select>
                ) : (
                  e.paymentStatus
                ),
            },
            { label: '', render: (e) => <Entry rec={e}>{reverseBtn('expense', e.id, can('manage_finance'))}</Entry> },
          ]}
        />
      </Card>
    ),

    costs: () => (
      <>
        <EstimatedVsActual order={order} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Net revenue" value={formatINR(cost.netOrderRevenue)} />
          <Stat label="Actual cost so far" value={formatINR(cost.totalActualOrderCost)} />
          <Stat
            label={order.status === 'Cancelled' ? 'Loss on the cancelled order' : cost.isRealised ? 'Profit on dispatched units' : 'Expected profit'}
            value={formatSignedINR(cost.netProfit)}
            tone={cost.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}
            note={`${cost.profitMarginPct}%. ${formatINR(cost.profitRevenue)} - ${formatINR(cost.profitCost)}`}
          />
          <Stat label="Actual cost per accepted unit" value={cost.costPerAcceptedUnit > 0 ? formatRate(cost.costPerAcceptedUnit) : '-'} note={`${cost.acceptedQty} accepted${cost.unusedMaterialCost > 0 ? `. ${formatINR(cost.unusedMaterialCost)} of material for units not made yet is left out` : ''}`} />
        </div>
        <OrderCharts order={order} breakdown={cost} state={state} />
      </>
    ),

    packaging: () => <PackagingPanel order={order} />,
    dispatch: () => <DispatchPanel order={order} />,

    documents: () => (
      <Card title="Documents">
        <DataTable
          rows={order.documents}
          rowKey={(d) => d.id}
          empty="No document attached yet."
          columns={[
            { label: 'Document', render: (d) => <DocumentLink doc={d} /> },
            { label: 'Category', render: (d) => d.category },
            { label: 'Notes', render: (d) => d.notes || '-' },
            { label: 'Added', render: (d) => `${d.uploadedBy}, ${formatDateTime(d.uploadedAt)}` },
          ]}
        />
        <ActionForm
          submitLabel="Add document"
          columns="sm:grid-cols-3"
          fields={[
            { name: 'name', label: 'Document name', required: true, value: files[0]?.name },
            { name: 'category', label: 'Category', type: 'select', options: ['Customer PO', 'Drawing', 'Quality certificate', 'Invoice', 'Proof of delivery', 'Other'] },
            { name: 'notes', label: 'Notes' },
          ]}
          onSubmit={(v) => {
            const res = erp.addOrderDocument(order.orderId, { name: v.name, category: v.category, notes: v.notes, dataUrl: files[0]?.dataUrl, fileSize: files[0]?.fileSize });
            if (res.ok) setFiles([]);
            return res;
          }}
        >
          {() => <AttachmentPicker files={files} onAdd={(f) => setFiles([f])} onRemove={() => setFiles([])} />}
        </ActionForm>
      </Card>
    ),

    timeline: () => {
      const ids = [order.orderId, ...workOrders.map((w) => w.woNumber)];
      return (
        <>
          <Card title="Status history">
            <DataTable
              rows={[...order.statusHistory].reverse()}
              rowKey={(e, i) => `${e.id}-${i}`}
              empty="No status change yet."
              columns={[
                { label: 'When', render: (e) => <span className="whitespace-nowrap">{formatDateTime(e.timestamp)}</span> },
                { label: 'Status', render: (e) => <Badge>{e.status}</Badge> },
                { label: 'By', render: (e) => e.changedBy },
                { label: 'Remarks', render: (e) => e.remarks },
              ]}
            />
          </Card>
          <Card title="All activity">
            <DataTable
              rows={newestFirst(state.auditLogs.filter((a) => ids.includes(a.entityId) || a.details.includes(order.orderId)))}
              rowKey={(a) => a.id}
              empty="No activity recorded yet."
              columns={[
                { label: 'When', render: (a) => <span className="whitespace-nowrap">{formatDateTime(a.timestamp)}</span> },
                { label: 'By', render: (a) => a.user },
                { label: 'Action', render: (a) => plainWords(a.action) },
                { label: 'Record', render: (a) => a.entityId },
                { label: 'Details', render: (a) => a.details },
              ]}
            />
          </Card>
        </>
      );
    },
  };

  const cancelled = order.status === 'Cancelled';
  const profit = summary?.expectedProfit ?? cost.netProfit;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex items-start gap-3 min-w-0">
          <Btn onClick={onBack} aria-label="Back to the orders" className="shrink-0"><ArrowLeft className="w-4 h-4" /> Orders</Btn>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">{order.orderId}</h2>
              <Badge className={getOrderStatusStyle(order.status)}>{order.status}</Badge>
              {open && order.priority.startsWith('High') && <Badge className="bg-amber-50 text-amber-900 border-amber-300">Urgent</Badge>}
            </div>
            <p className="text-sm text-slate-700 mt-0.5">{order.customerName}: {lines.map((l) => `${l.productName}, ${formatQty(l.qty, l.uom)} ${l.uom}`).join('; ')}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('manage_orders') && open && workOrders.length === 0 && est?.status !== 'Approved' && (
            <Btn onClick={() => setEditing(true)}><Pencil className="w-3.5 h-3.5" /> Edit order</Btn>
          )}
          {canOpen('estimation') && <Btn onClick={() => openEstimate(order.orderId)}><Calculator className="w-3.5 h-3.5" /> Cost estimate</Btn>}
        </div>
      </div>

      <OrderNextStep
        order={order}
        onOpen={goTo}
        actions={{ close: <ReasonButton label="Close order" tone="primary" title={`Close ${order.orderId}`} onConfirm={(r) => erp.updateOrderStatus(order.orderId, 'Closed', r)} /> }}
      />

      <section className="grid grid-cols-2 sm:grid-cols-5 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200" aria-label="Key figures of the order">
        <Figure label="Order value" value={formatINR(cost.netOrderRevenue)} note={`Received ${formatINR(cost.totalPaymentsReceived)}`} onClick={() => goTo('overview')} />
        <Figure label="Order quantity" value={`${progress.orderedQty.toLocaleString('en-IN')} ${order.uom}`} note={lines.length > 1 ? `${lines.length} products` : undefined} onClick={() => goTo('overview')} />
        <Figure label="Estimated total cost" value={formatINR(cost.estimatedTotalCost)} note={est ? est.status : undefined} onClick={() => goTo('estimation')} />
        <Figure label="Actual total cost" value={formatINR(cost.totalActualOrderCost)} note={order.status === 'Closed' ? 'Final' : 'Spent so far'} onClick={() => goTo('costs')} />
        <Figure
          label="Expected profit"
          value={cancelled ? '-' : formatSignedINR(profit)}
          tone={cancelled ? undefined : profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}
          note={cancelled ? `Order cancelled, ${formatINR(cost.totalActualOrderCost)} spent` : cost.isRealised ? `Actual, on dispatched goods: ${formatSignedINR(cost.netProfit)}` : undefined}
          onClick={() => goTo('costs')}
        />
        <Figure
          label="Cost per unit"
          value={summary ? formatRate(summary.estimatedCostPerUnit) : progress.acceptedQty > 0 ? formatRate(cost.costPerAcceptedUnit) : '-'}
          note={!summary ? 'Actual' : progress.acceptedQty > 0 ? `Actual ${formatRate(cost.costPerAcceptedUnit)}` : 'Estimated'}
          onClick={() => goTo('costs')}
        />
        <Figure
          label="Material availability"
          value={short.length > 0 ? `${short.length} short` : 'Available'}
          tone={short.length > 0 ? 'text-rose-700' : 'text-emerald-700'}
          note={short.slice(0, 2).map((m) => m.itemName).join(', ') || undefined}
          onClick={() => goTo('planning')}
        />
        <Figure label="Production progress" value={`${meters[2].pct}%`} note={meters[2].detail} onClick={() => goTo('schedule')} />
        <Figure label="Wastage" value={`${wastagePct}%`} note={formatINR(cost.wastageCost)} onClick={() => goTo('wastage')} />
        <Figure
          label="Expected completion"
          value={deliveredOn ? formatDateDDMMMYYYY(deliveredOn) : summary ? formatDateDDMMMYYYY(summary.completionDate) : '-'}
          tone={late ? 'text-rose-700' : undefined}
          note={<>{deliveredOn ? 'Delivered, needed' : late ? 'Late: needed' : 'Needed'} by <span className="whitespace-nowrap">{formatDateDDMMMYYYY(order.expectedDeliveryDate)}</span></>}
          onClick={() => goTo('schedule')}
        />
      </section>

      <div ref={sections} className="space-y-2 pt-1">
        <GroupedTabs label="Parts of the order" groups={GROUPS} value={tab} onChange={openTab} />
      </div>

      <div key={tab} className="space-y-5">{content[tab]()}</div>
      {editing && <OrderFormModal order={order} onClose={() => setEditing(false)} />}
    </div>
  );
}
