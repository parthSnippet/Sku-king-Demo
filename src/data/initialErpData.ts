import {
  ErpPersistentState,
  FinancialYearRecord,
  Machine,
  ProductMaster,
  RawMaterial,
  StageDefinition,
  StageStatus,
  WorkOrderStage,
  WorkOrderStatus,
} from '../types/erp';

export const STAGE_DEFINITIONS: StageDefinition[] = [
  { id: 1, name: 'Raw Material Preparation', short: 'RM Prep', description: 'Reel loading, moisture & GSM verification' },
  { id: 2, name: 'Material Cutting / Sizing', short: 'Cutting', description: 'Slitting, sheeting & dimension trimming' },
  { id: 3, name: 'Printing / Branding', short: 'Printing', description: 'Multi-color flexo or rotogravure ink pass' },
  { id: 4, name: 'Lamination / Coating', short: 'Lamination', description: 'Solventless film bonding & curing' },
  { id: 5, name: 'Conversion / Processing', short: 'Conversion', description: 'Corrugation fluting or die-cut creasing' },
  { id: 6, name: 'Folding / Forming', short: 'Folding', description: 'Box folding, gusseting or pouch forming' },
  { id: 7, name: 'Stitching / Sealing / Assembly', short: 'Sealing', description: 'Gluing, heat sealing or pin stitching' },
  { id: 8, name: 'Finishing', short: 'Finishing', description: 'Bundling, strapping & edge finishing' },
  { id: 9, name: 'Quality Inspection', short: 'QC Check', description: 'Burst strength, seal integrity & print check' },
  { id: 10, name: 'Final Packing', short: 'Packing', description: 'Palletizing & dispatch-ready FG transfer' },
];

export const PRODUCTS_MASTER: ProductMaster[] = [
  {
    code: 'SKP-PRD-00001',
    name: '5-Ply Heavy Duty Corrugated Export Box (600x400x400 mm)',
    bomCode: 'SKP-BOM-00001-R03',
    unitPrice: 68.0,
    stdCost: 51.4,
    stdMatKgPerUnit: 0.82,
    rmCode: 'SKP-RM-00001',
    activeStages: [1, 2, 3, 5, 6, 7, 8, 9, 10],
  },
  {
    code: 'SKP-PRD-00002',
    name: 'BOPP Laminated Stand-Up Food Pouch (500g / 120 Micron)',
    bomCode: 'SKP-BOM-00002-R02',
    unitPrice: 4.8,
    stdCost: 3.35,
    stdMatKgPerUnit: 0.012,
    rmCode: 'SKP-RM-00002',
    activeStages: [1, 2, 3, 4, 5, 7, 9, 10],
  },
  {
    code: 'SKP-PRD-00003',
    name: 'Woven PP Laminated Cement/Fertilizer Sack (50 kg)',
    bomCode: 'SKP-BOM-00003-R04',
    unitPrice: 19.5,
    stdCost: 14.2,
    stdMatKgPerUnit: 0.095,
    rmCode: 'SKP-RM-00003',
    activeStages: [1, 2, 3, 4, 6, 7, 9, 10],
  },
  {
    code: 'SKP-PRD-00004',
    name: 'Die-Cut Duplex Pharma Carton Box (180 GSM)',
    bomCode: 'SKP-BOM-00004-R01',
    unitPrice: 8.2,
    stdCost: 5.65,
    stdMatKgPerUnit: 0.038,
    rmCode: 'SKP-RM-00004',
    activeStages: [1, 2, 3, 4, 5, 6, 7, 9, 10],
  },
];

export const INITIAL_RAW_MATERIALS: RawMaterial[] = [
  {
    code: 'SKP-RM-00001',
    name: 'Kraft Paper Reel (180 GSM, 28 BF)',
    spec: '180 GSM · 1400mm Roll',
    supplier: 'Narmada Kraft Mills, Vapi',
    stockKg: 6400,
    minStockKg: 3500,
    ratePerKg: 42.5,
    warehouse: 'WH-01 Roll Bay',
  },
  {
    code: 'SKP-RM-00002',
    name: 'BOPP + PET Lamination Film Roll',
    spec: '12 mic PET / 20 mic BOPP',
    supplier: 'Gujarat Flexi Films, Morbi',
    stockKg: 1180,
    minStockKg: 1500,
    ratePerKg: 168.0,
    warehouse: 'WH-02 Clean Room',
  },
  {
    code: 'SKP-RM-00003',
    name: 'PP Woven Fabric Roll (75 GSM)',
    spec: '10x10 Mesh · UV Stabilized',
    supplier: 'Shapar Polyweave Industries',
    stockKg: 4950,
    minStockKg: 2500,
    ratePerKg: 114.0,
    warehouse: 'WH-01 Woven Rack',
  },
  {
    code: 'SKP-RM-00004',
    name: 'ITC Cyber XL Duplex Board Sheet',
    spec: '180 GSM · High Gloss Coat',
    supplier: 'Rajkot Paper & Board Agency',
    stockKg: 920,
    minStockKg: 1200,
    ratePerKg: 76.0,
    warehouse: 'WH-02 Sheet Bay',
  },
];

export const INITIAL_MACHINES: Machine[] = [
  {
    id: 'SKP-MJ-2026-01',
    name: '5-Ply Automatic Corrugation & Flute Line #1',
    category: 'Corrugation & Conversion',
    speed: '120 m/min',
    utilization: 88,
    status: 'Running',
    downtimeHrs: 1.5,
    powerKw: 48,
    hourlyCost: 620,
    nextMaintenance: '2026-12-10',
  },
  {
    id: 'SKP-MJ-2026-02',
    name: '8-Color Rotogravure Printing Press #2',
    category: 'Printing & Branding',
    speed: '180 m/min',
    utilization: 81,
    status: 'Running',
    downtimeHrs: 2.2,
    powerKw: 65,
    hourlyCost: 890,
    nextMaintenance: '2026-12-05',
  },
  {
    id: 'SKP-MJ-2026-03',
    name: 'Solventless Lamination & Slitting Unit #3',
    category: 'Lamination / Coating',
    speed: '210 m/min',
    utilization: 64,
    status: 'Idle',
    downtimeHrs: 3.0,
    powerKw: 34,
    hourlyCost: 460,
    nextMaintenance: '2026-12-18',
  },
  {
    id: 'SKP-MJ-2026-04',
    name: 'Automatic Folder Gluer & Stitcher #4',
    category: 'Folding, Stitching & Sealing',
    speed: '150 pcs/min',
    utilization: 42,
    status: 'Maintenance',
    downtimeHrs: 5.5,
    powerKw: 22,
    hourlyCost: 340,
    nextMaintenance: 'DUE TODAY',
  },
];

export const FINANCIAL_YEARS_DATA: FinancialYearRecord[] = [
  {
    fy: 'FY 2024-25',
    totalOrders: 412,
    productionVolume: '18,45,000 units',
    rmCost: 28450000,
    wastagePct: 3.4,
    machineUtil: 74.5,
    grossMarginPct: 21.8,
    netProfit: 8640000,
  },
  {
    fy: 'FY 2025-26',
    totalOrders: 528,
    productionVolume: '24,90,000 units',
    rmCost: 36920000,
    wastagePct: 2.7,
    machineUtil: 81.2,
    grossMarginPct: 25.4,
    netProfit: 12950000,
  },
  {
    fy: 'FY 2026-27',
    totalOrders: 376,
    productionVolume: '19,15,000 units',
    rmCost: 27840000,
    wastagePct: 2.1,
    machineUtil: 84.6,
    grossMarginPct: 27.9,
    netProfit: 10480000,
  },
];

export function buildInitialStages(
  productCode: string,
  currentStageIdx: number,
  reqQty: number,
  completedQty: number
): WorkOrderStage[] {
  const prod = PRODUCTS_MASTER.find((p) => p.code === productCode) || PRODUCTS_MASTER[0];
  return STAGE_DEFINITIONS.map((st, idx) => {
    const isApplicable = prod.activeStages.includes(st.id);
    let status: StageStatus = 'Pending';
    let inQty = 0;
    let outQty = 0;
    let rejQty = 0;
    let wasteQty = 0;
    let approved = false;

    if (!isApplicable) {
      status = 'Skipped';
    } else if (idx < currentStageIdx) {
      status = 'Completed';
      inQty = reqQty;
      outQty = completedQty;
      rejQty = Math.round(reqQty * 0.005);
      wasteQty = Number((reqQty * 0.015).toFixed(1));
      approved = true;
    } else if (idx === currentStageIdx) {
      status = 'In Progress';
      inQty = reqQty;
      outQty = completedQty;
      rejQty = Math.round(reqQty * 0.004);
      wasteQty = Number((reqQty * 0.012).toFixed(1));
      approved = false;
    }

    return {
      ...st,
      applicable: isApplicable,
      status,
      inQty,
      outQty,
      rejQty,
      wasteQty,
      approved,
      peCode: `SKP-PE-2026-00${10 + idx}`,
    };
  });
}

export function createInitialErpState(): ErpPersistentState {
  const baseOrders = [
    {
      woNumber: 'SKP-WO-2026-00101',
      batchNumber: 'SKP-BAT-2026-00101',
      customer: 'Kaveri Spices & Exports, Gondal',
      soRef: 'SO-2026-841',
      productCode: 'SKP-PRD-00001',
      requiredQty: 12000,
      completedQty: 7800,
      currentStageIndex: 6,
      machineId: 'SKP-MJ-2026-01',
      shift: 'Shift A (06:00 - 14:00)',
      operator: 'Ramesh Patel',
      supervisor: 'Kiran Parmar',
      status: 'In Progress' as WorkOrderStatus,
      priority: 'High (Urgent)' as const,
      rmConsumedKg: 6420,
      wastageQty: 148,
      labourCost: 48500,
      machineCost: 54200,
      overheadCost: 22000,
      createdAt: '2026-12-15',
    },
    {
      woNumber: 'SKP-WO-2026-00102',
      batchNumber: 'SKP-BAT-2026-00102',
      customer: 'Girnar Namkeen Co., Junagadh',
      soRef: 'SO-2026-849',
      productCode: 'SKP-PRD-00002',
      requiredQty: 85000,
      completedQty: 62000,
      currentStageIndex: 8,
      machineId: 'SKP-MJ-2026-02',
      shift: 'Shift A (06:00 - 14:00)',
      operator: 'Vikram Jadeja',
      supervisor: 'Kiran Parmar',
      status: 'Quality Inspection' as WorkOrderStatus,
      priority: 'High (Urgent)' as const,
      rmConsumedKg: 765,
      wastageQty: 19,
      labourCost: 34000,
      machineCost: 46800,
      overheadCost: 16500,
      createdAt: '2026-12-15',
    },
    {
      woNumber: 'SKP-WO-2026-00103',
      batchNumber: 'SKP-BAT-2026-00103',
      customer: 'Saurashtra Minerals & Fertilizers',
      soRef: 'SO-2026-855',
      productCode: 'SKP-PRD-00003',
      requiredQty: 25000,
      completedQty: 0,
      currentStageIndex: 0,
      machineId: 'SKP-MJ-2026-03',
      shift: 'Shift B (14:00 - 22:00)',
      operator: 'Dipak Gohil',
      supervisor: 'Hitesh Solanki',
      status: 'Material Pending' as WorkOrderStatus,
      priority: 'Normal' as const,
      rmConsumedKg: 0,
      wastageQty: 0,
      labourCost: 12000,
      machineCost: 9200,
      overheadCost: 6500,
      createdAt: '2026-12-16',
    },
    {
      woNumber: 'SKP-WO-2026-00104',
      batchNumber: 'SKP-BAT-2026-00104',
      customer: 'Aarogya Healthcare Formulations',
      soRef: 'SO-2026-862',
      productCode: 'SKP-PRD-00004',
      requiredQty: 40000,
      completedQty: 18500,
      currentStageIndex: 4,
      machineId: 'SKP-MJ-2026-04',
      shift: 'Shift C (22:00 - 06:00)',
      operator: 'Mahesh Rathod',
      supervisor: 'Hitesh Solanki',
      status: 'On Hold' as WorkOrderStatus,
      priority: 'Normal' as const,
      rmConsumedKg: 715,
      wastageQty: 21,
      labourCost: 24500,
      machineCost: 19800,
      overheadCost: 11200,
      createdAt: '2026-12-16',
    },
  ];

  return {
    selectedFy: 'FY 2026-27',
    selectedWoId: 'SKP-WO-2026-00101',
    woSequence: 105,
    finishedGoodsValueInr: 1842500,
    finishedGoodsReadyQty: 26400,
    completedTodayQty: 14850,
    qualityPendingCount: 2,
    rawMaterials: INITIAL_RAW_MATERIALS.map((item) => ({ ...item })),
    machines: INITIAL_MACHINES.map((item) => ({ ...item })),
    workOrders: baseOrders.map((wo) => ({
      ...wo,
      stages: buildInitialStages(wo.productCode, wo.currentStageIndex, wo.requiredQty, wo.completedQty),
    })),
    wastageLogs: [
      {
        id: 'SKP-WST-2026-00041',
        woNumber: 'SKP-WO-2026-00101',
        stageName: 'Material Cutting / Sizing',
        category: 'Cutting Wastage',
        scrapType: 'Reusable Scrap (Granule/Trim Regrind)',
        inputQty: 12000,
        wastageQty: 148,
        ratePerUnit: 42.5,
        loggedAt: '2026-12-15 11:20',
      },
      {
        id: 'SKP-WST-2026-00042',
        woNumber: 'SKP-WO-2026-00102',
        stageName: 'Printing / Branding',
        category: 'Printing Rejection',
        scrapType: 'Non-Reusable Scrap (Contaminated/Rejected)',
        inputQty: 85000,
        wastageQty: 920,
        ratePerUnit: 3.35,
        loggedAt: '2026-12-15 16:45',
      },
      {
        id: 'SKP-WST-2026-00043',
        woNumber: 'SKP-WO-2026-00104',
        stageName: 'Conversion / Processing',
        category: 'Machine-related Rejection',
        scrapType: 'Reusable Scrap (Granule/Trim Regrind)',
        inputQty: 20000,
        wastageQty: 310,
        ratePerUnit: 5.65,
        loggedAt: '2026-12-16 01:15',
      },
    ],
  };
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatNum(num: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(num || 0);
}

export function getStatusStyle(status: WorkOrderStatus): string {
  const map: Record<WorkOrderStatus, string> = {
    Planned: 'bg-slate-100 text-slate-700 border-slate-200',
    'Material Pending': 'bg-amber-50 text-amber-800 border-amber-200',
    'Ready for Production': 'bg-sky-50 text-sky-800 border-sky-200',
    'In Progress': 'bg-blue-50 text-blue-700 border-blue-200',
    'On Hold': 'bg-orange-50 text-orange-800 border-orange-200',
    'Quality Inspection': 'bg-violet-50 text-violet-800 border-violet-200',
    'Rework Required': 'bg-rose-50 text-rose-800 border-rose-200',
    Completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    Closed: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  };
  return map[status] || 'bg-slate-100 text-slate-700 border-slate-200';
}
