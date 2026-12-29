import {
  BomMaster,
  ErpPersistentState,
  GoodsReceipt,
  InventoryTxnType,
  ItemMaster,
  OperationDef,
  PurchaseOrder,
  PurchaseRequisition,
  QcTemplate,
  RoutingStep,
  Supplier,
} from '../types/erp';
import { formatRate } from '../data/initialErpData';
import { round2 } from '../utils/costingEngine';
import { canDeleteInventoryItem, nowTimestampLabel } from '../utils/erpTransactions';
import { getLatestBomForItem, getWaitingBom, roundByUom } from '../utils/lotEngine';
import { getMaterialPositions, getOrderEstimate } from '../utils/orderProgress';
import { addDays, TODAY_ISO } from '../utils/today';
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
  num,
  refreshOrder,
  requireNonNegative,
  requireQty,
  requireText,
  yearlyId,
} from './core';
import { reserveForOrder } from './estimates';

export interface InventoryOpInput {
  type: InventoryTxnType;
  itemCode: string;
  qty: number; // may be negative for a Stock Adjustment
  unitCost?: number;
  warehouse?: string;
  referenceId?: string;
  orderId?: string;
  remarks: string;
}

/** Reserved stock that belongs to no order (made by hand on the inventory screen). */
export function manualReservedQty(state: ErpPersistentState, itemCode: string): number {
  const item = state.items.find((i) => i.code === itemCode);
  const byPlans = state.orderEstimates.reduce((s, e) => s + (e.reservedMap?.[itemCode] || 0), 0);
  const byFg = state.customerOrders.reduce((s, o) => s + (o.fgReserved?.[itemCode] || 0), 0);
  return Math.max(0, Number(((item?.reservedStock || 0) - byPlans - byFg).toFixed(3)));
}

const MANUAL_TYPES: InventoryTxnType[] = [
  'Opening Balance', 'Stock In', 'Stock Out', 'Stock Adjustment', 'Stock Transfer',
  'Stock Reservation', 'Stock Release', 'Scrap Entry', 'Reconciliation',
];

export function recordInventoryOp(state: ErpPersistentState, input: InventoryOpInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const item = findItem(state, input.itemCode);
    if (!MANUAL_TYPES.includes(input.type)) {
      fail(`"${input.type}" is posted by its own screen (production, purchase or dispatch), not by hand.`);
    }
    const signed = input.type === 'Stock Adjustment' || input.type === 'Reconciliation';
    // A reconciliation carries the counted stock; the ledger gets the difference.
    const entered =
      input.type === 'Reconciliation' ? roundByUom(requireNonNegative(input.qty, 'Counted stock') - item.stockFree, item.uom) : Number(input.qty);
    if (input.type === 'Reconciliation' && entered === 0) fail(`The counted stock equals the book stock of ${item.name}.`);
    const sign = signed && entered < 0 ? -1 : 1;
    const qty = requireQty(Math.abs(entered), item.uom);
    if (signed) requireText(input.remarks, 'Reason for the adjustment');
    const out = input.type === 'Stock Out' || input.type === 'Scrap Entry';
    const reserveOnly = input.type === 'Stock Reservation' || input.type === 'Stock Release';
    if (input.type === 'Stock Release' && qty > manualReservedQty(state, item.code) + 0.0005) {
      fail(`Only ${manualReservedQty(state, item.code)} ${item.uom} is reserved by hand. Stock reserved for orders is released from the order.`);
    }
    if (input.type === 'Stock Transfer') requireText(input.warehouse, 'Destination warehouse');
    let next = moveStock(state, {
      type: input.type,
      itemCode: item.code,
      qtyDelta: reserveOnly || input.type === 'Stock Transfer' ? 0 : out ? -qty : sign * qty,
      reserveDelta: input.type === 'Stock Reservation' ? qty : input.type === 'Stock Release' ? -qty : undefined,
      unitCost: input.unitCost,
      warehouse: input.warehouse,
      referenceType: input.orderId ? 'Order' : 'Manual',
      referenceId: input.referenceId || input.type,
      orderId: input.orderId,
      performedBy: actor.name,
      remarks: input.remarks || input.type,
    });
    next = audit(next, actor, input.type.toUpperCase().replace(/\s+/g, '_'), 'InventoryItem', item.code, `${input.type}: ${sign * qty} ${item.uom} (${input.remarks || '-'})`);
    return { state: next, message: `Saved for ${item.name}: ${input.type.toLowerCase()} of ${figure(qty)} ${item.uom}.` };
  });
}

export function deleteInventoryItem(state: ErpPersistentState, itemCode: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const check = canDeleteInventoryItem(itemCode, state);
    if (!check.ok) fail(check.reason || 'Item has history and cannot be deleted.');
    const next = { ...state, items: state.items.filter((i) => i.code !== itemCode) };
    return { state: audit(next, actor, 'DELETE', 'InventoryItem', itemCode, 'Deleted unused item.'), message: `Deleted ${findItem(state, itemCode).name} (${itemCode}).` };
  });
}

// === ITEM / BOM / ROUTING MASTERS ===

export type ItemInput = Omit<ItemMaster, 'dataSource'> & { dataSource?: 'seeded' | 'user' };

/** Saves an item. Stock never changes silently: a different quantity is posted to the stock ledger. */
function putItem(state: ErpPersistentState, input: ItemInput, actor: Actor): { state: ErpPersistentState; code: string } {
  const name = requireText(input.name, 'Item name');
  let code = input.code.trim().toUpperCase();
  let seq = state.counters.itemSeq;
  if (!code) {
    const prefix = input.type === 'raw' ? 'SKP-RM' : input.type === 'part' ? 'SKP-PRT' : 'SKP-ITM';
    do {
      seq += 1;
      code = `${prefix}-${String(seq).padStart(5, '0')}`;
    } while (state.items.some((i) => i.code === code));
  }
  const old = state.items.find((i) => i.code === code);
  const used = old && (state.inventoryTransactions.some((t) => t.itemCode === code) || state.materialIssues.some((m) => m.itemCode === code));
  if (old && used && old.uom !== input.uom) fail(`${code} already has transactions, so its unit cannot change from ${old.uom}.`);
  const rate = requireNonNegative(input.unitRate, 'Unit rate');
  const wantedStock = roundByUom(requireNonNegative(input.stockFree, 'Stock'), input.uom);
  const rec: ItemMaster = {
    ...old,
    ...input,
    code,
    name,
    unitRate: rate,
    avgCost: old ? (old.unitRate === rate ? old.avgCost ?? rate : rate) : rate,
    sellingPrice: requireNonNegative(input.sellingPrice, 'Selling price'),
    minStock: roundByUom(requireNonNegative(input.minStock, 'Minimum stock'), input.uom),
    stockFree: old ? old.stockFree : 0,
    reservedStock: old?.reservedStock || 0,
    openingStock: old ? old.openingStock : wantedStock,
    category:
      input.category ||
      (old?.type === input.type ? old.category : undefined) ||
      (input.type === 'finished' ? 'Finished Goods' : input.type === 'part' ? 'Semi-Finished Goods' : 'Raw Materials'),
    dataSource: 'user',
  };
  let next: ErpPersistentState = {
    ...state,
    counters: { ...state.counters, itemSeq: seq },
    items: old ? state.items.map((i) => (i.code === code ? rec : i)) : [rec, ...state.items],
  };
  const delta = roundByUom(wantedStock - rec.stockFree, input.uom);
  if (delta !== 0) {
    next = moveStock(next, {
      type: old ? 'Stock Adjustment' : 'Opening Balance',
      itemCode: code,
      qtyDelta: delta,
      unitCost: rec.avgCost,
      referenceType: 'Manual',
      referenceId: old ? 'ITEM-EDIT' : 'OPENING',
      performedBy: actor.name,
      remarks: old ? 'Stock corrected on the item master' : 'Opening stock',
    });
  }
  next = audit(next, actor, old ? 'UPDATE' : 'CREATE', 'Item', code, `${old ? 'Updated' : 'Created'} ${name}.`);
  return { state: next, code };
}

export function upsertItem(state: ErpPersistentState, input: ItemInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const res = putItem(state, input, actor);
    return { state: res.state, id: res.code, message: `Saved ${res.code} (${input.name.trim()}).` };
  });
}

function validateBom(state: ErpPersistentState, bom: BomMaster): void {
  const parent = findItem(state, bom.parentItemCode);
  if (bom.lines.length === 0) fail('Add at least one material.');
  const seen = new Set<string>();
  for (const l of bom.lines) {
    const child = findItem(state, l.childItemCode);
    if (child.code === parent.code) fail(`${parent.name} cannot contain itself.`);
    if (seen.has(child.code)) fail(`${child.name} is in the material list twice.`);
    seen.add(child.code);
    if (!(Number(l.qtyPer) > 0)) fail(`Quantity of ${child.name} must be greater than zero.`);
    if (!(Number(l.scrapPct) >= 0 && Number(l.scrapPct) <= 100)) fail(`Wastage of ${child.name} must be between 0 and 100%.`);
    if (!((l.recoverablePct || 0) >= 0 && (l.recoverablePct || 0) <= 100)) fail(`Recoverable share of ${child.name} must be between 0 and 100%.`);
    for (const alt of l.alternativeItemCodes || []) {
      if (findItem(state, alt).uom !== child.uom) fail(`Alternative ${alt} has a different unit than ${child.name}.`);
    }
  }
  if (bom.effectiveTo && bom.effectiveTo < bom.effectiveFrom) fail('The end date is before the start date.');
  // A material may not lead back to the product through its own BOM.
  const stack = [...seen];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const code = stack.pop()!;
    if (code === parent.code) fail(`This material list would make ${parent.name} a part of itself.`);
    if (visited.has(code)) continue;
    visited.add(code);
    state.boms
      .filter((b) => b.parentItemCode === code && b.status !== 'Obsolete')
      .forEach((b) => b.lines.forEach((l) => stack.push(l.childItemCode)));
  }
}

function nextBomVersion(state: ErpPersistentState, parent: string): { version: string; bomCode: string } {
  let n = state.boms.filter((b) => b.parentItemCode === parent).length + 1;
  const tag = parent.replace(/[^A-Z0-9-]/gi, '');
  while (state.boms.some((b) => b.bomCode === `BOM-${tag}-R${String(n).padStart(2, '0')}`)) n += 1;
  return { version: `R${String(n).padStart(2, '0')}`, bomCode: `BOM-${tag}-R${String(n).padStart(2, '0')}` };
}

function bomIsApproved(b: BomMaster): boolean {
  return b.status === undefined || b.status === 'Approved';
}

function markBomApproved(state: ErpPersistentState, bomCode: string, actor: Actor): ErpPersistentState {
  const target = state.boms.find((b) => b.bomCode === bomCode) || fail(`BOM ${bomCode} not found.`);
  validateBom(state, target);
  const from = target.effectiveFrom || TODAY_ISO;
  return {
    ...state,
    boms: state.boms.map((b) => {
      if (b.bomCode === bomCode) {
        return { ...b, status: 'Approved', effectiveFrom: from, approvedBy: actor.name, approvedAt: nowTimestampLabel() };
      }
      // The version of this variant in force until now ends the day before; a later one is left alone.
      if (b.parentItemCode === target.parentItemCode && (b.variant || '') === (target.variant || '') && bomIsApproved(b) && b.effectiveFrom <= from && (!b.effectiveTo || b.effectiveTo >= from)) {
        return b.effectiveFrom === from ? { ...b, status: 'Obsolete', effectiveTo: from } : { ...b, effectiveTo: addDays(from, -1) };
      }
      return b;
    }),
  };
}

export function saveBomMaster(state: ErpPersistentState, bom: BomMaster, actor: Actor): ActionOutcome {
  return attempt(() => {
    validateBom(state, bom);
    const existing = state.boms.find((b) => b.bomCode === bom.bomCode);
    let rec: BomMaster;
    let message: string;
    if (existing && !bomIsApproved(existing)) {
      if (existing.status === 'Obsolete') fail(`Version ${existing.version} is replaced already. Create a new version instead.`);
      rec = { ...bom, status: 'Draft', approvedBy: undefined, approvedAt: undefined };
      message = `Saved version ${rec.version}. It waits for approval.`;
    } else {
      // An approved version is never overwritten: orders may already depend on it.
      const ids = existing || !bom.bomCode.trim() ? nextBomVersion(state, bom.parentItemCode) : { bomCode: bom.bomCode.trim(), version: bom.version || 'R01' };
      rec = {
        ...bom,
        ...ids,
        status: 'Draft',
        approvedBy: undefined,
        approvedAt: undefined,
        effectiveFrom: existing || !bom.effectiveFrom ? TODAY_ISO : bom.effectiveFrom,
        effectiveTo: existing ? undefined : bom.effectiveTo,
        revisionNote: bom.revisionNote || (existing ? `Based on ${existing.bomCode}` : undefined),
      };
      message = `Saved version ${rec.version}. It waits for approval.`;
    }
    const inList = state.boms.some((b) => b.bomCode === rec.bomCode);
    const next = {
      ...state,
      counters: { ...state.counters, bomSeq: inList ? state.counters.bomSeq : state.counters.bomSeq + 1 },
      boms: inList ? state.boms.map((b) => (b.bomCode === rec.bomCode ? rec : b)) : [rec, ...state.boms],
    };
    return { state: audit(next, actor, 'BOM_SAVE', 'BOM', rec.bomCode, `${rec.lines.length} materials for ${rec.parentItemCode}.`), id: rec.bomCode, message };
  });
}

export function approveBom(state: ErpPersistentState, bomCode: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const bom = state.boms.find((b) => b.bomCode === bomCode) || fail(`BOM ${bomCode} not found.`);
    if (bom.status !== 'Draft') fail('Only a new version that waits for approval can be approved.');
    const next = markBomApproved(state, bomCode, actor);
    return { state: audit(next, actor, 'BOM_APPROVE', 'BOM', bomCode, `Approved ${bom.version} for ${bom.parentItemCode}.`), message: `Version ${bom.version} is approved. New orders will use it.` };
  });
}

function checkRouting(steps: RoutingStep[]): RoutingStep[] {
  const seen = new Set<number>();
  return [...steps]
    .sort((a, b) => a.seqNo - b.seqNo)
    .map((s) => {
      if (!(s.seqNo > 0 && s.seqNo < 9999)) fail('Operation sequence must be between 1 and 9998.');
      if (seen.has(s.seqNo)) fail(`Operation sequence ${s.seqNo} is used twice.`);
      seen.add(s.seqNo);
      return {
        ...s,
        opName: requireText(s.opName, 'Operation name'),
        cycleTimePerPcSec: requireNonNegative(s.cycleTimePerPcSec, `Cycle time of ${s.opName}`),
        setupTimeMin: requireNonNegative(s.setupTimeMin, `Setup time of ${s.opName}`),
        manpowerCount: Math.max(1, num(s.manpowerCount) || 1),
        labourRatePerHr: requireNonNegative(s.labourRatePerHr ?? 180, `Labour rate of ${s.opName}`),
      };
    });
}

export function saveItemRouting(state: ErpPersistentState, itemCode: string, steps: RoutingStep[], actor: Actor): ActionOutcome {
  return attempt(() => {
    findItem(state, itemCode);
    const next = { ...state, routings: { ...state.routings, [itemCode]: checkRouting(steps) } };
    return { state: audit(next, actor, 'ROUTING_SAVE', 'Routing', itemCode, `${steps.length} operations.`), message: `Saved the operations of ${findItem(state, itemCode).name}.` };
  });
}

export function saveOperationsList(state: ErpPersistentState, ops: OperationDef[], actor: Actor): ActionOutcome {
  return attempt(() => {
    if (ops.length === 0) fail('Keep at least one operation.');
    const codes = new Set<string>();
    for (const op of ops) {
      const code = requireText(op.opCode, 'Operation code');
      requireText(op.name, `Name of ${code}`);
      if (codes.has(code)) fail(`Operation code "${code}" is used twice.`);
      codes.add(code);
    }
    const next = { ...state, operations: ops.map((op) => ({ ...op })) };
    return { state: audit(next, actor, 'OPERATIONS_SAVE', 'Operations', 'MASTER', `${ops.length} operations.`), message: 'Saved the list of operations.' };
  });
}

export interface SaveProductSetupInput {
  /** Set for a new product, so that a code already in use is refused and not overwritten. */
  isNew?: boolean;
  item: Omit<ItemMaster, 'dataSource'>;
  bomLines: Array<{ childItemCode: string; qtyPer: number; scrapPct: number }>;
  routingSteps: RoutingStep[];
}

export function saveFullProductSetup(
  state: ErpPersistentState,
  input: SaveProductSetupInput,
  actor: Actor,
  mayApproveBom: boolean
): ActionOutcome {
  return attempt(() => {
    const code = input.item.code.trim().toUpperCase();
    if (input.isNew && state.items.some((i) => i.code === code)) {
      fail(`Product code ${code} already exists. Use another code, or open that product to change it.`);
    }
    const saved = putItem(state, input.item, actor);
    let next = saved.state;
    let note = '';
    const lines = input.bomLines.filter((l) => l.childItemCode);
    for (const l of lines) if (!(Number(l.qtyPer) > 0)) fail(`Enter how much ${findItem(state, l.childItemCode).name} is needed.`);
    if (lines.length > 0) {
      const waiting = getWaitingBom(saved.code, state.boms);
      const current = waiting || getLatestBomForItem(saved.code, state.boms);
      const same =
        current &&
        current.lines.length === lines.length &&
        lines.every((l) => current.lines.some((c) => c.childItemCode === l.childItemCode && c.qtyPer === Number(l.qtyPer) && c.scrapPct === Number(l.scrapPct || 0)));
      if (!same) {
        // A version that waits for approval is changed itself. One that was approved never is.
        const ids = waiting || nextBomVersion(state, saved.code);
        const bom: BomMaster = {
          ...(waiting || { parentItemCode: saved.code, variant: current?.variant, effectiveFrom: TODAY_ISO, revisionNote: 'Saved from product setup' }),
          bomCode: ids.bomCode,
          version: ids.version,
          status: 'Draft',
          lines: lines.map((l, i) => ({
            ...(current?.lines.find((c) => c.childItemCode === l.childItemCode) || {}),
            id: `BL-${ids.bomCode}-${i + 1}`,
            childItemCode: l.childItemCode,
            qtyPer: Number(l.qtyPer),
            scrapPct: num(l.scrapPct),
          })),
        };
        next = waiting
          ? { ...next, boms: next.boms.map((b) => (b.bomCode === bom.bomCode ? bom : b)) }
          : { ...next, counters: { ...next.counters, bomSeq: next.counters.bomSeq + 1 }, boms: [bom, ...next.boms] };
        validateBom(next, bom);
        if (mayApproveBom) next = markBomApproved(next, bom.bomCode, actor);
        note = mayApproveBom ? ` Material list ${ids.version} is now in use.` : ` Material list ${ids.version} waits for approval.`;
      }
    }
    if (input.routingSteps.length > 0) {
      next = {
        ...next,
        routings: {
          ...next.routings,
          [saved.code]: checkRouting(input.routingSteps.map((s, i) => ({ ...s, seqNo: s.seqNo || (i + 1) * 10 }))),
        },
      };
    }
    return { state: next, id: saved.code, message: `Saved ${input.item.name.trim()} (${saved.code}).${note}` };
  });
}

export function saveQcTemplate(state: ErpPersistentState, tpl: Omit<QcTemplate, 'id'> & { id?: string }, actor: Actor): ActionOutcome {
  return attempt(() => {
    const name = requireText(tpl.name, 'Name of the check list');
    if (tpl.params.length === 0) fail('Add at least one check.');
    for (const p of tpl.params) {
      requireText(p.parameter, 'Name of the check');
      if (p.min !== undefined && p.max !== undefined && p.min > p.max) fail(`${p.parameter}: the minimum is above the maximum.`);
    }
    let n = state.qcTemplates.length + 1;
    while (state.qcTemplates.some((t) => t.id === `QCT-${String(n).padStart(3, '0')}`)) n += 1;
    const id = tpl.id || `QCT-${String(n).padStart(3, '0')}`;
    const rec: QcTemplate = { ...tpl, id, name };
    const exists = state.qcTemplates.some((t) => t.id === id);
    const next = { ...state, qcTemplates: exists ? state.qcTemplates.map((t) => (t.id === id ? rec : t)) : [...state.qcTemplates, rec] };
    return { state: audit(next, actor, 'QC_TEMPLATE', 'QcTemplate', id, name), id, message: `Saved the check list "${name}".` };
  });
}

// === PROCUREMENT ===

export function upsertSupplier(state: ErpPersistentState, supplier: Omit<Supplier, 'id'> & { id?: string }, actor: Actor): ActionOutcome {
  return attempt(() => {
    const name = requireText(supplier.name, 'Supplier name');
    if (state.suppliers.some((x) => x.id !== supplier.id && x.name.trim().toLowerCase() === name.toLowerCase())) {
      fail(`Supplier "${name}" already exists.`);
    }
    let seq = state.counters.supplierSeq || 0;
    let id = supplier.id || '';
    if (!supplier.id) {
      do {
        seq += 1;
        id = `SUP-${String(seq).padStart(3, '0')}`;
      } while (state.suppliers.some((s) => s.id === id));
    }
    const rec: Supplier = { ...supplier, id, name };
    const oldName = state.suppliers.find((s) => s.id === id)?.name;
    const next = {
      ...state,
      // Items carry the name of their usual supplier.
      items: oldName && oldName !== name ? state.items.map((i) => (i.supplier === oldName ? { ...i, supplier: name } : i)) : state.items,
      counters: { ...state.counters, supplierSeq: seq },
      suppliers: supplier.id ? state.suppliers.map((s) => (s.id === id ? rec : s)) : [rec, ...state.suppliers],
    };
    return { state: audit(next, actor, supplier.id ? 'UPDATE' : 'CREATE', 'Supplier', id, name), id, message: `Saved supplier ${name}.` };
  });
}

function addRequisition(
  state: ErpPersistentState,
  input: { orderId?: string; itemCode: string; requestedQty: number; remarks: string },
  actor: Actor
): { state: ErpPersistentState; id: string } {
  const item = findItem(state, input.itemCode);
  if (input.orderId) findOrder(state, input.orderId);
  const seq = (state.counters.prSeq || 0) + 1;
  const id = yearlyId('PR', seq);
  const pr: PurchaseRequisition = {
    id,
    createdAt: TODAY_ISO,
    orderId: input.orderId || undefined,
    itemCode: item.code,
    uom: item.uom,
    requestedQty: requireQty(input.requestedQty, item.uom),
    estimatedUnitCost: item.avgCost || item.unitRate,
    status: 'Open',
    requestedBy: actor.name,
    remarks: input.remarks,
  };
  const next = { ...state, counters: { ...state.counters, prSeq: seq }, purchaseRequisitions: [pr, ...state.purchaseRequisitions] };
  return { state: audit(next, actor, 'CREATE', 'PurchaseRequisition', id, `Requested ${pr.requestedQty} ${pr.uom} of ${item.code}.`), id };
}

export function createPurchaseRequisition(
  state: ErpPersistentState,
  input: { orderId?: string; itemCode: string; requestedQty: number; remarks: string },
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const res = addRequisition(state, input, actor);
    return { ...res, orderId: input.orderId, message: `Created requisition ${res.id} for ${findItem(state, input.itemCode).name}.` };
  });
}

/** One requisition per short material, leaving out what is already requested or on order. */
export function requestShortages(state: ErpPersistentState, orderId: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    if (['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(order.status)) fail(`${orderId} needs no more material.`);
    const short = getMaterialPositions(state, order)
      .map((m) => ({ ...m, need: Number((m.shortageQty - m.onOrderQty).toFixed(3)) }))
      .filter((m) => m.need > 0);
    if (short.length === 0) fail('Nothing to buy: every shortage is already covered.');
    let next = state;
    for (const m of short) {
      next = addRequisition(next, { orderId, itemCode: m.itemCode, requestedQty: m.need, remarks: `Shortage for ${orderId}` }, actor).state;
    }
    return { state: next, orderId, message: `Created ${short.length} purchase ${short.length === 1 ? 'requisition' : 'requisitions'} for ${orderId}.` };
  });
}

export function cancelPurchaseRequisition(state: ErpPersistentState, prId: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const pr = state.purchaseRequisitions.find((p) => p.id === prId) || fail(`${prId} not found.`);
    if (pr.status !== 'Open') fail(`${prId} is already ${pr.status.toLowerCase()}.`);
    const next = { ...state, purchaseRequisitions: state.purchaseRequisitions.map((p) => (p.id === prId ? { ...p, status: 'Cancelled' as const } : p)) };
    return { state: audit(next, actor, 'CANCEL', 'PurchaseRequisition', prId, 'Cancelled.'), message: `${prId} cancelled.` };
  });
}

export interface CreatePoInput {
  supplierId: string;
  orderId?: string;
  expectedDelivery: string;
  items: Array<{ itemCode: string; orderedQty: number; unitPrice: number }>;
  taxAmount: number;
  freightCost: number;
  otherExpense: number;
  invoiceNo: string;
  remarks: string;
  fromPrId?: string;
}

export function createPurchaseOrder(state: ErpPersistentState, input: CreatePoInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const supplier = state.suppliers.find((s) => s.id === input.supplierId) || fail('Select a supplier.');
    if (input.items.length === 0) fail('Add at least one item.');
    const pr = input.fromPrId ? state.purchaseRequisitions.find((p) => p.id === input.fromPrId) || fail(`${input.fromPrId} not found.`) : undefined;
    if (pr && pr.status !== 'Open') fail(`${pr.id} is already ${pr.status.toLowerCase()}.`);
    const orderId = input.orderId || pr?.orderId || undefined;
    if (orderId) findOrder(state, orderId);
    const items = input.items.map((l) => {
      const it = findItem(state, l.itemCode);
      return {
        itemCode: it.code,
        uom: it.uom,
        orderedQty: requireQty(l.orderedQty, it.uom, `Quantity of ${it.name}`),
        receivedQty: 0,
        rejectedQty: 0,
        unitPrice: requireNonNegative(l.unitPrice, `Price of ${it.name}`),
      };
    });
    if (new Set(items.map((i) => i.itemCode)).size !== items.length) fail('Use one line per item.');
    const seq = (state.counters.poSeq || 0) + 1;
    const poId = yearlyId('PO', seq);
    const subtotal = round2(items.reduce((s, l) => s + l.orderedQty * l.unitPrice, 0));
    const tax = round2(requireNonNegative(input.taxAmount, 'Tax'));
    const freight = round2(requireNonNegative(input.freightCost, 'Freight'));
    const other = round2(requireNonNegative(input.otherExpense, 'Other expense'));
    const po: PurchaseOrder = {
      poId,
      supplierId: supplier.id,
      supplierName: supplier.name,
      orderId,
      orderDate: TODAY_ISO,
      expectedDelivery: input.expectedDelivery || TODAY_ISO,
      items,
      subtotal,
      taxAmount: tax,
      freightCost: freight,
      otherExpense: other,
      totalAmount: round2(subtotal + tax + freight + other),
      invoiceNo: input.invoiceNo,
      paymentStatus: 'Unpaid',
      status: 'Ordered',
      createdBy: actor.name,
      remarks: input.remarks,
    };
    const next = {
      ...state,
      counters: { ...state.counters, poSeq: seq },
      purchaseOrders: [po, ...state.purchaseOrders],
      purchaseRequisitions: pr
        ? state.purchaseRequisitions.map((p) => (p.id === pr.id ? { ...p, status: 'Converted to PO' as const } : p))
        : state.purchaseRequisitions,
    };
    return { state: audit(next, actor, 'CREATE', 'PurchaseOrder', poId, `${supplier.name}: ${formatRate(po.totalAmount)}.`), id: poId, orderId: po.orderId, message: `Created purchase order ${poId}.` };
  });
}

export function cancelPurchaseOrder(state: ErpPersistentState, poId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const po = state.purchaseOrders.find((p) => p.poId === poId) || fail(`${poId} not found.`);
    const reason = requireText(reasonText, 'Reason');
    if (po.status !== 'Ordered' && po.status !== 'Draft') fail(`${poId} is ${po.status.toLowerCase()} and cannot be cancelled.`);
    const next = { ...state, purchaseOrders: state.purchaseOrders.map((p) => (p.poId === poId ? { ...p, status: 'Cancelled' as const } : p)) };
    return { state: audit(next, actor, 'CANCEL', 'PurchaseOrder', poId, `Cancelled before receipt. ${reason}`), message: `${poId} cancelled.` };
  });
}

export interface ReceiveGrnInput {
  poId: string;
  itemCode: string;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  remarks: string;
}

export function receivePurchaseOrderItem(state: ErpPersistentState, input: ReceiveGrnInput, actor: Actor): ActionOutcome {
  return attempt(() => {
    const po = state.purchaseOrders.find((p) => p.poId === input.poId) || fail('Purchase order not found.');
    if (po.status === 'Cancelled' || po.status === 'Received') fail(`${po.poId} is already ${po.status.toLowerCase()}.`);
    const line = po.items.find((l) => l.itemCode === input.itemCode) || fail('Item is not on this purchase order.');
    const received = requireQty(input.receivedQty, line.uom, 'Received quantity');
    const accepted = roundByUom(requireNonNegative(input.acceptedQty, 'Accepted quantity'), line.uom);
    const rejected = roundByUom(requireNonNegative(input.rejectedQty, 'Rejected quantity'), line.uom);
    if (Math.abs(accepted + rejected - received) > 0.0005) fail('Accepted + rejected must equal the received quantity.');
    const open = roundByUom(line.orderedQty - line.receivedQty, line.uom);
    if (accepted > open + 0.0005) fail(`Only ${figure(open)} ${line.uom} of ${findItem(state, line.itemCode).name} is still open on ${po.poId}.`);

    const seq = (state.counters.grnSeq || 0) + 1;
    const grnId = yearlyId('GRN', seq);
    let next: ErpPersistentState = { ...state, counters: { ...state.counters, grnSeq: seq } };
    if (accepted > 0) {
      next = moveStock(next, {
        type: 'Purchase Receipt', itemCode: line.itemCode, qtyDelta: accepted, unitCost: line.unitPrice, referenceType: 'GRN',
        referenceId: grnId, orderId: po.orderId, performedBy: actor.name, remarks: `Received against ${po.poId} (${rejected} rejected)`,
      });
    }
    const grn: GoodsReceipt = {
      grnId, poId: po.poId, orderId: po.orderId, receiptDate: TODAY_ISO, itemCode: line.itemCode, uom: line.uom,
      receivedQty: received, acceptedQty: accepted, rejectedQty: rejected, effectiveUnitCost: line.unitPrice, receivedBy: actor.name, remarks: input.remarks,
    };
    next = {
      ...next,
      goodsReceipts: [grn, ...next.goodsReceipts],
      purchaseOrders: next.purchaseOrders.map((p) => {
        if (p.poId !== po.poId) return p;
        const items = p.items.map((l) =>
          l.itemCode === line.itemCode
            ? { ...l, receivedQty: roundByUom(l.receivedQty + accepted, l.uom), rejectedQty: roundByUom(l.rejectedQty + rejected, l.uom) }
            : l
        );
        return { ...p, items, status: items.every((l) => l.receivedQty >= l.orderedQty - 0.0005) ? 'Received' : 'Partially Received' };
      }),
    };
    // Material bought for an approved order is held for that order at once.
    if (po.orderId && getOrderEstimate(next, po.orderId)?.status === 'Approved') {
      const order = findOrder(next, po.orderId);
      if (!['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(order.status)) next = reserveForOrder(next, po.orderId, actor);
    }
    next = refreshOrder(next, po.orderId, actor, `Material received on ${grnId}.`);
    return { state: audit(next, actor, 'GOODS_RECEIPT', 'GRN', grnId, `+${accepted} ${line.uom} of ${line.itemCode}.`), id: grnId, orderId: po.orderId, message: `Receipt ${grnId} posted: ${figure(accepted)} ${line.uom} added to stock.` };
  });
}

export function updatePoPaymentStatus(state: ErpPersistentState, poId: string, status: PurchaseOrder['paymentStatus'], actor: Actor): ActionOutcome {
  return attempt(() => {
    if (!state.purchaseOrders.some((p) => p.poId === poId)) fail(`${poId} not found.`);
    const next = { ...state, purchaseOrders: state.purchaseOrders.map((p) => (p.poId === poId ? { ...p, paymentStatus: status } : p)) };
    return { state: audit(next, actor, 'PO_PAYMENT', 'PurchaseOrder', poId, `Payment ${status}.`), message: `Payment of ${poId} is now: ${status}.` };
  });
}
