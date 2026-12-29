import {
  AllocationMethod,
  CustomerOrder,
  ErpPersistentState,
  EstimateAdditionalCostLine,
  EstimateApprovalChecklist,
  EstimateLabourLine,
  EstimateMachineLine,
  EstimateMaterialLine,
  MachineBooking,
  OrderEstimate,
  RoutingStep,
  Uom,
} from '../types/erp';
import { formatDateDDMMMYYYY, formatDateTime, formatINR } from '../data/initialErpData';
import {
  DEFAULT_TARIFF_PER_KWH,
  OrderCostBreakdown,
  OVERTIME_MULTIPLIER,
  round2,
  roundByUomSafe,
} from './costingEngine';
import {
  getMaterialFlow,
  getMaterialPositions,
  getOnOrderQty,
  getOrderProgress,
  getOrderWorkOrders,
  orderLineQty,
  roundRequirement,
} from './orderProgress';
import { addDays, TODAY_ISO } from './today';

export const MANUAL_MACHINE_ID = 'MANUAL';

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

// === WORKING CALENDAR (Sundays off, day starts 08:00) ===

const DAY_START_HOUR = 8;

function toLocalStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function nextWorkingMoment(d: Date, hoursPerDay: number): Date {
  const cur = new Date(d);
  for (;;) {
    const open = new Date(cur);
    open.setHours(DAY_START_HOUR, 0, 0, 0);
    const minutesIn = (cur.getTime() - open.getTime()) / 60000;
    if (cur.getDay() !== 0 && minutesIn < 0) return open;
    if (cur.getDay() !== 0 && minutesIn < hoursPerDay * 60) return cur;
    cur.setDate(cur.getDate() + 1);
    cur.setHours(DAY_START_HOUR, 0, 0, 0);
  }
}

function addWorkingHours(from: Date, hours: number, hoursPerDay: number): Date {
  let cur = nextWorkingMoment(from, hoursPerDay);
  let left = Math.round(hours * 60);
  while (left > 0) {
    cur = nextWorkingMoment(cur, hoursPerDay);
    const close = new Date(cur);
    close.setHours(DAY_START_HOUR, 0, 0, 0);
    close.setMinutes(hoursPerDay * 60);
    const room = Math.round((close.getTime() - cur.getTime()) / 60000);
    const step = Math.min(room, left);
    cur = new Date(cur.getTime() + step * 60000);
    left -= step;
  }
  return cur;
}

export interface ScheduledOperation extends MachineBooking {
  parentCode?: string;
  opCode: string;
  machineName: string;
  hours: number;
  parallelWithPrev: boolean;
  employees: number;
}

export interface EstimateSchedule {
  operations: ScheduledOperation[];
  completionDate: string;
  workingDays: number;
  conflicts: string[];
}

/** Places every operation on the calendar, after the operations it depends on and around other approved orders. */
export function buildSchedule(
  estimate: OrderEstimate,
  state: Pick<ErpPersistentState, 'machines' | 'employees' | 'orderEstimates' | 'customerOrders'>
): EstimateSchedule {
  const hoursPerDay = Math.min(24, Math.max(1, (estimate.hoursPerShift || 8) * (estimate.shiftsPerDay || 1)));
  const doneStatuses = new Set(['Production Completed', 'Quality Inspection', 'Packaging', 'Ready for Dispatch', 'Dispatched', 'Delivered', 'Closed', 'Cancelled']);
  const busy = (state.orderEstimates || [])
    .filter((e) => e.orderId !== estimate.orderId && e.status === 'Approved')
    .filter((e) => {
      const o = state.customerOrders.find((x) => x.orderId === e.orderId);
      return o && !doneStatuses.has(o.status);
    })
    .flatMap((e) => (e.schedule || []).map((b) => ({ ...b, orderId: e.orderId })));

  // An approved plan keeps the dates it was approved with.
  if (estimate.status === 'Approved' && estimate.schedule && estimate.schedule.length > 0) {
    return {
      operations: estimate.schedule.map((b, i) => {
        const mc = estimate.machines[i];
        const line = estimate.labour[i];
        return {
          ...b,
          opCode: mc?.opCode || '',
          machineName: mc?.machineName || b.machineId,
          hours: mc ? round2(mc.plannedHours + mc.setupMinutes / 60 + mc.downtimeHours) : 0,
          parallelWithPrev: Boolean(mc?.parallelWithPrev),
          employees: line?.employees || 0,
        };
      }),
      completionDate: estimate.completionDate,
      workingDays: estimate.workingDays,
      conflicts: [],
    };
  }

  const conflicts: string[] = [];
  const operations: ScheduledOperation[] = [];
  const base = new Date(`${estimate.startDate || TODAY_ISO}T00:00:00`);
  const origin = nextWorkingMoment(Number.isNaN(base.getTime()) ? new Date() : base, hoursPerDay);
  let prevStart = origin;
  let cursor = origin;
  let prevParent: string | undefined;

  estimate.machines.forEach((mc, idx) => {
    const hours =
      Math.max(0, mc.plannedHours) + Math.max(0, mc.setupMinutes || 0) / 60 + Math.max(0, mc.downtimeHours || 0);
    // A second product starts its own chain; it only waits for shared machines.
    if (idx > 0 && mc.parentCode !== prevParent) {
      prevStart = origin;
      cursor = origin;
    }
    prevParent = mc.parentCode;
    const parallel = mc.parallelWithPrev && idx > 0;
    let start = nextWorkingMoment(parallel ? prevStart : cursor, hoursPerDay);
    let end = addWorkingHours(start, hours, hoursPerDay);
    if (mc.machineId !== MANUAL_MACHINE_ID) {
      const taken = [
        ...busy.filter((b) => b.machineId === mc.machineId),
        ...operations.filter((o) => o.machineId === mc.machineId).map((o) => ({ ...o, orderId: '' })),
      ].sort((a, b) => a.start.localeCompare(b.start));
      for (const b of taken) {
        if (toLocalStamp(start) < b.end && toLocalStamp(end) > b.start) {
          if (b.orderId) {
            conflicts.push(`${mc.opName}: ${mc.machineName} is booked for ${b.orderId} until ${formatDateTime(b.end)}; moved after it.`);
          }
          start = nextWorkingMoment(new Date(b.end), hoursPerDay);
          end = addWorkingHours(start, hours, hoursPerDay);
        }
      }
      const machine = state.machines.find((m) => m.id === mc.machineId);
      if (!machine) conflicts.push(`${mc.opName}: machine ${mc.machineId} does not exist.`);
      else if (machine.status === 'Maintenance') conflicts.push(`${mc.opName}: ${machine.name} is under maintenance now.`);
    }
    prevStart = start;
    if (end > cursor) cursor = end;
    const labour = estimate.labour.find((l) => l.opSeq === mc.opSeq && l.parentCode === mc.parentCode);
    operations.push({
      parentCode: mc.parentCode,
      opSeq: mc.opSeq,
      opCode: mc.opCode,
      opName: mc.opName,
      machineId: mc.machineId,
      machineName: mc.machineName,
      start: toLocalStamp(start),
      end: toLocalStamp(end),
      hours: round2(hours),
      parallelWithPrev: parallel,
      employees: labour?.employees || 0,
    });
  });

  // Peak headcount at any start moment against the active workforce.
  const active = (state.employees || []).filter((e) => e.status === 'Active').length;
  let peak = 0;
  let peakAt = '';
  for (const o of operations) {
    const need = operations
      .filter((x) => x.start <= o.start && x.end > o.start)
      .reduce((s, x) => s + x.employees, 0);
    if (need > peak) {
      peak = need;
      peakAt = o.start;
    }
  }
  if (peak > active) {
    conflicts.push(`${peak} people are needed on ${formatDateTime(peakAt)}, but only ${active} employees are active.`);
  }

  const last = operations.reduce((m, o) => (o.end > m ? o.end : m), toLocalStamp(origin));
  const completionDate = last.slice(0, 10);
  let workingDays = 0;
  for (let d = toLocalStamp(origin).slice(0, 10); d <= completionDate; d = addDays(d, 1)) {
    if (new Date(`${d}T00:00:00`).getDay() !== 0) workingDays += 1;
  }
  return { operations, completionDate, workingDays: Math.max(1, workingDays), conflicts };
}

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
  parentCode?: string;
  opSeq: number;
  opCode: string;
  opName: string;
  machineId: string;
  start: string;
  end: string;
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
  /** Already requested or ordered for this order, not yet received. */
  onOrderQty: number;
  supplier: string;
}

export interface ComputedEstimateSummary {
  materials: ComputedMaterialRow[];
  labour: EstimateLabourLine[];
  machines: EstimateMachineLine[];
  additionalCosts: EstimateAdditionalCostLine[];
  timeline: TimelineBar[];
  scheduleConflicts: string[];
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

function buildMaterialLines(order: CustomerOrder, state: ErpPersistentState): EstimateMaterialLine[] {
  return order.bomSnapshot.map((line) => {
    const item = state.items.find((i) => i.code === line.childItemCode);
    return {
      parentCode: line.parentCode || order.productCode,
      childItemCode: line.childItemCode,
      itemName: item?.name || line.itemName,
      uom: item?.uom || line.uom,
      qtyPer: line.qtyPer,
      netRequiredQty: 0,
      bomWastagePct: line.scrapPct || 0,
      plannedWastagePct: line.scrapPct || 0,
      recoverablePct: line.recoverablePct || 0,
      rounding: line.rounding,
      plannedWastageQty: 0,
      plannedIssueQty: 0,
      unitCost: item?.avgCost || item?.unitRate || line.unitCostSnapshot || 0,
      estimatedMaterialCost: 0,
      estimatedWastageCost: 0,
    };
  });
}

const FALLBACK_STEPS: Array<Omit<RoutingStep, 'isOutsourced'>> = [
  { seqNo: 10, opCode: 'OP-01', opName: 'Cutting & Prep', workCentre: 'Cutting Bay', cycleTimePerPcSec: 30, setupTimeMin: 30, manpowerCount: 2, labourRatePerHr: 120 },
  { seqNo: 20, opCode: 'OP-02', opName: 'Machining', workCentre: 'CNC Bay', cycleTimePerPcSec: 90, setupTimeMin: 45, manpowerCount: 3, labourRatePerHr: 160 },
  { seqNo: 30, opCode: 'OP-03', opName: 'Assembly', workCentre: 'Assembly Line', cycleTimePerPcSec: 60, setupTimeMin: 20, manpowerCount: 4, labourRatePerHr: 120 },
  { seqNo: 40, opCode: 'OP-04', opName: 'Quality Inspection', workCentre: 'QC Lab', cycleTimePerPcSec: 20, setupTimeMin: 15, manpowerCount: 1, labourRatePerHr: 140 },
  { seqNo: 50, opCode: 'OP-05', opName: 'Packaging', workCentre: 'Dispatch Bay', cycleTimePerPcSec: 25, setupTimeMin: 15, manpowerCount: 2, labourRatePerHr: 110 },
];

/** First estimate for an order, from its BOM and routing copies and the current machine and item rates. */
export function buildDefaultOrderEstimate(
  order: CustomerOrder,
  state: ErpPersistentState,
  startDateIso: string
): OrderEstimate {
  const steps: Array<Omit<RoutingStep, 'isOutsourced'>> =
    order.routingSnapshot.length > 0 ? order.routingSnapshot : FALLBACK_STEPS;
  const labour: EstimateLabourLine[] = [];
  const machineLines: EstimateMachineLine[] = [];
  let kwh = 0;
  let machineHours = 0;
  for (const s of steps) {
    const parentCode = s.productCode || order.productCode;
    const qty = orderLineQty(order, s.productCode) || order.orderQty;
    const runHours = round2((s.cycleTimePerPcSec * qty) / 3600);
    const setupMinutes = s.setupTimeMin || 0;
    const employees = Math.max(1, s.manpowerCount || 1);
    const hourlyRate = s.labourRatePerHr || 180;
    labour.push({
      parentCode,
      opSeq: s.seqNo,
      opCode: s.opCode,
      opName: s.opName,
      employees,
      estimatedHours: round2(runHours + setupMinutes / 60),
      overtimeHours: 0,
      hourlyRate,
      shift: 'Shift A (8h)',
      skill: s.manpowerRole,
      plannedCost: 0,
    });
    const machine = state.machines.find((m) => m.id === s.workCentre);
    const downtimeHours = machine ? round2(runHours * 0.05) : 0;
    const hours = runHours + setupMinutes / 60 + downtimeHours;
    const energyKwh = machine ? round2(hours * (machine.powerKw || 0)) : 0;
    kwh += energyKwh;
    machineHours += hours;
    machineLines.push({
      parentCode,
      opSeq: s.seqNo,
      opCode: s.opCode,
      opName: s.opName,
      machineId: machine?.id || MANUAL_MACHINE_ID,
      machineName: machine?.name || `Manual work (${s.workCentre})`,
      plannedHours: runHours,
      setupMinutes,
      downtimeHours,
      hourlyCost: machine?.hourlyCost || 0,
      energyKwh,
      parallelWithPrev: Boolean(s.parallelWithPrev),
      plannedCost: 0,
    });
  }

  const packItem = state.items.find((i) => i.category === 'Packaging Materials' && i.code.slice(0, 3) === order.productCode.slice(0, 3));
  const additionalCosts: EstimateAdditionalCostLine[] = [
    { id: 'AC-ELEC', category: 'Electricity', label: `Power (${Math.round(kwh)} kWh at ₹${DEFAULT_TARIFF_PER_KWH})`, isDirect: false, allocationMethod: 'Per Machine Hour', rate: machineHours > 0 ? round2((kwh * DEFAULT_TARIFF_PER_KWH) / machineHours) : 0, totalCost: 0 },
    { id: 'AC-OVH', category: 'Factory Overhead', label: 'Supervision, Rent & Utilities', isDirect: false, allocationMethod: '% of Material Cost', rate: 3.5, totalCost: 0 },
    { id: 'AC-PKG', category: 'Packaging', label: packItem ? `${packItem.name} & packing labour` : 'Boxes, Foam & Labels', isDirect: true, allocationMethod: 'Per Unit', rate: packItem ? round2((packItem.avgCost || packItem.unitRate) + 7) : 42, totalCost: 0 },
    { id: 'AC-TRN', category: 'Transportation', label: 'Freight & Dispatch', isDirect: true, allocationMethod: 'Fixed per Order', rate: 3500, totalCost: 0 },
  ];

  const draft: OrderEstimate = {
    orderId: order.orderId,
    version: 1,
    status: 'Draft',
    startDate: startDateIso,
    completionDate: startDateIso,
    workingDays: 1,
    hoursPerShift: 8,
    shiftsPerDay: 1,
    materials: buildMaterialLines(order, state),
    labour,
    machines: machineLines,
    additionalCosts,
    checklist: { ...EMPTY_CHECKLIST },
    reservationsApplied: false,
    revisions: [],
    updatedAt: startDateIso,
  };
  return freezeEstimate(draft, computeEstimateSummary(draft, order, state));
}

/** Writes the computed quantities, costs and dates back into the stored estimate. */
export function freezeEstimate(estimate: OrderEstimate, summary: ComputedEstimateSummary): OrderEstimate {
  return {
    ...estimate,
    materials: summary.materials.map(
      ({ physicalStock, reservedOtherOrders, freeForOrder, purchaseShortage, onOrderQty, supplier, ...line }) => line
    ),
    labour: summary.labour,
    machines: summary.machines,
    additionalCosts: summary.additionalCosts,
    completionDate: summary.completionDate,
    workingDays: summary.workingDays,
  };
}

export function computeEstimateSummary(
  estimate: OrderEstimate,
  order: CustomerOrder,
  state: ErpPersistentState
): ComputedEstimateSummary {
  // 1. Materials. Rows of different products may share an item, so stock is handed out row by row.
  let netMaterialCost = 0;
  let wastageCost = 0;
  let totalShortageEstCost = 0;
  const shortItems = new Set<string>();
  const woNumbers = new Set(getOrderWorkOrders(state, order).map((w) => w.woNumber));
  const pool = new Map<string, { free: number; issued: number }>();

  const materials: ComputedMaterialRow[] = estimate.materials.map((m) => {
    const item = state.items.find((i) => i.code === m.childItemCode);
    const uom: Uom = item?.uom || m.uom;
    const qty = orderLineQty(order, m.parentCode) || order.orderQty;
    const netRequiredQty = roundRequirement(qty * m.qtyPer, uom, m.rounding);
    const plannedWastageQty = roundRequirement(
      (netRequiredQty * Math.max(0, m.plannedWastagePct || 0)) / 100,
      uom,
      m.rounding
    );
    const plannedIssueQty = roundByUomSafe(netRequiredQty + plannedWastageQty, uom);
    const unitCost = m.unitCost > 0 ? m.unitCost : item?.avgCost || item?.unitRate || 0;
    const estimatedMaterialCost = round2(netRequiredQty * unitCost);
    const estimatedWastageCost = round2(plannedWastageQty * unitCost);

    const physicalStock = item?.stockFree ?? 0;
    const selfReserved = estimate.reservedMap?.[m.childItemCode] ?? 0;
    const reservedOtherOrders = Math.max(0, roundByUomSafe((item?.reservedStock ?? 0) - selfReserved, uom));
    if (!pool.has(m.childItemCode)) {
      const flow = getMaterialFlow(state, m.childItemCode, { woNumbers, orderId: order.orderId });
      pool.set(m.childItemCode, {
        free: Math.max(0, physicalStock - reservedOtherOrders),
        issued: Math.max(0, flow.netIssuedQty),
      });
    }
    const left = pool.get(m.childItemCode)!;
    const freeForOrder = roundByUomSafe(left.free, uom);
    const alreadyIssued = Math.min(left.issued, plannedIssueQty);
    left.issued -= alreadyIssued;
    const stillNeeded = plannedIssueQty - alreadyIssued;
    const purchaseShortage = Math.max(0, roundByUomSafe(stillNeeded - left.free, uom));
    left.free = Math.max(0, left.free - stillNeeded);

    netMaterialCost += estimatedMaterialCost;
    wastageCost += estimatedWastageCost;
    if (purchaseShortage > 0) {
      shortItems.add(m.childItemCode);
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
      onOrderQty: getOnOrderQty(state, order.orderId, m.childItemCode),
      supplier: item?.supplier || '—',
    };
  });
  const shortageItemCount = shortItems.size;

  // 2. Labour (employee-hours per operation)
  let totalLabourHours = 0;
  let labourCost = 0;
  const labour: EstimateLabourLine[] = estimate.labour.map((l) => {
    const regHrs = Math.max(0, l.estimatedHours) * Math.max(0, l.employees);
    const otHrs = Math.max(0, l.overtimeHours || 0) * Math.max(0, l.employees);
    const cost = round2(regHrs * l.hourlyRate + otHrs * l.hourlyRate * OVERTIME_MULTIPLIER);
    totalLabourHours += regHrs + otHrs;
    labourCost += cost;
    return { ...l, plannedCost: cost };
  });

  // 3. Machines and timeline
  let totalMachineHours = 0;
  let machineCost = 0;
  const machines: EstimateMachineLine[] = estimate.machines.map((mc) => {
    const opHrs = Math.max(0, mc.plannedHours) + Math.max(0, mc.setupMinutes || 0) / 60 + Math.max(0, mc.downtimeHours || 0);
    const cost = round2(opHrs * mc.hourlyCost);
    totalMachineHours += opHrs;
    machineCost += cost;
    return { ...mc, plannedCost: cost };
  });
  const schedule = buildSchedule(estimate, state);
  const hoursPerDay = Math.min(24, Math.max(1, (estimate.hoursPerShift || 8) * (estimate.shiftsPerDay || 1)));
  const originDate = schedule.operations[0]?.start.slice(0, 10) || estimate.startDate;
  const dayOffset = (stamp: string) => {
    let days = 0;
    for (let d = originDate; d < stamp.slice(0, 10); d = addDays(d, 1)) {
      if (new Date(`${d}T00:00:00`).getDay() !== 0) days += 1;
    }
    const [h, m] = stamp.slice(11).split(':').map(Number);
    return round2(days + Math.max(0, h + m / 60 - DAY_START_HOUR) / hoursPerDay);
  };
  const timeline: TimelineBar[] = schedule.operations.map((o) => {
    const startDay = dayOffset(o.start);
    const endDay = Math.max(startDay + 0.05, dayOffset(o.end));
    return {
      parentCode: o.parentCode,
      opSeq: o.opSeq,
      opCode: o.opCode,
      opName: o.opName,
      machineId: o.machineId,
      start: o.start,
      end: o.end,
      startDay,
      endDay,
      durationDays: round2(endDay - startDay),
      totalHours: o.hours,
      parallelWithPrev: o.parallelWithPrev,
    };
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

  const { workingDays, completionDate } = schedule;
  const totalMaterialWithWastage = round2(netMaterialCost + wastageCost);
  const totalEstimatedCost = round2(
    totalMaterialWithWastage + labourCost + machineCost + electricityCost + overheadCost + packagingCost + logisticsCost + otherCost
  );
  const expectedRevenue = round2(order.orderValue - (order.discountAmount || 0) - (order.salesReturnAmount || 0));
  const expectedProfit = round2(expectedRevenue - totalEstimatedCost);
  const expectedMarginPct = expectedRevenue > 0 ? round2((expectedProfit / expectedRevenue) * 100) : 0;
  const estimatedCostPerUnit = order.orderQty > 0 ? round2(totalEstimatedCost / order.orderQty) : 0;

  return {
    materials,
    labour,
    machines,
    additionalCosts,
    timeline,
    scheduleConflicts: schedule.conflicts,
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
  const make = (category: string, estimated: number, actual: number): VarianceRow => {
    const variance = round2(actual - estimated);
    const variancePct = estimated > 0 ? round2((variance / estimated) * 100) : actual > 0 ? 100 : 0;
    return { category, estimated: round2(estimated), actual: round2(actual), variance, variancePct };
  };

  const rows: VarianceRow[] = [
    make('Raw Material', summary.netMaterialCost, breakdown.directMaterialCost),
    make('Wastage', summary.wastageCost, round2(breakdown.wastageCost - breakdown.scrapRecoveries)),
    make('Labour', summary.labourCost, breakdown.labourCost),
    make('Machine', summary.machineCost, breakdown.machineCost),
    make('Electricity', summary.electricityCost, breakdown.electricityCost),
    make('Packaging', summary.packagingCost, breakdown.packagingTotalCost),
    make('Logistics', summary.logisticsCost, breakdown.deliveryCost + breakdown.procurementLogisticsCost),
    make('Other & Overhead', summary.overheadCost + summary.otherCost, breakdown.otherOverheadCost + breakdown.otherExpenses),
    make('Total', summary.totalEstimatedCost, breakdown.totalActualOrderCost),
  ];

  const alerts: VarianceAlert[] = [];
  if (breakdown.totalActualOrderCost > summary.totalEstimatedCost) {
    alerts.push({
      level: 'error',
      title: 'Cost Overrun',
      detail: `Actual cost is ${formatINR(breakdown.totalActualOrderCost - summary.totalEstimatedCost)} above the estimate.`,
    });
  }
  for (const m of getMaterialPositions(state, order)) {
    const consumed = m.usedQty + m.wastageQty;
    if (consumed > m.plannedIssueQty + 0.0005) {
      alerts.push({
        level: 'warn',
        title: 'Material Overconsumption',
        detail: `${m.itemName}: ${Number(consumed.toFixed(3))} ${m.uom} consumed against ${m.plannedIssueQty} planned.`,
      });
    }
    if (m.wastageVarianceQty > 0.0005) {
      alerts.push({
        level: 'warn',
        title: 'Excess Wastage',
        detail: `${m.itemName}: ${m.wastageQty} ${m.uom} wasted against ${m.plannedWastageQty} planned (+${m.wastageVarianceQty}).`,
      });
    }
  }
  const finished = ['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(order.status);
  if (!finished && TODAY_ISO > order.expectedDeliveryDate) {
    alerts.push({
      level: 'error',
      title: 'Production Delay',
      detail: `Delivery was due on ${formatDateDDMMMYYYY(order.expectedDeliveryDate)} and the order is not dispatched yet.`,
    });
  } else if (!finished && summary.completionDate > order.expectedDeliveryDate) {
    alerts.push({
      level: 'warn',
      title: 'Production Delay Risk',
      detail: `Planned completion (${formatDateDDMMMYYYY(summary.completionDate)}) is after the delivery date (${formatDateDDMMMYYYY(order.expectedDeliveryDate)}).`,
    });
  }
  if (order.status !== 'Cancelled' && summary.expectedProfit - breakdown.netProfit > 1) {
    const partial = breakdown.isRealised && breakdown.dispatchedQty < breakdown.acceptedQty;
    if (!partial) {
      alerts.push({
        level: 'warn',
        title: 'Profit Reduction',
        detail: `${breakdown.isRealised ? 'Actual' : 'Projected'} profit is ${formatINR(summary.expectedProfit - breakdown.netProfit)} below the estimate.`,
      });
    }
  }

  return { rows, alerts };
}

/** Seven progress meters, each a share of real quantities (materials by value). */
export function computeOrderStageMeters(
  order: CustomerOrder,
  state: ErpPersistentState
): Array<{ label: string; pct: number; detail: string }> {
  const positions = getMaterialPositions(state, order);
  const progress = getOrderProgress(state, order);
  const pct = (done: number, total: number) =>
    total > 0 ? Math.max(0, Math.min(100, Math.floor((done / total) * 100 + 1e-6))) : 0;

  const planned = positions.reduce((s, m) => s + m.plannedIssueQty * m.unitCost, 0);
  // Once everything is produced, material that went back to the store is not missing.
  const allProduced = progress.targetQty > 0 && progress.producedQty >= progress.targetQty;
  const secured = allProduced
    ? planned
    : positions.reduce((s, m) => s + Math.min(m.plannedIssueQty, m.reservedQty + Math.max(0, m.netIssuedQty)) * m.unitCost, 0);
  const received = state.goodsReceipts
    .filter((g) => g.orderId === order.orderId)
    .reduce((s, g) => s + g.acceptedQty * g.effectiveUnitCost, 0);
  const missing = positions.reduce((s, m) => s + m.shortageQty * m.unitCost, 0);
  const shortCount = positions.filter((m) => m.shortageQty > 0).length;

  const target = progress.targetQty;
  const f = (n: number) => n.toLocaleString('en-IN');
  // More can be made than is needed when some units are rejected or the order is closed short.
  const q = (n: number) => (n > target ? `${f(n)} made, ${f(target)} needed` : `${f(n)} / ${f(target)}`);
  return [
    {
      label: 'Material Procurement',
      pct: missing <= 0 ? (positions.length > 0 ? 100 : 0) : pct(received, received + missing),
      detail: shortCount > 0 ? `${shortCount} ${shortCount === 1 ? 'material' : 'materials'} short` : 'No shortage',
    },
    { label: 'Material Readiness', pct: pct(secured, planned), detail: 'Reserved or issued, by value' },
    { label: 'Production Completion', pct: pct(progress.producedQty, target), detail: q(progress.producedQty) },
    { label: 'Quality Approval', pct: pct(progress.acceptedQty, target), detail: q(progress.acceptedQty) },
    { label: 'Packaging', pct: pct(progress.packedQty, target), detail: q(progress.packedQty) },
    { label: 'Dispatch', pct: pct(progress.dispatchedQty, target), detail: q(progress.dispatchedQty) },
    { label: 'Delivery', pct: pct(progress.deliveredQty, target), detail: q(progress.deliveredQty) },
  ];
}
