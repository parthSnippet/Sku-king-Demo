export type UserRole =
  | 'Super Admin'
  | 'Admin'
  | 'Order Manager'
  | 'Purchase Manager'
  | 'Inventory Manager'
  | 'Production Manager'
  | 'Production Supervisor'
  | 'Supervisor'
  | 'Quality Inspector'
  | 'Accountant'
  | 'Dispatch Manager'
  | 'Operator';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  shift: string;
  createdAt: string;
  isPrimaryAdmin: boolean;
}

export type ErpTab =
  | 'dashboard'
  | 'orders'
  | 'estimation'
  | 'mes'
  | 'products'
  | 'materials'
  | 'procurement'
  | 'workforce'
  | 'machines-costing'
  | 'reports'
  | 'access';

export type Uom = 'pcs' | 'kg';

export type ItemType = 'finished' | 'part' | 'raw';

export type InventoryCategory =
  | 'Raw Materials'
  | 'Components'
  | 'Work In Progress (WIP)'
  | 'Semi-Finished Goods'
  | 'Finished Goods'
  | 'Packaging Materials'
  | 'Consumables'
  | 'Rejected Materials'
  | 'Scrap';

export type MakeOrBuy = 'make' | 'buy';

export interface ItemMaster {
  code: string;
  name: string;
  uom: Uom;
  type: ItemType;
  category?: InventoryCategory;
  makeOrBuy: MakeOrBuy;
  unitRate: number;
  avgCost?: number;
  sellingPrice: number;
  openingStock?: number;
  stockFree: number;
  reservedStock?: number;
  minStock: number;
  reorderLevel?: number;
  warehouse: string;
  storageLocation?: string;
  batchNumber?: string;
  expiryDate?: string;
  supplier: string;
  leadTimeDays?: number;
  spec: string;
  description?: string;
  imageUrl?: string; // small data URL
  status?: 'Active' | 'Inactive'; // missing = Active
  dataSource: 'seeded' | 'user';
}

export interface OperationDef {
  opCode: string;
  name: string;
  short: string;
  description: string;
  defaultWorkCentre: string;
  defaultManpower?: number;
  defaultManpowerRole?: string;
}

export interface RoutingStep {
  seqNo: number;
  opCode: string;
  opName: string;
  workCentre: string;
  cycleTimePerPcSec: number;
  setupTimeMin: number;
  manpowerCount?: number;
  manpowerRole?: string;
  labourRatePerHr?: number;
  isOutsourced: boolean;
  parallelWithPrev?: boolean; // planned to run together with the previous step instead of after it
  productCode?: string; // set on order snapshots that hold more than one product
}

export interface BomLine {
  id: string;
  childItemCode: string;
  qtyPer: number;
  scrapPct: number;
  recoverablePct?: number; // share of the wastage that can be recovered as scrap
  alternativeItemCodes?: string[];
  rounding?: QtyRounding;
}

export type QtyRounding = 'Up' | 'Nearest' | 'None';
export type BomStatus = 'Draft' | 'Approved' | 'Obsolete';

export interface BomMaster {
  bomCode: string;
  parentItemCode: string;
  version: string;
  variant?: string;
  effectiveFrom: string; // yyyy-mm-dd
  effectiveTo?: string;
  status?: BomStatus; // missing = Approved (legacy records)
  approvedBy?: string;
  approvedAt?: string;
  revisionNote?: string;
  lines: BomLine[];
  requiredSkills?: string;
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
  manpowerActual?: number;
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
  | 'Closed'
  | 'Cancelled';

export interface WorkOrderPartRequirement {
  itemCode: string;
  uom: Uom;
  requiredQty: number;
}

export interface WorkOrder {
  woNumber: string;
  batchNumber: string;
  fy: string;
  orderId?: string;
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
  capacity?: string;
  utilization: number;
  status: MachineStatus;
  downtimeHrs: number;
  powerKw: number;
  hourlyCost: number;
  maintenanceCostTotal?: number;
  depreciationPerHr?: number;
  nextMaintenance: string; // yyyy-mm-dd
}

export interface MaterialIssueLog {
  id: string;
  woNumber: string;
  orderId?: string;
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
  kind?: 'Issue' | 'Return'; // missing = legacy combined entry
  reason?: string;
  responsibleEmployee?: string;
  loggedAt: string; // yyyy-mm-dd
}

export interface WastageLog {
  id: string;
  woNumber: string;
  orderId?: string;
  fy: string;
  itemCode: string;
  uom: Uom;
  stageName: string;
  category: string;
  scrapType: string;
  inputQty: number;
  wastageQty: number;
  ratePerUnit: number; // Strictly in INR per matching UOM
  scrapRecoveryValue?: number;
  recoverableQty?: number;
  usageId?: string;
  loggedAt: string; // yyyy-mm-dd
}

// === NEW END-TO-END MANUFACTURING ERP MODULES ===

export interface Customer {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  gstNo?: string;
  billingAddress?: string;
  shippingAddress?: string;
  paymentTerms?: string;
  customerType?: string;
  notes?: string;
  documents?: OrderDocument[];
  status?: 'Active' | 'Inactive';
}

export type WastageReason =
  | 'Cutting Loss'
  | 'Machining Loss'
  | 'Material Defect'
  | 'Operator Error'
  | 'Rejection'
  | 'Handling Damage'
  | 'Other';

/** Net usage + wastage of material that is already issued to the shop floor. */
export interface MaterialUsageLog {
  id: string;
  date: string;
  orderId?: string;
  woNumber: string;
  itemCode: string;
  uom: Uom;
  usedQty: number;
  wastageQty: number;
  reason?: WastageReason;
  recoverableQty: number;
  scrapValue: number;
  unitRate: number;
  opCode?: string;
  remarks: string;
  loggedBy: string;
  reversalOf?: string;
  reversed?: boolean;
}

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  leadTimeDays: number;
}

export type OrderStatus =
  | 'New Order'
  | 'Under Estimation'
  | 'Estimation Completed'
  | 'Awaiting Approval'
  | 'Approved'
  | 'Rejected'
  | 'Production Scheduled'
  | 'Production In Progress'
  | 'Production Completed'
  | 'Quality Inspection'
  | 'Packaging'
  | 'Ready for Dispatch'
  | 'Dispatched'
  | 'Delivered'
  | 'Closed'
  | 'Cancelled';

/** Statuses used before schema v4. Only kept so old history stays readable. */
export type LegacyOrderStatus =
  | 'Draft'
  | 'Confirmed'
  | 'Planning'
  | 'Material Procurement'
  | 'Material Ready'
  | 'Rework Required';

export interface OrderStatusEvent {
  id: string;
  status: OrderStatus | LegacyOrderStatus;
  changedBy: string;
  timestamp: string;
  remarks: string;
}

export interface OrderBomSnapshotLine {
  parentCode?: string;
  childItemCode: string;
  itemName: string;
  uom: Uom;
  qtyPer: number;
  scrapPct: number;
  recoverablePct?: number;
  rounding?: QtyRounding;
  totalRequiredQty: number;
  unitCostSnapshot: number;
}

export interface OrderPayment {
  id: string;
  date: string;
  amount: number;
  method: string;
  reference: string;
  type: 'Advance' | 'Partial' | 'Final' | 'Refund';
  reversalOf?: string;
  reversed?: boolean;
}

export interface OrderDocument {
  id: string;
  name: string;
  category: string;
  uploadedBy: string;
  uploadedAt: string;
  notes: string;
  dataUrl?: string; // small files only (see MAX_ATTACHMENT_BYTES)
  fileSize?: number;
}

export interface OrderLineItem {
  productCode: string;
  productName: string;
  uom: Uom;
  qty: number;
  unitPrice: number;
  spec: string;
  bomCode?: string; // chosen BOM variant; missing = the version in force
}

export interface CustomerOrder {
  orderId: string;
  fy: string;
  customerId: string;
  customerName: string;
  customerContact: string;
  customerAddress: string;
  orderDate: string;
  expectedDeliveryDate: string;
  productCode: string;
  productName: string;
  productSpec: string;
  uom: Uom;
  orderQty: number;
  unitSellingPrice: number;
  discountAmount: number;
  salesReturnAmount: number;
  orderValue: number; // orderQty * unitSellingPrice
  advancePayment: number;
  paymentTerms: string;
  priority: 'High (Urgent)' | 'Normal' | 'Low';
  specialInstructions: string;
  status: OrderStatus;
  bomVersionSnapshot: string;
  bomSnapshot: OrderBomSnapshotLine[];
  routingSnapshot: RoutingStep[];
  estimatedMaterialCost: number;
  estimatedLabourCost: number;
  estimatedMachineCost: number;
  estimatedOverheadCost: number;
  lineItems?: OrderLineItem[]; // missing = single product (legacy)
  fgReserved?: Record<string, number>; // finished goods held for this order
  shortClosedQty?: Record<string, number>; // quantity the customer agreed not to receive
  shortCloseReason?: string;
  inspectedOutsideLots?: Record<string, number>; // inspected in the old app without a finished lot behind them
  inspectedLineScrap?: Record<string, number>; // how many of those were scrapped on the line
  linkedWoNumbers: string[];
  statusHistory: OrderStatusEvent[];
  payments: OrderPayment[];
  documents: OrderDocument[];
  createdBy: string;
  createdAt: string;
}

export type InventoryTxnType =
  | 'Opening Balance'
  | 'Stock In'
  | 'Stock Out'
  | 'Stock Adjustment'
  | 'Stock Transfer'
  | 'Stock Reservation'
  | 'Stock Release'
  | 'Purchase Receipt'
  | 'Material Issue'
  | 'Material Return'
  | 'Production Receipt (FG)'
  | 'Dispatch Deduction'
  | 'Scrap Entry'
  | 'Reconciliation';

export interface InventoryTransaction {
  id: string;
  txnDate: string;
  timestamp: string;
  type: InventoryTxnType;
  itemCode: string;
  uom: Uom;
  qtyChange: number; // + for in, - for out
  reserveChange?: number;
  reversalOf?: string;
  beforeQty: number;
  afterQty: number;
  unitCost: number;
  totalValue: number;
  warehouse: string;
  referenceType: 'Order' | 'WorkOrder' | 'PO' | 'GRN' | 'QC' | 'Packaging' | 'Dispatch' | 'Manual';
  referenceId: string;
  orderId?: string;
  woNumber?: string;
  performedBy: string;
  remarks: string;
}

export interface PurchaseRequisition {
  id: string;
  createdAt: string;
  orderId?: string;
  itemCode: string;
  uom: Uom;
  requestedQty: number;
  estimatedUnitCost: number;
  status: 'Open' | 'Converted to PO' | 'Cancelled';
  requestedBy: string;
  remarks: string;
}

export interface PurchaseOrderItem {
  itemCode: string;
  uom: Uom;
  orderedQty: number;
  receivedQty: number;
  rejectedQty: number;
  unitPrice: number;
}

export interface PurchaseOrder {
  poId: string;
  supplierId: string;
  supplierName: string;
  orderId?: string; // Optional linked customer order
  orderDate: string;
  expectedDelivery: string;
  items: PurchaseOrderItem[];
  subtotal: number;
  taxAmount: number;
  freightCost: number;
  otherExpense: number;
  totalAmount: number;
  invoiceNo: string;
  paymentStatus: 'Unpaid' | 'Partial' | 'Paid';
  status: 'Draft' | 'Ordered' | 'Partially Received' | 'Received' | 'Cancelled';
  createdBy: string;
  remarks: string;
}

export interface GoodsReceipt {
  grnId: string;
  poId: string;
  orderId?: string;
  receiptDate: string;
  itemCode: string;
  uom: Uom;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  effectiveUnitCost: number;
  receivedBy: string;
  remarks: string;
}

export interface Employee {
  id: string;
  name: string;
  designation: string;
  department: string;
  skills: string;
  hourlyRate: number;
  shift: string;
  status: 'Active' | 'On Leave' | 'Inactive';
}

export interface LabourEntry {
  id: string;
  date: string;
  orderId?: string;
  woNumber: string;
  operationCode: string;
  employeeId: string;
  employeeName: string;
  shift: string;
  regularHours: number;
  overtimeHours: number;
  hourlyRate: number;
  totalCost: number;
  completedQty: number;
  remarks: string;
  loggedBy: string;
  reversalOf?: string;
  reversed?: boolean;
}

export interface MachineUsageLog {
  id: string;
  date: string;
  orderId?: string;
  woNumber: string;
  machineId: string;
  machineName: string;
  startTime: string;
  endTime: string;
  actualHours: number;
  downtimeHours: number;
  energyKwh: number;
  hourlyRate: number;
  operatingCost: number;
  maintenanceCost: number;
  energyCost?: number;
  operationCode?: string;
  remarks: string;
  loggedBy: string;
  reversalOf?: string;
  reversed?: boolean;
}

export type ExpenseCategory =
  | 'Production Overhead'
  | 'Electricity'
  | 'Maintenance'
  | 'Outsourced Processing'
  | 'Tooling'
  | 'Consumables'
  | 'Procurement & Logistics'
  | 'Packaging'
  | 'Delivery'
  | 'Other';

export interface OrderExpense {
  id: string;
  orderId: string;
  woNumber?: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  date: string;
  vendorOrEmployee: string;
  paymentStatus: 'Pending' | 'Paid';
  documentRef: string;
  recordedBy: string;
  reversalOf?: string;
  reversed?: boolean;
}

export interface QualityCheckParam {
  parameter: string;
  specification: string;
  actual: string;
  passed: boolean;
}

export interface QcTemplateParam {
  parameter: string;
  specification: string;
  min?: number;
  max?: number;
  unit?: string;
}

export interface QcTemplate {
  id: string;
  name: string;
  productCode: string; // '*' = any product
  params: QcTemplateParam[];
}

export interface QualityInspection {
  id: string;
  date: string;
  orderId: string;
  woNumber: string;
  itemCode: string;
  uom: Uom;
  inspectedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  reworkQty: number;
  defectCategory: string;
  status: 'Approved' | 'Conditionally Approved' | 'Rejected' | 'Rework Required' | 'On Hold';
  source?: 'Production' | 'Rework';
  batchNo?: string;
  fgUnitCost?: number;
  releasedBy?: string;
  releaseRemarks?: string;
  reversalOf?: string;
  reversed?: boolean;
  inspector: string;
  remarks: string;
  checklist: QualityCheckParam[];
  postedToFg: boolean;
}

export interface PackagingRecord {
  id: string;
  date: string;
  orderId: string;
  batchNo: string;
  itemCode: string;
  packedQty: number;
  packagingItemCode?: string;
  packagingQtyUsed: number;
  packagingMaterialCost: number;
  packagingLabourCost: number;
  totalPackagingCost: number;
  responsibleEmployee: string;
  remarks: string;
  reversalOf?: string;
  reversed?: boolean;
}

export interface DeliveryEvent {
  id: string;
  date: string;
  qty: number;
  acknowledgement: string;
  podRef: string;
  recordedBy: string;
}

export interface DispatchRecord {
  dispatchId: string;
  orderId: string;
  dispatchDate: string;
  itemCode: string;
  quantity: number;
  transportCompany: string;
  vehicleNumber: string;
  shippingCost: number;
  deliveryExpense: number;
  invoiceNo: string;
  trackingNo: string;
  status: 'Dispatched' | 'In Transit' | 'Partially Delivered' | 'Delivered' | 'Cancelled';
  deliveries?: DeliveryEvent[];
  deliveryDate?: string;
  deliveredQty: number;
  acknowledgement?: string;
  podRef?: string;
  dispatchedBy: string;
  remarks: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  user: string;
  role: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
}

// === PRE-PRODUCTION ESTIMATION ===

export type AllocationMethod =
  | 'Per Unit'
  | 'Per Batch'
  | 'Per Machine Hour'
  | 'Per Labour Hour'
  | 'Fixed per Order'
  | '% of Material Cost';

export type AdditionalCostCategory =
  | 'Electricity'
  | 'Consumables'
  | 'Maintenance'
  | 'Tooling'
  | 'Outsourced Processing'
  | 'Factory Overhead'
  | 'Packaging'
  | 'Transportation'
  | 'Loading & Unloading'
  | 'Other';

export interface EstimateMaterialLine {
  parentCode?: string;
  childItemCode: string;
  itemName: string;
  uom: Uom;
  qtyPer: number;
  netRequiredQty: number;
  bomWastagePct?: number; // standard % from the BOM
  plannedWastagePct: number;
  wastageChangeReason?: string;
  recoverablePct?: number;
  rounding?: QtyRounding;
  substituteFor?: string;
  plannedWastageQty: number;
  plannedIssueQty: number;
  unitCost: number;
  estimatedMaterialCost: number;
  estimatedWastageCost: number;
}

export interface EstimateLabourLine {
  parentCode?: string;
  opSeq: number;
  opCode: string;
  opName: string;
  employees: number;
  estimatedHours: number;
  overtimeHours: number;
  hourlyRate: number;
  shift: string;
  skill?: string;
  plannedCost: number;
}

export interface EstimateMachineLine {
  parentCode?: string;
  opSeq: number;
  opCode: string;
  opName: string;
  machineId: string;
  machineName: string;
  plannedHours: number;
  setupMinutes: number;
  downtimeHours: number;
  hourlyCost: number;
  energyKwh: number;
  parallelWithPrev: boolean;
  plannedCost: number;
}

export interface EstimateAdditionalCostLine {
  id: string;
  category: AdditionalCostCategory;
  label: string;
  isDirect: boolean;
  allocationMethod: AllocationMethod;
  rate: number;
  totalCost: number;
}

export interface EstimateApprovalChecklist {
  orderConfirmed: boolean;
  bomVerified: boolean;
  materialsCalculated: boolean;
  availabilityChecked: boolean;
  wastageApproved: boolean;
  labourEstimated: boolean;
  machinesAllocated: boolean;
  timelineConfirmed: boolean;
  costReviewed: boolean;
  profitReviewed: boolean;
}

export interface EstimateRevision {
  revNo: number;
  timestamp: string;
  updatedBy: string;
  reason: string;
  prevTotalCost: number;
  newTotalCost: number;
  prevExpectedProfit: number;
  newExpectedProfit: number;
}

export interface MachineBooking {
  opSeq: number;
  opName: string;
  machineId: string;
  start: string; // yyyy-mm-ddThh:mm local
  end: string;
}

export interface ApprovedPlanSnapshot {
  version: number;
  approvedBy: string;
  approvedAt: string;
  bomVersion: string;
  totalCost: number;
  expectedProfit: number;
  completionDate: string;
  materials: EstimateMaterialLine[];
  labour: EstimateLabourLine[];
  machines: EstimateMachineLine[];
  additionalCosts: EstimateAdditionalCostLine[];
}

export type EstimateStatus = 'Draft' | 'Estimation Completed' | 'Awaiting Approval' | 'Approved' | 'Rejected';

export interface OrderEstimate {
  orderId: string;
  version: number;
  status: EstimateStatus;
  startDate: string;
  completionDate: string;
  workingDays: number;
  hoursPerShift: number;
  shiftsPerDay: number;
  materials: EstimateMaterialLine[];
  labour: EstimateLabourLine[];
  machines: EstimateMachineLine[];
  additionalCosts: EstimateAdditionalCostLine[];
  checklist: EstimateApprovalChecklist;
  reservationsApplied: boolean;
  reservedMap?: Record<string, number>;
  schedule?: MachineBooking[];
  approvedBy?: string;
  approvedAt?: string;
  rejectedReason?: string;
  approvedPlans?: ApprovedPlanSnapshot[];
  revisions: EstimateRevision[];
  updatedAt: string;
}

export interface ErpCounters {
  woSeq: number;
  lotSeq: number;
  txnSeq: number;
  wastageSeq: number;
  issueSeq: number;
  itemSeq: number;
  bomSeq: number;
  orderSeq?: number;
  customerSeq?: number;
  supplierSeq?: number;
  invTxnSeq?: number;
  prSeq?: number;
  poSeq?: number;
  grnSeq?: number;
  empSeq?: number;
  labourSeq?: number;
  machLogSeq?: number;
  expSeq?: number;
  qcSeq?: number;
  packSeq?: number;
  dispSeq?: number;
  auditSeq?: number;
  usageSeq?: number;
}

export interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'warn' | 'info' | 'error';
  /** What has to be done after the saved entry. Without `open` it is the work of another role. */
  next?: { title: string; who: string; open?: () => void };
}

export interface ErpPersistentState {
  schemaVersion?: number;
  fanDemoAdded?: boolean;
  selectedFy: string;
  selectedWoId: string;
  selectedMaterialWoId: string;
  selectedOrderId?: string;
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
  // New integrated end-to-end ERP collections
  customers: Customer[];
  suppliers: Supplier[];
  customerOrders: CustomerOrder[];
  inventoryTransactions: InventoryTransaction[];
  purchaseRequisitions: PurchaseRequisition[];
  purchaseOrders: PurchaseOrder[];
  goodsReceipts: GoodsReceipt[];
  employees: Employee[];
  labourEntries: LabourEntry[];
  machineUsageLogs: MachineUsageLog[];
  orderExpenses: OrderExpense[];
  qualityInspections: QualityInspection[];
  packagingRecords: PackagingRecord[];
  dispatchRecords: DispatchRecord[];
  auditLogs: AuditLogEntry[];
  orderEstimates: OrderEstimate[];
  materialUsageLogs: MaterialUsageLog[];
  qcTemplates: QcTemplate[];
}
