export type UserRole = 'Admin' | 'Supervisor' | 'Operator';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  shift: string;
  createdAt: string;
  isPrimaryAdmin: boolean;
}

export type ErpTab = 'dashboard' | 'mes' | 'materials' | 'machines-costing' | 'access';

export type WorkOrderStatus =
  | 'Planned'
  | 'Material Pending'
  | 'Ready for Production'
  | 'In Progress'
  | 'On Hold'
  | 'Quality Inspection'
  | 'Rework Required'
  | 'Completed'
  | 'Closed';

export type MachineStatus = 'Running' | 'Idle' | 'Maintenance';

export type StageStatus = 'Pending' | 'In Progress' | 'Completed' | 'Skipped';

export interface StageDefinition {
  id: number;
  name: string;
  short: string;
  description: string;
}

export interface ProductMaster {
  code: string;
  name: string;
  bomCode: string;
  unitPrice: number;
  stdCost: number;
  stdMatKgPerUnit: number;
  rmCode: string;
  activeStages: number[];
}

export interface RawMaterial {
  code: string;
  name: string;
  spec: string;
  supplier: string;
  stockKg: number;
  minStockKg: number;
  ratePerKg: number;
  warehouse: string;
}

export interface Machine {
  id: string;
  name: string;
  category: string;
  speed: string;
  utilization: number;
  status: MachineStatus;
  downtimeHrs: number;
  powerKw: number;
  hourlyCost: number;
  nextMaintenance: string;
}

export interface WorkOrderStage extends StageDefinition {
  applicable: boolean;
  status: StageStatus;
  inQty: number;
  outQty: number;
  rejQty: number;
  wasteQty: number;
  approved: boolean;
  peCode: string;
  remarks?: string;
}

export interface WorkOrder {
  woNumber: string;
  batchNumber: string;
  customer: string;
  soRef: string;
  productCode: string;
  requiredQty: number;
  completedQty: number;
  currentStageIndex: number;
  machineId: string;
  shift: string;
  operator: string;
  supervisor: string;
  status: WorkOrderStatus;
  priority: 'High (Urgent)' | 'Normal' | 'Low';
  rmConsumedKg: number;
  wastageQty: number;
  labourCost: number;
  machineCost: number;
  overheadCost: number;
  createdAt: string;
  stages: WorkOrderStage[];
}

export interface WastageLog {
  id: string;
  woNumber: string;
  stageName: string;
  category: string;
  scrapType: string;
  inputQty: number;
  wastageQty: number;
  ratePerUnit: number;
  loggedAt: string;
}

export interface FinancialYearRecord {
  fy: string;
  totalOrders: number;
  productionVolume: string;
  rmCost: number;
  wastagePct: number;
  machineUtil: number;
  grossMarginPct: number;
  netProfit: number;
}

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'warn' | 'info';
}

export interface ErpPersistentState {
  selectedFy: string;
  selectedWoId: string;
  woSequence: number;
  finishedGoodsValueInr: number;
  finishedGoodsReadyQty: number;
  completedTodayQty: number;
  qualityPendingCount: number;
  rawMaterials: RawMaterial[];
  machines: Machine[];
  workOrders: WorkOrder[];
  wastageLogs: WastageLog[];
}
