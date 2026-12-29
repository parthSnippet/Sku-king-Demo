import { CustomerOrder, ErpPersistentState, ItemMaster, Uom, UserRole } from '../types/erp';
import { appendAudit, applyInventoryTxn, nowTimestampLabel } from '../utils/erpTransactions';
import { roundByUom } from '../utils/lotEngine';
import { deriveOrderStatus, getOrderEstimate } from '../utils/orderProgress';
import { TODAY_ISO } from '../utils/today';

export interface Actor {
  name: string;
  role: UserRole;
}

export type ActionOutcome =
  | { ok: true; state: ErpPersistentState; id?: string; message?: string; warn?: boolean; /** The customer order that this entry moves on. */ orderId?: string }
  | { ok: false; error: string };

/** Thrown inside an action to abandon it. Nothing is saved, because state is only returned on success. */
export class ActionError extends Error {}

export function fail(message: string): never {
  throw new ActionError(message);
}

/** Runs an action so that it either completes fully or changes nothing. */
export function attempt(
  fn: () => { state: ErpPersistentState; id?: string; message?: string; warn?: boolean }
): ActionOutcome {
  try {
    return { ok: true, ...fn() };
  } catch (err) {
    if (err instanceof ActionError) return { ok: false, error: err.message };
    throw err;
  }
}

/** A number as it is written in a message: 1,00,000 or 60.5. */
export const figure = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

export function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function requireNonNegative(value: unknown, label: string): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0) fail(`${label} must be zero or more.`);
  return n;
}

/** A positive quantity; pieces must be whole. */
export function requireQty(value: unknown, uom: Uom, label = 'Quantity'): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) fail(`${label} must be greater than zero.`);
  if (uom === 'pcs' && !Number.isInteger(n)) fail(`${label} must be a whole number of pieces.`);
  return roundByUom(n, uom);
}

export function requireText(value: string | undefined, label: string): string {
  const t = (value || '').trim();
  if (!t) fail(`${label} is required.`);
  return t;
}

export function findOrder(state: ErpPersistentState, orderId: string): CustomerOrder {
  return state.customerOrders.find((o) => o.orderId === orderId) || fail(`Order ${orderId} not found.`);
}

export function findItem(state: ErpPersistentState, code: string): ItemMaster {
  return state.items.find((i) => i.code === code) || fail(`Item ${code} not found.`);
}

export function patchOrder(
  state: ErpPersistentState,
  orderId: string,
  patch: Partial<CustomerOrder>
): ErpPersistentState {
  return {
    ...state,
    customerOrders: state.customerOrders.map((o) => (o.orderId === orderId ? { ...o, ...patch } : o)),
  };
}

export function audit(
  state: ErpPersistentState,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  details: string
): ErpPersistentState {
  const a = appendAudit(state, actor.name, actor.role, action, entityType, entityId, details);
  return { ...state, auditLogs: a.auditLogs, counters: { ...state.counters, auditSeq: a.nextAuditSeq } };
}

export function moveStock(
  state: ErpPersistentState,
  params: Parameters<typeof applyInventoryTxn>[1]
): ErpPersistentState {
  const res = applyInventoryTxn(state, params);
  if (!res.ok) return fail(res.error);
  return res.nextState;
}

export function yearlyId(prefix: string, seq: number, width = 4): string {
  return `${prefix}-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(width, '0')}`;
}

export function fyYear(fy: string): string {
  return fy.slice(3, 7) || TODAY_ISO.slice(0, 4);
}

export function setReservation(
  state: ErpPersistentState,
  orderId: string,
  itemCode: string,
  delta: number
): ErpPersistentState {
  if (!delta) return state;
  return {
    ...state,
    orderEstimates: state.orderEstimates.map((e) => {
      if (e.orderId !== orderId) return e;
      const map = { ...(e.reservedMap || {}) };
      const next = Number(((map[itemCode] || 0) + delta).toFixed(3));
      if (next > 0) map[itemCode] = next;
      else delete map[itemCode];
      return { ...e, reservedMap: map, reservationsApplied: Object.keys(map).length > 0 };
    }),
  };
}

/** Gives back every unit still reserved for an order's materials. */
export function releaseMaterialReservations(
  state: ErpPersistentState,
  orderId: string,
  actor: Actor,
  remarks: string
): ErpPersistentState {
  let working = state;
  const map = getOrderEstimate(state, orderId)?.reservedMap || {};
  for (const [itemCode, qty] of Object.entries(map)) {
    if (!(qty > 0)) continue;
    working = moveStock(working, {
      type: 'Stock Release',
      itemCode,
      qtyDelta: 0,
      reserveDelta: -qty,
      referenceType: 'Order',
      referenceId: orderId,
      orderId,
      performedBy: actor.name,
      remarks,
    });
    working = setReservation(working, orderId, itemCode, -qty);
  }
  return working;
}

export function pushStatus(
  state: ErpPersistentState,
  orderId: string,
  status: CustomerOrder['status'],
  actor: Actor,
  remarks: string
): ErpPersistentState {
  const order = findOrder(state, orderId);
  return patchOrder(state, orderId, {
    status,
    statusHistory: [
      ...order.statusHistory,
      {
        id: `SH-${orderId}-${order.statusHistory.length + 1}`,
        status,
        changedBy: actor.name,
        timestamp: nowTimestampLabel(),
        remarks,
      },
    ],
  });
}

/** Moves the order to the status its own transactions prove, and records the change. */
export function refreshOrder(
  state: ErpPersistentState,
  orderId: string | undefined,
  actor: Actor,
  remarks: string
): ErpPersistentState {
  const order = orderId ? state.customerOrders.find((o) => o.orderId === orderId) : undefined;
  if (!order) return state;
  const next = deriveOrderStatus(state, order);
  let working = state;
  if (next === 'Dispatched' || next === 'Delivered') {
    working = releaseMaterialReservations(working, order.orderId, actor, 'Order fulfilled; unused reservation released');
  }
  if (next === order.status) return working;
  return pushStatus(working, order.orderId, next, actor, remarks);
}

/** Scrap and rejected stock live in their own items, so they never mix with usable stock. */
export function postRecoveredStock(
  state: ErpPersistentState,
  source: ItemMaster,
  kind: 'Scrap' | 'Rejected Materials',
  qty: number,
  unitValue: number,
  ref: { referenceId: string; orderId?: string; woNumber?: string; remarks: string },
  actor: Actor
): ErpPersistentState {
  if (!qty) return state;
  const code = `${kind === 'Scrap' ? 'SCR' : 'REJ'}-${source.code}`;
  let working = state;
  if (!state.items.some((i) => i.code === code)) {
    const item: ItemMaster = {
      code,
      name: `${kind === 'Scrap' ? 'Scrap' : 'Rejected'} - ${source.name}`,
      uom: source.uom,
      type: 'raw',
      category: kind,
      makeOrBuy: 'make',
      unitRate: unitValue,
      avgCost: unitValue,
      sellingPrice: 0,
      openingStock: 0,
      stockFree: 0,
      reservedStock: 0,
      minStock: 0,
      reorderLevel: 0,
      warehouse: kind === 'Scrap' ? 'SCRAP-YARD' : 'QUARANTINE',
      supplier: 'In-house',
      spec: `${kind} of ${source.code}`,
      dataSource: 'user',
    };
    working = { ...state, items: [...state.items, item] };
  }
  return moveStock(working, {
    type: 'Scrap Entry',
    itemCode: code,
    qtyDelta: qty,
    unitCost: unitValue,
    referenceType: ref.woNumber ? 'WorkOrder' : 'QC',
    referenceId: ref.referenceId,
    orderId: ref.orderId,
    woNumber: ref.woNumber,
    performedBy: actor.name,
    remarks: ref.remarks,
  });
}
