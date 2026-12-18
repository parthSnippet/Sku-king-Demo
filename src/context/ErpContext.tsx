import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  createInitialErpState,
  formatQty,
  TODAY_ISO,
} from '../data/initialErpData';
import {
  BomMaster,
  ErpPersistentState,
  ErpTab,
  ItemMaster,
  JobLot,
  LotTransaction,
  MaterialIssueLog,
  MesSubTab,
  OperationDef,
  RoutingStep,
  ToastMessage,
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

const STORAGE_KEY = 'sky_king_packing_erp_v2';
const TAB_STORAGE_KEY = 'sky_king_packing_tab_v1';

export interface NewWorkOrderInput {
  customer: string;
  soRef: string;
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
  toOp: number; // 0 = return to store, >0 = routing seqNo, 9999 = cleared final op / FG
  qtyOk: number;
  qtyRejected: number;
  qtyRework: number;
  actualCycleSec: number;
  actualSetupMin: number;
  workCentre: string;
  operator: string;
  approvedBy: string;
  remarks: string;
  isReturnToStore?: boolean;
}

export interface MaterialIssueInput {
  woNumber: string;
  itemCode: string;
  openingQty: number;
  additionalQty: number;
  returnedQty: number;
  wastageQty: number;
  scrapType: string;
}

interface ActionResult {
  ok: boolean;
  error?: string;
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
  isNewOrderModalOpen: boolean;
  setIsNewOrderModalOpen: (open: boolean) => void;
  moveModalTarget: { woNumber: string; lotId?: string } | null;
  openMoveModal: (woNumber: string, lotId?: string) => void;
  closeMoveModal: () => void;
  toasts: ToastMessage[];
  addToast: (message: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  reconciliationAudit: ReconciliationAuditResult;
  createWorkOrder: (input: NewWorkOrderInput) => void;
  executeLotMove: (input: MoveLotInput) => ActionResult;
  closeWorkOrder: (woNumber: string, approvedBy: string) => ActionResult;
  updateWorkOrderStatus: (woNumber: string, status: WorkOrderStatus) => void;
  commitMaterialIssue: (input: MaterialIssueInput) => ActionResult;
  restockItem: (itemCode: string, addQty: number) => void;
  toggleMachineStatus: (machineId: string) => void;
  upsertItem: (item: Omit<ItemMaster, 'dataSource'> & { dataSource?: 'seeded' | 'user' }) => ActionResult;
  saveBomMaster: (bom: BomMaster) => ActionResult;
  saveItemRouting: (itemCode: string, steps: RoutingStep[]) => ActionResult;
  saveOperationsList: (ops: OperationDef[]) => ActionResult;
  openMesForWorkOrder: (woNumber: string) => void;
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

function loadStoredState(): ErpPersistentState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialErpState();
    const parsed = JSON.parse(raw);
    if (!isValidErpState(parsed)) {
      return createInitialErpState();
    }
    return parsed;
  } catch {
    return createInitialErpState();
  }
}

function loadStoredTab(): ErpTab {
  try {
    const saved = localStorage.getItem(TAB_STORAGE_KEY) as ErpTab | null;
    if (saved && ['dashboard', 'mes', 'materials', 'machines-costing', 'access'].includes(saved)) {
      return saved;
    }
    return 'dashboard';
  } catch {
    return 'dashboard';
  }
}

export function ErpProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ErpPersistentState>(loadStoredState);
  const [activeTab, setActiveTabState] = useState<ErpTab>(loadStoredTab);
  const [mesSubTab, setMesSubTab] = useState<MesSubTab>('wip-matrix');
  const [isNewOrderModalOpen, setIsNewOrderModalOpen] = useState(false);
  const [moveModalTarget, setMoveModalTarget] = useState<{ woNumber: string; lotId?: string } | null>(
    null
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch {
      // Gracefully ignore storage quota errors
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
      addToast(`Switched financial view to ${fy}. All KPIs, orders & costing filtered to ${fy}.`, 'info');
    },
    [addToast]
  );

  const setSelectedWoId = useCallback((woNumber: string) => {
    setState((prev) => ({ ...prev, selectedWoId: woNumber }));
  }, []);

  const setSelectedMaterialWoId = useCallback((woNumber: string) => {
    setState((prev) => ({ ...prev, selectedMaterialWoId: woNumber }));
  }, []);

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

  const createWorkOrder = useCallback(
    (input: NewWorkOrderInput) => {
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

        const prodItem =
          prev.items.find((p) => p.code === input.productCode) || prev.items[0];
        const qty = roundByUom(Math.max(1, input.requiredQty), prodItem.uom);

        const latestBom = getLatestBomForItem(prodItem.code, prev.boms, TODAY_ISO);
        const parts: WorkOrderPartRequirement[] = [
          { itemCode: prodItem.code, uom: prodItem.uom, requiredQty: qty },
        ];

        // Check stock availability across BOM lines and add manufactured sub-parts to tracked parts
        if (latestBom) {
          for (const line of latestBom.lines) {
            const childItem = prev.items.find((i) => i.code === line.childItemCode);
            if (!childItem) continue;
            const grossFactor = 1 + (line.scrapPct || 0) / 100;
            const needed = roundByUom(qty * line.qtyPer * grossFactor, childItem.uom);
            if (childItem.stockFree < needed) {
              hasStock = false;
            }
            if (childItem.type === 'part') {
              parts.push({
                itemCode: childItem.code,
                uom: childItem.uom,
                requiredQty: roundByUom(qty * line.qtyPer, childItem.uom),
              });
            }
          }
        }

        // Copy Routing Master onto the Work Order at creation (not re-keyed per order)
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

        // Create root Free JobLots for each manufactured part requirement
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

        return {
          ...prev,
          counters: {
            ...prev.counters,
            woSeq: nextWoSeq,
            lotSeq: runningLotSeq,
          },
          selectedWoId: woNumber,
          workOrders: [newWo, ...prev.workOrders],
          jobLots: [...prev.jobLots, ...newLots],
        };
      });

      setIsNewOrderModalOpen(false);
      addToast(
        `Created ${createdWoNumber} (${createdBatch}) with root lot(s) — ${
          hasStock ? 'Ready for Production' : 'Material Pending (MRP Shortage)'
        }`,
        hasStock ? 'success' : 'warn'
      );
    },
    [addToast]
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

      if (!(qtyMoved > 0)) {
        const msg = 'Quantity to move must be greater than zero.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      if (qtyMoved - activeQty > 0.001) {
        const msg = `Cannot move ${formatQty(qtyMoved, sourceLot.uom)} ${sourceLot.uom}: Lot ${
          sourceLot.lotId
        } only has ${formatQty(activeQty, sourceLot.uom)} ${sourceLot.uom} available at this step.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      if (
        sourceLot.uom === 'pcs' &&
        (!Number.isInteger(qtyMoved) ||
          !Number.isInteger(qtyOk) ||
          !Number.isInteger(qtyRejected) ||
          !Number.isInteger(qtyRework))
      ) {
        const msg = 'Piece-tracked items require whole integer quantities (no fractional pcs).';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      if (qtyOk < 0 || qtyRejected < 0 || qtyRework < 0) {
        const msg = 'OK, Rejected, and Rework quantities cannot be negative.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      // Bug 1 fix: strict balance check OK + Rejected + Rework === qtyMoved
      const breakdownSum = Number((qtyOk + qtyRejected + qtyRework).toFixed(4));
      const gap = Number((qtyMoved - breakdownSum).toFixed(4));
      if (Math.abs(gap) > 0.001) {
        const msg = `Reconciliation blocked: OK (${qtyOk}) + Rejected (${qtyRejected}) + Rework (${qtyRework}) = ${breakdownSum}, which does not equal Qty Moved (${qtyMoved}). Exact gap: ${
          gap > 0 ? `+${gap}` : gap
        } ${sourceLot.uom}.`;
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
        const opCodeTag = input.isReturnToStore
          ? 'RET'
          : input.toOp === 9999
          ? 'OPFG'
          : `OP${input.toOp}`;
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
              const hasExistingChildren = updatedLots.some(
                (l) => l.parentLotId === targetLot.lotId
              );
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
          txnDate: TODAY_ISO,
          workCentre: input.workCentre || targetWo.machineId,
          operator: input.operator.trim() || targetWo.operator,
          approvedBy: input.approvedBy.trim() || targetWo.supervisor,
          remarks: input.remarks.trim(),
        };

        // Add WastageLog if qtyRejected > 0 (strictly matching item UOM & unitRate -> Bug 7 fix)
        const item = prev.items.find((i) => i.code === targetLot.itemCode);
        const opStep = targetWo.routing.find((r) => r.seqNo === sourceLot.currentOpSeq);
        let nextWastageLogs = prev.wastageLogs;
        if (qtyRejected > 0 && item) {
          nextWastageSeq += 1;
          const wastageEntry: WastageLog = {
            id: `SKP-WST-${fyYear}-${String(nextWastageSeq).padStart(5, '0')}`,
            woNumber: targetWo.woNumber,
            fy: targetWo.fy,
            itemCode: item.code,
            uom: item.uom,
            stageName: opStep ? opStep.opName : 'Shopfloor Operation',
            category: 'Operation Rejection',
            scrapType: 'Non-Reusable Scrap',
            inputQty: roundByUom(qtyMoved, item.uom),
            wastageQty: roundByUom(qtyRejected, item.uom),
            ratePerUnit: item.unitRate, // Strictly item rate in matching UOM
            loggedAt: TODAY_ISO,
          };
          nextWastageLogs = [wastageEntry, ...prev.wastageLogs];
        }

        // Update WorkOrder costs & computed status
        const mach = prev.machines.find((m) => m.id === (input.workCentre || targetWo.machineId));
        const runHours =
          (qtyMoved * (Number(input.actualCycleSec) || 0)) / 3600 +
          (Number(input.actualSetupMin) || 0) / 60;
        const addedLabour = Math.round(runHours * 180);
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

      if (successToast) {
        addToast(successToast, 'success');
      }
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
            ? {
                ...w,
                status: 'Closed',
                closedAt: TODAY_ISO,
                approvedBy: approvedBy.trim() || w.supervisor,
              }
            : w
        ),
      }));
      addToast(`${woNumber} approved and closed. All part quantities reconciled 100%.`, 'success');
      return { ok: true };
    },
    [state.workOrders, state.jobLots, state.items, addToast]
  );

  const updateWorkOrderStatus = useCallback(
    (woNumber: string, status: WorkOrderStatus) => {
      if (status === 'Closed') {
        closeWorkOrder(woNumber, 'Supervisor');
        return;
      }
      setState((prev) => ({
        ...prev,
        workOrders: prev.workOrders.map((wo) => (wo.woNumber === woNumber ? { ...wo, status } : wo)),
      }));
      addToast(`${woNumber} status changed to ${status}.`, 'info');
    },
    [addToast, closeWorkOrder]
  );

  const commitMaterialIssue = useCallback(
    (input: MaterialIssueInput): ActionResult => {
      const targetWo = state.workOrders.find((w) => w.woNumber === input.woNumber);
      if (!targetWo) {
        const msg = 'Please select a valid Work Order before posting material consumption.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      const item = state.items.find((i) => i.code === input.itemCode);
      if (!item) {
        const msg = `Material ${input.itemCode} not found in Item Master.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      // Bug 5 fix: consumed already subtracts returnedQty; deduct consumed ONCE from free stock.
      const consumed = roundByUom(
        Math.max(0, input.openingQty + input.additionalQty - input.returnedQty),
        item.uom
      );
      if (consumed > item.stockFree + 0.001) {
        const msg = `Insufficient Free Stock for ${item.code}: tried to consume ${formatQty(
          consumed,
          item.uom
        )} ${item.uom} but only ${formatQty(item.stockFree, item.uom)} ${item.uom} is free.`;
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }

      setState((prev) => {
        const nextIssueSeq = prev.counters.issueSeq + 1;
        let nextWastageSeq = prev.counters.wastageSeq;
        const fyYear = targetWo.fy.slice(3, 7) || '2026';

        const bom = getLatestBomForItem(targetWo.productCode, prev.boms, targetWo.createdAt);
        const bomLine = bom?.lines.find((l) => l.childItemCode === item.code);
        const stdBomQty = bomLine
          ? roundByUom(targetWo.requiredQty * bomLine.qtyPer, item.uom)
          : 0;

        const issueEntry: MaterialIssueLog = {
          id: `SKP-MI-${fyYear}-${String(nextIssueSeq).padStart(5, '0')}`,
          woNumber: targetWo.woNumber,
          fy: targetWo.fy,
          itemCode: item.code,
          uom: item.uom,
          stdBomQty,
          openingIssued: roundByUom(input.openingQty, item.uom),
          additionalIssued: roundByUom(input.additionalQty, item.uom),
          returnedQty: roundByUom(input.returnedQty, item.uom),
          consumedQty: consumed,
          wastageQty: roundByUom(Math.max(0, input.wastageQty), item.uom),
          unitRate: item.unitRate,
          scrapType: input.scrapType,
          loggedAt: TODAY_ISO,
        };

        const updatedItems = prev.items.map((it) =>
          it.code === item.code
            ? { ...it, stockFree: Math.max(0, roundByUom(it.stockFree - consumed, it.uom)) }
            : it
        );

        let updatedWastage = prev.wastageLogs;
        if (input.wastageQty > 0) {
          nextWastageSeq += 1;
          updatedWastage = [
            {
              id: `SKP-WST-${fyYear}-${String(nextWastageSeq).padStart(5, '0')}`,
              woNumber: targetWo.woNumber,
              fy: targetWo.fy,
              itemCode: item.code,
              uom: item.uom,
              stageName: 'Material Preparation',
              category: 'Material Wastage',
              scrapType: input.scrapType,
              inputQty: Math.max(1, roundByUom(input.openingQty + input.additionalQty, item.uom)),
              wastageQty: roundByUom(input.wastageQty, item.uom),
              ratePerUnit: item.unitRate, // Same UOM guaranteed
              loggedAt: TODAY_ISO,
            },
            ...prev.wastageLogs,
          ];
        }

        return {
          ...prev,
          counters: {
            ...prev.counters,
            issueSeq: nextIssueSeq,
            wastageSeq: nextWastageSeq,
          },
          items: updatedItems,
          materialIssues: [issueEntry, ...prev.materialIssues],
          wastageLogs: updatedWastage,
        };
      });

      addToast(
        `Posted ${formatQty(consumed, item.uom)} ${item.uom} of ${item.code} directly to ${
          targetWo.woNumber
        }.`,
        'success'
      );
      return { ok: true };
    },
    [state.workOrders, state.items, addToast]
  );

  const restockItem = useCallback(
    (itemCode: string, addQty: number) => {
      if (!(addQty > 0)) return;
      const item = state.items.find((i) => i.code === itemCode);
      if (!item) return;
      const cleanAdd = roundByUom(addQty, item.uom);
      setState((prev) => ({
        ...prev,
        items: prev.items.map((it) =>
          it.code === itemCode
            ? { ...it, stockFree: roundByUom(it.stockFree + cleanAdd, it.uom) }
            : it
        ),
      }));
      addToast(`Received +${formatQty(cleanAdd, item.uom)} ${item.uom} into ${itemCode}.`, 'success');
    },
    [state.items, addToast]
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
      if (nextStatusLabel) {
        addToast(`Machine ${machineId} status updated to ${nextStatusLabel}.`, 'info');
      }
    },
    [addToast]
  );

  const upsertItem = useCallback(
    (itemInput: Omit<ItemMaster, 'dataSource'> & { dataSource?: 'seeded' | 'user' }): ActionResult => {
      const trimmedName = itemInput.name.trim();
      if (!trimmedName) {
        return { ok: false, error: 'Item name is required.' };
      }

      let savedCode = itemInput.code.trim().toUpperCase();
      setState((prev) => {
        let nextItemSeq = prev.counters.itemSeq;
        if (!savedCode) {
          nextItemSeq += 1;
          const prefix =
            itemInput.type === 'raw'
              ? 'SKP-RM'
              : itemInput.type === 'part'
              ? 'SKP-PRT'
              : 'SKP-ITM';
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
          sellingPrice: Math.max(0, Number(itemInput.sellingPrice) || 0),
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
      return { ok: true };
    },
    [addToast]
  );

  const saveBomMaster = useCallback(
    (bom: BomMaster): ActionResult => {
      if (!bom.parentItemCode || bom.lines.length === 0) {
        const msg = 'BOM requires a parent item and at least one child component line.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      setState((prev) => {
        const existingIdx = prev.boms.findIndex((b) => b.bomCode === bom.bomCode);
        const nextBomSeq = existingIdx === -1 ? prev.counters.bomSeq + 1 : prev.counters.bomSeq;
        const nextBoms =
          existingIdx >= 0
            ? prev.boms.map((b, idx) => (idx === existingIdx ? bom : b))
            : [bom, ...prev.boms];

        return {
          ...prev,
          counters: { ...prev.counters, bomSeq: nextBomSeq },
          boms: nextBoms,
        };
      });
      addToast(`Saved BOM ${bom.bomCode} (${bom.lines.length} component lines).`, 'success');
      return { ok: true };
    },
    [addToast]
  );

  const saveItemRouting = useCallback(
    (itemCode: string, steps: RoutingStep[]): ActionResult => {
      const sorted = [...steps].sort((a, b) => a.seqNo - b.seqNo);
      setState((prev) => ({
        ...prev,
        routings: {
          ...prev.routings,
          [itemCode]: sorted,
        },
      }));
      addToast(`Saved routing for ${itemCode} (${sorted.length} operations).`, 'success');
      return { ok: true };
    },
    [addToast]
  );

  const saveOperationsList = useCallback(
    (ops: OperationDef[]): ActionResult => {
      if (ops.length === 0) {
        const msg = 'At least one operation must remain defined.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
      }
      setState((prev) => ({
        ...prev,
        operations: ops.map((op) => ({ ...op })),
      }));
      addToast(`Updated Operations Master (${ops.length} operations).`, 'success');
      return { ok: true };
    },
    [addToast]
  );

  const exportErpJson = useCallback(() => {
    return JSON.stringify(state, null, 2);
  }, [state]);

  const importErpJson = useCallback(
    (rawJson: string): ActionResult => {
      try {
        const parsed = JSON.parse(rawJson);
        if (!isValidErpState(parsed)) {
          const msg = 'Invalid ERP JSON structure. Export a fresh backup from this ERP and retry.';
          addToast(msg, 'error');
          return { ok: false, error: msg };
        }
        setState(parsed);
        const audit = auditLotReconciliation(parsed.jobLots);
        addToast(
          audit.allValid
            ? `Imported ERP snapshot (${parsed.workOrders.length} orders, ${parsed.jobLots.length} lots). All lot identities valid.`
            : `Imported ERP snapshot with ${audit.violations.length} lot reconciliation warning(s) flagged!`,
          audit.allValid ? 'success' : 'warn'
        );
        return { ok: true };
      } catch {
        const msg = 'Could not parse JSON file. Ensure the file is valid UTF-8 JSON.';
        addToast(msg, 'error');
        return { ok: false, error: msg };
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
      // Ignore storage error
    }
    addToast('Restored initial seed data including 1000 / 500 / 160 / 65 lot acceptance tree.', 'info');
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
      saveBomMaster,
      saveItemRouting,
      saveOperationsList,
      openMesForWorkOrder,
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
      saveBomMaster,
      saveItemRouting,
      saveOperationsList,
      openMesForWorkOrder,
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
  if (!ctx) {
    throw new Error('useErp must be used within an ErpProvider');
  }
  return ctx;
}
