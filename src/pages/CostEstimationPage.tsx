import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CircleCheckBig, Plus, Save, Send, ShoppingCart, Trash2, TriangleAlert } from 'lucide-react';
import { VarianceCard } from '../components/ProductionPanels';
import { BarList, Btn, Card, DataTable, Field, IconBtn, inputClass, Notice, NumberInput, ReasonButton, Stat, SubTabs, UnsavedBar, whole } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatDateTime, formatINR, formatQty, formatRate, formatSignedINR, TODAY_ISO } from '../data/initialErpData';
import {
  AdditionalCostCategory,
  AllocationMethod,
  CustomerOrder,
  EstimateAdditionalCostLine,
  EstimateApprovalChecklist,
  EstimateLabourLine,
  EstimateMachineLine,
  EstimateMaterialLine,
  OrderEstimate,
} from '../types/erp';
import { calculateOrderCostBreakdown, getOrderStatusStyle, round2 } from '../utils/costingEngine';
import { getDraft, keepDraft } from '../utils/drafts';
import {
  buildDefaultOrderEstimate,
  buildEstimatedVsActualComparison,
  CHECKLIST_LABELS,
  computeEstimateSummary,
  MANUAL_MACHINE_ID,
} from '../utils/estimationEngine';
import { getOrderProgress, getOrderWorkOrders, orderLines, qtyNeedingProduction } from '../utils/orderProgress';

const TABS = [
  { id: 'summary', label: 'Cost Summary' },
  { id: 'materials', label: 'Material & Wastage' },
  { id: 'labour', label: 'Labour & Shifts' },
  { id: 'machines', label: 'Machines & Timeline' },
  { id: 'additional', label: 'Additional Costs' },
  { id: 'approval', label: 'Approval' },
  { id: 'variance', label: 'Estimated vs Actual' },
] as const;
type EstSubTab = (typeof TABS)[number]['id'];

const ALLOCATION_METHODS: AllocationMethod[] = ['Per Unit', 'Per Batch', 'Per Machine Hour', 'Per Labour Hour', 'Fixed per Order', '% of Material Cost'];

const ADDITIONAL_CATEGORIES: AdditionalCostCategory[] = [
  'Electricity', 'Consumables', 'Maintenance', 'Tooling', 'Outsourced Processing', 'Factory Overhead', 'Packaging', 'Transportation', 'Loading & Unloading', 'Other',
];

const SHIFTS = ['Shift A (8h)', 'Shift B (8h)', 'Shift C (8h)', 'Shifts A + B', 'Shifts A + B + C'];

/** An estimate with changes that are not saved yet, and the saved version that they belong to. */
type KeptEstimate = { basedOn: string; draft: OrderEstimate } | undefined;

const cell = 'min-h-9 rounded-lg border border-slate-400 bg-white px-2 text-xs';

export function CostEstimationPage() {
  const {
    state,
    view,
    show,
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

  const { user } = useAuth();
  const subTab = TABS.find((t) => t.id === view.section)?.id || 'summary';
  const openTab = (section: EstSubTab) => activeOrder && show({ tab: 'estimation', id: activeOrder.orderId, section });
  const [draft, setDraft] = useState<OrderEstimate | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveReason, setSaveReason] = useState('');

  // Load or build estimate when order changes or stored version updates
  const storedEstimate = useMemo(() => {
    if (!activeOrder) return null;
    return (state.orderEstimates || []).find((e) => e.orderId === activeOrder.orderId) || null;
  }, [activeOrder, state.orderEstimates]);

  // Reload the form only when this estimate itself changed, so other entries do not wipe unsaved edits.
  const storedKey = storedEstimate
    ? `${storedEstimate.version}|${storedEstimate.status}|${storedEstimate.revisions.length}|${JSON.stringify(storedEstimate.reservedMap || {})}`
    : 'none';
  const draftKey = `estimate|${user?.username}|${activeOrder?.orderId}`;
  const freshDraft = (order: CustomerOrder) =>
    storedEstimate ? (JSON.parse(JSON.stringify(storedEstimate)) as OrderEstimate) : buildDefaultOrderEstimate(order, state, TODAY_ISO);
  useEffect(() => {
    if (!activeOrder) {
      setDraft(null);
      return;
    }
    const kept = getDraft(draftKey) as KeptEstimate;
    if (kept?.basedOn !== storedKey) keepDraft(draftKey);
    setDraft(kept?.basedOn === storedKey ? kept.draft : freshDraft(activeOrder));
    setDirty(kept?.basedOn === storedKey);
    setSaveReason('');
  }, [draftKey, storedKey]);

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
      <Card title="Cost estimation">
        <p className="text-sm text-slate-700">There is no customer order yet. Create one first; its cost estimate then opens here.</p>
        {can('manage_orders') && <Btn tone="primary" onClick={() => show({ tab: 'orders' })}>Open Customer Orders</Btn>}
      </Card>
    );
  }

  const checkedCount = CHECKLIST_LABELS.filter((c) => draft.checklist[c.key]).length;
  const shortNow = summary.materials.filter((m) => m.purchaseShortage > 0);
  const facts: Record<keyof EstimateApprovalChecklist, string> = {
    orderConfirmed: `${activeOrder.customerName}, ${formatQty(activeOrder.orderQty, activeOrder.uom)} ${activeOrder.uom}, ${formatINR(summary.expectedRevenue)}`,
    bomVerified: activeOrder.bomVersionSnapshot || 'No material list',
    materialsCalculated: `${summary.materials.length} materials, ${formatINR(summary.totalMaterialWithWastage)}`,
    availabilityChecked: shortNow.length ? `${shortNow.length} short: ${shortNow.map((m) => m.itemName).join(', ')}` : 'Everything is in stock',
    wastageApproved: `${formatINR(summary.wastageCost)}, ${draft.materials.filter((m) => m.bomWastagePct !== undefined && m.bomWastagePct !== m.plannedWastagePct).length} different from the material list`,
    labourEstimated: `${summary.totalLabourHours} employee-hours, ${formatINR(summary.labourCost)}`,
    machinesAllocated: summary.scheduleConflicts.length ? summary.scheduleConflicts.join(' ') : `${summary.totalMachineHours} machine hours, no conflict`,
    timelineConfirmed: `${formatDateDDMMMYYYY(summary.completionDate)}, required by ${formatDateDDMMMYYYY(activeOrder.expectedDeliveryDate)}`,
    costReviewed: `${formatINR(summary.totalEstimatedCost)}, ${formatRate(summary.estimatedCostPerUnit)} per unit`,
    profitReviewed: `${formatINR(summary.expectedProfit)} (${summary.expectedMarginPct}%)`,
  };
  const planEnded = ['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(activeOrder.status);
  const mayRequest = can('manage_procurement') || can('manage_inventory') || can('manage_production') || can('manage_estimates');
  const notAsked = summary.materials.some((m) => m.purchaseShortage - m.onOrderQty > 0.0005);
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
  const patchDraft = (updater: (prev: OrderEstimate) => OrderEstimate) => {
    if (isLocked) return;
    const next = updater(draft);
    keepDraft(draftKey, { basedOn: storedKey, draft: next } satisfies KeptEstimate);
    setDraft(next);
    setDirty(true);
  };
  const undoChanges = () => {
    keepDraft(draftKey);
    setDraft(freshDraft(activeOrder));
    setDirty(false);
  };

  const handleSave = (status: OrderEstimate['status']) => {
    const res = saveOrderEstimate(
      { ...draft, status },
      saveReason.trim() ||
        (status !== 'Awaiting Approval' ? undefined : draft.status === 'Awaiting Approval' ? 'Changed during the approval check' : 'Submitted for management approval')
    );
    if (res.ok) {
      keepDraft(draftKey);
      setDirty(false);
      setSaveReason('');
    }
    return res;
  };

  const handleApprove = () => {
    if (dirty && !handleSave('Awaiting Approval').ok) return;
    approveOrderEstimate(activeOrder.orderId);
  };

  const isMultiProduct = orderLines(activeOrder).length > 1;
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
      opName: 'New operation',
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
      opName: 'New machine step',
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
      label: 'Other cost of this order',
      isDirect: false,
      allocationMethod: 'Fixed per Order',
      rate: 2500,
      totalCost: 2500,
    };
    patchDraft((p) => ({ ...p, additionalCosts: [...p.additionalCosts, row] }));
  };

  /** Changes one line of a list in the draft. */
  const patchLine = <K extends 'materials' | 'labour' | 'machines' | 'additionalCosts'>(list: K, index: number, change: Partial<OrderEstimate[K][number]>) =>
    patchDraft((p) => ({ ...p, [list]: (p[list] as object[]).map((row, i) => (i === index ? { ...row, ...change } : row)) }));
  const setMaterial = (i: number, change: Partial<EstimateMaterialLine>) => patchLine('materials', i, change);
  const setLabour = (i: number, change: Partial<EstimateLabourLine>) => patchLine('labour', i, change);
  const setMachine = (i: number, change: Partial<EstimateMachineLine>) => patchLine('machines', i, change);
  const setCost = (i: number, change: Partial<EstimateAdditionalCostLine>) => patchLine('additionalCosts', i, change);
  const removeLine = (list: 'labour' | 'machines' | 'additionalCosts', index: number) => patchDraft((p) => ({ ...p, [list]: (p[list] as object[]).filter((_, i) => i !== index) }));
  const removeColumn = <T,>(list: 'labour' | 'machines' | 'additionalCosts', nameOf: (row: T) => string) =>
    isLocked ? [] : [{ label: '', render: ({ row, i }: { row: T; i: number }) => <IconBtn label={`Remove ${nameOf(row)}`} onClick={() => removeLine(list, i)}><Trash2 className="w-4 h-4" /></IconBtn> }];
  const numbered = <T,>(rows: T[]) => rows.map((row, i) => ({ row, i }));

  const waiting = draft.status === 'Awaiting Approval';
  const mayApprove = can('approve_estimates');
  const late = !planEnded && summary.completionDate > activeOrder.expectedDeliveryDate;
  const workingDays = `${summary.workingDays} working ${summary.workingDays === 1 ? 'day' : 'days'}`;
  const reserved = Object.entries(draft.reservedMap || {}).filter(([, q]) => q > 0);
  const otherCosts = summary.electricityCost + summary.overheadCost + summary.packagingCost + summary.logisticsCost + summary.otherCost;
  const toEstimate = orders.filter((o) => ['New Order', 'Under Estimation', 'Estimation Completed', 'Awaiting Approval', 'Rejected'].includes(o.status));
  const optionFor = (o: CustomerOrder) => (
    <option key={o.orderId} value={o.orderId}>
      {o.orderId}: {o.customerName}, {orderLines(o).map((l) => `${formatQty(l.qty, l.uom)} ${l.productName}`).join(', ')}
    </option>
  );
  const start = summary.timeline.map((t) => new Date(t.start).getTime());
  const from = Math.min(...start);
  const span = Math.max(1, ...summary.timeline.map((t) => new Date(t.end).getTime() - from));

  /** Where this plan stands, and what to do with it. */
  const stage = startedWithoutPlan ? (
    <Notice>
      This order was already in production before cost estimates were used, so it goes on without an approval. The figures below use today&apos;s rates and are only for comparison.
      {actualBreakdown && actualBreakdown.estimatedTotalCost > 0 && ` The order keeps its first estimate of ${formatINR(actualBreakdown.estimatedTotalCost)}.`}
    </Notice>
  ) : draft.status === 'Rejected' ? (
    <Notice tone="error"><strong>Sent back:</strong> {draft.rejectedReason}. Correct the estimate and submit it again.</Notice>
  ) : isApproved ? (
    <Notice tone="good">
      <strong>Approved &amp; Locked</strong> by {draft.approvedBy}, {formatDateTime(draft.approvedAt)}.{' '}
      {planEnded ? `The order is ${activeOrder.status.toLowerCase()}, so this plan can no longer change.` : 'The available material is reserved for this order. It leaves the stock only when it is issued to production.'}
    </Notice>
  ) : planEnded ? (
    <Notice>The order is {activeOrder.status.toLowerCase()}, so this plan can no longer change.</Notice>
  ) : waiting ? (
    <Notice action={mayApprove && subTab !== 'approval' ? <Btn tone="primary" onClick={() => openTab('approval')}>Open Approval</Btn> : undefined}>
      {mayApprove ? 'This plan is waiting for your approval. Check the 10 points, then approve it or send it back.' : 'This plan is waiting for the approval of a Production Manager.'}
    </Notice>
  ) : isLocked ? (
    <Notice>Your role can view this estimate, but not change it.</Notice>
  ) : (
    <Notice>The portal has filled in this plan from the product setup. Go through the tabs from left to right and correct what is different. Then submit the plan for approval.</Notice>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80 max-w-2xl">
          <Field label="Cost estimate of order">
            <select id="est-order-select" value={activeOrder.orderId} onChange={(e) => show({ tab: 'estimation', id: e.target.value })} className={`${inputClass} font-semibold`}>
              {toEstimate.length > 0 && <optgroup label="Not approved yet">{toEstimate.map(optionFor)}</optgroup>}
              {toEstimate.length < orders.length && <optgroup label="Other orders">{orders.filter((o) => !toEstimate.includes(o)).map(optionFor)}</optgroup>}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn onClick={() => openOrderDetails(activeOrder.orderId)}>Order Details</Btn>
          {!isLocked && !waiting && (
            <>
              <Btn onClick={() => handleSave('Draft')}><Save className="w-4 h-4" /> Save Draft</Btn>
              <Btn onClick={() => handleSave('Estimation Completed')}><CheckCircle2 className="w-4 h-4" /> Mark Estimate Complete</Btn>
              <Btn tone="primary" onClick={() => handleSave('Awaiting Approval')}><Send className="w-4 h-4" /> Submit for Approval</Btn>
            </>
          )}
          {!isLocked && waiting && <Btn onClick={() => handleSave('Draft')}>Take back to draft</Btn>}
          {(isApproved || startedWithoutPlan) && productionLeft && can('manage_production') && (
            <Btn tone="success" onClick={() => createWorkOrderForOrder(activeOrder.orderId)}><Plus className="w-4 h-4" /> Release Work Order</Btn>
          )}
        </div>
      </div>

      <dl className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs [&_dt]:text-slate-600 [&_dd]:font-semibold [&>div]:flex [&>div]:gap-1.5">
        <div><dt>Order status</dt><dd className={`border rounded-md px-2 ${getOrderStatusStyle(activeOrder.status)}`}>{activeOrder.status}</dd></div>
        <div><dt>Estimate</dt><dd>{startedWithoutPlan ? 'none' : `version ${draft.version}, ${draft.status}`}</dd></div>
        <div><dt>Quantity</dt><dd>{orderLines(activeOrder).map((l) => `${formatQty(l.qty, l.uom)} ${l.uom} at ${formatRate(l.unitPrice)}`).join(', ')}</dd></div>
        <div><dt>Needed by</dt><dd>{formatDateDDMMMYYYY(activeOrder.expectedDeliveryDate)}</dd></div>
        <div><dt>Material list</dt><dd>{activeOrder.bomVersionSnapshot || 'none'}</dd></div>
      </dl>

      {stage}

      <section className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3" aria-label="Figures of the plan">
        <Stat label="Material" value={formatINR(summary.totalMaterialWithWastage)} note={`Wastage in it: ${formatINR(summary.wastageCost)}`} />
        <Stat label="Labour and machines" value={formatINR(summary.labourCost + summary.machineCost)} note={`${summary.totalLabourHours} labour and ${summary.totalMachineHours} machine hours`} />
        <Stat label="Other costs" value={formatINR(otherCosts)} note="Electricity, overhead, packing, transport" />
        <Stat label="Total cost" value={formatINR(summary.totalEstimatedCost)} note={`${formatRate(summary.estimatedCostPerUnit)} per unit`} />
        <Stat
          label="Expected profit"
          value={formatSignedINR(summary.expectedProfit)}
          tone={summary.expectedProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}
          note={`${summary.expectedMarginPct}% of ${formatINR(summary.expectedRevenue)}`}
        />
        {startedWithoutPlan ? (
          <Stat label="Planned time" value={workingDays} note="Without waiting times" />
        ) : (
          <Stat
            label="Completion"
            value={formatDateDDMMMYYYY(summary.completionDate)}
            tone={late ? 'text-rose-700' : undefined}
            note={`${workingDays}${late ? ', later than needed' : ''}`}
          />
        )}
      </section>

      {summary.shortageItemCount > 0 && !planEnded && (
        <Notice
          tone="warn"
          action={
            <>
              {subTab !== 'materials' && <Btn onClick={() => openTab('materials')}>Review shortages</Btn>}
              {mayRequest && notAsked && (
                <Btn onClick={() => requestShortages(activeOrder.orderId)}><ShoppingCart className="w-4 h-4" /> Request all for purchase</Btn>
              )}
            </>
          }
        >
          <strong>{summary.shortageItemCount} {summary.shortageItemCount === 1 ? 'material is' : 'materials are'} short.</strong>{' '}
          {notAsked ? `Buying the missing quantity costs about ${formatINR(summary.totalShortageEstCost)}.` : 'The missing quantity is already requested or ordered.'}
        </Notice>
      )}
      {summary.scheduleConflicts.length > 0 && (
        <Notice tone="warn">
          <ul className="space-y-1">{summary.scheduleConflicts.map((c) => <li key={c}>{c}</li>)}</ul>
        </Notice>
      )}

      <SubTabs
        label="Parts of the estimate"
        items={TABS.map((t) => (t.id === 'approval' && !startedWithoutPlan ? { ...t, label: `Approval (${checkedCount}/10)` } : t))}
        value={subTab}
        onChange={openTab}
      />

      {subTab === 'summary' && (
        <Card title="What the order costs">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-6">
            <table className="w-full text-sm h-fit">
              <tbody className="divide-y divide-slate-100">
                {costRows.map(([label, value]) => (
                  <tr key={label}>
                    <td className="py-1.5 text-slate-700">{label}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatINR(value)}</td>
                    <td className="py-1.5 pl-3 text-right tabular-nums text-slate-600 w-20">{summary.totalEstimatedCost > 0 ? round2((value / summary.totalEstimatedCost) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
              <tbody className="border-t border-slate-300 font-bold">
                <tr><td className="pt-3 pb-1.5">Total estimated cost</td><td className="pt-3 pb-1.5 text-right tabular-nums">{formatINR(summary.totalEstimatedCost)}</td><td /></tr>
                <tr><td className="py-1.5">Cost per unit</td><td className="py-1.5 text-right tabular-nums">{formatRate(summary.estimatedCostPerUnit)}</td><td /></tr>
                <tr><td className="py-1.5">Expected revenue</td><td className="py-1.5 text-right tabular-nums">{formatINR(summary.expectedRevenue)}</td><td /></tr>
                <tr className={summary.expectedProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                  <td className="py-1.5">Expected profit</td><td className="py-1.5 text-right tabular-nums">{formatSignedINR(summary.expectedProfit)}</td><td className="py-1.5 pl-3 text-right tabular-nums">{summary.expectedMarginPct}%</td>
                </tr>
              </tbody>
            </table>
            <div className="space-y-3">
              <BarList
                rows={costRows.filter(([, v]) => v > 0).map(([label, value]) => ({ key: label, label, bars: [{ name: label, value, color: 'bg-blue-700' }] }))}
                format={formatINR}
              />
              <p className="text-xs text-slate-600">
                {formatINR(summary.directCostTotal)} belong to this order directly. {formatINR(summary.allocatedCostTotal)} are its share of the costs of the factory.
              </p>
            </div>
          </div>
        </Card>
      )}

      {subTab === 'materials' && (
        <Card title="Material, expected wastage and stock" note="To issue = needed quantity + wastage. Change the wastage % and the cost and the shortage follow at once.">
          <DataTable
            rows={numbered(summary.materials)}
            rowKey={({ row, i }) => `${row.parentCode}-${i}`}
            empty="The product has no approved material list (BOM). Add it in Products & Setup."
            columns={[
              {
                label: 'Material',
                render: ({ row: m, i }) => {
                  const original = m.substituteFor || m.childItemCode;
                  const others = isLocked ? [] : alternativesFor(m.parentCode, original);
                  const changed = draft.materials[i].bomWastagePct !== undefined && draft.materials[i].bomWastagePct !== m.plannedWastagePct;
                  return (
                    <div className="space-y-1 sm:min-w-44">
                      <strong>{m.itemName}</strong>
                      <span className="block font-normal text-slate-600">{m.childItemCode}{isMultiProduct && `, for ${productNameOf(m.parentCode)}`}</span>
                      {m.substituteFor && <span className="block font-normal text-blue-800">Instead of {state.items.find((x) => x.code === m.substituteFor)?.name || m.substituteFor}</span>}
                      {others.length > 0 && (
                        <select aria-label={`Material choice for ${m.itemName}`} value={m.childItemCode} onChange={(e) => swapMaterial(i, e.target.value)} className={`${cell} w-full max-w-56`}>
                          {[original, ...others].map((code) => <option key={code} value={code}>{state.items.find((x) => x.code === code)?.name || code}</option>)}
                        </select>
                      )}
                      {changed && isLocked && <span className="block font-normal text-amber-900">Usual wastage {m.bomWastagePct}%. Changed because: {m.wastageChangeReason}</span>}
                      {changed && !isLocked && (
                        <Field label={`Why not the usual ${m.bomWastagePct}%?`} required className="max-w-56 font-normal">
                          <input aria-label={`Reason for changing wastage of ${m.itemName}`} value={draft.materials[i].wastageChangeReason || ''} onChange={(e) => setMaterial(i, { wastageChangeReason: e.target.value })} className={`${cell} w-full`} />
                        </Field>
                      )}
                    </div>
                  );
                },
              },
              { label: 'Per unit', num: true, render: ({ row: m }) => `${m.qtyPer} ${m.uom}` },
              { label: 'Needed', num: true, render: ({ row: m }) => `${formatQty(m.netRequiredQty, m.uom)} ${m.uom}` },
              {
                label: 'Wastage %',
                num: true,
                render: ({ row: m, i }) => (
                  <span>
                    {isLocked ? `${m.plannedWastagePct}%` : <NumberInput label={`Wastage % for ${m.itemName}`} step={0.5} value={draft.materials[i].plannedWastagePct} onChange={(n) => setMaterial(i, { plannedWastagePct: n })} />}
                    <span className="block text-slate-600">{formatQty(m.plannedWastageQty, m.uom)} {m.uom}</span>
                  </span>
                ),
              },
              { label: 'To issue', num: true, render: ({ row: m }) => <strong>{formatQty(m.plannedIssueQty, m.uom)} {m.uom}</strong> },
              {
                label: 'Available',
                num: true,
                render: ({ row: m }) => (
                  <span>
                    {formatQty(m.freeForOrder, m.uom)}
                    {m.reservedOtherOrders > 0 && <span className="block text-slate-600">{formatQty(m.physicalStock, m.uom)} in stock, {formatQty(m.reservedOtherOrders, m.uom)} for others</span>}
                  </span>
                ),
              },
              { label: 'Short', num: true, render: ({ row: m }) => (m.purchaseShortage > 0 ? <strong className="text-rose-700">{formatQty(m.purchaseShortage, m.uom)} {m.uom}</strong> : <span className="text-emerald-700">0</span>) },
              { label: 'Rate', num: true, render: ({ row: m }) => formatRate(m.unitCost) },
              { label: 'Cost', num: true, render: ({ row: m }) => <strong>{formatINR(m.estimatedMaterialCost + m.estimatedWastageCost)}</strong> },
              {
                label: 'Purchase',
                render: ({ row: m }) =>
                  m.purchaseShortage <= 0 ? (
                    <span className="inline-flex items-center gap-1 text-emerald-800"><CircleCheckBig className="w-4 h-4" /> In stock</span>
                  ) : m.onOrderQty >= m.purchaseShortage || planEnded || !mayRequest ? (
                    <span>{formatQty(m.onOrderQty, m.uom)} {m.uom} requested or ordered</span>
                  ) : (
                    <Btn
                      onClick={() =>
                        createPurchaseRequisition({
                          orderId: activeOrder.orderId,
                          itemCode: m.childItemCode,
                          requestedQty: round2(m.purchaseShortage - m.onOrderQty),
                          remarks: `Estimate shortage for ${activeOrder.orderId} (${m.plannedWastagePct}% wastage allowance)`,
                        })
                      }
                    >
                      Request <span className="sr-only">{m.itemName}</span>
                    </Btn>
                  ),
              },
            ]}
            footer={
              <tr>
                <td colSpan={8} className="py-2.5 px-2.5 text-right">Material {formatINR(summary.netMaterialCost)} + wastage {formatINR(summary.wastageCost)}</td>
                <td className="py-2.5 px-2.5 text-right tabular-nums">{formatINR(summary.totalMaterialWithWastage)}</td>
                <td />
              </tr>
            }
          />
        </Card>
      )}

      {subTab === 'labour' && (
        <Card
          title="Labour and shifts"
          note="Overtime is paid 1.5 times the hourly rate."
          action={!isLocked && <Btn onClick={handleAddLabourRow}><Plus className="w-4 h-4" /> Add operation</Btn>}
        >
          <DataTable
            rows={numbered(summary.labour)}
            rowKey={({ i }) => String(i)}
            empty="No labour planned."
            columns={[
              {
                label: 'Operation',
                render: ({ row: l, i }) => (
                  <>
                    {isLocked ? <strong>{l.opName}</strong> : <input aria-label={`Operation name ${l.opCode}`} value={draft.labour[i].opName} onChange={(e) => setLabour(i, { opName: e.target.value })} className={`${cell} w-full sm:min-w-44`} />}
                    <span className="block font-normal text-slate-600">{l.opCode}{isMultiProduct && `, ${productNameOf(l.parentCode)}`}</span>
                  </>
                ),
              },
              { label: 'Employees', num: true, render: ({ row: l, i }) => (isLocked ? l.employees : <NumberInput label={`Employees for ${l.opName}`} min={1} step={1} value={draft.labour[i].employees} onChange={(n) => setLabour(i, { employees: n })} />) },
              { label: 'Hours per person', num: true, render: ({ row: l, i }) => (isLocked ? l.estimatedHours : <NumberInput label={`Estimated hours for ${l.opName}`} step={0.5} value={draft.labour[i].estimatedHours} onChange={(n) => setLabour(i, { estimatedHours: n })} />) },
              { label: 'Overtime in it', num: true, render: ({ row: l, i }) => (isLocked ? l.overtimeHours : <NumberInput label={`Overtime hours for ${l.opName}`} step={0.5} value={draft.labour[i].overtimeHours} onChange={(n) => setLabour(i, { overtimeHours: n })} />) },
              { label: 'Rate per hour (₹)', num: true, render: ({ row: l, i }) => (isLocked ? formatRate(l.hourlyRate) : <NumberInput label={`Hourly rate for ${l.opName}`} value={draft.labour[i].hourlyRate} onChange={(n) => setLabour(i, { hourlyRate: n })} />) },
              {
                label: 'Shift',
                render: ({ row: l, i }) =>
                  isLocked ? l.shift : (
                    <select aria-label={`Shift for ${l.opName}`} value={draft.labour[i].shift} onChange={(e) => setLabour(i, { shift: e.target.value })} className={cell}>
                      {SHIFTS.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  ),
              },
              { label: 'Cost', num: true, render: ({ row: l }) => <strong>{formatINR(l.plannedCost)}</strong> },
              ...removeColumn<EstimateLabourLine>('labour', (l) => l.opName),
            ]}
            footer={
              <tr>
                <td colSpan={6} className="py-2.5 px-2.5 text-right">{summary.totalLabourHours} hours in total</td>
                <td className="py-2.5 px-2.5 text-right tabular-nums">{formatINR(summary.labourCost)}</td>
                {!isLocked && <td />}
              </tr>
            }
          />
        </Card>
      )}

      {subTab === 'machines' && (
        <>
          <Card title="Production days">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Start date" className="w-44">
                <input id="est-start-date" type="date" disabled={isLocked} value={draft.startDate} onChange={(e) => patchDraft((p) => ({ ...p, startDate: e.target.value }))} className={inputClass} />
              </Field>
              <Field label="Hours in a shift" className="w-32">
                <input id="est-hrs-shift" type="number" min={4} max={12} disabled={isLocked} value={draft.hoursPerShift} onChange={(e) => patchDraft((p) => ({ ...p, hoursPerShift: Math.max(4, Number(e.target.value) || 8) }))} className={inputClass} />
              </Field>
              <Field label="Shifts in a day" className="w-32">
                <select id="est-shifts-day" disabled={isLocked} value={draft.shiftsPerDay} onChange={(e) => patchDraft((p) => ({ ...p, shiftsPerDay: Number(e.target.value) || 1 }))} className={inputClass}>
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
              </Field>
              <p className="text-sm text-slate-700 pb-2">
                Finished on <strong className="text-slate-900">{formatDateDDMMMYYYY(summary.completionDate)}</strong>, after {summary.workingDays} working {summary.workingDays === 1 ? 'day' : 'days'}. Sundays are free.
              </p>
            </div>
            {summary.timeline.length > 0 && (
              <div className="space-y-1.5 pt-2">
                <div className="flex justify-between text-xs text-slate-600 sm:pl-52">
                  <span>{formatDateDDMMMYYYY(draft.startDate)}</span>
                  <span>{formatDateDDMMMYYYY(summary.completionDate)}</span>
                </div>
                {summary.timeline.map((t, i) => (
                  <div key={i} className="grid grid-cols-1 sm:grid-cols-[12rem_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-xs">
                    <span className="min-w-0 text-slate-800">
                      <strong className="font-semibold">{t.opName}</strong>
                      <span className="block text-slate-600">{t.totalHours} hours{t.parallelWithPrev && ', together with the step before'}{isMultiProduct && `, ${productNameOf(t.parentCode)}`}</span>
                    </span>
                    <span className="relative block h-4 self-center rounded-sm bg-slate-100" title={`${t.start.replace('T', ' ')} to ${t.end.replace('T', ' ')}`}>
                      <span
                        className="absolute inset-y-0 rounded-sm bg-blue-700"
                        style={{ left: `${((new Date(t.start).getTime() - from) / span) * 100}%`, width: `max(4px, ${((new Date(t.end).getTime() - new Date(t.start).getTime()) / span) * 100}%)` }}
                      />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card title="Machines" action={!isLocked && <Btn onClick={handleAddMachineRow}><Plus className="w-4 h-4" /> Add machine step</Btn>}>
            <DataTable
              rows={numbered(summary.machines)}
              rowKey={({ i }) => String(i)}
              empty="No machine planned."
              columns={[
                { label: 'Operation', render: ({ row: m }) => <><strong>{m.opName}</strong><span className="block font-normal text-slate-600">{m.opCode}{isMultiProduct && `, ${productNameOf(m.parentCode)}`}</span></> },
                {
                  label: 'Machine',
                  render: ({ row: m, i }) =>
                    isLocked ? (state.machines.find((x) => x.id === m.machineId)?.name || 'Manual work') : (
                      <select
                        aria-label={`Machine for ${m.opName}`}
                        title={state.machines.find((x) => x.id === m.machineId)?.name}
                        value={draft.machines[i].machineId}
                        onChange={(e) => {
                          const found = state.machines.find((x) => x.id === e.target.value);
                          setMachine(i, { machineId: e.target.value, machineName: found?.name || 'Manual work', hourlyCost: found?.hourlyCost || 0 });
                        }}
                        className={`${cell} w-full sm:min-w-48`}
                      >
                        <option value={MANUAL_MACHINE_ID}>Manual work, no machine</option>
                        {state.machines.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.id})</option>)}
                      </select>
                    ),
                },
                { label: 'Running hours', num: true, render: ({ row: m, i }) => (isLocked ? m.plannedHours : <NumberInput label={`Run hours for ${m.opName}`} step={0.5} value={draft.machines[i].plannedHours} onChange={(n) => setMachine(i, { plannedHours: n })} />) },
                { label: 'Setup minutes', num: true, render: ({ row: m, i }) => (isLocked ? m.setupMinutes : <NumberInput label={`Setup minutes for ${m.opName}`} step={5} value={draft.machines[i].setupMinutes} onChange={(n) => setMachine(i, { setupMinutes: n })} />) },
                { label: 'Downtime hours', num: true, render: ({ row: m, i }) => (isLocked ? m.downtimeHours : <NumberInput label={`Downtime hours for ${m.opName}`} value={draft.machines[i].downtimeHours} onChange={(n) => setMachine(i, { downtimeHours: n })} />) },
                { label: 'Rate per hour (₹)', num: true, render: ({ row: m, i }) => (isLocked ? formatRate(m.hourlyCost) : <NumberInput label={`Machine hourly rate for ${m.opName}`} value={draft.machines[i].hourlyCost} onChange={(n) => setMachine(i, { hourlyCost: n })} />) },
                {
                  label: 'With the step before',
                  render: ({ row: m, i }) => (
                    <label className="flex h-9 w-9 items-center justify-center cursor-pointer">
                      <input type="checkbox" aria-label={`${m.opName} runs together with the step before`} disabled={isLocked || i === 0} checked={m.parallelWithPrev} onChange={(e) => setMachine(i, { parallelWithPrev: e.target.checked })} />
                    </label>
                  ),
                },
                { label: 'Cost', num: true, render: ({ row: m }) => <strong>{formatINR(m.plannedCost)}</strong> },
                ...removeColumn<EstimateMachineLine>('machines', (m) => `machine step ${m.opName}`),
              ]}
              footer={
                <tr>
                  <td colSpan={7} className="py-2.5 px-2.5 text-right">{summary.totalMachineHours} hours in total</td>
                  <td className="py-2.5 px-2.5 text-right tabular-nums">{formatINR(summary.machineCost)}</td>
                  {!isLocked && <td />}
                </tr>
              }
            />
          </Card>
        </>
      )}

      {subTab === 'additional' && (
        <Card
          title="Additional costs"
          note="Direct costs belong to this order only. Allocated costs are its share of the costs of the factory."
          action={!isLocked && <Btn onClick={handleAddAdditionalCost}><Plus className="w-4 h-4" /> Add cost</Btn>}
        >
          <DataTable
            rows={numbered(summary.additionalCosts)}
            rowKey={({ row }) => row.id}
            empty="No additional costs."
            columns={[
              {
                label: 'Description',
                render: ({ row: c, i }) => (isLocked ? <strong>{c.label}</strong> : <input aria-label={`Description of ${c.category}`} value={draft.additionalCosts[i].label} onChange={(e) => setCost(i, { label: e.target.value })} className={`${cell} w-full sm:min-w-44`} />),
              },
              {
                label: 'Category',
                render: ({ row: c, i }) =>
                  isLocked ? c.category : (
                    <select aria-label={`Category of ${c.label}`} value={draft.additionalCosts[i].category} onChange={(e) => setCost(i, { category: e.target.value as AdditionalCostCategory })} className={cell}>
                      {ADDITIONAL_CATEGORIES.map((x) => <option key={x}>{x}</option>)}
                    </select>
                  ),
              },
              {
                label: 'Kind',
                render: ({ row: c, i }) =>
                  isLocked ? (c.isDirect ? 'Direct' : 'Allocated') : (
                    <select aria-label={`Kind of ${c.label}`} value={c.isDirect ? 'Direct' : 'Allocated'} onChange={(e) => setCost(i, { isDirect: e.target.value === 'Direct' })} className={cell}>
                      <option>Direct</option>
                      <option>Allocated</option>
                    </select>
                  ),
              },
              {
                label: 'Calculated',
                render: ({ row: c, i }) =>
                  isLocked ? c.allocationMethod : (
                    <select aria-label={`Calculation of ${c.label}`} value={draft.additionalCosts[i].allocationMethod} onChange={(e) => setCost(i, { allocationMethod: e.target.value as AllocationMethod })} className={cell}>
                      {ALLOCATION_METHODS.map((m) => <option key={m}>{m}</option>)}
                    </select>
                  ),
              },
              {
                label: 'Rate',
                num: true,
                render: ({ row: c, i }) =>
                  isLocked ? (c.allocationMethod === '% of Material Cost' ? `${c.rate}%` : formatRate(c.rate)) : (
                    <span className="inline-flex items-center gap-1.5">
                      {c.allocationMethod !== '% of Material Cost' && '₹'}
                      <NumberInput label={`Rate for ${c.label}`} className="w-24" value={draft.additionalCosts[i].rate} onChange={(n) => setCost(i, { rate: n })} />
                      {c.allocationMethod === '% of Material Cost' && '%'}
                    </span>
                  ),
              },
              { label: 'Cost', num: true, render: ({ row: c }) => <strong>{formatINR(c.totalCost)}</strong> },
              ...removeColumn<EstimateAdditionalCostLine>('additionalCosts', (c) => c.label),
            ]}
            footer={
              <tr>
                <td colSpan={5} className="py-2.5 px-2.5 text-right">Total of this list</td>
                <td className="py-2.5 px-2.5 text-right tabular-nums">{formatINR(summary.additionalCosts.reduce((s, c) => s + c.totalCost, 0))}</td>
                {!isLocked && <td />}
              </tr>
            }
          />
        </Card>
      )}

      {subTab === 'approval' && startedWithoutPlan && (
        <Card title="Approval">
          <p className="text-sm text-slate-700">This order went into production before cost estimates were used, so there is nothing to approve.</p>
        </Card>
      )}
      {subTab === 'approval' && !startedWithoutPlan && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-5 items-start">
          <Card title={`10 points to check (${checkedCount} of 10 done)`} note="Tick each point after you have checked it. The plan can be approved when all 10 are ticked.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {CHECKLIST_LABELS.map((item) => {
                const checked = Boolean(draft.checklist[item.key]);
                return (
                  <label key={item.key} className={`flex items-start gap-2.5 p-3 rounded-lg border text-sm ${checked ? 'bg-emerald-50 border-emerald-300' : 'bg-white border-slate-300'} ${isLocked ? '' : 'cursor-pointer hover:border-blue-600'}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      disabled={isLocked}
                      checked={checked}
                      onChange={(e) => patchDraft((p) => ({ ...p, checklist: { ...p.checklist, [item.key]: e.target.checked } as EstimateApprovalChecklist }))}
                    />
                    <span>
                      <span className="font-semibold text-slate-900">{item.label}</span>
                      <span className="block text-xs text-slate-700 mt-0.5">{whole(facts[item.key])}</span>
                    </span>
                  </label>
                );
              })}
            </div>

            {!isApproved && !planEnded && (
              <div className="space-y-3 pt-3 border-t border-slate-200">
                {!waiting ? (
                  <p className="flex items-start gap-2 text-sm text-amber-900"><TriangleAlert className="w-5 h-5 shrink-0" /> Submit the plan for approval first. It is now: {draft.status}.</p>
                ) : !mayApprove ? (
                  <p className="text-sm text-slate-700">A Production Manager or Admin approves plans.</p>
                ) : checkedCount < 10 ? (
                  <p className="text-sm text-slate-700">{10 - checkedCount} {checkedCount === 9 ? 'point is' : 'points are'} still open.</p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Btn tone="success" className="px-4 sm:text-sm" onClick={handleApprove} disabled={checkedCount < 10 || !waiting || !mayApprove}><CheckCircle2 className="w-4 h-4" /> Approve Plan &amp; Reserve Stock</Btn>
                  <ReasonButton label="Reject" tone="danger" title={`Send the plan of ${activeOrder.orderId} back`} disabled={!waiting || !mayApprove} onConfirm={(r) => rejectOrderEstimate(activeOrder.orderId, r)}>
                    <p className="text-sm text-slate-700">Say what has to be corrected. The estimate can then be changed and submitted again.</p>
                  </ReasonButton>
                </div>
              </div>
            )}
            {isApproved && !planEnded && (
              <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-200">
                {summary.shortageItemCount > 0 && (can('manage_estimates') || can('manage_inventory') || can('manage_production')) && (
                  <Btn onClick={() => reserveOrderMaterials(activeOrder.orderId)}>Reserve newly available stock</Btn>
                )}
                {can('manage_estimates') && (
                  <ReasonButton label="Unlock for changes" title={`Change the approved plan of ${activeOrder.orderId}`} onConfirm={(r) => reviseApprovedEstimate(activeOrder.orderId, r)}>
                    <p className="text-sm text-slate-700">This opens a new version of the plan. The reserved stock is free until the new version is approved.</p>
                  </ReasonButton>
                )}
              </div>
            )}
          </Card>

          <div className="space-y-5">
            {reserved.length > 0 && (
              <Card title="Active Stock Reservations">
                <DataTable
                  rows={reserved}
                  rowKey={([code]) => code}
                  empty=""
                  columns={[
                    { label: 'Material', render: ([code]) => <strong>{state.items.find((i) => i.code === code)?.name || code}</strong> },
                    { label: 'Reserved', num: true, render: ([code, q]) => { const uom = state.items.find((i) => i.code === code)?.uom || 'pcs'; return `${formatQty(q, uom)} ${uom}`; } },
                  ]}
                />
              </Card>
            )}
            {(draft.approvedPlans || []).length > 0 && (
              <Card title="Approved versions" note="Kept as they were approved.">
                {draft.approvedPlans!.map((a) => (
                  <details key={a.version} className="text-xs border border-slate-200 rounded-lg p-3">
                    <summary className="cursor-pointer"><strong>Version {a.version}</strong> by {whole(`${a.approvedBy}, ${formatDateTime(a.approvedAt)}: cost ${formatINR(a.totalCost)}, profit ${formatINR(a.expectedProfit)}`)}</summary>
                    <p className="mt-2 text-slate-700">{whole(`Material list ${a.bomVersion}. Completion ${formatDateDDMMMYYYY(a.completionDate)}.`)}</p>
                    <ul className="mt-1 space-y-0.5 tabular-nums">
                      {a.materials.map((m, i) => <li key={i}>{m.itemName}: {formatQty(m.plannedIssueQty, m.uom)} {m.uom} ({m.plannedWastagePct}% wastage)</li>)}
                    </ul>
                  </details>
                ))}
              </Card>
            )}
            <Card title="Changes of this estimate">
              {draft.revisions.length === 0 ? (
                <p className="text-sm text-slate-700">Nothing was saved yet.</p>
              ) : (
                <ol className="divide-y divide-slate-200 max-h-96 overflow-y-auto pr-1">
                  {[...draft.revisions].reverse().map((r) => (
                    <li key={r.revNo} className="py-2.5 text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">{r.reason}</p>
                      <p>{whole(`${r.updatedBy}, ${formatDateTime(r.timestamp)}`)}</p>
                      <p className="tabular-nums">Cost {formatINR(r.newTotalCost)}, profit {formatINR(r.newExpectedProfit)}{r.prevTotalCost > 0 && r.prevTotalCost !== r.newTotalCost && ` (before: ${formatINR(r.prevTotalCost)} and ${formatINR(r.prevExpectedProfit)})`}</p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>
        </div>
      )}

      {subTab === 'variance' && variance && <VarianceCard order={activeOrder} comparison={variance} />}

      {dirty && !isLocked && (
        <UnsavedBar onUndo={undoChanges} onSave={() => handleSave(waiting ? 'Awaiting Approval' : 'Draft')}>
          <input value={saveReason} onChange={(e) => setSaveReason(e.target.value)} aria-label="Note for this change (optional)" placeholder="Note for this change (optional)" className={`${inputClass} flex-1 basis-48 text-slate-900`} />
        </UnsavedBar>
      )}
    </div>
  );
}
