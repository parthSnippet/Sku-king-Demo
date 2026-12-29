import assert from 'node:assert/strict';
import { ActionOutcome, Actor } from '../src/actions/core';
import { approveOrderEstimate, saveOrderEstimate } from '../src/actions/estimates';
import { recordInventoryOp } from '../src/actions/inventory';
import { createCustomerOrder } from '../src/actions/orders';
import { issuePlannedMaterials, recordOperationProgress, releaseOrderToProduction } from '../src/actions/production';
import { ErpPersistentState, OrderEstimate } from '../src/types/erp';
import { EMPTY_CHECKLIST } from '../src/utils/estimationEngine';
import { createSeededState } from '../src/utils/migrations';
import { getOrderEstimate, getOrderProgress } from '../src/utils/orderProgress';
import { addDays, TODAY_ISO } from '../src/utils/today';
import { KeyValueStore } from '../src/utils/storage';

export const admin: Actor = { name: 'Test Admin', role: 'Super Admin' };

export function ok(res: ActionOutcome): ErpPersistentState {
  assert.ok(res.ok, res.ok ? '' : `expected success, got: ${res.error}`);
  return (res as Extract<ActionOutcome, { ok: true }>).state;
}

export function rejected(res: ActionOutcome, pattern: RegExp): void {
  assert.equal(res.ok, false, 'expected the action to be refused');
  assert.match((res as { error: string }).error, pattern);
}

export const item = (s: ErpPersistentState, code: string) => s.items.find((i) => i.code === code)!;
export const order = (s: ErpPersistentState, id: string) => s.customerOrders.find((o) => o.orderId === id)!;
export const est = (s: ErpPersistentState, id: string): OrderEstimate => getOrderEstimate(s, id)!;
export const prog = (s: ErpPersistentState, id: string) => getOrderProgress(s, order(s, id));
export const allChecked = () =>
  Object.fromEntries(Object.keys(EMPTY_CHECKLIST).map((k) => [k, true])) as unknown as typeof EMPTY_CHECKLIST;

export function newFanOrder(s: ErpPersistentState, qty = 100, extra: Array<{ productCode: string; qty: number; unitPrice: number }> = []) {
  const c = s.customers[0];
  const res = createCustomerOrder(
    s,
    {
      customerId: c.id, customerName: c.name, customerContact: c.phone, customerAddress: c.address, orderDate: TODAY_ISO,
      expectedDeliveryDate: addDays(TODAY_ISO, 15), lines: [{ productCode: 'FAN-FG-001', qty, unitPrice: 1500 }, ...extra],
      paymentTerms: 'Net 30', priority: 'Normal', specialInstructions: '',
    },
    admin
  );
  const state = ok(res);
  return { state, id: (res as { id: string }).id };
}

export function approve(s: ErpPersistentState, id: string): ErpPersistentState {
  const sent = ok(saveOrderEstimate(s, { ...est(s, id), status: 'Awaiting Approval', checklist: allChecked() }, 'ready', admin));
  return ok(approveOrderEstimate(sent, id, admin));
}

/** An approved fan order with its work order released and all material issued. */
export function inProduction(qty = 100) {
  const base = createSeededState();
  const made = newFanOrder(base, qty);
  let s = approve(made.state, made.id);
  s = ok(releaseOrderToProduction(s, made.id, {}, admin));
  const wo = order(s, made.id).linkedWoNumbers[0];
  s = ok(issuePlannedMaterials(s, wo, admin));
  return { state: s, id: made.id, wo };
}

export function runAllOps(s: ErpPersistentState, wo: string, qty: number): ErpPersistentState {
  const steps = [...s.workOrders.find((w) => w.woNumber === wo)!.routing].sort((a, b) => a.seqNo - b.seqNo);
  for (const st of steps) {
    s = ok(recordOperationProgress(s, { woNumber: wo, opSeq: st.seqNo, okQty: qty, rejectedQty: 0, reworkQty: 0, operator: 'Op', remarks: '' }, admin));
  }
  return s;
}

export function stockIn(s: ErpPersistentState, code: string, qty: number): ErpPersistentState {
  return ok(recordInventoryOp(s, { type: 'Stock In', itemCode: code, qty, remarks: 'test' }, admin));
}

export class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  limit = Infinity;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (v.length > this.limit) throw new Error('QuotaExceededError');
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}
