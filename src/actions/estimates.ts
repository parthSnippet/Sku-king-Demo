import { EstimateStatus, ErpPersistentState, OrderEstimate } from '../types/erp';
import { formatRate } from '../data/initialErpData';
import { nowTimestampLabel } from '../utils/erpTransactions';
import { CHECKLIST_LABELS, computeEstimateSummary, EMPTY_CHECKLIST, freezeEstimate } from '../utils/estimationEngine';
import { getMaterialPositions, getOrderEstimate, getOrderWorkOrders } from '../utils/orderProgress';
import { TODAY_ISO } from '../utils/today';
import {
  ActionOutcome,
  Actor,
  attempt,
  audit,
  fail,
  findOrder,
  moveStock,
  refreshOrder,
  releaseMaterialReservations,
  requireNonNegative,
  requireText,
  setReservation,
} from './core';
import { syncOrderEstimateFigures } from './orders';

function putEstimate(state: ErpPersistentState, est: OrderEstimate): ErpPersistentState {
  const exists = state.orderEstimates.some((e) => e.orderId === est.orderId);
  return {
    ...state,
    orderEstimates: exists
      ? state.orderEstimates.map((e) => (e.orderId === est.orderId ? est : e))
      : [est, ...state.orderEstimates],
  };
}

function validateEstimate(state: ErpPersistentState, est: OrderEstimate): void {
  requireText(est.startDate, 'Start date');
  if (!(est.hoursPerShift > 0 && est.hoursPerShift <= 24)) fail('Hours per shift must be between 1 and 24.');
  if (!(est.shiftsPerDay > 0 && est.hoursPerShift * est.shiftsPerDay <= 24)) fail('Shifts per day do not fit into 24 hours.');
  for (const m of est.materials) {
    if (!state.items.some((i) => i.code === m.childItemCode)) fail(`Material ${m.childItemCode} does not exist.`);
    requireNonNegative(m.qtyPer, `Quantity per unit of ${m.itemName}`);
    requireNonNegative(m.unitCost, `Unit cost of ${m.itemName}`);
    if (requireNonNegative(m.plannedWastagePct, `Wastage % of ${m.itemName}`) > 100) fail(`Wastage % of ${m.itemName} cannot be above 100.`);
    if (m.bomWastagePct !== undefined && m.plannedWastagePct !== m.bomWastagePct && !(m.wastageChangeReason || '').trim()) {
      fail(`Give a reason for changing the wastage of ${m.itemName} from ${m.bomWastagePct}% to ${m.plannedWastagePct}%.`);
    }
  }
  for (const l of est.labour) {
    requireNonNegative(l.employees, `Employees for ${l.opName}`);
    requireNonNegative(l.estimatedHours, `Hours for ${l.opName}`);
    requireNonNegative(l.overtimeHours, `Overtime for ${l.opName}`);
    requireNonNegative(l.hourlyRate, `Labour rate for ${l.opName}`);
    if (l.overtimeHours > l.estimatedHours) fail(`Overtime for ${l.opName} is more than its total hours.`);
  }
  for (const m of est.machines) {
    requireNonNegative(m.plannedHours, `Machine hours for ${m.opName}`);
    requireNonNegative(m.setupMinutes, `Setup time for ${m.opName}`);
    requireNonNegative(m.downtimeHours, `Downtime for ${m.opName}`);
    requireNonNegative(m.hourlyCost, `Machine rate for ${m.opName}`);
  }
  for (const c of est.additionalCosts) requireNonNegative(c.rate, `Rate of ${c.label || c.category}`);
}

const SAVE_STATUSES: EstimateStatus[] = ['Draft', 'Estimation Completed', 'Awaiting Approval'];

export function saveOrderEstimate(
  state: ErpPersistentState,
  input: OrderEstimate,
  reason: string | undefined,
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, input.orderId);
    if (['Closed', 'Cancelled'].includes(order.status)) fail(`${order.orderId} is ${order.status}.`);
    const prev = getOrderEstimate(state, order.orderId);
    if (prev?.status === 'Approved') fail('This plan is approved and locked. Start a revision to change it.');
    if (!prev && getOrderWorkOrders(state, order).length > 0) fail('Production already started without an estimate for this order.');
    if (!SAVE_STATUSES.includes(input.status)) fail('An estimate can only be saved as draft, completed or awaiting approval.');
    validateEstimate(state, input);
    if (input.status === 'Awaiting Approval' && input.materials.length === 0) {
      fail('The product has no materials. Approve its material list, then rebuild the estimate.');
    }

    // Approval data and reservations always come from the stored record, never from the form.
    const base: OrderEstimate = {
      ...input,
      version: prev?.version || 1,
      reservedMap: prev?.reservedMap,
      reservationsApplied: prev?.reservationsApplied || false,
      approvedPlans: prev?.approvedPlans,
      approvedBy: undefined,
      approvedAt: undefined,
      rejectedReason: input.status === 'Draft' ? prev?.rejectedReason : undefined,
      schedule: undefined,
      updatedAt: TODAY_ISO,
    };
    const summary = computeEstimateSummary(base, order, state);
    const before = prev ? computeEstimateSummary(prev, order, state) : null;
    const revisions = prev?.revisions || [];
    const next: OrderEstimate = {
      ...freezeEstimate(base, summary),
      revisions: [
        ...revisions,
        {
          revNo: revisions.length + 1,
          timestamp: nowTimestampLabel(),
          updatedBy: actor.name,
          reason: (reason || '').trim() || `Saved as ${input.status}`,
          prevTotalCost: before?.totalEstimatedCost || 0,
          newTotalCost: summary.totalEstimatedCost,
          prevExpectedProfit: before?.expectedProfit || 0,
          newExpectedProfit: summary.expectedProfit,
        },
      ],
    };
    let working = syncOrderEstimateFigures(putEstimate(state, next), order.orderId);
    working = refreshOrder(working, order.orderId, actor, `Estimate v${next.version} saved as ${next.status}.`);
    working = audit(working, actor, 'ESTIMATE_SAVE', 'OrderEstimate', order.orderId, `v${next.version} ${next.status}: ${formatRate(summary.totalEstimatedCost)}. ${reason || ''}`.trim());
    return {
      state: working,
      message: next.status === 'Awaiting Approval' && prev?.status !== 'Awaiting Approval' ? `Estimate for ${order.orderId} sent for approval.` : `Estimate for ${order.orderId} saved.`,
    };
  });
}

/** Reserves what is still needed and free. What is missing stays visible as a shortage. */
export function reserveForOrder(state: ErpPersistentState, orderId: string, actor: Actor): ErpPersistentState {
  let working = state;
  for (const m of getMaterialPositions(state, findOrder(state, orderId))) {
    const wanted = m.balanceToIssue - m.reservedQty;
    const free = m.availableForOrder - m.reservedQty;
    const qty = Number(Math.min(wanted, free).toFixed(3));
    if (!(qty > 0.0005)) continue;
    working = moveStock(working, {
      type: 'Stock Reservation',
      itemCode: m.itemCode,
      qtyDelta: 0,
      reserveDelta: qty,
      referenceType: 'Order',
      referenceId: orderId,
      orderId,
      performedBy: actor.name,
      remarks: `Reserved for ${orderId}`,
    });
    working = setReservation(working, orderId, m.itemCode, qty);
  }
  return working;
}

export function reserveOrderMaterials(state: ErpPersistentState, orderId: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    if (getOrderEstimate(state, orderId)?.status !== 'Approved') fail('Material can be reserved only for an approved plan.');
    if (['Delivered', 'Dispatched', 'Closed', 'Cancelled'].includes(findOrder(state, orderId).status)) fail('This order needs no more material.');
    const next = reserveForOrder(state, orderId, actor);
    if (next === state) fail('No further stock is free to reserve for this order.');
    return { state: audit(next, actor, 'RESERVE', 'CustomerOrder', orderId, 'Reserved available stock.'), message: `Reserved available stock for ${orderId}.` };
  });
}

export function approveOrderEstimate(state: ErpPersistentState, orderId: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    const est = getOrderEstimate(state, orderId) || fail('Save the estimate first.');
    if (est.status !== 'Awaiting Approval') fail(`Only an estimate that is awaiting approval can be approved (now: ${est.status}).`);
    const open = CHECKLIST_LABELS.filter((c) => !est.checklist[c.key]);
    if (open.length > 0) fail(`Complete the checklist first: ${open.map((c) => c.label).join(', ')}.`);
    validateEstimate(state, est);

    const summary = computeEstimateSummary(est, order, state);
    const frozen = freezeEstimate(est, summary);
    const approved: OrderEstimate = {
      ...frozen,
      status: 'Approved',
      approvedBy: actor.name,
      approvedAt: nowTimestampLabel(),
      rejectedReason: undefined,
      schedule: summary.timeline.map((t) => ({ opSeq: t.opSeq, opName: t.opName, machineId: t.machineId, start: t.start, end: t.end })),
      approvedPlans: [
        {
          version: est.version,
          approvedBy: actor.name,
          approvedAt: nowTimestampLabel(),
          bomVersion: order.bomVersionSnapshot,
          totalCost: summary.totalEstimatedCost,
          expectedProfit: summary.expectedProfit,
          completionDate: summary.completionDate,
          materials: frozen.materials,
          labour: frozen.labour,
          machines: frozen.machines,
          additionalCosts: frozen.additionalCosts,
        },
        ...(est.approvedPlans || []),
      ],
      updatedAt: TODAY_ISO,
    };
    let working = syncOrderEstimateFigures(putEstimate(state, approved), orderId);
    working = reserveForOrder(working, orderId, actor);
    working = refreshOrder(working, orderId, actor, `Plan v${est.version} approved.`);
    working = audit(working, actor, 'ESTIMATE_APPROVE', 'OrderEstimate', orderId, `Approved v${est.version}: ${formatRate(summary.totalEstimatedCost)}, profit ${formatRate(summary.expectedProfit)}.`);
    const short = getMaterialPositions(working, findOrder(working, orderId)).filter((m) => m.shortageQty > 0);
    return {
      state: working,
      warn: short.length > 0,
      message: short.length > 0
        ? `Plan approved and stock reserved. Still short: ${short.map((m) => `${m.itemName} ${m.shortageQty} ${m.uom}`).join(', ')}.`
        : `Plan approved. All material is reserved for ${orderId}.`,
    };
  });
}

export function rejectOrderEstimate(state: ErpPersistentState, orderId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const est = getOrderEstimate(state, orderId) || fail('Estimate not found.');
    if (est.status !== 'Awaiting Approval') fail('Only an estimate that is awaiting approval can be rejected.');
    const reason = requireText(reasonText, 'Reason for rejection');
    let working = putEstimate(state, { ...est, status: 'Rejected', rejectedReason: reason, updatedAt: TODAY_ISO });
    working = refreshOrder(working, orderId, actor, `Estimate rejected: ${reason}`);
    return { state: audit(working, actor, 'ESTIMATE_REJECT', 'OrderEstimate', orderId, reason), message: `Estimate for ${orderId} rejected.` };
  });
}

/** Unlocks an approved plan as a new draft version and gives its reserved stock back until it is approved again. */
export function reviseApprovedEstimate(state: ErpPersistentState, orderId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    if (['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(order.status)) fail(`${orderId} is ${order.status}; its plan can no longer change.`);
    const est = getOrderEstimate(state, orderId) || fail('Estimate not found.');
    if (est.status !== 'Approved') fail('Only an approved plan needs a revision.');
    const reason = requireText(reasonText, 'Reason for the revision');
    const total = est.approvedPlans?.[0]?.totalCost || 0;
    const profit = est.approvedPlans?.[0]?.expectedProfit || 0;
    let working = releaseMaterialReservations(state, orderId, actor, `Released for revision: ${reason}`);
    const current = getOrderEstimate(working, orderId)!;
    working = putEstimate(working, {
      ...current,
      status: 'Draft',
      version: est.version + 1,
      checklist: { ...EMPTY_CHECKLIST },
      approvedBy: undefined,
      approvedAt: undefined,
      schedule: undefined,
      updatedAt: TODAY_ISO,
      revisions: [
        ...est.revisions,
        {
          revNo: est.revisions.length + 1,
          timestamp: nowTimestampLabel(),
          updatedBy: actor.name,
          reason: `Revision opened: ${reason}`,
          prevTotalCost: total,
          newTotalCost: total,
          prevExpectedProfit: profit,
          newExpectedProfit: profit,
        },
      ],
    });
    working = refreshOrder(working, orderId, actor, `Plan revision v${est.version + 1}: ${reason}`);
    return {
      state: audit(working, actor, 'ESTIMATE_REVISE', 'OrderEstimate', orderId, `v${est.version} to v${est.version + 1}: ${reason}`),
      message: `Revision v${est.version + 1} opened. Reserved stock is released until it is approved again.`,
    };
  });
}
