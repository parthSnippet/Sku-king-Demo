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

export type MesSubTab = 'wip-matrix' | 'item-master' | 'bom-master' | 'routing-ops';

export type Uom = 'pcs' | 'kg';

export type ItemType = 'finished' | 'part' | 'raw';

export type MakeOrBuy = 'make' | 'buy';

export interface ItemMaster {
  code: string;
  name: string;
  uom: Uom;
  type: ItemType;
  makeOrBuy: MakeOrBuy;
  unitRate: number;
  sellingPrice: number;
  stockFree: number;
  minStock: number;
  warehouse: string;
  supplier: string;
  spec: string;
  dataSource: 'seeded' | 'user';
}

export interface OperationDef {
  opCode: string;
  name: string;
  short: string;
  description: string;
  defaultWorkCentre: string;
}

export interface RoutingStep {
  seqNo: number;
  opCode: string;
  opName: string;
  workCentre: string;
  cycleTimePerPcSec: number;
  setupTimeMin: number;
  isOutsourced: boolean;
}

export interface BomLine {
  id: string;
  childItemCode: string;
  qtyPer: number;
  scrapPct: number;
}

export interface BomMaster {
  bomCode: string;
  parentItemCode: string;
  version: string;
  effectiveFrom: string; // yyyy-mm-dd
  lines: BomLine[];
}

export type LotStatus = 'Free' | 'WIP' | 'Rework' | 'Scrap' | 'Delivered';

export interface JobLot {
  lotId: string;
  woNo: string;
  itemCode: string;
  uom: Uom;
  initialQty: number;
  parentLotId: string | null;
  currentOpSeq: number; // 0 = Free/Ready, >0 = operation seqNo, 9999 = Delivered/Cleared Final Op
  status: LotStatus;
  scrapQty: number;
  deliveredQty: number;
  returnedQty: number;
  dataSource: 'seeded' | 'user';
}

export interface LotTransaction {
  txnId: string;
  peCode: string;
  woNo: string;
  lotId: string;
  childLotId: string | null;
  itemCode: string;
  uom: Uom;
  fromOp: number;
  toOp: number;
  qtyMoved: number;
  qtyOk: number;
  qtyRejected: number;
  qtyRework: number;
  actualCycleSec: number;
  actualSetupMin: number;
  txnDate: string; // yyyy-mm-dd
  workCentre: string;
  operator: string;
  approvedBy: string;
  remarks: string;
}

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

export interface WorkOrderPartRequirement {
  itemCode: string;
  uom: Uom;
  requiredQty: number;
}

export interface WorkOrder {
  woNumber: string;
  batchNumber: string;
  fy: string;
  customer: string;
  soRef: string;
  productCode: string;
  uom: Uom;
  requiredQty: number;
  parts: WorkOrderPartRequirement[];
  routing: RoutingStep[];
  machineId: string;
  shift: string;
  operator: string;
  supervisor: string;
  status: WorkOrderStatus;
  priority: 'High (Urgent)' | 'Normal' | 'Low';
  labourCost: number;
  machineCost: number;
  overheadCost: number;
  createdAt: string; // yyyy-mm-dd
  closedAt?: string;
  approvedBy?: string;
  dataSource: 'seeded' | 'user';
}

export type MachineStatus = 'Running' | 'Idle' | 'Maintenance';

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
  nextMaintenance: string; // yyyy-mm-dd
}

export interface MaterialIssueLog {
  id: string;
  woNumber: string;
  fy: string;
  itemCode: string;
  uom: Uom;
  stdBomQty: number;
  openingIssued: number;
  additionalIssued: number;
  returnedQty: number;
  consumedQty: number;
  wastageQty: number;
  unitRate: number;
  scrapType: string;
  loggedAt: string; // yyyy-mm-dd
}

export interface WastageLog {
  id: string;
  woNumber: string;
  fy: string;
  itemCode: string;
  uom: Uom;
  stageName: string;
  category: string;
  scrapType: string;
  inputQty: number;
  wastageQty: number;
  ratePerUnit: number; // Strictly in INR per matching UOM
  loggedAt: string; // yyyy-mm-dd
}

export interface ErpCounters {
  woSeq: number;
  lotSeq: number;
  txnSeq: number;
  wastageSeq: number;
  issueSeq: number;
  itemSeq: number;
  bomSeq: number;
}

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'warn' | 'info' | 'error';
}

export interface ErpPersistentState {
  selectedFy: string;
  selectedWoId: string;
  selectedMaterialWoId: string;
  counters: ErpCounters;
  operations: OperationDef[];
  items: ItemMaster[];
  boms: BomMaster[];
  routings: Record<string, RoutingStep[]>;
  machines: Machine[];
  workOrders: WorkOrder[];
  jobLots: JobLot[];
  lotTransactions: LotTransaction[];
  materialIssues: MaterialIssueLog[];
  wastageLogs: WastageLog[];
}
