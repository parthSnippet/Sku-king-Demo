import {
  AuditLogEntry,
  CustomerOrder,
  ErpPersistentState,
  InventoryTxnType,
  OrderBomSnapshotLine,
  RoutingStep,
  Uom,
} from '../types/erp';
import { getBomsInForce, getLatestBomForItem, roundByUom } from './lotEngine';
import { round2 } from './costingEngine';
import { roundRequirement } from './orderProgress';
import { TODAY_ISO } from './today';

export function nowTimestampLabel(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${TODAY_ISO} ${hh}:${mm}`;
}

/** Browser storage is limited, so the oldest audit rows drop off after this many. */
const MAX_AUDIT_ROWS = 5000;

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
    auditLogs: [entry, ...(state.auditLogs || []).slice(0, MAX_AUDIT_ROWS - 1)],
    nextAuditSeq,
  };
}

/** BOM and routing copy for one or more products, taken when the order is created or re-planned. */
export function buildOrderBomSnapshot(
  lines: Array<{ productCode: string; qty: number; bomCode?: string }>,
  state: ErpPersistentState
): {
  bomVersionSnapshot: string;
  bomSnapshot: OrderBomSnapshotLine[];
  routingSnapshot: RoutingStep[];
} {
  const bomSnapshot: OrderBomSnapshotLine[] = [];
  const routingSnapshot: RoutingStep[] = [];
  const versions: string[] = [];
  for (const { productCode, qty, bomCode } of lines) {
    const bom =
      getBomsInForce(productCode, state.boms).find((b) => b.bomCode === bomCode) || getLatestBomForItem(productCode, state.boms, TODAY_ISO);
    versions.push(bom ? `${bom.bomCode} (${bom.version})` : `No approved BOM for ${productCode}`);
    for (const line of bom?.lines || []) {
      const child = state.items.find((i) => i.code === line.childItemCode);
      if (!child) continue;
      const net = roundRequirement(qty * line.qtyPer, child.uom, line.rounding);
      const waste = roundRequirement((net * (line.scrapPct || 0)) / 100, child.uom, line.rounding);
      bomSnapshot.push({
        parentCode: productCode,
        childItemCode: child.code,
        itemName: child.name,
        uom: child.uom,
        qtyPer: line.qtyPer,
        scrapPct: line.scrapPct || 0,
        recoverablePct: line.recoverablePct || 0,
        rounding: line.rounding,
        totalRequiredQty: roundByUom(net + waste, child.uom),
        unitCostSnapshot: child.avgCost || child.unitRate || 0,
      });
    }
    for (const step of state.routings[productCode] || []) routingSnapshot.push({ ...step, productCode });
  }
  return { bomVersionSnapshot: versions.join(' + '), bomSnapshot, routingSnapshot };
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
    reversalOf?: string;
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

  const beforeReserve = item.reservedStock || 0;
  const nextReserve = Math.max(0, roundByUom(beforeReserve + (params.reserveDelta || 0), item.uom));

  // Physical stock may never drop below what is promised to orders. A mismatch that already
  // existed does not block a transaction that leaves it no worse.
  const freeAfter = afterQty - nextReserve;
  if (freeAfter < -0.0005 && freeAfter < beforeQty - beforeReserve - 0.0005) {
    const free = roundByUom(Math.max(0, beforeQty - beforeReserve), item.uom);
    return {
      ok: false,
      error: `Not enough free stock of ${item.code} (${item.name}): ${beforeQty} ${item.uom} in store, ${beforeReserve} reserved for orders, ${free} free.`,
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
    reserveChange: roundByUom(nextReserve - beforeReserve, item.uom),
    reversalOf: params.reversalOf,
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
    (o) =>
      o.productCode === itemCode ||
      (o.lineItems || []).some((l) => l.productCode === itemCode) || o.bomSnapshot.some((b) => b.childItemCode === itemCode)
  );
  const inBom = state.boms.some(
    (b) => b.parentItemCode === itemCode || b.lines.some((l) => l.childItemCode === itemCode)
  );
  if (inBom) {
    return { ok: false, reason: `Cannot delete ${itemCode}: it is used in a BOM.` };
  }
  if (hasTxn || hasIssue || hasLot || inOrder) {
    return {
      ok: false,
      reason: `Cannot delete ${itemCode}: historical transactions or orders reference this item.`,
    };
  }
  return { ok: true };
}

export function canDeleteCustomerOrder(order: CustomerOrder, state: ErpPersistentState): { ok: boolean; reason?: string } {
  const id = order.orderId;
  const est = (state.orderEstimates || []).find((e) => e.orderId === id);
  const hasHistory =
    order.linkedWoNumbers.length > 0 ||
    order.payments.length > 0 ||
    (est?.approvedPlans?.length || 0) > 0 ||
    [
      state.inventoryTransactions,
      state.workOrders,
      state.orderExpenses,
      state.dispatchRecords,
      state.purchaseOrders,
      state.purchaseRequisitions,
    ].some((rows) => (rows || []).some((r: { orderId?: string }) => r.orderId === id));
  if (hasHistory) {
    return {
      ok: false,
      reason: `Cannot delete ${id}: it has approvals, payments, stock or production history. Cancel the order instead.`,
    };
  }
  return { ok: true };
}
