import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  buildInitialStages,
  createInitialErpState,
  formatNum,
  PRODUCTS_MASTER,
} from '../data/initialErpData';
import {
  ErpPersistentState,
  ErpTab,
  ToastMessage,
  WorkOrder,
  WorkOrderStatus,
} from '../types/erp';

const STORAGE_KEY = 'sky_king_packing_erp_v1';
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

export interface StageLogInput {
  woNumber: string;
  stageId: number;
  inQty: number;
  outQty: number;
  rejQty: number;
  wasteQty: number;
  machineId: string;
  operator: string;
  shift: string;
  durationHrs: number;
  downtimeMins: number;
  remarks: string;
  qcApproved: boolean;
}

export interface MaterialIssueInput {
  rmCode: string;
  openingQty: number;
  additionalQty: number;
  returnedQty: number;
  wastageQty: number;
  scrapType: string;
  woNumber?: string;
}

interface ErpContextValue {
  state: ErpPersistentState;
  activeTab: ErpTab;
  setActiveTab: (tab: ErpTab) => void;
  setSelectedFy: (fy: string) => void;
  setSelectedWoId: (woNumber: string) => void;
  isNewOrderModalOpen: boolean;
  setIsNewOrderModalOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  addToast: (message: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  createWorkOrder: (input: NewWorkOrderInput) => void;
  logStageRun: (input: StageLogInput) => void;
  commitMaterialIssue: (input: MaterialIssueInput) => void;
  restockMaterial: (rmCode: string, addKg: number) => void;
  toggleMachineStatus: (machineId: string) => void;
  updateWorkOrderStatus: (woNumber: string, status: WorkOrderStatus) => void;
  openMesForWorkOrder: (woNumber: string) => void;
  resetErpData: () => void;
  lastSavedAt: string;
}

const ErpContext = createContext<ErpContextValue | undefined>(undefined);

function loadStoredState(): ErpPersistentState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialErpState();
    const parsed = JSON.parse(raw) as ErpPersistentState;
    if (!parsed || !Array.isArray(parsed.workOrders) || !Array.isArray(parsed.rawMaterials)) {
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
    if (saved && ['dashboard', 'mes', 'materials', 'machines-costing'].includes(saved)) {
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
  const [isNewOrderModalOpen, setIsNewOrderModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch {
      // Ignore quota errors gracefully
    }
  }, [state]);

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
      }, 3600);
    },
    [dismissToast]
  );

  const setSelectedFy = useCallback(
    (fy: string) => {
      setState((prev) => ({ ...prev, selectedFy: fy }));
      addToast(`Switched financial view to ${fy}. Prior year records remain preserved.`, 'info');
    },
    [addToast]
  );

  const setSelectedWoId = useCallback((woNumber: string) => {
    setState((prev) => ({ ...prev, selectedWoId: woNumber }));
  }, []);

  const openMesForWorkOrder = useCallback(
    (woNumber: string) => {
      setState((prev) => ({ ...prev, selectedWoId: woNumber }));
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
        const nextSeq = prev.woSequence + 1;
        const seqStr = String(nextSeq).padStart(5, '0');
        const woNumber = `SKP-WO-2026-${seqStr}`;
        const batchNumber = `SKP-BAT-2026-${seqStr}`;
        createdWoNumber = woNumber;
        createdBatch = batchNumber;

        const prod = PRODUCTS_MASTER.find((p) => p.code === input.productCode) || PRODUCTS_MASTER[0];
        const rm = prev.rawMaterials.find((r) => r.code === prod.rmCode);
        const neededKg = input.requiredQty * prod.stdMatKgPerUnit;
        hasStock = rm ? rm.stockKg >= neededKg : true;

        const newWo: WorkOrder = {
          woNumber,
          batchNumber,
          customer: input.customer.trim(),
          soRef: input.soRef.trim(),
          productCode: input.productCode,
          requiredQty: input.requiredQty,
          completedQty: 0,
          currentStageIndex: 0,
          machineId: input.machineId,
          shift: input.shift,
          operator: 'Suresh Makwana',
          supervisor: input.supervisor.trim(),
          status: hasStock ? 'Ready for Production' : 'Material Pending',
          priority: input.priority,
          rmConsumedKg: 0,
          wastageQty: 0,
          labourCost: 8500,
          machineCost: 6200,
          overheadCost: 4500,
          createdAt: new Date().toISOString().slice(0, 10),
          stages: buildInitialStages(input.productCode, 0, input.requiredQty, 0),
        };

        return {
          ...prev,
          woSequence: nextSeq,
          selectedWoId: woNumber,
          workOrders: [newWo, ...prev.workOrders],
        };
      });

      setIsNewOrderModalOpen(false);
      addToast(
        `Created ${createdWoNumber} (${createdBatch}) — ${
          hasStock ? 'Ready for Production' : 'Material Pending (MRP Shortage)'
        }`,
        hasStock ? 'success' : 'warn'
      );
    },
    [addToast]
  );

  const logStageRun = useCallback(
    (input: StageLogInput) => {
      let toastMsg = '';
      let toastType: ToastMessage['type'] = 'success';

      setState((prev) => {
        const woIndex = prev.workOrders.findIndex((w) => w.woNumber === input.woNumber);
        if (woIndex === -1) return prev;

        const wo = prev.workOrders[woIndex];
        const stIdx = wo.stages.findIndex((s) => s.id === input.stageId);
        if (stIdx === -1) return prev;

        const mach = prev.machines.find((m) => m.id === input.machineId);
        const prod = PRODUCTS_MASTER.find((p) => p.code === wo.productCode) || PRODUCTS_MASTER[0];

        const updatedStages = wo.stages.map((stage, i) => {
          if (i !== stIdx) return stage;
          return {
            ...stage,
            inQty: input.inQty,
            outQty: input.outQty,
            rejQty: input.rejQty,
            wasteQty: input.wasteQty,
            status: (input.qcApproved ? 'Completed' : 'Pending') as WorkOrder['stages'][number]['status'],
            approved: input.qcApproved,
            remarks: input.remarks,
          };
        });

        const nextApplicableIdx = updatedStages.findIndex((s, i) => i > stIdx && s.applicable);

        let nextStageIndex = wo.currentStageIndex;
        let nextCompletedQty = wo.completedQty;
        let nextStatus = wo.status;
        let fgReadyDelta = 0;
        let fgValDelta = 0;
        let todayDelta = 0;
        let qcPendingDelta = 0;

        if (input.qcApproved && nextApplicableIdx !== -1) {
          nextStageIndex = nextApplicableIdx;
          updatedStages[nextApplicableIdx] = {
            ...updatedStages[nextApplicableIdx],
            inQty: input.outQty,
            status: 'In Progress',
          };
          nextCompletedQty = Math.min(wo.requiredQty, Math.max(wo.completedQty, input.outQty));
          nextStatus = input.stageId === 9 ? 'Quality Inspection' : 'In Progress';
          toastMsg = `Stage ${input.stageId} logged. Stage ${updatedStages[nextApplicableIdx].id} received ${formatNum(
            input.outQty
          )} units.`;
          toastType = 'success';
        } else if (input.qcApproved && nextApplicableIdx === -1) {
          nextStageIndex = stIdx;
          nextCompletedQty = Math.min(wo.requiredQty, input.outQty > 0 ? input.outQty : wo.requiredQty);
          nextStatus = 'Completed';
          fgReadyDelta = nextCompletedQty;
          fgValDelta = Math.round(nextCompletedQty * prod.unitPrice);
          todayDelta = nextCompletedQty;
          toastMsg = `${wo.woNumber} completed. ${formatNum(nextCompletedQty)} units transferred to Finished Goods.`;
          toastType = 'success';
        } else {
          nextStatus = 'Rework Required';
          qcPendingDelta = 1;
          toastMsg = `Stage ${input.stageId} flagged for Rework Required (QC check not approved).`;
          toastType = 'warn';
        }

        const updatedWo: WorkOrder = {
          ...wo,
          stages: updatedStages,
          currentStageIndex: nextStageIndex,
          completedQty: nextCompletedQty,
          status: nextStatus,
          machineId: input.machineId,
          operator: input.operator.trim() || wo.operator,
          shift: input.shift,
          wastageQty: Number((wo.wastageQty + input.wasteQty + input.rejQty).toFixed(1)),
          labourCost: wo.labourCost + Math.round(input.durationHrs * 145),
          machineCost: wo.machineCost + Math.round(input.durationHrs * (mach ? mach.hourlyCost : 500)),
        };

        const updatedWorkOrders = prev.workOrders.map((item, idx) => (idx === woIndex ? updatedWo : item));

        const updatedMachines = prev.machines.map((m) =>
          m.id === input.machineId
            ? { ...m, downtimeHrs: Number((m.downtimeHrs + input.downtimeMins / 60).toFixed(1)) }
            : m
        );

        const newWastageLogs =
          input.wasteQty > 0
            ? [
                {
                  id: `SKP-WST-2026-000${44 + prev.wastageLogs.length}`,
                  woNumber: wo.woNumber,
                  stageName: updatedStages[stIdx].name,
                  category: 'Process Wastage',
                  scrapType: 'Reusable Scrap (Granule/Trim Regrind)',
                  inputQty: input.inQty || 1,
                  wastageQty: input.wasteQty,
                  ratePerUnit: prod.stdCost,
                  loggedAt: new Date().toLocaleString([], {
                    month: 'short',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                },
                ...prev.wastageLogs,
              ]
            : prev.wastageLogs;

        return {
          ...prev,
          finishedGoodsReadyQty: prev.finishedGoodsReadyQty + fgReadyDelta,
          finishedGoodsValueInr: prev.finishedGoodsValueInr + fgValDelta,
          completedTodayQty: prev.completedTodayQty + todayDelta,
          qualityPendingCount: prev.qualityPendingCount + qcPendingDelta,
          workOrders: updatedWorkOrders,
          machines: updatedMachines,
          wastageLogs: newWastageLogs,
        };
      });

      if (toastMsg) {
        addToast(toastMsg, toastType);
      }
    },
    [addToast]
  );

  const commitMaterialIssue = useCallback(
    (input: MaterialIssueInput) => {
      const consumed = Math.max(0, input.openingQty + input.additionalQty - input.returnedQty);
      setState((prev) => {
        const rm = prev.rawMaterials.find((r) => r.code === input.rmCode);
        if (!rm) return prev;

        const targetWoNumber = input.woNumber || prev.workOrders[0]?.woNumber || 'SKP-WO-2026-00101';

        const updatedRawMaterials = prev.rawMaterials.map((item) =>
          item.code === input.rmCode
            ? { ...item, stockKg: Math.max(0, Number((item.stockKg - consumed).toFixed(1))) }
            : item
        );

        const updatedWorkOrders = prev.workOrders.map((wo) =>
          wo.woNumber === targetWoNumber
            ? { ...wo, rmConsumedKg: Number((wo.rmConsumedKg + consumed).toFixed(1)) }
            : wo
        );

        const updatedWastage =
          input.wastageQty > 0
            ? [
                {
                  id: `SKP-WST-2026-000${44 + prev.wastageLogs.length}`,
                  woNumber: targetWoNumber,
                  stageName: 'Raw Material Preparation',
                  category: 'Material Wastage',
                  scrapType: input.scrapType,
                  inputQty: Math.max(1, input.openingQty + input.additionalQty),
                  wastageQty: input.wastageQty,
                  ratePerUnit: rm.ratePerKg,
                  loggedAt: new Date().toLocaleString([], {
                    month: 'short',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                },
                ...prev.wastageLogs,
              ]
            : prev.wastageLogs;

        return {
          ...prev,
          rawMaterials: updatedRawMaterials,
          workOrders: updatedWorkOrders,
          wastageLogs: updatedWastage,
        };
      });

      addToast(`Posted ${formatNum(consumed)} kg consumption for ${input.rmCode} to warehouse ledger.`, 'success');
    },
    [addToast]
  );

  const restockMaterial = useCallback(
    (rmCode: string, addKg: number) => {
      if (addKg <= 0) return;
      setState((prev) => ({
        ...prev,
        rawMaterials: prev.rawMaterials.map((rm) =>
          rm.code === rmCode ? { ...rm, stockKg: Number((rm.stockKg + addKg).toFixed(1)) } : rm
        ),
      }));
      addToast(`Received +${formatNum(addKg)} kg stock into ${rmCode}.`, 'success');
    },
    [addToast]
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

  const updateWorkOrderStatus = useCallback(
    (woNumber: string, status: WorkOrderStatus) => {
      setState((prev) => ({
        ...prev,
        workOrders: prev.workOrders.map((wo) => (wo.woNumber === woNumber ? { ...wo, status } : wo)),
      }));
      addToast(`${woNumber} status changed to ${status}.`, 'info');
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
    addToast('Demo data restored to initial Shapar plant baseline.', 'info');
  }, [addToast]);

  const value = useMemo<ErpContextValue>(
    () => ({
      state,
      activeTab,
      setActiveTab,
      setSelectedFy,
      setSelectedWoId,
      isNewOrderModalOpen,
      setIsNewOrderModalOpen,
      toasts,
      addToast,
      dismissToast,
      createWorkOrder,
      logStageRun,
      commitMaterialIssue,
      restockMaterial,
      toggleMachineStatus,
      updateWorkOrderStatus,
      openMesForWorkOrder,
      resetErpData,
      lastSavedAt,
    }),
    [
      state,
      activeTab,
      setActiveTab,
      setSelectedFy,
      setSelectedWoId,
      isNewOrderModalOpen,
      toasts,
      addToast,
      dismissToast,
      createWorkOrder,
      logStageRun,
      commitMaterialIssue,
      restockMaterial,
      toggleMachineStatus,
      updateWorkOrderStatus,
      openMesForWorkOrder,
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
