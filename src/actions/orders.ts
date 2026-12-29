import {
  Customer,
  CustomerOrder,
  ErpPersistentState,
  OrderDocument,
  OrderLineItem,
  OrderPayment,
} from '../types/erp';
import { formatRate } from '../data/initialErpData';
import { round2 } from '../utils/costingEngine';
import {
  buildOrderBomSnapshot,
  canDeleteCustomerOrder,
  nowTimestampLabel,
} from '../utils/erpTransactions';
import { buildDefaultOrderEstimate, computeEstimateSummary } from '../utils/estimationEngine';
import { getWorkOrderClosureReadiness, isOpenWorkOrder } from '../utils/lotEngine';
import {
  getMaterialPositions,
  getOrderEstimate,
  getOrderProgress,
  getOrderWorkOrders,
  netOrderValue,
  orderLines,
} from '../utils/orderProgress';
import { TODAY_ISO } from '../utils/today';
import {
  ActionOutcome,
  Actor,
  attempt,
  audit,
  fail,
  figure,
  findItem,
  findOrder,
  fyYear,
  moveStock,
  patchOrder,
  pushStatus,
  refreshOrder,
  releaseMaterialReservations,
  requireNonNegative,
  requireQty,
  requireText,
} from './core';

/** Attachments live in browser storage, which holds about 5 MB in total. */
export const MAX_ATTACHMENT_BYTES = 150 * 1024;

export interface OrderLineInput {
  productCode: string;
  qty: number;
  unitPrice: number;
  spec?: string;
  bomCode?: string;
}

export interface CreateCustomerOrderInput {
  customerId?: string;
  customerName: string;
  customerContact: string;
  customerAddress: string;
  orderDate: string;
  expectedDeliveryDate: string;
  lines: OrderLineInput[];
  discountAmount?: number;
  advancePayment?: number;
  paymentTerms: string;
  priority: CustomerOrder['priority'];
  specialInstructions: string;
  documents?: Array<Omit<OrderDocument, 'id' | 'uploadedBy' | 'uploadedAt'>>;
}

function checkDocument(doc: { name: string; dataUrl?: string; fileSize?: number }): void {
  requireText(doc.name, 'Document name');
  if (doc.dataUrl && (doc.fileSize || 0) > MAX_ATTACHMENT_BYTES) {
    fail(`"${doc.name}" is larger than ${MAX_ATTACHMENT_BYTES / 1024} KB. Browser storage is limited, so attach a smaller file.`);
  }
}

// === CUSTOMERS ===

export function saveCustomer(
  state: ErpPersistentState,
  input: Omit<Customer, 'id'> & { id?: string },
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const name = requireText(input.name, 'Company name');
    const gst = (input.gstNo || '').trim().toUpperCase();
    if (gst && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gst)) fail('GST number must have 15 characters, starting with the 2-digit state code.');
    if (requireText(input.phone, 'Phone').replace(/\D/g, '').length < 8) fail('Enter a complete phone number.');
    const email = (input.email || '').trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid e-mail address.');
    if (state.customers.some((c) => c.id !== input.id && c.name.trim().toLowerCase() === name.toLowerCase())) {
      fail(`Customer "${name}" already exists.`);
    }
    (input.documents || []).forEach(checkDocument);
    const isEdit = Boolean(input.id);
    let seq = state.counters.customerSeq || 0;
    let id = input.id || '';
    if (!isEdit) {
      do {
        seq += 1;
        id = `CUST-${String(seq).padStart(3, '0')}`;
      } while (state.customers.some((c) => c.id === id));
    } else if (!state.customers.some((c) => c.id === id)) fail(`Customer ${id} not found.`);
    const rec: Customer = { ...input, id, name, gstNo: gst, email, status: input.status || 'Active' };
    const next: ErpPersistentState = {
      ...state,
      counters: { ...state.counters, customerSeq: seq },
      customers: isEdit ? state.customers.map((c) => (c.id === id ? rec : c)) : [rec, ...state.customers],
    };
    return {
      state: audit(next, actor, isEdit ? 'UPDATE' : 'CREATE', 'Customer', id, `${isEdit ? 'Updated' : 'Added'} customer ${name}.`),
      id,
      message: `${isEdit ? 'Updated' : 'Added'} customer ${name} (${id}).`,
    };
  });
}

export function deleteCustomer(state: ErpPersistentState, id: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const c = state.customers.find((x) => x.id === id) || fail(`Customer ${id} not found.`);
    const reason = requireText(reasonText, 'Reason');
    if (state.customerOrders.some((o) => o.customerId === id)) {
      fail(`${c.name} has orders and cannot be deleted. Mark the customer Inactive instead.`);
    }
    const next = { ...state, customers: state.customers.filter((x) => x.id !== id) };
    return { state: audit(next, actor, 'DELETE', 'Customer', id, `Deleted customer ${c.name} (${id}). ${reason}`), message: `Deleted customer ${c.name} (${id}).` };
  });
}

// === ORDERS ===

function buildLines(state: ErpPersistentState, lines: OrderLineInput[]): OrderLineItem[] {
  if (!lines || lines.length === 0) fail('Add at least one product.');
  const seen = new Set<string>();
  return lines.map((l) => {
    const item = findItem(state, l.productCode);
    if (item.status === 'Inactive') fail(`${item.name} is inactive.`);
    if (seen.has(item.code)) fail(`${item.name} is added twice. Use one line per product.`);
    seen.add(item.code);
    return {
      productCode: item.code,
      productName: item.name,
      uom: item.uom,
      qty: requireQty(l.qty, item.uom, `Quantity of ${item.name}`),
      unitPrice: round2(requireNonNegative(l.unitPrice, `Unit price of ${item.name}`)),
      spec: (l.spec || '').trim() || item.spec,
      ...(l.bomCode ? { bomCode: l.bomCode } : {}),
    };
  });
}

function headerFromLines(lines: OrderLineItem[]) {
  const first = lines[0];
  return {
    productCode: first.productCode,
    productName: lines.length > 1 ? `${first.productName} + ${lines.length - 1} more` : first.productName,
    productSpec: first.spec,
    uom: first.uom,
    orderQty: lines.reduce((s, l) => s + l.qty, 0),
    unitSellingPrice: first.unitPrice,
    lineItems: lines,
    orderValue: round2(lines.reduce((s, l) => s + l.qty * l.unitPrice, 0)),
  };
}

/** Copies the estimate totals onto the order, where lists and reports read them. */
export function syncOrderEstimateFigures(state: ErpPersistentState, orderId: string): ErpPersistentState {
  const est = getOrderEstimate(state, orderId);
  if (!est) return state;
  const s = computeEstimateSummary(est, findOrder(state, orderId), state);
  return patchOrder(state, orderId, {
    estimatedMaterialCost: s.totalMaterialWithWastage,
    estimatedLabourCost: s.labourCost,
    estimatedMachineCost: s.machineCost,
    estimatedOverheadCost: round2(
      s.totalEstimatedCost - s.totalMaterialWithWastage - s.labourCost - s.machineCost
    ),
  });
}

export function createCustomerOrder(
  state: ErpPersistentState,
  input: CreateCustomerOrderInput,
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const customerName = requireText(input.customerName, 'Customer');
    const orderDate = input.orderDate || TODAY_ISO;
    const due = requireText(input.expectedDeliveryDate, 'Delivery date');
    if (due < orderDate) fail('Delivery date cannot be before the order date.');
    const lines = buildLines(state, input.lines);
    const header = headerFromLines(lines);
    const discount = round2(requireNonNegative(input.discountAmount, 'Discount'));
    const advance = round2(requireNonNegative(input.advancePayment, 'Advance'));
    if (discount > header.orderValue) fail('Discount cannot be more than the order value.');
    if (advance > header.orderValue - discount) fail('Advance cannot be more than the order value.');
    (input.documents || []).forEach(checkDocument);

    let seq = state.counters.orderSeq || 0;
    let orderId = '';
    do {
      seq += 1;
      orderId = `ORD-${fyYear(state.selectedFy)}-${String(seq).padStart(4, '0')}`;
    } while (state.customerOrders.some((o) => o.orderId === orderId));

    const snap = buildOrderBomSnapshot(lines, state);
    const payments: OrderPayment[] =
      advance > 0
        ? [{ id: `PAY-${orderId}-1`, date: orderDate, amount: advance, method: 'Bank Transfer', reference: `ADV-${orderId}`, type: 'Advance' }]
        : [];
    const order: CustomerOrder = {
      orderId,
      fy: state.selectedFy,
      customerId: input.customerId || '',
      customerName,
      customerContact: (input.customerContact || '').trim(),
      customerAddress: (input.customerAddress || '').trim(),
      orderDate,
      expectedDeliveryDate: due,
      ...header,
      discountAmount: discount,
      salesReturnAmount: 0,
      advancePayment: advance,
      paymentTerms: input.paymentTerms || 'Net 30',
      priority: input.priority,
      specialInstructions: (input.specialInstructions || '').trim(),
      status: 'New Order',
      ...snap,
      estimatedMaterialCost: 0,
      estimatedLabourCost: 0,
      estimatedMachineCost: 0,
      estimatedOverheadCost: 0,
      linkedWoNumbers: [],
      statusHistory: [
        { id: `SH-${orderId}-1`, status: 'New Order', changedBy: actor.name, timestamp: nowTimestampLabel(), remarks: 'Order received.' },
      ],
      payments,
      documents: (input.documents || []).map((d, i) => ({
        ...d,
        id: `DOC-${orderId}-${i + 1}`,
        uploadedBy: actor.name,
        uploadedAt: TODAY_ISO,
      })),
      createdBy: actor.name,
      createdAt: TODAY_ISO,
    };
    let next: ErpPersistentState = {
      ...state,
      selectedOrderId: orderId,
      counters: { ...state.counters, orderSeq: seq },
      customerOrders: [order, ...state.customerOrders],
    };
    const start = orderDate > TODAY_ISO ? orderDate : TODAY_ISO;
    next = { ...next, orderEstimates: [buildDefaultOrderEstimate(order, next, start), ...next.orderEstimates] };
    next = syncOrderEstimateFigures(next, orderId);
    next = refreshOrder(next, orderId, actor, `Cost estimate prepared from ${snap.bomVersionSnapshot}.`);
    next = audit(next, actor, 'CREATE', 'CustomerOrder', orderId, `Order for ${customerName}: ${lines.map((l) => `${figure(l.qty)} ${l.uom} ${l.productCode}`).join(', ')} (${formatRate(header.orderValue)}).`);
    const missing = lines.filter((l) => !snap.bomSnapshot.some((b) => b.parentCode === l.productCode));
    return {
      state: next,
      id: orderId,
      warn: missing.length > 0,
      message: missing.length > 0
        ? `Order ${orderId} created, but ${missing.map((m) => m.productName).join(', ')} has no approved material list. Materials are missing in the estimate.`
        : `Order ${orderId} created. Its cost estimate is ready to review.`,
    };
  });
}

/** Changes an order that has not been approved yet, and rebuilds its estimate if products changed. */
export function updateCustomerOrder(
  state: ErpPersistentState,
  orderId: string,
  input: {
    expectedDeliveryDate: string;
    priority: CustomerOrder['priority'];
    paymentTerms: string;
    specialInstructions: string;
    discountAmount: number;
    lines: OrderLineInput[];
  },
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    const est = getOrderEstimate(state, orderId);
    if (['Closed', 'Cancelled'].includes(order.status)) fail(`${orderId} is ${order.status}.`);
    if (est?.status === 'Approved') fail('The approved plan is locked. Start a revision on the estimate first.');
    if (order.linkedWoNumbers.length > 0) fail('Production has started, so products and prices can no longer change.');
    if (input.expectedDeliveryDate < order.orderDate) fail('Delivery date cannot be before the order date.');
    const lines = buildLines(state, input.lines);
    const header = headerFromLines(lines);
    const discount = round2(requireNonNegative(input.discountAmount, 'Discount'));
    if (discount > header.orderValue) fail('Discount cannot be more than the order value.');
    const old = order.lineItems || [];
    const changed =
      old.length !== lines.length || lines.some((l, i) => old[i]?.productCode !== l.productCode || old[i]?.qty !== l.qty || old[i]?.bomCode !== l.bomCode);
    let next = patchOrder(state, orderId, {
      ...header,
      expectedDeliveryDate: input.expectedDeliveryDate,
      priority: input.priority,
      paymentTerms: input.paymentTerms,
      specialInstructions: input.specialInstructions.trim(),
      discountAmount: discount,
      ...(changed ? buildOrderBomSnapshot(lines, state) : {}),
    });
    if (changed) {
      const fresh = buildDefaultOrderEstimate(findOrder(next, orderId), next, est?.startDate || TODAY_ISO);
      const rebuilt = est
        ? { ...fresh, version: est.version, revisions: est.revisions, approvedPlans: est.approvedPlans }
        : fresh;
      next = {
        ...next,
        orderEstimates: est
          ? next.orderEstimates.map((e) => (e.orderId === orderId ? rebuilt : e))
          : [rebuilt, ...next.orderEstimates],
      };
    }
    next = syncOrderEstimateFigures(next, orderId);
    next = refreshOrder(next, orderId, actor, 'Order changed; estimate must be reviewed again.');
    return {
      state: audit(next, actor, 'UPDATE', 'CustomerOrder', orderId, changed ? 'Changed products or quantities; estimate rebuilt.' : 'Changed order details.'),
      message: changed ? `${orderId} updated and its estimate rebuilt.` : `${orderId} updated.`,
    };
  });
}

export function deleteCustomerOrder(state: ErpPersistentState, orderId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    const reason = requireText(reasonText, 'Reason');
    const check = canDeleteCustomerOrder(order, state);
    if (!check.ok) fail(check.reason || 'Order cannot be deleted.');
    const next = {
      ...state,
      customerOrders: state.customerOrders.filter((o) => o.orderId !== orderId),
      orderEstimates: state.orderEstimates.filter((e) => e.orderId !== orderId),
    };
    const what = orderLines(order).map((l) => `${figure(l.qty)} ${l.uom} ${l.productName}`).join(', ');
    return {
      state: audit(next, actor, 'DELETE', 'CustomerOrder', orderId, `Deleted order without transactions: ${order.customerName}, ${what}, ${formatRate(order.orderValue)}. ${reason}`),
      message: `Deleted ${orderId}.`,
    };
  });
}

export function cancelOrder(state: ErpPersistentState, orderId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    const reason = requireText(reasonText, 'Reason');
    if (['Closed', 'Cancelled'].includes(order.status)) fail(`${orderId} is already ${order.status}.`);
    if (getOrderProgress(state, order).dispatchedQty > 0) fail('Goods are already dispatched, so this order cannot be cancelled.');
    const onFloor = getMaterialPositions(state, order).filter((m) => m.onFloorQty > 0.0005);
    if (onFloor.length > 0) {
      fail(`Return or record the material on the shop floor first: ${onFloor.map((m) => `${m.itemName} ${m.onFloorQty} ${m.uom}`).join(', ')}.`);
    }
    let next = releaseMaterialReservations(state, orderId, actor, `Released: order cancelled (${reason})`);
    for (const [code, qty] of Object.entries(order.fgReserved || {})) {
      if (qty > 0) {
        next = moveStock(next, {
          type: 'Stock Release', itemCode: code, qtyDelta: 0, reserveDelta: -qty, referenceType: 'Order',
          referenceId: orderId, orderId, performedBy: actor.name, remarks: 'Finished goods released: order cancelled',
        });
      }
    }
    const woSet = new Set(getOrderWorkOrders(next, order).map((w) => w.woNumber));
    next = {
      ...patchOrder(next, orderId, { fgReserved: {} }),
      workOrders: next.workOrders.map((w) => (woSet.has(w.woNumber) && w.status !== 'Closed' ? { ...w, status: 'Cancelled' } : w)),
      purchaseRequisitions: next.purchaseRequisitions.map((p) =>
        p.orderId === orderId && p.status === 'Open' ? { ...p, status: 'Cancelled' } : p
      ),
    };
    next = pushStatus(next, orderId, 'Cancelled', actor, reason);
    return { state: audit(next, actor, 'CANCEL', 'CustomerOrder', orderId, reason), message: `${orderId} cancelled and its reservations released.` };
  });
}

const paidSoFar = (order: CustomerOrder) => order.payments.reduce((s, p) => s + (p.type === 'Refund' ? -p.amount : p.amount), 0);

export function closeOrder(state: ErpPersistentState, orderId: string, remarks: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    if (order.status !== 'Delivered') fail('Only a fully delivered order can be closed.');
    const onFloor = getMaterialPositions(state, order).filter((m) => m.onFloorQty > 0.0005);
    if (onFloor.length > 0) {
      fail(`Record or return the material still on the shop floor first: ${onFloor.map((m) => `${m.itemName} ${m.onFloorQty} ${m.uom}`).join(', ')}.`);
    }
    const openWos = getOrderWorkOrders(state, order).filter(isOpenWorkOrder);
    for (const w of openWos) {
      const ready = getWorkOrderClosureReadiness(w, state.jobLots, state.items);
      if (!ready.canClose) fail(ready.reasonIfBlocked || `${w.woNumber} is still in production.`);
    }
    const due = round2(netOrderValue(order) - paidSoFar(order));
    let next = releaseMaterialReservations(state, orderId, actor, 'Released: order closed');
    next = {
      ...next,
      workOrders: next.workOrders.map((w) =>
        openWos.some((o) => o.woNumber === w.woNumber) ? { ...w, status: 'Closed' as const, closedAt: TODAY_ISO, approvedBy: actor.name } : w
      ),
    };
    next = pushStatus(next, orderId, 'Closed', actor, remarks.trim() || 'Order closed.');
    return { state: audit(next, actor, 'CLOSE', 'CustomerOrder', orderId, remarks || 'Order closed.'), message: `${orderId} closed.${due > 0.005 ? ` ${formatRate(due)} is still to be received.` : ''}` };
  });
}

/** Ends an order at the quantity already accepted, when the customer agrees to take fewer units. */
export function shortCloseOrder(state: ErpPersistentState, orderId: string, reasonText: string, actor: Actor): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    const reason = requireText(reasonText, 'Reason');
    if (['Closed', 'Cancelled', 'Delivered'].includes(order.status)) fail(`${orderId} is already ${order.status}.`);
    const p = getOrderProgress(state, order);
    if (p.acceptedQty <= 0) fail('Nothing is accepted yet. Cancel the order instead.');
    if (p.wipQty + p.notStartedQty + p.awaitingQcQty + p.onHoldQty + p.reworkPendingQty > 0) {
      fail('Finish, inspect or return all units in progress before reducing the order.');
    }
    const short: Record<string, number> = {};
    for (const x of p.products) {
      const cut = x.orderedQty - x.acceptedQty;
      if (cut > 0) short[x.productCode] = cut;
    }
    if (Object.keys(short).length === 0) fail('The full quantity is already accepted.');
    let next = patchOrder(state, orderId, { shortClosedQty: short, shortCloseReason: reason });
    next = refreshOrder(next, orderId, actor, `Quantity reduced: ${reason}`);
    return {
      state: audit(next, actor, 'SHORT_CLOSE', 'CustomerOrder', orderId, `${Object.entries(short).map(([c, q]) => `${c} -${q}`).join(', ')}: ${reason}`),
      message: `${orderId} now ends at the accepted quantity.`,
    };
  });
}

export function addOrderPayment(
  state: ErpPersistentState,
  orderId: string,
  payment: Omit<OrderPayment, 'id'>,
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    const amount = round2(Number(payment.amount));
    if (!(amount > 0)) fail('Amount must be greater than zero.');
    const received = paidSoFar(order);
    const net = netOrderValue(order);
    if (payment.type === 'Refund' ? amount > received + 0.005 : received + amount > net + 0.005) {
      fail(payment.type === 'Refund' ? 'Refund is more than the amount received.' : `Only ${formatRate(round2(net - received))} is outstanding on ${orderId}.`);
    }
    const next = patchOrder(state, orderId, {
      payments: [...order.payments, { ...payment, amount, id: `PAY-${orderId}-${order.payments.length + 1}` }],
    });
    return {
      state: audit(next, actor, 'PAYMENT', 'CustomerOrder', orderId, `${payment.type} payment ${formatRate(amount)} (${payment.reference || 'no reference'}).`),
      message: `Recorded payment of ${formatRate(amount)} for ${orderId}.`,
    };
  });
}

export function addOrderDocument(
  state: ErpPersistentState,
  orderId: string,
  doc: Omit<OrderDocument, 'id' | 'uploadedBy' | 'uploadedAt'>,
  actor: Actor
): ActionOutcome {
  return attempt(() => {
    const order = findOrder(state, orderId);
    checkDocument(doc);
    const next = patchOrder(state, orderId, {
      documents: [
        ...order.documents,
        { ...doc, id: `DOC-${orderId}-${order.documents.length + 1}`, uploadedBy: actor.name, uploadedAt: TODAY_ISO },
      ],
    });
    return { state: audit(next, actor, 'DOCUMENT', 'CustomerOrder', orderId, `Attached ${doc.name}.`), message: `Attached "${doc.name}" to ${orderId}.` };
  });
}
