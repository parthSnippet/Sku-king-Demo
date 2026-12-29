import { CustomerOrder, ErpPersistentState, OrderStatus, Uom, UserRole } from '../types/erp';
import { calculateOrderCostBreakdown } from './costingEngine';
import { getLotNodeActiveQty } from './lotEngine';
import { getMaterialPositions, getOrderEstimate, getOrderProgress, getOrderWorkOrders, isReleasedForProduction, needsRefill, qtyNeedingProduction } from './orderProgress';
import { ErpPermission, getAllowedTabsForRole, hasPermission } from './permissions';
import { View } from './route';
import { daysBetween, TODAY_ISO } from './today';

/**
 * The standard way of an order through the factory, and what has to be done next.
 * Everything is worked out from the saved entries, so nothing here is stored.
 */

const EPS = 0.0005;

export interface WorkflowStep {
  id: string;
  label: string;
  /** What is done in this step, in one or two plain sentences. */
  what: string;
  /** The role that normally does it. */
  who: UserRole;
  /** Where in the portal it is done. */
  where: string;
  statuses: OrderStatus[];
}

export const WORKFLOW: WorkflowStep[] = [
  {
    id: 'order', label: 'Order', who: 'Order Manager', where: 'Customer Orders', statuses: ['New Order'],
    what: 'Enter the customer, product, quantity, price and delivery date.',
  },
  {
    id: 'estimate', label: 'Cost estimate', who: 'Order Manager', where: 'Cost Estimation', statuses: ['Under Estimation', 'Estimation Completed', 'Rejected'],
    what: 'Check material, labour, machine and other costs. The portal fills in the first figures from the product setup.',
  },
  {
    id: 'approval', label: 'Approval', who: 'Production Manager', where: 'Cost Estimation, Approval', statuses: ['Awaiting Approval'],
    what: 'Check the 10 points and approve the plan. The stock is then kept aside for this order.',
  },
  {
    id: 'material', label: 'Material', who: 'Purchase Manager', where: 'Purchases', statuses: ['Approved'],
    what: 'Buy and receive the missing material. When everything is there, release the work order.',
  },
  {
    id: 'production', label: 'Production', who: 'Production Supervisor', where: 'Order, Production Schedule', statuses: ['Production Scheduled', 'Production In Progress'],
    what: 'Give out the material and record the work of the day: finished units, hours and wastage.',
  },
  {
    id: 'quality', label: 'Quality check', who: 'Quality Inspector', where: 'Order, Quality Control', statuses: ['Production Completed', 'Quality Inspection'],
    what: 'Check the finished units. Only accepted units go into finished goods.',
  },
  {
    id: 'packing', label: 'Packing', who: 'Dispatch Manager', where: 'Order, Packaging', statuses: ['Packaging'],
    what: 'Pack the accepted units and enter the boxes used.',
  },
  {
    id: 'dispatch', label: 'Dispatch', who: 'Dispatch Manager', where: 'Order, Dispatch & Delivery', statuses: ['Ready for Dispatch'],
    what: 'Send the packed goods with transporter and vehicle number.',
  },
  {
    id: 'delivery', label: 'Delivery', who: 'Dispatch Manager', where: 'Order, Dispatch & Delivery', statuses: ['Dispatched'],
    what: 'Enter who received the goods and the proof of delivery number.',
  },
  {
    id: 'payment', label: 'Payment', who: 'Accountant', where: 'Order, Overview', statuses: ['Delivered'],
    what: 'Enter the payment of the customer, then close the order.',
  },
];

/** Place of an order in WORKFLOW, from 0. A closed order is past the last step; a cancelled one is nowhere. */
export function getStepIndex(status: OrderStatus): number {
  if (status === 'Closed') return WORKFLOW.length;
  return WORKFLOW.findIndex((s) => s.statuses.includes(status));
}

export interface Todo {
  id: string;
  /** What to do, starting with a verb. */
  title: string;
  /** The facts behind it. */
  why: string;
  button: string;
  /** Holding one of these is enough to do it. */
  permissions: ErpPermission[];
  who: UserRole;
  /** Where to do it; the first page that the role may open is used. */
  targets: View[];
  orderId?: string;
  customerName?: string;
  due?: string;
  /** Days past the promised delivery. */
  lateDays?: number;
  urgent?: boolean;
}

const BUY: ErpPermission[] = ['manage_procurement', 'manage_inventory', 'manage_production', 'manage_estimates'];
const n = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 3 });
const qty = (v: number, uom: Uom) => `${n(v)} ${uom}`;
/** "A, B and 3 more" */
const shortList = (names: string[]) => (names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and '));
const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;
const rupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;

/** Everything that can be done on an order now, in the order of the work. The first one is the next step. */
export function getOrderTodos(state: ErpPersistentState, order: CustomerOrder): Todo[] {
  if (order.status === 'Closed' || order.status === 'Cancelled') return [];
  const orderId = order.orderId;
  const est = getOrderEstimate(state, orderId);
  const workOrders = getOrderWorkOrders(state, order).filter((w) => w.status !== 'Cancelled');
  const page = (section: string): View => ({ tab: 'orders', id: orderId, section });
  const estimate = (section: string): View => ({ tab: 'estimation', id: orderId, section });
  const todos: Todo[] = [];
  const lateDays = order.status === 'Delivered' ? 0 : Math.max(0, daysBetween(order.expectedDeliveryDate, TODAY_ISO));
  const add = (key: string, t: Pick<Todo, 'title' | 'why' | 'button' | 'permissions' | 'who' | 'targets'>) =>
    todos.push({
      ...t, id: `${orderId}:${key}`, orderId, customerName: order.customerName, due: order.expectedDeliveryDate,
      lateDays: lateDays || undefined, urgent: order.priority.startsWith('High') || undefined,
    });

  if (!isReleasedForProduction(state, order)) {
    if (est?.status === 'Awaiting Approval') {
      add('approve', {
        title: 'Approve the plan', why: 'The cost estimate is ready. Check the 10 points, then approve it or send it back.', button: 'Open approval',
        permissions: ['approve_estimates'], who: 'Production Manager', targets: [estimate('approval'), page('estimation')],
      });
    } else {
      add('estimate', {
        title: est?.status === 'Rejected' ? 'Correct the cost estimate' : est?.status === 'Estimation Completed' ? 'Send the cost estimate for approval' : 'Check the cost estimate',
        why:
          est?.status === 'Rejected'
            ? `It was sent back: ${est.rejectedReason || 'no reason given'}. Correct it and submit it again.`
            : 'Check material, labour and other costs, then submit it for approval.',
        button: 'Open estimate', permissions: ['manage_estimates'], who: 'Order Manager', targets: [estimate('summary'), page('estimation')],
      });
    }
    if (workOrders.length === 0) return todos;
  }

  const p = getOrderProgress(state, order);
  const uom = order.uom;
  const inWork = p.notStartedQty + p.wipQty;
  const missingUnits = p.products.reduce((s, x) => s + qtyNeedingProduction(x), 0);
  const positions = getMaterialPositions(state, order);
  const sent = ['Dispatched', 'Delivered'].includes(order.status);

  // Material: only while something still has to be made.
  if (!sent && inWork + missingUnits > 0) {
    const short = positions.filter((m) => m.shortageQty > 0);
    const notAsked = short.filter((m) => m.onOrderQty + EPS < m.shortageQty);
    const requests = state.purchaseRequisitions.filter((r) => r.orderId === orderId && r.status === 'Open');
    const onTheWay = state.purchaseOrders.filter((o) => o.orderId === orderId && !['Received', 'Cancelled'].includes(o.status));
    if (notAsked.length > 0) {
      add('buy', {
        title: 'Ask for the missing material', why: `Missing: ${shortList(notAsked.map((m) => `${m.itemName} ${qty(m.shortageQty - m.onOrderQty, m.uom)}`))}.`, button: 'See what is missing',
        permissions: BUY, who: 'Purchase Manager', targets: [page('purchase')],
      });
    }
    if (requests.length > 0) {
      add('po', {
        title: 'Order the material from the supplier', why: `${many(requests.length, 'purchase request')} waiting for a purchase order.`, button: 'Open requisitions',
        permissions: ['manage_procurement'], who: 'Purchase Manager', targets: [{ tab: 'procurement', section: 'requisitions' }],
      });
    }
    if (onTheWay.length > 0) {
      add('receive', {
        title: 'Receive the ordered material', why: `${shortList(onTheWay.map((o) => o.supplierName))} will deliver by ${dayMonth(onTheWay.map((o) => o.expectedDelivery).sort()[0])}. Enter the receipt when it arrives.`, button: 'Open purchase orders',
        permissions: ['manage_procurement', 'manage_inventory'], who: 'Purchase Manager', targets: [{ tab: 'procurement', section: 'orders' }],
      });
    }
    if (missingUnits > 0 && isReleasedForProduction(state, order) && short.length === 0) {
      add('release', {
        title: workOrders.length === 0 ? 'Release the order to production' : `Make ${qty(missingUnits, uom)} more`,
        why: workOrders.length === 0 ? 'The plan is approved and all material is there.' : 'These units have no work order yet, or replace rejected ones.', button: 'Open production',
        permissions: ['manage_production'], who: 'Production Supervisor', targets: [page('schedule')],
      });
    }
  }

  if (inWork > 0) {
    // A finished work order stays open until it is closed, but there is nothing left to record on it.
    const unfinished = workOrders.filter(
      (w) => w.status !== 'Closed' && state.jobLots.some((l) => l.woNo === w.woNumber && l.itemCode === w.productCode && l.currentOpSeq < 9999 && getLotNodeActiveQty(l, state.jobLots) > 0)
    );
    const held = unfinished.filter((w) => w.status === 'On Hold');
    const toIssue = positions.filter((m) => m.balanceToIssue > 0 && m.availableForOrder > 0);
    if (toIssue.length > 0 && isReleasedForProduction(state, order)) {
      add('issue', {
        title: 'Give the material to production', why: `${many(toIssue.length, 'material')} still in the store: ${shortList(toIssue.map((m) => m.itemName))}.`, button: 'Issue material',
        permissions: ['manage_inventory', 'manage_production'], who: 'Production Supervisor', targets: [page('consumption')],
      });
    }
    if (held.length < unfinished.length || held.length === 0) {
      add('progress', {
        title: "Record today's production", why: `${qty(p.producedQty, uom)} of ${qty(p.targetQty, uom)} made, ${qty(inWork, uom)} in work.`, button: 'Enter progress',
        permissions: ['record_production'], who: 'Production Supervisor', targets: [page('schedule'), { tab: 'mes', id: unfinished.find((w) => w.status !== 'On Hold')?.woNumber }],
      });
    }
    if (held.length > 0) {
      add('resume', {
        title: 'Decide about the stopped work', why: `${held.map((w) => w.woNumber).join(', ')} ${held.length === 1 ? 'is' : 'are'} on hold.`, button: 'Open production',
        permissions: ['manage_production'], who: 'Production Supervisor', targets: [page('schedule')],
      });
    }
  }

  if (p.awaitingQcQty > 0) {
    add('check', {
      title: `Check ${qty(p.awaitingQcQty, uom)}`, why: 'Finished in production, waiting for the quality check.', button: 'Open quality check',
      permissions: ['manage_qc'], who: 'Quality Inspector', targets: [page('quality')],
    });
  }
  if (p.reworkPendingQty > 0) {
    add('recheck', {
      title: `Check ${qty(p.reworkPendingQty, uom)} after rework`, why: 'Enter the second check when the units are repaired.', button: 'Open quality check',
      permissions: ['manage_qc'], who: 'Quality Inspector', targets: [page('quality')],
    });
  }
  if (p.onHoldQty > 0) {
    add('held', {
      title: `Decide about ${qty(p.onHoldQty, uom)} on hold`, why: 'The inspector stopped this batch. Release or reject it.', button: 'Open quality check',
      permissions: ['release_qc'], who: 'Production Manager', targets: [page('quality')],
    });
  }

  const toPack = p.products.reduce((s, x) => s + Math.max(0, Math.min(x.acceptedQty, x.targetQty) - x.packedQty), 0);
  if (toPack > 0) {
    add('pack', {
      title: `Pack ${qty(toPack, uom)}`, why: 'Accepted by the quality check and not packed yet.', button: 'Open packing',
      permissions: ['manage_dispatch', 'manage_production'], who: 'Dispatch Manager', targets: [page('packaging')],
    });
  }
  const toSend = p.products.reduce((s, x) => s + Math.max(0, x.packedQty - x.dispatchedQty), 0);
  if (toSend > 0) {
    add('send', {
      title: `Dispatch ${qty(toSend, uom)}`, why: `Packed and ready for ${order.customerName}.`, button: 'Open dispatch',
      permissions: ['manage_dispatch'], who: 'Dispatch Manager', targets: [page('dispatch')],
    });
  }
  const onTheRoad = p.dispatchedQty - p.deliveredQty;
  if (onTheRoad > EPS) {
    add('deliver', {
      title: `Record the delivery of ${qty(onTheRoad, uom)}`, why: 'Dispatched, but the customer has not confirmed yet.', button: 'Open delivery',
      permissions: ['manage_dispatch'], who: 'Dispatch Manager', targets: [page('dispatch')],
    });
  }

  if (inWork + missingUnits <= 0) {
    const onFloor = positions.filter((m) => m.onFloorQty > EPS);
    if (onFloor.length > 0) {
      add('floor', {
        title: 'Account for the material left in production', why: `${shortList(onFloor.map((m) => `${m.itemName} ${qty(m.onFloorQty, m.uom)}`))}: enter it as used, wasted or returned.`, button: 'Enter use and wastage',
        permissions: ['manage_production', 'manage_inventory'], who: 'Production Supervisor', targets: [page('consumption')],
      });
    }
  }
  if (order.status === 'Delivered') {
    const due = calculateOrderCostBreakdown(order, state).balanceReceivable;
    if (due > EPS) {
      add('collect', {
        title: `Collect ${rupees(due)}`, why: `Delivered to ${order.customerName}. Terms: ${order.paymentTerms || 'none given'}.`, button: 'Enter payment',
        permissions: ['manage_finance', 'manage_orders'], who: 'Accountant', targets: [page('overview')],
      });
    } else {
      add('close', {
        title: 'Close the order', why: 'Everything is delivered and paid.', button: 'Open order',
        permissions: ['manage_orders'], who: 'Order Manager', targets: [page('overview')],
      });
    }
  }
  return todos;
}

function dayMonth(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Work that does not belong to a customer order. */
function getGeneralTodos(state: ErpPersistentState): Todo[] {
  const todos: Todo[] = [];
  const requests = state.purchaseRequisitions.filter((r) => !r.orderId && r.status === 'Open');
  if (requests.length > 0) {
    todos.push({
      id: 'stock:po', title: 'Order the requested stock', why: `${many(requests.length, 'purchase request')} for general stock.`, button: 'Open requisitions',
      permissions: ['manage_procurement'], who: 'Purchase Manager', targets: [{ tab: 'procurement', section: 'requisitions' }],
    });
  }
  const onTheWay = state.purchaseOrders.filter((o) => !o.orderId && !['Received', 'Cancelled'].includes(o.status));
  if (onTheWay.length > 0) {
    todos.push({
      id: 'stock:receive', title: 'Receive the ordered stock', why: `${many(onTheWay.length, 'purchase order')} not fully received: ${shortList(onTheWay.map((o) => o.supplierName))}.`, button: 'Open purchase orders',
      permissions: ['manage_procurement', 'manage_inventory'], who: 'Purchase Manager', targets: [{ tab: 'procurement', section: 'orders' }],
      due: onTheWay.map((o) => o.expectedDelivery).sort()[0],
    });
  }
  const toPay = state.purchaseOrders.filter((o) => o.status === 'Received' && o.paymentStatus !== 'Paid');
  if (toPay.length > 0) {
    todos.push({
      id: 'suppliers:pay', title: 'Pay the suppliers', why: `${many(toPay.length, 'received purchase order')} not fully paid: ${shortList(toPay.map((o) => o.supplierName))}.`, button: 'Open purchase orders',
      permissions: ['manage_finance'], who: 'Accountant', targets: [{ tab: 'procurement', section: 'orders' }],
    });
  }
  const drafts = state.boms.filter((b) => b.status === 'Draft');
  if (drafts.length > 0) {
    todos.push({
      id: 'bom:approve', title: `Approve ${many(drafts.length, 'material list')}`, why: `New version for ${shortList(drafts.map((b) => state.items.find((i) => i.code === b.parentItemCode)?.name || b.parentItemCode))}.`, button: 'Open products',
      permissions: ['approve_estimates'], who: 'Production Manager', targets: [drafts.length === 1 ? { tab: 'products', id: drafts[0].parentItemCode, section: 'versions' } : { tab: 'products' }],
    });
  }
  const low = state.items.filter((i) => needsRefill(state, i));
  if (low.length > 0) {
    todos.push({
      id: 'stock:low', title: `Refill ${many(low.length, 'item')} running low`, why: `Below the minimum stock: ${shortList(low.map((i) => i.name))}.`, button: 'Open stock',
      permissions: ['manage_procurement', 'manage_inventory'], who: 'Purchase Manager', targets: [{ tab: 'materials' }],
    });
  }
  return todos;
}

/** The name of a to-do without its order, such as "progress". A card carries it to be found from the to-do. */
export const stepOf = (todo: Todo) => todo.id.split(':')[1];

/** The page behind a to-do for this role, or nothing if the role cannot do it. */
export function targetFor(todo: Todo, role: UserRole): View | undefined {
  if (!todo.permissions.some((p) => hasPermission(role, p))) return undefined;
  const allowed = getAllowedTabsForRole(role);
  const target = todo.targets.find((t) => allowed.includes(t.tab));
  return target && { ...target, step: stepOf(todo) };
}

/** The next step of an order, if a saved entry has just changed it. */
export function getNewNextStep(before: ErpPersistentState, after: ErpPersistentState, orderId: string): Todo | undefined {
  const first = (s: ErpPersistentState) => {
    const order = s.customerOrders.find((o) => o.orderId === orderId);
    return order && getOrderTodos(s, order)[0];
  };
  const next = first(after);
  return next && next.id !== first(before)?.id ? next : undefined;
}

/** What this role can do now: late orders first, then urgent ones, then by delivery date. */
export function getTodos(state: ErpPersistentState, role: UserRole): Array<Todo & { target: View }> {
  return [...state.customerOrders.flatMap((o) => getOrderTodos(state, o)), ...getGeneralTodos(state)]
    .flatMap((t) => {
      const target = targetFor(t, role);
      return target ? [{ ...t, target }] : [];
    })
    .sort(
      (a, b) =>
        (b.lateDays || 0) - (a.lateDays || 0) ||
        Number(b.urgent || false) - Number(a.urgent || false) ||
        (a.due || '9999').localeCompare(b.due || '9999')
    );
}
