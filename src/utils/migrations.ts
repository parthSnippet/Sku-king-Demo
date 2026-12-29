import { approveBom, saveBomMaster } from '../actions/inventory';
import { Actor, pushStatus } from '../actions/core';
import { saveOrderEstimate } from '../actions/estimates';
import { createCustomerOrder, saveCustomer, syncOrderEstimateFigures } from '../actions/orders';
import { executeLotMove } from '../actions/production';
import {
  DEFAULT_QC_TEMPLATES,
  FAN_BOMS,
  FAN_CUSTOMER,
  FAN_ITEMS,
  FAN_MACHINES,
  FAN_PACK_ITEM,
  FAN_ROUTINGS,
} from '../data/fanAssemblyDemoSeed';
import { createInitialErpState } from '../data/initialErpData';
import { CustomerOrder, ErpPersistentState, OrderStatus } from '../types/erp';
import { buildDefaultOrderEstimate, EMPTY_CHECKLIST } from './estimationEngine';
import { getLotNodeActiveQty } from './lotEngine';
import { deriveOrderStatus, getOrderEstimate, getOrderProgress, getOrderWorkOrders, orderLines } from './orderProgress';
import { addDays, TODAY_ISO } from './today';

export const SCHEMA_VERSION = 5;

const ARRAY_KEYS = [
  'customers', 'suppliers', 'customerOrders', 'inventoryTransactions', 'purchaseRequisitions', 'purchaseOrders', 'goodsReceipts',
  'employees', 'labourEntries', 'machineUsageLogs', 'orderExpenses', 'qualityInspections', 'packagingRecords', 'dispatchRecords',
  'auditLogs', 'machines', 'materialIssues', 'wastageLogs', 'orderEstimates', 'materialUsageLogs', 'qcTemplates',
] as const;

export function isValidErpState(candidate: unknown): candidate is ErpPersistentState {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<ErpPersistentState>;
  return (
    typeof obj.selectedFy === 'string' &&
    Array.isArray(obj.workOrders) &&
    Array.isArray(obj.jobLots) &&
    Array.isArray(obj.lotTransactions) &&
    Array.isArray(obj.items) &&
    Array.isArray(obj.boms) &&
    Array.isArray(obj.operations) &&
    Boolean(obj.counters)
  );
}

/** Old status names. "Material Ready" had no approved plan behind it, so it goes back to estimation. */
const STATUS_MAP: Record<string, OrderStatus> = {
  Draft: 'New Order',
  Confirmed: 'New Order',
  Planning: 'Under Estimation',
  'Material Procurement': 'Under Estimation',
  'Material Ready': 'Under Estimation',
  'Rework Required': 'Quality Inspection',
};

const UPGRADE_ACTOR: Actor = { name: 'Data upgrade', role: 'Super Admin' };

/**
 * In the old app an inspection did not touch the lots, so inspected units still looked unfinished.
 * Their lots are finished here by a recorded move. Units without a lot of their own are noted on the order.
 */
function linkInspectionsToLots(state: ErpPersistentState): ErpPersistentState {
  let next = state;
  const outside: Record<string, Record<string, number>> = {};
  const lineScrap: Record<string, Record<string, number>> = {};
  for (const order of state.customerOrders) {
    const woNumbers = new Set(getOrderWorkOrders(state, order).filter((w) => w.status !== 'Cancelled').map((w) => w.woNumber));
    for (const { productCode } of orderLines(order)) {
      const inspected = state.qualityInspections
        .filter((q) => q.orderId === order.orderId && q.itemCode === productCode && q.source !== 'Rework')
        .reduce((s, q) => s + q.inspectedQty, 0);
      const lots = () => next.jobLots.filter((l) => l.itemCode === productCode && woNumbers.has(l.woNo));
      const finished = () => lots().reduce((s, l) => s + l.deliveredQty, 0);
      const scrapped = lots().reduce((s, l) => s + l.scrapQty, 0);
      let open = inspected - finished() - scrapped;
      for (const lot of lots().sort((a, b) => b.currentOpSeq - a.currentOpSeq)) {
        const qty = Math.min(open, getLotNodeActiveQty(lot, next.jobLots));
        if (!(qty > 0)) continue;
        const moved = executeLotMove(
          next,
          {
            woNumber: lot.woNo, lotId: lot.lotId, qtyMoved: qty, toOp: 9999, qtyOk: qty, qtyRejected: 0, qtyRework: 0, actualCycleSec: 0, actualSetupMin: 0,
            workCentre: '', operator: '', approvedBy: '', remarks: '', overrideReason: 'Already inspected by quality control',
          },
          UPGRADE_ACTOR,
          true
        );
        if (!moved.ok) continue;
        next = moved.state;
        open -= qty;
      }
      const rest = inspected - finished();
      if (rest > 0) {
        outside[order.orderId] = { ...outside[order.orderId], [productCode]: rest };
        lineScrap[order.orderId] = { ...lineScrap[order.orderId], [productCode]: Math.min(rest, scrapped) };
      }
    }
  }
  return {
    ...next,
    customerOrders: state.customerOrders.map((o) =>
      outside[o.orderId] && !o.inspectedOutsideLots ? { ...o, inspectedOutsideLots: outside[o.orderId], inspectedLineScrap: lineScrap[o.orderId] } : o
    ),
  };
}

/**
 * The old app called an order dispatched or delivered as soon as its first lot left. The status now
 * follows the quantities, unless a person had marked the order as delivered or closed.
 */
function upgradeOrder(state: ErpPersistentState, order: CustomerOrder): CustomerOrder {
  let next: CustomerOrder = { ...order, status: STATUS_MAP[order.status] || order.status };
  if (next.status === 'Cancelled') return next;
  const products = getOrderProgress(state, next).products;
  const lastByHand = order.statusHistory?.[order.statusHistory.length - 1]?.status;
  const finishedByHand = next.status === 'Closed' || (next.status === 'Delivered' && lastByHand === 'Delivered');
  const sent = ['Dispatched', 'Delivered'].includes(next.status);
  const nothingLeft = products.every(
    (p) => p.acceptedQty <= p.dispatchedQty && p.dispatchedQty + p.rejectedQty + p.processRejectedQty >= p.orderedQty
  );
  if (finishedByHand || (sent && nothingLeft)) {
    const short: Record<string, number> = {};
    for (const p of products) {
      const gone = finishedByHand ? p.deliveredQty : p.dispatchedQty;
      if (gone > 0 && gone < p.orderedQty) short[p.productCode] = p.orderedQty - gone;
    }
    if (Object.keys(short).length > 0) {
      next = { ...next, shortClosedQty: { ...short, ...next.shortClosedQty }, shortCloseReason: next.shortCloseReason || 'Finished at the delivered quantity' };
    }
    if (finishedByHand) return next;
  }
  if (getOrderWorkOrders(state, next).some((w) => w.status !== 'Cancelled')) return { ...next, status: deriveOrderStatus(state, next) };
  return sent && !nothingLeft ? { ...next, status: 'New Order' } : next;
}

const DEMO_ACTOR: Actor = { name: 'Demo Setup', role: 'Super Admin' };

/** Adds the ABC Manufacturing fan example once, using the same actions a user would. */
export function addFanDemo(state: ErpPersistentState): ErpPersistentState {
  const fresh = <T,>(rows: T[], have: Set<string>, key: (t: T) => string) => rows.filter((r) => !have.has(key(r)));
  const itemCodes = new Set(state.items.map((i) => i.code));
  let next: ErpPersistentState = {
    ...state,
    fanDemoAdded: true,
    items: [...state.items, ...fresh([...FAN_ITEMS, FAN_PACK_ITEM], itemCodes, (i) => i.code).map((i) => ({ ...i }))],
    machines: [...state.machines, ...fresh(FAN_MACHINES, new Set(state.machines.map((m) => m.id)), (m) => m.id).map((m) => ({ ...m }))],
    routings: { ...FAN_ROUTINGS, ...state.routings },
  };
  if (itemCodes.has('FAN-FG-001')) return next;
  for (const bom of FAN_BOMS) {
    const saved = saveBomMaster(next, { ...bom, lines: bom.lines.map((l) => ({ ...l })) }, DEMO_ACTOR);
    if (!saved.ok) return next;
    const approved = approveBom(saved.state, saved.id!, DEMO_ACTOR);
    if (approved.ok) next = approved.state;
  }
  let customer = next.customers.find((c) => c.name === FAN_CUSTOMER.name);
  if (!customer) {
    const added = saveCustomer(next, { ...FAN_CUSTOMER, id: undefined }, DEMO_ACTOR);
    if (!added.ok) return next;
    next = added.state;
    customer = next.customers.find((c) => c.id === added.id)!;
  }
  const selected = next.selectedOrderId;
  const made = createCustomerOrder(
    next,
    {
      customerId: customer.id,
      customerName: customer.name,
      customerContact: `${customer.contactPerson} · ${customer.phone}`,
      customerAddress: customer.shippingAddress || customer.address,
      orderDate: TODAY_ISO,
      expectedDeliveryDate: addDays(TODAY_ISO, 20),
      lines: [{ productCode: 'FAN-FG-001', qty: 1000, unitPrice: 1500 }],
      advancePayment: 300000,
      paymentTerms: 'Net 30',
      priority: 'High (Urgent)',
      specialInstructions: 'Copper wire is short in stock. Deliver in two lots to the Changodar hub.',
    },
    DEMO_ACTOR
  );
  if (!made.ok) return next;
  next = made.state;
  const est = getOrderEstimate(next, made.id!)!;
  const allDone = Object.fromEntries(Object.keys(EMPTY_CHECKLIST).map((k) => [k, true])) as unknown as typeof EMPTY_CHECKLIST;
  const sent = saveOrderEstimate(
    next,
    { ...est, status: 'Awaiting Approval', checklist: { ...allDone, costReviewed: false, profitReviewed: false } },
    'First estimate, ready for review',
    DEMO_ACTOR
  );
  if (sent.ok) next = sent.state;
  return { ...next, selectedOrderId: selected || made.id };
}

/** Brings any earlier save up to the current schema. Returns the same object when nothing is needed; newer data is left alone. */
export function upgradeState(parsed: ErpPersistentState): ErpPersistentState {
  if ((parsed.schemaVersion || 0) >= SCHEMA_VERSION) return parsed;
  const defaults = createInitialErpState();
  const merged = { ...defaults, ...parsed, counters: { ...defaults.counters, ...parsed.counters } } as ErpPersistentState;
  for (const key of ARRAY_KEYS) {
    if (!Array.isArray(merged[key])) (merged as unknown as Record<string, unknown>)[key] = defaults[key];
  }
  for (const key of ['customers', 'suppliers', 'employees'] as const) {
    if (merged[key].length === 0) (merged as unknown as Record<string, unknown>)[key] = defaults[key];
  }
  let next: ErpPersistentState = {
    ...merged,
    schemaVersion: SCHEMA_VERSION,
    qcTemplates: merged.qcTemplates.length > 0 ? merged.qcTemplates : DEFAULT_QC_TEMPLATES,
    items: merged.items.map((i) => ({
      ...i,
      category: i.category || (i.type === 'finished' ? 'Finished Goods' : i.type === 'part' ? 'Semi-Finished Goods' : 'Raw Materials'),
      avgCost: i.avgCost ?? i.unitRate,
      reservedStock: i.reservedStock ?? 0,
    })),
  };
  next = linkInspectionsToLots(next);
  const savedStatus = new Map<string, string>(next.customerOrders.map((o) => [o.orderId, o.status]));
  next = { ...next, customerOrders: next.customerOrders.map((o) => upgradeOrder(next, o)) };
  // Orders that have not reached production get an estimate, so they can go through approval.
  for (const o of next.customerOrders) {
    if (getOrderEstimate(next, o.orderId) || getOrderWorkOrders(next, o).length > 0) continue;
    if (o.status !== 'New Order' && o.status !== 'Under Estimation') continue;
    next = { ...next, orderEstimates: [...next.orderEstimates, buildDefaultOrderEstimate(o, next, TODAY_ISO)] };
    next = syncOrderEstimateFigures(next, o.orderId);
    next = { ...next, customerOrders: next.customerOrders.map((x) => (x.orderId === o.orderId ? { ...x, status: 'Under Estimation' } : x)) };
  }
  for (const o of next.customerOrders) {
    if (o.status !== savedStatus.get(o.orderId)) next = pushStatus(next, o.orderId, o.status, UPGRADE_ACTOR, 'Status now follows the entries recorded on this order.');
  }
  return next.fanDemoAdded ? next : addFanDemo(next);
}

/** Fresh demo data, opened on its newest order: the 1,000 fans that wait for approval. */
export function createSeededState(): ErpPersistentState {
  const state = upgradeState(createInitialErpState());
  return { ...state, selectedOrderId: state.customerOrders[0].orderId };
}
