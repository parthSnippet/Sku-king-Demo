import {
  CustomerOrder,
  ErpPersistentState,
  ItemMaster,
  OrderStatus,
  Uom,
} from '../types/erp';

export function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function roundByUomSafe(val: number, uom: Uom): number {
  if (!Number.isFinite(val)) return 0;
  return uom === 'pcs' ? Math.round(val) : Number(val.toFixed(3));
}

export interface MrpLineResult {
  childItemCode: string;
  itemName: string;
  uom: Uom;
  requiredQty: number;
  availableStock: number;
  reservedOtherOrders: number;
  freeStock: number;
  shortageQty: number;
  unitCost: number;
  expectedProcurementCost: number;
  leadTimeDays: number;
  supplier: string;
}

export function calculateOrderMrp(
  order: CustomerOrder,
  items: ItemMaster[],
  allOrders: CustomerOrder[]
): MrpLineResult[] {
  const closedStatuses = new Set<OrderStatus>(['Delivered', 'Closed', 'Cancelled']);
  const otherOpenOrders = allOrders.filter(
    (o) => o.orderId !== order.orderId && !closedStatuses.has(o.status)
  );

  return order.bomSnapshot.map((line) => {
    const item = items.find((i) => i.code === line.childItemCode);
    const uom = item?.uom || line.uom;
    const availableStock = item?.stockFree ?? 0;
    const explicitReserved = item?.reservedStock ?? 0;

    // Also include explicit BOM reservation estimate from other orders if not already reflected
    const otherNeed = otherOpenOrders.reduce((sum, o) => {
      const hit = o.bomSnapshot.find((b) => b.childItemCode === line.childItemCode);
      return sum + (hit ? hit.totalRequiredQty : 0);
    }, 0);

    const reservedOtherOrders = explicitReserved > 0 ? explicitReserved : roundByUomSafe(Math.min(otherNeed, availableStock), uom);
    const freeStock = roundByUomSafe(Math.max(0, availableStock - reservedOtherOrders), uom);
    const shortageQty = roundByUomSafe(Math.max(0, line.totalRequiredQty - freeStock), uom);
    const unitCost = item?.avgCost || item?.unitRate || line.unitCostSnapshot || 0;

    return {
      childItemCode: line.childItemCode,
      itemName: item?.name || line.itemName,
      uom,
      requiredQty: line.totalRequiredQty,
      availableStock,
      reservedOtherOrders,
      freeStock,
      shortageQty,
      unitCost,
      expectedProcurementCost: round2(shortageQty * unitCost),
      leadTimeDays: item?.leadTimeDays ?? 5,
      supplier: item?.supplier || '—',
    };
  });
}

export interface OrderCostBreakdown {
  orderId: string;
  orderValue: number;
  netOrderRevenue: number;
  realizedRevenue: number;
  totalPaymentsReceived: number;
  balanceReceivable: number;
  // Estimated costs (snapshot at order confirmation)
  estimatedMaterialCost: number;
  estimatedLabourCost: number;
  estimatedMachineCost: number;
  estimatedOverheadCost: number;
  estimatedTotalCost: number;
  // Actual costs from real transactions
  directMaterialCost: number;
  wastageCost: number;
  scrapRecoveries: number;
  labourCost: number;
  labourHours: number;
  machineCost: number;
  machineHours: number;
  productionOverheads: number;
  procurementLogisticsCost: number;
  packagingMaterialCost: number;
  packagingLabourCost: number;
  packagingTotalCost: number;
  deliveryCost: number;
  otherExpenses: number;
  // Grouped distinctions
  manufacturingCost: number; // Direct Material + Labour + Machine + Production Overheads + Wastage - Scrap Recovery
  directOrderCost: number; // Manufacturing Cost + Packaging + Delivery + Procurement/Logistics
  totalActualOrderCost: number; // Direct Order Cost + Other Expenses
  // Output & Progress
  acceptedQty: number;
  rejectedQty: number;
  reworkQty: number;
  packedQty: number;
  dispatchedQty: number;
  deliveredQty: number;
  costPerAcceptedUnit: number;
  // Profit metrics (strictly separating taxes/advances/payments from P&L)
  grossProfit: number; // Net Revenue - Manufacturing Cost
  orderContribution: number; // Net Revenue - Direct Order Cost
  netProfit: number; // Net Revenue - Total Actual Order Cost
  profitMarginPct: number;
  costVariance: number; // Actual - Estimated
  // Production/Material progress
  materialProgressPct: number;
  productionProgressPct: number;
  deliveryProgressPct: number;
  yieldPct: number;
}

export function calculateOrderCostBreakdown(
  order: CustomerOrder,
  state: ErpPersistentState
): OrderCostBreakdown {
  const linkedWoSet = new Set(order.linkedWoNumbers);

  // A. Direct Material Cost (actual material issues consumed × unit cost)
  const orderIssues = state.materialIssues.filter(
    (mi) => mi.orderId === order.orderId || linkedWoSet.has(mi.woNumber)
  );
  const directMaterialCost = round2(
    orderIssues.reduce((sum, mi) => sum + mi.consumedQty * mi.unitRate, 0)
  );

  // Wastage & Scrap recoveries
  const orderWastage = state.wastageLogs.filter(
    (w) => w.orderId === order.orderId || linkedWoSet.has(w.woNumber)
  );
  const wastageCost = round2(
    orderWastage.reduce((sum, w) => sum + w.wastageQty * w.ratePerUnit, 0)
  );
  const scrapRecoveries = round2(
    orderWastage.reduce((sum, w) => sum + (w.scrapRecoveryValue || 0), 0)
  );

  // B. Labour Cost from explicit LabourEntry records
  const orderLabour = state.labourEntries.filter(
    (le) => le.orderId === order.orderId || linkedWoSet.has(le.woNumber)
  );
  const labourCost = round2(orderLabour.reduce((sum, le) => sum + le.totalCost, 0));
  const labourHours = round2(
    orderLabour.reduce((sum, le) => sum + le.regularHours + le.overtimeHours, 0)
  );

  // C. Machine Cost from explicit MachineUsageLog records
  const orderMachineLogs = state.machineUsageLogs.filter(
    (ml) => ml.orderId === order.orderId || linkedWoSet.has(ml.woNumber)
  );
  const machineCost = round2(
    orderMachineLogs.reduce((sum, ml) => sum + ml.operatingCost + ml.maintenanceCost, 0)
  );
  const machineHours = round2(orderMachineLogs.reduce((sum, ml) => sum + ml.actualHours, 0));

  // Expenses breakdown by category
  const expenses = state.orderExpenses.filter((e) => e.orderId === order.orderId);
  const sumExp = (cats: string[]) =>
    round2(expenses.filter((e) => cats.includes(e.category)).reduce((s, e) => s + e.amount, 0));

  const productionOverheads = sumExp([
    'Production Overhead',
    'Electricity',
    'Maintenance',
    'Outsourced Processing',
    'Tooling',
  ]);

  // Procurement freight / logistics linked to order POs + Logistics expenses
  const poLogistics = round2(
    state.purchaseOrders
      .filter((po) => po.orderId === order.orderId && po.status !== 'Cancelled')
      .reduce((s, po) => s + po.freightCost + po.otherExpense, 0)
  );
  const procurementLogisticsCost = round2(sumExp(['Procurement & Logistics']) + poLogistics);

  // F. Packaging Costs
  const orderPackaging = state.packagingRecords.filter((p) => p.orderId === order.orderId);
  const packagingMaterialCost = round2(
    orderPackaging.reduce((s, p) => s + p.packagingMaterialCost, 0)
  );
  const packagingLabourCost = round2(
    orderPackaging.reduce((s, p) => s + p.packagingLabourCost, 0)
  );
  const packagingExpenses = sumExp(['Packaging']);
  const packagingTotalCost = round2(packagingMaterialCost + packagingLabourCost + packagingExpenses);

  // G. Delivery Costs
  const orderDispatches = state.dispatchRecords.filter((d) => d.orderId === order.orderId);
  const dispatchCosts = round2(
    orderDispatches.reduce((s, d) => s + d.shippingCost + d.deliveryExpense, 0)
  );
  const deliveryCost = round2(dispatchCosts + sumExp(['Delivery']));

  // H. Other Expenses
  const otherExpenses = sumExp(['Other']);

  // Totals (clear distinction per ERP spec)
  const manufacturingCost = round2(
    directMaterialCost + labourCost + machineCost + productionOverheads + wastageCost - scrapRecoveries
  );
  const directOrderCost = round2(
    manufacturingCost + procurementLogisticsCost + packagingTotalCost + deliveryCost
  );
  const totalActualOrderCost = round2(directOrderCost + otherExpenses);

  // Estimated costs
  const estimatedMaterialCost = round2(order.estimatedMaterialCost);
  const estimatedLabourCost = round2(order.estimatedLabourCost);
  const estimatedMachineCost = round2(order.estimatedMachineCost);
  const estimatedOverheadCost = round2(order.estimatedOverheadCost);
  const estimatedTotalCost = round2(
    estimatedMaterialCost + estimatedLabourCost + estimatedMachineCost + estimatedOverheadCost
  );

  // Quality & Output stats
  const orderQc = state.qualityInspections.filter((q) => q.orderId === order.orderId);
  const acceptedQty = orderQc.reduce((s, q) => s + q.acceptedQty, 0);
  const rejectedQty = orderQc.reduce((s, q) => s + q.rejectedQty, 0);
  const reworkQty = orderQc.reduce((s, q) => s + q.reworkQty, 0);
  const totalInspected = acceptedQty + rejectedQty + reworkQty;
  const yieldPct = totalInspected > 0 ? round2((acceptedQty / totalInspected) * 100) : 0;

  const packedQty = orderPackaging.reduce((s, p) => s + p.packedQty, 0);
  const dispatchedQty = orderDispatches.reduce((s, d) => s + d.quantity, 0);
  const deliveredQty = orderDispatches.reduce((s, d) => s + d.deliveredQty, 0);

  // Revenue & Payments (strictly separated)
  const netOrderRevenue = round2(
    Math.max(0, order.orderValue - (order.discountAmount || 0) - (order.salesReturnAmount || 0))
  );
  const realizedRevenue = round2(
    dispatchedQty > 0
      ? Math.max(0, dispatchedQty * order.unitSellingPrice - (order.discountAmount || 0) - (order.salesReturnAmount || 0))
      : 0
  );
  const totalPaymentsReceived = round2(
    (order.payments || []).reduce((s, p) => s + (p.type === 'Refund' ? -p.amount : p.amount), 0)
  );
  const balanceReceivable = round2(Math.max(0, netOrderRevenue - totalPaymentsReceived));

  // Profitability uses Net Revenue when delivered/dispatched or Order Value for active projected costing
  const basisRevenue = dispatchedQty > 0 ? realizedRevenue : netOrderRevenue;
  const grossProfit = round2(basisRevenue - manufacturingCost);
  const orderContribution = round2(basisRevenue - directOrderCost);
  const netProfit = round2(basisRevenue - totalActualOrderCost);
  const profitMarginPct = basisRevenue > 0 ? round2((netProfit / basisRevenue) * 100) : 0;

  const costPerAcceptedUnit =
    acceptedQty > 0
      ? round2(totalActualOrderCost / acceptedQty)
      : order.orderQty > 0
      ? round2(totalActualOrderCost / order.orderQty)
      : 0;

  // Progress percentages
  const totalBomRequired = order.bomSnapshot.reduce((s, b) => s + b.totalRequiredQty, 0);
  const totalIssued = orderIssues.reduce((s, mi) => s + mi.consumedQty, 0);
  const materialProgressPct =
    totalBomRequired > 0 ? Math.min(100, Math.round((totalIssued / totalBomRequired) * 100)) : 0;
  const productionProgressPct =
    order.orderQty > 0 ? Math.min(100, Math.round((acceptedQty / order.orderQty) * 100)) : 0;
  const deliveryProgressPct =
    order.orderQty > 0 ? Math.min(100, Math.round((deliveredQty / order.orderQty) * 100)) : 0;

  return {
    orderId: order.orderId,
    orderValue: round2(order.orderValue),
    netOrderRevenue,
    realizedRevenue,
    totalPaymentsReceived,
    balanceReceivable,
    estimatedMaterialCost,
    estimatedLabourCost,
    estimatedMachineCost,
    estimatedOverheadCost,
    estimatedTotalCost,
    directMaterialCost,
    wastageCost,
    scrapRecoveries,
    labourCost,
    labourHours,
    machineCost,
    machineHours,
    productionOverheads,
    procurementLogisticsCost,
    packagingMaterialCost,
    packagingLabourCost,
    packagingTotalCost,
    deliveryCost,
    otherExpenses,
    manufacturingCost,
    directOrderCost,
    totalActualOrderCost,
    acceptedQty,
    rejectedQty,
    reworkQty,
    packedQty,
    dispatchedQty,
    deliveredQty,
    costPerAcceptedUnit,
    grossProfit,
    orderContribution,
    netProfit,
    profitMarginPct,
    costVariance: round2(totalActualOrderCost - estimatedTotalCost),
    materialProgressPct,
    productionProgressPct,
    deliveryProgressPct,
    yieldPct,
  };
}

export function getOrderStatusStyle(status: OrderStatus): string {
  const map: Record<OrderStatus, string> = {
    Draft: 'bg-slate-100 text-slate-700 border-slate-200',
    Confirmed: 'bg-sky-50 text-sky-800 border-sky-200',
    Planning: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    'Material Procurement': 'bg-amber-50 text-amber-800 border-amber-200',
    'Material Ready': 'bg-teal-50 text-teal-800 border-teal-200',
    'Production In Progress': 'bg-blue-50 text-blue-800 border-blue-200',
    'Quality Inspection': 'bg-violet-50 text-violet-800 border-violet-200',
    'Rework Required': 'bg-rose-50 text-rose-800 border-rose-200',
    'Production Completed': 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Packaging: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    'Ready for Dispatch': 'bg-lime-50 text-lime-800 border-lime-200',
    Dispatched: 'bg-blue-100 text-blue-900 border-blue-300',
    Delivered: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    Closed: 'bg-zinc-100 text-zinc-700 border-zinc-300',
    Cancelled: 'bg-rose-100 text-rose-900 border-rose-300',
  };
  return map[status] || 'bg-slate-100 text-slate-700 border-slate-200';
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
