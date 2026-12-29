import {
  CustomerOrder,
  DispatchRecord,
  ErpPersistentState,
  PackagingRecord,
  QualityCheckParam,
  QualityInspection,
} from '../types/erp';
import { calculateOrderCostBreakdown, round2 } from '../utils/costingEngine';
import { roundByUom } from '../utils/lotEngine';
import {
  getOrderEstimate,
  getOrderProgress,
  getOrderWorkOrders,
  orderLines,
  ProductProgress,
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
  moveStock,
  patchOrder,
  postRecoveredStock,
  refreshOrder,
  requireNonNegative,
  requireQty,
  requireText,
  yearlyId,
} from './core';

function openOrder(state: ErpPersistentState, orderId: string): CustomerOrder {
  const order = findOrder(state, orderId);
  if (order.status === 'Closed' || order.status === 'Cancelled') fail(`${orderId} is ${order.status.toLowerCase()}.`);
  return order;
}

function progressOf(state: ErpPersistentState, order: CustomerOrder, itemCode: string): ProductProgress {
  return (
    getOrderProgress(state, order).products.find((p) => p.productCode === itemCode) ||
    fail(`${itemCode} is not a product of ${order.orderId}.`)
  );
}

function shiftFgReserve(state: ErpPersistentState, orderId: string, itemCode: string, delta: number): ErpPersistentState {
  const map = { ...(findOrder(state, orderId).fgReserved || {}) };
  const next = Math.max(0, Number(((map[itemCode] || 0) + delta).toFixed(3)));
  if (next > 0) map[itemCode] = next;
  else delete map[itemCode];
  return patchOrder(state, orderId, { fgReserved: map });
}

/** Puts approved units into finished goods and holds them for the order they were made for. */
function postFinishedGoods(
  state: ErpPersistentState,
  order: CustomerOrder,
  qc: { id: string; itemCode: string; qty: number; woNumber: string; unitCost: number },
  actor: Actor
): ErpPersistentState {
  const next = moveStock(state, {
    type: 'Production Receipt (FG)', itemCode: qc.itemCode, qtyDelta: qc.qty, reserveDelta: qc.qty, unitCost: qc.unitCost, referenceType: 'QC',
    referenceId: qc.id, orderId: order.orderId, woNumber: qc.woNumber, performedBy: actor.name, remarks: `Quality approved for ${order.orderId}`,
  });
  return shiftFgReserve(next, order.orderId, qc.itemCode, qc.qty);
}

/**
 * Cost per finished unit. While production runs, the approved plan is the fairest value; once every
 * unit is through quality control, the actual manufacturing cost is spread over the accepted units.
 */
function finishedUnitCost(state: ErpPersistentState, order: CustomerOrder, itemCode: string, accepted: number): number {
  const p = getOrderProgress(state, order);
  const lines = orderLines(order);
  const open = p.remainingQty + p.wipQty + p.notStartedQty + p.awaitingQcQty + p.reworkPendingQty + p.onHoldQty - accepted;
  const breakdown = calculateOrderCostBreakdown(order, state);
  if (lines.length === 1 && open <= 0.0005 && breakdown.manufacturingCost > 0) {
    return round2(breakdown.manufacturingCost / (p.acceptedQty + accepted));
  }
  const plan = getOrderEstimate(state, order.orderId)?.approvedPlans?.[0];
  const item = findItem(state, itemCode);
  if (plan && lines.length === 1 && lines[0].qty > 0) {
    const later = plan.additionalCosts
      .filter((c) => ['Packaging', 'Transportation', 'Loading & Unloading'].includes(c.category))
      .reduce((s, c) => s + c.totalCost, 0);
    return round2((plan.totalCost - later) / lines[0].qty);
  }
  return item.avgCost || item.unitRate;
}

// === QUALITY CONTROL ===

export interface RecordQcInput {
  orderId: string;
  woNumber: string;
  itemCode: string;
  inspectedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  reworkQty: number;
  defectCategory: string;
  status: QualityInspection['status'];
  inspector: string;
  remarks: string;
  checklist: QualityCheckParam[];
  source?: 'Production' | 'Rework';
}

export function recordQualityInspection(
  state: ErpPersistentState,
  input: RecordQcInput,
  actor: Actor,
  mayRelease: boolean
): ActionOutcome {
  return attempt(() => {
    const order = openOrder(state, input.orderId);
    const item = findItem(state, input.itemCode);
    const p = progressOf(state, order, item.code);
    const source = input.source || 'Production';
    const inspected = requireQty(input.inspectedQty, item.uom, 'Inspected quantity');
    const whole = (v: number, label: string) => {
      const n = requireNonNegative(v, label);
      if (item.uom === 'pcs' && !Number.isInteger(n)) fail(`${label} must be a whole number of pieces.`);
      return n;
    };
    const accepted = whole(input.acceptedQty, 'Accepted quantity');
    const rejected = whole(input.rejectedQty, 'Rejected quantity');
    const rework = whole(input.reworkQty, 'Rework quantity');
    if (Math.abs(accepted + rejected + rework - inspected) > 0.0005) fail('Accepted + rejected + rework must equal the inspected quantity.');
    const available = source === 'Rework' ? p.reworkPendingQty : p.awaitingQcQty;
    if (inspected > available + 0.0005) {
      fail(source === 'Rework'
        ? `Only ${figure(available)} ${item.uom} is waiting for re-inspection after rework.`
        : `Only ${figure(available)} ${item.uom} is finished and waiting for inspection.`);
    }
    const inspector = requireText(input.inspector, 'Inspector');
    if (rejected + rework > 0 && !input.defectCategory.trim()) fail('Enter the defect for the rejected or rework quantity.');
    const failed = input.checklist.filter((c) => !c.passed);
    if (accepted > 0 && (input.status === 'Rejected' || input.status === 'Rework Required')) {
      fail(`A batch marked "${input.status}" cannot have accepted units. Use Approved, or On Hold.`);
    }
    if (accepted > 0 && failed.length > 0 && input.status === 'Approved') {
      fail(`Failed check: ${failed.map((c) => c.parameter).join(', ')}. Put the batch On Hold, or approve it conditionally.`);
    }
    if (accepted > 0 && input.status === 'Conditionally Approved' && !mayRelease) {
      fail('Only a production manager or admin can approve a batch conditionally. Save it On Hold.');
    }
    if (input.status === 'Conditionally Approved') requireText(input.remarks, 'Reason for the conditional approval');

    const wo = getOrderWorkOrders(state, order).find((w) => w.woNumber === input.woNumber) || getOrderWorkOrders(state, order).find((w) => w.productCode === item.code);
    const seq = (state.counters.qcSeq || 0) + 1;
    const id = yearlyId('QC', seq);
    const post = accepted > 0 && (input.status === 'Approved' || input.status === 'Conditionally Approved');
    const unitCost = post ? finishedUnitCost(state, order, item.code, accepted) : undefined;
    const qc: QualityInspection = {
      id, date: TODAY_ISO, orderId: order.orderId, woNumber: wo?.woNumber || '', itemCode: item.code, uom: item.uom,
      inspectedQty: inspected, acceptedQty: accepted, rejectedQty: rejected, reworkQty: rework, defectCategory: input.defectCategory.trim(),
      status: input.status, source, batchNo: wo?.batchNumber, fgUnitCost: unitCost, inspector, remarks: input.remarks.trim(), checklist: input.checklist, postedToFg: post,
    };
    let next: ErpPersistentState = {
      ...state,
      counters: { ...state.counters, qcSeq: seq },
      qualityInspections: [qc, ...state.qualityInspections],
    };
    if (post) next = postFinishedGoods(next, order, { id, itemCode: item.code, qty: accepted, woNumber: qc.woNumber, unitCost: unitCost! }, actor);
    next = postRecoveredStock(next, item, 'Rejected Materials', rejected, 0, { referenceId: id, orderId: order.orderId, remarks: `Rejected by quality control on ${id}` }, actor);
    next = refreshOrder(next, order.orderId, actor, `Inspection ${id}: ${accepted} accepted, ${rejected} rejected, ${rework} rework.`);
    next = audit(next, actor, 'QC_INSPECTION', 'QualityInspection', id, `${accepted} accepted, ${rejected} rejected, ${rework} rework on ${order.orderId} (${input.status}).`);
    return {
      state: next, id, warn: !post && accepted > 0,
      message: post ? `Inspection ${id} saved: ${figure(accepted)} ${item.uom} added to finished goods.` : accepted > 0 ? `Inspection ${id} saved: ${figure(accepted)} ${item.uom} are on hold until they are released.` : `${id} saved. Nothing was added to finished goods.`,
    };
  });
}

/** Decides a batch that is on hold: release it to finished goods or reject it. */
export function decideHeldBatch(
  state: ErpPersistentState,
  qcId: string,
  decision: 'release' | 'reject',
  remarksText: string,
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const qc = state.qualityInspections.find((q) => q.id === qcId) || fail(`${qcId} not found.`);
    if (qc.status !== 'On Hold' || qc.reversed) fail(`${qcId} is not on hold.`);
    const remarks = requireText(remarksText, 'Reason');
    const order = openOrder(state, qc.orderId);
    const release = decision === 'release';
    const unitCost = release ? finishedUnitCost(state, order, qc.itemCode, qc.acceptedQty) : undefined;
    const patch: Partial<QualityInspection> = release
      ? { status: 'Conditionally Approved', postedToFg: true, fgUnitCost: unitCost }
      : { status: 'Rejected', acceptedQty: 0, rejectedQty: qc.rejectedQty + qc.acceptedQty };
    let next: ErpPersistentState = {
      ...state,
      qualityInspections: state.qualityInspections.map((q) => (q.id === qcId ? { ...q, ...patch, releasedBy: actor.name, releaseRemarks: remarks } : q)),
    };
    next = release
      ? postFinishedGoods(next, order, { id: qcId, itemCode: qc.itemCode, qty: qc.acceptedQty, woNumber: qc.woNumber, unitCost: unitCost! }, actor)
      : postRecoveredStock(next, findItem(state, qc.itemCode), 'Rejected Materials', qc.acceptedQty, 0, { referenceId: qcId, orderId: order.orderId, remarks: `Held batch rejected: ${remarks}` }, actor);
    next = refreshOrder(next, order.orderId, actor, `${qcId} ${release ? 'released' : 'rejected'}: ${remarks}`);
    return {
      state: audit(next, actor, release ? 'QC_RELEASE' : 'QC_REJECT', 'QualityInspection', qcId, remarks),
      message: release ? `${qcId} released: ${figure(qc.acceptedQty)} units added to finished goods.` : `${qcId} rejected.`,
    };
  });
}

// === PACKAGING ===

export interface RecordPackagingInput {
  orderId: string;
  batchNo: string;
  itemCode: string;
  packedQty: number;
  packagingItemCode?: string;
  packagingQtyUsed: number;
  packagingLabourCost: number;
  responsibleEmployee: string;
  remarks: string;
}

export function recordPackaging(state: ErpPersistentState, input: RecordPackagingInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = openOrder(state, input.orderId);
    const item = findItem(state, input.itemCode);
    const p = progressOf(state, order, item.code);
    const qty = requireQty(input.packedQty, item.uom, 'Packed quantity');
    const open = roundByUom(p.acceptedQty - p.packedQty, item.uom);
    if (qty > open + 0.0005) fail(`Only ${figure(open)} ${item.uom} is approved by quality control and not packed yet.`);
    const labour = round2(requireNonNegative(input.packagingLabourCost, 'Packing labour cost'));
    const seq = (state.counters.packSeq || 0) + 1;
    const id = yearlyId('PKG', seq);
    let next: ErpPersistentState = { ...state, counters: { ...state.counters, packSeq: seq } };
    let materialCost = 0;
    let usedQty = 0;
    if (input.packagingItemCode && Number(input.packagingQtyUsed) > 0) {
      const box = findItem(state, input.packagingItemCode);
      usedQty = requireQty(input.packagingQtyUsed, box.uom, `Quantity of ${box.name}`);
      const rate = box.avgCost || box.unitRate;
      materialCost = round2(usedQty * rate);
      next = moveStock(next, {
        type: 'Material Issue', itemCode: box.code, qtyDelta: -usedQty, unitCost: rate, referenceType: 'Packaging', referenceId: id,
        orderId: order.orderId, performedBy: actor.name, remarks: `Packing of ${order.orderId}`,
      });
    }
    const rec: PackagingRecord = {
      id, date: TODAY_ISO, orderId: order.orderId, batchNo: input.batchNo.trim() || id, itemCode: item.code, packedQty: qty,
      packagingItemCode: usedQty > 0 ? input.packagingItemCode : undefined, packagingQtyUsed: usedQty, packagingMaterialCost: materialCost,
      packagingLabourCost: labour, totalPackagingCost: round2(materialCost + labour), responsibleEmployee: input.responsibleEmployee.trim() || actor.name, remarks: input.remarks.trim(),
    };
    next = refreshOrder({ ...next, packagingRecords: [rec, ...next.packagingRecords] }, order.orderId, actor, `Packed ${qty} on ${id}.`);
    return { state: audit(next, actor, 'PACKAGING', 'PackagingRecord', id, `Packed ${qty} ${item.uom} for ${order.orderId}.`), id, message: `Packed ${figure(qty)} ${item.uom} (${id}).` };
  });
}

// === DISPATCH AND DELIVERY ===

export interface RecordDispatchInput {
  orderId: string;
  itemCode: string;
  quantity: number;
  transportCompany: string;
  vehicleNumber: string;
  shippingCost: number;
  deliveryExpense: number;
  invoiceNo: string;
  trackingNo: string;
  remarks: string;
}

export function recordDispatch(state: ErpPersistentState, input: RecordDispatchInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = openOrder(state, input.orderId);
    const item = findItem(state, input.itemCode);
    const p = progressOf(state, order, item.code);
    const qty = requireQty(input.quantity, item.uom, 'Dispatch quantity');
    const ready = roundByUom(p.packedQty - p.dispatchedQty, item.uom);
    if (qty > ready + 0.0005) fail(`Only ${figure(ready)} ${item.uom} is packed and ready to dispatch.`);
    const transport = requireText(input.transportCompany, 'Transporter');
    const vehicle = requireText(input.vehicleNumber, 'Vehicle number');
    const seq = (state.counters.dispSeq || 0) + 1;
    const id = yearlyId('DSP', seq);
    const held = Math.min(qty, order.fgReserved?.[item.code] || 0);
    let next = moveStock({ ...state, counters: { ...state.counters, dispSeq: seq } }, {
      type: 'Dispatch Deduction', itemCode: item.code, qtyDelta: -qty, reserveDelta: -held, unitCost: item.avgCost || item.unitRate, referenceType: 'Dispatch',
      referenceId: id, orderId: order.orderId, performedBy: actor.name, remarks: `Dispatched via ${transport} (${vehicle})`,
    });
    next = shiftFgReserve(next, order.orderId, item.code, -held);
    const rec: DispatchRecord = {
      dispatchId: id, orderId: order.orderId, dispatchDate: TODAY_ISO, itemCode: item.code, quantity: qty, transportCompany: transport, vehicleNumber: vehicle,
      shippingCost: round2(requireNonNegative(input.shippingCost, 'Shipping cost')), deliveryExpense: round2(requireNonNegative(input.deliveryExpense, 'Delivery expense')),
      invoiceNo: input.invoiceNo.trim(), trackingNo: input.trackingNo.trim(), status: 'Dispatched', deliveries: [], deliveredQty: 0, dispatchedBy: actor.name, remarks: input.remarks.trim(),
    };
    next = refreshOrder({ ...next, dispatchRecords: [rec, ...next.dispatchRecords] }, order.orderId, actor, `Dispatched ${qty} on ${id}.`);
    return { state: audit(next, actor, 'DISPATCH', 'DispatchRecord', id, `${figure(qty)} ${item.uom} of ${item.code} for ${order.orderId}.`), id, message: `Dispatched ${figure(qty)} ${item.uom} (${id}).` };
  });
}

/** Records one delivery against a dispatch. A dispatch may arrive in several parts. */
export function confirmDelivery(
  state: ErpPersistentState,
  dispatchId: string,
  deliveredQty: number,
  acknowledgement: string,
  podRef: string,
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const d = state.dispatchRecords.find((x) => x.dispatchId === dispatchId) || fail(`${dispatchId} not found.`);
    if (d.status === 'Cancelled') fail(`${dispatchId} is cancelled.`);
    const item = findItem(state, d.itemCode);
    const qty = requireQty(deliveredQty, item.uom, 'Delivered quantity');
    const open = roundByUom(d.quantity - d.deliveredQty, item.uom);
    if (qty > open + 0.0005) fail(`Only ${figure(open)} ${item.uom} of ${dispatchId} is still in transit.`);
    const by = requireText(acknowledgement, 'Received by');
    const pod = requireText(podRef, 'Proof of delivery reference');
    const total = roundByUom(d.deliveredQty + qty, item.uom);
    let next: ErpPersistentState = {
      ...state,
      dispatchRecords: state.dispatchRecords.map((x) =>
        x.dispatchId === dispatchId
          ? {
              ...x,
              status: total >= x.quantity - 0.0005 ? 'Delivered' : 'Partially Delivered',
              deliveredQty: total,
              deliveryDate: TODAY_ISO,
              acknowledgement: by,
              podRef: pod,
              deliveries: [...(x.deliveries || []), { id: `${dispatchId}-D${(x.deliveries || []).length + 1}`, date: TODAY_ISO, qty, acknowledgement: by, podRef: pod, recordedBy: actor.name }],
            }
          : x
      ),
    };
    next = refreshOrder(next, d.orderId, actor, `Delivered ${qty} from ${dispatchId}.`);
    return { state: audit(next, actor, 'DELIVERY_CONFIRMED', 'DispatchRecord', dispatchId, `${figure(qty)} delivered, ${figure(total)} of ${figure(d.quantity)} in total. POD ${pod}.`), message: `Delivered ${figure(qty)} ${item.uom} (${dispatchId}).` };
  });
}

export function cancelDispatch(state: ErpPersistentState, dispatchId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const d = state.dispatchRecords.find((x) => x.dispatchId === dispatchId) || fail(`${dispatchId} not found.`);
    if (d.status === 'Cancelled') fail(`${dispatchId} is already cancelled.`);
    if (d.deliveredQty > 0) fail('Part of this dispatch is delivered, so it cannot be cancelled.');
    const reason = requireText(reasonText, 'Reason');
    const order = openOrder(state, d.orderId);
    const item = findItem(state, d.itemCode);
    let next = moveStock(state, {
      type: 'Stock Adjustment', itemCode: item.code, qtyDelta: d.quantity, reserveDelta: d.quantity, unitCost: item.avgCost || item.unitRate, referenceType: 'Dispatch',
      referenceId: dispatchId, orderId: order.orderId, performedBy: actor.name, remarks: `Dispatch cancelled: ${reason}`, reversalOf: dispatchId,
    });
    next = shiftFgReserve(next, order.orderId, item.code, d.quantity);
    next = {
      ...next,
      dispatchRecords: next.dispatchRecords.map((x) => (x.dispatchId === dispatchId ? { ...x, status: 'Cancelled', remarks: `${x.remarks ? `${x.remarks} | ` : ''}Cancelled: ${reason}` } : x)),
    };
    next = refreshOrder(next, order.orderId, actor, `${dispatchId} cancelled: ${reason}`);
    return { state: audit(next, actor, 'DISPATCH_CANCEL', 'DispatchRecord', dispatchId, reason), message: `${dispatchId} cancelled. Goods are back in stock.` };
  });
}

// === REVERSALS: a correction is a new, opposite entry. The original stays in the books. ===

export type ReversibleKind = 'payment' | 'labour' | 'machine' | 'expense' | 'usage' | 'packaging' | 'qc';

function checkReversible(rec: { reversed?: boolean; reversalOf?: string } | undefined, id: string): void {
  if (!rec) fail(`${id} not found.`);
  if (rec.reversed) fail(`${id} is already reversed.`);
  if (rec.reversalOf) fail(`${id} is itself a reversal.`);
}

/** Original marked as reversed, plus the opposite entry in front of it. */
function withReversal<T extends { id: string; reversed?: boolean }>(rows: T[], id: string, opposite: T): T[] {
  return [opposite, ...rows.map((r) => (r.id === id ? { ...r, reversed: true } : r))];
}

export function reverseEntry(state: ErpPersistentState, kind: ReversibleKind, id: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const reason = requireText(reasonText, 'Reason for the reversal');
    const revId = `${id}-REV`;
    let next = state;
    let orderId: string | undefined;
    let entity = '';

    if (kind === 'payment') {
      const order = state.customerOrders.find((o) => o.payments.some((p) => p.id === id)) || fail(`${id} not found.`);
      const pay = order.payments.find((p) => p.id === id)!;
      checkReversible(pay, id);
      orderId = order.orderId;
      entity = 'OrderPayment';
      next = patchOrder(state, orderId, {
        payments: [...order.payments.map((p) => (p.id === id ? { ...p, reversed: true } : p)), { ...pay, id: revId, date: TODAY_ISO, amount: -pay.amount, reference: `Reversal of ${id}: ${reason}`, reversalOf: id }],
      });
    } else if (kind === 'expense') {
      const e = state.orderExpenses.find((x) => x.id === id)!;
      checkReversible(e, id);
      openOrder(state, e.orderId);
      orderId = e.orderId;
      entity = 'OrderExpense';
      next = { ...state, orderExpenses: withReversal(state.orderExpenses, id, { ...e, id: revId, date: TODAY_ISO, amount: -e.amount, description: `Reversal: ${reason}`, recordedBy: actor.name, reversalOf: id }) };
    } else if (kind === 'labour') {
      const l = state.labourEntries.find((x) => x.id === id)!;
      checkReversible(l, id);
      if (l.orderId) openOrder(state, l.orderId);
      orderId = l.orderId;
      entity = 'LabourEntry';
      next = {
        ...state,
        labourEntries: withReversal(state.labourEntries, id, {
          ...l, id: revId, regularHours: -l.regularHours, overtimeHours: -l.overtimeHours, totalCost: -l.totalCost, completedQty: -l.completedQty, remarks: `Reversal: ${reason}`, loggedBy: actor.name, reversalOf: id,
        }),
      };
    } else if (kind === 'machine') {
      const m = state.machineUsageLogs.find((x) => x.id === id)!;
      checkReversible(m, id);
      if (m.orderId) openOrder(state, m.orderId);
      orderId = m.orderId;
      entity = 'MachineUsageLog';
      next = {
        ...state,
        machineUsageLogs: withReversal(state.machineUsageLogs, id, {
          ...m, id: revId, actualHours: -m.actualHours, downtimeHours: -m.downtimeHours, energyKwh: -m.energyKwh, operatingCost: -m.operatingCost,
          maintenanceCost: -m.maintenanceCost, energyCost: -(m.energyCost || 0), remarks: `Reversal: ${reason}`, loggedBy: actor.name, reversalOf: id,
        }),
      };
    } else if (kind === 'usage') {
      const u = state.materialUsageLogs.find((x) => x.id === id)!;
      checkReversible(u, id);
      if (u.orderId) openOrder(state, u.orderId);
      orderId = u.orderId;
      entity = 'MaterialUsage';
      next = {
        ...state,
        materialUsageLogs: withReversal(state.materialUsageLogs, id, {
          ...u, id: revId, date: TODAY_ISO, usedQty: -u.usedQty, wastageQty: -u.wastageQty, recoverableQty: -u.recoverableQty, scrapValue: -u.scrapValue, remarks: `Reversal: ${reason}`, loggedBy: actor.name, reversalOf: id,
        }),
      };
      const w = state.wastageLogs.find((x) => x.usageId === id);
      if (w) {
        next = {
          ...next,
          wastageLogs: [{ ...w, id: `${w.id}-REV`, usageId: revId, inputQty: -w.inputQty, wastageQty: -w.wastageQty, scrapRecoveryValue: -(w.scrapRecoveryValue || 0), recoverableQty: -(w.recoverableQty || 0), loggedAt: TODAY_ISO }, ...next.wastageLogs],
        };
      }
      if (u.recoverableQty > 0) {
        next = postRecoveredStock(next, findItem(state, u.itemCode), 'Scrap', -u.recoverableQty, round2(u.scrapValue / u.recoverableQty), { referenceId: revId, orderId, woNumber: u.woNumber, remarks: `Reversal of ${id}` }, actor);
      }
    } else if (kind === 'packaging') {
      const k = state.packagingRecords.find((x) => x.id === id)!;
      checkReversible(k, id);
      const order = openOrder(state, k.orderId);
      const p = progressOf(state, order, k.itemCode);
      if (k.packedQty > p.packedQty - p.dispatchedQty + 0.0005) fail('These units are already dispatched. Cancel the dispatch first.');
      orderId = k.orderId;
      entity = 'PackagingRecord';
      next = {
        ...state,
        packagingRecords: withReversal(state.packagingRecords, id, {
          ...k, id: revId, date: TODAY_ISO, packedQty: -k.packedQty, packagingQtyUsed: -k.packagingQtyUsed, packagingMaterialCost: -k.packagingMaterialCost,
          packagingLabourCost: -k.packagingLabourCost, totalPackagingCost: -k.totalPackagingCost, remarks: `Reversal: ${reason}`, reversalOf: id,
        }),
      };
      if (k.packagingItemCode && k.packagingQtyUsed > 0) {
        next = moveStock(next, {
          type: 'Material Return', itemCode: k.packagingItemCode, qtyDelta: k.packagingQtyUsed, unitCost: round2(k.packagingMaterialCost / k.packagingQtyUsed), referenceType: 'Packaging',
          referenceId: revId, orderId, performedBy: actor.name, remarks: `Reversal of ${id}: ${reason}`, reversalOf: id,
        });
      }
    } else {
      const q = state.qualityInspections.find((x) => x.id === id)!;
      checkReversible(q, id);
      const order = openOrder(state, q.orderId);
      const p = progressOf(state, order, q.itemCode);
      orderId = q.orderId;
      entity = 'QualityInspection';
      if (q.postedToFg && q.acceptedQty > p.acceptedQty - p.packedQty + 0.0005) fail('These units are already packed. Reverse the packing first.');
      if (q.reworkQty > p.reworkPendingQty + 0.0005) fail('The rework of this batch is already inspected again. Reverse that inspection first.');
      const item = findItem(state, q.itemCode);
      next = {
        ...state,
        qualityInspections: withReversal(state.qualityInspections, id, {
          ...q, id: revId, date: TODAY_ISO, inspectedQty: -q.inspectedQty, acceptedQty: -q.acceptedQty, rejectedQty: -q.rejectedQty, reworkQty: -q.reworkQty, remarks: `Reversal: ${reason}`, reversalOf: id,
        }),
      };
      if (q.postedToFg && q.acceptedQty > 0) {
        const held = Math.min(q.acceptedQty, order.fgReserved?.[q.itemCode] || 0);
        next = moveStock(next, {
          type: 'Stock Adjustment', itemCode: q.itemCode, qtyDelta: -q.acceptedQty, reserveDelta: -held, unitCost: q.fgUnitCost, referenceType: 'QC', referenceId: revId,
          orderId, performedBy: actor.name, remarks: `Reversal of ${id}: ${reason}`, reversalOf: id,
        });
        next = shiftFgReserve(next, order.orderId, q.itemCode, -held);
      }
      if (q.rejectedQty > 0 && state.items.some((i) => i.code === `REJ-${item.code}`)) {
        next = postRecoveredStock(next, item, 'Rejected Materials', -q.rejectedQty, 0, { referenceId: revId, orderId, remarks: `Reversal of ${id}` }, actor);
      }
    }
    next = refreshOrder(next, orderId, actor, `${id} reversed: ${reason}`);
    return { state: audit(next, actor, 'REVERSAL', entity, id, reason), id: revId, message: `${id} reversed.` };
  });
}
