import {
  AllocationMethod,
  CustomerOrder,
  ErpPersistentState,
  EstimateAdditionalCostLine,
  EstimateApprovalChecklist,
  EstimateLabourLine,
  EstimateMachineLine,
  EstimateMaterialLine,
  ItemMaster,
  Machine,
  OrderEstimate,
  Uom,
} from '../types/erp';
import { OrderCostBreakdown, round2, roundByUomSafe } from './costingEngine';

export const EMPTY_CHECKLIST: EstimateApprovalChecklist = {
  orderConfirmed: false,
  bomVerified: false,
  materialsCalculated: false,
  availabilityChecked: false,
  wastageApproved: false,
  labourEstimated: false,
  machinesAllocated: false,
  timelineConfirmed: false,
  costReviewed: false,
  profitReviewed: false,
};

export const CHECKLIST_LABELS: Array<{ key: keyof EstimateApprovalChecklist; label: string }> = [
  { key: 'orderConfirmed', label: 'Customer order confirmed' },
  { key: 'bomVerified', label: 'BOM verified & version locked' },
  { key: 'materialsCalculated', label: 'Materials & wastage calculated' },
  { key: 'availabilityChecked', label: 'Inventory availability & shortages checked' },
  { key: 'wastageApproved', label: 'Expected wastage % approved' },
  { key: 'labourEstimated', label: 'Labour & shifts estimated' },
  { key: 'machinesAllocated', label: 'Machines & setup time allocated' },
  { key: 'timelineConfirmed', label: 'Production timeline confirmed' },
  { key: 'costReviewed', label: 'Total estimated cost reviewed' },
  { key: 'profitReviewed', label: 'Expected profit & margin reviewed' },
];

export function addWorkingDays(startIso: string, workingDays: number): string {
  const base = startIso ? new Date(`${startIso}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return startIso;
  let remaining = Math.max(1, Math.ceil(workingDays)) - 1;
  const cur = new Date(base);
  while (remaining > 0) {
    cur.setDate(cur.getDate() + 1);
    if (cur.getDay() !== 0) remaining -= 1; // Skip Sundays
  }
  const y = cur.getFullYear();
  const m = String(cur.getMonth() + 1).padStart(2, '0');
  const d = String(cur.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveAllocationCost(
  method: AllocationMethod,
  rate: number,
  ctx: {
    orderQty: number;
    totalMachineHours: number;
    totalLabourHours: number;
    baseMaterialCost: number;
  }
): number {
  const safeRate = Number.isFinite(rate) ? Math.max(0, rate) : 0;
  switch (method) {
    case 'Per Unit':
      return round2(safeRate * ctx.orderQty);
    case 'Per Batch':
      return round2(safeRate);
    case 'Per Machine Hour':
      return round2(safeRate * ctx.totalMachineHours);
    case 'Per Labour Hour':
      return round2(safeRate * ctx.totalLabourHours);
    case 'Fixed per Order':
      return round2(safeRate);
    case '% of Material Cost':
      return round2((ctx.baseMaterialCost * safeRate) / 100);
    default:
      return round2(safeRate);
  }
}

export interface TimelineBar {
  opSeq: number;
  opCode: string;
  opName: string;
  machineId: string;
  startDay: number;
  endDay: number;
  durationDays: number;
  totalHours: number;
  parallelWithPrev: boolean;
}

export interface ComputedMaterialRow extends EstimateMaterialLine {
  physicalStock: number;
  reservedOtherOrders: number;
  freeForOrder: number;
  purchaseShortage: number;
  supplier: string;
}

export interface ComputedEstimateSummary {
  materials: ComputedMaterialRow[];
  labour: EstimateLabourLine[];
  machines: EstimateMachineLine[];
  additionalCosts: EstimateAdditionalCostLine[];
  timeline: TimelineBar[];
  workingDays: number;
  completionDate: string;
  totalLabourHours: number;
  totalMachineHours: number;
  // Grouped cost buckets
  netMaterialCost: number;
  wastageCost: number;
  totalMaterialWithWastage: number;
  labourCost: number;
  machineCost: number;
  electricityCost: number;
  overheadCost: number;
  packagingCost: number;
  logisticsCost: number;
  otherCost: number;
  directCostTotal: number;
  allocatedCostTotal: number;
  totalEstimatedCost: number;
  estimatedCostPerUnit: number;
  expectedRevenue: number;
  expectedProfit: number;
  expectedMarginPct: number;
  shortageItemCount: number;
  totalShortageEstCost: number;
}

export function buildDefaultOrderEstimate(
  order: CustomerOrder,
  items: ItemMaster[],
  machines: Machine[],
  startDateIso: string
): OrderEstimate {
  const materials: EstimateMaterialLine[] = order.bomSnapshot.map((line) => {
    const item = items.find((i) => i.code === line.childItemCode);
    const uom: Uom = item?.uom || line.uom;
    const netRequiredQty = roundByUomSafe(order.orderQty * line.qtyPer, uom);
    const plannedWastageQty = roundByUomSafe(netRequiredQty * ((line.scrapPct || 0) / 100), uom);
    const plannedIssueQty = roundByUomSafe(netRequiredQty + plannedWastageQty, uom);
    const unitCost = item?.avgCost || item?.unitRate || line.unitCostSnapshot || 0;
    return {
      childItemCode: line.childItemCode,
      itemName: item?.name || line.itemName,
      uom,
      qtyPer: line.qtyPer,
      netRequiredQty,
      plannedWastagePct: line.scrapPct || 0,
      plannedWastageQty,
      plannedIssueQty,
      unitCost,
      estimatedMaterialCost: round2(netRequiredQty * unitCost),
      estimatedWastageCost: round2(plannedWastageQty * unitCost),
    };
  });

  const steps = order.routingSnapshot.length > 0
    ? order.routingSnapshot
    : [
        { seqNo: 10, opCode: 'OP-01', opName: 'Cutting & Prep', workCentre: 'Cutting Bay', cycleTimePerPcSec: 30, setupTimeMin: 30, manpowerCount: 2, labourRatePerHr: 120 },
        { seqNo: 20, opCode: 'OP-02', opName: 'Machining', workCentre: 'CNC Bay', cycleTimePerPcSec: 90, setupTimeMin: 45, manpowerCount: 3, labourRatePerHr: 160 },
        { seqNo: 30, opCode: 'OP-03', opName: 'Assembly', workCentre: 'Assembly Line', cycleTimePerPcSec: 60, setupTimeMin: 20, manpowerCount: 4, labourRatePerHr: 120 },
        { seqNo: 40, opCode: 'OP-04', opName: 'Quality Inspection', workCentre: 'QC Lab', cycleTimePerPcSec: 20, setupTimeMin: 15, manpowerCount: 1, labourRatePerHr: 140 },
        { seqNo: 50, opCode: 'OP-05', opName: 'Packaging', workCentre: 'Dispatch Bay', cycleTimePerPcSec: 25, setupTimeMin: 15, manpowerCount: 2, labourRatePerHr: 110 },
      ];

  const labour: EstimateLabourLine[] = steps.map((s) => {
    const employees = s.manpowerCount || 2;
    const estHours = Math.max(1, round2((s.cycleTimePerPcSec * order.orderQty) / 3600 / Math.max(1, employees) + (s.setupTimeMin || 0) / 60));
    const hourlyRate = s.labourRatePerHr || 130;
    return {
      opSeq: s.seqNo,
      opCode: s.opCode,
      opName: s.opName,
      employees,
      estimatedHours: estHours,
      overtimeHours: 0,
      hourlyRate,
      shift: 'Shift A (8h)',
      plannedCost: round2(employees * estHours * hourlyRate),
    };
  });

  const estMachines: EstimateMachineLine[] = steps.map((s, idx) => {
    const mach = machines[idx % Math.max(1, machines.length)];
    const plannedHours = Math.max(0.5, round2((s.cycleTimePerPcSec * order.orderQty) / 3600));
    const hourlyCost = mach?.hourlyCost || 350;
    const totalHrs = plannedHours + (s.setupTimeMin || 0) / 60 + 0.5;
    return {
      opSeq: s.seqNo,
      opCode: s.opCode,
      opName: s.opName,
      machineId: mach?.id || 'GEN-MC-01',
      machineName: mach?.name || s.workCentre,
      plannedHours,
      setupMinutes: s.setupTimeMin || 20,
      downtimeHours: 0.5,
      hourlyCost,
      energyKwh: round2(totalHrs * (mach?.powerKw || 6)),
      parallelWithPrev: false,
      plannedCost: round2(totalHrs * hourlyCost),
    };
  });

  const additionalCosts: EstimateAdditionalCostLine[] = [
    { id: 'AC-ELEC', category: 'Electricity', label: 'Estimated Power Consumption', isDirect: false, allocationMethod: 'Per Machine Hour', rate: 85, totalCost: 0 },
    { id: 'AC-OVH', category: 'Factory Overhead', label: 'Supervision, Rent & Utilities', isDirect: false, allocationMethod: '% of Material Cost', rate: 3.5, totalCost: 0 },
    { id: 'AC-PKG', category: 'Packaging', label: 'Boxes, Foam & Labels', isDirect: true, allocationMethod: 'Per Unit', rate: 42, totalCost: 0 },
    { id: 'AC-TRN', category: 'Transportation', label: 'Freight & Dispatch', isDirect: true, allocationMethod: 'Fixed per Order', rate: 3500, totalCost: 0 },
  ];

  return {
    orderId: order.orderId,
    version: 1,
    status: 'Draft',
    startDate: startDateIso,
    completionDate: addWorkingDays(startDateIso, 5),
    workingDays: 5,
    hoursPerShift: 8,
    shiftsPerDay: 1,
    materials,
    labour,
    machines: estMachines,
    additionalCosts,
    checklist: { ...EMPTY_CHECKLIST },
    reservationsApplied: false,
    revisions: [],
    updatedAt: startDateIso,
  };
}

export function computeEstimateSummary(
  estimate: OrderEstimate,
  order: CustomerOrder,
  items: ItemMaster[],
  allOrders: CustomerOrder[]
): ComputedEstimateSummary {
  // 1. Materials
  let netMaterialCost = 0;
  let wastageCost = 0;
  let shortageItemCount = 0;
  let totalShortageEstCost = 0;

  const materials: ComputedMaterialRow[] = estimate.materials.map((m) => {
    const item = items.find((i) => i.code === m.childItemCode);
    const uom: Uom = item?.uom || m.uom;
    const netRequiredQty = roundByUomSafe(order.orderQty * m.qtyPer, uom);
    const plannedWastageQty = roundByUomSafe(netRequiredQty * (Math.max(0, m.plannedWastagePct) / 100), uom);
    const plannedIssueQty = roundByUomSafe(netRequiredQty + plannedWastageQty, uom);
    const unitCost = m.unitCost > 0 ? m.unitCost : (item?.avgCost || item?.unitRate || 0);
    const estimatedMaterialCost = round2(netRequiredQty * unitCost);
    const estimatedWastageCost = round2(plannedWastageQty * unitCost);

    const physicalStock = item?.stockFree ?? 0;
    const totalReserved = item?.reservedStock ?? 0;
    const selfReserved = estimate.reservedMap?.[m.childItemCode] ?? 0;
    const reservedOtherOrders = Math.max(0, roundByUomSafe(totalReserved - selfReserved, uom));
    const freeForOrder = Math.max(0, roundByUomSafe(physicalStock - reservedOtherOrders, uom));
    const purchaseShortage = Math.max(0, roundByUomSafe(plannedIssueQty - freeForOrder, uom));

    netMaterialCost += estimatedMaterialCost;
    wastageCost += estimatedWastageCost;
    if (purchaseShortage > 0) {
      shortageItemCount += 1;
      totalShortageEstCost += round2(purchaseShortage * unitCost);
    }

    return {
      ...m,
      uom,
      netRequiredQty,
      plannedWastageQty,
      plannedIssueQty,
      unitCost,
      estimatedMaterialCost,
      estimatedWastageCost,
      physicalStock,
      reservedOtherOrders,
      freeForOrder,
      purchaseShortage,
      supplier: item?.supplier || '—',
    };
  });

  // 2. Labour (employee-hours per operation)
  let totalLabourHours = 0;
  let labourCost = 0;
  const labour: EstimateLabourLine[] = estimate.labour.map((l) => {
    const regHrs = Math.max(0, l.estimatedHours) * Math.max(0, l.employees);
    const otHrs = Math.max(0, l.overtimeHours || 0) * Math.max(0, l.employees);
    const cost = round2(regHrs * l.hourlyRate + otHrs * l.hourlyRate * 1.5);
    totalLabourHours += regHrs + otHrs;
    labourCost += cost;
    return { ...l, plannedCost: cost };
  });

  // 3. Machine & Timeline (honoring parallel ops)
  const hrsPerDay = Math.max(1, (estimate.hoursPerShift || 8) * (estimate.shiftsPerDay || 1));
  let totalMachineHours = 0;
  let machineCost = 0;
  let cursorDay = 0;
  let prevStartDay = 0;
  let maxEndDay = 1;

  const timeline: TimelineBar[] = [];
  const machines: EstimateMachineLine[] = estimate.machines.map((mc, idx) => {
    const opHrs = Math.max(0, mc.plannedHours) + Math.max(0, mc.setupMinutes || 0) / 60 + Math.max(0, mc.downtimeHours || 0);
    const cost = round2(opHrs * mc.hourlyCost);
    totalMachineHours += opHrs;
    machineCost += cost;

    const durationDays = Math.max(0.25, round2(opHrs / hrsPerDay));
    const startDay = mc.parallelWithPrev && idx > 0 ? prevStartDay : cursorDay;
    const endDay = round2(startDay + durationDays);
    prevStartDay = startDay;
    cursorDay = Math.max(cursorDay, endDay);
    maxEndDay = Math.max(maxEndDay, endDay);

    timeline.push({
      opSeq: mc.opSeq,
      opCode: mc.opCode,
      opName: mc.opName,
      machineId: mc.machineId,
      startDay: round2(startDay),
      endDay,
      durationDays,
      totalHours: round2(opHrs),
      parallelWithPrev: mc.parallelWithPrev && idx > 0,
    });

    return { ...mc, plannedCost: cost };
  });

  // 4. Additional Costs (with allocation methods)
  let electricityCost = 0;
  let overheadCost = 0;
  let packagingCost = 0;
  let logisticsCost = 0;
  let otherCost = 0;
  let directCostTotal = netMaterialCost + wastageCost + labourCost + machineCost;
  let allocatedCostTotal = 0;

  const additionalCosts: EstimateAdditionalCostLine[] = estimate.additionalCosts.map((ac) => {
    const total = resolveAllocationCost(ac.allocationMethod, ac.rate, {
      orderQty: order.orderQty,
      totalMachineHours,
      totalLabourHours,
      baseMaterialCost: netMaterialCost,
    });
    if (ac.isDirect) directCostTotal += total;
    else allocatedCostTotal += total;

    if (ac.category === 'Electricity') electricityCost += total;
    else if (ac.category === 'Packaging') packagingCost += total;
    else if (ac.category === 'Transportation' || ac.category === 'Loading & Unloading') logisticsCost += total;
    else if (ac.category === 'Factory Overhead' || ac.category === 'Maintenance' || ac.category === 'Consumables' || ac.category === 'Tooling' || ac.category === 'Outsourced Processing') overheadCost += total;
    else otherCost += total;

    return { ...ac, totalCost: total };
  });

  const workingDays = Math.max(1, Math.ceil(maxEndDay));
  const completionDate = addWorkingDays(estimate.startDate, workingDays);
  const totalMaterialWithWastage = round2(netMaterialCost + wastageCost);
  const totalEstimatedCost = round2(
    totalMaterialWithWastage + labourCost + machineCost + electricityCost + overheadCost + packagingCost + logisticsCost + otherCost
  );
  const expectedRevenue = round2(order.orderValue - (order.discountAmount || 0) - (order.salesReturnAmount || 0));
  const expectedProfit = round2(expectedRevenue - totalEstimatedCost);
  const expectedMarginPct = expectedRevenue > 0 ? round2((expectedProfit / expectedRevenue) * 100) : 0;
  const estimatedCostPerUnit = order.orderQty > 0 ? round2(totalEstimatedCost / order.orderQty) : 0;

  // keep eslint clean if allOrders reserved for future cross-order checks
  void allOrders;

  return {
    materials,
    labour,
    machines,
    additionalCosts,
    timeline,
    workingDays,
    completionDate,
    totalLabourHours: round2(totalLabourHours),
    totalMachineHours: round2(totalMachineHours),
    netMaterialCost: round2(netMaterialCost),
    wastageCost: round2(wastageCost),
    totalMaterialWithWastage,
    labourCost: round2(labourCost),
    machineCost: round2(machineCost),
    electricityCost: round2(electricityCost),
    overheadCost: round2(overheadCost),
    packagingCost: round2(packagingCost),
    logisticsCost: round2(logisticsCost),
    otherCost: round2(otherCost),
    directCostTotal: round2(directCostTotal),
    allocatedCostTotal: round2(allocatedCostTotal),
    totalEstimatedCost,
    estimatedCostPerUnit,
    expectedRevenue,
    expectedProfit,
    expectedMarginPct,
    shortageItemCount,
    totalShortageEstCost: round2(totalShortageEstCost),
  };
}

export interface VarianceRow {
  category: string;
  estimated: number;
  actual: number;
  variance: number; // actual - estimated (+ = overrun, - = savings)
  variancePct: number;
}

export interface VarianceAlert {
  level: 'warn' | 'error';
  title: string;
  detail: string;
}

export function buildEstimatedVsActualComparison(
  order: CustomerOrder,
  summary: ComputedEstimateSummary,
  breakdown: OrderCostBreakdown,
  state: ErpPersistentState
): { rows: VarianceRow[]; alerts: VarianceAlert[] } {
  const actElec = state.orderExpenses
    .filter((e) => e.orderId === order.orderId && e.category === 'Electricity')
    .reduce((s, e) => s + e.amount, 0);
  const actOtherOh = round2(Math.max(0, breakdown.productionOverheads - actElec));
  const actLogistics = round2(breakdown.deliveryCost + breakdown.procurementLogisticsCost);
  const actOther = round2(breakdown.otherExpenses + actOtherOh);

  const make = (category: string, estimated: number, actual: number): VarianceRow => {
    const variance = round2(actual - estimated);
    const variancePct = estimated > 0 ? round2((variance / estimated) * 100) : actual > 0 ? 100 : 0;
    return { category, estimated: round2(estimated), actual: round2(actual), variance, variancePct };
  };

  const rows: VarianceRow[] = [
    make('Raw Material', summary.netMaterialCost, breakdown.directMaterialCost),
    make('Wastage', summary.wastageCost, Math.max(0, breakdown.wastageCost - breakdown.scrapRecoveries)),
    make('Labour', summary.labourCost, breakdown.labourCost),
    make('Machine', summary.machineCost, breakdown.machineCost),
    make('Electricity', summary.electricityCost, actElec),
    make('Packaging', summary.packagingCost, breakdown.packagingTotalCost),
    make('Logistics', summary.logisticsCost, actLogistics),
    make('Other & Overhead', summary.overheadCost + summary.otherCost, actOther),
    make('Total', summary.totalEstimatedCost, breakdown.totalActualOrderCost),
  ];

  const alerts: VarianceAlert[] = [];
  if (breakdown.totalActualOrderCost > summary.totalEstimatedCost) {
    alerts.push({
      level: 'error',
      title: 'Cost Overrun Detected',
      detail: `Actual cost exceeds estimate by ₹${round2(breakdown.totalActualOrderCost - summary.totalEstimatedCost).toLocaleString('en-IN')}.`,
    });
  }
  if (breakdown.directMaterialCost > summary.netMaterialCost * 1.02 && breakdown.directMaterialCost > 0) {
    alerts.push({
      level: 'warn',
      title: 'Material Overconsumption',
      detail: `Actual material cost is ₹${round2(breakdown.directMaterialCost - summary.netMaterialCost).toLocaleString('en-IN')} above estimate.`,
    });
  }
  if (breakdown.wastageCost > summary.wastageCost && summary.wastageCost > 0) {
    alerts.push({
      level: 'warn',
      title: 'Excess Wastage Alert',
      detail: `Actual wastage cost (₹${round2(breakdown.wastageCost).toLocaleString('en-IN')}) exceeded planned allowance (₹${round2(summary.wastageCost).toLocaleString('en-IN')}).`,
    });
  }
  if (summary.completionDate > order.expectedDeliveryDate) {
    alerts.push({
      level: 'warn',
      title: 'Production Delay Risk',
      detail: `Estimated completion (${summary.completionDate}) is past due date (${order.expectedDeliveryDate}).`,
    });
  }
  if (breakdown.totalActualOrderCost > 0 && breakdown.netProfit < summary.expectedProfit) {
    alerts.push({
      level: 'warn',
      title: 'Profit Reduction Alert',
      detail: `Actual profit is ₹${round2(summary.expectedProfit - breakdown.netProfit).toLocaleString('en-IN')} below expected profit.`,
    });
  }

  return { rows, alerts };
}

export function computeOrderStageMeters(
  order: CustomerOrder,
  summary: ComputedEstimateSummary | null,
  breakdown: OrderCostBreakdown,
  state: ErpPersistentState
): Array<{ label: string; pct: number }> {
  const closed = new Set(['Delivered', 'Closed']);
  const totalReqLines = summary ? summary.materials.length : order.bomSnapshot.length;
  const coveredLines = summary
    ? summary.materials.filter((m) => m.purchaseShortage <= 0).length
    : totalReqLines;
  const materialReadinessPct =
    closed.has(order.status) ? 100 : totalReqLines > 0 ? Math.round((coveredLines / totalReqLines) * 100) : 100;

  const openPrs = state.purchaseRequisitions.filter(
    (p) => p.orderId === order.orderId && p.status === 'Open'
  ).length;
  const pos = state.purchaseOrders.filter((p) => p.orderId === order.orderId);
  const procurementPct =
    coveredLines === totalReqLines
      ? 100
      : pos.length > 0
      ? Math.round(
          (pos.filter((p) => p.status === 'Received').length / pos.length) * 100
        )
      : openPrs > 0
      ? 25
      : 0;

  const qcPct =
    order.orderQty > 0
      ? Math.min(100, Math.round((breakdown.acceptedQty / order.orderQty) * 100))
      : 0;
  const packPct =
    order.orderQty > 0
      ? Math.min(100, Math.round((breakdown.packedQty / order.orderQty) * 100))
      : 0;
  const dispatchPct =
    order.orderQty > 0
      ? Math.min(100, Math.round((breakdown.dispatchedQty / order.orderQty) * 100))
      : 0;

  return [
    { label: 'Material Procurement', pct: procurementPct },
    { label: 'Material Readiness', pct: materialReadinessPct },
    { label: 'Production Completion', pct: breakdown.productionProgressPct },
    { label: 'Quality Approval', pct: qcPct },
    { label: 'Packaging', pct: packPct },
    { label: 'Dispatch', pct: dispatchPct },
    { label: 'Delivery', pct: breakdown.deliveryProgressPct },
  ];
}
