import {
  CustomerOrder,
  Employee,
  ErpPersistentState,
  JobLot,
  LabourEntry,
  LotTransaction,
  Machine,
  MachineUsageLog,
  MaterialIssueLog,
  MaterialUsageLog,
  OrderExpense,
  RoutingStep,
  WastageLog,
  WastageReason,
  WorkOrder,
  WorkOrderPartRequirement,
  WorkOrderStatus,
} from '../types/erp';
import { formatDateDDMMMYYYY, formatRate } from '../data/initialErpData';
import { DEFAULT_TARIFF_PER_KWH, OVERTIME_MULTIPLIER, round2 } from '../utils/costingEngine';
import {
  getLatestBomForItem,
  getLotNodeActiveQty,
  getNextOpSeqForLot,
  getWorkOrderClosureReadiness,
  getWorkOrderCompletionStats,
  roundByUom,
} from '../utils/lotEngine';
import {
  getMaterialFlow,
  getMaterialPositions,
  getOrderEstimate,
  getOrderProgress,
  getOrderWorkOrders,
  isReleasedForProduction,
  orderLines,
  qtyNeedingProduction,
} from '../utils/orderProgress';
import { TODAY_ISO } from '../utils/today';
import {
  ActionOutcome,
  Actor,
  attempt,
  figure,
  audit,
  fail,
  findItem,
  findOrder,
  fyYear,
  moveStock,
  num,
  patchOrder,
  postRecoveredStock,
  refreshOrder,
  requireNonNegative,
  requireQty,
  requireText,
  setReservation,
  yearlyId,
} from './core';

export const WASTAGE_REASONS: WastageReason[] = [
  'Cutting Loss', 'Machining Loss', 'Material Defect', 'Operator Error', 'Rejection', 'Handling Damage', 'Other',
];

export function findWorkOrder(state: ErpPersistentState, woNumber: string): WorkOrder {
  return state.workOrders.find((w) => w.woNumber === woNumber) || fail(`Work order ${woNumber || ''} not found.`);
}

function openWorkOrder(state: ErpPersistentState, woNumber: string): WorkOrder {
  const wo = findWorkOrder(state, woNumber);
  if (wo.status === 'Closed' || wo.status === 'Cancelled') fail(`${woNumber} is ${wo.status.toLowerCase()}.`);
  return wo;
}

/** The order a work order belongs to, checked to be open for new postings. */
function openOrderOf(state: ErpPersistentState, wo: WorkOrder): CustomerOrder | undefined {
  const order = state.customerOrders.find((o) => o.orderId === wo.orderId || o.linkedWoNumbers.includes(wo.woNumber));
  if (order && (order.status === 'Closed' || order.status === 'Cancelled')) fail(`${order.orderId} is ${order.status.toLowerCase()}.`);
  return order;
}

// === WORK ORDERS ===

export interface NewWorkOrderInput {
  customer: string;
  soRef: string;
  orderId?: string;
  productCode: string;
  requiredQty: number;
  machineId: string;
  shift: string;
  priority: 'High (Urgent)' | 'Normal' | 'Low';
  supervisor: string;
}

function addWorkOrder(
  state: ErpPersistentState,
  input: NewWorkOrderInput,
  actor: Actor,
  plan?: { routing: RoutingStep[]; materialReady: boolean }
): { state: ErpPersistentState; wo: WorkOrder } {
  const item = findItem(state, input.productCode);
  const qty = requireQty(input.requiredQty, item.uom);
  const year = fyYear(state.selectedFy);
  let seq = state.counters.woSeq;
  do seq += 1;
  while (state.workOrders.some((w) => w.woNumber === `SKP-WO-${year}-${String(seq).padStart(5, '0')}`));
  const tag = String(seq).padStart(5, '0');
  const woNumber = `SKP-WO-${year}-${tag}`;

  const parts: WorkOrderPartRequirement[] = [{ itemCode: item.code, uom: item.uom, requiredQty: qty }];
  let materialReady = plan?.materialReady ?? true;
  if (!plan) {
    // Stand-alone jobs keep tracking their sub-parts as lots. Order jobs issue them from stock.
    for (const line of getLatestBomForItem(item.code, state.boms, TODAY_ISO)?.lines || []) {
      const child = state.items.find((i) => i.code === line.childItemCode);
      if (!child) continue;
      const needed = roundByUom(qty * line.qtyPer * (1 + (line.scrapPct || 0) / 100), child.uom);
      if (child.stockFree - (child.reservedStock || 0) < needed) materialReady = false;
      if (child.type === 'part') parts.push({ itemCode: child.code, uom: child.uom, requiredQty: roundByUom(qty * line.qtyPer, child.uom) });
    }
  }
  const master = plan?.routing.length ? plan.routing : state.routings[item.code] || [];
  const routing: RoutingStep[] =
    master.length > 0
      ? master.map((s) => ({ ...s }))
      : state.operations.slice(0, 4).map((op, i) => ({
          seqNo: (i + 1) * 10, opCode: op.opCode, opName: op.name, workCentre: op.defaultWorkCentre,
          cycleTimePerPcSec: 10, setupTimeMin: 15, isOutsourced: false,
        }));

  let lotSeq = state.counters.lotSeq;
  const lots: JobLot[] = parts.map((p) => {
    lotSeq += 1;
    return {
      lotId: `SKP-LOT-${year}-${String(lotSeq).padStart(5, '0')}`, woNo: woNumber, itemCode: p.itemCode, uom: p.uom,
      initialQty: p.requiredQty, parentLotId: null, currentOpSeq: 0, status: 'Free', scrapQty: 0, deliveredQty: 0, returnedQty: 0, dataSource: 'user',
    };
  });
  const wo: WorkOrder = {
    woNumber,
    batchNumber: `SKP-BAT-${year}-${tag}`,
    fy: state.selectedFy,
    orderId: input.orderId || undefined,
    customer: requireText(input.customer, 'Customer'),
    soRef: input.soRef.trim(),
    productCode: item.code,
    uom: item.uom,
    requiredQty: qty,
    parts,
    routing,
    machineId: input.machineId,
    shift: input.shift,
    operator: actor.name,
    supervisor: input.supervisor.trim() || actor.name,
    status: materialReady ? 'Ready for Production' : 'Material Pending',
    priority: input.priority,
    labourCost: 0,
    machineCost: 0,
    overheadCost: 0,
    createdAt: TODAY_ISO,
    dataSource: 'user',
  };
  const next: ErpPersistentState = {
    ...state,
    counters: { ...state.counters, woSeq: seq, lotSeq },
    selectedWoId: woNumber,
    workOrders: [wo, ...state.workOrders],
    jobLots: [...state.jobLots, ...lots],
  };
  return {
    state: audit(next, actor, 'CREATE', 'WorkOrder', woNumber, `${figure(qty)} ${item.uom} ${item.code}${input.orderId ? ` for ${input.orderId}` : ''}.`),
    wo,
  };
}

export function createWorkOrder(state: ErpPersistentState, input: NewWorkOrderInput, actor: Actor): ActionOutcome {
  if (input.orderId) return releaseOrderToProduction(state, input.orderId, { productCode: input.productCode, qty: input.requiredQty, machineId: input.machineId }, actor);
  return attempt(() => {
    const res = addWorkOrder(state, input, actor);
    const ready = res.wo.status === 'Ready for Production';
    return { state: res.state, id: res.wo.woNumber, warn: !ready, message: `Created ${res.wo.woNumber} (${res.wo.batchNumber}): ${res.wo.status}.` };
  });
}

/** Creates the work orders an approved order still needs, one per product. */
export function releaseOrderToProduction(
  state: ErpPersistentState,
  orderId: string,
  opts: { productCode?: string; qty?: number; machineId?: string },
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    if (!isReleasedForProduction(state, order)) fail('Production can start only after the cost estimate is approved.');
    if (['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(order.status)) fail(`${orderId} is ${order.status.toLowerCase()}.`);
    const progress = getOrderProgress(state, order);
    const materialReady = getMaterialPositions(state, order).every((m) => m.shortageQty <= 0);
    let next = state;
    const made: WorkOrder[] = [];
    for (const line of orderLines(order)) {
      if (opts.productCode && opts.productCode !== line.productCode) continue;
      const open = qtyNeedingProduction(progress.products.find((p) => p.productCode === line.productCode)!);
      if (open <= 0) continue;
      const qty = opts.qty ? requireQty(opts.qty, line.uom) : open;
      if (qty > open) fail(`Only ${figure(open)} ${line.uom} of ${line.productName} still needs a work order.`);
      const routing = order.routingSnapshot.filter((s) => !s.productCode || s.productCode === line.productCode);
      const machine =
        opts.machineId ||
        getOrderEstimate(next, orderId)?.machines.find((m) => m.parentCode === line.productCode && m.machineId !== 'MANUAL')?.machineId ||
        getOrderWorkOrders(next, order).find((w) => w.productCode === line.productCode)?.machineId ||
        '';
      const res = addWorkOrder(
        next,
        {
          customer: order.customerName, soRef: orderId, orderId, productCode: line.productCode, requiredQty: qty, machineId: machine,
          shift: 'Shift A (06:00 - 14:00)', priority: order.priority, supervisor: actor.name,
        },
        actor,
        { routing, materialReady }
      );
      next = res.state;
      made.push(res.wo);
    }
    if (made.length === 0) fail('Every unit of this order already has a work order.');
    next = patchOrder(next, orderId, { linkedWoNumbers: [...order.linkedWoNumbers, ...made.map((w) => w.woNumber)] });
    next = refreshOrder(next, orderId, actor, `Released to production: ${made.map((w) => w.woNumber).join(', ')}.`);
    return {
      state: next,
      id: made[0].woNumber,
      warn: !materialReady,
      message: `Released ${made.map((w) => w.woNumber).join(', ')} for ${orderId}.${materialReady ? '' : ' Some material is still short.'}`,
    };
  });
}

export interface MoveLotInput {
  woNumber: string;
  lotId: string;
  qtyMoved: number;
  toOp: number;
  qtyOk: number;
  qtyRejected: number;
  qtyRework: number;
  actualCycleSec: number;
  actualSetupMin: number;
  manpowerActual?: number;
  workCentre: string;
  operator: string;
  approvedBy: string;
  remarks: string;
  isReturnToStore?: boolean;
  /** Needed to skip or repeat an operation instead of taking the next one. */
  overrideReason?: string;
}

function moveLot(state: ErpPersistentState, input: MoveLotInput, actor: Actor, mayOverride: boolean): { state: ErpPersistentState; peCode: string } {
  const wo = openWorkOrder(state, input.woNumber);
  if (wo.status === 'On Hold') fail(`${wo.woNumber} is on hold.`);
  const order = openOrderOf(state, wo);
  const lot = state.jobLots.find((l) => l.lotId === input.lotId && l.woNo === wo.woNumber) || fail(`Lot ${input.lotId} not found.`);
  if (lot.currentOpSeq === 9999 || lot.status === 'Delivered') fail(`Lot ${lot.lotId} is already finished.`);
  const active = getLotNodeActiveQty(lot, state.jobLots);
  const moved = requireQty(input.qtyMoved, lot.uom, 'Quantity to move');
  const part = (v: number, label: string) => {
    const n = requireNonNegative(v, label);
    if (lot.uom === 'pcs' && !Number.isInteger(n)) fail(`${label} must be a whole number of pieces.`);
    return n;
  };
  const ok = part(input.qtyOk, 'OK quantity');
  const rejected = part(input.qtyRejected, 'Rejected quantity');
  const rework = part(input.qtyRework, 'Rework quantity');
  if (moved - active > 0.001) fail(`Only ${figure(active)} ${lot.uom} is available in ${lot.lotId}.`);
  const gap = Number((moved - ok - rejected - rework).toFixed(4));
  if (Math.abs(gap) > 0.001) fail(`OK + rejected + rework must equal the moved quantity (difference ${gap}).`);

  const expected = getNextOpSeqForLot(lot, wo);
  if (!input.isReturnToStore) {
    if (input.toOp !== 9999 && !wo.routing.some((r) => r.seqNo === input.toOp)) fail(`Operation ${input.toOp} is not in the routing of ${wo.woNumber}.`);
    if (input.toOp !== expected) {
      if (!mayOverride) fail('Finish the operations in sequence. Only a production manager or admin may skip one.');
      requireText(input.overrideReason, 'Reason for changing the operation sequence');
    }
    if (order && order.bomSnapshot.length > 0 && lot.currentOpSeq === 0 && getOrderEstimate(state, order.orderId)) {
      if (!state.materialIssues.some((m) => m.woNumber === wo.woNumber && m.kind !== 'Return')) {
        fail(`Issue material to ${wo.woNumber} before starting production.`);
      }
    }
  }

  const year = fyYear(wo.fy);
  const txnSeq = state.counters.txnSeq + 1;
  let lotSeq = state.counters.lotSeq;
  let wastageSeq = state.counters.wastageSeq;
  const opTag = input.isReturnToStore ? 'RET' : input.toOp === 9999 ? 'OPFG' : `OP${input.toOp}`;
  const peCode = `SKP-PE-${wo.woNumber.replace('SKP-WO-', '').replace(/[^A-Z0-9]/gi, '')}-${opTag}-${String(txnSeq).padStart(3, '0')}`;

  const lots = state.jobLots.map((l) => ({ ...l }));
  const target = lots.find((l) => l.lotId === lot.lotId)!;
  const children: JobLot[] = [];
  let childId: string | null = null;
  const spawn = (qty: number, op: number, status: JobLot['status']) => {
    lotSeq += 1;
    const id = `SKP-LOT-${year}-${String(lotSeq).padStart(5, '0')}`;
    children.push({
      lotId: id, woNo: lot.woNo, itemCode: lot.itemCode, uom: lot.uom, initialQty: roundByUom(qty, lot.uom), parentLotId: lot.lotId,
      currentOpSeq: op, status, scrapQty: 0, deliveredQty: 0, returnedQty: 0, dataSource: 'user',
    });
    if (!childId) childId = id;
  };

  if (input.isReturnToStore) {
    target.returnedQty = roundByUom(target.returnedQty + moved, lot.uom);
  } else {
    if (rejected > 0) target.scrapQty = roundByUom(target.scrapQty + rejected, lot.uom);
    if (ok > 0) {
      if (input.toOp === 9999) {
        target.deliveredQty = roundByUom(target.deliveredQty + ok, lot.uom);
        if (getLotNodeActiveQty(target, lots) <= 0.0001 && target.scrapQty === 0 && target.returnedQty === 0 && rework === 0) {
          target.status = 'Delivered';
          target.currentOpSeq = 9999;
        }
      } else {
        const inPlace =
          moved === active && rejected === 0 && rework === 0 && lot.parentLotId !== null &&
          !lots.some((l) => l.parentLotId === lot.lotId) &&
          target.scrapQty === 0 && target.deliveredQty === 0 && target.returnedQty === 0;
        if (inPlace) {
          target.currentOpSeq = input.toOp;
          target.status = 'WIP';
        } else spawn(ok, input.toOp, 'WIP');
      }
    }
    if (rework > 0) spawn(rework, lot.currentOpSeq || wo.routing[0]?.seqNo || 10, 'Rework');
  }
  const allLots = [...lots, ...children];

  const step = wo.routing.find((r) => r.seqNo === lot.currentOpSeq);
  const people = Math.max(1, num(input.manpowerActual) || step?.manpowerCount || 1);
  const txn: LotTransaction = {
    txnId: `SKP-TXN-${year}-${String(txnSeq).padStart(5, '0')}`, peCode, woNo: wo.woNumber, lotId: lot.lotId, childLotId: childId,
    itemCode: lot.itemCode, uom: lot.uom, fromOp: lot.currentOpSeq, toOp: input.isReturnToStore ? 0 : input.toOp,
    qtyMoved: moved, qtyOk: ok, qtyRejected: rejected, qtyRework: rework,
    actualCycleSec: num(input.actualCycleSec), actualSetupMin: num(input.actualSetupMin), manpowerActual: people, txnDate: TODAY_ISO,
    workCentre: input.workCentre || step?.workCentre || wo.machineId, operator: input.operator.trim() || wo.operator,
    approvedBy: input.approvedBy.trim() || wo.supervisor,
    remarks: [input.remarks.trim(), input.overrideReason?.trim() ? `Sequence override: ${input.overrideReason.trim()}` : ''].filter(Boolean).join(' | '),
  };

  let next: ErpPersistentState = { ...state, jobLots: allLots, lotTransactions: [txn, ...state.lotTransactions] };
  const item = findItem(state, lot.itemCode);
  if (rejected > 0) {
    wastageSeq += 1;
    const log: WastageLog = {
      id: `SKP-WST-${year}-${String(wastageSeq).padStart(5, '0')}`, woNumber: wo.woNumber, orderId: order?.orderId, fy: wo.fy, itemCode: item.code,
      uom: item.uom, stageName: step?.opName || 'Shopfloor Operation', category: 'Operation Rejection', scrapType: 'Non-Reusable Scrap',
      inputQty: moved, wastageQty: rejected, ratePerUnit: item.unitRate, loggedAt: TODAY_ISO,
    };
    next = { ...next, wastageLogs: [log, ...next.wastageLogs] };
    next = postRecoveredStock(next, item, 'Rejected Materials', rejected, 0, {
      referenceId: wo.woNumber, woNumber: wo.woNumber, orderId: order?.orderId, remarks: `Rejected at ${step?.opName || 'operation'}`,
    }, actor);
  }

  // Standard cost of this move, for the work-order cost sheet. Order costs use the logged hours instead.
  const machine = state.machines.find((m) => m.id === (input.workCentre || step?.workCentre || wo.machineId));
  const hours = (moved * num(input.actualCycleSec)) / 3600 + num(input.actualSetupMin) / 60;
  const labour = round2(hours * people * (step?.labourRatePerHr || 180));
  const machineCost = round2(hours * (machine?.hourlyCost || 0));
  const stats = getWorkOrderCompletionStats(wo, allLots, state.items);
  let status: WorkOrderStatus = wo.status;
  if (stats.wipQty === 0 && stats.freeQty === 0 && stats.completedQty + stats.scrapQty + stats.returnedQty >= wo.requiredQty) status = 'Completed';
  else if (rework > 0) status = 'Rework Required';
  else if (stats.wipQty > 0 || stats.completedQty > 0) status = 'In Progress';
  next = {
    ...next,
    counters: { ...next.counters, txnSeq, lotSeq, wastageSeq },
    workOrders: next.workOrders.map((w) =>
      w.woNumber === wo.woNumber
        ? {
            ...w, status, operator: input.operator.trim() || w.operator, labourCost: round2(w.labourCost + labour),
            machineCost: round2(w.machineCost + machineCost), overheadCost: round2(w.overheadCost + (labour + machineCost) * 0.25),
          }
        : w
    ),
  };
  return { state: refreshOrder(next, order?.orderId, actor, `${wo.woNumber}: ${step?.opName || 'production started'}.`), peCode };
}

export function executeLotMove(state: ErpPersistentState, input: MoveLotInput, actor: Actor, mayOverride: boolean): ActionOutcome {
  return attempt(() => {
    const res = moveLot(state, input, actor, mayOverride);
    const next = audit(res.state, actor, input.overrideReason ? 'LOT_MOVE_OVERRIDE' : 'LOT_MOVE', 'WorkOrder', input.woNumber, `${res.peCode}: ${input.qtyOk} OK, ${input.qtyRejected} rejected, ${input.qtyRework} rework.`);
    return {
      state: next,
      message: input.isReturnToStore ? `Returned ${figure(input.qtyMoved)} from ${input.lotId}.` : `${res.peCode}: ${figure(input.qtyOk)} OK, ${figure(input.qtyRejected)} rejected, ${figure(input.qtyRework)} rework.`,
    };
  });
}

export interface OperationProgressInput {
  woNumber: string;
  opSeq: number;
  okQty: number;
  rejectedQty: number;
  reworkQty: number;
  operator: string;
  remarks: string;
}

/** Books output of one operation. Quantities are taken from the lots waiting there, oldest first. */
export function recordOperationProgress(state: ErpPersistentState, input: OperationProgressInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const wo = openWorkOrder(state, input.woNumber);
    const steps = [...wo.routing].sort((a, b) => a.seqNo - b.seqNo);
    const idx = steps.findIndex((s) => s.seqNo === input.opSeq);
    if (idx < 0) fail('Operation not found in this work order.');
    const step = steps[idx];
    const toOp = steps[idx + 1]?.seqNo ?? 9999;
    let ok = requireNonNegative(input.okQty, 'OK quantity');
    let rejected = requireNonNegative(input.rejectedQty, 'Rejected quantity');
    const rework = requireNonNegative(input.reworkQty, 'Rework quantity');
    let left = requireQty(ok + rejected + rework, wo.uom, 'Total quantity');
    const waiting = (s: ErpPersistentState) =>
      s.jobLots
        .filter((l) => l.woNo === wo.woNumber && l.itemCode === wo.productCode && (l.currentOpSeq === step.seqNo || (idx === 0 && l.currentOpSeq === 0)))
        .map((l) => ({ lot: l, qty: getLotNodeActiveQty(l, s.jobLots) }))
        .filter((x) => x.qty > 0.0001);
    const available = waiting(state).reduce((s, x) => s + x.qty, 0);
    if (left > available + 0.0005) {
      fail(available > 0
        ? `Only ${figure(roundByUom(available, wo.uom))} ${wo.uom} is ready at ${step.opName}.`
        : `Nothing is ready at ${step.opName}. Finish the previous operation first.`);
    }
    const base = {
      woNumber: wo.woNumber, actualCycleSec: step.cycleTimePerPcSec, manpowerActual: step.manpowerCount, workCentre: step.workCentre,
      operator: input.operator, approvedBy: actor.name, remarks: input.remarks,
    };
    let working = state;
    let setup = state.lotTransactions.some((t) => t.woNo === wo.woNumber && t.fromOp === step.seqNo) ? 0 : step.setupTimeMin;
    while (left > 0.0005) {
      // Units already at the operation go first; then new ones are started from the ready stock.
      const lots = waiting(working);
      const at = lots.find((x) => x.lot.currentOpSeq === step.seqNo);
      if (!at) {
        const free = lots[0] || fail('Nothing is ready at this operation.');
        const qty = roundByUom(Math.min(free.qty, left), wo.uom);
        working = moveLot(working, { ...base, lotId: free.lot.lotId, qtyMoved: qty, toOp: step.seqNo, qtyOk: qty, qtyRejected: 0, qtyRework: 0, actualCycleSec: 0, actualSetupMin: 0 }, actor, false).state;
        continue;
      }
      const qty = roundByUom(Math.min(at.qty, left), wo.uom);
      const takeOk = roundByUom(Math.min(ok, qty), wo.uom);
      const takeRej = roundByUom(Math.min(rejected, qty - takeOk), wo.uom);
      const takeRew = roundByUom(qty - takeOk - takeRej, wo.uom);
      working = moveLot(working, { ...base, lotId: at.lot.lotId, qtyMoved: qty, toOp, qtyOk: takeOk, qtyRejected: takeRej, qtyRework: takeRew, actualSetupMin: setup }, actor, false).state;
      setup = 0;
      ok -= takeOk;
      rejected -= takeRej;
      left = roundByUom(left - qty, wo.uom);
    }
    working = audit(working, actor, 'OPERATION', 'WorkOrder', wo.woNumber, `${step.opName}: ${input.okQty} OK, ${input.rejectedQty} rejected, ${input.reworkQty} rework.`);
    return { state: working, message: `${step.opName}: ${figure(input.okQty)} OK, ${figure(input.rejectedQty)} rejected, ${figure(input.reworkQty)} rework.` };
  });
}

export function setWorkOrderStatus(state: ErpPersistentState, woNumber: string, status: WorkOrderStatus, actor: Actor): ActionOutcome {
  if (status === 'Closed') return closeWorkOrder(state, woNumber, actor.name, actor);
  return attempt(() => {
    const wo = openWorkOrder(state, woNumber);
    if (status === 'Cancelled') fail('Cancel the customer order, or return its quantities to store and close the work order.');
    if (status === 'Completed' && getWorkOrderCompletionStats(wo, state.jobLots, state.items).completedQty <= 0) {
      fail('Nothing is completed on this work order yet.');
    }
    const next = { ...state, workOrders: state.workOrders.map((w) => (w.woNumber === woNumber ? { ...w, status } : w)) };
    return { state: audit(next, actor, 'STATUS_CHANGE', 'WorkOrder', woNumber, `${wo.status} to ${status}.`), message: `${woNumber} is now ${status}.` };
  });
}

export function closeWorkOrder(state: ErpPersistentState, woNumber: string, approvedBy: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const wo = findWorkOrder(state, woNumber);
    const ready = getWorkOrderClosureReadiness(wo, state.jobLots, state.items);
    if (!ready.canClose) fail(ready.reasonIfBlocked || 'This work order cannot be closed yet.');
    const next = {
      ...state,
      workOrders: state.workOrders.map((w) =>
        w.woNumber === woNumber ? { ...w, status: 'Closed' as const, closedAt: TODAY_ISO, approvedBy: approvedBy.trim() || w.supervisor } : w
      ),
    };
    return { state: audit(next, actor, 'CLOSE', 'WorkOrder', woNumber, `Closed by ${approvedBy || actor.name}.`), message: `${woNumber} closed.` };
  });
}

// === MATERIAL: ISSUE, RETURN, USAGE ===

export interface MaterialMoveInput {
  woNumber: string;
  itemCode: string;
  qty: number;
  reason?: string;
}

function flowOf(state: ErpPersistentState, wo: WorkOrder, itemCode: string) {
  return getMaterialFlow(state, itemCode, { woNumbers: new Set([wo.woNumber]) });
}

function issueLog(state: ErpPersistentState, wo: WorkOrder, orderId: string | undefined, itemCode: string, actor: Actor): MaterialIssueLog {
  const item = findItem(state, itemCode);
  const order = orderId ? findOrder(state, orderId) : undefined;
  const line = order
    ? order.bomSnapshot.find((b) => b.childItemCode === itemCode)
    : getLatestBomForItem(wo.productCode, state.boms, wo.createdAt)?.lines.find((l) => l.childItemCode === itemCode);
  return {
    id: `SKP-MI-${fyYear(wo.fy)}-${String(state.counters.issueSeq + 1).padStart(5, '0')}`,
    woNumber: wo.woNumber, orderId, fy: wo.fy, itemCode, uom: item.uom,
    stdBomQty: line ? roundByUom(wo.requiredQty * line.qtyPer, item.uom) : 0,
    openingIssued: 0, additionalIssued: 0, returnedQty: 0, consumedQty: 0, wastageQty: 0,
    unitRate: item.avgCost || item.unitRate, scrapType: '', responsibleEmployee: actor.name, loggedAt: TODAY_ISO,
  };
}

function doIssue(state: ErpPersistentState, input: MaterialMoveInput, actor: Actor): ErpPersistentState {
  const wo = openWorkOrder(state, input.woNumber);
  const order = openOrderOf(state, wo);
  const item = findItem(state, input.itemCode);
  const qty = requireQty(input.qty, item.uom, 'Issue quantity');
  let reserved = 0;
  let additional = false;
  if (order) {
    if (!isReleasedForProduction(state, order)) fail(`The plan of ${order.orderId} is not approved, so material cannot be issued.`);
    const pos = getMaterialPositions(state, order).find((m) => m.itemCode === item.code);
    reserved = pos?.reservedQty || 0;
    additional = qty > (pos?.balanceToIssue || 0) + 0.0005;
    if (additional && !(input.reason || '').trim()) {
      fail(`Only ${figure(pos?.balanceToIssue || 0)} ${item.uom} of ${item.name} is left in the plan. Give a reason for the additional issue.`);
    }
  }
  const fromReserve = Math.min(reserved, qty);
  const base = issueLog(state, wo, order?.orderId, item.code, actor);
  const log: MaterialIssueLog = {
    ...base, kind: 'Issue', openingIssued: additional ? 0 : qty, additionalIssued: additional ? qty : 0, consumedQty: qty, reason: (input.reason || '').trim() || undefined,
  };
  let next = moveStock(state, {
    type: 'Material Issue', itemCode: item.code, qtyDelta: -qty, reserveDelta: -fromReserve, unitCost: log.unitRate, referenceType: 'WorkOrder',
    referenceId: log.id, orderId: order?.orderId, woNumber: wo.woNumber, performedBy: actor.name,
    remarks: `${additional ? 'Additional issue' : 'Issued'} to ${wo.woNumber}${log.reason ? `: ${log.reason}` : ''}`,
  });
  if (order) next = setReservation(next, order.orderId, item.code, -fromReserve);
  next = {
    ...next,
    counters: { ...next.counters, issueSeq: next.counters.issueSeq + 1 },
    materialIssues: [log, ...next.materialIssues],
    workOrders: next.workOrders.map((w) => (w.woNumber === wo.woNumber && w.status === 'Material Pending' ? { ...w, status: 'Ready for Production' } : w)),
  };
  next = refreshOrder(next, order?.orderId, actor, `Material issued to ${wo.woNumber}.`);
  return audit(next, actor, additional ? 'ADDITIONAL_ISSUE' : 'MATERIAL_ISSUE', 'MaterialIssue', log.id, `${figure(qty)} ${item.uom} of ${item.code} to ${wo.woNumber}.${log.reason ? ` ${log.reason}` : ''}`);
}

/** "5 kg of Copper Wire", for messages. */
function quantityOf(state: ErpPersistentState, input: MaterialMoveInput): string {
  const item = findItem(state, input.itemCode);
  return `${figure(input.qty)} ${item.uom} of ${item.name}`;
}

export function issueMaterial(state: ErpPersistentState, input: MaterialMoveInput, actor: Actor): ActionOutcome {
  return attempt(() => ({ state: doIssue(state, input, actor), message: `Issued ${quantityOf(state, input)} to ${input.woNumber}.` }));
}

/** Issues everything still planned for an order, as far as stock allows. */
export function issuePlannedMaterials(state: ErpPersistentState, woNumber: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const wo = openWorkOrder(state, woNumber);
    const order = openOrderOf(state, wo) || fail('This work order is not linked to a customer order.');
    let next = state;
    let count = 0;
    let short = 0;
    for (const m of getMaterialPositions(state, order)) {
      const qty = roundByUom(Math.min(m.balanceToIssue, m.availableForOrder), m.uom);
      if (m.shortageQty > 0) short += 1;
      if (!(qty > 0)) continue;
      next = doIssue(next, { woNumber, itemCode: m.itemCode, qty }, actor);
      count += 1;
    }
    if (count === 0) fail(short > 0 ? 'No stock is available for the remaining materials.' : 'All planned material is already issued.');
    return { state: next, warn: short > 0, message: `Issued ${count} ${count === 1 ? 'material' : 'materials'} to ${woNumber}.${short > 0 ? ` ${short} still short.` : ''}` };
  });
}

function doReturn(state: ErpPersistentState, input: MaterialMoveInput, actor: Actor): ErpPersistentState {
  const wo = findWorkOrder(state, input.woNumber);
  const order = openOrderOf(state, wo);
  const item = findItem(state, input.itemCode);
  const qty = requireQty(input.qty, item.uom, 'Return quantity');
  const flow = flowOf(state, wo, item.code);
  if (qty > flow.onFloorQty + 0.0005) fail(`Only ${figure(flow.onFloorQty)} ${item.uom} of ${item.name} is on the shop floor of ${wo.woNumber}.`);
  const log: MaterialIssueLog = {
    ...issueLog(state, wo, order?.orderId, item.code, actor),
    kind: 'Return', returnedQty: qty, consumedQty: -qty, unitRate: flow.avgIssueRate, reason: (input.reason || '').trim() || undefined,
  };
  const next = moveStock(state, {
    type: 'Material Return', itemCode: item.code, qtyDelta: qty, unitCost: flow.avgIssueRate, referenceType: 'WorkOrder', referenceId: log.id,
    orderId: order?.orderId, woNumber: wo.woNumber, performedBy: actor.name, remarks: `Returned from ${wo.woNumber}${log.reason ? `: ${log.reason}` : ''}`,
  });
  return audit(
    { ...next, counters: { ...next.counters, issueSeq: next.counters.issueSeq + 1 }, materialIssues: [log, ...next.materialIssues] },
    actor, 'MATERIAL_RETURN', 'MaterialIssue', log.id, `${figure(qty)} ${item.uom} of ${item.code} back from ${wo.woNumber}.`
  );
}

export function returnMaterial(state: ErpPersistentState, input: MaterialMoveInput, actor: Actor): ActionOutcome {
  return attempt(() => ({ state: doReturn(state, input, actor), message: `Returned ${quantityOf(state, input)} to the store.` }));
}

export interface MaterialUsageInput {
  woNumber: string;
  itemCode: string;
  usedQty: number;
  wastageQty: number;
  reason?: WastageReason;
  recoverableQty?: number;
  scrapValue?: number;
  opCode?: string;
  remarks: string;
}

function doUsage(state: ErpPersistentState, input: MaterialUsageInput, actor: Actor): ErpPersistentState {
  const wo = findWorkOrder(state, input.woNumber);
  const order = openOrderOf(state, wo);
  const item = findItem(state, input.itemCode);
  const clean = (v: unknown, label: string) => {
    const n = requireNonNegative(v, label);
    if (item.uom === 'pcs' && !Number.isInteger(n)) fail(`${label} must be a whole number of pieces.`);
    return roundByUom(n, item.uom);
  };
  const used = clean(input.usedQty, 'Used quantity');
  const waste = clean(input.wastageQty, 'Wastage');
  const recoverable = clean(input.recoverableQty, 'Recoverable scrap');
  const scrapValue = round2(requireNonNegative(input.scrapValue, 'Scrap value'));
  if (used + waste <= 0) fail('Enter a used quantity or a wastage quantity.');
  if (waste > 0 && !input.reason) fail('Select a reason for the wastage.');
  if (recoverable > waste) fail('Recoverable scrap cannot be more than the wastage.');
  if (scrapValue > 0 && recoverable <= 0) fail('Enter the recoverable quantity for this scrap value.');
  const flow = flowOf(state, wo, item.code);
  if (used + waste > flow.onFloorQty + 0.0005) {
    fail(`Only ${figure(flow.onFloorQty)} ${item.uom} of ${item.name} is on the shop floor of ${wo.woNumber}. Issue more material first.`);
  }
  const seq = (state.counters.usageSeq || 0) + 1;
  const id = yearlyId('USE', seq);
  const log: MaterialUsageLog = {
    id, date: TODAY_ISO, orderId: order?.orderId, woNumber: wo.woNumber, itemCode: item.code, uom: item.uom, usedQty: used, wastageQty: waste,
    reason: waste > 0 ? input.reason : undefined, recoverableQty: recoverable, scrapValue, unitRate: flow.avgIssueRate, opCode: input.opCode || undefined,
    remarks: input.remarks.trim(), loggedBy: actor.name,
  };
  let next: ErpPersistentState = {
    ...state,
    counters: { ...state.counters, usageSeq: seq },
    materialUsageLogs: [log, ...state.materialUsageLogs],
  };
  if (waste > 0) {
    const wseq = next.counters.wastageSeq + 1;
    const step = wo.routing.find((r) => r.opCode === input.opCode);
    const entry: WastageLog = {
      id: `SKP-WST-${fyYear(wo.fy)}-${String(wseq).padStart(5, '0')}`, woNumber: wo.woNumber, orderId: order?.orderId, fy: wo.fy, itemCode: item.code,
      uom: item.uom, stageName: step?.opName || 'Production', category: input.reason!, scrapType: recoverable > 0 ? 'Reusable Scrap' : 'Non-Reusable Scrap',
      inputQty: used + waste, wastageQty: waste, ratePerUnit: flow.avgIssueRate, scrapRecoveryValue: scrapValue, recoverableQty: recoverable, usageId: id, loggedAt: TODAY_ISO,
    };
    next = { ...next, counters: { ...next.counters, wastageSeq: wseq }, wastageLogs: [entry, ...next.wastageLogs] };
  }
  if (recoverable > 0) {
    next = postRecoveredStock(next, item, 'Scrap', recoverable, round2(scrapValue / recoverable), {
      referenceId: id, orderId: order?.orderId, woNumber: wo.woNumber, remarks: `Recovered scrap from ${wo.woNumber}`,
    }, actor);
  }
  return audit(next, actor, 'MATERIAL_USAGE', 'MaterialUsage', id, `${item.code}: ${used} used, ${waste} wasted${input.reason ? ` (${input.reason})` : ''} on ${wo.woNumber}.`);
}

export function logMaterialUsage(state: ErpPersistentState, input: MaterialUsageInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const next = doUsage(state, input, actor);
    const wo = findWorkOrder(next, input.woNumber);
    const order = openOrderOf(next, wo);
    const pos = order && getMaterialPositions(next, order).find((m) => m.itemCode === input.itemCode);
    const over = pos && pos.wastageVarianceQty > 0.0005;
    return {
      state: next,
      warn: Boolean(over),
      message: over
        ? `Recorded. Wastage of ${pos.itemName} is now ${pos.wastageVarianceQty} ${pos.uom} above plan.`
        : `Saved for ${findItem(next, input.itemCode).name}: ${figure(input.usedQty)} used, ${figure(input.wastageQty || 0)} wasted.`,
    };
  });
}

export interface MaterialIssueInput {
  woNumber: string;
  orderId?: string;
  itemCode: string;
  openingQty: number;
  additionalQty: number;
  returnedQty: number;
  wastageQty: number;
  scrapType: string;
}

/** One-step entry of the wastage screen: issue, return, and book the rest as used or wasted. */
export function commitMaterialIssue(state: ErpPersistentState, input: MaterialIssueInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const issued = requireNonNegative(input.openingQty, 'Opening issue') + requireNonNegative(input.additionalQty, 'Additional issue');
    const back = requireNonNegative(input.returnedQty, 'Return');
    const waste = requireNonNegative(input.wastageQty, 'Wastage');
    if (issued <= 0) fail('Enter a quantity to issue.');
    if (back + waste > issued + 0.0005) fail('Return and wastage together are more than the issued quantity.');
    const item = findItem(state, input.itemCode);
    let next = doIssue(state, { woNumber: input.woNumber, itemCode: item.code, qty: issued, reason: input.additionalQty > 0 ? 'Additional issue' : undefined }, actor);
    if (back > 0) next = doReturn(next, { woNumber: input.woNumber, itemCode: item.code, qty: back }, actor);
    const used = roundByUom(issued - back - waste, item.uom);
    if (used + waste > 0) {
      next = doUsage(next, { woNumber: input.woNumber, itemCode: item.code, usedQty: used, wastageQty: waste, reason: waste > 0 ? 'Other' : undefined, remarks: input.scrapType }, actor);
    }
    return { state: next, message: `Saved ${figure(issued)} ${item.uom} of ${item.name} for ${input.woNumber}.` };
  });
}

// === LABOUR, MACHINES, EXPENSES ===

export function saveEmployee(state: ErpPersistentState, emp: Omit<Employee, 'id'> & { id?: string }, actor: Actor): ActionOutcome {
  return attempt(() => {
    const name = requireText(emp.name, 'Employee name');
    requireNonNegative(emp.hourlyRate, 'Hourly rate');
    let seq = state.counters.empSeq || 0;
    let id = emp.id || '';
    if (!emp.id) {
      do {
        seq += 1;
        id = `EMP-${String(seq).padStart(3, '0')}`;
      } while (state.employees.some((e) => e.id === id));
    }
    const rec: Employee = { ...emp, id, name };
    const next = {
      ...state,
      counters: { ...state.counters, empSeq: seq },
      employees: emp.id ? state.employees.map((e) => (e.id === id ? rec : e)) : [rec, ...state.employees],
    };
    return { state: audit(next, actor, emp.id ? 'UPDATE' : 'CREATE', 'Employee', id, name), id, message: `Saved employee ${name}.` };
  });
}

export interface AddLabourInput {
  date: string;
  orderId?: string;
  woNumber: string;
  operationCode: string;
  employeeId: string;
  shift: string;
  regularHours: number;
  overtimeHours: number;
  completedQty: number;
  remarks: string;
}

export function addLabourEntry(state: ErpPersistentState, input: AddLabourInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const emp = state.employees.find((e) => e.id === input.employeeId) || fail('Select an employee.');
    if (emp.status !== 'Active') fail(`${emp.name} is ${emp.status.toLowerCase()}.`);
    const wo = findWorkOrder(state, input.woNumber);
    const order = openOrderOf(state, wo);
    const date = input.date || TODAY_ISO;
    if (date > TODAY_ISO) fail('Hours cannot be recorded for a future date.');
    const regular = requireNonNegative(input.regularHours, 'Regular hours');
    const overtime = requireNonNegative(input.overtimeHours, 'Overtime hours');
    if (regular + overtime <= 0) fail('Enter the hours worked.');
    const mine = state.labourEntries.filter((l) => l.employeeId === emp.id && l.date === date);
    if (mine.some((l) => l.woNumber === wo.woNumber && l.operationCode === input.operationCode && !l.reversed && !l.reversalOf)) {
      fail(`${emp.name} already has hours for ${wo.woNumber} ${input.operationCode} on ${formatDateDDMMMYYYY(date)}. Reverse that entry to correct it.`);
    }
    const total = mine.reduce((s, l) => s + l.regularHours + l.overtimeHours, 0) + regular + overtime;
    if (total > 24) fail(`${emp.name} would have ${total} hours on ${formatDateDDMMMYYYY(date)}.`);
    const seq = (state.counters.labourSeq || 0) + 1;
    const entry: LabourEntry = {
      id: yearlyId('LAB', seq), date, orderId: order?.orderId, woNumber: wo.woNumber, operationCode: input.operationCode, employeeId: emp.id, employeeName: emp.name,
      shift: input.shift, regularHours: regular, overtimeHours: overtime, hourlyRate: emp.hourlyRate,
      totalCost: round2((regular + overtime * OVERTIME_MULTIPLIER) * emp.hourlyRate), completedQty: num(input.completedQty), remarks: input.remarks, loggedBy: actor.name,
    };
    const next = { ...state, counters: { ...state.counters, labourSeq: seq }, labourEntries: [entry, ...state.labourEntries] };
    return { state: audit(next, actor, 'LABOUR_LOG', 'LabourEntry', entry.id, `${emp.name}: ${regular}h + ${overtime}h overtime on ${wo.woNumber} (${formatRate(entry.totalCost)}).`), id: entry.id, message: `Recorded ${regular + overtime} hours for ${emp.name}.` };
  });
}

export interface AddMachineUsageInput {
  date: string;
  orderId?: string;
  woNumber: string;
  machineId: string;
  operationCode?: string;
  startTime: string;
  endTime: string;
  actualHours: number;
  downtimeHours: number;
  energyKwh: number;
  maintenanceCost: number;
  remarks: string;
}

export function addMachineUsageLog(state: ErpPersistentState, input: AddMachineUsageInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const machine = state.machines.find((m) => m.id === input.machineId) || fail('Select a machine.');
    const wo = findWorkOrder(state, input.woNumber);
    const order = openOrderOf(state, wo);
    const date = input.date || TODAY_ISO;
    if (date > TODAY_ISO) fail('Machine hours cannot be recorded for a future date.');
    const hours = requireNonNegative(input.actualHours, 'Running hours');
    const down = requireNonNegative(input.downtimeHours, 'Downtime');
    if (hours <= 0) fail('Enter the running hours.');
    const day = state.machineUsageLogs.filter((l) => l.machineId === machine.id && l.date === date).reduce((s, l) => s + l.actualHours + l.downtimeHours, 0);
    if (day + hours + down > 24) fail(`${machine.name} would have more than 24 hours on ${formatDateDDMMMYYYY(date)}.`);
    const kwh = requireNonNegative(input.energyKwh, 'Energy');
    const seq = (state.counters.machLogSeq || 0) + 1;
    const log: MachineUsageLog = {
      id: yearlyId('MLG', seq), date, orderId: order?.orderId, woNumber: wo.woNumber, machineId: machine.id, machineName: machine.name,
      operationCode: input.operationCode || undefined, startTime: input.startTime, endTime: input.endTime, actualHours: hours, downtimeHours: down, energyKwh: kwh,
      hourlyRate: machine.hourlyCost, operatingCost: round2(hours * machine.hourlyCost), maintenanceCost: round2(requireNonNegative(input.maintenanceCost, 'Maintenance cost')),
      energyCost: round2(kwh * DEFAULT_TARIFF_PER_KWH), remarks: input.remarks, loggedBy: actor.name,
    };
    const next = { ...state, counters: { ...state.counters, machLogSeq: seq }, machineUsageLogs: [log, ...state.machineUsageLogs] };
    return { state: audit(next, actor, 'MACHINE_LOG', 'MachineUsageLog', log.id, `${machine.id}: ${hours}h on ${wo.woNumber}.`), id: log.id, message: `Recorded ${hours} hours on ${machine.name}.` };
  });
}

export type MachineInput = Pick<Machine, 'name' | 'category' | 'speed' | 'capacity' | 'status' | 'powerKw' | 'hourlyCost' | 'nextMaintenance'> & { id?: string };

/** Adds a machine, or changes one when its id is given. Hours already recorded keep the rate they were booked with. */
export function saveMachine(state: ErpPersistentState, input: MachineInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const old = input.id ? state.machines.find((m) => m.id === input.id) || fail('Machine not found.') : undefined;
    const name = requireText(input.name, 'Machine name');
    if (state.machines.some((m) => m.id !== input.id && m.name.trim().toLowerCase() === name.toLowerCase())) fail(`Machine "${name}" already exists.`);
    const hourlyCost = requireNonNegative(input.hourlyCost, 'Cost per hour');
    const powerKw = requireNonNegative(input.powerKw, 'Power');
    let n = state.machines.length + 1;
    while (state.machines.some((m) => m.id === `MCH-${String(n).padStart(3, '0')}`)) n += 1;
    const id = old?.id || `MCH-${String(n).padStart(3, '0')}`;
    const rec: Machine = { ...(old || { utilization: 0, downtimeHrs: 0 }), ...input, id, name, hourlyCost, powerKw };
    const next = { ...state, machines: old ? state.machines.map((m) => (m.id === id ? rec : m)) : [...state.machines, rec] };
    const statusChanged = old && old.status !== rec.status;
    return {
      state: audit(next, actor, statusChanged ? 'MACHINE_STATUS' : old ? 'UPDATE' : 'CREATE', 'Machine', id, `${name}: ${rec.status}, ${formatRate(hourlyCost)} per hour, next service ${rec.nextMaintenance || 'not planned'}.`),
      id,
      message: statusChanged ? `${name} is now ${rec.status}.` : `Saved machine ${name}.`,
    };
  });
}

export type AddExpenseInput = Omit<OrderExpense, 'id' | 'recordedBy' | 'reversalOf' | 'reversed'>;

export function addOrderExpense(state: ErpPersistentState, input: AddExpenseInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, input.orderId);
    if (order.status === 'Closed' || order.status === 'Cancelled') fail(`${order.orderId} is ${order.status.toLowerCase()}.`);
    const amount = round2(Number(input.amount));
    if (!(amount > 0)) fail('Amount must be greater than zero.');
    requireText(input.description, 'Description');
    const seq = (state.counters.expSeq || 0) + 1;
    const exp: OrderExpense = { ...input, id: yearlyId('EXP', seq), amount, recordedBy: actor.name };
    const next = { ...state, counters: { ...state.counters, expSeq: seq }, orderExpenses: [exp, ...state.orderExpenses] };
    return { state: audit(next, actor, 'EXPENSE_ADD', 'OrderExpense', exp.id, `${exp.category} ${formatRate(amount)} on ${exp.orderId}.`), id: exp.id, message: `Added ${exp.category} expense of ${formatRate(amount)}.` };
  });
}

export function setExpensePaymentStatus(state: ErpPersistentState, expenseId: string, status: OrderExpense['paymentStatus'], actor: Actor): ActionOutcome {
  return attempt(() => {
    if (!state.orderExpenses.some((e) => e.id === expenseId)) fail('Expense not found.');
    const next = { ...state, orderExpenses: state.orderExpenses.map((e) => (e.id === expenseId ? { ...e, paymentStatus: status } : e)) };
    return { state: audit(next, actor, 'EXPENSE_PAYMENT', 'OrderExpense', expenseId, status), message: `Payment of ${expenseId} is now: ${status}.` };
  });
}
