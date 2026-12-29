import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviseApprovedEstimate, rejectOrderEstimate, saveOrderEstimate } from '../src/actions/estimates';
import { confirmDelivery, recordDispatch, recordPackaging, recordQualityInspection } from '../src/actions/fulfilment';
import { createPurchaseOrder, createPurchaseRequisition, receivePurchaseOrderItem, requestShortages } from '../src/actions/inventory';
import { addOrderPayment, cancelOrder, closeOrder } from '../src/actions/orders';
import { issuePlannedMaterials, logMaterialUsage, releaseOrderToProduction, setWorkOrderStatus } from '../src/actions/production';
import { ErpPersistentState } from '../src/types/erp';
import { ORDER_STATUSES } from '../src/utils/costingEngine';
import { createSeededState } from '../src/utils/migrations';
import { getMaterialPositions } from '../src/utils/orderProgress';
import { ALL_ROLES, getAllowedTabsForRole, hasPermission } from '../src/utils/permissions';
import { isSamePage, parseHash, toHash, View } from '../src/utils/route';
import { TODAY_ISO } from '../src/utils/today';
import { getNewNextStep, getOrderTodos, getStepIndex, getTodos, stepOf, targetFor, WORKFLOW } from '../src/utils/workflow';
import { admin, allChecked, approve, est, inProduction, newFanOrder, ok, order, prog, runAllOps } from './helpers';

const keys = (s: ErpPersistentState, id: string) => getOrderTodos(s, order(s, id)).map((t) => t.id.split(':')[1]);
const at = (s: ErpPersistentState, id: string) => WORKFLOW[getStepIndex(order(s, id).status)]?.id;

test('every order status has one place in the workflow', () => {
  for (const status of ORDER_STATUSES) {
    const places = WORKFLOW.filter((w) => w.statuses.includes(status)).length;
    assert.equal(places, ['Closed', 'Cancelled'].includes(status) ? 0 : 1, status);
  }
  assert.equal(getStepIndex('Closed'), WORKFLOW.length);
  assert.equal(getStepIndex('Cancelled'), -1);
});

test('an order is led from the first entry to closing, one step after the other', () => {
  const made = newFanOrder(createSeededState(), 1000);
  const id = made.id;
  let s = made.state;
  assert.deepEqual([at(s, id), keys(s, id)], ['estimate', ['estimate']]);

  s = ok(saveOrderEstimate(s, { ...est(s, id), status: 'Awaiting Approval', checklist: allChecked() }, 'ready', admin));
  assert.deepEqual([at(s, id), keys(s, id)], ['approval', ['approve']]);

  const back = ok(rejectOrderEstimate(s, id, 'Price is too low', admin));
  assert.deepEqual([at(back, id), keys(back, id)], ['estimate', ['estimate']]);
  assert.match(getOrderTodos(back, order(back, id))[0].why, /Price is too low/);

  // 1000 fans need more copper than there is: ask, order, receive, and only then release.
  s = approve(made.state, id);
  assert.deepEqual([at(s, id), keys(s, id)[0]], ['material', 'buy']);
  assert.ok(!keys(s, id).includes('release'));
  s = ok(requestShortages(s, id, admin));
  assert.deepEqual(keys(s, id), ['po']);
  for (const pr of s.purchaseRequisitions.filter((p) => p.orderId === id)) {
    s = ok(createPurchaseOrder(s, {
      supplierId: s.suppliers[0].id, orderId: id, expectedDelivery: TODAY_ISO, items: [{ itemCode: pr.itemCode, orderedQty: pr.requestedQty, unitPrice: 10 }],
      taxAmount: 0, freightCost: 0, otherExpense: 0, invoiceNo: '', remarks: '', fromPrId: pr.id,
    }, admin));
  }
  assert.deepEqual(keys(s, id), ['receive']);
  for (const po of s.purchaseOrders.filter((p) => p.orderId === id)) {
    const l = po.items[0];
    s = ok(receivePurchaseOrderItem(s, { poId: po.poId, itemCode: l.itemCode, receivedQty: l.orderedQty, acceptedQty: l.orderedQty, rejectedQty: 0, remarks: '' }, admin));
  }
  assert.deepEqual([at(s, id), keys(s, id)], ['material', ['release']]);

  s = ok(releaseOrderToProduction(s, id, {}, admin));
  assert.deepEqual([at(s, id), keys(s, id)], ['production', ['issue', 'progress']]);
  const wo = order(s, id).linkedWoNumbers[0];
  s = ok(issuePlannedMaterials(s, wo, admin));
  assert.deepEqual(keys(s, id), ['progress']);
  s = runAllOps(s, wo, 1000);
  assert.deepEqual([at(s, id), keys(s, id)], ['quality', ['check', 'floor']]);

  s = ok(recordQualityInspection(s, {
    orderId: id, woNumber: wo, itemCode: 'FAN-FG-001', inspectedQty: 1000, acceptedQty: 1000, rejectedQty: 0, reworkQty: 0, defectCategory: '', status: 'Approved',
    inspector: 'QC', remarks: '', checklist: [{ parameter: 'Speed', specification: '1400', actual: '1400', passed: true }],
  }, admin, true));
  assert.deepEqual([at(s, id), keys(s, id)[0]], ['packing', 'pack']);
  s = ok(recordPackaging(s, { orderId: id, batchNo: 'B1', itemCode: 'FAN-FG-001', packedQty: 1000, packagingQtyUsed: 0, packagingLabourCost: 0, responsibleEmployee: 'P', remarks: '' }, admin));
  assert.deepEqual([at(s, id), keys(s, id)[0]], ['dispatch', 'send']);
  s = ok(recordDispatch(s, { orderId: id, itemCode: 'FAN-FG-001', quantity: 1000, transportCompany: 'VRL', vehicleNumber: 'GJ', shippingCost: 0, deliveryExpense: 0, invoiceNo: '', trackingNo: '', remarks: '' }, admin));
  assert.deepEqual([at(s, id), keys(s, id)[0]], ['delivery', 'deliver']);
  s = ok(confirmDelivery(s, s.dispatchRecords.find((d) => d.orderId === id)!.dispatchId, 1000, 'Customer', 'POD-1', admin));
  assert.deepEqual([at(s, id), keys(s, id)], ['payment', ['floor', 'collect']]);

  for (const m of getMaterialPositions(s, order(s, id)).filter((x) => x.onFloorQty > 0)) {
    s = ok(logMaterialUsage(s, { woNumber: wo, itemCode: m.itemCode, usedQty: m.onFloorQty, wastageQty: 0, recoverableQty: 0, scrapValue: 0, remarks: '' }, admin));
  }
  s = ok(addOrderPayment(s, id, { date: TODAY_ISO, amount: 1500000, method: 'NEFT', reference: 'R1', type: 'Final' }, admin));
  assert.deepEqual(keys(s, id), ['close']);
  s = ok(closeOrder(s, id, '', admin));
  assert.deepEqual([getStepIndex(order(s, id).status), keys(s, id)], [WORKFLOW.length, []]);
});

test('held, reworked and rejected units each ask for their own next step', () => {
  const p = inProduction(100);
  const done = runAllOps(p.state, p.wo, 100);
  const inspect = (a: number, r: number, w: number, status: 'Approved' | 'On Hold') =>
    ok(recordQualityInspection(done, {
      orderId: p.id, woNumber: p.wo, itemCode: 'FAN-FG-001', inspectedQty: 100, acceptedQty: a, rejectedQty: r, reworkQty: w, defectCategory: r + w ? 'Noise' : '', status,
      inspector: 'QC', remarks: '', checklist: [{ parameter: 'Speed', specification: '1400', actual: '1400', passed: true }],
    }, admin, true));
  assert.ok(keys(inspect(100, 0, 0, 'On Hold'), p.id).includes('held'));
  const mixed = inspect(80, 10, 10, 'Approved');
  assert.ok(['recheck', 'pack'].every((k) => keys(mixed, p.id).includes(k)));
  assert.equal(prog(mixed, p.id).rejectedQty, 10);
  assert.ok(keys(mixed, p.id).some((k) => k === 'release' || k === 'buy'), 'ten units have to be made again');
});

test('a finished batch does not hide that the other one is stopped', () => {
  const made = newFanOrder(createSeededState(), 100);
  let s = approve(made.state, made.id);
  s = ok(releaseOrderToProduction(s, made.id, { qty: 40 }, admin));
  s = ok(releaseOrderToProduction(s, made.id, {}, admin));
  const [first, second] = order(s, made.id).linkedWoNumbers;
  s = ok(issuePlannedMaterials(s, first, admin));
  const stopped = ok(setWorkOrderStatus(s, second, 'On Hold', admin));
  const both = keys(stopped, made.id);
  assert.ok(both.includes('progress') && both.includes('resume'), both.join());
  const firstDone = keys(runAllOps(stopped, first, 40), made.id);
  assert.ok(firstDone.includes('resume') && !firstDone.includes('progress'), firstDone.join());
  // The first batch is done and the second one runs: the entry goes to the second.
  const running = getOrderTodos(runAllOps(s, first, 40), order(runAllOps(s, first, 40), made.id)).find((t) => stepOf(t) === 'progress')!;
  assert.deepEqual(targetFor(running, 'Operator'), { tab: 'mes', id: second, step: 'progress' });
});

test('stock that is on its way is not asked for again', () => {
  const COP = 'FAN-RM-COP';
  const base = createSeededState();
  const low: ErpPersistentState = { ...base, items: base.items.map((i) => ({ ...i, reservedStock: 0, stockFree: i.code === COP ? 10 : 1000, minStock: i.code === COP ? 100 : 0 })) };
  const asks = (s: ErpPersistentState) => getTodos(s, 'Purchase Manager').filter((t) => t.id === 'stock:low').length;
  const request = (s: ErpPersistentState, requestedQty: number, orderId?: string) => ok(createPurchaseRequisition(s, { itemCode: COP, requestedQty, orderId, remarks: '' }, admin));
  const buy = (s: ErpPersistentState, orderedQty: number) =>
    ok(createPurchaseOrder(s, {
      supplierId: s.suppliers[0].id, expectedDelivery: TODAY_ISO, items: [{ itemCode: COP, orderedQty, unitPrice: 10 }],
      taxAmount: 0, freightCost: 0, otherExpense: 0, invoiceNo: '', remarks: '',
    }, admin));
  assert.equal(asks(low), 1);
  assert.equal(asks(request(low, 190)), 0);
  assert.equal(asks(buy(low, 190)), 0);
  assert.equal(asks(request(low, 50)), 1, 'not enough to reach the minimum');
  assert.equal(asks(request(low, 190, base.customerOrders[0].orderId)), 1, 'that material is kept for its order');
});

test('a revised plan is shown first, and the units in work stay visible', () => {
  const p = inProduction(100);
  const s = ok(reviseApprovedEstimate(p.state, p.id, 'Customer changed the colour', admin));
  const list = keys(s, p.id);
  assert.equal(list[0], 'estimate');
  assert.ok(list.includes('progress'));
  assert.ok(!list.includes('issue'), 'material is not given out while the plan is open');
});

test('a cancelled order asks for nothing', () => {
  const { state, id } = newFanOrder(createSeededState(), 10);
  assert.deepEqual(keys(ok(cancelOrder(state, id, 'Customer changed plans', admin)), id), []);
});

test('every step names a role that can really do it, and that role finds it in its list', () => {
  const p = inProduction(100);
  const states = [createSeededState(), newFanOrder(createSeededState(), 1000).state, p.state, runAllOps(p.state, p.wo, 100)];
  for (const s of states) {
    for (const t of s.customerOrders.flatMap((o) => getOrderTodos(s, o))) {
      const target = targetFor(t, t.who);
      assert.ok(target, `${t.who} cannot do: ${t.title}`);
      assert.ok(getTodos(s, t.who).some((x) => x.id === t.id));
    }
  }
  for (const w of WORKFLOW) assert.ok(ALL_ROLES.includes(w.who));
});

test('a role sees only work that it may do, on pages that it may open', () => {
  const p = inProduction(100);
  for (const role of ALL_ROLES) {
    for (const t of getTodos(p.state, role)) {
      assert.ok(t.permissions.some((x) => hasPermission(role, x)), `${role}: ${t.title}`);
      assert.ok(getAllowedTabsForRole(role).includes(t.target.tab), `${role}: ${t.target.tab}`);
    }
  }
  const operator = getTodos(p.state, 'Operator').find((t) => t.orderId === p.id)!;
  assert.deepEqual([operator.target.tab, operator.target.id], ['mes', p.wo]);
});

test('a saved entry names the next step only when the step has changed', () => {
  const { state: s, id } = newFanOrder(createSeededState(), 1000);
  const ready = ok(saveOrderEstimate(s, { ...est(s, id), status: 'Awaiting Approval', checklist: allChecked() }, 'ready', admin));
  const next = getNewNextStep(s, ready, id);
  assert.equal(next && stepOf(next), 'approve');
  assert.equal(next && targetFor(next, 'Production Manager')?.step, 'approve');
  assert.equal(next && targetFor(next, 'Operator'), undefined);
  const saved = ok(saveOrderEstimate(ready, est(ready, id), 'a remark', admin));
  assert.equal(getNewNextStep(ready, saved, id), undefined);
  assert.equal(getNewNextStep(s, ready, 'ORD-0000-0000'), undefined);
});

test('Back leaves a page at once, whatever part of it was open', () => {
  const page: View = { tab: 'orders', id: 'ORD-2026-0001', section: 'overview' };
  assert.ok(isSamePage(page, { ...page, section: 'costs' }));
  assert.ok(!isSamePage(page, { ...page, id: 'ORD-2026-0002' }));
  assert.ok(!isSamePage(page, { tab: 'orders' }));
  assert.ok(isSamePage({ tab: 'materials' }, { tab: 'materials', section: 'wastage' }));
  // The form for a new product takes the place of the list, so Back returns to the list.
  assert.ok(!isSamePage({ tab: 'products' }, { tab: 'products', section: 'new' }));
});

test('late orders come first', () => {
  const base = newFanOrder(createSeededState(), 10);
  const s: ErpPersistentState = { ...base.state, customerOrders: base.state.customerOrders.map((o) => (o.orderId === base.id ? { ...o, expectedDeliveryDate: '2020-01-01' } : o)) };
  const first = getTodos(s, 'Admin')[0];
  assert.equal(first.orderId, base.id);
  assert.ok(first.lateDays! > 300);
});

test('an address opens the same screen again', () => {
  const views: View[] = [
    { tab: 'dashboard' }, { tab: 'orders' }, { tab: 'orders', section: 'customers' }, { tab: 'orders', id: 'ORD-2026-0001', section: 'quality' },
    { tab: 'orders', statuses: ['Awaiting Approval', 'Approved'] }, { tab: 'estimation', id: 'ORD-2026-0003', section: 'approval' },
    { tab: 'mes', id: 'SKP-WO-2026-00101' }, { tab: 'procurement', section: 'requisitions' }, { tab: 'machines-costing' },
    { tab: 'products', section: 'new-material' }, { tab: 'products', id: 'SKP-ITM-00001', section: 'versions' }, { tab: 'products', id: 'FAN' }, { tab: 'products', id: 'BOX 5/7 & CO?' },
  ];
  const clean = (v: View | null) => JSON.parse(JSON.stringify(v));
  for (const v of views) assert.deepEqual(clean(parseHash(toHash(v))), clean(v));
  for (const bad of ['', '#', '#/', '#/nothing', '#/%E0%A4%A', 'javascript:alert(1)']) assert.equal(parseHash(bad), null, bad);
});
