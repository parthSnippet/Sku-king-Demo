import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActionOutcome, Actor } from '../actions/core';
import * as estimates from '../actions/estimates';
import * as fulfilment from '../actions/fulfilment';
import * as inventory from '../actions/inventory';
import * as orders from '../actions/orders';
import * as production from '../actions/production';
import {
  BomMaster,
  Customer,
  Employee,
  ErpPersistentState,
  ErpTab,
  OperationDef,
  OrderDocument,
  OrderEstimate,
  OrderExpense,
  OrderPayment,
  OrderStatus,
  PurchaseOrder,
  QcTemplate,
  RoutingStep,
  Supplier,
  ToastMessage,
  UserRole,
  WorkOrderStatus,
} from '../types/erp';
import { dropAllDrafts } from '../utils/drafts';
import { auditLotReconciliation } from '../utils/lotEngine';
import { createSeededState, isValidErpState, upgradeState } from '../utils/migrations';
import { ErpPermission, getAllowedTabsForRole, hasPermission } from '../utils/permissions';
import { ErpStore, RESET_BACKUP_KEY, REVISION_KEY } from '../utils/storage';
import { isSamePage, parseHash, toHash, View } from '../utils/route';
import { refreshToday } from '../utils/today';
import { getNewNextStep, targetFor } from '../utils/workflow';
import { useAuth } from './AuthContext';

export type { CreateCustomerOrderInput, OrderLineInput } from '../actions/orders';
export type {
  CreatePoInput, InventoryOpInput, ItemInput, ReceiveGrnInput, SaveProductSetupInput,
} from '../actions/inventory';
export type {
  AddExpenseInput, AddLabourInput, AddMachineUsageInput, MaterialIssueInput, MaterialUsageInput, MoveLotInput, NewWorkOrderInput, OperationProgressInput,
} from '../actions/production';
export type { RecordDispatchInput, RecordPackagingInput, RecordQcInput, ReversibleKind } from '../actions/fulfilment';

const SELECTION_KEY = 'sky_king_packing_selection_v1';
const DOUBLE_CLICK_MS = 1500;

export interface ActionResult {
  ok: boolean;
  error?: string;
  id?: string;
}

/** What this browser tab is looking at. Kept apart from the business data, so tabs do not disturb each other. */
type Selection = Pick<ErpPersistentState, 'selectedFy' | 'selectedWoId' | 'selectedMaterialWoId' | 'selectedOrderId'>;

const pickSelection = (s: ErpPersistentState): Selection => ({
  selectedFy: s.selectedFy,
  selectedWoId: s.selectedWoId,
  selectedMaterialWoId: s.selectedMaterialWoId,
  selectedOrderId: s.selectedOrderId,
});

function loadSelection(data: ErpPersistentState): Selection {
  const base = pickSelection(data);
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(SELECTION_KEY) || '{}') as Partial<Selection>) };
  } catch {
    return base;
  }
}

/** The screen that the address asks for, as far as this role may open it and this browser has its data. */
function viewFromAddress(data: ErpPersistentState, role: UserRole): { view: View; missing?: string } {
  const wanted = parseHash(window.location.hash);
  if (!wanted || !getAllowedTabsForRole(role).includes(wanted.tab)) return { view: { tab: 'dashboard' } };
  const { tab, id } = wanted;
  const known =
    !id ||
    (tab === 'mes' ? data.workOrders.some((w) => w.woNumber === id) : tab === 'products' ? data.items.some((i) => i.code === id) : data.customerOrders.some((o) => o.orderId === id));
  return known ? { view: wanted } : { view: { tab }, missing: id };
}

/** Returns to the place in a list where the user left it. */
function scrollBackTo(top?: number) {
  if (top) requestAnimationFrame(() => window.scrollTo(0, top));
}

const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const REVERSAL_PERMISSION: Record<fulfilment.ReversibleKind, ErpPermission[]> = {
  payment: ['manage_finance'],
  expense: ['manage_finance'],
  labour: ['manage_workforce'],
  machine: ['manage_production'],
  usage: ['manage_production', 'manage_inventory'],
  packaging: ['manage_dispatch', 'manage_production'],
  qc: ['release_qc'],
};

function useErpValue() {
  const { user } = useAuth();
  const actorName = user?.displayName || 'System';
  const actorRole: UserRole = user?.role || 'Operator';

  const [store] = useState(() => new ErpStore(localStorage));
  const [data, setData] = useState<ErpPersistentState>(() => store.get());
  const [selection, setSelectionState] = useState<Selection>(() => loadSelection(store.get()));
  const selectionRef = useRef(selection);
  const actorRef = useRef<Actor>({ name: actorName, role: actorRole });
  actorRef.current = { name: actorName, role: actorRole };
  const lastAction = useRef<{ key: string; at: number } | null>(null);

  /** The screen on show. It always matches the address, so Back, refresh and bookmarks work. */
  const [view, setView] = useState<View>(() => viewFromAddress(store.get(), actorRole).view);
  const viewRef = useRef(view);
  /** The order list as it was last shown, to go back to from an order. */
  const lastList = useRef<{ view: View; top: number }>({ view: { tab: 'orders' }, top: 0 });
  const [isNewOrderModalOpen, setIsNewOrderModalOpen] = useState(false);
  const [moveModalTarget, setMoveModalTarget] = useState<{ woNumber: string; lotId?: string } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string>(clock);

  const state = useMemo<ErpPersistentState>(() => ({ ...data, ...selection }), [data, selection]);

  const dismissToast = useCallback((id: string) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);
  const addToast = useCallback(
    (message: string, type: ToastMessage['type'] = 'info', next?: ToastMessage['next']) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, type, next }]);
      setTimeout(() => dismissToast(id), type === 'error' || type === 'warn' ? 12000 : next ? 9000 : 5000);
    },
    [dismissToast]
  );

  const select = useCallback((patch: Partial<Selection>) => {
    const next = { ...selectionRef.current, ...patch };
    selectionRef.current = next;
    setSelectionState(next);
    try {
      localStorage.setItem(SELECTION_KEY, JSON.stringify(next));
    } catch {
      // Losing the last selection is harmless.
    }
  }, []);

  useEffect(() => {
    if (store.notice) addToast(store.notice, 'warn');
    // The data exists only in this browser: ask it not to clear the data when the disk gets full.
    navigator.storage?.persist?.().catch(() => {});
    // Save the first or upgraded copy, so that every tab starts from the same data.
    if (!localStorage.getItem(REVISION_KEY)) {
      const res = store.commit({ ...store.get() });
      if (!res.ok) addToast(res.error, 'error');
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === REVISION_KEY && store.syncFromStorage()) setData(store.get());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [store, addToast]);

  const canOpen = useCallback((tab: ErpTab) => getAllowedTabsForRole(actorRole).includes(tab), [actorRole]);

  /** Opens a screen. The order or work order in it becomes the selected one. */
  const show = useCallback(
    (next: View, history: 'push' | 'replace' = 'push') => {
      if (!canOpen(next.tab)) {
        addToast('Your role has no access to that page.', 'warn');
        return;
      }
      const here = viewRef.current;
      const newPage = !isSamePage(here, next);
      const address = toHash(next);
      if (address !== window.location.hash) {
        if (newPage && history === 'push') {
          window.history.replaceState({ top: window.scrollY }, '');
          window.history.pushState(null, '', address);
        } else {
          window.history.replaceState(null, '', address);
        }
      }
      if (next.id && next.tab === 'mes') select({ selectedWoId: next.id });
      else if (next.id && next.tab !== 'products') select({ selectedOrderId: next.id });
      if (here.tab === 'orders' && !here.id) lastList.current = { view: here, top: window.scrollY };
      if (newPage) window.scrollTo?.(0, 0);
      viewRef.current = next;
      setView(next);
    },
    [canOpen, addToast, select]
  );

  /** The only way business data changes: permission, duplicate check, newest data, action, save, show. */
  const run = useCallback(
    (
      name: string,
      permission: ErpPermission | ErpPermission[],
      payload: unknown,
      action: (s: ErpPersistentState, actor: Actor) => ActionOutcome
    ): ActionResult => {
      const refuse = (error: string): ActionResult => {
        addToast(error, 'error');
        return { ok: false, error };
      };
      const actor = actorRef.current;
      if (![permission].flat().some((p) => hasPermission(actor.role, p))) {
        return refuse(`Your login (${actor.role}) is not allowed to do this. Ask an Admin.`);
      }
      const key = `${name}:${JSON.stringify(payload)}`;
      const now = Date.now();
      if (lastAction.current && lastAction.current.key === key && now - lastAction.current.at < DOUBLE_CLICK_MS) {
        return refuse('This entry was just saved. It is not recorded twice.');
      }
      refreshToday();
      store.syncFromStorage();
      const before = { ...store.get(), ...selectionRef.current };
      let res: ActionOutcome;
      try {
        res = action(before, actor);
      } catch (err) {
        console.error(err);
        return refuse('Something went wrong, so nothing was saved.');
      }
      if (!res.ok) {
        setData(store.get());
        return refuse(res.error);
      }
      const saved = store.commit(res.state);
      if (!saved.ok) return refuse(saved.error);
      lastAction.current = { key, at: now };
      setData(res.state);
      const chosen = pickSelection(res.state);
      if (JSON.stringify(chosen) !== JSON.stringify(selectionRef.current)) select(chosen);
      setLastSavedAt(clock());
      if (res.message) {
        // After each step the portal says what comes next, and who does it.
        const here = viewRef.current;
        const orderId = res.orderId || (here.tab === 'orders' || here.tab === 'estimation' ? here.id : undefined);
        const todo = orderId ? getNewNextStep(before, res.state, orderId) : undefined;
        const target = todo && targetFor(todo, actor.role);
        addToast(res.message, res.warn ? 'warn' : 'success', todo && { title: todo.title, who: todo.who, open: target && (() => show(target)) });
      }
      return { ok: true, id: res.id };
    },
    [store, addToast, select, show]
  );

  useEffect(() => {
    const follow = () => {
      const { view: next, missing } = viewFromAddress(store.get(), actorRole);
      if (missing) addToast(`${missing} is not in the data of this browser.`, 'warn');
      show(next, 'replace');
      scrollBackTo(window.history.state?.top);
    };
    follow();
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, [store, actorRole, show, addToast]);

  const ui = useMemo(
    () => ({
      show,
      setActiveTab: (tab: ErpTab) => show({ tab }),
      setSelectedFy: (fy: string) => {
        const first = store.get().workOrders.find((w) => w.fy === fy);
        select({ selectedFy: fy, ...(first ? { selectedWoId: first.woNumber, selectedMaterialWoId: first.woNumber } : {}) });
        if (viewRef.current.tab === 'mes') show({ tab: 'mes' }, 'replace');
        addToast(`Now showing ${fy}.`, 'info');
      },
      setSelectedMaterialWoId: (woNumber: string) => select({ selectedMaterialWoId: woNumber }),
      openOrderDetails: (orderId: string, section = 'overview') => show({ tab: 'orders', id: orderId, section }),
      openOrderList: (statuses: string[] = []) => show({ tab: 'orders', statuses }),
      backToOrderList: () => {
        const { view: list, top } = lastList.current;
        show(list);
        scrollBackTo(top);
      },
      openEstimate: (orderId: string, section?: string) => show({ tab: 'estimation', id: orderId, section }),
      openMesForWorkOrder: (woNumber: string) => show({ tab: 'mes', id: woNumber }),
      openMoveModal: (woNumber: string, lotId?: string) => setMoveModalTarget({ woNumber, lotId }),
      closeMoveModal: () => setMoveModalTarget(null),
    }),
    [store, select, addToast, show]
  );

  /** After all data was replaced, the open record and everything typed so far belong to the old data. */
  const startOver = useCallback(
    (res: ActionResult): ActionResult => {
      if (res.ok) {
        dropAllDrafts();
        show({ tab: 'dashboard' });
      }
      return res;
    },
    [show]
  );

  const actions = useMemo(
    () => ({
      // Work orders and lots
      createWorkOrder: (input: production.NewWorkOrderInput) =>
        run('createWorkOrder', 'manage_production', input, (s, a) => production.createWorkOrder(s, input, a)),
      createWorkOrderForOrder: (orderId: string, opts: { productCode?: string; qty?: number; machineId?: string } = {}) =>
        run('release', 'manage_production', [orderId, opts], (s, a) => production.releaseOrderToProduction(s, orderId, opts, a)),
      executeLotMove: (input: production.MoveLotInput) =>
        run('lotMove', 'record_production', input, (s, a) =>
          production.executeLotMove(s, input, a, hasPermission(a.role, 'approve_estimates'))
        ),
      recordOperationProgress: (input: production.OperationProgressInput) =>
        run('opProgress', 'record_production', input, (s, a) => production.recordOperationProgress(s, input, a)),
      closeWorkOrder: (woNumber: string, approvedBy: string) =>
        run('closeWo', 'manage_production', woNumber, (s, a) => production.closeWorkOrder(s, woNumber, approvedBy, a)),
      updateWorkOrderStatus: (woNumber: string, status: WorkOrderStatus) =>
        run('woStatus', 'manage_production', [woNumber, status], (s, a) => production.setWorkOrderStatus(s, woNumber, status, a)),

      // Material
      commitMaterialIssue: (input: production.MaterialIssueInput) =>
        run('commitIssue', ['manage_inventory', 'manage_production'], input, (s, a) => production.commitMaterialIssue(s, input, a)),
      issueMaterial: (input: production.MaterialMoveInput) =>
        run('issue', ['manage_inventory', 'manage_production'], input, (s, a) => production.issueMaterial(s, input, a)),
      issuePlannedMaterials: (woNumber: string) =>
        run('issueAll', ['manage_inventory', 'manage_production'], woNumber, (s, a) => production.issuePlannedMaterials(s, woNumber, a)),
      returnMaterial: (input: production.MaterialMoveInput) =>
        run('return', ['manage_inventory', 'manage_production'], input, (s, a) => production.returnMaterial(s, input, a)),
      logMaterialUsage: (input: production.MaterialUsageInput) =>
        run('usage', ['manage_production', 'manage_inventory'], input, (s, a) => production.logMaterialUsage(s, input, a)),
      recordInventoryOp: (input: inventory.InventoryOpInput) =>
        run('invOp', 'manage_inventory', input, (s, a) => inventory.recordInventoryOp(s, input, a)),
      deleteInventoryItem: (itemCode: string) =>
        run('deleteItem', ['manage_products', 'manage_inventory'], itemCode, (s, a) => inventory.deleteInventoryItem(s, itemCode, a)),

      // Masters
      saveMachine: (machine: production.MachineInput) =>
        run('machine', 'manage_production', machine, (s, a) => production.saveMachine(s, machine, a)),
      upsertItem: (item: inventory.ItemInput) =>
        run('item', ['manage_products', 'manage_inventory'], item, (s, a) => inventory.upsertItem(s, item, a)),
      saveFullProductSetup: (input: inventory.SaveProductSetupInput) => {
        // Stock staff may add bought materials; anything with its own BOM or routing is product design.
        const isMade = [input.item, store.get().items.find((i) => i.code === input.item.code)].some((i) => i?.makeOrBuy === 'make') || input.bomLines.length > 0;
        const res = run('productSetup', isMade ? 'manage_products' : ['manage_products', 'manage_inventory'], input, (s, a) =>
          inventory.saveFullProductSetup(s, input, a, hasPermission(a.role, 'approve_estimates'))
        );
        return { ...res, savedCode: res.id };
      },
      saveBomMaster: (bom: BomMaster) => run('bom', 'manage_products', bom, (s, a) => inventory.saveBomMaster(s, bom, a)),
      approveBom: (bomCode: string) => run('bomApprove', 'approve_estimates', bomCode, (s, a) => inventory.approveBom(s, bomCode, a)),
      saveItemRouting: (itemCode: string, steps: RoutingStep[]) =>
        run('routing', 'manage_products', [itemCode, steps], (s, a) => inventory.saveItemRouting(s, itemCode, steps, a)),
      saveOperationsList: (ops: OperationDef[]) =>
        run('operations', 'manage_products', ops, (s, a) => inventory.saveOperationsList(s, ops, a)),
      saveQcTemplate: (tpl: Omit<QcTemplate, 'id'> & { id?: string }) =>
        run('qcTemplate', ['manage_qc', 'manage_products'], tpl, (s, a) => inventory.saveQcTemplate(s, tpl, a)),

      // Customers and orders
      createCustomer: (input: Omit<Customer, 'id'> & { id?: string }) =>
        run('customer', 'manage_orders', input, (s, a) => orders.saveCustomer(s, input, a)),
      deleteCustomer: (id: string, reason: string) => run('deleteCustomer', 'manage_orders', id, (s, a) => orders.deleteCustomer(s, id, reason, a)),
      createCustomerOrder: (input: orders.CreateCustomerOrderInput) =>
        run('order', 'manage_orders', input, (s, a) => orders.createCustomerOrder(s, input, a)),
      updateCustomerOrder: (orderId: string, input: Parameters<typeof orders.updateCustomerOrder>[2]) =>
        run('orderUpdate', 'manage_orders', [orderId, input], (s, a) => orders.updateCustomerOrder(s, orderId, input, a)),
      updateOrderStatus: (orderId: string, status: OrderStatus, remarks: string) =>
        run('orderStatus', 'manage_orders', [orderId, status], (s, a) => {
          if (status === 'Closed') return orders.closeOrder(s, orderId, remarks, a);
          if (status === 'Cancelled') return orders.cancelOrder(s, orderId, remarks, a);
          return { ok: false, error: 'The order status follows production, quality, packing and delivery entries.' };
        }),
      shortCloseOrder: (orderId: string, reason: string) =>
        run('shortClose', 'manage_orders', orderId, (s, a) => orders.shortCloseOrder(s, orderId, reason, a)),
      deleteCustomerOrder: (orderId: string, reason: string) =>
        run('deleteOrder', 'manage_orders', orderId, (s, a) => orders.deleteCustomerOrder(s, orderId, reason, a)),
      addOrderPayment: (orderId: string, payment: Omit<OrderPayment, 'id'>) =>
        run('payment', ['manage_finance', 'manage_orders'], [orderId, payment], (s, a) => orders.addOrderPayment(s, orderId, payment, a)),
      addOrderDocument: (orderId: string, doc: Omit<OrderDocument, 'id' | 'uploadedBy' | 'uploadedAt'>) =>
        run('document', ['manage_orders', 'manage_production', 'manage_dispatch', 'manage_qc', 'manage_finance', 'manage_procurement', 'manage_inventory'], [orderId, doc.name], (s, a) =>
          orders.addOrderDocument(s, orderId, doc, a)
        ),

      // Estimates
      saveOrderEstimate: (estimate: OrderEstimate, reason?: string) =>
        run('estimate', 'manage_estimates', [estimate, reason], (s, a) => estimates.saveOrderEstimate(s, estimate, reason, a)),
      approveOrderEstimate: (orderId: string) =>
        run('estimateApprove', 'approve_estimates', orderId, (s, a) => estimates.approveOrderEstimate(s, orderId, a)),
      rejectOrderEstimate: (orderId: string, reason: string) =>
        run('estimateReject', 'approve_estimates', [orderId, reason], (s, a) => estimates.rejectOrderEstimate(s, orderId, reason, a)),
      reviseApprovedEstimate: (orderId: string, reason: string) =>
        run('estimateRevise', 'manage_estimates', [orderId, reason], (s, a) => estimates.reviseApprovedEstimate(s, orderId, reason, a)),
      reserveOrderMaterials: (orderId: string) =>
        run('reserve', ['manage_inventory', 'manage_estimates', 'manage_production'], orderId, (s, a) => estimates.reserveOrderMaterials(s, orderId, a)),

      // Procurement
      upsertSupplier: (supplier: Omit<Supplier, 'id'> & { id?: string }) =>
        run('supplier', 'manage_procurement', supplier, (s, a) => inventory.upsertSupplier(s, supplier, a)),
      createPurchaseRequisition: (input: { orderId?: string; itemCode: string; requestedQty: number; remarks: string }) =>
        run('pr', ['manage_procurement', 'manage_inventory', 'manage_production', 'manage_estimates'], input, (s, a) =>
          inventory.createPurchaseRequisition(s, input, a)
        ),
      requestShortages: (orderId: string) =>
        run('shortages', ['manage_procurement', 'manage_inventory', 'manage_production', 'manage_estimates'], orderId, (s, a) =>
          inventory.requestShortages(s, orderId, a)
        ),
      cancelPurchaseRequisition: (prId: string) =>
        run('prCancel', 'manage_procurement', prId, (s, a) => inventory.cancelPurchaseRequisition(s, prId, a)),
      createPurchaseOrder: (input: inventory.CreatePoInput) =>
        run('po', 'manage_procurement', input, (s, a) => inventory.createPurchaseOrder(s, input, a)),
      cancelPurchaseOrder: (poId: string, reason: string) =>
        run('poCancel', 'manage_procurement', poId, (s, a) => inventory.cancelPurchaseOrder(s, poId, reason, a)),
      receivePurchaseOrderItem: (input: inventory.ReceiveGrnInput) =>
        run('grn', ['manage_procurement', 'manage_inventory'], input, (s, a) => inventory.receivePurchaseOrderItem(s, input, a)),
      updatePoPaymentStatus: (poId: string, status: PurchaseOrder['paymentStatus']) =>
        run('poPayment', ['manage_finance', 'manage_procurement'], [poId, status], (s, a) => inventory.updatePoPaymentStatus(s, poId, status, a)),

      // People, machines, expenses
      upsertEmployee: (emp: Omit<Employee, 'id'> & { id?: string }) =>
        run('employee', 'manage_workforce', emp, (s, a) => production.saveEmployee(s, emp, a)),
      addLabourEntry: (input: production.AddLabourInput) =>
        run('labour', 'manage_workforce', input, (s, a) => production.addLabourEntry(s, input, a)),
      addMachineUsageLog: (input: production.AddMachineUsageInput) =>
        run('machineLog', 'manage_production', input, (s, a) => production.addMachineUsageLog(s, input, a)),
      addOrderExpense: (input: production.AddExpenseInput) =>
        run('expense', 'manage_finance', input, (s, a) => production.addOrderExpense(s, input, a)),
      setExpensePaymentStatus: (id: string, status: OrderExpense['paymentStatus']) =>
        run('expensePayment', 'manage_finance', [id, status], (s, a) => production.setExpensePaymentStatus(s, id, status, a)),
      reverseEntry: (kind: fulfilment.ReversibleKind, id: string, reason: string) =>
        run('reverse', REVERSAL_PERMISSION[kind], [kind, id], (s, a) => fulfilment.reverseEntry(s, kind, id, reason, a)),

      // Quality, packing, dispatch, delivery
      recordQualityInspection: (input: fulfilment.RecordQcInput) =>
        run('qc', 'manage_qc', input, (s, a) => fulfilment.recordQualityInspection(s, input, a, hasPermission(a.role, 'release_qc'))),
      decideHeldBatch: (qcId: string, decision: 'release' | 'reject', remarks: string) =>
        run('qcDecide', 'release_qc', [qcId, decision], (s, a) => fulfilment.decideHeldBatch(s, qcId, decision, remarks, a)),
      recordPackaging: (input: fulfilment.RecordPackagingInput) =>
        run('pack', ['manage_dispatch', 'manage_production'], input, (s, a) => fulfilment.recordPackaging(s, input, a)),
      recordDispatch: (input: fulfilment.RecordDispatchInput) =>
        run('dispatch', 'manage_dispatch', input, (s, a) => fulfilment.recordDispatch(s, input, a)),
      cancelDispatch: (dispatchId: string, reason: string) =>
        run('dispatchCancel', 'manage_dispatch', dispatchId, (s, a) => fulfilment.cancelDispatch(s, dispatchId, reason, a)),
      confirmDelivery: (dispatchId: string, qty: number, acknowledgement: string, podRef: string) =>
        run('delivery', 'manage_dispatch', [dispatchId, qty, podRef], (s, a) =>
          fulfilment.confirmDelivery(s, dispatchId, qty, acknowledgement, podRef, a)
        ),

      // Whole data set
      importErpJson: (rawJson: string): ActionResult =>
        startOver(run('import', 'reset_data', rawJson.length, (s) => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(rawJson);
          } catch {
            return { ok: false, error: 'This file is not valid JSON.' };
          }
          if (!isValidErpState(parsed)) return { ok: false, error: 'This file is not a Sky King ERP backup.' };
          if (!keepCopy(s)) return { ok: false, error: 'Browser storage is too full to keep a copy of the current data. Nothing was imported.' };
          return { ok: true, state: { ...upgradeState(parsed) }, message: 'Backup imported. The previous data is kept in this browser.' };
        })),
      resetErpData: () =>
        startOver(run('reset', 'reset_data', 'reset', (s) =>
          keepCopy(s)
            ? { ok: true, state: createSeededState(), message: 'Demo data restored. The previous data is kept in this browser.' }
            : { ok: false, error: 'Browser storage is too full to keep a copy of the current data. Export a backup first.' }
        )),
    }),
    [run, startOver]
  );

  const exportErpJson = useCallback(() => JSON.stringify(store.get(), null, 2), [store]);
  const can = useCallback((p: ErpPermission) => hasPermission(actorRole, p), [actorRole]);
  const reconciliationAudit = useMemo(() => auditLotReconciliation(data.jobLots), [data.jobLots]);

  return useMemo(
    () => ({
      state, view, isNewOrderModalOpen, setIsNewOrderModalOpen, moveModalTarget, toasts, addToast, dismissToast, reconciliationAudit, lastSavedAt, exportErpJson, can, canOpen,
      ...ui,
      ...actions,
    }),
    [
      state, view, isNewOrderModalOpen, moveModalTarget, toasts, addToast, dismissToast, reconciliationAudit, lastSavedAt, exportErpJson, can, canOpen, ui, actions,
    ]
  );
}

function keepCopy(state: ErpPersistentState): boolean {
  try {
    localStorage.setItem(RESET_BACKUP_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

const ErpContext = createContext<ReturnType<typeof useErpValue> | undefined>(undefined);

export function ErpProvider({ children }: { children: React.ReactNode }) {
  const value = useErpValue();
  return <ErpContext.Provider value={value}>{children}</ErpContext.Provider>;
}

export function useErp() {
  const ctx = useContext(ErpContext);
  if (!ctx) throw new Error('useErp must be used within an ErpProvider');
  return ctx;
}
