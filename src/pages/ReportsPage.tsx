import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, formatRate, formatSignedINR } from '../data/initialErpData';
import { calculateOrderCostBreakdown, downloadCsv } from '../utils/costingEngine';
import { getMaterialPositions, newestTransactions } from '../utils/orderProgress';

type ReportId =
  | 'order-pl'
  | 'inv-val'
  | 'stock-mov'
  | 'consumption'
  | 'purchase'
  | 'labour'
  | 'machine'
  | 'wastage'
  | 'packaging'
  | 'delivery'
  | 'customer-sales'
  | 'audit';

export function ReportsPage() {
  const { state, addToast, openOrderDetails } = useErp();
  const [report, setReport] = useState<ReportId>('order-pl');
  const [search, setSearch] = useState('');

  const q = search.trim().toLowerCase();

  const orderPlRows = useMemo(() => {
    return state.customerOrders
      .filter((o) => !q || o.orderId.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q) || o.productName.toLowerCase().includes(q) || o.status.toLowerCase().includes(q))
      .map((o) => ({ order: o, brk: calculateOrderCostBreakdown(o, state) }));
  }, [state, q]);

  const invValRows = useMemo(
    () =>
      state.items.filter(
        (i) =>
          !q ||
          i.code.toLowerCase().includes(q) ||
          i.name.toLowerCase().includes(q) ||
          (i.category || i.type).toLowerCase().includes(q)
      ),
    [state.items, q]
  );

  const stockMovRows = useMemo(
    () =>
      newestTransactions(state).filter(
        (t) =>
          !q ||
          t.id.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q) ||
          t.itemCode.toLowerCase().includes(q) ||
          t.performedBy.toLowerCase().includes(q) ||
          t.referenceId.toLowerCase().includes(q)
      ),
    [state.inventoryTransactions, q]
  );

  const consumptionRows = useMemo(
    () =>
      state.customerOrders
        .flatMap((order) => getMaterialPositions(state, order).map((m) => ({ order, m })))
        .filter(({ order, m }) => m.issuedQty > 0 && (!q || [order.orderId, order.customerName, m.itemCode, m.itemName].some((x) => x.toLowerCase().includes(q)))),
    [state, q]
  );

  const purchaseRows = useMemo(
    () =>
      state.purchaseOrders.filter(
        (p) =>
          !q ||
          p.poId.toLowerCase().includes(q) ||
          p.supplierName.toLowerCase().includes(q) ||
          (p.orderId || '').toLowerCase().includes(q) ||
          p.status.toLowerCase().includes(q)
      ),
    [state.purchaseOrders, q]
  );

  const labourRows = useMemo(
    () =>
      state.labourEntries.filter(
        (l) =>
          !q ||
          l.employeeName.toLowerCase().includes(q) ||
          l.woNumber.toLowerCase().includes(q) ||
          l.operationCode.toLowerCase().includes(q) ||
          (l.orderId || '').toLowerCase().includes(q)
      ),
    [state.labourEntries, q]
  );

  const machineRows = useMemo(
    () =>
      state.machineUsageLogs.filter(
        (m) =>
          !q ||
          m.machineId.toLowerCase().includes(q) ||
          m.machineName.toLowerCase().includes(q) ||
          m.woNumber.toLowerCase().includes(q) ||
          (m.orderId || '').toLowerCase().includes(q)
      ),
    [state.machineUsageLogs, q]
  );

  const wastageRows = useMemo(
    () =>
      state.wastageLogs.filter(
        (w) =>
          !q ||
          w.id.toLowerCase().includes(q) ||
          w.woNumber.toLowerCase().includes(q) ||
          w.itemCode.toLowerCase().includes(q) ||
          w.stageName.toLowerCase().includes(q) ||
          w.scrapType.toLowerCase().includes(q)
      ),
    [state.wastageLogs, q]
  );

  const packagingRows = useMemo(
    () =>
      state.packagingRecords.filter(
        (p) =>
          !q ||
          p.id.toLowerCase().includes(q) ||
          p.orderId.toLowerCase().includes(q) ||
          p.itemCode.toLowerCase().includes(q) ||
          p.responsibleEmployee.toLowerCase().includes(q)
      ),
    [state.packagingRecords, q]
  );

  const deliveryRows = useMemo(
    () =>
      state.dispatchRecords.filter(
        (d) =>
          !q ||
          d.dispatchId.toLowerCase().includes(q) ||
          d.orderId.toLowerCase().includes(q) ||
          d.transportCompany.toLowerCase().includes(q) ||
          d.status.toLowerCase().includes(q)
      ),
    [state.dispatchRecords, q]
  );

  const customerSalesRows = useMemo(() => {
    const map = state.customerOrders.filter((o) => o.status !== 'Cancelled').reduce((acc, o) => {
      const brk = calculateOrderCostBreakdown(o, state);
      const prev = acc.get(o.customerName) || { orders: 0, sales: 0, cost: 0, revenue: 0, dispatchedCost: 0, profit: 0, expected: 0 };
      acc.set(o.customerName, {
        orders: prev.orders + 1,
        sales: prev.sales + brk.netOrderRevenue,
        cost: prev.cost + brk.totalActualOrderCost,
        revenue: prev.revenue + brk.realizedRevenue,
        dispatchedCost: prev.dispatchedCost + brk.costOfDispatched,
        profit: prev.profit + (brk.isRealised ? brk.netProfit : 0),
        expected: prev.expected + (brk.isRealised ? 0 : brk.netProfit),
      });
      return acc;
    }, new Map<string, { orders: number; sales: number; cost: number; revenue: number; dispatchedCost: number; profit: number; expected: number }>());
    return Array.from(map.entries()).filter(
      ([name]) => !q || name.toLowerCase().includes(q)
    );
  }, [state, q]);

  const auditRows = useMemo(
    () =>
      state.auditLogs.filter(
        (a) =>
          !q ||
          a.user.toLowerCase().includes(q) ||
          a.role.toLowerCase().includes(q) ||
          a.action.toLowerCase().includes(q) ||
          a.entityType.toLowerCase().includes(q) ||
          a.entityId.toLowerCase().includes(q) ||
          a.details.toLowerCase().includes(q)
      ),
    [state.auditLogs, q]
  );

  const handleExportCurrentCsv = () => {
    if (report === 'order-pl') {
      downloadCsv(
        'order-profit-loss-report.csv',
        ['Order ID', 'Customer', 'Product', 'Qty', 'Order Value', 'Estimated Cost', 'Mfg Cost', 'Direct Order Cost', 'Total Cost', 'Net Profit', 'Margin %', 'Status', 'Profit Based On', 'Revenue Counted', 'Cost Counted'],
        orderPlRows.map(({ order, brk }) => [
          order.orderId,
          order.customerName,
          order.productName,
          order.orderQty,
          order.orderValue,
          brk.estimatedTotalCost,
          brk.manufacturingCost,
          brk.directOrderCost,
          brk.totalActualOrderCost,
          brk.netProfit,
          brk.profitMarginPct,
          order.status,
          order.status === 'Cancelled' ? 'Cancelled' : brk.isRealised ? 'Dispatched goods' : 'Expected',
          brk.profitRevenue,
          brk.profitCost,
        ])
      );
    } else if (report === 'inv-val') {
      downloadCsv(
        'inventory-valuation-report.csv',
        ['Item Code', 'Name', 'Category', 'UOM', 'Physical', 'Reserved', 'Avg Cost', 'Stock Value'],
        invValRows.map((i) => [
          i.code,
          i.name,
          i.category || i.type,
          i.uom,
          i.stockFree,
          i.reservedStock || 0,
          i.avgCost || i.unitRate,
          Math.round(i.stockFree * (i.avgCost || i.unitRate)),
        ])
      );
    } else if (report === 'stock-mov') {
      downloadCsv(
        'stock-movement-report.csv',
        ['TXN ID', 'Date', 'Type', 'Item', 'Change', 'Before', 'After', 'Value', 'Ref', 'Performed By', 'Reserve Change'],
        stockMovRows.map((t) => [
          t.id, t.txnDate, t.type, t.itemCode, t.qtyChange, t.beforeQty, t.afterQty, t.totalValue, t.referenceId, t.performedBy, t.reserveChange || 0,
        ])
      );
    } else if (report === 'consumption') {
      downloadCsv(
        'material-consumption-report.csv',
        ['Order ID', 'Customer', 'Item', 'Name', 'UOM', 'Planned', 'Issued', 'Returned', 'Used', 'Wasted', 'Recoverable Scrap', 'On Shop Floor', 'Planned Cost', 'Actual Cost', 'Difference'],
        consumptionRows.map(({ order, m }) => [
          order.orderId, order.customerName, m.itemCode, m.itemName, m.uom, m.plannedIssueQty, m.issuedQty, m.returnedQty, m.usedQty, m.wastageQty, m.recoverableQty, m.onFloorQty,
          Number((m.netIssuedValue - m.costVariance).toFixed(2)), m.netIssuedValue, m.costVariance,
        ])
      );
    } else if (report === 'purchase') {
      downloadCsv(
        'purchase-report.csv',
        ['PO ID', 'Supplier', 'Order Ref', 'Date', 'Subtotal', 'Tax', 'Freight', 'Total', 'Status', 'Payment'],
        purchaseRows.map((p) => [
          p.poId, p.supplierName, p.orderId || 'Stock', p.orderDate, p.subtotal, p.taxAmount, p.freightCost, p.totalAmount, p.status, p.paymentStatus,
        ])
      );
    } else if (report === 'labour') {
      downloadCsv(
        'employee-labour-report.csv',
        ['ID', 'Date', 'Employee', 'WO', 'Op', 'Reg Hrs', 'OT Hrs', 'Rate', 'Total Cost'],
        labourRows.map((l) => [l.id, l.date, l.employeeName, l.woNumber, l.operationCode, l.regularHours, l.overtimeHours, l.hourlyRate, l.totalCost])
      );
    } else if (report === 'machine') {
      downloadCsv(
        'machine-utilization-report.csv',
        ['ID', 'Date', 'Machine ID', 'Machine Name', 'Order', 'WO', 'Actual Hrs', 'Downtime Hrs', 'Energy kWh', 'Operating Cost', 'Maintenance Cost', 'Total Cost'],
        machineRows.map((m) => [
          m.id, m.date, m.machineId, m.machineName, m.orderId || '', m.woNumber, m.actualHours, m.downtimeHours, m.energyKwh, m.operatingCost, m.maintenanceCost, m.operatingCost + m.maintenanceCost,
        ])
      );
    } else if (report === 'wastage') {
      downloadCsv(
        'wastage-rejections-report.csv',
        ['ID', 'Date', 'WO', 'Item', 'Stage', 'Scrap Type', 'Wastage Qty', 'UOM', 'Rate', 'Cost'],
        wastageRows.map((w) => [
          w.id, w.loggedAt, w.woNumber, w.itemCode, w.stageName, w.scrapType, w.wastageQty, w.uom, w.ratePerUnit, w.wastageQty * w.ratePerUnit,
        ])
      );
    } else if (report === 'packaging') {
      downloadCsv(
        'packaging-cost-report.csv',
        ['ID', 'Date', 'Order', 'Batch', 'Item', 'Packed Qty', 'Material Cost', 'Labour Cost', 'Total Cost', 'Handled By'],
        packagingRows.map((p) => [
          p.id, p.date, p.orderId, p.batchNo, p.itemCode, p.packedQty, p.packagingMaterialCost, p.packagingLabourCost, p.totalPackagingCost, p.responsibleEmployee,
        ])
      );
    } else if (report === 'delivery') {
      downloadCsv(
        'delivery-expenses-report.csv',
        ['Dispatch ID', 'Date', 'Order', 'Transporter', 'Vehicle', 'Qty', 'Delivered Qty', 'Shipping Cost', 'Delivery Expense', 'Total', 'Status'],
        deliveryRows.map((d) => [
          d.dispatchId, d.dispatchDate, d.orderId, d.transportCompany, d.vehicleNumber, d.quantity, d.deliveredQty, d.shippingCost, d.deliveryExpense, d.shippingCost + d.deliveryExpense, d.status,
        ])
      );
    } else if (report === 'customer-sales') {
      downloadCsv(
        'customer-sales-report.csv',
        ['Customer', 'Orders', 'Total Sales Value', 'Total Cost', 'Net Profit', 'Dispatched Revenue', 'Cost of Dispatched', 'Expected Profit on Undispatched Orders'],
        customerSalesRows.map(([name, s]) => [name, s.orders, s.sales, s.cost, s.profit, s.revenue, s.dispatchedCost, s.expected])
      );
    } else if (report === 'audit') {
      downloadCsv(
        'audit-log-report.csv',
        ['ID', 'Timestamp', 'User', 'Role', 'Action', 'Entity', 'Entity ID', 'Details'],
        auditRows.map((a) => [a.id, a.timestamp, a.user, a.role, a.action, a.entityType, a.entityId, a.details])
      );
    }
    addToast('Downloaded CSV report.', 'success');
  };

  const reportTabs: Array<{ id: ReportId; label: string }> = [
    { id: 'order-pl', label: 'Order P&L' },
    { id: 'inv-val', label: 'Inventory Valuation' },
    { id: 'stock-mov', label: 'Stock Movements' },
    { id: 'consumption', label: 'Material Consumption' },
    { id: 'purchase', label: 'Purchases' },
    { id: 'labour', label: 'Labour Cost' },
    { id: 'machine', label: 'Machine Utilization' },
    { id: 'wastage', label: 'Wastage & Rejections' },
    { id: 'packaging', label: 'Packaging Cost' },
    { id: 'delivery', label: 'Delivery Expenses' },
    { id: 'customer-sales', label: 'Customer Sales' },
    { id: 'audit', label: 'Audit Logs' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Reports, Analytics & Audit Logs
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Live database-derived manufacturing, inventory, procurement, labour, dispatch, and profitability reports with CSV export.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCurrentCsv}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          <span>Export CSV</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg">
          {reportTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setReport(t.id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                report === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter records..."
          aria-label="Filter report records"
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs sm:text-sm"
        />
      </div>

      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          {report === 'order-pl' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Customer & Product</th>
                  <th className="py-3 px-4 text-right">Order Value</th>
                  <th className="py-3 px-4 text-right">Estimated Cost</th>
                  <th className="py-3 px-4 text-right">Mfg Cost</th>
                  <th className="py-3 px-4 text-right">Total Cost</th>
                  <th className="py-3 px-4 text-right">Net Profit / Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {orderPlRows.map(({ order, brk }) => (
                  <tr key={order.orderId} className="hover:bg-slate-50 cursor-pointer" onClick={() => openOrderDetails(order.orderId, 'costs')}>
                    <td className="py-3 px-4 font-bold text-blue-800">{order.orderId}</td>
                    <td className="py-3 px-4 font-sans">{order.customerName} — {order.productName}</td>
                    <td className="py-3 px-4 text-right">{formatINR(order.orderValue)}</td>
                    <td className="py-3 px-4 text-right">{formatINR(brk.estimatedTotalCost)}</td>
                    <td className="py-3 px-4 text-right">{formatINR(brk.manufacturingCost)}</td>
                    <td className="py-3 px-4 text-right">{formatINR(brk.totalActualOrderCost)}</td>
                    <td className={`py-3 px-4 text-right font-bold ${brk.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {formatSignedINR(brk.netProfit)} ({brk.profitMarginPct}%)
                      <span className="block font-normal text-slate-500 whitespace-nowrap">
                        {formatINR(brk.profitRevenue)} - {formatINR(brk.profitCost)}
                      </span>
                      <span className="block font-sans font-normal text-slate-500">{order.status === 'Cancelled' ? 'cancelled' : brk.isRealised ? 'on dispatched goods' : 'expected'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'inv-val' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Physical</th>
                  <th className="py-3 px-4 text-right">Reserved</th>
                  <th className="py-3 px-4 text-right">Avg Cost</th>
                  <th className="py-3 px-4 text-right">Total Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {invValRows.map((i) => (
                    <tr key={i.code}>
                      <td className="py-2.5 px-4 font-sans"><strong>{i.code}</strong> · {i.name}</td>
                      <td className="py-2.5 px-4 font-sans">{i.category || i.type}</td>
                      <td className="py-2.5 px-4 text-right">{formatQty(i.stockFree, i.uom)} {i.uom}</td>
                      <td className="py-2.5 px-4 text-right">{formatQty(i.reservedStock || 0, i.uom)}</td>
                      <td className="py-2.5 px-4 text-right">{formatRate(i.avgCost || i.unitRate)}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatINR(i.stockFree * (i.avgCost || i.unitRate))}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}

          {report === 'stock-mov' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">ID & Date</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4 text-right">Delta</th>
                  <th className="py-3 px-4 text-right">Reserved</th>
                  <th className="py-3 px-4 text-right">Before → After</th>
                  <th className="py-3 px-4">By / Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {stockMovRows.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-4">{t.id} · {formatDateDDMMMYYYY(t.txnDate)}</td>
                    <td className="py-2.5 px-4 font-sans font-semibold">{t.type}</td>
                    <td className="py-2.5 px-4">{t.itemCode}</td>
                    <td className={`py-2.5 px-4 text-right font-bold ${t.qtyChange > 0 ? 'text-emerald-700' : t.qtyChange < 0 ? 'text-rose-700' : 'text-slate-500'}`}>{t.qtyChange > 0 ? '+' : ''}{t.qtyChange} {t.uom}</td>
                    <td className="py-2.5 px-4 text-right">{t.reserveChange ? `${t.reserveChange > 0 ? '+' : ''}${t.reserveChange}` : '-'}</td>
                    <td className="py-2.5 px-4 text-right">{t.beforeQty} → {t.afterQty}</td>
                    <td className="py-2.5 px-4 font-sans">{t.performedBy} ({t.referenceId})</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'consumption' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Material</th>
                  <th className="py-3 px-4 text-right">Planned</th>
                  <th className="py-3 px-4 text-right">Issued</th>
                  <th className="py-3 px-4 text-right">Returned</th>
                  <th className="py-3 px-4 text-right">Used</th>
                  <th className="py-3 px-4 text-right">Wasted</th>
                  <th className="py-3 px-4 text-right">On shop floor</th>
                  <th className="py-3 px-4 text-right">Actual cost</th>
                  <th className="py-3 px-4 text-right">Against plan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {consumptionRows.map(({ order, m }) => (
                  <tr key={`${order.orderId}-${m.itemCode}`} className="hover:bg-slate-50 cursor-pointer" onClick={() => openOrderDetails(order.orderId, 'consumption')}>
                    <td className="py-2.5 px-4 font-bold text-blue-800">{order.orderId}</td>
                    <td className="py-2.5 px-4 font-sans"><strong>{m.itemCode}</strong> · {m.itemName}</td>
                    <td className="py-2.5 px-4 text-right">{formatQty(m.plannedIssueQty, m.uom)} {m.uom}</td>
                    <td className="py-2.5 px-4 text-right">{formatQty(m.issuedQty, m.uom)}</td>
                    <td className="py-2.5 px-4 text-right">{formatQty(m.returnedQty, m.uom)}</td>
                    <td className="py-2.5 px-4 text-right">{formatQty(m.usedQty, m.uom)}</td>
                    <td className="py-2.5 px-4 text-right">{formatQty(m.wastageQty, m.uom)}</td>
                    <td className="py-2.5 px-4 text-right">{formatQty(m.onFloorQty, m.uom)}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatINR(m.netIssuedValue)}</td>
                    <td className={`py-2.5 px-4 text-right ${m.costVariance > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{formatSignedINR(m.costVariance)}</td>
                  </tr>
                ))}
                {consumptionRows.length === 0 && (
                  <tr><td colSpan={10} className="py-6 px-4 text-center font-sans text-slate-500">No material has been issued to an order yet.</td></tr>
                )}
              </tbody>
            </table>
          )}

          {report === 'purchase' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">PO ID</th>
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4">Order Ref</th>
                  <th className="py-3 px-4 text-right">Subtotal</th>
                  <th className="py-3 px-4 text-right">Freight + Tax</th>
                  <th className="py-3 px-4 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {purchaseRows.map((p) => (
                  <tr key={p.poId}>
                    <td className="py-2.5 px-4 font-bold">{p.poId}</td>
                    <td className="py-2.5 px-4 font-sans">{p.supplierName}</td>
                    <td className="py-2.5 px-4">{p.orderId || 'Stock'}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(p.subtotal)}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(p.freightCost + p.taxAmount)}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatINR(p.totalAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'labour' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">WO / Op</th>
                  <th className="py-3 px-4 text-right">Hours</th>
                  <th className="py-3 px-4 text-right">Labour Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {labourRows.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4">{formatDateDDMMMYYYY(l.date)}</td>
                    <td className="py-2.5 px-4 font-sans font-semibold">{l.employeeName}</td>
                    <td className="py-2.5 px-4">{l.woNumber} ({l.operationCode})</td>
                    <td className="py-2.5 px-4 text-right">{l.regularHours}h + {l.overtimeHours}h OT</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatINR(l.totalCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'machine' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Machine</th>
                  <th className="py-3 px-4 text-right">Actual Hrs</th>
                  <th className="py-3 px-4 text-right">Energy kWh</th>
                  <th className="py-3 px-4 text-right">Operating Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {machineRows.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4">{formatDateDDMMMYYYY(m.date)}</td>
                    <td className="py-2.5 px-4 font-sans font-semibold">{m.machineId} · {m.machineName}</td>
                    <td className="py-2.5 px-4 text-right">{m.actualHours}h</td>
                    <td className="py-2.5 px-4 text-right">{m.energyKwh} kWh</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatINR(m.operatingCost + m.maintenanceCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'wastage' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">ID & Date</th>
                  <th className="py-3 px-4">WO / Item</th>
                  <th className="py-3 px-4">Stage / Type</th>
                  <th className="py-3 px-4 text-right">Wastage Qty</th>
                  <th className="py-3 px-4 text-right">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {wastageRows.map((w) => (
                  <tr key={w.id}>
                    <td className="py-2.5 px-4">{w.id} · {formatDateDDMMMYYYY(w.loggedAt)}</td>
                    <td className="py-2.5 px-4">{w.woNumber} · {w.itemCode}</td>
                    <td className="py-2.5 px-4 font-sans">{w.stageName} · {w.scrapType}</td>
                    <td className="py-2.5 px-4 text-right text-rose-700 font-bold">{w.wastageQty} {w.uom}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatINR(w.wastageQty * w.ratePerUnit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'packaging' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Batch & Date</th>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4 text-right">Packed Qty</th>
                  <th className="py-3 px-4 text-right">Material</th>
                  <th className="py-3 px-4 text-right">Labour</th>
                  <th className="py-3 px-4 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {packagingRows.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-4">{p.id} · {formatDateDDMMMYYYY(p.date)}</td>
                    <td className="py-2.5 px-4">{p.orderId}</td>
                    <td className="py-2.5 px-4 text-right">{p.packedQty}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(p.packagingMaterialCost)}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(p.packagingLabourCost)}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatINR(p.totalPackagingCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'delivery' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Dispatch</th>
                  <th className="py-3 px-4">Order & Transporter</th>
                  <th className="py-3 px-4 text-right">Qty</th>
                  <th className="py-3 px-4 text-right">Shipping + Exp</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {deliveryRows.map((d) => (
                  <tr key={d.dispatchId}>
                    <td className="py-2.5 px-4 font-bold">{d.dispatchId}</td>
                    <td className="py-2.5 px-4 font-sans">{d.orderId} · {d.transportCompany}</td>
                    <td className="py-2.5 px-4 text-right">{d.deliveredQty}/{d.quantity}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(d.shippingCost + d.deliveryExpense)}</td>
                    <td className="py-2.5 px-4 font-sans font-semibold">{d.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'customer-sales' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4 text-right">Orders</th>
                  <th className="py-3 px-4 text-right">Total Sales Value</th>
                  <th className="py-3 px-4 text-right">Total Cost</th>
                  <th className="py-3 px-4 text-right">Dispatched Revenue</th>
                  <th className="py-3 px-4 text-right">Cost of Dispatched</th>
                  <th className="py-3 px-4 text-right">Net Profit</th>
                  <th className="py-3 px-4 text-right">Expected on Open Orders</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {customerSalesRows.map(([name, s]) => (
                  <tr key={name}>
                    <td className="py-2.5 px-4 font-sans font-semibold">{name}</td>
                    <td className="py-2.5 px-4 text-right">{s.orders}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(s.sales)}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(s.cost)}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(s.revenue)}</td>
                    <td className="py-2.5 px-4 text-right">{formatINR(s.dispatchedCost)}</td>
                    <td className={`py-2.5 px-4 text-right font-bold ${s.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{formatSignedINR(s.profit)}</td>
                    <td className="py-2.5 px-4 text-right text-slate-600">{formatSignedINR(s.expected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {report === 'audit' && (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">User / Role</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Entity</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditRows.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap">{a.timestamp}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap"><strong>{a.user}</strong> · {a.role}</td>
                    <td className="py-2.5 px-4 font-mono font-semibold">{a.action}</td>
                    <td className="py-2.5 px-4 font-mono">{a.entityType} {a.entityId}</td>
                    <td className="py-2.5 px-4 text-slate-700">{a.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
