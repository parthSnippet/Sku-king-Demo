import {
  AuditLogEntry,
  CustomerOrder,
  ErpPersistentState,
  InventoryTxnType,
  OrderBomSnapshotLine,
  OrderStatus,
  Uom,
} from '../types/erp';
import { getLatestBomForItem, roundByUom } from './lotEngine';
import { round2 } from './costingEngine';
import { TODAY_ISO } from '../data/initialErpData';

export function nowTimestampLabel(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${TODAY_ISO} ${hh}:${mm}`;
}

export function appendAudit(
  state: ErpPersistentState,
  user: string,
  role: string,
  action: string,
  entityType: string,
  entityId: string,
  details: string
): { auditLogs: AuditLogEntry[]; nextAuditSeq: number } {
  const nextAuditSeq = (state.counters.auditSeq || 0) + 1;
  const entry: AuditLogEntry = {
    id: `AUD-${String(nextAuditSeq).padStart(4, '0')}`,
    timestamp: nowTimestampLabel(),
    user: user || 'System',
    role: role || 'Admin',
    action,
    entityType,
    entityId,
    details,
  };
  return {
    auditLogs: [entry, ...(state.auditLogs || []).slice(0, 299)],
    nextAuditSeq,
  };
}

export function buildOrderBomSnapshot(
  productCode: string,
  orderQty: number,
  state: ErpPersistentState
): {
  bomVersionSnapshot: string;
  bomSnapshot: OrderBomSnapshotLine[];
  estimatedMaterialCost: number;
  estimatedLabourCost: number;
  estimatedMachineCost: number;
  estimatedOverheadCost: number;
} {
  const bom = getLatestBomForItem(productCode, state.boms, TODAY_ISO);
  const bomSnapshot: OrderBomSnapshotLine[] = [];
  let estimatedMaterialCost = 0;

  if (bom) {
    for (const line of bom.lines) {
      const child = state.items.find((i) => i.code === line.childItemCode);
      if (!child) continue;
      const totalRequiredQty = roundByUom(
        orderQty * line.qtyPer * (1 + (line.scrapPct || 0) / 100),
        child.uom
      );
      const unitCostSnapshot = child.avgCost || child.unitRate || 0;
      estimatedMaterialCost += totalRequiredQty * unitCostSnapshot;
      bomSnapshot.push({
        childItemCode: child.code,
        itemName: child.name,
        uom: child.uom,
        qtyPer: line.qtyPer,
        scrapPct: line.scrapPct || 0,
        totalRequiredQty,
        unitCostSnapshot,
      });
    }
  }

  const routing = state.routings[productCode] || [];
  let estimatedLabourCost = 0;
  let estimatedMachineCost = 0;

  for (const step of routing) {
    const runHours =
      (orderQty * (step.cycleTimePerPcSec || 0)) / 3600 + (step.setupTimeMin || 0) / 60;
    const workers = Math.max(1, step.manpowerCount || 1);
    const labourRate = step.labourRatePerHr || 180;
    const machine = state.machines.find((m) => m.id === step.workCentre);
    const machineRate = machine ? machine.hourlyCost : 420;
    estimatedLabourCost += runHours * workers * labourRate;
    estimatedMachineCost += runHours * machineRate;
  }

  const estimatedOverheadCost = round2((estimatedLabourCost + estimatedMachineCost) * 0.2);

  return {
    bomVersionSnapshot: bom ? `${bom.bomCode} (${bom.version})` : 'No BOM',
    bomSnapshot,
    estimatedMaterialCost: round2(estimatedMaterialCost),
    estimatedLabourCost: round2(estimatedLabourCost),
    estimatedMachineCost: round2(estimatedMachineCost),
    estimatedOverheadCost,
  };
}

export function applyInventoryTxn(
  state: ErpPersistentState,
  params: {
    type: InventoryTxnType;
    itemCode: string;
    qtyDelta: number; // + adds to stockFree, - subtracts from stockFree
    reserveDelta?: number; // optional adjustment to reservedStock
    unitCost?: number;
    warehouse?: string;
    referenceType: 'Order' | 'WorkOrder' | 'PO' | 'GRN' | 'QC' | 'Packaging' | 'Dispatch' | 'Manual';
    referenceId: string;
    orderId?: string;
    woNumber?: string;
    performedBy: string;
    remarks: string;
    allowNegative?: boolean;
  }
): { ok: true; nextState: ErpPersistentState; txnId: string } | { ok: false; error: string } {
  const item = state.items.find((i) => i.code === params.itemCode);
  if (!item) {
    return { ok: false, error: `Inventory item ${params.itemCode} not found.` };
  }

  const qtyDelta = roundByUom(params.qtyDelta, item.uom as Uom);
  const beforeQty = item.stockFree;
  const afterQty = roundByUom(beforeQty + qtyDelta, item.uom);

  if (!params.allowNegative && afterQty < -0.0001) {
    return {
      ok: false,
      error: `Insufficient stock for ${item.code} (${item.name}). Available: ${beforeQty} ${item.uom}, attempted change: ${qtyDelta} ${item.uom}.`,
    };
  }

  const nextReserve =
    params.reserveDelta !== undefined
      ? Math.max(0, roundByUom((item.reservedStock || 0) + params.reserveDelta, item.uom))
      : item.reservedStock || 0;

  if (nextReserve > Math.max(0, afterQty) && params.reserveDelta && params.reserveDelta > 0) {
    return {
      ok: false,
      error: `Cannot reserve more than available stock (${afterQty} ${item.uom}) for ${item.code}.`,
    };
  }

  const effectiveUnitCost = params.unitCost ?? item.avgCost ?? item.unitRate ?? 0;
  const nextInvTxnSeq = (state.counters.invTxnSeq || 0) + 1;
  const txnId = `INV-TXN-${String(nextInvTxnSeq).padStart(4, '0')}`;

  // Update weighted average cost on positive stock-in with a positive unit cost
  let nextAvgCost = item.avgCost ?? item.unitRate;
  if (qtyDelta > 0 && effectiveUnitCost > 0 && beforeQty + qtyDelta > 0) {
    nextAvgCost = round2(
      (beforeQty * (item.avgCost ?? item.unitRate) + qtyDelta * effectiveUnitCost) /
        (beforeQty + qtyDelta)
    );
  }

  const updatedItems = state.items.map((it) =>
    it.code === item.code
      ? {
          ...it,
          stockFree: Math.max(0, afterQty),
          reservedStock: nextReserve,
          avgCost: nextAvgCost,
          warehouse: params.warehouse && params.type === 'Stock Transfer' ? params.warehouse : it.warehouse,
        }
      : it
  );

  const txn = {
    id: txnId,
    txnDate: TODAY_ISO,
    timestamp: nowTimestampLabel(),
    type: params.type,
    itemCode: item.code,
    uom: item.uom,
    qtyChange: qtyDelta,
    beforeQty,
    afterQty: Math.max(0, afterQty),
    unitCost: effectiveUnitCost,
    totalValue: round2(Math.abs(qtyDelta) * effectiveUnitCost),
    warehouse: params.warehouse || item.warehouse,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    orderId: params.orderId,
    woNumber: params.woNumber,
    performedBy: params.performedBy,
    remarks: params.remarks,
  };

  return {
    ok: true,
    txnId,
    nextState: {
      ...state,
      counters: {
        ...state.counters,
        invTxnSeq: nextInvTxnSeq,
      },
      items: updatedItems,
      inventoryTransactions: [txn, ...(state.inventoryTransactions || [])],
    },
  };
}

export function canDeleteInventoryItem(itemCode: string, state: ErpPersistentState): { ok: boolean; reason?: string } {
  const hasTxn = (state.inventoryTransactions || []).some((t) => t.itemCode === itemCode);
  const hasIssue = state.materialIssues.some((m) => m.itemCode === itemCode);
  const hasLot = state.jobLots.some((l) => l.itemCode === itemCode);
  const inOrder = (state.customerOrders || []).some(
    (o) => o.productCode === itemCode || o.bomSnapshot.some((b) => b.childItemCode === itemCode)
  );
  if (hasTxn || hasIssue || hasLot || inOrder) {
    return {
      ok: false,
      reason: `Cannot delete ${itemCode}: historical transactions or orders reference this item.`,
    };
  }
  return { ok: true };
}

export function canDeleteCustomerOrder(order: CustomerOrder, state: ErpPersistentState): { ok: boolean; reason?: string } {
  const lockedStatuses: OrderStatus[] = [
    'Production In Progress',
    'Quality Inspection',
    'Rework Required',
    'Production Completed',
    'Packaging',
    'Ready for Dispatch',
    'Dispatched',
    'Delivered',
    'Closed',
  ];
  if (lockedStatuses.includes(order.status)) {
    return {
      ok: false,
      reason: `Cannot delete ${order.orderId} in "${order.status}" status. Cancel or reverse transactions instead.`,
    };
  }
  const hasLinkedWo = order.linkedWoNumbers.length > 0;
  const hasExp = (state.orderExpenses || []).some((e) => e.orderId === order.orderId);
  const hasDispatch = (state.dispatchRecords || []).some((d) => d.orderId === order.orderId);
  if (hasLinkedWo || hasExp || hasDispatch) {
    return {
      ok: false,
      reason: `Cannot delete ${order.orderId}: it has linked production or financial history.`,
    };
  }
  return { ok: true };
}
