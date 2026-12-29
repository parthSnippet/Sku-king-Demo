import {
  CustomerOrder,
  ErpPersistentState,
  LegacyOrderStatus,
  OrderStatus,
  Uom,
} from '../types/erp';
import { roundByUom } from './lotEngine';
import {
  getMaterialPositions,
  getOrderProgress,
  getOrderWorkOrders,
  orderLines,
  ProductProgress,
  round2,
  netOrderValue,
} from './orderProgress';

export { round2 };

export function roundByUomSafe(val: number, uom: Uom): number {
  return roundByUom(val, uom);
}

/** Overtime is paid at this multiple of the normal hourly rate, in estimates and in actual entries. */
export const OVERTIME_MULTIPLIER = 1.5;
/** Default electricity tariff, in rupees per kWh. */
export const DEFAULT_TARIFF_PER_KWH = 8.5;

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

/** Material requirement of an order against stock. The order's own reservation counts as available to it. */
export function calculateOrderMrp(order: CustomerOrder, state: ErpPersistentState): MrpLineResult[] {
  return getMaterialPositions(state, order).map((m) => {
    const item = state.items.find((i) => i.code === m.itemCode);
    return {
      childItemCode: m.itemCode,
      itemName: m.itemName,
      uom: m.uom,
      requiredQty: m.plannedIssueQty,
      availableStock: m.physicalStock,
      reservedOtherOrders: roundByUom(Math.max(0, (item?.reservedStock || 0) - m.reservedQty), m.uom),
      freeStock: m.availableForOrder,
      shortageQty: m.shortageQty,
      unitCost: m.unitCost,
      expectedProcurementCost: round2(m.shortageQty * m.unitCost),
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
  /** Realised once goods are dispatched; before that, profit is a projection. */
  isRealised: boolean;
  /** Share of the order cost that belongs to the units already dispatched. */
  costOfDispatched: number;
  /** Net profit is always profitRevenue - profitCost: dispatched goods, or the whole order while nothing is dispatched. */
  profitRevenue: number;
  profitCost: number;
  electricityCost: number;
  otherOverheadCost: number;
  /** Part of the material cost that is issued but not yet used, wasted or returned. */
  materialOnFloorValue: number;
  /** Material issued for units that are not made yet. It is left out of the cost of the finished units. */
  unusedMaterialCost: number;
  rejectionLossValue: number;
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
  const linkedWoSet = new Set(getOrderWorkOrders(state, order).map((w) => w.woNumber));

  // A. Material: everything issued and not returned belongs to the order. Wastage is a part of
  // that value, so it is shown separately and never added a second time.
  const orderIssues = state.materialIssues.filter(
    (mi) => mi.orderId === order.orderId || linkedWoSet.has(mi.woNumber)
  );
  const issuedValueByItem = new Map<string, number>();
  for (const mi of orderIssues) {
    issuedValueByItem.set(mi.itemCode, (issuedValueByItem.get(mi.itemCode) || 0) + mi.consumedQty * mi.unitRate);
  }
  const netIssuedValue = round2([...issuedValueByItem.values()].reduce((s, v) => s + v, 0));

  const orderWastage = state.wastageLogs.filter(
    (w) => w.orderId === order.orderId || linkedWoSet.has(w.woNumber)
  );
  const wasteByItem = new Map<string, number>();
  let rejectionLossValue = 0;
  for (const w of orderWastage) {
    const value = w.wastageQty * w.ratePerUnit;
    if (issuedValueByItem.has(w.itemCode)) wasteByItem.set(w.itemCode, (wasteByItem.get(w.itemCode) || 0) + value);
    else rejectionLossValue += value; // rejected output: its material and labour are already counted
  }
  let wastageSum = 0;
  for (const [code, value] of wasteByItem) {
    wastageSum += Math.min(value, Math.max(0, issuedValueByItem.get(code) || 0));
  }
  const wastageCost = round2(wastageSum);
  const directMaterialCost = round2(netIssuedValue - wastageCost);
  const scrapRecoveries = round2(
    orderWastage.reduce((sum, w) => sum + (w.scrapRecoveryValue || 0), 0)
  );
  const usageLogs = (state.materialUsageLogs || []).filter(
    (u) => u.orderId === order.orderId || linkedWoSet.has(u.woNumber)
  );
  const usedValue = usageLogs.reduce((s, u) => s + (u.usedQty + u.wastageQty) * u.unitRate, 0);
  const legacyValue = orderIssues
    .filter((mi) => mi.kind === undefined)
    .reduce((s, mi) => s + mi.consumedQty * mi.unitRate, 0);
  const materialOnFloorValue = round2(Math.max(0, netIssuedValue - usedValue - legacyValue));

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

  const electricityCost = round2(
    sumExp(['Electricity']) + orderMachineLogs.reduce((s, m) => s + (m.energyCost || 0), 0)
  );
  const otherOverheadCost = sumExp([
    'Production Overhead',
    'Maintenance',
    'Outsourced Processing',
    'Tooling',
    'Consumables',
  ]);
  const productionOverheads = round2(electricityCost + otherOverheadCost);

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
  const progress = getOrderProgress(state, order);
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
  const { acceptedQty, rejectedQty, packedQty, dispatchedQty, deliveredQty } = progress;
  const reworkQty = progress.reworkPendingQty;
  const totalInspected = acceptedQty + rejectedQty;
  const yieldPct = totalInspected > 0 ? round2((acceptedQty / totalInspected) * 100) : 0;

  // Revenue & Payments (strictly separated)
  const netOrderRevenue = netOrderValue(order);
  const isRealised = dispatchedQty > 0;
  const fullyDispatched = progress.targetQty > 0 && dispatchedQty >= progress.targetQty;
  const grossDispatched = orderLines(order).reduce((sum, l) => {
    const p = progress.products.find((x) => x.productCode === l.productCode);
    return sum + (p?.dispatchedQty || 0) * l.unitPrice;
  }, 0);
  const deductionShare = fullyDispatched
    ? 1
    : order.orderValue > 0
    ? Math.min(1, grossDispatched / order.orderValue)
    : 0;
  const realizedRevenue = isRealised
    ? round2(
        Math.max(
          0,
          grossDispatched -
            ((order.discountAmount || 0) + (order.salesReturnAmount || 0)) * deductionShare
        )
      )
    : 0;
  const totalPaymentsReceived = round2(
    (order.payments || []).reduce((s, p) => s + (p.type === 'Refund' ? -p.amount : p.amount), 0)
  );
  const balanceReceivable =
    order.status === 'Cancelled' ? 0 : round2(Math.max(0, netOrderRevenue - totalPaymentsReceived));

  // Before dispatch, profit is projected on the full order at the higher of plan and actual cost.
  // After dispatch, only the cost of the dispatched share is set against the dispatched revenue.
  // A cancelled order earns nothing, and what was spent on it is a loss.
  // Products are weighted by price, so that two products of one order do not carry the same cost per piece.
  const lines = orderLines(order);
  const valueOf = (qty: (p: ProductProgress) => number) =>
    progress.products.reduce((s, p, i) => s + qty(p) * (lines[i].unitPrice || 1), 0);
  const targetValue = valueOf((p) => p.targetQty);
  const madeShare = targetValue > 0 ? valueOf((p) => Math.min(p.producedQty, p.targetQty)) / targetValue : 0;
  const positions = getMaterialPositions(state, order);
  const unusedMaterialCost =
    fullyDispatched || madeShare >= 1
      ? 0
      : round2(
          Math.min(
            materialOnFloorValue,
            positions.reduce(
              (s, m) =>
                s + Math.max(0, m.netIssuedQty - m.wastageQty - m.plannedNetQty * madeShare) * (m.avgIssueRate || m.unitCost),
              0
            )
          )
        );
  // Finished units that may still be sold: accepted, or waiting for inspection, rework or release.
  const goodUnits = (p: ProductProgress) => p.acceptedQty + p.awaitingQcQty + p.reworkPendingQty + p.onHoldQty;
  const goodValue = valueOf(goodUnits);
  const share =
    !isRealised || fullyDispatched || goodValue <= 0 ? 1 : Math.min(1, valueOf((p) => p.dispatchedQty) / goodValue);
  // Delivery is paid only for what has left; every other cost is shared with the units still here.
  const dispatchedPart = (cost: number, delivery = 0) =>
    isRealised ? (cost - unusedMaterialCost - delivery) * share + delivery : cost;
  const costOfDispatched = isRealised ? round2(dispatchedPart(totalActualOrderCost, deliveryCost)) : 0;
  const isCancelled = order.status === 'Cancelled';
  const basisRevenue = isRealised ? realizedRevenue : isCancelled ? 0 : netOrderRevenue;
  const projectedCost = isCancelled ? totalActualOrderCost : Math.max(estimatedTotalCost, totalActualOrderCost);
  const grossProfit = round2(basisRevenue - dispatchedPart(manufacturingCost));
  const orderContribution = round2(basisRevenue - dispatchedPart(directOrderCost, deliveryCost));
  const basisCost = isRealised ? costOfDispatched : projectedCost;
  const netProfit = round2(basisRevenue - basisCost);
  const profitMarginPct = basisRevenue > 0 ? round2((netProfit / basisRevenue) * 100) : 0;

  const costPerAcceptedUnit =
    acceptedQty > 0
      ? round2((totalActualOrderCost - unusedMaterialCost) / progress.products.reduce((s, p) => s + goodUnits(p), 0))
      : 0;

  // Progress percentages, measured in quantity (or in value where units differ)
  const plannedValue = positions.reduce((s, m) => s + m.plannedIssueQty * m.unitCost, 0);
  const issuedValue = positions.reduce(
    (s, m) => s + Math.min(m.plannedIssueQty, Math.max(0, m.netIssuedQty)) * m.unitCost,
    0
  );
  const pctOf = (done: number, total: number) =>
    total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100 + 1e-6))) : 0;
  const materialProgressPct = pctOf(issuedValue, plannedValue);
  const productionProgressPct = pctOf(progress.producedQty, progress.targetQty);
  const deliveryProgressPct = pctOf(deliveredQty, progress.targetQty);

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
    isRealised,
    costOfDispatched,
    profitRevenue: basisRevenue,
    profitCost: round2(basisCost),
    electricityCost,
    otherOverheadCost,
    materialOnFloorValue,
    unusedMaterialCost,
    rejectionLossValue: round2(rejectionLossValue),
    costVariance: round2(totalActualOrderCost - estimatedTotalCost),
    materialProgressPct,
    productionProgressPct,
    deliveryProgressPct,
    yieldPct,
  };
}

export function getOrderStatusStyle(status: OrderStatus | LegacyOrderStatus): string {
  const map: Partial<Record<OrderStatus | LegacyOrderStatus, string>> = {
    'New Order': 'bg-sky-50 text-sky-800 border-sky-200',
    'Under Estimation': 'bg-indigo-50 text-indigo-800 border-indigo-200',
    'Estimation Completed': 'bg-indigo-100 text-indigo-900 border-indigo-300',
    'Awaiting Approval': 'bg-amber-50 text-amber-800 border-amber-200',
    Approved: 'bg-teal-50 text-teal-800 border-teal-200',
    Rejected: 'bg-rose-50 text-rose-800 border-rose-200',
    'Production Scheduled': 'bg-sky-100 text-sky-900 border-sky-300',
    'Production In Progress': 'bg-blue-50 text-blue-800 border-blue-200',
    'Quality Inspection': 'bg-violet-50 text-violet-800 border-violet-200',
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

export const ORDER_STATUSES: OrderStatus[] = [
  'New Order',
  'Under Estimation',
  'Estimation Completed',
  'Awaiting Approval',
  'Approved',
  'Rejected',
  'Production Scheduled',
  'Production In Progress',
  'Production Completed',
  'Quality Inspection',
  'Packaging',
  'Ready for Dispatch',
  'Dispatched',
  'Delivered',
  'Closed',
  'Cancelled',
];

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

  // The leading mark lets Excel read ₹ and Indian-language names correctly.
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
