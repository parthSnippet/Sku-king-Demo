import { TODAY_ISO } from './today';
import {
  BomMaster,
  ItemMaster,
  JobLot,
  LotTransaction,
  OperationDef,
  Uom,
  WorkOrder,
} from '../types/erp';

export interface LotTreeNode {
  lot: JobLot;
  nodeActiveQty: number;
  children: LotTreeNode[];
  opLabel: string;
}

export interface RootLotIdentity {
  rootLotId: string;
  woNo: string;
  itemCode: string;
  uom: Uom;
  originalQty: number;
  freeQty: number;
  wipQty: number;
  scrapQty: number;
  deliveredQty: number;
  returnedQty: number;
  accountedTotal: number;
  diff: number;
  isValid: boolean;
  rule1Violation: string | null;
}

export interface ReconciliationAuditResult {
  allValid: boolean;
  identities: RootLotIdentity[];
  violations: RootLotIdentity[];
}

export interface WorkOrderCompletionStats {
  completedQty: number;
  scrapQty: number;
  returnedQty: number;
  freeQty: number;
  wipQty: number;
  completionPct: number;
  wipValueInr: number;
  fgValueInr: number;
}

export interface ClosureShortPart {
  itemCode: string;
  itemName: string;
  uom: Uom;
  requiredQty: number;
  completedQty: number;
  rejectedQty: number;
  returnedQty: number;
  accountedQty: number;
  shortQty: number;
}

export interface ClosureReadinessResult {
  canClose: boolean;
  reasonIfBlocked: string | null;
  partChecks: ClosureShortPart[];
  shortParts: ClosureShortPart[];
}

export interface PartMatrixRow {
  itemCode: string;
  itemName: string;
  uom: Uom;
  requiredQty: number;
  freeQty: number;
  wipByOp: Record<number, number>;
  reworkByOp: Record<number, number>;
  scrapQty: number;
  returnedQty: number;
  deliveredQty: number;
  rowTotal: number;
  reconciles: boolean;
}

export interface ThreeBucketStockRow {
  item: ItemMaster;
  freeWarehouseQty: number;
  allocatedToOrdersQty: number;
  wipTotalQty: number;
  wipStageBreakdown: Array<{ label: string; qty: number }>;
  totalTrackedQty: number;
}

export function roundByUom(val: number, uom: Uom): number {
  if (!Number.isFinite(val)) return 0;
  return uom === 'pcs' ? Math.round(val) : Number(val.toFixed(3));
}

export function getLotChildrenSum(lotId: string, allLots: JobLot[]): number {
  return allLots
    .filter((l) => l.parentLotId === lotId)
    .reduce((sum, l) => sum + l.initialQty, 0);
}

export function getLotNodeActiveQty(lot: JobLot, allLots: JobLot[]): number {
  const childrenSum = getLotChildrenSum(lot.lotId, allLots);
  const raw = lot.initialQty - childrenSum - lot.scrapQty - lot.deliveredQty - lot.returnedQty;
  return Number(raw.toFixed(4));
}

export function getOpLabelForLot(
  lot: JobLot,
  wo: WorkOrder | undefined,
  operations: OperationDef[]
): string {
  if (lot.currentOpSeq === 0) return 'Free / Ready Stock';
  if (lot.currentOpSeq === 9999 || lot.status === 'Delivered') return 'Completed / FG';
  if (lot.status === 'Scrap') return 'Scrap';
  const woStep = wo?.routing.find((r) => r.seqNo === lot.currentOpSeq);
  if (woStep) {
    return `${woStep.opCode} · ${woStep.opName}`;
  }
  const opIdx = Math.max(0, Math.round(lot.currentOpSeq / 10) - 1);
  const fallback = operations[opIdx];
  return fallback ? `${fallback.opCode} · ${fallback.name}` : `OP-${lot.currentOpSeq}`;
}

export function buildLotTreesForWorkOrder(
  wo: WorkOrder,
  allLots: JobLot[],
  operations: OperationDef[],
  itemCode?: string
): LotTreeNode[] {
  const woLots = allLots.filter(
    (l) => l.woNo === wo.woNumber && (!itemCode || l.itemCode === itemCode)
  );
  const lotMap = new Map<string, JobLot>();
  for (const l of woLots) {
    lotMap.set(l.lotId, l);
  }

  const buildNode = (lot: JobLot, visited: Set<string>): LotTreeNode => {
    const nextVisited = new Set(visited);
    nextVisited.add(lot.lotId);
    const childLots = woLots.filter(
      (c) => c.parentLotId === lot.lotId && !nextVisited.has(c.lotId)
    );
    return {
      lot,
      nodeActiveQty: Math.max(0, getLotNodeActiveQty(lot, allLots)),
      opLabel: getOpLabelForLot(lot, wo, operations),
      children: childLots.map((c) => buildNode(c, nextVisited)),
    };
  };

  const roots = woLots.filter((l) => !l.parentLotId || !lotMap.has(l.parentLotId));
  return roots.map((r) => buildNode(r, new Set()));
}

export function auditLotReconciliation(jobLots: JobLot[]): ReconciliationAuditResult {
  const rootLots = jobLots.filter((l) => l.parentLotId === null);
  const identities: RootLotIdentity[] = [];

  for (const root of rootLots) {
    const treeLots: JobLot[] = [];
    const queue: JobLot[] = [root];
    const seen = new Set<string>();

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (seen.has(curr.lotId)) continue;
      seen.add(curr.lotId);
      treeLots.push(curr);
      const children = jobLots.filter((l) => l.parentLotId === curr.lotId);
      for (const child of children) {
        if (!seen.has(child.lotId)) queue.push(child);
      }
    }

    let freeQty = 0;
    let wipQty = 0;
    let scrapQty = 0;
    let deliveredQty = 0;
    let returnedQty = 0;
    let rule1Violation: string | null = null;

    for (const node of treeLots) {
      const childrenSum = getLotChildrenSum(node.lotId, jobLots);
      const accountedOnNode = childrenSum + node.scrapQty + node.deliveredQty + node.returnedQty;
      if (accountedOnNode - node.initialQty > 0.001) {
        rule1Violation = `${node.lotId}: children+out (${accountedOnNode}) exceeds initial (${node.initialQty})`;
      }
      const active = getLotNodeActiveQty(node, jobLots);
      if (active < -0.001) {
        rule1Violation = `${node.lotId}: negative active balance (${active})`;
      }
      const safeActive = Math.max(0, active);

      if (node.currentOpSeq === 0 && node.status === 'Free') {
        freeQty += safeActive;
      } else if (node.status === 'Scrap') {
        scrapQty += safeActive;
      } else if (node.currentOpSeq === 9999 && node.deliveredQty === 0) {
        deliveredQty += safeActive;
      } else if (node.currentOpSeq > 0 && node.currentOpSeq < 9999) {
        wipQty += safeActive;
      }

      scrapQty += node.scrapQty;
      deliveredQty += node.deliveredQty;
      returnedQty += node.returnedQty;
    }

    const accountedTotal = Number(
      (freeQty + wipQty + scrapQty + deliveredQty + returnedQty).toFixed(3)
    );
    const diff = Number((accountedTotal - root.initialQty).toFixed(3));
    const isValid = Math.abs(diff) <= 0.005 && rule1Violation === null;

    identities.push({
      rootLotId: root.lotId,
      woNo: root.woNo,
      itemCode: root.itemCode,
      uom: root.uom,
      originalQty: root.initialQty,
      freeQty: Number(freeQty.toFixed(3)),
      wipQty: Number(wipQty.toFixed(3)),
      scrapQty: Number(scrapQty.toFixed(3)),
      deliveredQty: Number(deliveredQty.toFixed(3)),
      returnedQty: Number(returnedQty.toFixed(3)),
      accountedTotal,
      diff,
      isValid,
      rule1Violation,
    });
  }

  const violations = identities.filter((id) => !id.isValid);
  return {
    allValid: violations.length === 0,
    identities,
    violations,
  };
}

export function getWorkOrderCompletionStats(
  wo: WorkOrder,
  jobLots: JobLot[],
  items: ItemMaster[]
): WorkOrderCompletionStats {
  const prodItem = items.find((i) => i.code === wo.productCode);
  const stdRate = prodItem ? prodItem.unitRate : 0;
  const sellPrice = prodItem ? prodItem.sellingPrice : 0;

  const fgLots = jobLots.filter(
    (l) => l.woNo === wo.woNumber && l.itemCode === wo.productCode
  );

  let completedQty = 0;
  let scrapQty = 0;
  let returnedQty = 0;
  let freeQty = 0;
  let wipQty = 0;

  for (const lot of fgLots) {
    const active = Math.max(0, getLotNodeActiveQty(lot, jobLots));
    completedQty += lot.deliveredQty;
    scrapQty += lot.scrapQty;
    returnedQty += lot.returnedQty;
    if (lot.currentOpSeq === 0 && lot.status === 'Free') {
      freeQty += active;
    } else if (lot.currentOpSeq > 0 && lot.currentOpSeq < 9999 && lot.status !== 'Scrap') {
      wipQty += active;
    }
  }

  // Rule 4: completion % comes strictly from deliveredQty (lots cleared LAST applicable operation)
  const completionPct =
    wo.requiredQty > 0
      ? Math.min(100, Math.round((completedQty / wo.requiredQty) * 100))
      : 0;

  // Bug 3 fix: WIP value excludes completed/delivered and scrap quantities, and also covers active sub-parts WIP
  let wipValueInr = wipQty * stdRate;
  for (const part of wo.parts) {
    if (part.itemCode === wo.productCode) continue;
    const partItem = items.find((i) => i.code === part.itemCode);
    const partRate = partItem ? partItem.unitRate : 0;
    const partLots = jobLots.filter(
      (l) => l.woNo === wo.woNumber && l.itemCode === part.itemCode
    );
    for (const pl of partLots) {
      if (pl.currentOpSeq > 0 && pl.currentOpSeq < 9999 && pl.status !== 'Scrap') {
        wipValueInr += Math.max(0, getLotNodeActiveQty(pl, jobLots)) * partRate;
      }
    }
  }

  return {
    completedQty: roundByUom(completedQty, wo.uom),
    scrapQty: roundByUom(scrapQty, wo.uom),
    returnedQty: roundByUom(returnedQty, wo.uom),
    freeQty: roundByUom(freeQty, wo.uom),
    wipQty: roundByUom(wipQty, wo.uom),
    completionPct,
    wipValueInr: Math.round(wipValueInr),
    fgValueInr: Math.round(completedQty * sellPrice),
  };
}

export function buildWorkOrderWipMatrix(
  wo: WorkOrder,
  jobLots: JobLot[],
  items: ItemMaster[]
): PartMatrixRow[] {
  return wo.parts.map((part) => {
    const item = items.find((i) => i.code === part.itemCode);
    const partLots = jobLots.filter(
      (l) => l.woNo === wo.woNumber && l.itemCode === part.itemCode
    );

    const wipByOp: Record<number, number> = {};
    const reworkByOp: Record<number, number> = {};
    for (const step of wo.routing) {
      wipByOp[step.seqNo] = 0;
      reworkByOp[step.seqNo] = 0;
    }

    let freeQty = 0;
    let scrapQty = 0;
    let returnedQty = 0;
    let deliveredQty = 0;

    for (const lot of partLots) {
      const active = Math.max(0, getLotNodeActiveQty(lot, jobLots));
      scrapQty += lot.scrapQty;
      returnedQty += lot.returnedQty;
      deliveredQty += lot.deliveredQty;

      if (lot.currentOpSeq === 0 && lot.status === 'Free') {
        freeQty += active;
      } else if (lot.currentOpSeq > 0 && lot.currentOpSeq < 9999 && lot.status !== 'Scrap') {
        wipByOp[lot.currentOpSeq] = (wipByOp[lot.currentOpSeq] || 0) + active;
        if (lot.status === 'Rework') {
          reworkByOp[lot.currentOpSeq] = (reworkByOp[lot.currentOpSeq] || 0) + active;
        }
      } else if (lot.status === 'Scrap') {
        scrapQty += active;
      } else if (lot.currentOpSeq === 9999 && lot.deliveredQty === 0) {
        deliveredQty += active;
      }
    }

    const wipSum = Object.values(wipByOp).reduce((s, v) => s + v, 0);
    const rowTotal = Number((freeQty + wipSum + scrapQty + returnedQty + deliveredQty).toFixed(3));
    const reconciles = Math.abs(rowTotal - part.requiredQty) <= 0.005;

    return {
      itemCode: part.itemCode,
      itemName: item ? item.name : part.itemCode,
      uom: part.uom,
      requiredQty: part.requiredQty,
      freeQty: roundByUom(freeQty, part.uom),
      wipByOp,
      reworkByOp,
      scrapQty: roundByUom(scrapQty, part.uom),
      returnedQty: roundByUom(returnedQty, part.uom),
      deliveredQty: roundByUom(deliveredQty, part.uom),
      rowTotal: roundByUom(rowTotal, part.uom),
      reconciles,
    };
  });
}

export function getWorkOrderClosureReadiness(
  wo: WorkOrder,
  jobLots: JobLot[],
  items: ItemMaster[]
): ClosureReadinessResult {
  const partChecks: ClosureShortPart[] = wo.parts.map((part) => {
    const item = items.find((i) => i.code === part.itemCode);
    const partLots = jobLots.filter(
      (l) => l.woNo === wo.woNumber && l.itemCode === part.itemCode
    );
    const completedQty = partLots.reduce((s, l) => s + l.deliveredQty, 0);
    const rejectedQty = partLots.reduce((s, l) => s + l.scrapQty, 0);
    const returnedQty = partLots.reduce((s, l) => s + l.returnedQty, 0);
    const accountedQty = Number((completedQty + rejectedQty + returnedQty).toFixed(3));
    const shortQty = Math.max(0, Number((part.requiredQty - accountedQty).toFixed(3)));

    return {
      itemCode: part.itemCode,
      itemName: item ? item.name : part.itemCode,
      uom: part.uom,
      requiredQty: part.requiredQty,
      completedQty: roundByUom(completedQty, part.uom),
      rejectedQty: roundByUom(rejectedQty, part.uom),
      returnedQty: roundByUom(returnedQty, part.uom),
      accountedQty: roundByUom(accountedQty, part.uom),
      shortQty: roundByUom(shortQty, part.uom),
    };
  });

  const shortParts = partChecks.filter((p) => p.shortQty > 0.001);
  if (!isOpenWorkOrder(wo)) {
    return {
      canClose: false,
      reasonIfBlocked: `Order is already ${wo.status.toLowerCase()}.`,
      partChecks,
      shortParts,
    };
  }

  if (shortParts.length > 0) {
    const first = shortParts[0];
    return {
      canClose: false,
      reasonIfBlocked: `Cannot close ${wo.woNumber}: ${first.itemCode} (${first.itemName}) is short by ${first.shortQty} ${first.uom} (completed + rejected + returned = ${first.accountedQty} of ${first.requiredQty}).`,
      partChecks,
      shortParts,
    };
  }

  return {
    canClose: true,
    reasonIfBlocked: null,
    partChecks,
    shortParts: [],
  };
}

/** Work can still be recorded on it. */
export function isOpenWorkOrder(wo: Pick<WorkOrder, 'status'>): boolean {
  return wo.status !== 'Closed' && wo.status !== 'Cancelled';
}

export function computeThreeBucketStock(
  items: ItemMaster[],
  workOrders: WorkOrder[],
  jobLots: JobLot[],
  operations: OperationDef[]
): ThreeBucketStockRow[] {
  const openWoSet = new Set(
    workOrders.filter(isOpenWorkOrder).map((w) => w.woNumber)
  );
  const woMap = new Map<string, WorkOrder>();
  for (const w of workOrders) woMap.set(w.woNumber, w);

  return items.map((item) => {
    const itemLots = jobLots.filter(
      (l) => l.itemCode === item.code && openWoSet.has(l.woNo)
    );

    let allocatedToOrdersQty = 0;
    let wipTotalQty = 0;
    const stageMap = new Map<string, number>();

    for (const lot of itemLots) {
      const active = Math.max(0, getLotNodeActiveQty(lot, jobLots));
      if (active <= 0) continue;

      if (lot.currentOpSeq === 0 && lot.status === 'Free') {
        allocatedToOrdersQty += active;
      } else if (lot.currentOpSeq > 0 && lot.currentOpSeq < 9999 && lot.status !== 'Scrap') {
        wipTotalQty += active;
        const wo = woMap.get(lot.woNo);
        const label = getOpLabelForLot(lot, wo, operations);
        stageMap.set(label, (stageMap.get(label) || 0) + active);
      }
    }

    const wipStageBreakdown = Array.from(stageMap.entries()).map(([label, qty]) => ({
      label,
      qty: roundByUom(qty, item.uom),
    }));

    return {
      item,
      freeWarehouseQty: roundByUom(item.stockFree, item.uom),
      allocatedToOrdersQty: roundByUom(allocatedToOrdersQty, item.uom),
      wipTotalQty: roundByUom(wipTotalQty, item.uom),
      wipStageBreakdown,
      totalTrackedQty: roundByUom(
        item.stockFree + allocatedToOrdersQty + wipTotalQty,
        item.uom
      ),
    };
  });
}

/** Approved BOMs that may be used on a date, newest first. */
export function getBomsInForce(itemCode: string, boms: BomMaster[], asOfDate: string = TODAY_ISO): BomMaster[] {
  return boms
    .filter((b) => b.parentItemCode === itemCode && (b.status === undefined || b.status === 'Approved'))
    .filter((b) => b.effectiveFrom <= asOfDate && (!b.effectiveTo || b.effectiveTo >= asOfDate))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
}

/** The approved BOM in force on a date. Draft and obsolete versions are never used for new orders. */
export function getLatestBomForItem(
  itemCode: string,
  boms: BomMaster[],
  asOfDate: string = TODAY_ISO
): BomMaster | undefined {
  const usable = boms.filter(
    (b) => b.parentItemCode === itemCode && (b.status === undefined || b.status === 'Approved')
  );
  return getBomsInForce(itemCode, boms, asOfDate)[0] || usable[0];
}

/**
 * The newest version that waits for approval, of the variant that is in use now. A change of the
 * material list goes on from it, so that nothing entered before is lost.
 */
export function getWaitingBom(itemCode: string, boms: BomMaster[]): BomMaster | undefined {
  const inUse = getLatestBomForItem(itemCode, boms);
  return boms.find((b) => b.parentItemCode === itemCode && b.status === 'Draft' && (!inUse || (b.variant || '') === (inUse.variant || '')));
}

export function isMaintenanceOverdue(nextMaintenanceIso: string, refDateIso: string = TODAY_ISO): boolean {
  if (!nextMaintenanceIso) return false;
  return nextMaintenanceIso < refDateIso;
}

export function getNextOpSeqForLot(lot: JobLot, wo: WorkOrder): number {
  const sorted = [...wo.routing].sort((a, b) => a.seqNo - b.seqNo);
  if (sorted.length === 0) return 9999;
  if (lot.currentOpSeq === 0) return sorted[0].seqNo;
  const idx = sorted.findIndex((s) => s.seqNo === lot.currentOpSeq);
  if (idx === -1) {
    const nextAfter = sorted.find((s) => s.seqNo > lot.currentOpSeq);
    return nextAfter ? nextAfter.seqNo : 9999;
  }
  if (idx + 1 < sorted.length) return sorted[idx + 1].seqNo;
  return 9999;
}

export function getLastOpSeqForWo(wo: WorkOrder): number {
  if (wo.routing.length === 0) return 0;
  return Math.max(...wo.routing.map((s) => s.seqNo));
}

export type CellDataKind = 'seeded' | 'user' | 'formula';

export function getCellKindStyle(kind: CellDataKind): string {
  if (kind === 'seeded') return 'bg-slate-50/90 text-slate-800';
  if (kind === 'user') return 'bg-sky-50/80 text-sky-950 border-sky-200';
  return 'bg-amber-50/70 text-amber-950 font-semibold';
}

export function computeCycleTimeVariance(
  txns: LotTransaction[],
  workOrders: WorkOrder[]
): Array<{
  woNo: string;
  opSeq: number;
  opName: string;
  qtyMoved: number;
  stdCycleSec: number;
  actualCycleSec: number;
  stdSetupMin: number;
  actualSetupMin: number;
  varianceSecPerPc: number;
}> {
  const woMap = new Map(workOrders.map((w) => [w.woNumber, w]));
  return txns
    .filter((t) => t.fromOp > 0)
    .map((t) => {
      const wo = woMap.get(t.woNo);
      const step = wo?.routing.find((r) => r.seqNo === t.fromOp);
      const stdCycleSec = step ? step.cycleTimePerPcSec : 0;
      const stdSetupMin = step ? step.setupTimeMin : 0;
      return {
        woNo: t.woNo,
        opSeq: t.fromOp,
        opName: step ? `${step.opCode} · ${step.opName}` : `OP-${t.fromOp}`,
        qtyMoved: t.qtyMoved,
        stdCycleSec,
        actualCycleSec: t.actualCycleSec,
        stdSetupMin,
        actualSetupMin: t.actualSetupMin,
        varianceSecPerPc: Number((t.actualCycleSec - stdCycleSec).toFixed(1)),
      };
    });
}
