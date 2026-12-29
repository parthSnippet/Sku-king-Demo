import {
  AuditLogEntry,
  CustomerOrder,
  ErpPersistentState,
  ItemMaster,
  OrderEstimate,
  OrderLineItem,
  OrderStatus,
  QtyRounding,
  RoutingStep,
  Uom,
  WorkOrder,
} from '../types/erp';
import { getLotNodeActiveQty, getWorkOrderCompletionStats, roundByUom } from './lotEngine';

const EPS = 0.0005;

export function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/** Stock that is not promised to an order. */
export const availableStock = (i: ItemMaster) => i.stockFree - (i.reservedStock || 0);

export const isLowStock = (i: ItemMaster) => i.status !== 'Inactive' && i.minStock > 0 && availableStock(i) < i.minStock;

/** Pieces are always whole; weights keep 3 decimals. Requirements round up unless told otherwise. */
export function roundRequirement(val: number, uom: Uom, rounding: QtyRounding = 'Up'): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (uom === 'pcs') return rounding === 'Nearest' ? Math.round(val) : Math.ceil(val - 1e-6);
  if (rounding === 'Up') return Number((Math.ceil(val * 1000 - 1e-6) / 1000).toFixed(3));
  return Number(val.toFixed(3));
}

export function orderLines(order: CustomerOrder): OrderLineItem[] {
  if (order.lineItems && order.lineItems.length > 0) return order.lineItems;
  return [
    {
      productCode: order.productCode,
      productName: order.productName,
      uom: order.uom,
      qty: order.orderQty,
      unitPrice: order.unitSellingPrice,
      spec: order.productSpec,
    },
  ];
}

/** The log is kept newest first, except that the example records were added below the first real ones. */
export const newestFirst = (rows: AuditLogEntry[]) => [...rows].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

/** What the customer has to pay: the ordered value less units they agreed not to take, discount and returns. */
export function netOrderValue(order: CustomerOrder): number {
  const notTaken = orderLines(order).reduce((s, l) => s + (order.shortClosedQty?.[l.productCode] || 0) * l.unitPrice, 0);
  const net = order.orderValue - notTaken - (order.discountAmount || 0) - (order.salesReturnAmount || 0);
  return Math.max(0, Number(net.toFixed(2)));
}

export function orderLineQty(order: CustomerOrder, productCode?: string): number {
  if (!productCode) return orderLines(order)[0].qty;
  return orderLines(order).find((l) => l.productCode === productCode)?.qty ?? 0;
}

export function getOrderWorkOrders(state: ErpPersistentState, order: CustomerOrder): WorkOrder[] {
  const linked = new Set(order.linkedWoNumbers);
  return state.workOrders.filter((w) => linked.has(w.woNumber) || w.orderId === order.orderId);
}

export function getOrderEstimate(state: ErpPersistentState, orderId: string): OrderEstimate | undefined {
  return (state.orderEstimates || []).find((e) => e.orderId === orderId);
}

/** An approved plan opens production. Orders that were in production before estimates existed have no plan and may go on. */
export function isReleasedForProduction(state: ErpPersistentState, order: CustomerOrder): boolean {
  const est = getOrderEstimate(state, order.orderId);
  return est ? est.status === 'Approved' : getOrderWorkOrders(state, order).length > 0;
}

export interface ProductProgress {
  productCode: string;
  productName: string;
  uom: Uom;
  orderedQty: number;
  /** Ordered quantity less anything formally short-closed. */
  targetQty: number;
  producedQty: number;
  processRejectedQty: number;
  wipQty: number;
  notStartedQty: number;
  inspectedQty: number;
  awaitingQcQty: number;
  acceptedQty: number;
  rejectedQty: number;
  onHoldQty: number;
  reworkPendingQty: number;
  packedQty: number;
  dispatchedQty: number;
  deliveredQty: number;
  /** Still to be produced against the target. */
  remainingQty: number;
}

export function getProductProgress(
  state: ErpPersistentState,
  order: CustomerOrder,
  line: OrderLineItem
): ProductProgress {
  const code = line.productCode;
  const woSet = new Set(
    getOrderWorkOrders(state, order)
      .filter((w) => w.status !== 'Cancelled')
      .map((w) => w.woNumber)
  );
  let lotDelivered = 0;
  let processRejectedQty = 0;
  let wipQty = 0;
  let notStartedQty = 0;
  for (const lot of state.jobLots) {
    if (lot.itemCode !== code || !woSet.has(lot.woNo)) continue;
    lotDelivered += lot.deliveredQty;
    processRejectedQty += lot.scrapQty;
    const active = Math.max(0, getLotNodeActiveQty(lot, state.jobLots));
    if (lot.currentOpSeq === 0) notStartedQty += active;
    else if (lot.currentOpSeq < 9999) wipQty += active;
  }

  const qcs = state.qualityInspections.filter((q) => q.orderId === order.orderId && q.itemCode === code);
  let inspectedQty = 0;
  let acceptedQty = 0;
  let rejectedQty = 0;
  let onHoldQty = 0;
  let reworkSent = 0;
  let reworkInspected = 0;
  for (const q of qcs) {
    if (q.source === 'Rework') reworkInspected += q.inspectedQty;
    else inspectedQty += q.inspectedQty;
    if (q.status === 'On Hold') onHoldQty += q.acceptedQty;
    else if (q.postedToFg) acceptedQty += q.acceptedQty;
    rejectedQty += q.rejectedQty;
    reworkSent += q.reworkQty;
  }
  // The old app inspected units without a finished lot. Those scrapped on the line are rejected in the
  // inspection already, so they are not counted twice. Data upgraded earlier does not say how many they were.
  const outsideLots = order.inspectedOutsideLots?.[code] || 0;
  const producedQty = Math.max(lotDelivered + outsideLots, inspectedQty);
  processRejectedQty = Math.max(0, processRejectedQty - (order.inspectedLineScrap?.[code] ?? Math.min(outsideLots, rejectedQty)));

  const packedQty = state.packagingRecords
    .filter((p) => p.orderId === order.orderId && p.itemCode === code)
    .reduce((s, p) => s + p.packedQty, 0);
  const dispatches = state.dispatchRecords.filter(
    (d) => d.orderId === order.orderId && d.itemCode === code && d.status !== 'Cancelled'
  );
  const dispatchedQty = dispatches.reduce((s, d) => s + d.quantity, 0);
  const deliveredQty = dispatches.reduce((s, d) => s + d.deliveredQty, 0);

  const targetQty = Math.max(0, line.qty - (order.shortClosedQty?.[code] || 0));
  const r = (n: number) => roundByUom(n, line.uom);
  return {
    productCode: code,
    productName: line.productName,
    uom: line.uom,
    orderedQty: line.qty,
    targetQty: r(targetQty),
    producedQty: r(producedQty),
    processRejectedQty: r(processRejectedQty),
    wipQty: r(wipQty),
    notStartedQty: r(notStartedQty),
    inspectedQty: r(inspectedQty),
    awaitingQcQty: r(Math.max(0, producedQty - inspectedQty)),
    acceptedQty: r(acceptedQty),
    rejectedQty: r(rejectedQty),
    onHoldQty: r(onHoldQty),
    reworkPendingQty: r(Math.max(0, reworkSent - reworkInspected)),
    packedQty: r(packedQty),
    dispatchedQty: r(dispatchedQty),
    deliveredQty: r(deliveredQty),
    remainingQty: r(Math.max(0, targetQty - producedQty)),
  };
}

/** Finished units of a work order that can be sold: rejected, held and not yet reworked units do not count. */
export function getSaleableOutput(state: ErpPersistentState, wo: WorkOrder): number {
  const completed = getWorkOrderCompletionStats(wo, state.jobLots, state.items).completedQty;
  let inspected = 0;
  let notGood = 0;
  for (const q of state.qualityInspections) {
    if (q.woNumber !== wo.woNumber || q.itemCode !== wo.productCode) continue;
    if (q.source === 'Rework') notGood -= q.inspectedQty;
    else inspected += q.inspectedQty;
    notGood += q.rejectedQty + q.reworkQty + (q.status === 'On Hold' ? q.acceptedQty : 0);
  }
  // Units scrapped on the line can be on the inspection report too, so the lots give the upper limit.
  return roundByUom(Math.max(0, Math.min(completed, Math.max(completed, inspected) - notGood)), wo.uom);
}

export interface OrderProgress extends Omit<ProductProgress, 'productCode' | 'productName' | 'uom'> {
  products: ProductProgress[];
}

export function getOrderProgress(state: ErpPersistentState, order: CustomerOrder): OrderProgress {
  const products = orderLines(order).map((l) => getProductProgress(state, order, l));
  const sum = (k: keyof ProductProgress) => products.reduce((s, p) => s + Number(p[k]), 0);
  return {
    products,
    orderedQty: sum('orderedQty'),
    targetQty: sum('targetQty'),
    producedQty: sum('producedQty'),
    processRejectedQty: sum('processRejectedQty'),
    wipQty: sum('wipQty'),
    notStartedQty: sum('notStartedQty'),
    inspectedQty: sum('inspectedQty'),
    awaitingQcQty: sum('awaitingQcQty'),
    acceptedQty: sum('acceptedQty'),
    rejectedQty: sum('rejectedQty'),
    onHoldQty: sum('onHoldQty'),
    reworkPendingQty: sum('reworkPendingQty'),
    packedQty: sum('packedQty'),
    dispatchedQty: sum('dispatchedQty'),
    deliveredQty: sum('deliveredQty'),
    remainingQty: sum('remainingQty'),
  };
}

/** Units that still need a new work order: not good, not in progress and not waiting for QC or rework. */
export function qtyNeedingProduction(p: ProductProgress): number {
  const covered =
    p.acceptedQty + p.onHoldQty + p.awaitingQcQty + p.reworkPendingQty + p.wipQty + p.notStartedQty;
  return Math.max(0, roundByUom(p.targetQty - covered, p.uom));
}

// === MATERIAL POSITION (planned / reserved / issued / used / wasted / returned / on floor) ===

export interface MaterialFlow {
  issuedQty: number;
  returnedQty: number;
  usedQty: number;
  wastageQty: number;
  recoverableQty: number;
  onFloorQty: number;
  netIssuedQty: number;
  /** Value of (issued - returned). */
  netIssuedValue: number;
  avgIssueRate: number;
}

export function getMaterialFlow(
  state: ErpPersistentState,
  itemCode: string,
  scope: { woNumbers: Set<string>; orderId?: string }
): MaterialFlow {
  const inScope = (rec: { woNumber: string; orderId?: string }) =>
    scope.woNumbers.has(rec.woNumber) || (scope.orderId !== undefined && rec.orderId === scope.orderId);
  let issuedQty = 0;
  let returnedQty = 0;
  let usedQty = 0;
  let wastageQty = 0;
  let recoverableQty = 0;
  let netValue = 0;
  let issuedValue = 0;
  for (const mi of state.materialIssues) {
    if (mi.itemCode !== itemCode || !inScope(mi)) continue;
    const issued = mi.openingIssued + mi.additionalIssued;
    issuedQty += issued;
    returnedQty += mi.returnedQty;
    issuedValue += issued * mi.unitRate;
    netValue += (issued - mi.returnedQty) * mi.unitRate;
    if (mi.kind === undefined) {
      // Older combined entries: everything not returned was already consumed.
      usedQty += Math.max(0, mi.consumedQty - mi.wastageQty);
      wastageQty += mi.wastageQty;
    }
  }
  for (const u of state.materialUsageLogs || []) {
    if (u.itemCode !== itemCode || !inScope(u)) continue;
    usedQty += u.usedQty;
    wastageQty += u.wastageQty;
    recoverableQty += u.recoverableQty;
  }
  const r3 = (n: number) => Number(n.toFixed(3));
  return {
    issuedQty: r3(issuedQty),
    returnedQty: r3(returnedQty),
    usedQty: r3(usedQty),
    wastageQty: r3(wastageQty),
    recoverableQty: r3(recoverableQty),
    onFloorQty: r3(issuedQty - returnedQty - usedQty - wastageQty),
    netIssuedQty: r3(issuedQty - returnedQty),
    netIssuedValue: round2(netValue),
    avgIssueRate: issuedQty > 0 ? issuedValue / issuedQty : 0,
  };
}

export interface MaterialPosition extends MaterialFlow {
  itemCode: string;
  itemName: string;
  uom: Uom;
  unitCost: number;
  plannedNetQty: number;
  plannedWastageQty: number;
  plannedIssueQty: number;
  reservedQty: number;
  physicalStock: number;
  /** Physical stock not promised to any other order. */
  availableForOrder: number;
  /** Still to be issued against the plan. */
  balanceToIssue: number;
  shortageQty: number;
  onOrderQty: number;
  wastageVarianceQty: number;
  /** Actual less planned cost, on what has been issued and not returned. */
  costVariance: number;
}

/** Quantities requested or ordered and not received yet: for an order, or without one for the general stock. */
export function getOnOrderQty(state: ErpPersistentState, orderId: string | undefined, itemCode: string): number {
  const prs = state.purchaseRequisitions
    .filter((p) => (p.orderId || undefined) === orderId && p.itemCode === itemCode && p.status === 'Open')
    .reduce((s, p) => s + p.requestedQty, 0);
  const pos = state.purchaseOrders
    .filter((p) => (p.orderId || undefined) === orderId && p.status !== 'Cancelled' && p.status !== 'Received')
    .flatMap((p) => p.items)
    .filter((l) => l.itemCode === itemCode)
    .reduce((s, l) => s + Math.max(0, l.orderedQty - l.receivedQty), 0);
  return Number((prs + pos).toFixed(3));
}

/** Stays below its minimum even when the general stock on the way has arrived. Goods bought for an order are kept for that order. */
export const needsRefill = (state: ErpPersistentState, i: ItemMaster) =>
  isLowStock(i) && availableStock(i) + getOnOrderQty(state, undefined, i.code) < i.minStock;

export function getMaterialPositions(state: ErpPersistentState, order: CustomerOrder): MaterialPosition[] {
  const est = getOrderEstimate(state, order.orderId);
  const approved = est?.status !== 'Approved' ? est?.approvedPlans?.[0]?.materials : undefined;
  const planLines = approved || est?.materials;
  const plan = new Map<string, { name: string; uom: Uom; net: number; waste: number; issue: number; cost: number }>();
  const add = (code: string, name: string, uom: Uom, net: number, waste: number, issue: number, cost: number) => {
    const cur = plan.get(code) || { name, uom, net: 0, waste: 0, issue: 0, cost };
    cur.net += net;
    cur.waste += waste;
    cur.issue += issue;
    plan.set(code, cur);
  };
  if (planLines) {
    for (const m of planLines) {
      add(m.childItemCode, m.itemName, m.uom, m.netRequiredQty, m.plannedWastageQty, m.plannedIssueQty, m.unitCost);
    }
  } else {
    for (const b of order.bomSnapshot) {
      const net = roundRequirement(orderLineQty(order, b.parentCode) * b.qtyPer, b.uom, b.rounding);
      const waste = roundRequirement((net * (b.scrapPct || 0)) / 100, b.uom, b.rounding);
      add(b.childItemCode, b.itemName, b.uom, net, waste, net + waste, b.unitCostSnapshot);
    }
  }
  const woNumbers = new Set(getOrderWorkOrders(state, order).map((w) => w.woNumber));
  // Materials issued although they were not planned still have to be visible.
  for (const mi of state.materialIssues) {
    if ((mi.orderId === order.orderId || woNumbers.has(mi.woNumber)) && !plan.has(mi.itemCode)) {
      const it = state.items.find((i) => i.code === mi.itemCode);
      add(mi.itemCode, it?.name || mi.itemCode, mi.uom, 0, 0, 0, mi.unitRate);
    }
  }

  return [...plan.entries()].map(([code, p]) => {
    const item = state.items.find((i) => i.code === code);
    const flow = getMaterialFlow(state, code, { woNumbers, orderId: order.orderId });
    const reservedQty = est?.reservedMap?.[code] || 0;
    const physicalStock = item?.stockFree ?? 0;
    const others = Math.max(0, (item?.reservedStock || 0) - reservedQty);
    const availableForOrder = Math.max(0, roundByUom(physicalStock - others, p.uom));
    const plannedIssueQty = roundByUom(p.issue, p.uom);
    const balanceToIssue = Math.max(0, roundByUom(plannedIssueQty - flow.netIssuedQty, p.uom));
    const wastageVarianceQty = Number((flow.wastageQty - p.waste).toFixed(3));
    return {
      ...flow,
      itemCode: code,
      itemName: item?.name || p.name,
      uom: p.uom,
      unitCost: p.cost,
      plannedNetQty: roundByUom(p.net, p.uom),
      plannedWastageQty: roundByUom(p.waste, p.uom),
      plannedIssueQty,
      reservedQty,
      physicalStock,
      availableForOrder,
      balanceToIssue,
      shortageQty: Math.max(0, roundByUom(balanceToIssue - availableForOrder, p.uom)),
      onOrderQty: getOnOrderQty(state, order.orderId, code),
      wastageVarianceQty,
      costVariance: round2(flow.netIssuedValue - plannedIssueQty * p.cost),
    };
  });
}

// === OPERATIONS ===

export interface OperationProgress {
  step: RoutingStep;
  plannedQty: number;
  okQty: number;
  rejectedQty: number;
  reworkQty: number;
  /** Quantity physically waiting at this operation now. */
  availableQty: number;
  status: 'Waiting' | 'Ready' | 'In Progress' | 'Completed' | 'Outsourced';
  labourHours: number;
  labourCost: number;
  machineHours: number;
  machineCost: number;
  employees: string[];
}

export function getOperationProgress(state: ErpPersistentState, wo: WorkOrder): OperationProgress[] {
  const steps = [...wo.routing].sort((a, b) => a.seqNo - b.seqNo);
  const lots = state.jobLots.filter((l) => l.woNo === wo.woNumber && l.itemCode === wo.productCode);
  const txns = state.lotTransactions.filter(
    (t) => t.woNo === wo.woNumber && t.itemCode === wo.productCode && t.toOp !== 0
  );
  let upstreamRejected = 0;
  return steps.map((step, idx) => {
    const here = lots.filter((l) => l.currentOpSeq === step.seqNo || (idx === 0 && l.currentOpSeq === 0));
    const availableQty = here.reduce((s, l) => s + Math.max(0, getLotNodeActiveQty(l, state.jobLots)), 0);
    const mine = txns.filter((t) => t.fromOp === step.seqNo);
    const okQty = mine.reduce((s, t) => s + t.qtyOk, 0);
    const rejectedQty = mine.reduce((s, t) => s + t.qtyRejected, 0);
    const reworkQty = mine.reduce((s, t) => s + t.qtyRework, 0);
    const plannedQty = Math.max(0, wo.requiredQty - upstreamRejected);
    upstreamRejected += rejectedQty;
    const lab = state.labourEntries.filter((l) => l.woNumber === wo.woNumber && l.operationCode === step.opCode);
    const mac = state.machineUsageLogs.filter((m) => m.woNumber === wo.woNumber && m.operationCode === step.opCode);
    const done = okQty + rejectedQty;
    let status: OperationProgress['status'] = 'Waiting';
    if (done + EPS >= plannedQty && availableQty <= EPS) status = 'Completed';
    else if (done > 0) status = 'In Progress';
    else if (availableQty > 0) status = 'Ready';
    return {
      step,
      plannedQty: roundByUom(plannedQty, wo.uom),
      okQty: roundByUom(okQty, wo.uom),
      rejectedQty: roundByUom(rejectedQty, wo.uom),
      reworkQty: roundByUom(reworkQty, wo.uom),
      availableQty: roundByUom(availableQty, wo.uom),
      status,
      labourHours: round2(lab.reduce((s, l) => s + l.regularHours + l.overtimeHours, 0)),
      labourCost: round2(lab.reduce((s, l) => s + l.totalCost, 0)),
      machineHours: round2(mac.reduce((s, m) => s + m.actualHours, 0)),
      machineCost: round2(mac.reduce((s, m) => s + m.operatingCost + m.maintenanceCost, 0)),
      employees: [...new Set(lab.filter((l) => !l.reversed && !l.reversalOf).map((l) => l.employeeName))],
    };
  });
}

// === ORDER STATUS (follows the real transactions) ===

export function deriveOrderStatus(state: ErpPersistentState, order: CustomerOrder): OrderStatus {
  if (order.status === 'Closed' || order.status === 'Cancelled') return order.status;
  const est = getOrderEstimate(state, order.orderId);
  const wos = getOrderWorkOrders(state, order).filter((w) => w.status !== 'Cancelled');
  if (est && est.status !== 'Approved') {
    if (est.status === 'Draft') return 'Under Estimation';
    return est.status;
  }
  if (wos.length === 0) return est ? 'Approved' : order.status;

  const p = getOrderProgress(state, order);
  const every = (fn: (x: ProductProgress) => boolean) => p.products.every(fn);
  if (every((x) => x.deliveredQty + EPS >= x.targetQty)) return 'Delivered';
  if (every((x) => x.dispatchedQty + EPS >= x.targetQty)) return 'Dispatched';
  if (every((x) => x.packedQty + EPS >= x.targetQty)) return 'Ready for Dispatch';
  if (every((x) => x.acceptedQty + EPS >= x.targetQty)) return 'Packaging';
  const produced = every(
    (x) => x.acceptedQty + x.onHoldQty + x.awaitingQcQty + x.reworkPendingQty + EPS >= x.targetQty
  );
  if (produced) return p.inspectedQty > 0 ? 'Quality Inspection' : 'Production Completed';

  const woNumbers = new Set(wos.map((w) => w.woNumber));
  const started =
    p.producedQty > 0 ||
    p.wipQty > 0 ||
    p.processRejectedQty > 0 ||
    state.materialIssues.some((m) => woNumbers.has(m.woNumber));
  return started ? 'Production In Progress' : 'Production Scheduled';
}

/** Stock ledger with the latest entry first. Older saved data is not in one order. */
export function newestTransactions(state: ErpPersistentState): ErpPersistentState['inventoryTransactions'] {
  return [...state.inventoryTransactions].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
