import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Btn, Card, Column, DataTable, GroupedTabs, inputClass, PageTitle, TabGroup } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatDateTime, formatINR, formatNum, formatQty, formatRate, formatSignedINR, plainWords } from '../data/initialErpData';
import { calculateOrderCostBreakdown, downloadCsv, OrderCostBreakdown } from '../utils/costingEngine';
import { getMaterialPositions, MaterialPosition, newestFirst, newestTransactions, round2 } from '../utils/orderProgress';
import { AuditLogEntry, CustomerOrder, DispatchRecord, ErpPersistentState, InventoryTransaction, ItemMaster, LabourEntry, MachineUsageLog, PackagingRecord, PurchaseOrder, WastageLog } from '../types/erp';

const GROUPS: TabGroup[] = [
  { id: 'money', label: 'Orders and money', tabs: [{ id: 'order-pl', label: 'Order profit and loss' }, { id: 'customer-sales', label: 'Customer sales' }] },
  {
    id: 'material',
    label: 'Material',
    tabs: [
      { id: 'inv-val', label: 'Inventory valuation' },
      { id: 'stock-mov', label: 'Stock movements' },
      { id: 'consumption', label: 'Material consumption' },
      { id: 'purchase', label: 'Purchases' },
      { id: 'wastage', label: 'Wastage and rejections' },
    ],
  },
  { id: 'production', label: 'Production', tabs: [{ id: 'labour', label: 'Labour cost' }, { id: 'machine', label: 'Machine use' }] },
  { id: 'delivery-group', label: 'Packing and delivery', tabs: [{ id: 'packaging', label: 'Packaging cost' }, { id: 'delivery', label: 'Delivery expenses' }] },
  { id: 'control', label: 'Control', tabs: [{ id: 'audit', label: 'Audit log' }] },
];

interface Col<T> {
  label: string;
  /** The heading in the table, if the name in the CSV file is too technical there. */
  head?: string;
  /** The plain value, for the CSV file and the search. */
  value: (row: T) => string | number;
  /** How the table shows it, if not as the plain value. */
  show?: (row: T) => React.ReactNode;
  num?: boolean;
  /** Writes the total of the column below the table. */
  sum?: (total: number) => string;
  /** Left out of the table to keep it readable. */
  csvOnly?: boolean;
}

/** One report: the table, its search and its CSV file all come from the same list of columns. */
function Report<T>({ title, note, file, rows, rowKey, cols, empty, onRowClick }: { title: string; note: string; file: string; rows: T[]; rowKey: (row: T) => string; cols: Array<Col<T>>; empty: string; onRowClick?: (row: T) => void }) {
  const { addToast } = useErp();
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const found = q ? rows.filter((r) => cols.some((c) => String(c.value(r)).toLowerCase().includes(q))) : rows;
  const shown = cols.filter((c) => !c.csvOnly);
  const columns: Array<Column<T>> = shown.map((c) => ({ label: c.head || c.label, num: c.num, render: c.show || c.value }));

  return (
    <Card
      title={title}
      note={note}
      action={
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          <input type="search" aria-label="Search in this report" placeholder="Search in this report" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} sm:w-56`} />
          <Btn
            tone="primary"
            disabled={found.length === 0}
            onClick={() => {
              downloadCsv(`${file}.csv`, cols.map((c) => c.label), found.map((r) => cols.map((c) => c.value(r))));
              addToast(`${title}: ${found.length} ${found.length === 1 ? 'line' : 'lines'} saved as a CSV file. It opens in Excel.`, 'success');
            }}
          >
            <Download className="w-4 h-4" /> Export CSV
          </Btn>
        </div>
      }
    >
      <DataTable
        rows={found}
        rowKey={rowKey}
        empty={q ? 'Nothing fits this search.' : empty}
        onRowClick={onRowClick}
        columns={columns}
        footer={
          shown.some((c) => c.sum) && (
            <tr>
              {shown.map((c, i) => (
                <td key={c.label} data-label={c.head || c.label} className={`py-2 px-2.5 ${c.num ? 'text-right tabular-nums whitespace-nowrap' : ''}`}>
                  {i === 0 ? 'Total' : c.sum ? c.sum(found.reduce((s, r) => s + Number(c.value(r)), 0)) : null}
                </td>
              ))}
              {onRowClick && <td />}
            </tr>
          )
        }
      />
    </Card>
  );
}

/** Codes and dates stay on one line. */
const oneLine = (x: React.ReactNode) => (typeof x === 'string' && x.length <= 20 && !x.includes(' ') ? 'whitespace-nowrap' : '');
const two = (main: React.ReactNode, below: React.ReactNode) => (
  <>
    {oneLine(main) ? <span className="whitespace-nowrap">{main}</span> : main}
    {below && <span className={`block text-slate-600 ${oneLine(below)}`}>{below}</span>}
  </>
);
const idCell = (id: string, date?: string) => two(<strong className="whitespace-nowrap text-slate-900">{id}</strong>, date && formatDateDDMMMYYYY(date));
const signed = (n: number, text: string) => `${n > 0 ? '+' : ''}${text}`;

const customerSales = (state: ErpPersistentState) => {
  const byName = new Map<string, { name: string; orders: number; sales: number; cost: number; revenue: number; dispatchedCost: number; profit: number; expected: number }>();
  for (const o of state.customerOrders.filter((x) => x.status !== 'Cancelled')) {
    const b = calculateOrderCostBreakdown(o, state);
    const s = byName.get(o.customerName) || { name: o.customerName, orders: 0, sales: 0, cost: 0, revenue: 0, dispatchedCost: 0, profit: 0, expected: 0 };
    byName.set(o.customerName, {
      ...s,
      orders: s.orders + 1,
      sales: s.sales + b.netOrderRevenue,
      cost: s.cost + b.totalActualOrderCost,
      revenue: s.revenue + b.realizedRevenue,
      dispatchedCost: s.dispatchedCost + b.costOfDispatched,
      profit: s.profit + (b.isRealised ? b.netProfit : 0),
      expected: s.expected + (b.isRealised ? 0 : b.netProfit),
    });
  }
  return [...byName.values()].sort((a, b) => b.sales - a.sales);
};

export function ReportsPage() {
  const { state, view, show, openOrderDetails } = useErp();
  const report = GROUPS.flatMap((g) => g.tabs).find((t) => t.id === view.section)?.id || 'order-pl';
  const itemName = (code: string) => state.items.find((i) => i.code === code)?.name || code;
  const itemCell = (code: string) => two(<strong>{itemName(code)}</strong>, code);
  const profit = (n: number, text: string) => <strong className={n >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{text}</strong>;

  const content: Record<string, () => React.ReactNode> = {
    'order-pl': () => (
      <Report<{ order: CustomerOrder; b: OrderCostBreakdown }>
        title="Order profit and loss"
        note="Before anything is dispatched, the profit is the expected one."
        file="order-profit-loss-report"
        rows={state.customerOrders.map((order) => ({ order, b: calculateOrderCostBreakdown(order, state) }))}
        rowKey={({ order }) => order.orderId}
        empty="No orders yet."
        onRowClick={({ order }) => openOrderDetails(order.orderId, 'costs')}
        cols={[
          { label: 'Order', value: ({ order }) => order.orderId, show: ({ order }) => two(<strong className="whitespace-nowrap text-blue-800">{order.orderId}</strong>, order.status) },
          { label: 'Customer', value: ({ order }) => order.customerName, show: ({ order }) => two(order.customerName, order.productName) },
          { label: 'Product', csvOnly: true, value: ({ order }) => order.productName },
          { label: 'Quantity', csvOnly: true, value: ({ order }) => order.orderQty },
          { label: 'Order value', num: true, value: ({ b }) => b.netOrderRevenue, show: ({ b }) => formatINR(b.netOrderRevenue), sum: formatINR },
          { label: 'Value before discount and changes', csvOnly: true, value: ({ order }) => order.orderValue },
          { label: 'Estimated cost', num: true, value: ({ b }) => b.estimatedTotalCost, show: ({ b }) => formatINR(b.estimatedTotalCost), sum: formatINR },
          { label: 'Production cost', num: true, value: ({ b }) => b.manufacturingCost, show: ({ b }) => formatINR(b.manufacturingCost), sum: formatINR },
          { label: 'Direct order cost', csvOnly: true, value: ({ b }) => b.directOrderCost },
          { label: 'Total cost so far', num: true, value: ({ b }) => b.totalActualOrderCost, show: ({ b }) => formatINR(b.totalActualOrderCost), sum: formatINR },
          {
            label: 'Profit', num: true, value: ({ b }) => b.netProfit,
            show: ({ order, b }) => two(profit(b.netProfit, `${formatSignedINR(b.netProfit)} (${b.profitMarginPct}%)`), order.status === 'Cancelled' ? 'order cancelled' : b.isRealised ? 'on dispatched goods' : 'expected'),
          },
          { label: 'Margin %', csvOnly: true, value: ({ b }) => b.profitMarginPct },
          { label: 'Status', csvOnly: true, value: ({ order }) => order.status },
          { label: 'Profit based on', csvOnly: true, value: ({ order, b }) => (order.status === 'Cancelled' ? 'Cancelled' : b.isRealised ? 'Dispatched goods' : 'Expected') },
          { label: 'Revenue counted', csvOnly: true, value: ({ b }) => b.profitRevenue },
          { label: 'Cost counted', csvOnly: true, value: ({ b }) => b.profitCost },
        ]}
      />
    ),

    'customer-sales': () => (
      <Report
        title="Customer sales"
        note="Cancelled orders are left out."
        file="customer-sales-report"
        rows={customerSales(state)}
        rowKey={(s) => s.name}
        empty="No orders yet."
        cols={[
          { label: 'Customer', value: (s) => s.name, show: (s) => <strong>{s.name}</strong> },
          { label: 'Orders', num: true, value: (s) => s.orders, sum: formatNum },
          { label: 'Sales value', num: true, value: (s) => s.sales, show: (s) => formatINR(s.sales), sum: formatINR },
          { label: 'Cost so far', num: true, value: (s) => s.cost, show: (s) => formatINR(s.cost), sum: formatINR },
          { label: 'Dispatched revenue', num: true, value: (s) => s.revenue, show: (s) => formatINR(s.revenue), sum: formatINR },
          { label: 'Cost of dispatched goods', num: true, value: (s) => s.dispatchedCost, show: (s) => formatINR(s.dispatchedCost), sum: formatINR },
          { label: 'Profit on dispatched goods', num: true, value: (s) => s.profit, show: (s) => profit(s.profit, formatSignedINR(s.profit)), sum: formatSignedINR },
          { label: 'Expected profit on open orders', num: true, value: (s) => s.expected, show: (s) => formatSignedINR(s.expected), sum: formatSignedINR },
        ]}
      />
    ),

    'inv-val': () => (
      <Report<ItemMaster>
        title="Inventory valuation"
        note="Physical stock at its average cost."
        file="inventory-valuation-report"
        rows={state.items}
        rowKey={(i) => i.code}
        empty="No items yet."
        cols={[
          { label: 'Item code', head: 'Item', value: (i) => i.code, show: (i) => two(<strong>{i.name}</strong>, i.code) },
          { label: 'Name', csvOnly: true, value: (i) => i.name },
          { label: 'Category', value: (i) => i.category || i.type },
          { label: 'Unit', csvOnly: true, value: (i) => i.uom },
          { label: 'In store', num: true, value: (i) => i.stockFree, show: (i) => `${formatQty(i.stockFree, i.uom)} ${i.uom}` },
          { label: 'Reserved', num: true, value: (i) => i.reservedStock || 0, show: (i) => formatQty(i.reservedStock || 0, i.uom) },
          { label: 'Average cost', num: true, value: (i) => i.avgCost || i.unitRate, show: (i) => formatRate(i.avgCost || i.unitRate) },
          { label: 'Stock value', num: true, value: (i) => Math.round(i.stockFree * (i.avgCost || i.unitRate)), show: (i) => <strong>{formatINR(i.stockFree * (i.avgCost || i.unitRate))}</strong>, sum: formatINR },
        ]}
      />
    ),

    'stock-mov': () => (
      <Report<InventoryTransaction>
        title="Stock movements"
        note="Every change of the stock, the newest first."
        file="stock-movement-report"
        rows={newestTransactions(state)}
        rowKey={(t) => t.id}
        empty="No stock movement yet."
        cols={[
          { label: 'Entry', value: (t) => t.id, show: (t) => idCell(t.id, t.txnDate) },
          { label: 'Date', csvOnly: true, value: (t) => t.txnDate },
          { label: 'Type', value: (t) => t.type },
          { label: 'Item', value: (t) => t.itemCode, show: (t) => itemCell(t.itemCode) },
          { label: 'Item name', csvOnly: true, value: (t) => itemName(t.itemCode) },
          {
            label: 'Change', num: true, value: (t) => t.qtyChange,
            show: (t) => <strong className={t.qtyChange > 0 ? 'text-emerald-700' : t.qtyChange < 0 ? 'text-rose-700' : ''}>{signed(t.qtyChange, formatQty(t.qtyChange, t.uom))} {t.uom}</strong>,
          },
          { label: 'Reserve change', num: true, value: (t) => t.reserveChange || 0, show: (t) => (t.reserveChange ? signed(t.reserveChange, formatQty(t.reserveChange, t.uom)) : '-') },
          { label: 'Stock before', num: true, value: (t) => t.beforeQty, show: (t) => formatQty(t.beforeQty, t.uom) },
          { label: 'Stock after', num: true, value: (t) => t.afterQty, show: (t) => formatQty(t.afterQty, t.uom) },
          { label: 'Value', num: true, value: (t) => t.totalValue, show: (t) => formatINR(t.totalValue) },
          { label: 'Reference', head: 'Reference, by', value: (t) => t.referenceId, show: (t) => two(t.referenceId, t.performedBy) },
          { label: 'By', csvOnly: true, value: (t) => t.performedBy },
        ]}
      />
    ),

    consumption: () => (
      <Report<{ order: CustomerOrder; m: MaterialPosition }>
        title="Material consumption"
        note="Planned and actual material of the customer orders."
        file="material-consumption-report"
        rows={state.customerOrders.flatMap((order) => getMaterialPositions(state, order).map((m) => ({ order, m }))).filter(({ m }) => m.issuedQty > 0)}
        rowKey={({ order, m }) => `${order.orderId}-${m.itemCode}`}
        empty="No material was issued for an order yet."
        onRowClick={({ order }) => openOrderDetails(order.orderId, 'consumption')}
        cols={[
          { label: 'Order', value: ({ order }) => order.orderId, show: ({ order }) => two(<strong className="whitespace-nowrap text-blue-800">{order.orderId}</strong>, order.customerName) },
          { label: 'Customer', csvOnly: true, value: ({ order }) => order.customerName },
          { label: 'Item code', head: 'Material', value: ({ m }) => m.itemCode, show: ({ m }) => two(<strong>{m.itemName}</strong>, m.itemCode) },
          { label: 'Name', csvOnly: true, value: ({ m }) => m.itemName },
          { label: 'Unit', csvOnly: true, value: ({ m }) => m.uom },
          { label: 'Planned', num: true, value: ({ m }) => m.plannedIssueQty, show: ({ m }) => `${formatQty(m.plannedIssueQty, m.uom)} ${m.uom}` },
          { label: 'Issued', num: true, value: ({ m }) => m.issuedQty, show: ({ m }) => formatQty(m.issuedQty, m.uom) },
          { label: 'Returned', num: true, value: ({ m }) => m.returnedQty, show: ({ m }) => formatQty(m.returnedQty, m.uom) },
          { label: 'Used', num: true, value: ({ m }) => m.usedQty, show: ({ m }) => formatQty(m.usedQty, m.uom) },
          { label: 'Wasted', num: true, value: ({ m }) => m.wastageQty, show: ({ m }) => formatQty(m.wastageQty, m.uom) },
          { label: 'Recoverable scrap', csvOnly: true, value: ({ m }) => m.recoverableQty },
          { label: 'Still in production', num: true, value: ({ m }) => m.onFloorQty, show: ({ m }) => formatQty(m.onFloorQty, m.uom) },
          { label: 'Planned cost', csvOnly: true, value: ({ m }) => round2(m.netIssuedValue - m.costVariance) },
          { label: 'Actual cost', num: true, value: ({ m }) => m.netIssuedValue, show: ({ m }) => <strong>{formatINR(m.netIssuedValue)}</strong>, sum: formatINR },
          { label: 'Against the plan', num: true, value: ({ m }) => m.costVariance, show: ({ m }) => <span className={m.costVariance > 0 ? 'text-rose-700' : 'text-emerald-700'}>{formatSignedINR(m.costVariance)}</span>, sum: formatSignedINR },
        ]}
      />
    ),

    purchase: () => (
      <Report<PurchaseOrder>
        title="Purchases"
        note="All purchase orders with their costs."
        file="purchase-report"
        rows={state.purchaseOrders}
        rowKey={(p) => p.poId}
        empty="No purchase order yet."
        cols={[
          { label: 'Purchase order', value: (p) => p.poId, show: (p) => idCell(p.poId, p.orderDate) },
          { label: 'Supplier', value: (p) => p.supplierName },
          { label: 'For', value: (p) => p.orderId || 'General stock' },
          { label: 'Date', csvOnly: true, value: (p) => p.orderDate },
          { label: 'Goods', num: true, value: (p) => p.subtotal, show: (p) => formatINR(p.subtotal) },
          { label: 'Tax', num: true, value: (p) => p.taxAmount, show: (p) => formatINR(p.taxAmount) },
          { label: 'Transport', num: true, value: (p) => p.freightCost, show: (p) => formatINR(p.freightCost) },
          { label: 'Total', num: true, value: (p) => p.totalAmount, show: (p) => <strong>{formatINR(p.totalAmount)}</strong> },
          { label: 'Status', value: (p) => p.status },
          { label: 'Payment', value: (p) => p.paymentStatus },
        ]}
      />
    ),

    wastage: () => (
      <Report<WastageLog>
        title="Wastage and rejections"
        note="Material that was lost in production."
        file="wastage-rejections-report"
        rows={state.wastageLogs}
        rowKey={(w) => w.id}
        empty="No wastage was entered yet."
        cols={[
          { label: 'Entry', value: (w) => w.id, show: (w) => idCell(w.id, w.loggedAt) },
          { label: 'Date', csvOnly: true, value: (w) => w.loggedAt },
          { label: 'Work order', value: (w) => w.woNumber },
          { label: 'Item', value: (w) => w.itemCode, show: (w) => itemCell(w.itemCode) },
          { label: 'Item name', csvOnly: true, value: (w) => itemName(w.itemCode) },
          { label: 'Step', value: (w) => w.stageName },
          { label: 'Reason', value: (w) => w.category || '-' },
          { label: 'Kind of scrap', value: (w) => w.scrapType },
          { label: 'Wasted', num: true, value: (w) => w.wastageQty, show: (w) => <strong className="text-rose-700">{formatQty(w.wastageQty, w.uom)} {w.uom}</strong> },
          { label: 'Unit', csvOnly: true, value: (w) => w.uom },
          { label: 'Price per unit', csvOnly: true, value: (w) => w.ratePerUnit },
          { label: 'Cost', num: true, value: (w) => round2(w.wastageQty * w.ratePerUnit), show: (w) => formatINR(w.wastageQty * w.ratePerUnit), sum: formatINR },
        ]}
      />
    ),

    labour: () => (
      <Report<LabourEntry>
        title="Labour cost"
        note="All working hours that were entered."
        file="employee-labour-report"
        rows={state.labourEntries}
        rowKey={(l) => l.id}
        empty="No working hours were entered yet."
        cols={[
          { label: 'Entry', csvOnly: true, value: (l) => l.id },
          { label: 'Date', value: (l) => l.date, show: (l) => formatDateDDMMMYYYY(l.date) },
          { label: 'Employee', value: (l) => l.employeeName, show: (l) => <strong>{l.employeeName}</strong> },
          { label: 'Work order', value: (l) => l.woNumber, show: (l) => two(l.woNumber, l.orderId) },
          { label: 'Operation', value: (l) => l.operationCode },
          { label: 'Regular hours', num: true, value: (l) => l.regularHours, sum: formatNum },
          { label: 'Overtime hours', num: true, value: (l) => l.overtimeHours, sum: formatNum },
          { label: 'Rate per hour', num: true, value: (l) => l.hourlyRate, show: (l) => formatRate(l.hourlyRate) },
          { label: 'Cost', num: true, value: (l) => l.totalCost, show: (l) => <strong>{formatINR(l.totalCost)}</strong>, sum: formatINR },
        ]}
      />
    ),

    machine: () => (
      <Report<MachineUsageLog>
        title="Machine use"
        note="Running hours, downtime and cost of the machines."
        file="machine-utilization-report"
        rows={state.machineUsageLogs}
        rowKey={(m) => m.id}
        empty="No machine hours were entered yet."
        cols={[
          { label: 'Entry', csvOnly: true, value: (m) => m.id },
          { label: 'Date', value: (m) => m.date, show: (m) => formatDateDDMMMYYYY(m.date) },
          { label: 'Machine ID', csvOnly: true, value: (m) => m.machineId },
          { label: 'Machine', value: (m) => m.machineName, show: (m) => two(<strong>{m.machineName}</strong>, m.machineId) },
          { label: 'Order', csvOnly: true, value: (m) => m.orderId || '' },
          { label: 'Work order', value: (m) => m.woNumber, show: (m) => two(m.woNumber, m.orderId) },
          { label: 'Running hours', num: true, value: (m) => m.actualHours, sum: formatNum },
          { label: 'Downtime hours', num: true, value: (m) => m.downtimeHours, sum: formatNum },
          { label: 'Energy (kWh)', num: true, value: (m) => m.energyKwh, show: (m) => formatNum(m.energyKwh), sum: formatNum },
          { label: 'Running cost', num: true, value: (m) => m.operatingCost, show: (m) => formatINR(m.operatingCost), sum: formatINR },
          { label: 'Maintenance', num: true, value: (m) => m.maintenanceCost, show: (m) => formatINR(m.maintenanceCost), sum: formatINR },
          { label: 'Total', num: true, value: (m) => round2(m.operatingCost + m.maintenanceCost), show: (m) => <strong>{formatINR(m.operatingCost + m.maintenanceCost)}</strong>, sum: formatINR },
        ]}
      />
    ),

    packaging: () => (
      <Report<PackagingRecord>
        title="Packaging cost"
        note="Packing material and labour per packing entry."
        file="packaging-cost-report"
        rows={state.packagingRecords}
        rowKey={(p) => p.id}
        empty="Nothing was packed yet."
        onRowClick={(p) => openOrderDetails(p.orderId, 'packaging')}
        cols={[
          { label: 'Entry', value: (p) => p.id, show: (p) => idCell(p.id, p.date) },
          { label: 'Date', csvOnly: true, value: (p) => p.date },
          { label: 'Order', value: (p) => p.orderId },
          { label: 'Batch', value: (p) => p.batchNo },
          { label: 'Item', value: (p) => p.itemCode, show: (p) => itemCell(p.itemCode) },
          { label: 'Packed', num: true, value: (p) => p.packedQty, show: (p) => formatNum(p.packedQty) },
          { label: 'Material', num: true, value: (p) => p.packagingMaterialCost, show: (p) => formatINR(p.packagingMaterialCost), sum: formatINR },
          { label: 'Labour', num: true, value: (p) => p.packagingLabourCost, show: (p) => formatINR(p.packagingLabourCost), sum: formatINR },
          { label: 'Total', num: true, value: (p) => p.totalPackagingCost, show: (p) => <strong>{formatINR(p.totalPackagingCost)}</strong>, sum: formatINR },
          { label: 'Packed by', value: (p) => p.responsibleEmployee },
        ]}
      />
    ),

    delivery: () => (
      <Report<DispatchRecord>
        title="Delivery expenses"
        note="Shipping and delivery cost per dispatch."
        file="delivery-expenses-report"
        rows={state.dispatchRecords}
        rowKey={(d) => d.dispatchId}
        empty="Nothing was dispatched yet."
        onRowClick={(d) => openOrderDetails(d.orderId, 'dispatch')}
        cols={[
          { label: 'Dispatch', value: (d) => d.dispatchId, show: (d) => idCell(d.dispatchId, d.dispatchDate) },
          { label: 'Date', csvOnly: true, value: (d) => d.dispatchDate },
          { label: 'Order', value: (d) => d.orderId },
          { label: 'Transporter', value: (d) => d.transportCompany, show: (d) => two(d.transportCompany, d.vehicleNumber) },
          { label: 'Vehicle', csvOnly: true, value: (d) => d.vehicleNumber },
          { label: 'Quantity', num: true, value: (d) => d.quantity, show: (d) => formatNum(d.quantity) },
          { label: 'Delivered', num: true, value: (d) => d.deliveredQty, show: (d) => formatNum(d.deliveredQty) },
          { label: 'Shipping', num: true, value: (d) => d.shippingCost, show: (d) => formatINR(d.shippingCost), sum: formatINR },
          { label: 'Other delivery cost', num: true, value: (d) => d.deliveryExpense, show: (d) => formatINR(d.deliveryExpense), sum: formatINR },
          { label: 'Total', num: true, value: (d) => round2(d.shippingCost + d.deliveryExpense), show: (d) => <strong>{formatINR(d.shippingCost + d.deliveryExpense)}</strong>, sum: formatINR },
          { label: 'Status', value: (d) => d.status },
        ]}
      />
    ),

    audit: () => (
      <Report<AuditLogEntry>
        title="Audit log"
        note="Who changed what, and when. These lines cannot be changed."
        file="audit-log-report"
        rows={newestFirst(state.auditLogs)}
        rowKey={(a) => a.id}
        empty="No activity yet."
        cols={[
          { label: 'Entry', csvOnly: true, value: (a) => a.id },
          { label: 'When', value: (a) => a.timestamp, show: (a) => <span className="whitespace-nowrap">{formatDateTime(a.timestamp)}</span> },
          { label: 'Who', value: (a) => a.user, show: (a) => two(<strong>{a.user}</strong>, a.role) },
          { label: 'Role', csvOnly: true, value: (a) => a.role },
          { label: 'Action', value: (a) => plainWords(a.action) },
          { label: 'Record', value: (a) => plainWords(a.entityType), show: (a) => two(plainWords(a.entityType), a.entityId) },
          { label: 'Number', csvOnly: true, value: (a) => a.entityId },
          { label: 'Details', value: (a) => a.details },
        ]}
      />
    ),
  };

  return (
    <div className="space-y-5">
      <PageTitle title="Reports & Audit" note="Look at the figures here, or save them as a file for Excel." />
      <GroupedTabs label="Reports" groups={GROUPS} value={report} onChange={(id) => show({ tab: 'reports', section: id })} />
      <React.Fragment key={report}>{content[report]()}</React.Fragment>
    </div>
  );
}
