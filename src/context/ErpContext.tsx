import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  createInitialErpState,
  formatQty,
  TODAY_ISO,
} from '../data/initialErpData';
import {
  BomMaster,
  Customer,
  CustomerOrder,
  DispatchRecord,
  Employee,
  ErpPersistentState,
  ErpTab,
  ExpenseCategory,
  GoodsReceipt,
  InventoryTxnType,
  ItemMaster,
  JobLot,
  LabourEntry,
  LotTransaction,
  MachineUsageLog,
  MaterialIssueLog,
  MesSubTab,
  OperationDef,
  OrderDocument,
  OrderExpense,
  OrderPayment,
  OrderStatus,
  PackagingRecord,
  PurchaseOrder,
  PurchaseRequisition,
  QualityCheckParam,
  QualityInspection,
  RoutingStep,
  Supplier,
  ToastMessage,
  UserRole,
  WastageLog,
  WorkOrder,
  WorkOrderPartRequirement,
  WorkOrderStatus,
} from '../types/erp';
import {
  auditLotReconciliation,
  getLatestBomForItem,
  getLotNodeActiveQty,
  getWorkOrderClosureReadiness,
  getWorkOrderCompletionStats,
  ReconciliationAuditResult,
  roundByUom,
} from '../utils/lotEngine';
import { round2 } from '../utils/costingEngine';
import {
  appendAudit,
  applyInventoryTxn,
  buildOrderBomSnapshot,
  canDeleteCustomerOrder,
  canDeleteInventoryItem,
  nowTimestampLabel,
} from '../utils/erpTransactions';
import { ErpPermission, hasPermission } from '../utils/permissions';
import { useAuth } from './AuthContext';

const STORAGE_KEY = 'sky_king_packing_erp_v3';
const LEGACY_STORAGE_KEY_V2 = 'sky_king_packing_erp_v2';
const TAB_STORAGE_KEY = 'sky_king_packing_tab_v1';

export interface NewWorkOrderInput {
  customer: string;
  soRef: string;
  orderId?: string;
  productCode: string;
  requiredQty: number;
  machineId: string;
  shift: string;
  priority: 'High (Urgent)' | 'Normal' | 'Low';
  supervisor: string;
}

export interface MoveLotInput {
  woNumber: string;
  lotId: string;
  qtyMoved: number;
  toOp: number;
  qtyOk: number;
  qtyRejected: number;
  qtyRework: number;
  actualCycleSec: number;
  actualSetupMin: number;
  manpowerActual?: number;
  workCentre: string;
  operator: string;
  approvedBy: string;
  remarks: string;
  isReturnToStore?: boolean;
}

export interface SaveProductSetupInput {
  item: Omit<ItemMaster, 'dataSource'>;
  bomLines: Array<{
    childItemCode: string;
    qtyPer: number;
    scrapPct: number;
  }>;
  routingSteps: RoutingStep[];
}

export interface MaterialIssueInput {
  woNumber: string;
  orderId?: string;
  itemCode: string;
  openingQty: number;
  additionalQty: number;
  returnedQty: number;
  wastageQty: number;
  scrapType: string;
}

export interface CreateCustomerOrderInput {
  customerId?: string;
  customerName: string;
  customerContact: string;
  customerAddress: string;
  orderDate: string;
  expectedDeliveryDate: string;
  productCode: string;
  productSpec: string;
  orderQty: number;
  unitSellingPrice: number;
  discountAmount?: number;
  advancePayment?: number;
  paymentTerms: string;
  priority: 'High (Urgent)' | 'Normal' | 'Low';
  specialInstructions: string;
}

export interface InventoryOpInput {
  type: InventoryTxnType;
  itemCode: string;
  qty: number;
  unitCost?: number;
  warehouse?: string;
  referenceId?: string;
  orderId?: string;
  remarks: string;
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

export interface ReceiveGrnInput {
  poId: string;
  itemCode: string;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  remarks: string;
}

export interface AddLabourInput {
  date: string;
  orderId?: string;
  woNumber: string;
  operationCode: string;
  employeeId: string;
  shift: string;
  regularHours: number;
  overtimeHours: number;
  completedQty: number;
  remarks: string;
}

export interface AddMachineUsageInput {
  date: string;
  orderId?: string;
  woNumber: string;
  machineId: string;
  startTime: string;
  endTime: string;
  actualHours: number;
  downtimeHours: number;
  energyKwh: number;
  maintenanceCost: number;
  remarks: string;
}

export interface AddExpenseInput {
  orderId: string;
  woNumber?: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  date: string;
  vendorOrEmployee: string;
  paymentStatus: 'Pending' | 'Paid';
  documentRef: string;
}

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
}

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

interface ActionResult {
  ok: boolean;
  error?: string;
  id?: string;
}

interface ErpContextValue {
  state: ErpPersistentState;
  activeTab: ErpTab;
  setActiveTab: (tab: ErpTab) => void;
  mesSubTab: MesSubTab;
  setMesSubTab: (sub: MesSubTab) => void;
  setSelectedFy: (fy: string) => void;
  setSelectedWoId: (woNumber: string) => void;
  setSelectedMaterialWoId: (woNumber: string) => void;
  setSelectedOrderId: (orderId: string) => void;
  openOrderDetails: (orderId: string) => void;
  isNewOrderModalOpen: boolean;
  setIsNewOrderModalOpen: (open: boolean) => void;
  moveModalTarget: { woNumber: string; lotId?: string } | null;
  openMoveModal: (woNumber: string, lotId?: string) => void;
  closeMoveModal: () => void;
  toasts: ToastMessage[];
  addToast: (message: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  reconciliationAudit: ReconciliationAuditResult;
  // Existing work order & master actions
  createWorkOrder: (input: NewWorkOrderInput) => ActionResult;
  executeLotMove: (input: MoveLotInput) => ActionResult;
  closeWorkOrder: (woNumber: string, approvedBy: string) => ActionResult;
  updateWorkOrderStatus: (woNumber: string, status: WorkOrderStatus) => void;
  commitMaterialIssue: (input: MaterialIssueInput) => ActionResult;
  restockItem: (itemCode: string, addQty: number) => void;
  toggleMachineStatus: (machineId: string) => void;
  upsertItem: (item: Omit<ItemMaster, 'dataSource'> & { dataSource?: 'seeded' | 'user' }) => ActionResult;
  deleteInventoryItem: (itemCode: string) => ActionResult;
  saveFullProductSetup: (input: SaveProductSetupInput) => ActionResult & { savedCode?: string };
  saveBomMaster: (bom: BomMaster) => ActionResult;
  saveItemRouting: (itemCode: string, steps: RoutingStep[]) => ActionResult;
  saveOperationsList: (ops: OperationDef[]) => ActionResult;
  openMesForWorkOrder: (woNumber: string) => void;
  // New End-to-End ERP Actions
  createCustomer: (input: Omit<Customer, 'id'>) => ActionResult;
  createCustomerOrder: (input: CreateCustomerOrderInput) => ActionResult;
  updateOrderStatus: (orderId: string, status: OrderStatus, remarks: string) => ActionResult;
  deleteCustomerOrder: (orderId: string) => ActionResult;
  addOrderPayment: (orderId: string, payment: Omit<OrderPayment, 'id'>) => ActionResult;
  addOrderDocument: (orderId: string, doc: Omit<OrderDocument, 'id' | 'uploadedBy' | 'uploadedAt'>) => ActionResult;
  createWorkOrderForOrder: (orderId: string, machineId?: string) => ActionResult;
  recordInventoryOp: (input: InventoryOpInput) => ActionResult;
  upsertSupplier: (supplier: Omit<Supplier, 'id'> & { id?: string }) => ActionResult;
  createPurchaseRequisition: (input: { orderId?: string; itemCode: string; requestedQty: number; remarks: string }) => ActionResult;
  createPurchaseOrder: (input: CreatePoInput) => ActionResult;
  receivePurchaseOrderItem: (input: ReceiveGrnInput) => ActionResult;
  updatePoPaymentStatus: (poId: string, status: PurchaseOrder['paymentStatus']) => ActionResult;
  upsertEmployee: (emp: Omit<Employee, 'id'> & { id?: string }) => ActionResult;
  addLabourEntry: (input: AddLabourInput) => ActionResult;
  addMachineUsageLog: (input: AddMachineUsageInput) => ActionResult;
  addOrderExpense: (input: AddExpenseInput) => ActionResult;
  updateOrderExpense: (expenseId: string, updates: Partial<Pick<OrderExpense, 'amount' | 'description' | 'category' | 'paymentStatus'>>) => ActionResult;
  deleteOrderExpense: (expenseId: string) => ActionResult;
  recordQualityInspection: (input: RecordQcInput) => ActionResult;
  recordPackaging: (input: RecordPackagingInput) => ActionResult;
  recordDispatch: (input: RecordDispatchInput) => ActionResult;
  confirmDelivery: (dispatchId: string, deliveredQty: number, acknowledgement: string, podRef: string) => ActionResult;
  exportErpJson: () => string;
  importErpJson: (rawJson: string) => ActionResult;
  resetErpData: () => void;
  lastSavedAt: string;
}

const ErpContext = createContext<ErpContextValue | undefined>(undefined);

function isValidErpState(candidate: unknown): candidate is ErpPersistentState {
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

function hydrateWithDefaults(parsed: ErpPersistentState): ErpPersistentState {
  const defaults = createInitialErpState();
  return {
    ...defaults,
    ...parsed,
    counters: { ...defaults.counters, ...parsed.counters },
    customers: Array.isArray(parsed.customers) && parsed.customers.length > 0 ? parsed.customers : defaults.customers,
    suppliers: Array.isArray(parsed.suppliers) && parsed.suppliers.length > 0 ? parsed.suppliers : defaults.suppliers,
    customerOrders: Array.isArray(parsed.customerOrders) ? parsed.customerOrders : defaults.customerOrders,
    inventoryTransactions: Array.isArray(parsed.inventoryTransactions) ? parsed.inventoryTransactions : defaults.inventoryTransactions,
    purchaseRequisitions: Array.isArray(parsed.purchaseRequisitions) ? parsed.purchaseRequisitions : defaults.purchaseRequisitions,
    purchaseOrders: Array.isArray(parsed.purchaseOrders) ? parsed.purchaseOrders : defaults.purchaseOrders,
    goodsReceipts: Array.isArray(parsed.goodsReceipts) ? parsed.goodsReceipts : defaults.goodsReceipts,
    employees: Array.isArray(parsed.employees) && parsed.employees.length > 0 ? parsed.employees : defaults.employees,
    labourEntries: Array.isArray(parsed.labourEntries) ? parsed.labourEntries : defaults.labourEntries,
    machineUsageLogs: Array.isArray(parsed.machineUsageLogs) ? parsed.machineUsageLogs : defaults.machineUsageLogs,
    orderExpenses: Array.isArray(parsed.orderExpenses) ? parsed.orderExpenses : defaults.orderExpenses,
    qualityInspections: Array.isArray(parsed.qualityInspections) ? parsed.qualityInspections : defaults.qualityInspections,
    packagingRecords: Array.isArray(parsed.packagingRecords) ? parsed.packagingRecords : defaults.packagingRecords,
    dispatchRecords: Array.isArray(parsed.dispatchRecords) ? parsed.dispatchRecords : defaults.dispatchRecords,
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : defaults.auditLogs,
    selectedOrderId: parsed.selectedOrderId || defaults.selectedOrderId,
  };
}

function loadStoredState(): ErpPersistentState {
  try {
    const rawV3 = localStorage.getItem(STORAGE_KEY);
    if (rawV3) {
      const parsed = JSON.parse(rawV3);
      if (isValidErpState(parsed)) return hydrateWithDefaults(parsed);
    }
    const rawV2 = localStorage.getItem(LEGACY_STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (isValidErpState(parsed)) return hydrateWithDefaults(parsed);
    }
    return createInitialErpState();
  } catch {
    return createInitialErpState();
  }
}

const VALID_TABS: ErpTab[] = [
  'dashboard',
  'orders',
  'mes',
  'products',
  'materials',
  'procurement',
  'workforce',
  'machines-costing',
  'reports',
  'access',
];

function loadStoredTab(): ErpTab {
  try {
    const saved = localStorage.getItem(TAB_STORAGE_KEY) as ErpTab | null;
    if (saved && VALID_TABS.includes(saved)) {
      return saved;
    }
    return 'dashboard';
  } catch {
    return 'dashboard';
  }
}

export function ErpProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const actorName = user?.displayName || 'System';
  const actorRole: UserRole = user?.role || 'Operator';

  const [state, setState] = useState<ErpPersistentState>(loadStoredState);
  const [activeTab, setActiveTabState] = useState<ErpTab>(loadStoredTab);
  const [mesSubTab, setMesSubTab] = useState<MesSubTab>('wip-matrix');
  const [isNewOrderModalOpen, setIsNewOrderModalOpen] = useState(false);
  const [moveModalTarget, setMoveModalTarget] = useState<{ woNumber: string; lotId?: string } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [state]);

  const reconciliationAudit = useMemo(
    () => auditLotReconciliation(state.jobLots),
    [state.jobLots]
  );

  const setActiveTab = useCallback((tab: ErpTab) => {
    setActiveTabState(tab);
    try {
      localStorage.setItem(TAB_STORAGE_KEY, tab);
    } catch {
      // Ignore storage error
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    (message: string, type: ToastMessage['type'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
      setTimeout(() => {
        dismissToast(id);
      }, 4200);
    },
    [dismissToast]
  );

  const checkPerm = useCallback(
    (perm: ErpPermission): ActionResult | null => {
      if (hasPermission(actorRole, perm)) return null;
      const msg = `Permission denied: your role (${actorRole}) cannot perform this action.`;
      addToast(msg, 'error');
      return { ok: false, error: msg };
    },
    [actorRole, addToast]
  );

  const setSelectedFy = useCallback(
    (fy: string) => {
      setState((prev) => {
        const firstInFy = prev.workOrders.find((w) => w.fy === fy);
        return {
          ...prev,
          selectedFy: fy,
          selectedWoId: firstInFy ? firstInFy.woNumber : prev.selectedWoId,
          selectedMaterialWoId: firstInFy ? firstInFy.woNumber : prev.selectedMaterialWoId,
        };
      });
      addToast(`Switched financial view to ${fy}.`, 'info');
    },
    [addToast]
  );

  const setSelectedWoId = useCallback((woNumber: string) => {
    setState((prev) => ({ ...prev, selectedWoId: woNumber }));
  }, []);

  const setSelectedMaterialWoId = useCallback((woNumber: string) => {
    setState((prev) => ({ ...prev, selectedMaterialWoId: woNumber }));
  }, []);

  const setSelectedOrderId = useCallback((orderId: string) => {
    setState((prev) => ({ ...prev, selectedOrderId: orderId }));
  }, []);

  const openOrderDetails = useCallback(
    (orderId: string) => {
      setState((prev) => ({ ...prev, selectedOrderId: orderId }));
      setActiveTab('orders');
    },
    [setActiveTab]
  );

  const openMoveModal = useCallback((woNumber: string, lotId?: string) => {
    setMoveModalTarget({ woNumber, lotId });
  }, []);

  const closeMoveModal = useCallback(() => {
    setMoveModalTarget(null);
  }, []);

  const openMesForWorkOrder = useCallback(
    (woNumber: string) => {
      setState((prev) => ({ ...prev, selectedWoId: woNumber }));
      setMesSubTab('wip-matrix');
      setActiveTab('mes');
    },
    [setActiveTab]
  );

  // === WORK ORDERS & LOT MODEL (PRESERVED) ===
  const createWorkOrder = useCallback(
    (input: NewWorkOrderInput): ActionResult => {
      const denied = checkPerm('manage_production');
      if (denied) return denied;

      let createdWoNumber = '';
      let createdBatch = '';
      let hasStock = true;

      setState((prev) => {
        const nextWoSeq = prev.counters.woSeq + 1;
        const woSeqStr = String(nextWoSeq).padStart(5, '0');
        const fyYearStart = prev.selectedFy.slice(3, 7) || '2026';
        const woNumber = `SKP-WO-${fyYearStart}-${woSeqStr}`;
        const batchNumber = `SKP-BAT-${fyYearStart}-${woSeqStr}`;
        createdWoNumber = woNumber;
        createdBatch = batchNumber;

        const prodItem = prev.items.find((p) => p.code === input.productCode) || prev.items[0];
        const qty = roundByUom(Math.max(1, input.requiredQty), prodItem.uom);

        const latestBom = getLatestBomForItem(prodItem.code, prev.boms, TODAY_ISO);
        const parts: WorkOrderPartRequirement[] = [
          { itemCode: prodItem.code, uom: prodItem.uom, requiredQty: qty },
        ];

        if (latestBom) {
          for (const line of latestBom.lines) {
            const childItem = prev.items.find((i) => i.code === line.childItemCode);
            if (!childItem) continue;
            const grossFactor = 1 + (line.scrapPct || 0) / 100;
            const needed = roundByUom(qty * line.qtyPer * grossFactor, childItem.uom);
            if (childItem.stockFree < needed) hasStock = false;
            if (childItem.type === 'part') {
              parts.push({
                itemCode: childItem.code,
                uom: childItem.uom,
                requiredQty: roundByUom(qty * line.qtyPer, childItem.uom),
              });
            }
          }
        }

        const masterRouting = prev.routings[prodItem.code];
        const copiedRouting: RoutingStep[] =
          masterRouting && masterRouting.length > 0
            ? masterRouting.map((s) => ({ ...s }))
            : prev.operations.slice(0, 4).map((op, i) => ({
                seqNo: (i + 1) * 10,
                opCode: op.opCode,
                opName: op.name,
                workCentre: op.defaultWorkCentre,
                cycleTimePerPcSec: 10,
                setupTimeMin: 15,
                isOutsourced: false,
              }));

        let runningLotSeq = prev.counters.lotSeq;
        const newLots: JobLot[] = parts.map((part) => {
          runningLotSeq += 1;
          return {
            lotId: `SKP-LOT-${fyYearStart}-${String(runningLotSeq).padStart(5, '0')}`,
            woNo: woNumber,
            itemCode: part.itemCode,
            uom: part.uom,
            initialQty: part.requiredQty,
            parentLotId: null,
            currentOpSeq: 0,
            status: 'Free',
            scrapQty: 0,
            deliveredQty: 0,
            returnedQty: 0,
            dataSource: 'user',
          };
        });

        const newWo: WorkOrder = {
          woNumber,
          batchNumber,
          fy: prev.selectedFy,
          orderId: input.orderId,
          customer: input.customer.trim(),
          soRef: input.soRef.trim(),
          productCode: prodItem.code,
          uom: prodItem.uom,
          requiredQty: qty,
          parts,
          routing: copiedRouting,
          machineId: input.machineId,
          shift: input.shift,
          operator: 'Suresh Makwana',
          supervisor: input.supervisor.trim(),
          status: hasStock ? 'Ready for Production' : 'Material Pending',
          priority: input.priority,
          labourCost: 0,
          machineCost: 0,
          overheadCost: 0,
          createdAt: TODAY_ISO,
          dataSource: 'user',
        };

        const nextOrders = input.orderId
          ? prev.customerOrders.map((o) =>
              o.orderId === input.orderId
                ? {
                    ...o,
                    linkedWoNumbers: [...o.linkedWoNumbers, woNumber],
                    status: (o.status === 'Material Ready' || o.status === 'Confirmed' || o.status === 'Planning'
                      ? 'Production In Progress'
                      : o.status) as OrderStatus,
                    statusHistory: [
                      ...o.statusHistory,
                      {
                        id: `SH-${Date.now()}`,
                        status: 'Production In Progress' as OrderStatus,
                        changedBy: actorName,
                        timestamp: nowTimestampLabel(),
                        remarks: `Linked production job ${woNumber} created.`,
                      },
                    ],
                  }
                : o
            )
          : prev.customerOrders;

        const audit = appendAudit(
          prev,
          actorName,
          actorRole,
          'CREATE',
          'WorkOrder',
          woNumber,
          `Created WO for ${prodItem.code} (${qty} ${prodItem.uom})${input.orderId ? ` linked to ${input.orderId}` : ''}.`
        );

        return {
          ...prev,
          counters: {
            ...prev.counters,
            woSeq: nextWoSeq,
            lotSeq: runningLotSeq,
            auditSeq: audit.nextAuditSeq,
          },
          selectedWoId: woNumber,
          workOrders: [newWo, ...prev.workOrders],
          jobLots: [...prev.jobLots, ...newLots],
          customerOrders: nextOrders,
          auditLogs: audit.auditLogs,
        };
      });

      setIsNewOrderModalOpen(false);
      addToast(
        `Created ${createdWoNumber} (${createdBatch}) — ${hasStock ? 'Ready for Production' : 'Material Pending'}`,
        hasStock ? 'success' : 'warn'
      );
      return { ok: true, id: createdWoNumber };
    },
    [addToast, checkPerm, actorName, actorRole]
  );

  const createWorkOrderForOrder = useCallback(
    (orderId: string, machineId?: string): ActionResult => {
      const order = state.customerOrders.find((o) => o.orderId === orderId);
      if (!order) return { ok: false, error: 'Order not found.' };
      return createWorkOrder({
        orderId: order.orderId,
        customer: order.customerName,
        soRef: order.orderId,
        productCode: order.productCode,
        requiredQty: order.orderQty,
        machineId: machineId || state.machines[0]?.id || 'MTR-CNC-01',
        shift: 'Shift A (06:00 - 14:00)',
        priority: order.priority,
        supervisor: actorName,
      });
    },
    [state.customerOrders, state.machines, createWorkOrder, actorName]
  );

  const executeLotMove = useCallback(
    (input: MoveLotInput): ActionResult => {
      const targetWo = state.workOrders.find((w) => w.woNumber === input.woNumber);
      if (!targetWo) {
        addToast(`Work Order ${input.woNumber} not found.`, 'error');
        return { ok: false, error: `Work Order ${input.woNumber} not found.` };
      }
      if (targetWo.status === 'Closed') {
        const msg = `${targetWo.woNumber} is Closed. Reopen or create a new order to move quantities.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      const sourceLot = state.jobLots.find(
        (l) => l.lotId === input.lotId && l.woNo === input.woNumber
      );
      if (!sourceLot) {
        addToast(`Lot ${input.lotId} not found on ${input.woNumber}.`, 'error');
        return { ok: false, error: `Lot ${input.lotId} not found.` };
      }

      const activeQty = getLotNodeActiveQty(sourceLot, state.jobLots);
      const qtyMoved = Number(input.qtyMoved);
      const qtyOk = Number(input.qtyOk);
      const qtyRejected = Number(input.qtyRejected);
      const qtyRework = Number(input.qtyRework);

      if (!(qtyMoved > 0)) return { ok: false, error: 'Quantity to move must be greater than zero.' };
      if (qtyMoved - activeQty > 0.001) {
        const msg = `Cannot move ${formatQty(qtyMoved, sourceLot.uom)} ${sourceLot.uom}: only ${formatQty(activeQty, sourceLot.uom)} available.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      if (
        sourceLot.uom === 'pcs' &&
        (!Number.isInteger(qtyMoved) || !Number.isInteger(qtyOk) || !Number.isInteger(qtyRejected) || !Number.isInteger(qtyRework))
      ) {
        const msg = 'Piece-tracked items require whole integer quantities.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      if (qtyOk < 0 || qtyRejected < 0 || qtyRework < 0) {
        return { ok: false, error: 'Quantities cannot be negative.' };
      }

      const breakdownSum = Number((qtyOk + qtyRejected + qtyRework).toFixed(4));
      const gap = Number((qtyMoved - breakdownSum).toFixed(4));
      if (Math.abs(gap) > 0.001) {
        const msg = `Reconciliation blocked: OK (${qtyOk}) + Rejected (${qtyRejected}) + Rework (${qtyRework}) = ${breakdownSum}, gap: ${gap > 0 ? `+${gap}` : gap}.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      let successToast = '';

      setState((prev) => {
        const nextTxnSeq = prev.counters.txnSeq + 1;
        let nextLotSeq = prev.counters.lotSeq;
        let nextWastageSeq = prev.counters.wastageSeq;

        const fyYear = targetWo.fy.slice(3, 7) || '2026';
        const txnId = `SKP-TXN-${fyYear}-${String(nextTxnSeq).padStart(5, '0')}`;
        const shortWo = targetWo.woNumber.replace('SKP-WO-', '').replace(/[^A-Z0-9]/gi, '');
        const opCodeTag = input.isReturnToStore ? 'RET' : input.toOp === 9999 ? 'OPFG' : `OP${input.toOp}`;
        const peCode = `SKP-PE-${shortWo}-${opCodeTag}-${String(nextTxnSeq).padStart(3, '0')}`;

        const updatedLots = prev.jobLots.map((l) => ({ ...l }));
        const lotIdx = updatedLots.findIndex((l) => l.lotId === sourceLot.lotId);
        const targetLot = updatedLots[lotIdx];
        const newChildLots: JobLot[] = [];
        let primaryChildLotId: string | null = null;

        if (input.isReturnToStore) {
          targetLot.returnedQty = roundByUom(targetLot.returnedQty + qtyMoved, targetLot.uom);
        } else {
          if (qtyRejected > 0) {
            targetLot.scrapQty = roundByUom(targetLot.scrapQty + qtyRejected, targetLot.uom);
          }

          if (qtyOk > 0) {
            if (input.toOp === 9999) {
              targetLot.deliveredQty = roundByUom(targetLot.deliveredQty + qtyOk, targetLot.uom);
              const remainingOnNode = getLotNodeActiveQty(targetLot, [...updatedLots, ...newChildLots]);
              if (remainingOnNode <= 0.0001 && targetLot.scrapQty === 0 && targetLot.returnedQty === 0) {
                targetLot.status = 'Delivered';
                targetLot.currentOpSeq = 9999;
              }
            } else {
              const hasExistingChildren = updatedLots.some((l) => l.parentLotId === targetLot.lotId);
              const canMoveInPlace =
                qtyMoved === activeQty &&
                qtyRejected === 0 &&
                qtyRework === 0 &&
                !hasExistingChildren &&
                targetLot.parentLotId !== null &&
                targetLot.scrapQty === 0 &&
                targetLot.deliveredQty === 0 &&
                targetLot.returnedQty === 0;

              if (canMoveInPlace) {
                targetLot.currentOpSeq = input.toOp;
                targetLot.status = input.toOp === 0 ? 'Free' : 'WIP';
              } else {
                nextLotSeq += 1;
                const childId = `SKP-LOT-${fyYear}-${String(nextLotSeq).padStart(5, '0')}`;
                primaryChildLotId = childId;
                newChildLots.push({
                  lotId: childId,
                  woNo: targetLot.woNo,
                  itemCode: targetLot.itemCode,
                  uom: targetLot.uom,
                  initialQty: roundByUom(qtyOk, targetLot.uom),
                  parentLotId: targetLot.lotId,
                  currentOpSeq: input.toOp,
                  status: input.toOp === 0 ? 'Free' : 'WIP',
                  scrapQty: 0,
                  deliveredQty: 0,
                  returnedQty: 0,
                  dataSource: 'user',
                });
              }
            }
          }

          if (qtyRework > 0) {
            nextLotSeq += 1;
            const rwLotId = `SKP-LOT-${fyYear}-${String(nextLotSeq).padStart(5, '0')}`;
            if (!primaryChildLotId) primaryChildLotId = rwLotId;
            newChildLots.push({
              lotId: rwLotId,
              woNo: targetLot.woNo,
              itemCode: targetLot.itemCode,
              uom: targetLot.uom,
              initialQty: roundByUom(qtyRework, targetLot.uom),
              parentLotId: targetLot.lotId,
              currentOpSeq: Math.max(10, targetLot.currentOpSeq || input.toOp || 10),
              status: 'Rework',
              scrapQty: 0,
              deliveredQty: 0,
              returnedQty: 0,
              dataSource: 'user',
            });
          }
        }

        const allLotsAfterMove = [...updatedLots, ...newChildLots];
        const txn: LotTransaction = {
          txnId,
          peCode,
          woNo: targetWo.woNumber,
          lotId: targetLot.lotId,
          childLotId: primaryChildLotId,
          itemCode: targetLot.itemCode,
          uom: targetLot.uom,
          fromOp: targetLot.currentOpSeq === 9999 ? 100 : sourceLot.currentOpSeq,
          toOp: input.isReturnToStore ? 0 : input.toOp,
          qtyMoved: roundByUom(qtyMoved, targetLot.uom),
          qtyOk: roundByUom(qtyOk, targetLot.uom),
          qtyRejected: roundByUom(qtyRejected, targetLot.uom),
          qtyRework: roundByUom(qtyRework, targetLot.uom),
          actualCycleSec: Number(input.actualCycleSec) || 0,
          actualSetupMin: Number(input.actualSetupMin) || 0,
          manpowerActual: Math.max(1, Number(input.manpowerActual) || 1),
          txnDate: TODAY_ISO,
          workCentre: input.workCentre || targetWo.machineId,
          operator: input.operator.trim() || targetWo.operator,
          approvedBy: input.approvedBy.trim() || targetWo.supervisor,
          remarks: input.remarks.trim(),
        };

        const item = prev.items.find((i) => i.code === targetLot.itemCode);
        const opStep = targetWo.routing.find((r) => r.seqNo === sourceLot.currentOpSeq);
        let nextWastageLogs = prev.wastageLogs;
        if (qtyRejected > 0 && item) {
          nextWastageSeq += 1;
          const wastageEntry: WastageLog = {
            id: `SKP-WST-${fyYear}-${String(nextWastageSeq).padStart(5, '0')}`,
            woNumber: targetWo.woNumber,
            orderId: targetWo.orderId,
            fy: targetWo.fy,
            itemCode: item.code,
            uom: item.uom,
            stageName: opStep ? opStep.opName : 'Shopfloor Operation',
            category: 'Operation Rejection',
            scrapType: 'Non-Reusable Scrap',
            inputQty: roundByUom(qtyMoved, item.uom),
            wastageQty: roundByUom(qtyRejected, item.uom),
            ratePerUnit: item.unitRate,
            loggedAt: TODAY_ISO,
          };
          nextWastageLogs = [wastageEntry, ...prev.wastageLogs];
        }

        const mach = prev.machines.find((m) => m.id === (input.workCentre || targetWo.machineId));
        const runHours =
          (qtyMoved * (Number(input.actualCycleSec) || 0)) / 3600 +
          (Number(input.actualSetupMin) || 0) / 60;
        const workersCount = Math.max(1, Number(input.manpowerActual) || opStep?.manpowerCount || 1);
        const hourlyLabourRate = opStep?.labourRatePerHr || 180;
        const addedLabour = Math.round(runHours * workersCount * hourlyLabourRate);
        const addedMachine = Math.round(runHours * (mach ? mach.hourlyCost : 480));
        const addedOverhead = Math.round((addedLabour + addedMachine) * 0.25);

        const nextStats = getWorkOrderCompletionStats(targetWo, allLotsAfterMove, prev.items);
        let nextWoStatus: WorkOrderStatus = targetWo.status;
        if (nextStats.completedQty >= targetWo.requiredQty && nextStats.wipQty === 0 && nextStats.freeQty === 0) {
          nextWoStatus = 'Completed';
        } else if (qtyRework > 0) {
          nextWoStatus = 'Rework Required';
        } else if (nextStats.wipQty > 0 || nextStats.completedQty > 0) {
          nextWoStatus = input.toOp === 90 ? 'Quality Inspection' : 'In Progress';
        }

        const updatedWos = prev.workOrders.map((w) =>
          w.woNumber === targetWo.woNumber
            ? {
                ...w,
                status: nextWoStatus,
                operator: input.operator.trim() || w.operator,
                labourCost: w.labourCost + addedLabour,
                machineCost: w.machineCost + addedMachine,
                overheadCost: w.overheadCost + addedOverhead,
              }
            : w
        );

        successToast = input.isReturnToStore
          ? `Returned ${formatQty(qtyMoved, targetLot.uom)} ${targetLot.uom} from ${targetLot.lotId} (${peCode}).`
          : `Moved ${formatQty(qtyMoved, targetLot.uom)} ${targetLot.uom} (${peCode}): ${qtyOk} OK${
              qtyRejected > 0 ? `, ${qtyRejected} scrap` : ''
            }${qtyRework > 0 ? `, ${qtyRework} rework` : ''}.`;

        return {
          ...prev,
          counters: {
            ...prev.counters,
            txnSeq: nextTxnSeq,
            lotSeq: nextLotSeq,
            wastageSeq: nextWastageSeq,
          },
          jobLots: allLotsAfterMove,
          lotTransactions: [txn, ...prev.lotTransactions],
          wastageLogs: nextWastageLogs,
          workOrders: updatedWos,
        };
      });

      if (successToast) addToast(successToast, 'success');
      setMoveModalTarget(null);
      return { ok: true };
    },
    [state.workOrders, state.jobLots, addToast]
  );

  const closeWorkOrder = useCallback(
    (woNumber: string, approvedBy: string): ActionResult => {
      const wo = state.workOrders.find((w) => w.woNumber === woNumber);
      if (!wo) return { ok: false, error: 'Work order not found.' };

      const readiness = getWorkOrderClosureReadiness(wo, state.jobLots, state.items);
      if (!readiness.canClose) {
        const msg = readiness.reasonIfBlocked || 'Order cannot be closed yet.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      setState((prev) => ({
        ...prev,
        workOrders: prev.workOrders.map((w) =>
          w.woNumber === woNumber
            ? { ...w, status: 'Closed', closedAt: TODAY_ISO, approvedBy: approvedBy.trim() || w.supervisor }
            : w
        ),
      }));
      addToast(`${woNumber} approved and closed.`, 'success');
      return { ok: true };
    },
    [state.workOrders, state.jobLots, state.items, addToast]
  );

  const updateWorkOrderStatus = useCallback(
    (woNumber: string, status: WorkOrderStatus) => {
      if (status === 'Closed') {
        closeWorkOrder(woNumber, actorName);
        return;
      }
      setState((prev) => ({
        ...prev,
        workOrders: prev.workOrders.map((wo) => (wo.woNumber === woNumber ? { ...wo, status } : wo)),
      }));
      addToast(`${woNumber} status changed to ${status}.`, 'info');
    },
    [addToast, closeWorkOrder, actorName]
  );

  // === MATERIAL ISSUE (SINGLE DEDUCTION + INVENTORY TRANSACTION LEDGER) ===
  const commitMaterialIssue = useCallback(
    (input: MaterialIssueInput): ActionResult => {
      const targetWo = state.workOrders.find((w) => w.woNumber === input.woNumber);
      if (!targetWo) {
        const msg = 'Please select a valid Work Order.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      const item = state.items.find((i) => i.code === input.itemCode);
      if (!item) return { ok: false, error: `Material ${input.itemCode} not found.` };

      const consumed = roundByUom(
        Math.max(0, input.openingQty + input.additionalQty - input.returnedQty),
        item.uom
      );
      if (consumed > item.stockFree + 0.001) {
        const msg = `Insufficient Free Stock for ${item.code}: tried ${formatQty(consumed, item.uom)} ${item.uom} vs ${formatQty(item.stockFree, item.uom)} free.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      setState((prev) => {
        const nextIssueSeq = prev.counters.issueSeq + 1;
        let nextWastageSeq = prev.counters.wastageSeq;
        const fyYear = targetWo.fy.slice(3, 7) || '2026';

        const bom = getLatestBomForItem(targetWo.productCode, prev.boms, targetWo.createdAt);
        const bomLine = bom?.lines.find((l) => l.childItemCode === item.code);
        const stdBomQty = bomLine ? roundByUom(targetWo.requiredQty * bomLine.qtyPer, item.uom) : 0;

        const issueEntry: MaterialIssueLog = {
          id: `SKP-MI-${fyYear}-${String(nextIssueSeq).padStart(5, '0')}`,
          woNumber: targetWo.woNumber,
          orderId: input.orderId || targetWo.orderId,
          fy: targetWo.fy,
          itemCode: item.code,
          uom: item.uom,
          stdBomQty,
          openingIssued: roundByUom(input.openingQty, item.uom),
          additionalIssued: roundByUom(input.additionalQty, item.uom),
          returnedQty: roundByUom(input.returnedQty, item.uom),
          consumedQty: consumed,
          wastageQty: roundByUom(Math.max(0, input.wastageQty), item.uom),
          unitRate: item.avgCost || item.unitRate,
          scrapType: input.scrapType,
          responsibleEmployee: actorName,
          loggedAt: TODAY_ISO,
        };

        const txnRes = applyInventoryTxn(prev, {
          type: 'Material Issue',
          itemCode: item.code,
          qtyDelta: -consumed,
          unitCost: item.avgCost || item.unitRate,
          referenceType: 'WorkOrder',
          referenceId: targetWo.woNumber,
          orderId: input.orderId || targetWo.orderId,
          woNumber: targetWo.woNumber,
          performedBy: actorName,
          remarks: `Issued to ${targetWo.woNumber} (Open ${input.openingQty} + Add ${input.additionalQty} - Ret ${input.returnedQty})`,
        });
        if (!txnRes.ok) return prev;

        let working = txnRes.nextState;
        let updatedWastage = working.wastageLogs;
        if (input.wastageQty > 0) {
          nextWastageSeq += 1;
          updatedWastage = [
            {
              id: `SKP-WST-${fyYear}-${String(nextWastageSeq).padStart(5, '0')}`,
              woNumber: targetWo.woNumber,
              orderId: input.orderId || targetWo.orderId,
              fy: targetWo.fy,
              itemCode: item.code,
              uom: item.uom,
              stageName: 'Material Preparation',
              category: 'Material Wastage',
              scrapType: input.scrapType,
              inputQty: Math.max(1, roundByUom(input.openingQty + input.additionalQty, item.uom)),
              wastageQty: roundByUom(input.wastageQty, item.uom),
              ratePerUnit: item.avgCost || item.unitRate,
              loggedAt: TODAY_ISO,
            },
            ...working.wastageLogs,
          ];
        }

        const audit = appendAudit(
          working,
          actorName,
          actorRole,
          'MATERIAL_ISSUE',
          'MaterialIssue',
          issueEntry.id,
          `Deducted ${consumed} ${item.uom} of ${item.code} for ${targetWo.woNumber}.`
        );

        return {
          ...working,
          counters: {
            ...working.counters,
            issueSeq: nextIssueSeq,
            wastageSeq: nextWastageSeq,
            auditSeq: audit.nextAuditSeq,
          },
          materialIssues: [issueEntry, ...working.materialIssues],
          wastageLogs: updatedWastage,
          auditLogs: audit.auditLogs,
        };
      });

      addToast(`Posted ${formatQty(consumed, item.uom)} ${item.uom} of ${item.code} to ${targetWo.woNumber}.`, 'success');
      return { ok: true };
    },
    [state.workOrders, state.items, addToast, actorName, actorRole]
  );

  const restockItem = useCallback(
    (itemCode: string, addQty: number) => {
      if (!(addQty > 0)) return;
      const item = state.items.find((i) => i.code === itemCode);
      if (!item) return;
      setState((prev) => {
        const res = applyInventoryTxn(prev, {
          type: 'Stock In',
          itemCode,
          qtyDelta: addQty,
          unitCost: item.avgCost || item.unitRate,
          referenceType: 'Manual',
          referenceId: 'RESTOCK',
          performedBy: actorName,
          remarks: 'Direct warehouse stock receipt',
        });
        return res.ok ? res.nextState : prev;
      });
      addToast(`Received +${formatQty(addQty, item.uom)} ${item.uom} into ${itemCode}.`, 'success');
    },
    [state.items, addToast, actorName]
  );

  const recordInventoryOp = useCallback(
    (input: InventoryOpInput): ActionResult => {
      const denied = checkPerm('manage_inventory');
      if (denied) return denied;
      if (input.qty <= 0) {
        addToast('Quantity must be greater than zero.', 'error');
        return { ok: false, error: 'Quantity must be greater than zero.' };
      }

      let failedError: string | null = null;
      setState((prev) => {
        const isDeduction =
          input.type === 'Stock Out' ||
          input.type === 'Scrap Entry' ||
          input.type === 'Material Issue' ||
          input.type === 'Dispatch Deduction';
        const isReserveOnly = input.type === 'Stock Reservation' || input.type === 'Stock Release';
        const qtyDelta = isReserveOnly ? 0 : isDeduction ? -input.qty : input.qty;
        const reserveDelta =
          input.type === 'Stock Reservation'
            ? input.qty
            : input.type === 'Stock Release'
            ? -input.qty
            : undefined;

        const res = applyInventoryTxn(prev, {
          type: input.type,
          itemCode: input.itemCode,
          qtyDelta,
          reserveDelta,
          unitCost: input.unitCost,
          warehouse: input.warehouse,
          referenceType: input.orderId ? 'Order' : 'Manual',
          referenceId: input.referenceId || input.type,
          orderId: input.orderId,
          performedBy: actorName,
          remarks: input.remarks || input.type,
        });

        if (!res.ok) {
          failedError = res.error;
          return prev;
        }

        const audit = appendAudit(
          res.nextState,
          actorName,
          actorRole,
          input.type.toUpperCase().replace(/\s+/g, '_'),
          'InventoryItem',
          input.itemCode,
          `${input.type}: ${input.qty} (${input.remarks || '—'})`
        );

        return {
          ...res.nextState,
          counters: { ...res.nextState.counters, auditSeq: audit.nextAuditSeq },
          auditLogs: audit.auditLogs,
        };
      });

      if (failedError) {
        addToast(failedError, 'error');
        return { ok: false, error: failedError };
      }
      addToast(`Recorded ${input.type} for ${input.itemCode}.`, 'success');
      return { ok: true };
    },
    [checkPerm, addToast, actorName, actorRole]
  );

  const deleteInventoryItem = useCallback(
    (itemCode: string): ActionResult => {
      const denied = checkPerm('manage_inventory');
      if (denied) return denied;
      const check = canDeleteInventoryItem(itemCode, state);
      if (!check.ok) {
        addToast(check.reason || 'Cannot delete item with history.', 'error');
        return { ok: false, error: check.reason };
      }
      setState((prev) => {
        const audit = appendAudit(prev, actorName, actorRole, 'DELETE', 'InventoryItem', itemCode, 'Deleted unused item.');
        return {
          ...prev,
          items: prev.items.filter((i) => i.code !== itemCode),
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Deleted ${itemCode}.`, 'info');
      return { ok: true };
    },
    [checkPerm, state, addToast, actorName, actorRole]
  );

  const toggleMachineStatus = useCallback(
    (machineId: string) => {
      let nextStatusLabel = '';
      setState((prev) => ({
        ...prev,
        machines: prev.machines.map((m) => {
          if (m.id !== machineId) return m;
          const order: Array<typeof m.status> = ['Running', 'Idle', 'Maintenance'];
          const nextStatus = order[(order.indexOf(m.status) + 1) % order.length];
          nextStatusLabel = nextStatus;
          return {
            ...m,
            status: nextStatus,
            utilization: nextStatus === 'Running' ? 85 : nextStatus === 'Idle' ? 55 : 25,
          };
        }),
      }));
      if (nextStatusLabel) addToast(`Machine ${machineId} status updated to ${nextStatusLabel}.`, 'info');
    },
    [addToast]
  );

  // === CUSTOMER & ORDER MANAGEMENT ===
  const createCustomer = useCallback(
    (input: Omit<Customer, 'id'>): ActionResult => {
      const denied = checkPerm('manage_orders');
      if (denied) return denied;
      let newId = '';
      setState((prev) => {
        const seq = (prev.counters.customerSeq || 0) + 1;
        newId = `CUST-${String(seq).padStart(3, '0')}`;
        const customer: Customer = { ...input, id: newId };
        return {
          ...prev,
          counters: { ...prev.counters, customerSeq: seq },
          customers: [customer, ...prev.customers],
        };
      });
      addToast(`Added customer ${input.name} (${newId}).`, 'success');
      return { ok: true, id: newId };
    },
    [checkPerm, addToast]
  );

  const createCustomerOrder = useCallback(
    (input: CreateCustomerOrderInput): ActionResult => {
      const denied = checkPerm('manage_orders');
      if (denied) return denied;
      const product = state.items.find((i) => i.code === input.productCode);
      if (!product) return { ok: false, error: 'Selected product not found.' };
      if (!input.customerName.trim()) return { ok: false, error: 'Customer name is required.' };
      if (!(input.orderQty > 0)) return { ok: false, error: 'Order quantity must be greater than zero.' };

      let orderId = '';
      setState((prev) => {
        const nextSeq = (prev.counters.orderSeq || 0) + 1;
        const fyYear = prev.selectedFy.slice(3, 7) || '2026';
        orderId = `ORD-${fyYear}-${String(nextSeq).padStart(4, '0')}`;

        const snap = buildOrderBomSnapshot(product.code, input.orderQty, prev);
        const orderValue = round2(input.orderQty * input.unitSellingPrice);
        const adv = round2(Math.max(0, input.advancePayment || 0));

        const initialPayments: OrderPayment[] =
          adv > 0
            ? [
                {
                  id: `PAY-${Date.now()}`,
                  date: input.orderDate || TODAY_ISO,
                  amount: adv,
                  method: 'Bank Transfer',
                  reference: `ADV-${orderId}`,
                  type: 'Advance',
                },
              ]
            : [];

        const newOrder: CustomerOrder = {
          orderId,
          fy: prev.selectedFy,
          customerId: input.customerId || 'CUST-NEW',
          customerName: input.customerName.trim(),
          customerContact: input.customerContact.trim(),
          customerAddress: input.customerAddress.trim(),
          orderDate: input.orderDate || TODAY_ISO,
          expectedDeliveryDate: input.expectedDeliveryDate || TODAY_ISO,
          productCode: product.code,
          productName: product.name,
          productSpec: input.productSpec || product.spec,
          uom: product.uom,
          orderQty: roundByUom(input.orderQty, product.uom),
          unitSellingPrice: round2(input.unitSellingPrice),
          discountAmount: round2(input.discountAmount || 0),
          salesReturnAmount: 0,
          orderValue,
          advancePayment: adv,
          paymentTerms: input.paymentTerms || 'Net 30',
          priority: input.priority,
          specialInstructions: input.specialInstructions.trim(),
          status: 'Confirmed',
          bomVersionSnapshot: snap.bomVersionSnapshot,
          bomSnapshot: snap.bomSnapshot,
          routingSnapshot: (prev.routings[product.code] || []).map((s) => ({ ...s })),
          estimatedMaterialCost: snap.estimatedMaterialCost,
          estimatedLabourCost: snap.estimatedLabourCost,
          estimatedMachineCost: snap.estimatedMachineCost,
          estimatedOverheadCost: snap.estimatedOverheadCost,
          linkedWoNumbers: [],
          statusHistory: [
            {
              id: `SH-${Date.now()}`,
              status: 'Confirmed',
              changedBy: actorName,
              timestamp: nowTimestampLabel(),
              remarks: `Order created & BOM snapshot (${snap.bomVersionSnapshot}) locked.`,
            },
          ],
          payments: initialPayments,
          documents: [],
          createdBy: actorName,
          createdAt: input.orderDate || TODAY_ISO,
        };

        const audit = appendAudit(
          prev,
          actorName,
          actorRole,
          'CREATE',
          'CustomerOrder',
          orderId,
          `Created order for ${newOrder.customerName}: ${newOrder.orderQty} ${newOrder.uom} ${product.code} (₹${orderValue}).`
        );

        return {
          ...prev,
          selectedOrderId: orderId,
          counters: { ...prev.counters, orderSeq: nextSeq, auditSeq: audit.nextAuditSeq },
          customerOrders: [newOrder, ...prev.customerOrders],
          auditLogs: audit.auditLogs,
        };
      });

      addToast(`Created Customer Order ${orderId} with locked BOM snapshot.`, 'success');
      return { ok: true, id: orderId };
    },
    [checkPerm, state.items, actorName, actorRole, addToast]
  );

  const updateOrderStatus = useCallback(
    (orderId: string, status: OrderStatus, remarks: string): ActionResult => {
      const denied = checkPerm('manage_orders');
      if (denied) return denied;
      setState((prev) => {
        const audit = appendAudit(
          prev,
          actorName,
          actorRole,
          'STATUS_CHANGE',
          'CustomerOrder',
          orderId,
          `Changed status to ${status}: ${remarks || '—'}`
        );
        return {
          ...prev,
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          customerOrders: prev.customerOrders.map((o) =>
            o.orderId === orderId
              ? {
                  ...o,
                  status,
                  statusHistory: [
                    ...o.statusHistory,
                    {
                      id: `SH-${Date.now()}`,
                      status,
                      changedBy: actorName,
                      timestamp: nowTimestampLabel(),
                      remarks: remarks.trim() || `Updated to ${status}`,
                    },
                  ],
                }
              : o
          ),
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`${orderId} updated to ${status}.`, 'info');
      return { ok: true };
    },
    [checkPerm, actorName, actorRole, addToast]
  );

  const deleteCustomerOrder = useCallback(
    (orderId: string): ActionResult => {
      const denied = checkPerm('manage_orders');
      if (denied) return denied;
      const order = state.customerOrders.find((o) => o.orderId === orderId);
      if (!order) return { ok: false, error: 'Order not found.' };
      const check = canDeleteCustomerOrder(order, state);
      if (!check.ok) {
        addToast(check.reason || 'Order cannot be deleted.', 'error');
        return { ok: false, error: check.reason };
      }
      setState((prev) => {
        const audit = appendAudit(prev, actorName, actorRole, 'DELETE', 'CustomerOrder', orderId, 'Deleted draft/unstarted order.');
        return {
          ...prev,
          customerOrders: prev.customerOrders.filter((o) => o.orderId !== orderId),
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Deleted ${orderId}.`, 'info');
      return { ok: true };
    },
    [checkPerm, state, actorName, actorRole, addToast]
  );

  const addOrderPayment = useCallback(
    (orderId: string, payment: Omit<OrderPayment, 'id'>): ActionResult => {
      if (!(payment.amount > 0)) return { ok: false, error: 'Amount must be positive.' };
      setState((prev) => {
        const newPay: OrderPayment = { ...payment, id: `PAY-${Date.now()}` };
        const audit = appendAudit(
          prev,
          actorName,
          actorRole,
          'PAYMENT',
          'CustomerOrder',
          orderId,
          `Recorded ${payment.type} payment ₹${payment.amount} (${payment.reference}).`
        );
        return {
          ...prev,
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          customerOrders: prev.customerOrders.map((o) =>
            o.orderId === orderId ? { ...o, payments: [...o.payments, newPay] } : o
          ),
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Recorded payment ₹${payment.amount} for ${orderId}.`, 'success');
      return { ok: true };
    },
    [actorName, actorRole, addToast]
  );

  const addOrderDocument = useCallback(
    (orderId: string, doc: Omit<OrderDocument, 'id' | 'uploadedBy' | 'uploadedAt'>): ActionResult => {
      setState((prev) => ({
        ...prev,
        customerOrders: prev.customerOrders.map((o) =>
          o.orderId === orderId
            ? {
                ...o,
                documents: [
                  ...o.documents,
                  {
                    ...doc,
                    id: `DOC-${Date.now()}`,
                    uploadedBy: actorName,
                    uploadedAt: TODAY_ISO,
                  },
                ],
              }
            : o
        ),
      }));
      addToast(`Attached document "${doc.name}" to ${orderId}.`, 'success');
      return { ok: true };
    },
    [actorName, addToast]
  );

  // === PROCUREMENT ===
  const upsertSupplier = useCallback(
    (supplier: Omit<Supplier, 'id'> & { id?: string }): ActionResult => {
      const denied = checkPerm('manage_procurement');
      if (denied) return denied;
      setState((prev) => {
        const isEdit = Boolean(supplier.id);
        const seq = isEdit ? prev.counters.supplierSeq || 0 : (prev.counters.supplierSeq || 0) + 1;
        const id = supplier.id || `SUP-${String(seq).padStart(3, '0')}`;
        const rec: Supplier = { ...supplier, id };
        const nextSuppliers = isEdit
          ? prev.suppliers.map((s) => (s.id === id ? rec : s))
          : [rec, ...prev.suppliers];
        return {
          ...prev,
          counters: { ...prev.counters, supplierSeq: seq },
          suppliers: nextSuppliers,
        };
      });
      addToast(`Saved supplier ${supplier.name}.`, 'success');
      return { ok: true };
    },
    [checkPerm, addToast]
  );

  const createPurchaseRequisition = useCallback(
    (input: { orderId?: string; itemCode: string; requestedQty: number; remarks: string }): ActionResult => {
      const item = state.items.find((i) => i.code === input.itemCode);
      if (!item) return { ok: false, error: 'Item not found.' };
      if (!(input.requestedQty > 0)) return { ok: false, error: 'Quantity must be positive.' };

      let prId = '';
      setState((prev) => {
        const seq = (prev.counters.prSeq || 0) + 1;
        prId = `PR-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const pr: PurchaseRequisition = {
          id: prId,
          createdAt: TODAY_ISO,
          orderId: input.orderId,
          itemCode: item.code,
          uom: item.uom,
          requestedQty: roundByUom(input.requestedQty, item.uom),
          estimatedUnitCost: item.avgCost || item.unitRate,
          status: 'Open',
          requestedBy: actorName,
          remarks: input.remarks,
        };
        const audit = appendAudit(prev, actorName, actorRole, 'CREATE', 'PurchaseRequisition', prId, `Requested ${pr.requestedQty} ${pr.uom} of ${item.code}.`);
        return {
          ...prev,
          counters: { ...prev.counters, prSeq: seq, auditSeq: audit.nextAuditSeq },
          purchaseRequisitions: [pr, ...prev.purchaseRequisitions],
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Created Purchase Requisition ${prId} for ${item.code}.`, 'success');
      return { ok: true, id: prId };
    },
    [state.items, actorName, actorRole, addToast]
  );

  const createPurchaseOrder = useCallback(
    (input: CreatePoInput): ActionResult => {
      const denied = checkPerm('manage_procurement');
      if (denied) return denied;
      const supplier = state.suppliers.find((s) => s.id === input.supplierId);
      if (!supplier) return { ok: false, error: 'Select a valid supplier.' };
      if (input.items.length === 0) return { ok: false, error: 'Add at least one line item.' };

      let poId = '';
      setState((prev) => {
        const seq = (prev.counters.poSeq || 0) + 1;
        poId = `PO-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const poItems = input.items.map((l) => {
          const it = prev.items.find((x) => x.code === l.itemCode);
          return {
            itemCode: l.itemCode,
            uom: it?.uom || 'pcs',
            orderedQty: l.orderedQty,
            receivedQty: 0,
            rejectedQty: 0,
            unitPrice: l.unitPrice,
          };
        });
        const subtotal = round2(poItems.reduce((s, l) => s + l.orderedQty * l.unitPrice, 0));
        const totalAmount = round2(subtotal + (input.taxAmount || 0) + (input.freightCost || 0) + (input.otherExpense || 0));

        const po: PurchaseOrder = {
          poId,
          supplierId: supplier.id,
          supplierName: supplier.name,
          orderId: input.orderId,
          orderDate: TODAY_ISO,
          expectedDelivery: input.expectedDelivery || TODAY_ISO,
          items: poItems,
          subtotal,
          taxAmount: round2(input.taxAmount || 0),
          freightCost: round2(input.freightCost || 0),
          otherExpense: round2(input.otherExpense || 0),
          totalAmount,
          invoiceNo: input.invoiceNo,
          paymentStatus: 'Unpaid',
          status: 'Ordered',
          createdBy: actorName,
          remarks: input.remarks,
        };

        const nextPrs = input.fromPrId
          ? prev.purchaseRequisitions.map((p) => (p.id === input.fromPrId ? { ...p, status: 'Converted to PO' as const } : p))
          : prev.purchaseRequisitions;

        const audit = appendAudit(prev, actorName, actorRole, 'CREATE', 'PurchaseOrder', poId, `Issued PO to ${supplier.name} totaling ₹${totalAmount}.`);
        return {
          ...prev,
          counters: { ...prev.counters, poSeq: seq, auditSeq: audit.nextAuditSeq },
          purchaseOrders: [po, ...prev.purchaseOrders],
          purchaseRequisitions: nextPrs,
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Created Purchase Order ${poId}.`, 'success');
      return { ok: true, id: poId };
    },
    [checkPerm, state.suppliers, actorName, actorRole, addToast]
  );

  const receivePurchaseOrderItem = useCallback(
    (input: ReceiveGrnInput): ActionResult => {
      const denied = checkPerm('manage_procurement');
      if (denied) return denied;
      const po = state.purchaseOrders.find((p) => p.poId === input.poId);
      if (!po) return { ok: false, error: 'PO not found.' };
      const poLine = po.items.find((l) => l.itemCode === input.itemCode);
      if (!poLine) return { ok: false, error: 'PO line not found.' };
      if (input.acceptedQty + input.rejectedQty > input.receivedQty + 0.001) {
        return { ok: false, error: 'Accepted + Rejected cannot exceed Received Qty.' };
      }

      let grnId = '';
      setState((prev) => {
        const grnSeq = (prev.counters.grnSeq || 0) + 1;
        grnId = `GRN-${TODAY_ISO.slice(0, 4)}-${String(grnSeq).padStart(4, '0')}`;

        // Update stock automatically ONLY for accepted quantity
        const txnRes = applyInventoryTxn(prev, {
          type: 'Purchase Receipt',
          itemCode: input.itemCode,
          qtyDelta: input.acceptedQty,
          unitCost: poLine.unitPrice,
          referenceType: 'GRN',
          referenceId: grnId,
          orderId: po.orderId,
          performedBy: actorName,
          remarks: `Received ${input.acceptedQty} accepted (${input.rejectedQty} rejected) against ${po.poId}`,
        });
        if (!txnRes.ok) return prev;
        const working = txnRes.nextState;

        const grn: GoodsReceipt = {
          grnId,
          poId: po.poId,
          orderId: po.orderId,
          receiptDate: TODAY_ISO,
          itemCode: input.itemCode,
          uom: poLine.uom,
          receivedQty: input.receivedQty,
          acceptedQty: input.acceptedQty,
          rejectedQty: input.rejectedQty,
          effectiveUnitCost: poLine.unitPrice,
          receivedBy: actorName,
          remarks: input.remarks,
        };

        const nextPos = working.purchaseOrders.map((p) => {
          if (p.poId !== po.poId) return p;
          const nextItems = p.items.map((l) =>
            l.itemCode === input.itemCode
              ? {
                  ...l,
                  receivedQty: roundByUom(l.receivedQty + input.acceptedQty, l.uom),
                  rejectedQty: roundByUom(l.rejectedQty + input.rejectedQty, l.uom),
                }
              : l
          );
          const allReceived = nextItems.every((l) => l.receivedQty >= l.orderedQty - 0.001);
          return {
            ...p,
            items: nextItems,
            status: allReceived ? ('Received' as const) : ('Partially Received' as const),
          };
        });

        const audit = appendAudit(working, actorName, actorRole, 'GOODS_RECEIPT', 'GRN', grnId, `Added +${input.acceptedQty} ${poLine.uom} of ${input.itemCode} into inventory.`);
        return {
          ...working,
          counters: { ...working.counters, grnSeq, auditSeq: audit.nextAuditSeq },
          purchaseOrders: nextPos,
          goodsReceipts: [grn, ...working.goodsReceipts],
          auditLogs: audit.auditLogs,
        };
      });

      addToast(`Goods Receipt ${grnId} posted. Inventory automatically updated.`, 'success');
      return { ok: true, id: grnId };
    },
    [checkPerm, state.purchaseOrders, actorName, actorRole, addToast]
  );

  const updatePoPaymentStatus = useCallback(
    (poId: string, status: PurchaseOrder['paymentStatus']): ActionResult => {
      setState((prev) => ({
        ...prev,
        purchaseOrders: prev.purchaseOrders.map((p) => (p.poId === poId ? { ...p, paymentStatus: status } : p)),
      }));
      addToast(`PO ${poId} payment status updated to ${status}.`, 'info');
      return { ok: true };
    },
    [addToast]
  );

  // === EMPLOYEES, LABOUR & MACHINE LOGS ===
  const upsertEmployee = useCallback(
    (emp: Omit<Employee, 'id'> & { id?: string }): ActionResult => {
      const denied = checkPerm('manage_workforce');
      if (denied) return denied;
      setState((prev) => {
        const isEdit = Boolean(emp.id);
        const seq = isEdit ? prev.counters.empSeq || 0 : (prev.counters.empSeq || 0) + 1;
        const id = emp.id || `EMP-${String(seq).padStart(3, '0')}`;
        const rec: Employee = { ...emp, id };
        return {
          ...prev,
          counters: { ...prev.counters, empSeq: seq },
          employees: isEdit ? prev.employees.map((e) => (e.id === id ? rec : e)) : [rec, ...prev.employees],
        };
      });
      addToast(`Saved employee ${emp.name}.`, 'success');
      return { ok: true };
    },
    [checkPerm, addToast]
  );

  const addLabourEntry = useCallback(
    (input: AddLabourInput): ActionResult => {
      const denied = checkPerm('manage_workforce');
      if (denied) return denied;
      const emp = state.employees.find((e) => e.id === input.employeeId);
      if (!emp) return { ok: false, error: 'Select a valid employee.' };
      if (input.regularHours + input.overtimeHours <= 0) {
        return { ok: false, error: 'Total working hours must be greater than zero.' };
      }

      // Prevent duplicate entry for same employee + date + WO + operation
      const duplicate = state.labourEntries.some(
        (l) =>
          l.employeeId === input.employeeId &&
          l.date === input.date &&
          l.woNumber === input.woNumber &&
          l.operationCode === input.operationCode
      );
      if (duplicate) {
        const msg = `Duplicate time entry blocked: ${emp.name} already has a log for ${input.woNumber} (${input.operationCode}) on ${input.date}.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      setState((prev) => {
        const seq = (prev.counters.labourSeq || 0) + 1;
        const id = `LAB-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const totalHrs = (input.regularHours || 0) + (input.overtimeHours || 0);
        const totalCost = round2(totalHrs * emp.hourlyRate);
        const entry: LabourEntry = {
          id,
          date: input.date || TODAY_ISO,
          orderId: input.orderId,
          woNumber: input.woNumber,
          operationCode: input.operationCode,
          employeeId: emp.id,
          employeeName: emp.name,
          shift: input.shift,
          regularHours: input.regularHours,
          overtimeHours: input.overtimeHours,
          hourlyRate: emp.hourlyRate,
          totalCost,
          completedQty: input.completedQty,
          remarks: input.remarks,
          loggedBy: actorName,
        };
        const audit = appendAudit(prev, actorName, actorRole, 'LABOUR_LOG', 'LabourEntry', id, `${emp.name}: ${totalHrs}h on ${input.woNumber} (₹${totalCost}).`);
        return {
          ...prev,
          counters: { ...prev.counters, labourSeq: seq, auditSeq: audit.nextAuditSeq },
          labourEntries: [entry, ...prev.labourEntries],
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Logged labour entry for ${emp.name}.`, 'success');
      return { ok: true };
    },
    [checkPerm, state.employees, state.labourEntries, actorName, actorRole, addToast]
  );

  const addMachineUsageLog = useCallback(
    (input: AddMachineUsageInput): ActionResult => {
      const denied = checkPerm('manage_production');
      if (denied) return denied;
      const machine = state.machines.find((m) => m.id === input.machineId);
      if (!machine) return { ok: false, error: 'Machine not found.' };
      if (input.actualHours <= 0) return { ok: false, error: 'Operating hours must be greater than zero.' };

      setState((prev) => {
        const seq = (prev.counters.machLogSeq || 0) + 1;
        const id = `MLG-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const operatingCost = round2(input.actualHours * machine.hourlyCost);
        const log: MachineUsageLog = {
          id,
          date: input.date || TODAY_ISO,
          orderId: input.orderId,
          woNumber: input.woNumber,
          machineId: machine.id,
          machineName: machine.name,
          startTime: input.startTime,
          endTime: input.endTime,
          actualHours: input.actualHours,
          downtimeHours: input.downtimeHours,
          energyKwh: input.energyKwh,
          hourlyRate: machine.hourlyCost,
          operatingCost,
          maintenanceCost: round2(input.maintenanceCost || 0),
          remarks: input.remarks,
          loggedBy: actorName,
        };
        return {
          ...prev,
          counters: { ...prev.counters, machLogSeq: seq },
          machineUsageLogs: [log, ...prev.machineUsageLogs],
        };
      });
      addToast(`Logged ${input.actualHours}h usage on ${machine.id}.`, 'success');
      return { ok: true };
    },
    [checkPerm, state.machines, actorName, addToast]
  );

  // === ORDER EXPENSES ===
  const addOrderExpense = useCallback(
    (input: AddExpenseInput): ActionResult => {
      if (!(input.amount > 0)) return { ok: false, error: 'Amount must be greater than zero.' };
      let id = '';
      setState((prev) => {
        const seq = (prev.counters.expSeq || 0) + 1;
        id = `EXP-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const exp: OrderExpense = { ...input, id, amount: round2(input.amount), recordedBy: actorName };
        const audit = appendAudit(prev, actorName, actorRole, 'EXPENSE_ADD', 'OrderExpense', id, `${input.category} ₹${exp.amount} on ${input.orderId}.`);
        return {
          ...prev,
          counters: { ...prev.counters, expSeq: seq, auditSeq: audit.nextAuditSeq },
          orderExpenses: [exp, ...prev.orderExpenses],
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Added ${input.category} expense ₹${input.amount}.`, 'success');
      return { ok: true, id };
    },
    [actorName, actorRole, addToast]
  );

  const updateOrderExpense = useCallback(
    (expenseId: string, updates: Partial<Pick<OrderExpense, 'amount' | 'description' | 'category' | 'paymentStatus'>>): ActionResult => {
      setState((prev) => {
        const audit = appendAudit(prev, actorName, actorRole, 'EXPENSE_UPDATE', 'OrderExpense', expenseId, `Updated expense details.`);
        return {
          ...prev,
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          orderExpenses: prev.orderExpenses.map((e) => (e.id === expenseId ? { ...e, ...updates } : e)),
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Updated expense ${expenseId}.`, 'info');
      return { ok: true };
    },
    [actorName, actorRole, addToast]
  );

  const deleteOrderExpense = useCallback(
    (expenseId: string): ActionResult => {
      setState((prev) => {
        const audit = appendAudit(prev, actorName, actorRole, 'EXPENSE_DELETE', 'OrderExpense', expenseId, `Deleted expense entry.`);
        return {
          ...prev,
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          orderExpenses: prev.orderExpenses.filter((e) => e.id !== expenseId),
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Removed expense ${expenseId}.`, 'info');
      return { ok: true };
    },
    [actorName, actorRole, addToast]
  );

  // === QUALITY CONTROL (ACCEPTED UNITS -> FINISHED GOODS INVENTORY) ===
  const recordQualityInspection = useCallback(
    (input: RecordQcInput): ActionResult => {
      const denied = checkPerm('manage_qc');
      if (denied) return denied;
      if (input.acceptedQty + input.rejectedQty + input.reworkQty !== input.inspectedQty) {
        const msg = 'Accepted + Rejected + Rework must strictly equal Inspected Quantity.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      let qcId = '';
      setState((prev) => {
        const seq = (prev.counters.qcSeq || 0) + 1;
        qcId = `QC-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const item = prev.items.find((i) => i.code === input.itemCode);

        let working = prev;
        // Only accepted units enter Finished Goods inventory (rejected NEVER added to FG!)
        if (input.acceptedQty > 0 && (input.status === 'Approved' || input.status === 'Conditionally Approved')) {
          const txnRes = applyInventoryTxn(working, {
            type: 'Production Receipt (FG)',
            itemCode: input.itemCode,
            qtyDelta: input.acceptedQty,
            unitCost: item?.avgCost || item?.unitRate || 0,
            referenceType: 'QC',
            referenceId: qcId,
            orderId: input.orderId,
            woNumber: input.woNumber,
            performedBy: input.inspector || actorName,
            remarks: `QC approved ${input.acceptedQty} accepted units (${input.rejectedQty} rejected, ${input.reworkQty} rework).`,
          });
          if (txnRes.ok) working = txnRes.nextState;
        }

        const qc: QualityInspection = {
          id: qcId,
          date: TODAY_ISO,
          ...input,
          uom: item?.uom || 'pcs',
          postedToFg: input.acceptedQty > 0 && (input.status === 'Approved' || input.status === 'Conditionally Approved'),
        };

        const audit = appendAudit(working, actorName, actorRole, 'QC_INSPECTION', 'QualityInspection', qcId, `${input.acceptedQty} accepted / ${input.rejectedQty} rejected / ${input.reworkQty} rework on ${input.orderId}.`);
        return {
          ...working,
          counters: { ...working.counters, qcSeq: seq, auditSeq: audit.nextAuditSeq },
          qualityInspections: [qc, ...working.qualityInspections],
          auditLogs: audit.auditLogs,
        };
      });

      addToast(`Saved QC ${qcId}: ${input.acceptedQty} accepted added to Finished Goods.`, 'success');
      return { ok: true, id: qcId };
    },
    [checkPerm, actorName, actorRole, addToast]
  );

  // === PACKAGING (DEDUCTS PACKAGING MATERIAL FROM INVENTORY) ===
  const recordPackaging = useCallback(
    (input: RecordPackagingInput): ActionResult => {
      const denied = checkPerm('manage_dispatch');
      if (denied) return denied;
      if (!(input.packedQty > 0)) return { ok: false, error: 'Packed quantity must be positive.' };

      let packId = '';
      let failMsg: string | null = null;
      setState((prev) => {
        const seq = (prev.counters.packSeq || 0) + 1;
        packId = `PKG-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        let working = prev;
        let matCost = 0;

        if (input.packagingItemCode && input.packagingQtyUsed > 0) {
          const pkgItem = prev.items.find((i) => i.code === input.packagingItemCode);
          if (pkgItem) {
            matCost = round2(input.packagingQtyUsed * (pkgItem.avgCost || pkgItem.unitRate));
            const txnRes = applyInventoryTxn(working, {
              type: 'Material Issue',
              itemCode: pkgItem.code,
              qtyDelta: -input.packagingQtyUsed,
              unitCost: pkgItem.avgCost || pkgItem.unitRate,
              referenceType: 'Packaging',
              referenceId: packId,
              orderId: input.orderId,
              performedBy: input.responsibleEmployee || actorName,
              remarks: `Packaging consumed for ${input.orderId}`,
            });
            if (!txnRes.ok) {
              failMsg = txnRes.error;
              return prev;
            }
            working = txnRes.nextState;
          }
        }

        const rec: PackagingRecord = {
          id: packId,
          date: TODAY_ISO,
          orderId: input.orderId,
          batchNo: input.batchNo || packId,
          itemCode: input.itemCode,
          packedQty: input.packedQty,
          packagingItemCode: input.packagingItemCode,
          packagingQtyUsed: input.packagingQtyUsed,
          packagingMaterialCost: matCost,
          packagingLabourCost: round2(input.packagingLabourCost || 0),
          totalPackagingCost: round2(matCost + (input.packagingLabourCost || 0)),
          responsibleEmployee: input.responsibleEmployee || actorName,
          remarks: input.remarks,
        };

        const audit = appendAudit(working, actorName, actorRole, 'PACKAGING', 'PackagingRecord', packId, `Packed ${input.packedQty} units for ${input.orderId}.`);
        return {
          ...working,
          counters: { ...working.counters, packSeq: seq, auditSeq: audit.nextAuditSeq },
          packagingRecords: [rec, ...working.packagingRecords],
          auditLogs: audit.auditLogs,
        };
      });

      if (failMsg) {
        addToast(failMsg, 'error');
        return { ok: false, error: failMsg };
      }
      addToast(`Recorded packaging batch ${packId}.`, 'success');
      return { ok: true, id: packId };
    },
    [checkPerm, actorName, actorRole, addToast]
  );

  // === DISPATCH & DELIVERY (DEDUCTS FINISHED GOODS ON CONFIRMATION ONLY) ===
  const recordDispatch = useCallback(
    (input: RecordDispatchInput): ActionResult => {
      const denied = checkPerm('manage_dispatch');
      if (denied) return denied;
      if (!(input.quantity > 0)) return { ok: false, error: 'Dispatch quantity must be greater than zero.' };

      const fgItem = state.items.find((i) => i.code === input.itemCode);
      if (!fgItem) return { ok: false, error: 'Finished goods item not found.' };
      if (input.quantity > fgItem.stockFree + 0.001) {
        const msg = `Insufficient Finished Goods stock: only ${fgItem.stockFree} ${fgItem.uom} available for ${fgItem.code}.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      let dispatchId = '';
      setState((prev) => {
        const seq = (prev.counters.dispSeq || 0) + 1;
        dispatchId = `DSP-${TODAY_ISO.slice(0, 4)}-${String(seq).padStart(4, '0')}`;

        const txnRes = applyInventoryTxn(prev, {
          type: 'Dispatch Deduction',
          itemCode: input.itemCode,
          qtyDelta: -input.quantity,
          unitCost: fgItem.avgCost || fgItem.unitRate,
          referenceType: 'Dispatch',
          referenceId: dispatchId,
          orderId: input.orderId,
          performedBy: actorName,
          remarks: `Dispatched ${input.quantity} ${fgItem.uom} via ${input.transportCompany} (${input.vehicleNumber})`,
        });
        if (!txnRes.ok) return prev;
        const working = txnRes.nextState;

        const rec: DispatchRecord = {
          dispatchId,
          orderId: input.orderId,
          dispatchDate: TODAY_ISO,
          itemCode: input.itemCode,
          quantity: input.quantity,
          transportCompany: input.transportCompany,
          vehicleNumber: input.vehicleNumber,
          shippingCost: round2(input.shippingCost || 0),
          deliveryExpense: round2(input.deliveryExpense || 0),
          invoiceNo: input.invoiceNo,
          trackingNo: input.trackingNo,
          status: 'Dispatched',
          deliveredQty: 0,
          dispatchedBy: actorName,
          remarks: input.remarks,
        };

        const audit = appendAudit(working, actorName, actorRole, 'DISPATCH', 'DispatchRecord', dispatchId, `Dispatched ${input.quantity} units of ${input.itemCode} for ${input.orderId}.`);
        return {
          ...working,
          counters: { ...working.counters, dispSeq: seq, auditSeq: audit.nextAuditSeq },
          dispatchRecords: [rec, ...working.dispatchRecords],
          customerOrders: working.customerOrders.map((o) =>
            o.orderId === input.orderId ? { ...o, status: 'Dispatched' as OrderStatus } : o
          ),
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Dispatch ${dispatchId} confirmed. Deducted ${input.quantity} from Finished Goods.`, 'success');
      return { ok: true, id: dispatchId };
    },
    [checkPerm, state.items, actorName, actorRole, addToast]
  );

  const confirmDelivery = useCallback(
    (dispatchId: string, deliveredQty: number, acknowledgement: string, podRef: string): ActionResult => {
      const denied = checkPerm('manage_dispatch');
      if (denied) return denied;
      setState((prev) => {
        const target = prev.dispatchRecords.find((d) => d.dispatchId === dispatchId);
        if (!target) return prev;
        const nextDispatches = prev.dispatchRecords.map((d) =>
          d.dispatchId === dispatchId
            ? {
                ...d,
                status: 'Delivered' as const,
                deliveryDate: TODAY_ISO,
                deliveredQty: Math.min(d.quantity, deliveredQty),
                acknowledgement,
                podRef,
              }
            : d
        );
        const audit = appendAudit(prev, actorName, actorRole, 'DELIVERY_CONFIRMED', 'DispatchRecord', dispatchId, `POD confirmed for ${deliveredQty} units.`);
        return {
          ...prev,
          counters: { ...prev.counters, auditSeq: audit.nextAuditSeq },
          dispatchRecords: nextDispatches,
          customerOrders: prev.customerOrders.map((o) =>
            o.orderId === target.orderId ? { ...o, status: 'Delivered' as OrderStatus } : o
          ),
          auditLogs: audit.auditLogs,
        };
      });
      addToast(`Delivery confirmed for ${dispatchId}.`, 'success');
      return { ok: true };
    },
    [checkPerm, actorName, actorRole, addToast]
  );

  // === EXISTING PRODUCT / BOM / ROUTING MASTERS (PRESERVED) ===
  const upsertItem = useCallback(
    (itemInput: Omit<ItemMaster, 'dataSource'> & { dataSource?: 'seeded' | 'user' }): ActionResult => {
      const trimmedName = itemInput.name.trim();
      if (!trimmedName) return { ok: false, error: 'Item name is required.' };

      let savedCode = itemInput.code.trim().toUpperCase();
      setState((prev) => {
        let nextItemSeq = prev.counters.itemSeq;
        if (!savedCode) {
          nextItemSeq += 1;
          const prefix = itemInput.type === 'raw' ? 'SKP-RM' : itemInput.type === 'part' ? 'SKP-PRT' : 'SKP-ITM';
          savedCode = `${prefix}-${String(nextItemSeq).padStart(5, '0')}`;
        }
        const existingIdx = prev.items.findIndex((i) => i.code === savedCode);
        const normalized: ItemMaster = {
          ...itemInput,
          code: savedCode,
          name: trimmedName,
          stockFree: roundByUom(Math.max(0, Number(itemInput.stockFree) || 0), itemInput.uom),
          minStock: roundByUom(Math.max(0, Number(itemInput.minStock) || 0), itemInput.uom),
          unitRate: Math.max(0, Number(itemInput.unitRate) || 0),
          avgCost: itemInput.avgCost ?? Math.max(0, Number(itemInput.unitRate) || 0),
          sellingPrice: Math.max(0, Number(itemInput.sellingPrice) || 0),
          category:
            itemInput.category ||
            (itemInput.type === 'finished' ? 'Finished Goods' : itemInput.type === 'part' ? 'Semi-Finished Goods' : 'Raw Materials'),
          dataSource: 'user',
        };
        const nextItems =
          existingIdx >= 0
            ? prev.items.map((it, idx) => (idx === existingIdx ? normalized : it))
            : [...prev.items, normalized];
        return {
          ...prev,
          counters: { ...prev.counters, itemSeq: nextItemSeq },
          items: nextItems,
        };
      });
      addToast(`Saved Item Master entry ${savedCode} (${trimmedName}).`, 'success');
      return { ok: true, id: savedCode };
    },
    [addToast]
  );

  const saveBomMaster = useCallback(
    (bom: BomMaster): ActionResult => {
      if (!bom.parentItemCode || bom.lines.length === 0) {
        return { ok: false, error: 'BOM requires a parent item and at least one line.' };
      }
      setState((prev) => {
        const existingIdx = prev.boms.findIndex((b) => b.bomCode === bom.bomCode);
        const nextBomSeq = existingIdx === -1 ? prev.counters.bomSeq + 1 : prev.counters.bomSeq;
        const nextBoms = existingIdx >= 0 ? prev.boms.map((b, idx) => (idx === existingIdx ? bom : b)) : [bom, ...prev.boms];
        return {
          ...prev,
          counters: { ...prev.counters, bomSeq: nextBomSeq },
          boms: nextBoms,
        };
      });
      addToast(`Saved BOM ${bom.bomCode} (${bom.lines.length} lines).`, 'success');
      return { ok: true };
    },
    [addToast]
  );

  const saveItemRouting = useCallback(
    (itemCode: string, steps: RoutingStep[]): ActionResult => {
      const sorted = [...steps].sort((a, b) => a.seqNo - b.seqNo);
      setState((prev) => ({
        ...prev,
        routings: { ...prev.routings, [itemCode]: sorted },
      }));
      addToast(`Saved routing for ${itemCode}.`, 'success');
      return { ok: true };
    },
    [addToast]
  );

  const saveOperationsList = useCallback(
    (ops: OperationDef[]): ActionResult => {
      if (ops.length === 0) return { ok: false, error: 'At least one operation required.' };
      setState((prev) => ({ ...prev, operations: ops.map((op) => ({ ...op })) }));
      addToast(`Updated Operations Master.`, 'success');
      return { ok: true };
    },
    [addToast]
  );

  const saveFullProductSetup = useCallback(
    (input: SaveProductSetupInput): ActionResult & { savedCode?: string } => {
      const trimmedName = input.item.name.trim();
      if (!trimmedName) {
        addToast('Please enter a Product / Item Name.', 'error');
        return { ok: false, error: 'Please enter a Product / Item Name.' };
      }

      let savedCode = input.item.code.trim().toUpperCase();
      setState((prev) => {
        let nextItemSeq = prev.counters.itemSeq;
        let nextBomSeq = prev.counters.bomSeq;
        if (!savedCode) {
          nextItemSeq += 1;
          const prefix = input.item.type === 'raw' ? 'SKP-RM' : input.item.type === 'part' ? 'SKP-PRT' : 'SKP-ITM';
          savedCode = `${prefix}-${String(nextItemSeq).padStart(5, '0')}`;
        }

        const normalizedItem: ItemMaster = {
          ...input.item,
          code: savedCode,
          name: trimmedName,
          stockFree: roundByUom(Math.max(0, Number(input.item.stockFree) || 0), input.item.uom),
          minStock: roundByUom(Math.max(0, Number(input.item.minStock) || 0), input.item.uom),
          unitRate: Math.max(0, Number(input.item.unitRate) || 0),
          avgCost: Math.max(0, Number(input.item.unitRate) || 0),
          sellingPrice: Math.max(0, Number(input.item.sellingPrice) || 0),
          category:
            input.item.category ||
            (input.item.type === 'finished' ? 'Finished Goods' : input.item.type === 'part' ? 'Semi-Finished Goods' : 'Raw Materials'),
          dataSource: 'user',
        };

        const existingItemIdx = prev.items.findIndex((i) => i.code === savedCode);
        const nextItems =
          existingItemIdx >= 0
            ? prev.items.map((it, idx) => (idx === existingItemIdx ? normalizedItem : it))
            : [normalizedItem, ...prev.items];

        let nextBoms = prev.boms;
        const cleanLines = input.bomLines.filter((l) => l.childItemCode && l.qtyPer > 0);
        if (cleanLines.length > 0) {
          const existingBomIdx = prev.boms.findIndex((b) => b.parentItemCode === savedCode);
          if (existingBomIdx >= 0) {
            nextBoms = prev.boms.map((b, idx) =>
              idx === existingBomIdx
                ? {
                    ...b,
                    effectiveFrom: TODAY_ISO,
                    lines: cleanLines.map((l, i) => ({
                      id: `BL-${savedCode}-${i + 1}-${Date.now()}`,
                      childItemCode: l.childItemCode,
                      qtyPer: Number(l.qtyPer),
                      scrapPct: Math.max(0, Number(l.scrapPct) || 0),
                    })),
                  }
                : b
            );
          } else {
            nextBomSeq += 1;
            const bomCode = `SKP-BOM-${savedCode.replace(/[^A-Z0-9]/g, '').slice(-5)}-R01`;
            nextBoms = [
              {
                bomCode,
                parentItemCode: savedCode,
                version: 'R01',
                effectiveFrom: TODAY_ISO,
                lines: cleanLines.map((l, i) => ({
                  id: `BL-${savedCode}-${i + 1}-${Date.now()}`,
                  childItemCode: l.childItemCode,
                  qtyPer: Number(l.qtyPer),
                  scrapPct: Math.max(0, Number(l.scrapPct) || 0),
                })),
              },
              ...prev.boms,
            ];
          }
        }

        const nextRoutings = { ...prev.routings };
        if (input.routingSteps.length > 0) {
          nextRoutings[savedCode] = [...input.routingSteps]
            .sort((a, b) => a.seqNo - b.seqNo)
            .map((step, i) => ({
              ...step,
              seqNo: step.seqNo || (i + 1) * 10,
              cycleTimePerPcSec: Math.max(0, Number(step.cycleTimePerPcSec) || 0),
              setupTimeMin: Math.max(0, Number(step.setupTimeMin) || 0),
              manpowerCount: Math.max(1, Number(step.manpowerCount) || 1),
              labourRatePerHr: Math.max(0, Number(step.labourRatePerHr) || 180),
            }));
        }

        return {
          ...prev,
          counters: { ...prev.counters, itemSeq: nextItemSeq, bomSeq: nextBomSeq },
          items: nextItems,
          boms: nextBoms,
          routings: nextRoutings,
        };
      });

      addToast(`Saved product ${savedCode} (${trimmedName}).`, 'success');
      return { ok: true, savedCode };
    },
    [addToast]
  );

  const exportErpJson = useCallback(() => JSON.stringify(state, null, 2), [state]);

  const importErpJson = useCallback(
    (rawJson: string): ActionResult => {
      try {
        const parsed = JSON.parse(rawJson);
        if (!isValidErpState(parsed)) {
          addToast('Invalid ERP JSON structure.', 'error');
          return { ok: false, error: 'Invalid ERP JSON structure.' };
        }
        setState(hydrateWithDefaults(parsed));
        addToast('Imported ERP snapshot successfully.', 'success');
        return { ok: true };
      } catch {
        addToast('Could not parse JSON file.', 'error');
        return { ok: false, error: 'Could not parse JSON file.' };
      }
    },
    [addToast]
  );

  const resetErpData = useCallback(() => {
    const fresh = createInitialErpState();
    setState(fresh);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // Ignore
    }
    addToast('Restored initial seed data (Sky King + Motor Parts E2E Demo Order).', 'info');
  }, [addToast]);

  const value = useMemo<ErpContextValue>(
    () => ({
      state,
      activeTab,
      setActiveTab,
      mesSubTab,
      setMesSubTab,
      setSelectedFy,
      setSelectedWoId,
      setSelectedMaterialWoId,
      setSelectedOrderId,
      openOrderDetails,
      isNewOrderModalOpen,
      setIsNewOrderModalOpen,
      moveModalTarget,
      openMoveModal,
      closeMoveModal,
      toasts,
      addToast,
      dismissToast,
      reconciliationAudit,
      createWorkOrder,
      executeLotMove,
      closeWorkOrder,
      updateWorkOrderStatus,
      commitMaterialIssue,
      restockItem,
      toggleMachineStatus,
      upsertItem,
      deleteInventoryItem,
      saveFullProductSetup,
      saveBomMaster,
      saveItemRouting,
      saveOperationsList,
      openMesForWorkOrder,
      createCustomer,
      createCustomerOrder,
      updateOrderStatus,
      deleteCustomerOrder,
      addOrderPayment,
      addOrderDocument,
      createWorkOrderForOrder,
      recordInventoryOp,
      upsertSupplier,
      createPurchaseRequisition,
      createPurchaseOrder,
      receivePurchaseOrderItem,
      updatePoPaymentStatus,
      upsertEmployee,
      addLabourEntry,
      addMachineUsageLog,
      addOrderExpense,
      updateOrderExpense,
      deleteOrderExpense,
      recordQualityInspection,
      recordPackaging,
      recordDispatch,
      confirmDelivery,
      exportErpJson,
      importErpJson,
      resetErpData,
      lastSavedAt,
    }),
    [
      state,
      activeTab,
      setActiveTab,
      mesSubTab,
      setSelectedFy,
      setSelectedWoId,
      setSelectedMaterialWoId,
      setSelectedOrderId,
      openOrderDetails,
      isNewOrderModalOpen,
      moveModalTarget,
      openMoveModal,
      closeMoveModal,
      toasts,
      addToast,
      dismissToast,
      reconciliationAudit,
      createWorkOrder,
      executeLotMove,
      closeWorkOrder,
      updateWorkOrderStatus,
      commitMaterialIssue,
      restockItem,
      toggleMachineStatus,
      upsertItem,
      deleteInventoryItem,
      saveFullProductSetup,
      saveBomMaster,
      saveItemRouting,
      saveOperationsList,
      openMesForWorkOrder,
      createCustomer,
      createCustomerOrder,
      updateOrderStatus,
      deleteCustomerOrder,
      addOrderPayment,
      addOrderDocument,
      createWorkOrderForOrder,
      recordInventoryOp,
      upsertSupplier,
      createPurchaseRequisition,
      createPurchaseOrder,
      receivePurchaseOrderItem,
      updatePoPaymentStatus,
      upsertEmployee,
      addLabourEntry,
      addMachineUsageLog,
      addOrderExpense,
      updateOrderExpense,
      deleteOrderExpense,
      recordQualityInspection,
      recordPackaging,
      recordDispatch,
      confirmDelivery,
      exportErpJson,
      importErpJson,
      resetErpData,
      lastSavedAt,
    ]
  );

  return <ErpContext.Provider value={value}>{children}</ErpContext.Provider>;
}

export function useErp() {
  const ctx = useContext(ErpContext);
  if (!ctx) throw new Error('useErp must be used within an ErpProvider');
  return ctx;
}
