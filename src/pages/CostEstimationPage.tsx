import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cog,
  GitBranch,
  Lock,
  Package,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShoppingCart,
  Trash2,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import { BarList } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, formatRate, TODAY_ISO } from '../data/initialErpData';
import {
  AdditionalCostCategory,
  AllocationMethod,
  EstimateAdditionalCostLine,
  EstimateApprovalChecklist,
  EstimateLabourLine,
  EstimateMachineLine,
  OrderEstimate,
} from '../types/erp';
import {
  calculateOrderCostBreakdown,
  getOrderStatusStyle,
  round2,
} from '../utils/costingEngine';
import {
  buildDefaultOrderEstimate,
  buildEstimatedVsActualComparison,
  CHECKLIST_LABELS,
  computeEstimateSummary,
  MANUAL_MACHINE_ID,
} from '../utils/estimationEngine';
import { getOrderProgress, getOrderWorkOrders, orderLines, qtyNeedingProduction } from '../utils/orderProgress';

type EstSubTab = 'summary' | 'materials' | 'labour' | 'machines' | 'additional' | 'approval' | 'variance';

const ALLOCATION_METHODS: AllocationMethod[] = [
  'Per Unit',
  'Per Batch',
  'Per Machine Hour',
  'Per Labour Hour',
  'Fixed per Order',
  '% of Material Cost',
];

const ADDITIONAL_CATEGORIES: AdditionalCostCategory[] = [
  'Electricity',
  'Consumables',
  'Maintenance',
  'Tooling',
  'Outsourced Processing',
  'Factory Overhead',
  'Packaging',
  'Transportation',
  'Loading & Unloading',
  'Other',
];

export function CostEstimationPage() {
  const {
    state,
    setSelectedOrderId,
    openOrderDetails,
    saveOrderEstimate,
    approveOrderEstimate,
    rejectOrderEstimate,
    reviseApprovedEstimate,
    createPurchaseRequisition,
    requestShortages,
    reserveOrderMaterials,
    createWorkOrderForOrder,
    can,
  } = useErp();

  const orders = state.customerOrders;
  const activeOrder = useMemo(() => {
    if (state.selectedOrderId) {
      const hit = orders.find((o) => o.orderId === state.selectedOrderId);
      if (hit) return hit;
    }
    return orders[0] || null;
  }, [orders, state.selectedOrderId]);

  const [subTab, setSubTab] = useState<EstSubTab>('summary');
  const [draft, setDraft] = useState<OrderEstimate | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveReason, setSaveReason] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [revisionReason, setRevisionReason] = useState('');

  // Load or build estimate when order changes or stored version updates
  const storedEstimate = useMemo(() => {
    if (!activeOrder) return null;
    return (state.orderEstimates || []).find((e) => e.orderId === activeOrder.orderId) || null;
  }, [activeOrder, state.orderEstimates]);

  // Reload the form only when this estimate itself changed, so other entries do not wipe unsaved edits.
  const storedKey = storedEstimate
    ? `${storedEstimate.version}|${storedEstimate.status}|${storedEstimate.revisions.length}|${JSON.stringify(storedEstimate.reservedMap || {})}`
    : 'none';
  useEffect(() => {
    if (!activeOrder) {
      setDraft(null);
      return;
    }
    const base = storedEstimate
      ? JSON.parse(JSON.stringify(storedEstimate)) as OrderEstimate
      : buildDefaultOrderEstimate(activeOrder, state, TODAY_ISO);
    setDraft(base);
    setDirty(false);
    setRejectReason('');
    setRevisionReason('');
  }, [activeOrder?.orderId, storedKey]);

  const isApproved = draft?.status === 'Approved';
  /** In production since before estimates existed: the figures can be compared, but there is nothing left to approve. */
  const startedWithoutPlan = !storedEstimate && activeOrder !== null && getOrderWorkOrders(state, activeOrder).length > 0;
  const isLocked = isApproved || startedWithoutPlan || !can('manage_estimates') || ['Closed', 'Cancelled'].includes(activeOrder?.status || '');

  const summary = useMemo(() => {
    if (!draft || !activeOrder) return null;
    return computeEstimateSummary(draft, activeOrder, state);
  }, [draft, activeOrder, state]);

  const actualBreakdown = useMemo(() => {
    if (!activeOrder) return null;
    return calculateOrderCostBreakdown(activeOrder, state);
  }, [activeOrder, state]);

  const variance = useMemo(() => {
    if (!activeOrder || !summary || !actualBreakdown) return null;
    return buildEstimatedVsActualComparison(activeOrder, summary, actualBreakdown, state);
  }, [activeOrder, summary, actualBreakdown, state]);

  if (!activeOrder || !draft || !summary) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <p className="text-sm font-medium text-slate-700">No customer orders available for cost estimation.</p>
        <p className="text-xs text-slate-500 mt-1">Create a customer order first to plan materials, labour, machines, and profit.</p>
      </div>
    );
  }

  const checkedCount = CHECKLIST_LABELS.filter((c) => draft.checklist[c.key]).length;
  const shortNow = summary.materials.filter((m) => m.purchaseShortage > 0);
  const facts: Record<keyof EstimateApprovalChecklist, string> = {
    orderConfirmed: `${activeOrder.customerName}, ${formatQty(activeOrder.orderQty, activeOrder.uom)} ${activeOrder.uom}, ${formatINR(summary.expectedRevenue)}`,
    bomVerified: activeOrder.bomVersionSnapshot || 'No BOM',
    materialsCalculated: `${summary.materials.length} materials, ${formatINR(summary.totalMaterialWithWastage)}`,
    availabilityChecked: shortNow.length ? `${shortNow.length} short: ${shortNow.map((m) => m.itemName).join(', ')}` : 'Everything is in stock',
    wastageApproved: `${formatINR(summary.wastageCost)}, ${draft.materials.filter((m) => m.bomWastagePct !== undefined && m.bomWastagePct !== m.plannedWastagePct).length} changed from BOM`,
    labourEstimated: `${summary.totalLabourHours} employee-hours, ${formatINR(summary.labourCost)}`,
    machinesAllocated: summary.scheduleConflicts.length ? summary.scheduleConflicts.join(' ') : `${summary.totalMachineHours} machine hours, no conflict`,
    timelineConfirmed: `${formatDateDDMMMYYYY(summary.completionDate)}, required by ${formatDateDDMMMYYYY(activeOrder.expectedDeliveryDate)}`,
    costReviewed: `${formatINR(summary.totalEstimatedCost)}, ${formatRate(summary.estimatedCostPerUnit)} per unit`,
    profitReviewed: `${formatINR(summary.expectedProfit)} (${summary.expectedMarginPct}%)`,
  };
  const planEnded = ['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(activeOrder.status);
  const productionLeft =
    !planEnded &&
    getOrderProgress(state, activeOrder).products.some((p) => qtyNeedingProduction(p) > 0);
  const costRows: Array<[string, number]> = [
    ['Material (net)', summary.netMaterialCost],
    ['Material wastage', summary.wastageCost],
    ['Labour', summary.labourCost],
    ['Machine', summary.machineCost],
    ['Electricity', summary.electricityCost],
    ['Factory overhead', summary.overheadCost],
    ['Packaging', summary.packagingCost],
    ['Transportation', summary.logisticsCost],
    ['Other', summary.otherCost],
  ];
  const maxTimelineDay = Math.max(1, ...summary.timeline.map((t) => t.endDay));

  const patchDraft = (updater: (prev: OrderEstimate) => OrderEstimate) => {
    if (isLocked) return;
    setDraft((prev) => (prev ? updater(prev) : prev));
    setDirty(true);
  };

  const handleSave = (status: OrderEstimate['status']) => {
    const res = saveOrderEstimate(
      { ...draft, status },
      saveReason.trim() ||
        (status !== 'Awaiting Approval' ? undefined : draft.status === 'Awaiting Approval' ? 'Changed during the approval check' : 'Submitted for management approval')
    );
    if (res.ok) {
      setDirty(false);
      setSaveReason('');
    }
    return res;
  };

  const handleApprove = () => {
    if (dirty && !handleSave('Awaiting Approval').ok) return;
    approveOrderEstimate(activeOrder.orderId);
  };

  const handleReject = () => {
    const res = rejectOrderEstimate(activeOrder.orderId, rejectReason);
    if (res.ok) setRejectReason('');
  };

  const handleRevise = () => {
    const res = reviseApprovedEstimate(activeOrder.orderId, revisionReason);
    if (res.ok) setRevisionReason('');
  };

  const isMultiProduct = activeOrder ? orderLines(activeOrder).length > 1 : false;
  const productNameOf = (code?: string) => (code ? state.items.find((i) => i.code === code)?.name || code : 'Whole order');
  const alternativesFor = (parentCode: string | undefined, original: string): string[] =>
    [
      ...new Set(
        state.boms
          .filter((b) => b.parentItemCode === (parentCode || activeOrder.productCode))
          .flatMap((b) => b.lines.find((l) => l.childItemCode === original)?.alternativeItemCodes || [])
      ),
    ].filter((code) => state.items.some((i) => i.code === code));

  const swapMaterial = (index: number, code: string) => {
    const item = state.items.find((i) => i.code === code);
    if (!item) return;
    patchDraft((p) => ({
      ...p,
      materials: p.materials.map((row, i) => {
        if (i !== index) return row;
        const original = row.substituteFor || row.childItemCode;
        return {
          ...row,
          childItemCode: code,
          itemName: item.name,
          uom: item.uom,
          unitCost: item.avgCost || item.unitRate,
          substituteFor: code === original ? undefined : original,
        };
      }),
    }));
  };

  const handleAddLabourRow = () => {
    const nextSeq = (draft.labour.length + 1) * 10;
    const row: EstimateLabourLine = {
      opSeq: nextSeq,
      opCode: `OP-${String(draft.labour.length + 1).padStart(2, '0')}`,
      opName: 'Additional Operation',
      employees: 2,
      estimatedHours: 4,
      overtimeHours: 0,
      hourlyRate: 160,
      shift: 'Shift A (8h)',
      plannedCost: 0,
    };
    patchDraft((p) => ({ ...p, labour: [...p.labour, row] }));
  };

  const handleAddMachineRow = () => {
    const mach = state.machines[0];
    const nextSeq = (draft.machines.length + 1) * 10;
    const row: EstimateMachineLine = {
      opSeq: nextSeq,
      opCode: `OP-${String(draft.machines.length + 1).padStart(2, '0')}`,
      opName: 'Additional Machine Step',
      machineId: mach?.id || MANUAL_MACHINE_ID,
      machineName: mach?.name || 'Work Centre',
      plannedHours: 4,
      setupMinutes: 20,
      downtimeHours: 0.25,
      hourlyCost: mach?.hourlyCost || 400,
      energyKwh: 30,
      parallelWithPrev: false,
      plannedCost: 0,
    };
    patchDraft((p) => ({ ...p, machines: [...p.machines, row] }));
  };

  const handleAddAdditionalCost = () => {
    const row: EstimateAdditionalCostLine = {
      id: `AC-${Date.now()}`,
      category: 'Other',
      label: 'Custom Order Expense',
      isDirect: false,
      allocationMethod: 'Fixed per Order',
      rate: 2500,
      totalCost: 2500,
    };
    patchDraft((p) => ({ ...p, additionalCosts: [...p.additionalCosts, row] }));
  };

  const tabs: Array<{ id: EstSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'summary', label: 'Cost Summary', icon: Calculator },
    { id: 'materials', label: 'Material & Wastage', icon: Package },
    { id: 'labour', label: 'Labour & Shifts', icon: Users },
    { id: 'machines', label: 'Machines & Timeline', icon: Cog },
    { id: 'additional', label: 'Additional Costs', icon: Plus },
    { id: 'approval', label: `Approval (${checkedCount}/10)`, icon: ClipboardCheck },
    { id: 'variance', label: 'Estimated vs Actual', icon: TrendingUp },
  ];

  return (
    <div className="space-y-5">
      {/* Header & Order Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
          <div className="min-w-0 max-w-full">
            <label htmlFor="est-order-select" className="block text-[11px] font-medium text-slate-500 uppercase tracking-wider mb-1">
              Production Planning &amp; Cost Estimation
            </label>
            <div className="flex items-center gap-2.5 flex-wrap">
              <select
                id="est-order-select"
                value={activeOrder.orderId}
                onChange={(e) => setSelectedOrderId(e.target.value)}
                className="w-full sm:w-auto max-w-full min-w-0 truncate text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                {orders.map((o) => (
                  <option key={o.orderId} value={o.orderId}>
                    {o.orderId} · {o.customerName} ({orderLines(o).map((l) => `${formatQty(l.qty, l.uom)} ${l.productName}`).join(', ')})
                  </option>
                ))}
              </select>
              <span className={`inline-flex items-center px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${getOrderStatusStyle(activeOrder.status)}`}>
                {activeOrder.status}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap">
                v{draft.version}
                {isApproved && <Lock className="w-3 h-3 text-emerald-600" />}
              </span>
              <span className="text-xs text-slate-600">Estimate: {startedWithoutPlan ? 'none' : draft.status}</span>
              {dirty && !isLocked && (
                <span className="text-xs font-medium text-amber-700">Unsaved changes</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap lg:justify-end lg:shrink-0 lg:max-w-[45%] xl:max-w-none">
          <button
            type="button"
            onClick={() => openOrderDetails(activeOrder.orderId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Order Details
          </button>
          {!isLocked && (
            <>
              <button
                type="button"
                onClick={() => handleSave('Draft')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Draft
              </button>
              <button
                type="button"
                onClick={() => handleSave('Estimation Completed')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Mark Estimate Complete
              </button>
              <button
                type="button"
                onClick={() => handleSave('Awaiting Approval')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Submit for Approval
              </button>
            </>
          )}
          {(isApproved || startedWithoutPlan) && productionLeft && can('manage_production') && (
            <button
              type="button"
              onClick={() => createWorkOrderForOrder(activeOrder.orderId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Release Work Order
            </button>
          )}
        </div>
      </div>

      {startedWithoutPlan && (
        <p className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm text-blue-900">
          This order was already in production before cost estimates were used, so it goes on without an approval. The figures below use today&apos;s rates and are
          only for comparison.
          {actualBreakdown && actualBreakdown.estimatedTotalCost > 0 && ` The order keeps its first estimate of ${formatINR(actualBreakdown.estimatedTotalCost)}.`}
        </p>
      )}

      {/* Order Context Bar */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs text-slate-600">
        <div><span className="text-slate-400">Customer:</span> <strong className="text-slate-800">{activeOrder.customerName}</strong></div>
        <div><span className="text-slate-400">Product:</span> <strong className="text-slate-800">{orderLines(activeOrder).map((l) => `${l.productName} (${formatQty(l.qty, l.uom)} ${l.uom} at ${formatINR(l.unitPrice)})`).join(', ')}</strong></div>
        <div><span className="text-slate-400">Order Qty:</span> <strong className="text-slate-800 font-mono tabular-nums">{formatQty(activeOrder.orderQty, activeOrder.uom)} {activeOrder.uom}</strong></div>
        <div><span className="text-slate-400">Due Date:</span> <strong className="text-slate-800 font-mono">{formatDateDDMMMYYYY(activeOrder.expectedDeliveryDate)}</strong></div>
        <div><span className="text-slate-400">BOM:</span> <strong className="text-slate-800 font-mono">{activeOrder.bomVersionSnapshot}</strong></div>
      </div>

      {/* Pre-Production Cost Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500 font-medium">Material (Net)</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">{formatINR(summary.netMaterialCost)}</div>
          <div className="text-[11px] text-amber-700 font-mono tabular-nums mt-0.5">+ Wastage {formatINR(summary.wastageCost)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500 font-medium">Labour &amp; Machine</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">{formatINR(summary.labourCost + summary.machineCost)}</div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            {summary.totalLabourHours}h Lab · {summary.totalMachineHours}h MC
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500 font-medium">OH / Elec / Pkg / Log</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">
            {formatINR(summary.electricityCost + summary.overheadCost + summary.packagingCost + summary.logisticsCost + summary.otherCost)}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            Pkg {formatINR(summary.packagingCost)} · Log {formatINR(summary.logisticsCost)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500 font-medium">Total Est. Cost</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">{formatINR(summary.totalEstimatedCost)}</div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            {formatRate(summary.estimatedCostPerUnit)} / unit
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500 font-medium">Expected Profit</div>
          <div className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${summary.expectedProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {formatINR(summary.expectedProfit)}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
            Rev {formatINR(summary.expectedRevenue)} · <span className={summary.expectedMarginPct >= 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>{summary.expectedMarginPct}%</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500 font-medium">Est. Timeline</div>
          <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-0.5">{summary.workingDays} {summary.workingDays === 1 ? 'Day' : 'Days'}</div>
          <div className={`text-[11px] font-mono mt-0.5 ${summary.completionDate > activeOrder.expectedDeliveryDate ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
            End: {formatDateDDMMMYYYY(summary.completionDate)}
          </div>
        </div>
      </div>

      {/* Shortage Banner if any */}
      {summary.shortageItemCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>{summary.shortageItemCount} material shortage{summary.shortageItemCount > 1 ? 's' : ''}</strong> detected before production start · Estimated purchase cost{' '}
              <strong className="font-mono tabular-nums">{formatINR(summary.totalShortageEstCost)}</strong>.
            </span>
          </div>
          <span className="flex gap-3">
            <button type="button" onClick={() => setSubTab('materials')} className="text-xs font-semibold text-amber-800 hover:underline whitespace-nowrap cursor-pointer">
              Review shortages
            </button>
            {!planEnded && (
              <button type="button" onClick={() => requestShortages(activeOrder.orderId)} className="text-xs font-semibold text-amber-800 hover:underline whitespace-nowrap cursor-pointer">
                Request all for purchase
              </button>
            )}
          </span>
        </div>
      )}

      {draft.status === 'Rejected' && (
        <p className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-sm text-rose-900">
          <strong>Rejected:</strong> {draft.rejectedReason}. Correct the estimate and submit it again.
        </p>
      )}
      {summary.scheduleConflicts.length > 0 && (
        <p className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-900">{summary.scheduleConflicts.join(' ')}</p>
      )}

      {/* Sub-tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="border-b border-slate-200 px-3 pt-2 flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 2xl:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 hidden 2xl:block" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="p-4">
          {subTab === 'summary' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <table className="w-full text-xs">
                <tbody className="divide-y divide-slate-100">
                  {costRows.map(([label, value]) => (
                    <tr key={label}>
                      <td className="py-2 text-slate-700">{label}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formatINR(value)}</td>
                      <td className="py-2 pl-3 text-right font-mono tabular-nums text-slate-500 w-16">
                        {summary.totalEstimatedCost > 0 ? round2((value / summary.totalEstimatedCost) * 100) : 0}%
                      </td>
                    </tr>
                  ))}
                  {([
                    ['Total estimated cost', summary.totalEstimatedCost],
                    ['Cost per unit', summary.estimatedCostPerUnit],
                    ['Expected revenue', summary.expectedRevenue],
                    ['Expected profit', summary.expectedProfit],
                  ] as Array<[string, number]>).map(([label, value]) => (
                    <tr key={label} className="font-bold bg-slate-50">
                      <td className="py-2 px-1">{label}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{label === 'Cost per unit' ? formatRate(value) : formatINR(value)}</td>
                      <td className="py-2 pl-3 text-right font-mono tabular-nums">{label === 'Expected profit' ? `${summary.expectedMarginPct}%` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="space-y-3">
                <BarList
                  rows={costRows.filter(([, v]) => v > 0).map(([label, value]) => ({ key: label, label, bars: [{ name: label, value, color: 'bg-blue-700' }] }))}
                  format={formatINR}
                />
                <p className="text-xs text-slate-600">
                  Direct cost {formatINR(summary.directCostTotal)}. Allocated cost {formatINR(summary.allocatedCostTotal)}.
                </p>
              </div>
            </div>
          )}

          {/* 1. MATERIAL & WASTAGE */}
          {subTab === 'materials' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">BOM Material Requirement, Expected Wastage &amp; Stock Check</h3>
                  <p className="text-xs text-slate-500">
                    Formula: Planned Issue Qty = Net Required Qty + (Net Required Qty × Wastage %). Edit wastage % to see live cost &amp; shortage updates.
                  </p>
                </div>
                {!isLocked && (
                  <input
                    type="text"
                    placeholder="Optional revision note for save..."
                    value={saveReason}
                    onChange={(e) => setSaveReason(e.target.value)}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 w-60 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Material</th>
                      <th className="py-2.5 px-2 text-right">Per Unit</th>
                      <th className="py-2.5 px-2 text-right">Net Req</th>
                      <th className="py-2.5 px-2 text-right">Wastage %</th>
                      <th className="py-2.5 px-2 text-right">Waste Qty</th>
                      <th className="py-2.5 px-2 text-right">Planned Issue</th>
                      <th className="py-2.5 px-2 text-right">Stock</th>
                      <th className="py-2.5 px-2 text-right">Reserved (Other)</th>
                      <th className="py-2.5 px-2 text-right">Available</th>
                      <th className="py-2.5 px-2 text-right">Shortage</th>
                      <th className="py-2.5 px-2 text-right">Unit Rate</th>
                      <th className="py-2.5 px-3 text-right">Total Cost</th>
                      <th className="py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.materials.map((m, idx) => (
                      <tr key={`${m.parentCode}-${m.childItemCode}-${idx}`} className={m.purchaseShortage > 0 ? 'bg-amber-50/40' : ''}>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{m.itemName}</div>
                          <div className="text-[11px] font-mono text-slate-500">{m.childItemCode}</div>
                          {m.substituteFor && <div className="text-[11px] text-blue-700">Instead of {m.substituteFor}</div>}
                          {!isLocked && alternativesFor(m.parentCode, m.substituteFor || m.childItemCode).length > 0 && (
                            <select
                              aria-label={`Material choice for ${m.itemName}`}
                              value={m.childItemCode}
                              onChange={(e) => swapMaterial(idx, e.target.value)}
                              className="mt-1 border border-slate-300 rounded px-1 py-0.5 text-[11px] bg-white max-w-[180px]"
                            >
                              {[m.substituteFor || m.childItemCode, ...alternativesFor(m.parentCode, m.substituteFor || m.childItemCode)].map((code) => (
                                <option key={code} value={code}>{state.items.find((i) => i.code === code)?.name || code}</option>
                              ))}
                            </select>
                          )}
                          {draft.materials[idx].bomWastagePct !== undefined && draft.materials[idx].bomWastagePct !== m.plannedWastagePct && (
                            isLocked ? (
                              <div className="text-[11px] text-amber-700 mt-0.5">BOM {m.bomWastagePct}%. Reason: {m.wastageChangeReason}</div>
                            ) : (
                              <input
                                type="text"
                                aria-label={`Reason for changing wastage of ${m.itemName}`}
                                placeholder={`Reason for changing from ${m.bomWastagePct}% (required)`}
                                value={draft.materials[idx].wastageChangeReason || ''}
                                onChange={(e) =>
                                  patchDraft((prev) => ({
                                    ...prev,
                                    materials: prev.materials.map((row, i) => (i === idx ? { ...row, wastageChangeReason: e.target.value } : row)),
                                  }))
                                }
                                className="mt-1 w-56 border border-amber-400 rounded px-1.5 py-1 text-[11px]"
                              />
                            )
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{m.qtyPer} {m.uom}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatQty(m.netRequiredQty, m.uom)} {m.uom}</td>
                        <td className="py-2.5 px-2 text-right">
                          {isLocked ? (
                            <span className="font-mono tabular-nums">{m.plannedWastagePct}%</span>
                          ) : (
                            <input
                              type="number"
                              min={0}
                              max={50}
                              step={0.5}
                              aria-label={`Wastage % for ${m.itemName}`}
                              value={draft.materials[idx].plannedWastagePct}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                patchDraft((prev) => ({
                                  ...prev,
                                  materials: prev.materials.map((row, i) =>
                                    i === idx ? { ...row, plannedWastagePct: val } : row
                                  ),
                                }));
                              }}
                              className="w-16 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-amber-700">
                          {formatQty(m.plannedWastageQty, m.uom)} {m.uom}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatQty(m.plannedIssueQty, m.uom)} {m.uom}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatQty(m.physicalStock, m.uom)}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-500">{formatQty(m.reservedOtherOrders, m.uom)}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatQty(m.freeForOrder, m.uom)}</td>
                        <td className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${m.purchaseShortage > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {m.purchaseShortage > 0 ? `${formatQty(m.purchaseShortage, m.uom)} ${m.uom}` : '0'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatRate(m.unitCost)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(m.estimatedMaterialCost + m.estimatedWastageCost)}
                        </td>
                        <td className="py-2.5 px-3">
                          {m.purchaseShortage > 0 && m.onOrderQty >= m.purchaseShortage ? (
                            <span className="text-[11px] text-blue-700 font-medium">On order {formatQty(m.onOrderQty, m.uom)}</span>
                          ) : m.purchaseShortage > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                createPurchaseRequisition({
                                  orderId: activeOrder.orderId,
                                  itemCode: m.childItemCode,
                                  requestedQty: round2(m.purchaseShortage - m.onOrderQty),
                                  remarks: `Estimate shortage for ${activeOrder.orderId} (${m.plannedWastagePct}% wastage allowance)`,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded hover:bg-amber-200 whitespace-nowrap cursor-pointer"
                            >
                              <ShoppingCart className="w-3 h-3" />
                              Raise PR
                            </button>
                          ) : (
                            <span className="text-[11px] text-emerald-700 font-medium">Covered</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                    <tr>
                      <td colSpan={11} className="py-2.5 px-3 text-right text-slate-600">
                        Net Material {formatINR(summary.netMaterialCost)} + Expected Wastage {formatINR(summary.wastageCost)} =
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {formatINR(summary.totalMaterialWithWastage)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* 2. LABOUR & SHIFTS */}
          {subTab === 'labour' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Operation-wise Labour &amp; Shift Plan</h3>
                  <p className="text-xs text-slate-500">Overtime hours are automatically calculated at 1.5× regular hourly rate.</p>
                </div>
                {!isLocked && (
                  <button
                    type="button"
                    onClick={handleAddLabourRow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Operation
                  </button>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Step</th>
                      <th className="py-2.5 px-3">Operation</th>
                      <th className="py-2.5 px-2 text-right">Employees</th>
                      <th className="py-2.5 px-2 text-right">Hrs/Emp (incl. OT)</th>
                      <th className="py-2.5 px-2 text-right">OT Hrs/Emp</th>
                      <th className="py-2.5 px-2 text-right">Rate (₹/h)</th>
                      <th className="py-2.5 px-3">Shift</th>
                      <th className="py-2.5 px-3 text-right">Planned Cost</th>
                      {!isLocked && <th className="py-2.5 px-2" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.labour.map((l, idx) => (
                      <tr key={`${l.opSeq}-${idx}`}>
                        <td className="py-2 px-3 font-mono text-slate-500">{l.opCode}</td>
                        <td className="py-2 px-3">
                          {isLocked ? (
                            <span className="font-medium text-slate-900">{l.opName}</span>
                          ) : (
                            <input
                              type="text"
                              aria-label={`Operation name ${l.opCode}`}
                              value={draft.labour[idx].opName}
                              onChange={(e) =>
                                patchDraft((p) => ({
                                  ...p,
                                  labour: p.labour.map((r, i) => (i === idx ? { ...r, opName: e.target.value } : r)),
                                }))
                              }
                              className="border border-slate-300 rounded px-2 py-1 text-xs w-48"
                            />
                          )}
                          {isMultiProduct && <span className="block mt-0.5 text-[11px] text-slate-500">{productNameOf(l.parentCode)}</span>}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? l.employees : (
                            <input
                              type="number" min={1} max={100}
                              aria-label={`Employees for ${l.opName}`}
                              value={draft.labour[idx].employees}
                              onChange={(e) => patchDraft((p) => ({ ...p, labour: p.labour.map((r, i) => (i === idx ? { ...r, employees: Math.max(1, Number(e.target.value) || 1) } : r)) }))}
                              className="w-16 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? l.estimatedHours : (
                            <input
                              type="number" min={0} step={0.5}
                              aria-label={`Estimated hours for ${l.opName}`}
                              value={draft.labour[idx].estimatedHours}
                              onChange={(e) => patchDraft((p) => ({ ...p, labour: p.labour.map((r, i) => (i === idx ? { ...r, estimatedHours: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-16 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? l.overtimeHours : (
                            <input
                              type="number" min={0} step={0.5}
                              aria-label={`Overtime hours for ${l.opName}`}
                              value={draft.labour[idx].overtimeHours}
                              onChange={(e) => patchDraft((p) => ({ ...p, labour: p.labour.map((r, i) => (i === idx ? { ...r, overtimeHours: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-16 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? formatRate(l.hourlyRate) : (
                            <input
                              type="number" min={0} step={10}
                              aria-label={`Hourly rate for ${l.opName}`}
                              value={draft.labour[idx].hourlyRate}
                              onChange={(e) => patchDraft((p) => ({ ...p, labour: p.labour.map((r, i) => (i === idx ? { ...r, hourlyRate: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-20 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {isLocked ? l.shift : (
                            <select
                              aria-label={`Shift for ${l.opName}`}
                              value={draft.labour[idx].shift}
                              onChange={(e) => patchDraft((p) => ({ ...p, labour: p.labour.map((r, i) => (i === idx ? { ...r, shift: e.target.value } : r)) }))}
                              className="border border-slate-300 rounded px-1.5 py-1 text-xs bg-white"
                            >
                              <option value="Shift A (8h)">Shift A (8h)</option>
                              <option value="Shift B (8h)">Shift B (8h)</option>
                              <option value="Shift C (8h)">Shift C (8h)</option>
                              <option value="Shifts A + B">Shifts A + B</option>
                              <option value="Shifts A + B + C">Shifts A + B + C</option>
                            </select>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(l.plannedCost)}
                        </td>
                        {!isLocked && (
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              aria-label={`Remove ${l.opName}`}
                              onClick={() => patchDraft((p) => ({ ...p, labour: p.labour.filter((_, i) => i !== idx) }))}
                              className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                    <tr>
                      <td colSpan={7} className="py-2.5 px-3 text-right text-slate-600">
                        Total Labour Hours: <span className="font-mono tabular-nums">{summary.totalLabourHours} h</span> · Total Cost:
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">{formatINR(summary.labourCost)}</td>
                      {!isLocked && <td />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* 3. MACHINES & TIMELINE */}
          {subTab === 'machines' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="est-start-date" className="block text-[11px] font-medium text-slate-500 mb-1">Start Date</label>
                    <input
                      id="est-start-date"
                      type="date"
                      disabled={isLocked}
                      value={draft.startDate}
                      onChange={(e) => patchDraft((p) => ({ ...p, startDate: e.target.value }))}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 font-mono disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="est-hrs-shift" className="block text-[11px] font-medium text-slate-500 mb-1">Hours / Shift</label>
                    <input
                      id="est-hrs-shift"
                      type="number" min={4} max={12}
                      disabled={isLocked}
                      value={draft.hoursPerShift}
                      onChange={(e) => patchDraft((p) => ({ ...p, hoursPerShift: Math.max(4, Number(e.target.value) || 8) }))}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 w-20 font-mono tabular-nums disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="est-shifts-day" className="block text-[11px] font-medium text-slate-500 mb-1">Shifts / Day</label>
                    <select
                      id="est-shifts-day"
                      disabled={isLocked}
                      value={draft.shiftsPerDay}
                      onChange={(e) => patchDraft((p) => ({ ...p, shiftsPerDay: Number(e.target.value) || 1 }))}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white disabled:bg-slate-100"
                    >
                      <option value={1}>1 Shift</option>
                      <option value={2}>2 Shifts</option>
                      <option value={3}>3 Shifts</option>
                    </select>
                  </div>
                  <div className="text-xs text-slate-600 pb-1.5 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-blue-600" />
                    <span>Est. Duration: <strong className="font-mono">{summary.workingDays} working {summary.workingDays === 1 ? 'day' : 'days'}</strong> → Completion <strong className="font-mono">{formatDateDDMMMYYYY(summary.completionDate)}</strong></span>
                  </div>
                </div>
                {!isLocked && (
                  <button
                    type="button"
                    onClick={handleAddMachineRow}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Machine Step
                  </button>
                )}
              </div>

              {/* Visual Production Timeline (Gantt) */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/60">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    Production Schedule Timeline (Supports Parallel Operations)
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">Day 0 → Day {Math.ceil(maxTimelineDay)}</span>
                </div>
                <div className="space-y-2">
                  {summary.timeline.map((bar, idx) => {
                    const leftPct = Math.min(95, (bar.startDay / maxTimelineDay) * 100);
                    const widthPct = Math.max(4, (bar.durationDays / maxTimelineDay) * 100);
                    return (
                      <div key={`${bar.parentCode}-${bar.opSeq}-${idx}`} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                        <div className="col-span-4 sm:col-span-3 truncate font-medium text-slate-700">
                          <span className="font-mono text-slate-400 mr-1.5">{bar.opCode}</span>
                          {bar.opName}
                          {isMultiProduct && <span className="block truncate font-normal text-slate-500">{productNameOf(bar.parentCode)}</span>}
                        </div>
                        <div className="col-span-8 sm:col-span-9 relative h-6 bg-white border border-slate-200 rounded overflow-hidden">
                          <div
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            className={`absolute top-1 bottom-1 rounded flex items-center px-1.5 text-[10px] font-mono font-semibold text-white truncate ${
                              bar.parallelWithPrev ? 'bg-amber-500' : 'bg-blue-600'
                            }`}
                            title={`${bar.opName} (${bar.machineId}): ${bar.totalHours}h · Day ${bar.startDay}–${bar.endDay}${bar.parallelWithPrev ? ' [Parallel]' : ''}`}
                          >
                            {bar.totalHours}h{bar.parallelWithPrev ? ' ∥' : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Step / Operation</th>
                      <th className="py-2.5 px-3">Machine</th>
                      <th className="py-2.5 px-2 text-right">Run Hrs</th>
                      <th className="py-2.5 px-2 text-right">Setup (m)</th>
                      <th className="py-2.5 px-2 text-right">Downtime (h)</th>
                      <th className="py-2.5 px-2 text-right">Rate (₹/h)</th>
                      <th className="py-2.5 px-2 text-center">Parallel</th>
                      <th className="py-2.5 px-3 text-right">Planned Cost</th>
                      {!isLocked && <th className="py-2.5 px-2" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.machines.map((mc, idx) => (
                      <tr key={`${mc.opSeq}-${idx}`}>
                        <td className="py-2 px-3">
                          <span className="font-mono text-slate-400 mr-1.5">{mc.opCode}</span>
                          <span className="font-medium text-slate-900">{mc.opName}</span>
                          {isMultiProduct && <span className="block text-[11px] text-slate-500">{productNameOf(mc.parentCode)}</span>}
                        </td>
                        <td className="py-2 px-3">
                          {isLocked ? mc.machineId : (
                            <select
                              aria-label={`Machine for ${mc.opName}`}
                              value={draft.machines[idx].machineId}
                              onChange={(e) => {
                                const found = state.machines.find((x) => x.id === e.target.value);
                                patchDraft((p) => ({
                                  ...p,
                                  machines: p.machines.map((r, i) =>
                                    i === idx ? { ...r, machineId: e.target.value, machineName: found?.name || 'Manual work', hourlyCost: found?.hourlyCost || 0 } : r
                                  ),
                                }));
                              }}
                              className="border border-slate-300 rounded px-2 py-1 text-xs bg-white max-w-[200px]"
                            >
                              <option value={MANUAL_MACHINE_ID}>Manual work, no machine</option>
                              {state.machines.map((x) => (
                                <option key={x.id} value={x.id}>{x.id} · {x.name}</option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? mc.plannedHours : (
                            <input
                              type="number" min={0} step={0.5}
                              aria-label={`Run hours for ${mc.opName}`}
                              value={draft.machines[idx].plannedHours}
                              onChange={(e) => patchDraft((p) => ({ ...p, machines: p.machines.map((r, i) => (i === idx ? { ...r, plannedHours: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-16 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? mc.setupMinutes : (
                            <input
                              type="number" min={0} step={5}
                              aria-label={`Setup minutes for ${mc.opName}`}
                              value={draft.machines[idx].setupMinutes}
                              onChange={(e) => patchDraft((p) => ({ ...p, machines: p.machines.map((r, i) => (i === idx ? { ...r, setupMinutes: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-14 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? mc.downtimeHours : (
                            <input
                              type="number" min={0} step={0.1}
                              aria-label={`Downtime hours for ${mc.opName}`}
                              value={draft.machines[idx].downtimeHours}
                              onChange={(e) => patchDraft((p) => ({ ...p, machines: p.machines.map((r, i) => (i === idx ? { ...r, downtimeHours: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-14 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? formatRate(mc.hourlyCost) : (
                            <input
                              type="number" min={0} step={20}
                              aria-label={`Machine hourly rate for ${mc.opName}`}
                              value={draft.machines[idx].hourlyCost}
                              onChange={(e) => patchDraft((p) => ({ ...p, machines: p.machines.map((r, i) => (i === idx ? { ...r, hourlyCost: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-20 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2 text-center">
                          <input
                            type="checkbox"
                            disabled={isLocked || idx === 0}
                            aria-label={`Parallel with previous for ${mc.opName}`}
                            checked={mc.parallelWithPrev}
                            onChange={(e) => patchDraft((p) => ({ ...p, machines: p.machines.map((r, i) => (i === idx ? { ...r, parallelWithPrev: e.target.checked } : r)) }))}
                            className="rounded border-slate-300"
                          />
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(mc.plannedCost)}
                        </td>
                        {!isLocked && (
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              aria-label={`Remove machine step ${mc.opName}`}
                              onClick={() => patchDraft((p) => ({ ...p, machines: p.machines.filter((_, i) => i !== idx) }))}
                              className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                    <tr>
                      <td colSpan={7} className="py-2.5 px-3 text-right text-slate-600">
                        Total Machine Hours: <span className="font-mono tabular-nums">{summary.totalMachineHours} h</span> · Total Cost:
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">{formatINR(summary.machineCost)}</td>
                      {!isLocked && <td />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* 4. ADDITIONAL COSTS */}
          {subTab === 'additional' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Direct &amp; Allocated Order Expenses</h3>
                  <p className="text-xs text-slate-500">Electricity, Factory Overhead, Packaging, Transportation, Tooling, and more using 6 allocation methods.</p>
                </div>
                {!isLocked && (
                  <button
                    type="button"
                    onClick={handleAddAdditionalCost}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Expense Line
                  </button>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-2">Type</th>
                      <th className="py-2.5 px-3">Allocation Method</th>
                      <th className="py-2.5 px-2 text-right">Rate / %</th>
                      <th className="py-2.5 px-3 text-right">Calculated Cost</th>
                      {!isLocked && <th className="py-2.5 px-2" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.additionalCosts.map((ac, idx) => (
                      <tr key={ac.id}>
                        <td className="py-2 px-3">
                          {isLocked ? ac.category : (
                            <select
                              aria-label={`Category ${ac.label}`}
                              value={draft.additionalCosts[idx].category}
                              onChange={(e) => patchDraft((p) => ({ ...p, additionalCosts: p.additionalCosts.map((r, i) => (i === idx ? { ...r, category: e.target.value as AdditionalCostCategory } : r)) }))}
                              className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                            >
                              {ADDITIONAL_CATEGORIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {isLocked ? ac.label : (
                            <input
                              type="text"
                              aria-label={`Label for ${ac.category}`}
                              value={draft.additionalCosts[idx].label}
                              onChange={(e) => patchDraft((p) => ({ ...p, additionalCosts: p.additionalCosts.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)) }))}
                              className="border border-slate-300 rounded px-2 py-1 text-xs w-56"
                            />
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => patchDraft((p) => ({ ...p, additionalCosts: p.additionalCosts.map((r, i) => (i === idx ? { ...r, isDirect: !r.isDirect } : r)) }))}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${ac.isDirect ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-600 border-slate-200'} ${isLocked ? '' : 'cursor-pointer'}`}
                          >
                            {ac.isDirect ? 'Direct' : 'Allocated'}
                          </button>
                        </td>
                        <td className="py-2 px-3">
                          {isLocked ? ac.allocationMethod : (
                            <select
                              aria-label={`Allocation method for ${ac.label}`}
                              value={draft.additionalCosts[idx].allocationMethod}
                              onChange={(e) => patchDraft((p) => ({ ...p, additionalCosts: p.additionalCosts.map((r, i) => (i === idx ? { ...r, allocationMethod: e.target.value as AllocationMethod } : r)) }))}
                              className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                            >
                              {ALLOCATION_METHODS.map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right">
                          {isLocked ? (
                            <span className="font-mono tabular-nums">{ac.allocationMethod === '% of Material Cost' ? `${ac.rate}%` : formatRate(ac.rate)}</span>
                          ) : (
                            <input
                              type="number" min={0} step={0.5}
                              aria-label={`Rate for ${ac.label}`}
                              value={draft.additionalCosts[idx].rate}
                              onChange={(e) => patchDraft((p) => ({ ...p, additionalCosts: p.additionalCosts.map((r, i) => (i === idx ? { ...r, rate: Math.max(0, Number(e.target.value) || 0) } : r)) }))}
                              className="w-24 text-right font-mono tabular-nums border border-slate-300 rounded px-1.5 py-1 text-xs"
                            />
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatINR(ac.totalCost)}
                        </td>
                        {!isLocked && (
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              aria-label={`Remove ${ac.label}`}
                              onClick={() => patchDraft((p) => ({ ...p, additionalCosts: p.additionalCosts.filter((_, i) => i !== idx) }))}
                              className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                    <tr>
                      <td colSpan={5} className="py-2.5 px-3 text-right text-slate-600">
                        Total Direct Costs: {formatINR(summary.directCostTotal)} · Allocated Overheads: {formatINR(summary.allocatedCostTotal)} · Grand Total:
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">{formatINR(summary.totalEstimatedCost)}</td>
                      {!isLocked && <td />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* 5. APPROVAL & REVISIONS */}
          {subTab === 'approval' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="border border-slate-200 rounded-lg p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">10-Point Pre-Production Approval Checklist</h3>
                    <p className="text-xs text-slate-500">All 10 items must be verified before approving &amp; auto-reserving stock.</p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded">
                    {checkedCount} / 10
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {CHECKLIST_LABELS.map((item) => {
                    const checked = Boolean(draft.checklist[item.key]);
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs transition-colors ${
                          checked ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-white border-slate-200 text-slate-700'
                        } ${isLocked ? '' : 'cursor-pointer hover:bg-slate-50'}`}
                      >
                        <input
                          type="checkbox"
                          disabled={isLocked}
                          checked={checked}
                          onChange={(e) =>
                            patchDraft((p) => ({
                              ...p,
                              checklist: {
                                ...p.checklist,
                                [item.key]: e.target.checked,
                              } as EstimateApprovalChecklist,
                            }))
                          }
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <span>
                          <span className="font-semibold">{item.label}</span>
                          <span className="block text-[11px] text-slate-600 mt-0.5">{facts[item.key]}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>

                {startedWithoutPlan ? null : !isApproved ? (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    {draft.status !== 'Awaiting Approval' && (
                      <p className="text-xs text-amber-700">Submit the estimate for approval first. It is now: {draft.status}.</p>
                    )}
                    {!can('approve_estimates') && <p className="text-xs text-slate-600">A Production Manager or Admin approves plans.</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleApprove}
                        disabled={checkedCount < 10 || draft.status !== 'Awaiting Approval' || !can('approve_estimates')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Approve Plan &amp; Reserve Stock
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Rejection reason (if returning to estimation)..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        className="flex-1 text-xs border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={handleReject}
                        disabled={draft.status !== 'Awaiting Approval' || !can('approve_estimates')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900">
                      <div className="font-semibold flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5" />
                        Approved &amp; Locked by {draft.approvedBy} · {draft.approvedAt}
                      </div>
                      <p className="mt-1 text-emerald-800">
                        {planEnded
                          ? `The order is ${activeOrder.status.toLowerCase()}, so this plan can no longer change.`
                          : 'Available raw materials are reserved (not physically deducted). Physical stock will be deducted only when issued to production.'}
                      </p>
                    </div>
                    {summary.shortageItemCount > 0 && !planEnded && (can('manage_estimates') || can('manage_inventory') || can('manage_production')) && (
                      <button
                        type="button"
                        onClick={() => reserveOrderMaterials(activeOrder.orderId)}
                        className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                      >
                        Reserve newly available stock
                      </button>
                    )}
                    {!planEnded && can('manage_estimates') && <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Reason to unlock for controlled revision..."
                        value={revisionReason}
                        onChange={(e) => setRevisionReason(e.target.value)}
                        className="flex-1 text-xs border border-slate-300 rounded-lg px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={handleRevise}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Unlock Revision
                      </button>
                    </div>}
                  </div>
                )}
              </div>

              <div className="space-y-4">
                {/* Active Reservations */}
                {draft.reservedMap && Object.values(draft.reservedMap).some((v) => v > 0) && (
                  <div className="border border-blue-200 bg-blue-50/40 rounded-lg p-4">
                    <h4 className="text-xs font-semibold text-blue-900 mb-2">Active Stock Reservations for {activeOrder.orderId}</h4>
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      {Object.entries(draft.reservedMap)
                        .filter(([, q]) => q > 0)
                        .map(([code, qty]) => {
                          const it = state.items.find((i) => i.code === code);
                          return (
                            <div key={code} className="bg-white border border-blue-100 rounded px-2.5 py-1.5 flex items-center justify-between">
                              <span className="font-mono text-slate-600">{code}</span>
                              <span className="font-mono font-semibold text-blue-800">{formatQty(qty, it?.uom || 'pcs')} {it?.uom || ''}</span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}

                {(draft.approvedPlans || []).length > 0 && (
                  <div className="border border-slate-200 rounded-lg p-4 space-y-2">
                    <h3 className="text-sm font-semibold text-slate-900">Approved versions (kept unchanged)</h3>
                    {draft.approvedPlans!.map((a) => (
                      <details key={a.version} className="text-xs border border-slate-200 rounded-lg p-2.5">
                        <summary className="cursor-pointer">
                          <strong>v{a.version}</strong> by {a.approvedBy}, {a.approvedAt}: cost {formatINR(a.totalCost)}, profit {formatINR(a.expectedProfit)}
                        </summary>
                        <p className="mt-2 text-slate-600">BOM {a.bomVersion}. Completion {formatDateDDMMMYYYY(a.completionDate)}.</p>
                        <ul className="mt-1 space-y-0.5 font-mono">
                          {a.materials.map((m, i) => (
                            <li key={i}>{m.itemName}: {formatQty(m.plannedIssueQty, m.uom)} {m.uom} ({m.plannedWastagePct}% wastage)</li>
                          ))}
                        </ul>
                      </details>
                    ))}
                  </div>
                )}

                {/* Revision History */}
                <div className="border border-slate-200 rounded-lg p-4">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5 mb-3">
                    <GitBranch className="w-4 h-4 text-slate-500" />
                    Revision History
                  </h3>
                  {draft.revisions.length === 0 ? (
                    <p className="text-xs text-slate-500">No revisions recorded yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {[...draft.revisions].reverse().map((r) => (
                        <div key={r.revNo} className="border border-slate-200 rounded-lg p-2.5 text-xs bg-slate-50/60">
                          <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
                            <span className="font-semibold text-slate-800">Rev #{r.revNo} · {r.updatedBy}</span>
                            <span>{r.timestamp}</span>
                          </div>
                          <p className="text-slate-700 mt-1">{r.reason}</p>
                          <div className="flex items-center gap-4 mt-1.5 text-[11px] font-mono tabular-nums text-slate-600">
                            <span>Cost: {formatINR(r.prevTotalCost)} → <strong>{formatINR(r.newTotalCost)}</strong></span>
                            <span>Profit: {formatINR(r.prevExpectedProfit)} → <strong>{formatINR(r.newExpectedProfit)}</strong></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 6. ESTIMATED VS ACTUAL */}
          {subTab === 'variance' && variance && (
            <div className="space-y-4">
              {variance.alerts.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {variance.alerts.map((al, i) => (
                    <div
                      key={i}
                      className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
                        al.level === 'error'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">{al.title}</div>
                        <div className="mt-0.5">{al.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Cost Category</th>
                      <th className="py-2.5 px-3 text-right">Estimated</th>
                      <th className="py-2.5 px-3 text-right">Actual</th>
                      <th className="py-2.5 px-3 text-right">Variance (Act − Est)</th>
                      <th className="py-2.5 px-3 text-right">Variance %</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {variance.rows.map((r) => {
                      const isTotal = r.category === 'Total';
                      const overrun = r.variance > 0;
                      const noActual = r.actual === 0;
                      return (
                        <tr key={r.category} className={isTotal ? 'bg-slate-50 font-semibold border-t-2 border-slate-300' : ''}>
                          <td className="py-2.5 px-3 text-slate-900">{r.category}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(r.estimated)}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(r.actual)}</td>
                          <td className={`py-2.5 px-3 text-right font-mono tabular-nums ${noActual ? 'text-slate-400' : overrun ? 'text-rose-700 font-semibold' : 'text-emerald-700 font-semibold'}`}>
                            {noActual ? '—' : `${r.variance > 0 ? '+' : ''}${formatINR(r.variance)}`}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-mono tabular-nums ${noActual ? 'text-slate-400' : overrun ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {noActual ? '—' : `${r.variancePct > 0 ? '+' : ''}${round2(r.variancePct)}%`}
                          </td>
                          <td className="py-2.5 px-3 text-[11px]">
                            {noActual ? (
                              <span className="text-slate-400">Not started</span>
                            ) : overrun ? (
                              <span className="text-rose-700 font-medium">Over Budget</span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Within Estimate</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
