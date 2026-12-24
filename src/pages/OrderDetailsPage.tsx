import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Plus,
  Trash2,
} from 'lucide-react';
import { OrderCharts } from '../components/OrderCharts';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatQty,
  formatSignedINR,
  TODAY_ISO,
} from '../data/initialErpData';
import {
  CustomerOrder,
  ExpenseCategory,
  OrderStatus,
  QualityCheckParam,
} from '../types/erp';
import {
  calculateOrderCostBreakdown,
  calculateOrderMrp,
  getOrderStatusStyle,
} from '../utils/costingEngine';

type OrderTab =
  | 'overview'
  | 'materials'
  | 'inventory'
  | 'production'
  | 'employees'
  | 'machines'
  | 'qc'
  | 'costing'
  | 'packaging'
  | 'dispatch'
  | 'documents'
  | 'history';

const ALL_ORDER_STATUSES: OrderStatus[] = [
  'Draft',
  'Confirmed',
  'Planning',
  'Material Procurement',
  'Material Ready',
  'Production In Progress',
  'Quality Inspection',
  'Rework Required',
  'Production Completed',
  'Packaging',
  'Ready for Dispatch',
  'Dispatched',
  'Delivered',
  'Closed',
  'Cancelled',
];

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Production Overhead',
  'Electricity',
  'Maintenance',
  'Outsourced Processing',
  'Tooling',
  'Procurement & Logistics',
  'Packaging',
  'Delivery',
  'Other',
];

const ORDER_TABS: Array<{ id: OrderTab; label: string }> = [
  { id: 'overview', label: '1. Overview' },
  { id: 'materials', label: '2. Materials & BOM' },
  { id: 'inventory', label: '3. Inventory' },
  { id: 'production', label: '4. Production' },
  { id: 'employees', label: '5. Employees' },
  { id: 'machines', label: '6. Machines' },
  { id: 'qc', label: '7. Quality Control' },
  { id: 'costing', label: '8. Expenses & Costing' },
  { id: 'packaging', label: '9. Packaging' },
  { id: 'dispatch', label: '10. Dispatch & Delivery' },
  { id: 'documents', label: '11. Documents' },
  { id: 'history', label: '12. Activity History' },
];

export function OrderDetailsPage({
  order,
  onBack,
}: {
  order: CustomerOrder;
  onBack: () => void;
}) {
  const {
    state,
    updateOrderStatus,
    addOrderPayment,
    addOrderDocument,
    createPurchaseRequisition,
    createWorkOrderForOrder,
    commitMaterialIssue,
    addLabourEntry,
    addMachineUsageLog,
    addOrderExpense,
    deleteOrderExpense,
    recordQualityInspection,
    recordPackaging,
    recordDispatch,
    confirmDelivery,
    openMesForWorkOrder,
  } = useErp();

  const [tab, setTab] = useState<OrderTab>('overview');

  // Status update
  const [nextStatus, setNextStatus] = useState<OrderStatus>(order.status);
  const [statusRemarks, setStatusRemarks] = useState('');

  // Payment form
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState('NEFT');
  const [payRef, setPayRef] = useState('');
  const [payType, setPayType] = useState<'Advance' | 'Partial' | 'Final' | 'Refund'>('Partial');

  // Material Issue form
  const [issueMatCode, setIssueMatCode] = useState(order.bomSnapshot[0]?.childItemCode || '');
  const [issueQty, setIssueQty] = useState<number>(0);
  const [issueReturnQty, setIssueReturnQty] = useState<number>(0);
  const [issueWasteQty, setIssueWasteQty] = useState<number>(0);

  // Labour form
  const [labEmpId, setLabEmpId] = useState(state.employees[0]?.id || '');
  const [labOpCode, setLabOpCode] = useState('OP-03');
  const [labRegHrs, setLabRegHrs] = useState<number>(8);
  const [labOtHrs, setLabOtHrs] = useState<number>(0);
  const [labDoneQty, setLabDoneQty] = useState<number>(order.orderQty);
  const [labRemarks, setLabRemarks] = useState('');

  // Machine form
  const [machId, setMachId] = useState(state.machines[0]?.id || '');
  const [machStart, setMachStart] = useState('08:00');
  const [machEnd, setMachEnd] = useState('16:00');
  const [machHours, setMachHours] = useState<number>(8);
  const [machDown, setMachDown] = useState<number>(0);
  const [machKwh, setMachKwh] = useState<number>(95);
  const [machMaint, setMachMaint] = useState<number>(0);
  const [machRemarks, setMachRemarks] = useState('');

  // QC form
  const [qcInspected, setQcInspected] = useState<number>(order.orderQty);
  const [qcAccepted, setQcAccepted] = useState<number>(order.orderQty);
  const [qcRejected, setQcRejected] = useState<number>(0);
  const [qcRework, setQcRework] = useState<number>(0);
  const [qcDefect, setQcDefect] = useState('None');
  const [qcInspector, setQcInspector] = useState('Prakash Vaghela');
  const [qcRemarks, setQcRemarks] = useState('');

  // Expense form
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('Electricity');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState<number>(0);
  const [expVendor, setExpVendor] = useState('');
  const [expRef, setExpRef] = useState('');
  const [expPayStatus, setExpPayStatus] = useState<'Pending' | 'Paid'>('Paid');
  const [expFilterCat, setExpFilterCat] = useState<string>('ALL');

  // Packaging form
  const pkgItems = useMemo(
    () => state.items.filter((i) => i.category === 'Packaging Materials' || i.type === 'raw'),
    [state.items]
  );
  const [pkgQty, setPkgQty] = useState<number>(order.orderQty);
  const [pkgMatCode, setPkgMatCode] = useState(
    pkgItems.find((i) => i.code === 'MTR-PK-BOX')?.code || pkgItems[0]?.code || ''
  );
  const [pkgMatUsed, setPkgMatUsed] = useState<number>(order.orderQty);
  const [pkgLabour, setPkgLabour] = useState<number>(950);
  const [pkgEmp, setPkgEmp] = useState('Haresh Parmar');

  // Dispatch form
  const [dspQty, setDspQty] = useState<number>(order.orderQty);
  const [dspTransporter, setDspTransporter] = useState('Patel Freightlines');
  const [dspVehicle, setDspVehicle] = useState('');
  const [dspShipping, setDspShipping] = useState<number>(2500);
  const [dspDeliveryExp, setDspDeliveryExp] = useState<number>(400);
  const [dspInv, setDspInv] = useState('');
  const [dspTrack, setDspTrack] = useState('');

  // Document form
  const [docName, setDocName] = useState('');
  const [docCat, setDocCat] = useState('Customer PO');
  const [docNotes, setDocNotes] = useState('');

  // Delivery POD state
  const [podAck, setPodAck] = useState('');
  const [podRef, setPodRef] = useState('');

  const mrpRows = useMemo(
    () => calculateOrderMrp(order, state.items, state.customerOrders),
    [order, state.items, state.customerOrders]
  );

  const breakdown = useMemo(
    () => calculateOrderCostBreakdown(order, state),
    [order, state]
  );

  const linkedWoSet = useMemo(() => new Set(order.linkedWoNumbers), [order.linkedWoNumbers]);
  const linkedWos = useMemo(
    () => state.workOrders.filter((w) => linkedWoSet.has(w.woNumber)),
    [state.workOrders, linkedWoSet]
  );
  const orderInvTxns = useMemo(
    () =>
      state.inventoryTransactions.filter(
        (t) => t.orderId === order.orderId || (t.woNumber && linkedWoSet.has(t.woNumber))
      ),
    [state.inventoryTransactions, order.orderId, linkedWoSet]
  );
  const orderLabour = useMemo(
    () =>
      state.labourEntries.filter(
        (l) => l.orderId === order.orderId || linkedWoSet.has(l.woNumber)
      ),
    [state.labourEntries, order.orderId, linkedWoSet]
  );
  const orderMachLogs = useMemo(
    () =>
      state.machineUsageLogs.filter(
        (m) => m.orderId === order.orderId || linkedWoSet.has(m.woNumber)
      ),
    [state.machineUsageLogs, order.orderId, linkedWoSet]
  );
  const orderQcs = useMemo(
    () => state.qualityInspections.filter((q) => q.orderId === order.orderId),
    [state.qualityInspections, order.orderId]
  );
  const orderExpenses = useMemo(
    () =>
      state.orderExpenses.filter(
        (e) => e.orderId === order.orderId && (expFilterCat === 'ALL' || e.category === expFilterCat)
      ),
    [state.orderExpenses, order.orderId, expFilterCat]
  );
  const orderPackaging = useMemo(
    () => state.packagingRecords.filter((p) => p.orderId === order.orderId),
    [state.packagingRecords, order.orderId]
  );
  const orderDispatches = useMemo(
    () => state.dispatchRecords.filter((d) => d.orderId === order.orderId),
    [state.dispatchRecords, order.orderId]
  );
  const orderIssues = useMemo(
    () =>
      state.materialIssues.filter(
        (m) => m.orderId === order.orderId || linkedWoSet.has(m.woNumber)
      ),
    [state.materialIssues, order.orderId, linkedWoSet]
  );
  const fgItem = state.items.find((i) => i.code === order.productCode);

  const primaryWo = linkedWos[0]?.woNumber || '';

  const handleStatusUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    updateOrderStatus(order.orderId, nextStatus, statusRemarks);
    setStatusRemarks('');
  };

  const handleIssueMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryWo) {
      createWorkOrderForOrder(order.orderId);
      return;
    }
    if (!issueMatCode || issueQty <= 0) return;
    commitMaterialIssue({
      woNumber: primaryWo,
      orderId: order.orderId,
      itemCode: issueMatCode,
      openingQty: issueQty,
      additionalQty: 0,
      returnedQty: issueReturnQty,
      wastageQty: issueWasteQty,
      scrapType: 'Process Wastage',
    });
    setIssueQty(0);
    setIssueReturnQty(0);
    setIssueWasteQty(0);
  };

  const handleAddQc = (e: React.FormEvent) => {
    e.preventDefault();
    const defaultChecklist: QualityCheckParam[] = [
      { parameter: 'Dimensional Check', specification: 'Per Drawing Spec', actual: 'Checked', passed: qcRejected === 0 },
      { parameter: 'Surface / Visual Finish', specification: 'No cracks / porosity', actual: qcDefect || 'Clean', passed: qcRejected === 0 },
    ];
    recordQualityInspection({
      orderId: order.orderId,
      woNumber: primaryWo || 'DIRECT-QC',
      itemCode: order.productCode,
      inspectedQty: qcInspected,
      acceptedQty: qcAccepted,
      rejectedQty: qcRejected,
      reworkQty: qcRework,
      defectCategory: qcDefect,
      status: qcRejected === 0 && qcRework === 0 ? 'Approved' : qcAccepted > 0 ? 'Conditionally Approved' : qcRework > 0 ? 'Rework Required' : 'Rejected',
      inspector: qcInspector,
      remarks: qcRemarks,
      checklist: defaultChecklist,
    });
    setQcRemarks('');
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Orders</span>
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 font-mono">
                {order.orderId}
              </h2>
              <span className={`border text-xs font-semibold px-2.5 py-0.5 rounded-md ${getOrderStatusStyle(order.status)}`}>
                {order.status}
              </span>
              <span className="text-xs text-slate-500 font-mono">
                {order.customerName} · Due {formatDateDDMMMYYYY(order.expectedDeliveryDate)}
              </span>
            </div>
            <p className="text-sm text-slate-600 mt-1">
              {order.productName} ({order.productCode}) · <strong>{formatQty(order.orderQty, order.uom)} {order.uom}</strong> @ {formatINR(order.unitSellingPrice)} = <strong>{formatINR(order.orderValue)}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-right font-mono tabular-nums text-xs">
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
            <p className="text-slate-500">Actual Cost</p>
            <p className="text-sm font-bold text-slate-900">{formatINR(breakdown.totalActualOrderCost)}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
            <p className="text-slate-500">Net Profit / Margin</p>
            <p className={`text-sm font-bold ${breakdown.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              {formatSignedINR(breakdown.netProfit)} ({breakdown.profitMarginPct}%)
            </p>
          </div>
        </div>
      </div>

      {/* 12-Tab Strip */}
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg min-w-max">
          {ORDER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* === TAB 1: OVERVIEW === */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Order Value (Net)</p>
              <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">{formatINR(breakdown.netOrderRevenue)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5 font-mono">Paid: {formatINR(breakdown.totalPaymentsReceived)}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Estimated vs Actual Cost</p>
              <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">{formatINR(breakdown.totalActualOrderCost)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5 font-mono">Est: {formatINR(breakdown.estimatedTotalCost)}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-xs text-slate-500">QC Accepted / Rejected</p>
              <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
                {breakdown.acceptedQty} <span className="text-sm text-rose-700">/ {breakdown.rejectedQty}</span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 font-mono">Yield: {breakdown.yieldPct}%</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Dispatched / Delivered</p>
              <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
                {breakdown.dispatchedQty} / {breakdown.deliveredQty} {order.uom}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 font-mono">Balance Due: {formatINR(breakdown.balanceReceivable)}</p>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-6 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">Customer & Order Information</h3>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div><dt className="text-slate-500">Customer</dt><dd className="font-semibold text-slate-900">{order.customerName}</dd></div>
                <div><dt className="text-slate-500">Contact</dt><dd className="text-slate-800">{order.customerContact || '—'}</dd></div>
                <div className="col-span-2"><dt className="text-slate-500">Delivery Address</dt><dd className="text-slate-800">{order.customerAddress || '—'}</dd></div>
                <div><dt className="text-slate-500">Order Date</dt><dd className="font-mono">{formatDateDDMMMYYYY(order.orderDate)}</dd></div>
                <div><dt className="text-slate-500">Expected Delivery</dt><dd className="font-mono">{formatDateDDMMMYYYY(order.expectedDeliveryDate)}</dd></div>
                <div><dt className="text-slate-500">BOM Snapshot</dt><dd className="font-mono font-semibold text-blue-800">{order.bomVersionSnapshot}</dd></div>
                <div><dt className="text-slate-500">Priority</dt><dd className="font-semibold">{order.priority}</dd></div>
                <div className="col-span-2"><dt className="text-slate-500">Special Instructions</dt><dd className="text-slate-700">{order.specialInstructions || 'None'}</dd></div>
              </dl>

              <form onSubmit={handleStatusUpdate} className="pt-4 border-t border-slate-100 space-y-2.5">
                <p className="text-xs font-bold text-slate-800">Update Order Lifecycle Status</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="ord-status-sel" className="sr-only">Order Status</label>
                    <select
                      id="ord-status-sel"
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as OrderStatus)}
                      className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold"
                    >
                      {ALL_ORDER_STATUSES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    placeholder="Remarks for audit log..."
                    value={statusRemarks}
                    onChange={(e) => setStatusRemarks(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer">
                  Update Status
                </button>
              </form>
            </section>

            <section className="lg:col-span-6 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">Payments Received (Separate from Revenue)</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 text-left">
                      <th className="py-2 px-2">Date</th>
                      <th className="py-2 px-2">Type</th>
                      <th className="py-2 px-2">Ref / Method</th>
                      <th className="py-2 px-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {order.payments.length === 0 ? (
                      <tr><td colSpan={4} className="py-4 text-center text-slate-500 font-sans">No payments recorded yet.</td></tr>
                    ) : order.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 px-2">{formatDateDDMMMYYYY(p.date)}</td>
                        <td className="py-2 px-2 font-sans font-semibold">{p.type}</td>
                        <td className="py-2 px-2">{p.reference} · {p.method}</td>
                        <td className="py-2 px-2 text-right font-semibold">{formatINR(p.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (payAmount <= 0) return;
                  addOrderPayment(order.orderId, { date: TODAY_ISO, amount: payAmount, method: payMethod, reference: payRef || 'MANUAL', type: payType });
                  setPayAmount(0);
                  setPayRef('');
                }}
                className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-5 gap-2 items-end"
              >
                <div>
                  <label htmlFor="pay-amt" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Amount (₹)</label>
                  <input id="pay-amt" type="number" min={1} value={payAmount || ''} onChange={(e) => setPayAmount(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono" required />
                </div>
                <div>
                  <label htmlFor="pay-type" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Type</label>
                  <select id="pay-type" value={payType} onChange={(e) => setPayType(e.target.value as typeof payType)} className="w-full rounded border border-slate-300 px-2 py-1 text-xs">
                    <option value="Advance">Advance</option>
                    <option value="Partial">Partial</option>
                    <option value="Final">Final</option>
                    <option value="Refund">Refund</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pay-method" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Method</label>
                  <select id="pay-method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1 text-xs">
                    <option value="NEFT">NEFT</option>
                    <option value="RTGS">RTGS</option>
                    <option value="UPI">UPI</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pay-ref" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Ref / UTR</label>
                  <input id="pay-ref" type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="UTR / Chq" className="w-full rounded border border-slate-300 px-2 py-1 text-xs font-mono" />
                </div>
                <button type="submit" className="px-3 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold cursor-pointer">
                  Add Payment
                </button>
              </form>
            </section>
          </div>
        </div>
      )}

      {/* === TAB 2: MATERIALS & BOM + MRP === */}
      {tab === 'materials' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Locked Order BOM Snapshot & Live MRP Check</h3>
                <p className="text-xs text-slate-500">Version: {order.bomVersionSnapshot}. Future BOM edits do not alter this order.</p>
              </div>
              {!primaryWo && (
                <button type="button" onClick={() => createWorkOrderForOrder(order.orderId)} className="px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold cursor-pointer">
                  Create Production Job
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Material</th>
                    <th className="py-2.5 px-3 text-right">Required</th>
                    <th className="py-2.5 px-3 text-right">Issued</th>
                    <th className="py-2.5 px-3 text-right">Avail Stock</th>
                    <th className="py-2.5 px-3 text-right">Reserved (Others)</th>
                    <th className="py-2.5 px-3 text-right">Free Stock</th>
                    <th className="py-2.5 px-3 text-right">Shortage</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {mrpRows.map((m) => {
                    const issued = orderIssues.filter((i) => i.itemCode === m.childItemCode).reduce((s, i) => s + i.consumedQty, 0);
                    return (
                      <tr key={m.childItemCode}>
                        <td className="py-2.5 px-3 font-sans">
                          <p className="font-semibold text-slate-900">{m.itemName}</p>
                          <p className="text-[11px] font-mono text-slate-500">{m.childItemCode} · {m.supplier}</p>
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold">{formatQty(m.requiredQty, m.uom)} {m.uom}</td>
                        <td className="py-2.5 px-3 text-right text-blue-800">{formatQty(issued, m.uom)} {m.uom}</td>
                        <td className="py-2.5 px-3 text-right">{formatQty(m.availableStock, m.uom)}</td>
                        <td className="py-2.5 px-3 text-right text-slate-500">{formatQty(m.reservedOtherOrders, m.uom)}</td>
                        <td className="py-2.5 px-3 text-right">{formatQty(m.freeStock, m.uom)}</td>
                        <td className={`py-2.5 px-3 text-right font-bold ${m.shortageQty > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {m.shortageQty > 0 ? `${formatQty(m.shortageQty, m.uom)} ${m.uom}` : 'OK'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {m.shortageQty > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                createPurchaseRequisition({
                                  orderId: order.orderId,
                                  itemCode: m.childItemCode,
                                  requestedQty: m.shortageQty,
                                  remarks: `MRP shortage for ${order.orderId}`,
                                })
                              }
                              className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-sans font-semibold cursor-pointer"
                            >
                              Raise PR
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Issue Materials to Production (Auto-Deducts Once)</h3>
            <form onSubmit={handleIssueMaterial} className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
              <div className="sm:col-span-2">
                <label htmlFor="ord-iss-mat" className="block text-xs font-semibold text-slate-700 mb-1">Material</label>
                <select id="ord-iss-mat" value={issueMatCode} onChange={(e) => setIssueMatCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs">
                  {order.bomSnapshot.map((b) => (
                    <option key={b.childItemCode} value={b.childItemCode}>{b.childItemCode} — {b.itemName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ord-iss-qty" className="block text-xs font-semibold text-slate-700 mb-1">Issue Qty</label>
                <input id="ord-iss-qty" type="number" min={0} step={0.1} value={issueQty || ''} onChange={(e) => setIssueQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono" required />
              </div>
              <div>
                <label htmlFor="ord-iss-ret" className="block text-xs font-semibold text-slate-700 mb-1">Return / Waste</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input id="ord-iss-ret" type="number" min={0} step={0.1} placeholder="Ret" value={issueReturnQty || ''} onChange={(e) => setIssueReturnQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono" />
                  <input type="number" min={0} step={0.1} placeholder="Waste" aria-label="Waste Qty" value={issueWasteQty || ''} onChange={(e) => setIssueWasteQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono" />
                </div>
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer">
                {primaryWo ? 'Issue & Deduct' : 'Create WO First'}
              </button>
            </form>
          </section>
        </div>
      )}

      {/* === TAB 3: INVENTORY TRANSACTIONS === */}
      {tab === 'inventory' && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">Order-Linked Inventory Transaction History</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2.5 px-3">TXN & Date</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Item</th>
                  <th className="py-2.5 px-3 text-right">Change</th>
                  <th className="py-2.5 px-3 text-right">Before → After</th>
                  <th className="py-2.5 px-3 text-right">Value</th>
                  <th className="py-2.5 px-3">By / Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {orderInvTxns.length === 0 ? (
                  <tr><td colSpan={7} className="py-6 text-center text-slate-500 font-sans">No inventory transactions recorded for this order yet.</td></tr>
                ) : orderInvTxns.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-3"><p className="font-bold text-slate-900">{t.id}</p><p className="text-[11px] text-slate-500">{formatDateDDMMMYYYY(t.txnDate)}</p></td>
                    <td className="py-2.5 px-3 font-sans font-semibold">{t.type}</td>
                    <td className="py-2.5 px-3">{t.itemCode}</td>
                    <td className={`py-2.5 px-3 text-right font-bold ${t.qtyChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {t.qtyChange > 0 ? '+' : ''}{formatQty(t.qtyChange, t.uom)} {t.uom}
                    </td>
                    <td className="py-2.5 px-3 text-right">{formatQty(t.beforeQty, t.uom)} → {formatQty(t.afterQty, t.uom)}</td>
                    <td className="py-2.5 px-3 text-right">{formatINR(t.totalValue)}</td>
                    <td className="py-2.5 px-3 font-sans text-slate-600">{t.performedBy} · {t.remarks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* === TAB 4: PRODUCTION === */}
      {tab === 'production' && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Linked Production Jobs (Work Orders)</h3>
              <p className="text-xs text-slate-500">Each production job inherits the product&rsquo;s routing operations and lot reconciliation tree.</p>
            </div>
            <button type="button" onClick={() => createWorkOrderForOrder(order.orderId)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              <span>Create Production Job</span>
            </button>
          </div>
          {linkedWos.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No production job linked yet. Click &ldquo;Create Production Job&rdquo; above to start shopfloor execution.</p>
          ) : (
            <div className="space-y-3">
              {linkedWos.map((wo) => (
                <div key={wo.woNumber} className="border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="font-mono font-bold text-slate-900">{wo.woNumber} · {wo.batchNumber}</p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Qty: {wo.requiredQty} {wo.uom} · Status: <strong>{wo.status}</strong> · Machine: {wo.machineId} · {wo.routing.length} ops
                    </p>
                  </div>
                  <button type="button" onClick={() => openMesForWorkOrder(wo.woNumber)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer">
                    <span>Open WIP Matrix</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* === TAB 5: EMPLOYEES & LABOUR === */}
      {tab === 'employees' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Record Employee Hours & Labour Cost</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addLabourEntry({
                  date: TODAY_ISO,
                  orderId: order.orderId,
                  woNumber: primaryWo || order.orderId,
                  operationCode: labOpCode,
                  employeeId: labEmpId,
                  shift: 'Shift A (06:00 - 14:00)',
                  regularHours: labRegHrs,
                  overtimeHours: labOtHrs,
                  completedQty: labDoneQty,
                  remarks: labRemarks,
                });
                setLabRemarks('');
              }}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div className="col-span-2">
                <label htmlFor="ol-emp" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Employee</label>
                <select id="ol-emp" value={labEmpId} onChange={(e) => setLabEmpId(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs">
                  {state.employees.map((em) => (
                    <option key={em.id} value={em.id}>{em.name} (₹{em.hourlyRate}/hr)</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ol-op" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Operation</label>
                <input id="ol-op" type="text" value={labOpCode} onChange={(e) => setLabOpCode(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ol-reg" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Reg Hrs</label>
                <input id="ol-reg" type="number" min={0} step={0.5} value={labRegHrs} onChange={(e) => setLabRegHrs(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ol-ot" className="block text-[11px] font-semibold text-slate-600 mb-0.5">OT Hrs</label>
                <input id="ol-ot" type="number" min={0} step={0.5} value={labOtHrs} onChange={(e) => setLabOtHrs(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ol-qty" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Done Qty</label>
                <input id="ol-qty" type="number" min={0} value={labDoneQty} onChange={(e) => setLabDoneQty(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div className="col-span-2 sm:col-span-5">
                <label htmlFor="ol-rem" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Remarks</label>
                <input id="ol-rem" type="text" value={labRemarks} onChange={(e) => setLabRemarks(e.target.value)} placeholder="Shift task notes..." className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <button type="submit" className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-semibold cursor-pointer">
                Log Hours
              </button>
            </form>
          </section>

          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex justify-between items-center text-xs">
              <h3 className="text-sm font-bold text-slate-900">Labour Log</h3>
              <span className="font-mono font-bold">Total: {breakdown.labourHours}h · {formatINR(breakdown.labourCost)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3">Op</th>
                    <th className="py-2.5 px-3 text-right">Reg + OT</th>
                    <th className="py-2.5 px-3 text-right">Rate</th>
                    <th className="py-2.5 px-3 text-right">Labour Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {orderLabour.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-3">{formatDateDDMMMYYYY(l.date)}</td>
                      <td className="py-2.5 px-3 font-sans font-semibold">{l.employeeName}</td>
                      <td className="py-2.5 px-3">{l.operationCode}</td>
                      <td className="py-2.5 px-3 text-right">{l.regularHours}h + {l.overtimeHours}h</td>
                      <td className="py-2.5 px-3 text-right">₹{l.hourlyRate}/hr</td>
                      <td className="py-2.5 px-3 text-right font-bold">{formatINR(l.totalCost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* === TAB 6: MACHINES === */}
      {tab === 'machines' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Record Machine Operating Hours & Energy</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addMachineUsageLog({
                  date: TODAY_ISO,
                  orderId: order.orderId,
                  woNumber: primaryWo || order.orderId,
                  machineId: machId,
                  startTime: machStart,
                  endTime: machEnd,
                  actualHours: machHours,
                  downtimeHours: machDown,
                  energyKwh: machKwh,
                  maintenanceCost: machMaint,
                  remarks: machRemarks,
                });
                setMachRemarks('');
              }}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div className="col-span-2">
                <label htmlFor="om-m" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Machine</label>
                <select id="om-m" value={machId} onChange={(e) => setMachId(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs">
                  {state.machines.map((m) => (
                    <option key={m.id} value={m.id}>{m.id} — {m.name} (₹{m.hourlyCost}/hr)</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="om-h" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Run Hrs</label>
                <input id="om-h" type="number" min={0.5} step={0.5} value={machHours} onChange={(e) => setMachHours(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="om-d" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Downtime (h)</label>
                <input id="om-d" type="number" min={0} step={0.25} value={machDown} onChange={(e) => setMachDown(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="om-e" className="block text-[11px] font-semibold text-slate-600 mb-0.5">kWh / Maint ₹</label>
                <div className="grid grid-cols-2 gap-1">
                  <input id="om-e" type="number" min={0} value={machKwh} onChange={(e) => setMachKwh(Number(e.target.value))} className="w-full rounded border border-slate-300 px-1.5 py-1.5 text-xs font-mono" />
                  <input type="number" min={0} value={machMaint} onChange={(e) => setMachMaint(Number(e.target.value))} aria-label="Maintenance Cost" className="w-full rounded border border-slate-300 px-1.5 py-1.5 text-xs font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <div>
                  <label htmlFor="om-st" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Start</label>
                  <input id="om-st" type="text" value={machStart} onChange={(e) => setMachStart(e.target.value)} className="w-full rounded border border-slate-300 px-1.5 py-1.5 text-xs font-mono" />
                </div>
                <div>
                  <label htmlFor="om-en" className="block text-[11px] font-semibold text-slate-600 mb-0.5">End</label>
                  <input id="om-en" type="text" value={machEnd} onChange={(e) => setMachEnd(e.target.value)} className="w-full rounded border border-slate-300 px-1.5 py-1.5 text-xs font-mono" />
                </div>
              </div>
              <button type="submit" className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-semibold cursor-pointer">
                Log Usage
              </button>
            </form>
          </section>

          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex justify-between items-center text-xs">
              <h3 className="text-sm font-bold text-slate-900">Machine Usage History</h3>
              <span className="font-mono font-bold">Total: {breakdown.machineHours}h · {formatINR(breakdown.machineCost)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Machine</th>
                    <th className="py-2.5 px-3 text-right">Hours / Down</th>
                    <th className="py-2.5 px-3 text-right">Energy</th>
                    <th className="py-2.5 px-3 text-right">Maint</th>
                    <th className="py-2.5 px-3 text-right">Total Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {orderMachLogs.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-3">{formatDateDDMMMYYYY(m.date)}</td>
                      <td className="py-2.5 px-3 font-sans font-semibold">{m.machineId} · {m.machineName}</td>
                      <td className="py-2.5 px-3 text-right">{m.actualHours}h / {m.downtimeHours}h</td>
                      <td className="py-2.5 px-3 text-right">{m.energyKwh} kWh</td>
                      <td className="py-2.5 px-3 text-right">{formatINR(m.maintenanceCost)}</td>
                      <td className="py-2.5 px-3 text-right font-bold">{formatINR(m.operatingCost + m.maintenanceCost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* === TAB 7: QUALITY CONTROL === */}
      {tab === 'qc' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Record Quality Inspection (Accepted Units → Finished Goods)</h3>
            <form onSubmit={handleAddQc} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
              <div>
                <label htmlFor="qc-insp" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Inspected</label>
                <input id="qc-insp" type="number" min={1} value={qcInspected} onChange={(e) => setQcInspected(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" required />
              </div>
              <div>
                <label htmlFor="qc-acc" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Accepted (→FG)</label>
                <input id="qc-acc" type="number" min={0} value={qcAccepted} onChange={(e) => setQcAccepted(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" required />
              </div>
              <div>
                <label htmlFor="qc-rej" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Rejected</label>
                <input id="qc-rej" type="number" min={0} value={qcRejected} onChange={(e) => setQcRejected(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="qc-rw" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Rework</label>
                <input id="qc-rw" type="number" min={0} value={qcRework} onChange={(e) => setQcRework(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="qc-def" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Defect Category</label>
                <input id="qc-def" type="text" value={qcDefect} onChange={(e) => setQcDefect(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label htmlFor="qc-insp-by" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Inspector</label>
                <input id="qc-insp-by" type="text" value={qcInspector} onChange={(e) => setQcInspector(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label htmlFor="qc-rem" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Inspection Remarks</label>
                <input id="qc-rem" type="text" value={qcRemarks} onChange={(e) => setQcRemarks(e.target.value)} placeholder="Tolerance notes, rework instructions..." className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <button type="submit" className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer">
                Save QC & Post FG
              </button>
            </form>
            <p className="text-[11px] text-slate-500">
              Strict rule: Accepted + Rejected + Rework must equal Inspected Qty. Rejected units never enter Finished Goods stock.
            </p>
          </section>

          {orderQcs.map((q) => (
            <section key={q.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-sm font-bold text-slate-900">{q.id} · {q.status}</p>
                  <p className="text-xs text-slate-500">{formatDateDDMMMYYYY(q.date)} · Inspector: {q.inspector} · {q.postedToFg ? 'Accepted units posted to FG stock' : 'Not posted to FG'}</p>
                </div>
                <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                  <span className="text-emerald-700 font-bold">Acc: {q.acceptedQty}</span>
                  <span className="text-rose-700 font-bold">Rej: {q.rejectedQty}</span>
                  <span className="text-amber-700 font-bold">Rw: {q.reworkQty}</span>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                {q.checklist.map((c) => (
                  <div key={c.parameter} className={`rounded border p-2 ${c.passed ? 'border-emerald-200 bg-emerald-50/40' : 'border-rose-200 bg-rose-50/40'}`}>
                    <p className="font-semibold text-slate-900">{c.parameter}</p>
                    <p className="text-[11px] text-slate-600">Spec: {c.specification}</p>
                    <p className="text-[11px] font-mono">Actual: <strong>{c.actual}</strong></p>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* === TAB 8: COMPLETE EXPENSES & COSTING DASHBOARD === */}
      {tab === 'costing' && (
        <div className="space-y-5">
          {/* Cost Hierarchy Summary */}
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-3 font-mono tabular-nums text-xs">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="font-sans text-slate-500">Manufacturing Cost</p>
              <p className="text-lg font-bold text-slate-900 mt-1">{formatINR(breakdown.manufacturingCost)}</p>
              <p className="font-sans text-[11px] text-slate-500 mt-0.5">Mat + Lab + Mach + OH + Scrap</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="font-sans text-slate-500">Direct Order Cost</p>
              <p className="text-lg font-bold text-slate-900 mt-1">{formatINR(breakdown.directOrderCost)}</p>
              <p className="font-sans text-[11px] text-slate-500 mt-0.5">+ Pack + Delivery + Logistics</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="font-sans text-slate-500">Total Actual Cost</p>
              <p className="text-lg font-bold text-slate-900 mt-1">{formatINR(breakdown.totalActualOrderCost)}</p>
              <p className="font-sans text-[11px] text-slate-500 mt-0.5">Cost/unit: {formatINR(breakdown.costPerAcceptedUnit)}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="font-sans text-slate-500">Gross Profit</p>
              <p className={`text-lg font-bold mt-1 ${breakdown.grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {formatSignedINR(breakdown.grossProfit)}
              </p>
              <p className="font-sans text-[11px] text-slate-500 mt-0.5">Contribution: {formatSignedINR(breakdown.orderContribution)}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="font-sans text-slate-500">Net Profit / Margin</p>
              <p className={`text-lg font-bold mt-1 ${breakdown.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {formatSignedINR(breakdown.netProfit)}
              </p>
              <p className="font-sans text-[11px] text-slate-500 mt-0.5">Margin: {breakdown.profitMarginPct}%</p>
            </div>
          </section>

          {/* All 6 Charts */}
          <OrderCharts order={order} breakdown={breakdown} state={state} />

          {/* Add Custom Expense */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Add Order Expense (Electricity, Tooling, Logistics, Overheads, Other)</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (expAmount <= 0 || !expDesc.trim()) return;
                addOrderExpense({
                  orderId: order.orderId,
                  woNumber: primaryWo || undefined,
                  category: expCategory,
                  description: expDesc.trim(),
                  amount: expAmount,
                  date: TODAY_ISO,
                  vendorOrEmployee: expVendor.trim() || 'Direct',
                  paymentStatus: expPayStatus,
                  documentRef: expRef.trim() || '—',
                });
                setExpDesc('');
                setExpAmount(0);
                setExpVendor('');
                setExpRef('');
              }}
              className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div>
                <label htmlFor="ex-cat" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Category</label>
                <select id="ex-cat" value={expCategory} onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs">
                  {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="ex-desc" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Description</label>
                <input id="ex-desc" type="text" value={expDesc} onChange={(e) => setExpDesc(e.target.value)} required placeholder="e.g. Electricity batch charges" className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label htmlFor="ex-amt" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Amount (₹)</label>
                <input id="ex-amt" type="number" min={1} value={expAmount || ''} onChange={(e) => setExpAmount(Number(e.target.value))} required className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ex-vnd" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Vendor</label>
                <input id="ex-vnd" type="text" value={expVendor} onChange={(e) => setExpVendor(e.target.value)} placeholder="Vendor name" className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label htmlFor="ex-ref" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Doc Ref</label>
                <input id="ex-ref" type="text" value={expRef} onChange={(e) => setExpRef(e.target.value)} placeholder="Bill / Voucher" className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ex-pay" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Payment Status</label>
                <select id="ex-pay" value={expPayStatus} onChange={(e) => setExpPayStatus(e.target.value as 'Pending' | 'Paid')} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs">
                  <option value="Paid">Paid</option>
                  <option value="Pending">Pending</option>
                </select>
              </div>
              <button type="submit" className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-semibold cursor-pointer sm:col-span-2">
                Add Expense
              </button>
            </form>
          </section>

          {/* Transaction-Wise Expense Table */}
          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Recorded Order Expenses Ledger</h3>
              <select aria-label="Filter expenses by category" value={expFilterCat} onChange={(e) => setExpFilterCat(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1 text-xs">
                <option value="ALL">All Categories</option>
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Date & ID</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Vendor / Status</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orderExpenses.length === 0 ? (
                    <tr><td colSpan={6} className="py-6 text-center text-slate-500">No custom expense entries matching filter.</td></tr>
                  ) : orderExpenses.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2.5 px-3 font-mono">{e.id}<br /><span className="text-[11px] text-slate-500">{formatDateDDMMMYYYY(e.date)}</span></td>
                      <td className="py-2.5 px-3 font-semibold">{e.category}</td>
                      <td className="py-2.5 px-3">{e.description}</td>
                      <td className="py-2.5 px-3">{e.vendorOrEmployee} · {e.paymentStatus}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold">{formatINR(e.amount)}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button type="button" onClick={() => deleteOrderExpense(e.id)} className="text-rose-700 hover:underline inline-flex items-center gap-1 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* === TAB 9: PACKAGING === */}
      {tab === 'packaging' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Record Packaging Batch (Auto-Deducts Packaging Stock)</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                recordPackaging({
                  orderId: order.orderId,
                  batchNo: `PKB-${Date.now().toString().slice(-4)}`,
                  itemCode: order.productCode,
                  packedQty: pkgQty,
                  packagingItemCode: pkgMatCode,
                  packagingQtyUsed: pkgMatUsed,
                  packagingLabourCost: pkgLabour,
                  responsibleEmployee: pkgEmp,
                  remarks: 'Packed for customer dispatch',
                });
              }}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div>
                <label htmlFor="pk-qty" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Packed Qty</label>
                <input id="pk-qty" type="number" min={1} value={pkgQty} onChange={(e) => setPkgQty(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" required />
              </div>
              <div className="col-span-2">
                <label htmlFor="pk-mat" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Packaging Material</label>
                <select id="pk-mat" value={pkgMatCode} onChange={(e) => setPkgMatCode(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs">
                  {pkgItems.map((i) => <option key={i.code} value={i.code}>{i.code} — {i.name} ({i.stockFree} free)</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="pk-used" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Mat Qty Used</label>
                <input id="pk-used" type="number" min={0} value={pkgMatUsed} onChange={(e) => setPkgMatUsed(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="pk-lab" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Labour Cost (₹)</label>
                <input id="pk-lab" type="number" min={0} value={pkgLabour} onChange={(e) => setPkgLabour(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="pk-emp" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Handled By</label>
                <input id="pk-emp" type="text" value={pkgEmp} onChange={(e) => setPkgEmp(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <button type="submit" className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-semibold cursor-pointer">
                Save Packaging
              </button>
            </form>
          </section>

          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex justify-between items-center text-xs">
              <h3 className="text-sm font-bold text-slate-900">Packaging Batches</h3>
              <span className="font-mono font-bold">Total: {breakdown.packedQty} packed · {formatINR(breakdown.packagingTotalCost)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Batch & Date</th>
                    <th className="py-2.5 px-3 text-right">Qty Packed</th>
                    <th className="py-2.5 px-3 text-right">Material Cost</th>
                    <th className="py-2.5 px-3 text-right">Labour Cost</th>
                    <th className="py-2.5 px-3 text-right">Total Cost</th>
                    <th className="py-2.5 px-3">Handled By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {orderPackaging.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-3">{p.id} · {formatDateDDMMMYYYY(p.date)}</td>
                      <td className="py-2.5 px-3 text-right font-bold">{p.packedQty}</td>
                      <td className="py-2.5 px-3 text-right">{formatINR(p.packagingMaterialCost)}</td>
                      <td className="py-2.5 px-3 text-right">{formatINR(p.packagingLabourCost)}</td>
                      <td className="py-2.5 px-3 text-right font-bold">{formatINR(p.totalPackagingCost)}</td>
                      <td className="py-2.5 px-3 font-sans">{p.responsibleEmployee}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* === TAB 10: DISPATCH & DELIVERY === */}
      {tab === 'dispatch' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">Confirm Dispatch (Deducts Finished Goods Stock on Confirmation)</h3>
              <span className="font-mono text-xs text-slate-600">
                Available FG Stock ({order.productCode}): <strong>{fgItem?.stockFree ?? 0} {order.uom}</strong>
              </span>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                recordDispatch({
                  orderId: order.orderId,
                  itemCode: order.productCode,
                  quantity: dspQty,
                  transportCompany: dspTransporter,
                  vehicleNumber: dspVehicle || 'TBD',
                  shippingCost: dspShipping,
                  deliveryExpense: dspDeliveryExp,
                  invoiceNo: dspInv || `INV-${order.orderId}`,
                  trackingNo: dspTrack || `TRK-${Date.now().toString().slice(-5)}`,
                  remarks: 'Customer order dispatch',
                });
              }}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end"
            >
              <div>
                <label htmlFor="ds-qty" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Dispatch Qty</label>
                <input id="ds-qty" type="number" min={1} value={dspQty} onChange={(e) => setDspQty(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" required />
              </div>
              <div>
                <label htmlFor="ds-tr" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Transporter</label>
                <input id="ds-tr" type="text" value={dspTransporter} onChange={(e) => setDspTransporter(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs" />
              </div>
              <div>
                <label htmlFor="ds-veh" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Vehicle No</label>
                <input id="ds-veh" type="text" value={dspVehicle} onChange={(e) => setDspVehicle(e.target.value)} placeholder="GJ-03-..." className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ds-sh" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Shipping (₹)</label>
                <input id="ds-sh" type="number" min={0} value={dspShipping} onChange={(e) => setDspShipping(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ds-ex" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Other Exp (₹)</label>
                <input id="ds-ex" type="number" min={0} value={dspDeliveryExp} onChange={(e) => setDspDeliveryExp(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ds-inv" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Invoice No</label>
                <input id="ds-inv" type="text" value={dspInv} onChange={(e) => setDspInv(e.target.value)} placeholder={`INV-${order.orderId}`} className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <div>
                <label htmlFor="ds-trk" className="block text-[11px] font-semibold text-slate-600 mb-0.5">Tracking No</label>
                <input id="ds-trk" type="text" value={dspTrack} onChange={(e) => setDspTrack(e.target.value)} placeholder="LR / AWB No" className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono" />
              </div>
              <button type="submit" className="px-3 py-1.5 rounded bg-blue-700 text-white text-xs font-semibold cursor-pointer">
                Confirm Dispatch
              </button>
            </form>
          </section>

          {orderDispatches.map((d) => (
            <section key={d.dispatchId} className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
              <div className="space-y-1">
                <p className="font-mono font-bold text-slate-900 text-sm">
                  {d.dispatchId} · {d.status} ({d.quantity} {order.uom})
                </p>
                <p className="text-slate-600">
                  {d.transportCompany} ({d.vehicleNumber}) · Track: <span className="font-mono">{d.trackingNo}</span> · Inv: <span className="font-mono">{d.invoiceNo}</span>
                </p>
                <p className="font-mono text-slate-500">
                  Shipping: {formatINR(d.shippingCost)} · Delivery Exp: {formatINR(d.deliveryExpense)} · Delivered: {d.deliveredQty}/{d.quantity}
                </p>
              </div>
              {d.status !== 'Delivered' ? (
                <div className="flex items-center gap-2">
                  <input type="text" placeholder="Signed by..." value={podAck} onChange={(e) => setPodAck(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-xs w-32" />
                  <input type="text" placeholder="POD Ref" value={podRef} onChange={(e) => setPodRef(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-xs w-24 font-mono" />
                  <button
                    type="button"
                    onClick={() => confirmDelivery(d.dispatchId, d.quantity, podAck || 'Customer Confirmed', podRef || `POD-${d.dispatchId}`)}
                    className="px-3 py-1.5 rounded bg-emerald-700 text-white font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Mark Delivered
                  </button>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-emerald-800 font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{d.acknowledgement || 'Delivered'} ({formatDateDDMMMYYYY(d.deliveryDate)})</span>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {/* === TAB 11: DOCUMENTS === */}
      {tab === 'documents' && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Order Documents & Attachments</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!docName.trim()) return;
              addOrderDocument(order.orderId, { name: docName.trim(), category: docCat, notes: docNotes.trim() });
              setDocName('');
              setDocNotes('');
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
          >
            <input type="text" required placeholder="Document filename (e.g. Drawing_Rev2.pdf)" value={docName} onChange={(e) => setDocName(e.target.value)} className="rounded border border-slate-300 px-3 py-1.5 text-xs" />
            <select value={docCat} onChange={(e) => setDocCat(e.target.value)} className="rounded border border-slate-300 px-3 py-1.5 text-xs">
              <option value="Customer PO">Customer PO</option>
              <option value="Drawing / Spec">Drawing / Spec</option>
              <option value="QC Report">QC Report</option>
              <option value="Invoice">Invoice</option>
              <option value="Proof of Delivery">Proof of Delivery</option>
            </select>
            <input type="text" placeholder="Notes" value={docNotes} onChange={(e) => setDocNotes(e.target.value)} className="rounded border border-slate-300 px-3 py-1.5 text-xs" />
            <button type="submit" className="px-3 py-1.5 rounded bg-slate-900 text-white text-xs font-semibold cursor-pointer">
              Attach Reference
            </button>
          </form>

          <div className="divide-y divide-slate-100 text-xs">
            {order.documents.length === 0 ? (
              <p className="py-4 text-slate-500">No documents attached yet.</p>
            ) : order.documents.map((doc) => (
              <div key={doc.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <p className="font-mono font-semibold text-slate-900">{doc.name}</p>
                  <p className="text-[11px] text-slate-500">{doc.category} · {doc.uploadedBy} · {formatDateDDMMMYYYY(doc.uploadedAt)} · {doc.notes}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* === TAB 12: ACTIVITY HISTORY === */}
      {tab === 'history' && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Complete Status & Activity Timeline</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {[...order.statusHistory].reverse().map((ev) => (
              <div key={ev.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className={`inline-block border px-2 py-0.5 rounded-md font-semibold text-[11px] mr-2 ${getOrderStatusStyle(ev.status)}`}>
                    {ev.status}
                  </span>
                  <span className="text-slate-700">{ev.remarks}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {ev.changedBy} · {ev.timestamp}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
