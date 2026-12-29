import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approveOrderEstimate, reserveOrderMaterials, reviseApprovedEstimate, saveOrderEstimate } from '../src/actions/estimates';
import { cancelDispatch, confirmDelivery, decideHeldBatch, recordDispatch, recordPackaging, recordQualityInspection, reverseEntry } from '../src/actions/fulfilment';
import { approveBom, cancelPurchaseOrder, createPurchaseOrder, receivePurchaseOrderItem, recordInventoryOp, requestShortages, saveBomMaster, saveFullProductSetup, saveOperationsList, upsertItem, upsertSupplier } from '../src/actions/inventory';
import { addOrderPayment, cancelOrder, closeOrder, deleteCustomer, deleteCustomerOrder, saveCustomer, shortCloseOrder } from '../src/actions/orders';
import {
  addLabourEntry, addMachineUsageLog, addOrderExpense, executeLotMove, issueMaterial, logMaterialUsage, recordOperationProgress,
  releaseOrderToProduction, returnMaterial, saveMachine,
} from '../src/actions/production';
import { ErpPersistentState } from '../src/types/erp';
import { buildOrderBomSnapshot } from '../src/utils/erpTransactions';
import { calculateOrderCostBreakdown } from '../src/utils/costingEngine';
import { buildEstimatedVsActualComparison, computeEstimateSummary, computeOrderStageMeters } from '../src/utils/estimationEngine';
import { computeThreeBucketStock, getLatestBomForItem, getWaitingBom } from '../src/utils/lotEngine';
import { createSeededState, upgradeState } from '../src/utils/migrations';
import { getMaterialPositions, getSaleableOutput, isLowStock } from '../src/utils/orderProgress';
import { hasPermission } from '../src/utils/permissions';
import { ErpStore, REVISION_KEY, STORAGE_KEY } from '../src/utils/storage';
import { TODAY_ISO } from '../src/utils/today';
import { admin, allChecked, approve, est, inProduction, item, MemoryStore, newFanOrder, ok, order, prog, rejected, runAllOps } from './helpers';

const mat = (s: ErpPersistentState, id: string, code: string) => getMaterialPositions(s, order(s, id)).find((m) => m.itemCode === code)!;
const checklist = (passed = true) => [{ parameter: 'Speed', specification: '1380 to 1420', actual: '1400', passed }];
const qc = (s: ErpPersistentState, id: string, wo: string, a: number, r = 0, w = 0, more = {}) =>
  recordQualityInspection(s, {
    orderId: id, woNumber: wo, itemCode: 'FAN-FG-001', inspectedQty: a + r + w, acceptedQty: a, rejectedQty: r, reworkQty: w,
    defectCategory: r + w > 0 ? 'Noise' : '', status: a > 0 ? 'Approved' : 'Rework Required', inspector: 'QC', remarks: '', checklist: checklist(), ...more,
  }, admin, true);
const pack = (s: ErpPersistentState, id: string, q: number, itemCode = 'FAN-FG-001') =>
  recordPackaging(s, { orderId: id, batchNo: 'B1', itemCode, packedQty: q, packagingItemCode: 'FAN-PK-BOX', packagingQtyUsed: q, packagingLabourCost: 100, responsibleEmployee: 'P', remarks: '' }, admin);
const ship = (s: ErpPersistentState, id: string, q: number, itemCode = 'FAN-FG-001') =>
  recordDispatch(s, { orderId: id, itemCode, quantity: q, transportCompany: 'VRL', vehicleNumber: 'GJ-01', shippingCost: 500, deliveryExpense: 0, invoiceNo: 'I1', trackingNo: 'T1', remarks: '' }, admin);

test('1. creating an order loads its BOM and builds an estimate without touching stock', () => {
  const s0 = createSeededState();
  const { state, id } = newFanOrder(s0, 100);
  const o = order(state, id);
  assert.ok(o.bomSnapshot.length >= 7);
  assert.equal(o.status, 'Under Estimation');
  assert.equal(o.orderValue, 150000);
  assert.equal(est(state, id).materials.length, o.bomSnapshot.length);
  assert.deepEqual(state.items, s0.items);
  assert.equal(state.inventoryTransactions.length, s0.inventoryTransactions.length);
});

test('2. material quantities follow the order size, also with several products', () => {
  const s0 = createSeededState();
  for (const q of [1, 100, 1000]) {
    const { state, id } = newFanOrder(s0, q);
    assert.equal(mat(state, id, 'FAN-RM-COP').plannedNetQty, Number((q * 0.35).toFixed(3)));
    assert.equal(mat(state, id, 'FAN-RM-BLD').plannedNetQty, q * 3);
  }
  const { state, id } = newFanOrder(s0, 10, [{ productCode: 'MTR-FG-001', qty: 5, unitPrice: 1550 }]);
  assert.equal(mat(state, id, 'MTR-RM-BRG').plannedNetQty, 10);
  assert.equal(order(state, id).orderValue, 10 * 1500 + 5 * 1550);
});

test('3. planned issue = net + wastage; a changed wastage needs a reason', () => {
  const s0 = createSeededState();
  const { state, id } = newFanOrder(s0, 1000);
  const cop = mat(state, id, 'FAN-RM-COP');
  assert.deepEqual([cop.plannedNetQty, cop.plannedWastageQty, cop.plannedIssueQty], [350, 10.5, 360.5]);
  const e = est(state, id);
  const changed = { ...e, materials: e.materials.map((m) => (m.childItemCode === 'FAN-RM-COP' ? { ...m, plannedWastagePct: 5 } : m)) };
  rejected(saveOrderEstimate(state, changed, 'x', admin), /reason/i);
  const withReason = { ...changed, materials: changed.materials.map((m) => (m.childItemCode === 'FAN-RM-COP' ? { ...m, wastageChangeReason: 'New operator' } : m)) };
  const s = ok(saveOrderEstimate(state, withReason, 'More wastage', admin));
  assert.equal(mat(s, id, 'FAN-RM-COP').plannedIssueQty, 367.5);
  const rev = est(s, id).revisions.at(-1)!;
  assert.ok(rev.newTotalCost > rev.prevTotalCost);
  assert.equal(rev.updatedBy, admin.name);
});

test('4. shortage is found and can be bought once', () => {
  const s0 = createSeededState();
  const { state, id } = newFanOrder(s0, 1000);
  assert.equal(mat(state, id, 'FAN-RM-COP').shortageQty, 60.5);
  const s = ok(requestShortages(state, id, admin));
  assert.equal(s.purchaseRequisitions[0].requestedQty, 60.5);
  rejected(requestShortages(s, id, admin), /already covered/);
});

test('5. approval reserves, revision and cancellation release, and no stock is promised twice', () => {
  const s0 = createSeededState();
  const a = newFanOrder(s0, 500);
  let s = approve(a.state, a.id);
  const cop = item(s, 'FAN-RM-COP');
  assert.equal(cop.stockFree, 300);
  assert.equal(cop.reservedStock, 180.25);
  const b = newFanOrder(s, 500);
  assert.equal(mat(b.state, b.id, 'FAN-RM-COP').availableForOrder, 119.75);
  s = approve(b.state, b.id);
  assert.equal(item(s, 'FAN-RM-COP').reservedStock, 300);
  assert.deepEqual([s0, s].map((x) => isLowStock(item(x, 'FAN-RM-COP'))), [false, true]);
  assert.equal(mat(s, b.id, 'FAN-RM-COP').shortageQty, 60.5);
  rejected(reserveOrderMaterials(s, b.id, admin), /No further stock/);
  s = ok(reviseApprovedEstimate(s, a.id, 'Customer change', admin));
  assert.equal(est(s, a.id).version, 2);
  assert.equal(est(s, a.id).approvedPlans!.length, 1);
  assert.equal(item(s, 'FAN-RM-COP').reservedStock, 119.75);
  s = ok(cancelOrder(s, b.id, 'Cancelled by customer', admin));
  assert.equal(item(s, 'FAN-RM-COP').reservedStock, 0);
  assert.equal(item(s, 'FAN-RM-COP').stockFree, 300);
});

test('6. partial issue lowers physical stock and reservation together', () => {
  const s0 = createSeededState();
  const a = newFanOrder(s0, 100);
  let s = approve(a.state, a.id);
  s = ok(releaseOrderToProduction(s, a.id, {}, admin));
  const wo = order(s, a.id).linkedWoNumbers[0];
  s = ok(issueMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 10 }, admin));
  const c = item(s, 'FAN-RM-COP');
  assert.equal(c.stockFree, 290);
  assert.equal(c.reservedStock, 26.05);
  const p = mat(s, a.id, 'FAN-RM-COP');
  assert.equal(p.balanceToIssue, 26.05);
  assert.equal(p.reservedQty, 26.05);
  rejected(issueMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 27 }, admin), /reason/i);
  s = ok(issueMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 27, reason: 'Winding defect' }, admin));
  assert.equal(item(s, 'FAN-RM-COP').reservedStock, 0);
  assert.equal(s.materialIssues[0].orderId, a.id);
  assert.equal(s.materialIssues[0].additionalIssued, 27);
});

test('7. stock cannot be deducted twice or go below what is reserved', () => {
  const { state, id, wo } = inProduction(100);
  assert.equal(mat(state, id, 'FAN-RM-COP').balanceToIssue, 0);
  rejected(issueMaterial(state, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 5 }, admin), /reason/i);
  const b = newFanOrder(state, 500);
  const s = approve(b.state, b.id);
  const free = item(s, 'FAN-RM-COP').stockFree - item(s, 'FAN-RM-COP').reservedStock!;
  rejected(recordInventoryOp(s, { type: 'Stock Out', itemCode: 'FAN-RM-COP', qty: free + 1, remarks: 'x' }, admin), /./);
  rejected(recordInventoryOp(s, { type: 'Stock Release', itemCode: 'FAN-RM-COP', qty: 1, remarks: 'x' }, admin), /reserved/);
  rejected(recordInventoryOp(s, { type: 'Material Issue', itemCode: 'FAN-RM-COP', qty: 1, remarks: 'x' }, admin), /own screen/);
});

test('8 and 9. usage, wastage and return balance to the issue (360.5 = 348 + 12 + 0.5)', () => {
  let s = createSeededState();
  s = ok(recordInventoryOp(s, { type: 'Stock In', itemCode: 'FAN-RM-COP', qty: 100, remarks: 'buy' }, admin));
  const a = newFanOrder(s, 1000);
  s = approve(a.state, a.id);
  s = ok(releaseOrderToProduction(s, a.id, {}, admin));
  const wo = order(s, a.id).linkedWoNumbers[0];
  s = ok(issueMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 360.5 }, admin));
  rejected(logMaterialUsage(s, { woNumber: wo, itemCode: 'FAN-RM-COP', usedQty: 1, wastageQty: 1, remarks: '' }, admin), /reason/i);
  s = ok(logMaterialUsage(s, { woNumber: wo, itemCode: 'FAN-RM-COP', usedQty: 348, wastageQty: 12, reason: 'Cutting Loss', recoverableQty: 5, scrapValue: 1500, remarks: '' }, admin));
  rejected(returnMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 0.6 }, admin), /Only 0.5/);
  s = ok(returnMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 0.5 }, admin));
  const p = mat(s, a.id, 'FAN-RM-COP');
  assert.deepEqual([p.issuedQty, p.usedQty, p.wastageQty, p.returnedQty, p.onFloorQty], [360.5, 348, 12, 0.5, 0]);
  assert.equal(p.wastageVarianceQty, 1.5);
  assert.equal(item(s, 'FAN-RM-COP').stockFree, 40);
  assert.equal(item(s, 'SCR-FAN-RM-COP').stockFree, 5);
  const b = calculateOrderCostBreakdown(order(s, a.id), s);
  assert.equal(Math.round(b.directMaterialCost + b.wastageCost), 360 * 740, 'wastage is counted once');
  assert.equal(b.scrapRecoveries, 1500);
  // The correction is a second entry; the first one stays.
  const n = s.materialUsageLogs.length;
  s = ok(reverseEntry(s, 'usage', s.materialUsageLogs[0].id, 'Wrong weight', admin));
  assert.equal(s.materialUsageLogs.length, n + 1);
  assert.equal(mat(s, a.id, 'FAN-RM-COP').onFloorQty, 360);
  assert.equal(item(s, 'SCR-FAN-RM-COP').stockFree, 0);
});

test('10. labour and machine cost come from hours and rates; reversal cancels them', () => {
  const { state, id, wo } = inProduction(10);
  const emp = state.employees.find((e) => e.status === 'Active')!;
  const entry = { date: TODAY_ISO, woNumber: wo, operationCode: 'X', employeeId: emp.id, shift: 'A', regularHours: 8, overtimeHours: 2, completedQty: 10, remarks: '' };
  let s = ok(addLabourEntry(state, entry, admin));
  assert.equal(s.labourEntries[0].totalCost, 11 * emp.hourlyRate);
  rejected(addLabourEntry(s, entry, admin), /already has hours/);
  const m = s.machines[0];
  s = ok(addMachineUsageLog(s, { date: TODAY_ISO, woNumber: wo, machineId: m.id, startTime: '08:00', endTime: '12:00', actualHours: 4, downtimeHours: 0.5, energyKwh: 10, maintenanceCost: 50, remarks: '' }, admin));
  let b = calculateOrderCostBreakdown(order(s, id), s);
  assert.equal(b.labourCost, 11 * emp.hourlyRate);
  assert.equal(b.machineCost, 4 * m.hourlyCost + 50);
  assert.equal(b.electricityCost, 85);
  s = ok(reverseEntry(s, 'labour', s.labourEntries[0].id, 'Wrong person', admin));
  b = calculateOrderCostBreakdown(order(s, id), s);
  assert.equal(b.labourCost, 0);
  s = ok(addLabourEntry(s, entry, admin));
});

test('11. progress follows the lots: target 1000, produced 650, remaining 350', () => {
  let s = createSeededState();
  s = ok(recordInventoryOp(s, { type: 'Stock In', itemCode: 'FAN-RM-COP', qty: 100, remarks: 'buy' }, admin));
  const a = newFanOrder(s, 1000);
  s = approve(a.state, a.id);
  s = ok(releaseOrderToProduction(s, a.id, {}, admin));
  assert.equal(order(s, a.id).status, 'Production Scheduled');
  const wo = order(s, a.id).linkedWoNumbers[0];
  const steps = s.workOrders.find((w) => w.woNumber === wo)!.routing;
  const first = { woNumber: wo, opSeq: steps[0].seqNo, okQty: 650, rejectedQty: 0, reworkQty: 0, operator: '', remarks: '' };
  rejected(recordOperationProgress(s, first, admin), /Issue material/);
  s = ok(issueMaterial(s, { woNumber: wo, itemCode: 'FAN-RM-COP', qty: 300 }, admin));
  rejected(recordOperationProgress(s, { ...first, opSeq: steps[1].seqNo }, admin), /previous operation/);
  s = runAllOps(s, wo, 650);
  assert.equal(order(s, a.id).status, 'Production In Progress');
  s = ok(qc(s, a.id, wo, 620, 20, 10));
  const p = prog(s, a.id);
  assert.deepEqual([p.targetQty, p.producedQty, p.acceptedQty, p.rejectedQty, p.reworkPendingQty, p.remainingQty], [1000, 650, 620, 20, 10, 350]);
  const meters = computeOrderStageMeters(order(s, a.id), s);
  assert.equal(meters.length, 7);
  assert.equal(Math.round(meters.find((m) => m.label.startsWith('Production'))!.pct), 65);
});

test('11b. operations go in sequence; skipping needs an authorised override with a reason', () => {
  const { state, wo } = inProduction(10);
  const steps = state.workOrders.find((w) => w.woNumber === wo)!.routing;
  const lot = state.jobLots.find((l) => l.woNo === wo)!;
  const move = { woNumber: wo, lotId: lot.lotId, qtyMoved: 10, toOp: steps[1].seqNo, qtyOk: 10, qtyRejected: 0, qtyRework: 0, actualCycleSec: 1, actualSetupMin: 0, workCentre: '', operator: '', approvedBy: '', remarks: '' };
  rejected(executeLotMove(state, move, admin, false), /sequence/);
  rejected(executeLotMove(state, move, admin, true), /Reason/);
  ok(executeLotMove(state, { ...move, overrideReason: 'Done outside' }, admin, true));
});

test('12. rework is inspected again without being counted twice', () => {
  const { state, id, wo } = inProduction(100);
  let s = runAllOps(state, wo, 100);
  rejected(qc(s, id, wo, 101), /Only 100/);
  s = ok(qc(s, id, wo, 85, 5, 10));
  rejected(qc(s, id, wo, 1), /Only 0/);
  rejected(qc(s, id, wo, 11, 0, 0, { source: 'Rework' }), /Only 10/);
  s = ok(qc(s, id, wo, 9, 1, 0, { source: 'Rework' }));
  const p = prog(s, id);
  assert.deepEqual([p.producedQty, p.acceptedQty, p.rejectedQty, p.reworkPendingQty], [100, 94, 6, 0]);
  assert.equal(item(s, 'FAN-FG-001').stockFree - item(state, 'FAN-FG-001').stockFree, 94);
  // The six rejected units can be made again, and no more than that.
  rejected(releaseOrderToProduction(s, id, { productCode: 'FAN-FG-001', qty: 7 }, admin), /Only 6/);
  ok(releaseOrderToProduction(s, id, {}, admin));
});

test('13. only approved quantity enters finished goods; held batches wait for release', () => {
  const { state, id, wo } = inProduction(50);
  let s = runAllOps(state, wo, 50);
  const before = item(s, 'FAN-FG-001').stockFree;
  rejected(qc(s, id, wo, 50, 0, 0, { checklist: checklist(false) }), /Failed check/);
  s = ok(qc(s, id, wo, 50, 0, 0, { checklist: checklist(false), status: 'On Hold' }));
  assert.equal(item(s, 'FAN-FG-001').stockFree, before);
  rejected(pack(s, id, 1), /Only 0/);
  s = ok(decideHeldBatch(s, s.qualityInspections[0].id, 'release', 'Retested', admin));
  assert.equal(item(s, 'FAN-FG-001').stockFree, before + 50);
  assert.equal(order(s, id).fgReserved!['FAN-FG-001'], 50);
  assert.ok(s.qualityInspections[0].fgUnitCost! > 0);
});

test('14. partial dispatch and several deliveries keep the order open until all is delivered', () => {
  const { state, id, wo } = inProduction(100);
  let s = ok(qc(runAllOps(state, wo, 100), id, wo, 100));
  assert.equal(order(s, id).status, 'Packaging');
  rejected(ship(s, id, 10), /Only 0/);
  s = ok(pack(s, id, 100));
  assert.equal(order(s, id).status, 'Ready for Dispatch');
  const fg = item(s, 'FAN-FG-001').stockFree;
  s = ok(ship(s, id, 60));
  assert.equal(item(s, 'FAN-FG-001').stockFree, fg - 60);
  assert.notEqual(order(s, id).status, 'Dispatched');
  const first = s.dispatchRecords[0].dispatchId;
  s = ok(confirmDelivery(s, first, 25, 'Store', 'POD-1', admin));
  assert.equal(s.dispatchRecords[0].status, 'Partially Delivered');
  rejected(confirmDelivery(s, first, 36, 'Store', 'POD-2', admin), /Only 35/);
  s = ok(confirmDelivery(s, first, 35, 'Store', 'POD-2', admin));
  assert.equal(s.dispatchRecords[0].deliveries!.length, 2);
  assert.notEqual(order(s, id).status, 'Delivered');
  s = ok(ship(s, id, 40));
  assert.equal(order(s, id).status, 'Dispatched');
  s = ok(cancelDispatch(s, s.dispatchRecords[0].dispatchId, 'Vehicle broke down', admin));
  assert.equal(item(s, 'FAN-FG-001').stockFree, fg - 60);
  s = ok(ship(s, id, 40));
  s = ok(confirmDelivery(s, s.dispatchRecords[0].dispatchId, 40, 'Store', 'POD-3', admin));
  assert.equal(order(s, id).status, 'Delivered');
  assert.equal(item(s, 'FAN-FG-001').reservedStock || 0, 0);
});

test('15 and 16. variance = actual - estimated, and profit = revenue - cost', () => {
  const { state, id, wo } = inProduction(100);
  let s = ok(addOrderExpense(state, { orderId: id, category: 'Electricity', description: 'Bill', amount: 400, date: TODAY_ISO, vendorOrEmployee: '', paymentStatus: 'Paid', documentRef: '' }, admin));
  s = ok(qc(runAllOps(s, wo, 100), id, wo, 100));
  s = ok(pack(s, id, 100));
  s = ok(ship(s, id, 100));
  const o = order(s, id);
  const sum = computeEstimateSummary(est(s, id), o, s);
  const b = calculateOrderCostBreakdown(o, s);
  assert.equal(Number((sum.expectedRevenue - sum.totalEstimatedCost).toFixed(2)), sum.expectedProfit);
  assert.equal(b.realizedRevenue, 150000);
  assert.equal(Number((b.realizedRevenue - b.totalActualOrderCost).toFixed(2)), b.netProfit);
  const rows = buildEstimatedVsActualComparison(o, sum, b, s) as unknown as { rows?: unknown[] } | unknown[];
  const list = (Array.isArray(rows) ? rows : rows.rows!) as Array<Record<string, number | string>>;
  const total = list.find((r) => /total/i.test(String(r.category ?? r.label ?? r.name)))!;
  const estimated = Number(total.estimated ?? total.estimatedCost);
  const actual = Number(total.actual ?? total.actualCost);
  assert.equal(estimated, sum.totalEstimatedCost);
  assert.equal(actual, b.totalActualOrderCost);
  assert.ok(Math.abs(Number(total.variance) - (actual - estimated)) < 0.011);
  const parts = list.filter((r) => r !== total);
  const add = (k: string) => parts.reduce((t, r) => t + Number(r[k]), 0);
  assert.ok(Math.abs(add('actual' in total ? 'actual' : 'actualCost') - actual) < 0.05, 'rows add up to the total');
  assert.ok(Math.abs(add('estimated' in total ? 'estimated' : 'estimatedCost') - estimated) < 0.05, 'estimated rows add up');
});

test('17. two browser tabs work on the latest saved data, and a full storage changes nothing', () => {
  const disk = new MemoryStore();
  const a = new ErpStore(disk);
  assert.ok(a.commit(ok(recordInventoryOp(a.get(), { type: 'Stock In', itemCode: 'FAN-RM-COP', qty: 1, remarks: '' }, admin))).ok);
  const b = new ErpStore(disk);
  const op = (q: number) => (s: ErpPersistentState) => ok(recordInventoryOp(s, { type: 'Stock Out', itemCode: 'FAN-RM-COP', qty: q, remarks: '' }, admin));
  a.syncFromStorage();
  a.commit(op(200)(a.get()));
  assert.equal(b.syncFromStorage(), true);
  assert.equal(item(b.get(), 'FAN-RM-COP').stockFree, 101);
  rejected(recordInventoryOp(b.get(), { type: 'Stock Out', itemCode: 'FAN-RM-COP', qty: 200, remarks: '' }, admin), /./);
  b.commit(op(1)(b.get()));
  a.syncFromStorage();
  assert.equal(item(a.get(), 'FAN-RM-COP').stockFree, 100);
  disk.limit = 10;
  const kept = a.get();
  const res = a.commit(op(1)(a.get()));
  assert.equal(res.ok, false);
  assert.equal(a.get(), kept);
});

test('18. roles: who may estimate, approve and release', () => {
  assert.ok(hasPermission('Super Admin', 'approve_estimates'));
  assert.ok(hasPermission('Production Manager', 'approve_estimates'));
  assert.ok(!hasPermission('Order Manager', 'approve_estimates'));
  assert.ok(hasPermission('Order Manager', 'manage_estimates'));
  // Operators record output on the board, but cannot release or close work orders.
  assert.ok(hasPermission('Operator', 'record_production'));
  assert.ok(!hasPermission('Operator', 'manage_production'));
  assert.ok(!hasPermission('Order Manager', 'record_production'));
});

test('19. everything is still there after a refresh; old and damaged data is kept', () => {
  const disk = new MemoryStore();
  const store = new ErpStore(disk);
  const made = newFanOrder(store.get(), 25);
  store.commit(made.state);
  assert.deepEqual(new ErpStore(disk).get(), JSON.parse(JSON.stringify(made.state)));

  const old = JSON.parse(JSON.stringify(createSeededState()));
  delete old.schemaVersion; delete old.fanDemoAdded; delete old.orderEstimates; delete old.materialUsageLogs; delete old.qcTemplates;
  old.customerOrders = old.customerOrders.filter((o: { orderId: string }) => o.orderId === 'ORD-2026-0002').map((o: object) => ({ ...o, status: 'Material Procurement' }));
  const raw = JSON.stringify(old);
  const d2 = new MemoryStore();
  d2.setItem(STORAGE_KEY, raw);
  const up = new ErpStore(d2);
  assert.equal(order(up.get(), 'ORD-2026-0002').status, 'Under Estimation');
  assert.ok(est(up.get(), 'ORD-2026-0002'));
  assert.equal(d2.getItem(`${STORAGE_KEY}_before_upgrade`), raw);
  assert.equal(upgradeState(up.get()), up.get());

  const d3 = new MemoryStore();
  d3.setItem(STORAGE_KEY, '{broken');
  assert.match(new ErpStore(d3).notice!, /could not be read/);
  assert.equal(d3.getItem(`${STORAGE_KEY}_damaged`), '{broken');
  assert.equal(d3.getItem(REVISION_KEY), null);
});

test('19b. orders of the old app keep their real progress and can be finished', () => {
  const ID = 'ORD-2026-0001';
  /** Data as the old app saved it: no estimates, and a status that the first dispatch or delivery had set. */
  const upgraded = (change: (s: ErpPersistentState, o: ErpPersistentState['customerOrders'][number]) => void) => {
    const old = JSON.parse(JSON.stringify(createSeededState())) as ErpPersistentState;
    for (const k of ['schemaVersion', 'fanDemoAdded', 'orderEstimates', 'materialUsageLogs', 'qcTemplates']) delete (old as unknown as Record<string, unknown>)[k];
    const o = order(old, ID);
    delete o.shortClosedQty;
    delete o.inspectedOutsideLots;
    delete o.inspectedLineScrap;
    o.statusHistory = o.statusHistory.filter((h) => h.status !== 'Delivered');
    change(old, o);
    return upgradeState(old);
  };
  const sent = (s: ErpPersistentState, quantity: number, deliveredQty: number) => {
    const first = s.dispatchRecords.find((d) => d.orderId === ID)!;
    item(s, 'MTR-FG-001').stockFree += first.quantity - quantity;
    s.dispatchRecords = [{ ...first, quantity, deliveredQty, status: deliveredQty === quantity ? 'Delivered' : 'Dispatched' }, ...s.dispatchRecords.filter((d) => d.orderId !== ID)];
  };

  // 95 good and 5 rejected of 100: every unit is accounted for, so the order stays finished.
  let s = upgraded(() => {});
  assert.equal(order(s, ID).status, 'Delivered');
  assert.deepEqual(order(s, ID).shortClosedQty, { 'MTR-FG-001': 5 });
  ok(closeOrder(s, ID, 'done', admin));
  // All sent, not all received yet.
  s = upgraded((x) => sent(x, 95, 40));
  assert.equal(order(s, ID).status, 'Dispatched');
  // A person had marked it as delivered.
  s = upgraded((x, o) => { sent(x, 40, 40); o.statusHistory.push({ id: 'H', status: 'Delivered', changedBy: 'Owner', timestamp: '2026-12-14 10:00', remarks: 'Customer took 40' }); });
  assert.equal(order(s, ID).status, 'Delivered');
  assert.deepEqual(order(s, ID).shortClosedQty, { 'MTR-FG-001': 60 });

  // Sent from stock before any production: it still has to be planned.
  s = upgraded((x) => {
    const first = x.dispatchRecords.find((d) => d.orderId === ID)!;
    x.dispatchRecords.push({ ...first, dispatchId: 'DSP-OLD', orderId: 'ORD-2026-0002', quantity: 5, deliveredQty: 5 });
    order(x, 'ORD-2026-0002').status = 'Delivered';
  });
  assert.equal(order(s, 'ORD-2026-0002').status, 'Under Estimation');
  assert.ok(est(s, 'ORD-2026-0002'));

  // Only the first 40 were sent: the rest can still be sent, and the rejected units made again.
  s = upgraded((x) => sent(x, 40, 40));
  assert.equal(order(s, ID).status, 'Production In Progress');
  assert.equal(order(s, ID).shortClosedQty, undefined);
  assert.match(order(s, ID).statusHistory.slice(-1)[0].remarks, /entries recorded/);
  assert.equal(est(s, ID), undefined);
  s = ok(releaseOrderToProduction(s, ID, {}, admin));
  const wo = order(s, ID).linkedWoNumbers.slice(-1)[0];
  assert.equal(s.workOrders.find((w) => w.woNumber === wo)!.requiredQty, 5);
  rejected(issueMaterial(s, { woNumber: wo, itemCode: 'MTR-RM-COP', qty: 2.5 }, admin), /reason/i);
  s = ok(issueMaterial(s, { woNumber: wo, itemCode: 'MTR-RM-COP', qty: 2.5, reason: 'For the rejected units' }, admin));
  s = ok(logMaterialUsage(s, { woNumber: wo, itemCode: 'MTR-RM-COP', usedQty: 2.5, wastageQty: 0, recoverableQty: 0, scrapValue: 0, opCode: '', remarks: '' }, admin));
  s = runAllOps(s, wo, 5);
  s = ok(qc(s, ID, wo, 5, 0, 0, { itemCode: 'MTR-FG-001' }));
  s = ok(pack(s, ID, 5, 'MTR-FG-001'));
  s = ok(ship(s, ID, 60, 'MTR-FG-001'));
  assert.equal(order(s, ID).status, 'Dispatched');
  s = ok(confirmDelivery(s, s.dispatchRecords[0].dispatchId, 60, 'Store', 'POD-2', admin));
  assert.equal(order(s, ID).status, 'Delivered');
  assert.equal(order(ok(closeOrder(s, ID, 'done', admin)), ID).status, 'Closed');

  // 30 units were inspected while their lots still stood at the first operations.
  s = upgraded((x, o) => {
    const wo = x.workOrders.find((w) => w.woNumber === o.linkedWoNumbers[0])!;
    wo.status = 'In Progress';
    delete wo.closedAt;
    const lot = x.jobLots.find((l) => l.woNo === wo.woNumber)!;
    Object.assign(lot, { currentOpSeq: 0, status: 'Free', deliveredQty: 0, scrapQty: 0 });
    x.jobLots.push({ ...lot, lotId: 'LOT-OLD', parentLotId: lot.lotId, initialQty: 25, currentOpSeq: 10, status: 'WIP' });
    x.lotTransactions = x.lotTransactions.filter((t) => t.woNo !== wo.woNumber);
    x.qualityInspections = x.qualityInspections.map((q) => (q.orderId === ID ? { ...q, inspectedQty: 30, acceptedQty: 28, rejectedQty: 1, reworkQty: 1 } : q));
    x.packagingRecords = x.packagingRecords.map((p) => (p.orderId === ID ? { ...p, packedQty: 28 } : p));
    sent(x, 20, 0);
  });
  let p = prog(s, ID);
  assert.deepEqual([p.producedQty, p.wipQty + p.notStartedQty, p.awaitingQcQty, p.remainingQty], [30, 70, 0, 70]);
  assert.equal(s.lotTransactions.filter((t) => /Already inspected/.test(t.remarks)).reduce((n, t) => n + t.qtyOk, 0), 30);
  assert.equal(order(s, ID).status, 'Production In Progress');
  const oldWo = order(s, ID).linkedWoNumbers[0];
  s = runAllOps(s, oldWo, 70);
  p = prog(s, ID);
  assert.deepEqual([p.producedQty, p.awaitingQcQty], [100, 70]);
  s = ok(qc(s, ID, oldWo, 70, 0, 0, { itemCode: 'MTR-FG-001' }));
  assert.equal(prog(s, ID).acceptedQty, 98);
  const newer = { ...s, schemaVersion: 99 };
  assert.equal(upgradeState(newer), newer);
  // Running the upgrade on new data changes nothing.
  const again = upgradeState({ ...s, schemaVersion: 4 });
  assert.deepEqual(again.customerOrders, s.customerOrders);
  assert.deepEqual(again.jobLots, s.jobLots);
});

test('20. earlier demo data keeps its figures', () => {
  const s = createSeededState();
  const p = prog(s, 'ORD-2026-0001');
  assert.deepEqual([p.acceptedQty, p.dispatchedQty, p.deliveredQty], [95, 95, 95]);
  assert.equal(order(s, 'ORD-2026-0001').status, 'Delivered');
  assert.ok(s.workOrders.length >= 4);
});

test('units scrapped on the line are not counted a second time by the inspection', () => {
  const s = createSeededState();
  const p = prog(s, 'ORD-2026-0001');
  assert.deepEqual([p.producedQty, p.acceptedQty, p.rejectedQty + p.processRejectedQty], [100, 95, 5]);
});

test('BOM: approved versions are not overwritten, running orders keep their snapshot, loops are refused', () => {
  const s0 = createSeededState();
  const { state, id } = newFanOrder(s0, 10);
  const bom = state.boms.find((b) => b.parentItemCode === 'FAN-FG-001')!;
  const edited = { ...bom, lines: bom.lines.map((l) => (l.childItemCode === 'FAN-RM-COP' ? { ...l, qtyPer: 0.4 } : l)) };
  const saved = saveBomMaster(state, edited, admin);
  let s = ok(saved);
  const newCode = (saved as { id: string }).id;
  assert.notEqual(newCode, bom.bomCode);
  assert.equal(s.boms.find((b) => b.bomCode === bom.bomCode)!.lines.find((l) => l.childItemCode === 'FAN-RM-COP')!.qtyPer, 0.35);
  assert.equal(buildOrderBomSnapshot([{ productCode: 'FAN-FG-001', qty: 1 }], s).bomSnapshot.find((l) => l.childItemCode === 'FAN-RM-COP')!.qtyPer, 0.35);
  s = ok(approveBom(s, newCode, admin));
  assert.equal(buildOrderBomSnapshot([{ productCode: 'FAN-FG-001', qty: 1 }], s).bomSnapshot.find((l) => l.childItemCode === 'FAN-RM-COP')!.qtyPer, 0.4);
  assert.equal(mat(s, id, 'FAN-RM-COP').plannedNetQty, 3.5);
  rejected(saveBomMaster(s, { ...edited, lines: [{ ...edited.lines[0], childItemCode: 'FAN-FG-001' }] }, admin), /itself/);
});

test('BOM variants stay in force side by side and an order can choose one', () => {
  let s = createSeededState();
  const bom = s.boms.find((b) => b.parentItemCode === 'FAN-FG-001')!;
  const saved = saveBomMaster(s, { ...bom, bomCode: '', variant: 'Heavy winding', lines: bom.lines.map((l) => (l.childItemCode === 'FAN-RM-COP' ? { ...l, qtyPer: 0.5 } : l)) }, admin);
  const code = (saved as { id: string }).id;
  s = ok(approveBom(ok(saved), code, admin));
  const copper = (bomCode: string) =>
    buildOrderBomSnapshot([{ productCode: 'FAN-FG-001', qty: 1, bomCode }], s).bomSnapshot.find((l) => l.childItemCode === 'FAN-RM-COP')!.qtyPer;
  assert.equal(copper(bom.bomCode), 0.35);
  assert.equal(copper(code), 0.5);
});

test('a reconciliation posts the difference to the counted stock', () => {
  const s0 = createSeededState();
  const input = { type: 'Reconciliation' as const, itemCode: 'FAN-RM-COP', qty: 290, remarks: 'Yearly count' };
  const s = ok(recordInventoryOp(s0, input, admin));
  assert.equal(item(s, 'FAN-RM-COP').stockFree, 290);
  assert.equal(s.inventoryTransactions[0].qtyChange, -10);
  rejected(recordInventoryOp(s, input, admin), /equals/);
});

test('item stock edits are posted to the ledger', () => {
  const s0 = createSeededState();
  const cop = item(s0, 'FAN-RM-COP');
  const s = ok(upsertItem(s0, { ...cop, stockFree: 310 }, admin));
  assert.equal(s.inventoryTransactions[0].type, 'Stock Adjustment');
  assert.equal(s.inventoryTransactions[0].qtyChange, 10);
});

test('an order closed short is billed for the units taken', () => {
  const { state, id, wo } = inProduction(100);
  let s = ok(qc(runAllOps(state, wo, 100), id, wo, 90, 10));
  for (const m of getMaterialPositions(s, order(s, id))) {
    s = ok(logMaterialUsage(s, { woNumber: wo, itemCode: m.itemCode, usedQty: m.onFloorQty, wastageQty: 0, remarks: '' }, admin));
  }
  const batch = () => s.workOrders.find((w) => w.woNumber === wo)!;
  assert.equal(getSaleableOutput(s, batch()), 90);
  s = ok(ship(ok(pack(s, id, 90)), id, 90));
  s = ok(confirmDelivery(s, s.dispatchRecords[0].dispatchId, 90, 'Store', 'POD', admin));
  assert.equal(calculateOrderCostBreakdown(order(s, id), s).balanceReceivable, 150000);
  s = ok(shortCloseOrder(s, id, 'Customer accepts 90', admin));
  assert.equal(order(s, id).status, 'Delivered');
  assert.equal(calculateOrderCostBreakdown(order(s, id), s).balanceReceivable, 135000);
  const pay = (amount: number) => addOrderPayment(s, id, { amount, method: 'NEFT', reference: 'U2', type: 'Final', date: TODAY_ISO }, admin);
  rejected(pay(150000), /Only ₹1,35,000/);
  s = ok(pay(100000));
  const closed = closeOrder(s, id, 'Done', admin);
  assert.match((closed as { message: string }).message, /₹35,000 is still to be received/);
  s = ok(closed);
  assert.equal(batch().status, 'Closed');
  s = ok(pay(35000));
  assert.equal(calculateOrderCostBreakdown(order(s, id), s).balanceReceivable, 0);
});

test('a cancelled order leaves nothing on the shop floor or to be received', () => {
  const made = newFanOrder(createSeededState(), 40);
  const before = computeThreeBucketStock(made.state.items, made.state.workOrders, made.state.jobLots, made.state.operations).find((r) => r.item.code === 'FAN-FG-001')!;
  let s = ok(releaseOrderToProduction(approve(made.state, made.id), made.id, {}, admin));
  const row = () => computeThreeBucketStock(s.items, s.workOrders, s.jobLots, s.operations).find((r) => r.item.code === 'FAN-FG-001')!;
  assert.equal(row().allocatedToOrdersQty, before.allocatedToOrdersQty + 40);
  s = ok(cancelOrder(s, made.id, 'Customer withdrew', admin));
  assert.equal(row().allocatedToOrdersQty, before.allocatedToOrdersQty);
  assert.equal(calculateOrderCostBreakdown(order(s, made.id), s).balanceReceivable, 0);
});

test('a supplier name is saved once', () => {
  const s = createSeededState();
  const rec = { ...s.suppliers[0], id: undefined, name: s.suppliers[0].name.toUpperCase() };
  rejected(upsertSupplier(s, rec, admin), /already exists/);
  ok(saveOperationsList(s, s.operations, admin));
  rejected(saveOperationsList(s, [...s.operations, { ...s.operations[0], name: 'Second' }], admin), /used twice/);
  ok(upsertSupplier(s, { ...rec, name: 'New Supplier' }, admin));
  const old = s.suppliers.find((x) => s.items.some((i) => i.supplier === x.name))!;
  const supplied = s.items.filter((i) => i.supplier === old.name).map((i) => i.code);
  const renamed = ok(upsertSupplier(s, { ...old, name: 'Renamed Supplier' }, admin));
  assert.deepEqual(renamed.items.filter((i) => i.supplier === 'Renamed Supplier').map((i) => i.code), supplied);
});

test('machines are added and changed, each name once', () => {
  const s = createSeededState();
  const input = { name: 'Lathe 2', category: 'Turning', speed: '', capacity: '', status: 'Idle' as const, powerKw: 5, hourlyCost: 300, nextMaintenance: TODAY_ISO };
  const saved = saveMachine(s, input, admin);
  const id = (saved as { id: string }).id;
  let next = ok(saved);
  assert.equal(next.machines.length, s.machines.length + 1);
  rejected(saveMachine(next, { ...input, name: ' lathe 2 ' }, admin), /already exists/);
  rejected(saveMachine(next, { ...input, name: 'Lathe 3', hourlyCost: -1 }, admin), /Cost per hour/);
  rejected(saveMachine(next, { ...input, id: 'no-such-machine' }, admin), /not found/);
  next = ok(saveMachine(next, { ...input, id, status: 'Maintenance' }, admin));
  assert.equal(next.machines.length, s.machines.length + 1);
  assert.equal(next.machines.find((m) => m.id === id)!.status, 'Maintenance');
  assert.equal(next.auditLogs[0].action, 'MACHINE_STATUS');
});

test('a changed material list of a product becomes a new version', () => {
  const s = createSeededState();
  const fan = item(s, 'FAN-FG-001');
  const current = s.boms.find((b) => b.parentItemCode === fan.code)!;
  const lines = current.lines.map(({ childItemCode, qtyPer, scrapPct }) => ({ childItemCode, qtyPer, scrapPct }));
  const setup = (bomLines: typeof lines, mayApprove: boolean) => saveFullProductSetup(s, { item: fan, bomLines, routingSteps: s.routings[fan.code] }, admin, mayApprove);
  assert.equal(ok(setup(lines, true)).boms.length, s.boms.length);
  rejected(setup(lines.map((l, i) => (i === 0 ? { ...l, qtyPer: 0 } : l)), true), /Enter how much/);
  const changed = lines.map((l, i) => (i === 0 ? { ...l, qtyPer: l.qtyPer + 1 } : l));
  const inUse = (state: typeof s) => getLatestBomForItem(fan.code, state.boms)!.lines[0].qtyPer;
  assert.equal(inUse(ok(setup(changed, true))), changed[0].qtyPer);
  const waiting = ok(setup(changed, false));
  assert.equal(inUse(waiting), lines[0].qtyPer);
  assert.equal(waiting.boms.filter((b) => b.status === 'Draft').length, 1);
});

test('a change of a material list goes on from the version that waits for approval', () => {
  const linesOf = (b: { lines: Array<{ childItemCode: string; qtyPer: number; scrapPct: number }> }) => b.lines.map(({ childItemCode, qtyPer, scrapPct }) => ({ childItemCode, qtyPer, scrapPct }));
  const save = (s: ErpPersistentState, code: string, bomLines: ReturnType<typeof linesOf>, mayApprove: boolean, more = {}) =>
    ok(saveFullProductSetup(s, { item: { ...item(s, code), ...more }, bomLines, routingSteps: s.routings[code] || [] }, admin, mayApprove));
  const drafts = (s: ErpPersistentState, code: string) => s.boms.filter((b) => b.parentItemCode === code && b.status === 'Draft');
  const more = (lines: ReturnType<typeof linesOf>, index: number) => lines.map((l, i) => (i === index ? { ...l, qtyPer: l.qtyPer + 1 } : l));

  const seed = createSeededState();
  const FAN = 'FAN-FG-001';
  const inUse = getLatestBomForItem(FAN, seed.boms)!;
  let s = save(seed, FAN, more(linesOf(inUse), 0), false);
  const waiting = getWaitingBom(FAN, s.boms)!;
  assert.deepEqual(drafts(s, FAN), [waiting]);

  // Only the price is new: no second version, and the waiting one is not approved by the way.
  const priced = save(s, FAN, linesOf(waiting), true, { sellingPrice: 1600 });
  assert.equal(item(priced, FAN).sellingPrice, 1600);
  assert.deepEqual(priced.boms, s.boms);

  // The second change keeps the first one, in the same version.
  s = save(s, FAN, more(linesOf(waiting), 1), false);
  assert.deepEqual(drafts(s, FAN).map((b) => b.bomCode), [waiting.bomCode]);
  assert.deepEqual(linesOf(drafts(s, FAN)[0]), more(more(linesOf(inUse), 0), 1));
  assert.deepEqual(drafts(s, FAN)[0].lines.map((l) => [l.recoverablePct, l.rounding]), inUse.lines.map((l) => [l.recoverablePct, l.rounding]));
  assert.equal(getLatestBomForItem(FAN, s.boms)!.bomCode, inUse.bomCode);

  // Whoever may approve puts it in use with the change.
  s = save(s, FAN, more(linesOf(drafts(s, FAN)[0]), 0), true);
  assert.equal(drafts(s, FAN).length, 0);
  assert.equal(getLatestBomForItem(FAN, s.boms)!.bomCode, waiting.bomCode);

  // The first list of a new product waits as well. It can be found and changed.
  const NEW = 'FAN-FG-900';
  s = ok(saveFullProductSetup(seed, { isNew: true, item: { ...item(seed, FAN), code: NEW, name: 'New fan', stockFree: 0 }, bomLines: linesOf(inUse), routingSteps: [] }, admin, false));
  assert.equal(getLatestBomForItem(NEW, s.boms), undefined);
  assert.deepEqual(linesOf(getWaitingBom(NEW, s.boms)!), linesOf(inUse));
  s = save(s, NEW, more(linesOf(inUse), 0), false);
  assert.deepEqual([s.boms.filter((b) => b.parentItemCode === NEW).length, linesOf(getWaitingBom(NEW, s.boms)!)[0].qtyPer], [1, inUse.lines[0].qtyPer + 1]);
});

test('scrap on the line shows, also on an order with inspections from the old app', () => {
  const p = inProduction(100);
  const scrap = (s: ErpPersistentState, rejectedQty: number) => {
    const first = [...s.workOrders.find((w) => w.woNumber === p.wo)!.routing].sort((a, b) => a.seqNo - b.seqNo)[0];
    return ok(recordOperationProgress(s, { woNumber: p.wo, opSeq: first.seqNo, okQty: 10, rejectedQty, reworkQty: 0, operator: 'Op', remarks: 'cut wrong' }, admin));
  };
  const withOld = (s: ErpPersistentState, more: Partial<ErpPersistentState['customerOrders'][number]>): ErpPersistentState =>
    ({ ...s, customerOrders: s.customerOrders.map((o) => (o.orderId === p.id ? { ...o, ...more } : o)) });
  const FAN = 'FAN-FG-001';
  // 20 units were inspected without any lot, and none of them was line scrap.
  assert.equal(prog(scrap(withOld(p.state, { inspectedOutsideLots: { [FAN]: 20 }, inspectedLineScrap: { [FAN]: 0 } }), 3), p.id).processRejectedQty, 3);
  // Upgraded before that was noted: nothing was rejected in an inspection, so nothing can be counted twice.
  assert.equal(prog(scrap(withOld(p.state, { inspectedOutsideLots: { [FAN]: 20 } }), 3), p.id).processRejectedQty, 3);
  // Two of the three are on the inspection report already.
  assert.equal(prog(scrap(withOld(p.state, { inspectedOutsideLots: { [FAN]: 20 }, inspectedLineScrap: { [FAN]: 2 } }), 3), p.id).processRejectedQty, 1);
  // The demo order of the old app: 95 good and 5 scrapped on the line, which the inspection counted as rejected.
  const old = order(createSeededState(), 'ORD-2026-0001');
  assert.deepEqual([old.inspectedOutsideLots, old.inspectedLineScrap], [{ 'MTR-FG-001': 5 }, { 'MTR-FG-001': 5 }]);
});

test('a new product cannot overwrite one that has the same code', () => {
  const s = createSeededState();
  const fan = item(s, 'FAN-FG-001');
  const input = { item: { ...fan, code: ' fan-fg-001', name: 'Another fan', stockFree: 0 }, bomLines: [], routingSteps: [] };
  rejected(saveFullProductSetup(s, { ...input, isNew: true }, admin, true), /FAN-FG-001 already exists/);
  assert.equal(item(ok(saveFullProductSetup(s, input, admin, true)), 'FAN-FG-001').name, 'Another fan');
});

test('removals need a reason, are logged, and stop once there are transactions', () => {
  const { state, id } = newFanOrder(createSeededState(), 40);
  rejected(deleteCustomerOrder(state, id, ' ', admin), /Reason/);
  const gone = ok(deleteCustomerOrder(state, id, 'Entered twice', admin));
  assert.equal(order(gone, id), undefined);
  assert.equal(gone.orderEstimates.some((e) => e.orderId === id), false);
  assert.match(gone.auditLogs[0].details, /40 pcs .*₹60,000\. Entered twice/);
  rejected(deleteCustomerOrder(approve(state, id), id, 'Entered twice', admin), /./);
  rejected(deleteCustomer(state, order(state, id).customerId, 'Not needed', admin), /has orders/);

  const buy = createPurchaseOrder(state, {
    supplierId: state.suppliers[0].id, expectedDelivery: TODAY_ISO, items: [{ itemCode: 'FAN-RM-COP', orderedQty: 10, unitPrice: 745.5 }],
    taxAmount: 0, freightCost: 0, otherExpense: 0, invoiceNo: '', remarks: '',
  }, admin);
  const po = (buy as { id: string }).id;
  rejected(cancelPurchaseOrder(ok(buy), po, '', admin), /Reason/);
  assert.match(ok(cancelPurchaseOrder(ok(buy), po, 'Wrong supplier', admin)).auditLogs[0].details, /Wrong supplier/);
});

test('every profit equals the revenue and the cost shown next to it', () => {
  const s = createSeededState();
  assert.ok(s.customerOrders.length > 0);
  const made = newFanOrder(s, 100);
  for (const o of made.state.customerOrders) {
    const b = calculateOrderCostBreakdown(o, made.state);
    assert.ok(Math.abs(b.profitRevenue - b.profitCost - b.netProfit) < 0.011, `${o.orderId}: ${b.profitRevenue} - ${b.profitCost} is not ${b.netProfit}`);
    assert.equal(b.profitRevenue, b.isRealised ? b.realizedRevenue : b.netOrderRevenue);
  }
});

test('goods sent before the order is finished carry only their own cost', () => {
  let { state: s, id, wo } = inProduction(100);
  for (const m of getMaterialPositions(s, order(s, id))) if (m.balanceToIssue > 0) s = ok(issueMaterial(s, { woNumber: wo, itemCode: m.itemCode, qty: m.balanceToIssue }, admin));
  s = runAllOps(s, wo, 60);
  s = ok(qc(s, id, wo, 60));
  s = ok(pack(s, id, 50));
  s = ok(ship(s, id, 35));
  const part = calculateOrderCostBreakdown(order(s, id), s);
  const wholeMaterial = part.directMaterialCost + part.wastageCost;
  assert.ok(Math.abs(part.unusedMaterialCost - wholeMaterial * 0.4) < wholeMaterial * 0.03, `unused ${part.unusedMaterialCost} of ${wholeMaterial}`);
  const madeCost = part.totalActualOrderCost - part.unusedMaterialCost;
  assert.ok(Math.abs(part.costPerAcceptedUnit - madeCost / 60) < 0.01);
  assert.equal(part.costOfDispatched, Math.round(((madeCost - part.deliveryCost) * (35 / 60) + part.deliveryCost) * 100) / 100);
  assert.ok(part.netProfit > 0);
  s = runAllOps(s, wo, 40);
  s = ok(qc(s, id, wo, 40));
  s = ok(pack(s, id, 50));
  s = ok(ship(s, id, 65));
  const whole = calculateOrderCostBreakdown(order(s, id), s);
  assert.equal(whole.unusedMaterialCost, 0);
  assert.equal(whole.costOfDispatched, whole.totalActualOrderCost);
});

test('a cancelled order has no expected profit, only the money already spent', () => {
  const made = newFanOrder(createSeededState(), 100);
  let s = ok(addOrderExpense(made.state, { orderId: made.id, category: 'Tooling', description: 'Sample die', amount: 750, date: TODAY_ISO, vendorOrEmployee: '', paymentStatus: 'Paid', documentRef: '' }, admin));
  s = ok(cancelOrder(s, made.id, 'Customer withdrew', admin));
  const b = calculateOrderCostBreakdown(order(s, made.id), s);
  assert.equal(b.profitRevenue, 0);
  assert.equal(b.totalActualOrderCost, 750);
  assert.equal(b.netProfit, -750);
});

test('full journey: customer to closed order, with purchase of the shortage', () => {
  let s = createSeededState();
  const cust = saveCustomer(s, { name: 'Nova Traders', contactPerson: 'A', phone: '98250 11223', email: '', address: 'Pune' }, admin);
  s = ok(cust);
  const made = newFanOrder(s, 1000);
  s = made.state;
  const id = made.id;
  s = ok(saveOrderEstimate(s, { ...est(s, id), status: 'Awaiting Approval' }, '', admin));
  rejected(approveOrderEstimate(s, id, admin), /checklist/);
  s = ok(saveOrderEstimate(s, { ...est(s, id), status: 'Awaiting Approval', checklist: allChecked() }, '', admin));
  s = ok(approveOrderEstimate(s, id, admin));
  rejected(saveOrderEstimate(s, est(s, id), 'x', admin), /locked/);
  s = ok(requestShortages(s, id, admin));
  const pr = s.purchaseRequisitions[0];
  const po = createPurchaseOrder(s, { supplierId: s.suppliers[0].id, expectedDelivery: TODAY_ISO, items: [{ itemCode: pr.itemCode, orderedQty: pr.requestedQty, unitPrice: 750 }], taxAmount: 0, freightCost: 0, otherExpense: 0, invoiceNo: '', remarks: '', fromPrId: pr.id }, admin);
  s = ok(po);
  const grn = { poId: (po as { id: string }).id, itemCode: pr.itemCode, receivedQty: 60.5, acceptedQty: 60.5, rejectedQty: 0, remarks: '' };
  rejected(receivePurchaseOrderItem(s, { ...grn, receivedQty: 61, acceptedQty: 61 }, admin), /Only 60.5/);
  s = ok(receivePurchaseOrderItem(s, grn, admin));
  rejected(receivePurchaseOrderItem(s, grn, admin), /already received/);
  assert.equal(mat(s, id, 'FAN-RM-COP').reservedQty, 360.5);
  s = ok(releaseOrderToProduction(s, id, {}, admin));
  const wo = order(s, id).linkedWoNumbers[0];
  for (const m of getMaterialPositions(s, order(s, id))) {
    s = ok(issueMaterial(s, { woNumber: wo, itemCode: m.itemCode, qty: m.balanceToIssue }, admin));
    s = ok(logMaterialUsage(s, { woNumber: wo, itemCode: m.itemCode, usedQty: m.plannedNetQty, wastageQty: m.plannedWastageQty, reason: 'Cutting Loss', remarks: '' }, admin));
  }
  s = runAllOps(s, wo, 1000);
  s = ok(qc(s, id, wo, 1000));
  s = ok(pack(s, id, 1000));
  s = ok(ship(s, id, 1000));
  rejected(closeOrder(s, id, '', admin), /./);
  s = ok(confirmDelivery(s, s.dispatchRecords[0].dispatchId, 1000, 'Store', 'POD', admin));
  assert.equal(order(s, id).status, 'Delivered');
  s = ok(addOrderPayment(s, id, { amount: 1500000, method: 'NEFT', reference: 'U1', type: 'Final', date: TODAY_ISO }, admin));
  s = ok(closeOrder(s, id, 'Done', admin));
  assert.equal(order(s, id).status, 'Closed');
  const b = calculateOrderCostBreakdown(order(s, id), s);
  assert.equal(b.balanceReceivable, 0);
  assert.ok(b.netProfit > 0);
  rejected(ship(s, id, 1), /closed/);
  // The ledger explains every stock figure touched here.
  for (const code of ['FAN-RM-COP', 'FAN-FG-001', 'FAN-PK-BOX']) {
    const last = s.inventoryTransactions.find((t) => t.itemCode === code)!;
    assert.equal(last.afterQty, item(s, code).stockFree);
  }
});
