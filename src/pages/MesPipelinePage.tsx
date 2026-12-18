import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Layers,
  Lock,
  Settings2,
  ShieldAlert,
  Table2,
} from 'lucide-react';
import { CellColorKey } from '../components/CellColorKey';
import {
  BomMasterPanel,
  ItemMasterPanel,
  RoutingOpsPanel,
} from '../components/MastersPanels';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatQty,
  getStatusStyle,
} from '../data/initialErpData';
import { MesSubTab } from '../types/erp';
import {
  buildLotTreesForWorkOrder,
  buildWorkOrderWipMatrix,
  getCellKindStyle,
  getWorkOrderClosureReadiness,
  getWorkOrderCompletionStats,
  LotTreeNode,
} from '../utils/lotEngine';

function LotTreeRow({
  node,
  depth,
  onMoveLot,
  canMove,
  expandedIds,
  toggleExpand,
}: {
  node: LotTreeNode;
  depth: number;
  onMoveLot: (lotId: string) => void;
  canMove: boolean;
  expandedIds: Record<string, boolean>;
  toggleExpand: (lotId: string) => void;
}) {
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedIds[node.lot.lotId] !== false; // default expanded so 1000->500->160->65 is immediately visible

  return (
    <div className="space-y-1.5">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs hover:bg-slate-50"
        style={{ marginLeft: `${depth * 20}px` }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleExpand(node.lot.lotId)}
              aria-label={isExpanded ? `Collapse ${node.lot.lotId}` : `Expand ${node.lot.lotId}`}
              className="p-0.5 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
            >
              {isExpanded ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>
          ) : (
            <span className="w-5 inline-block text-center text-slate-300">•</span>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-slate-900">{node.lot.lotId}</span>
              <span className="font-mono text-slate-500">{node.lot.itemCode}</span>
              <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                {node.opLabel}
              </span>
              {node.lot.status === 'Rework' && (
                <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold bg-amber-100 text-amber-900">
                  Rework Hold
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 font-mono mt-0.5 tabular-nums">
              Lot Initial: {formatQty(node.lot.initialQty, node.lot.uom)} {node.lot.uom} ·{' '}
              <strong className="text-blue-800">
                Active here: {formatQty(node.nodeActiveQty, node.lot.uom)} {node.lot.uom}
              </strong>
              {node.lot.deliveredQty > 0 && ` · Delivered: ${formatQty(node.lot.deliveredQty, node.lot.uom)}`}
              {node.lot.scrapQty > 0 && ` · Scrap: ${formatQty(node.lot.scrapQty, node.lot.uom)}`}
              {node.lot.returnedQty > 0 && ` · Returned: ${formatQty(node.lot.returnedQty, node.lot.uom)}`}
            </p>
          </div>
        </div>

        {canMove && node.nodeActiveQty > 0 && (
          <button
            type="button"
            onClick={() => onMoveLot(node.lot.lotId)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            <ArrowRightLeft className="w-3 h-3" />
            <span>Move Qty</span>
          </button>
        )}
      </div>

      {hasChildren &&
        isExpanded &&
        node.children.map((child) => (
          <LotTreeRow
            key={child.lot.lotId}
            node={child}
            depth={depth + 1}
            onMoveLot={onMoveLot}
            canMove={canMove}
            expandedIds={expandedIds}
            toggleExpand={toggleExpand}
          />
        ))}
    </div>
  );
}

export function MesPipelinePage() {
  const { user } = useAuth();
  const {
    state,
    mesSubTab,
    setMesSubTab,
    setSelectedWoId,
    openMoveModal,
    closeWorkOrder,
    reconciliationAudit,
  } = useErp();

  const [showAllFyOrders, setShowAllFyOrders] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [closureError, setClosureError] = useState<string | null>(null);
  const [approverName, setApproverName] = useState(user?.displayName || 'Parth Javiya');

  const role = user?.role || 'Operator';
  const canManageMasters = role === 'Admin' || role === 'Supervisor';

  const selectableWorkOrders = useMemo(() => {
    if (showAllFyOrders) return state.workOrders;
    const inFy = state.workOrders.filter((w) => w.fy === state.selectedFy);
    return inFy.length > 0 ? inFy : state.workOrders;
  }, [state.workOrders, state.selectedFy, showAllFyOrders]);

  const wo = useMemo(
    () =>
      selectableWorkOrders.find((w) => w.woNumber === state.selectedWoId) ||
      selectableWorkOrders[0] ||
      state.workOrders[0],
    [selectableWorkOrders, state.selectedWoId, state.workOrders]
  );

  const woStats = useMemo(
    () => (wo ? getWorkOrderCompletionStats(wo, state.jobLots, state.items) : null),
    [wo, state.jobLots, state.items]
  );

  const matrixRows = useMemo(
    () => (wo ? buildWorkOrderWipMatrix(wo, state.jobLots, state.items) : []),
    [wo, state.jobLots, state.items]
  );

  const lotTrees = useMemo(
    () => (wo ? buildLotTreesForWorkOrder(wo, state.jobLots, state.operations) : []),
    [wo, state.jobLots, state.operations]
  );

  const woRootIdentities = useMemo(
    () =>
      wo ? reconciliationAudit.identities.filter((id) => id.woNo === wo.woNumber) : [],
    [reconciliationAudit.identities, wo]
  );

  const closureReadiness = useMemo(
    () => (wo ? getWorkOrderClosureReadiness(wo, state.jobLots, state.items) : null),
    [wo, state.jobLots, state.items]
  );

  const woTransactions = useMemo(
    () => (wo ? state.lotTransactions.filter((t) => t.woNo === wo.woNumber) : []),
    [wo, state.lotTransactions]
  );

  const toggleExpand = (lotId: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [lotId]: prev[lotId] === false,
    }));
  };

  const handleCloseOrder = () => {
    if (!wo) return;
    const res = closeWorkOrder(wo.woNumber, approverName);
    if (!res.ok) {
      setClosureError(res.error || 'Closure requirements not met.');
    } else {
      setClosureError(null);
    }
  };

  const subTabs: Array<{
    id: MesSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    hidden?: boolean;
  }> = [
    { id: 'wip-matrix', label: 'Work Order WIP Matrix & Lots', icon: Table2 },
    { id: 'item-master', label: 'Item Master', icon: Layers, hidden: !canManageMasters },
    { id: 'bom-master', label: 'BOM Master', icon: GitBranch, hidden: !canManageMasters },
    { id: 'routing-ops', label: 'Routing & Operations', icon: Settings2, hidden: !canManageMasters },
  ];

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {subTabs
            .filter((t) => !t.hidden)
            .map((tab) => {
              const Icon = tab.icon;
              const active = mesSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMesSubTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
        </div>

        <CellColorKey compact />
      </div>

      {/* Default View: Work Order WIP Matrix + Lot Tree + Closure Gate + Transactions */}
      {mesSubTab === 'wip-matrix' && wo && woStats && (
        <div className="space-y-6">
          {/* Work Order Selector Bar */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="min-w-[260px] flex-1 max-w-md">
                  <label htmlFor="wo-wip-select" className="block text-xs font-semibold text-slate-600 mb-1">
                    Active Work Order ({showAllFyOrders ? 'All Financial Years' : state.selectedFy})
                  </label>
                  <select
                    id="wo-wip-select"
                    value={wo.woNumber}
                    onChange={(e) => {
                      setSelectedWoId(e.target.value);
                      setClosureError(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {selectableWorkOrders.map((item) => (
                      <option key={item.woNumber} value={item.woNumber}>
                        {item.woNumber} · {item.customer} ({item.productCode}) [{item.fy}]
                      </option>
                    ))}
                  </select>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 mt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showAllFyOrders}
                    onChange={(e) => setShowAllFyOrders(e.target.checked)}
                  />
                  <span>Include prior-year orders</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`border text-xs font-semibold px-2.5 py-1 rounded-md ${getStatusStyle(
                    wo.status
                  )}`}
                >
                  {wo.status}
                </span>
                {wo.status !== 'Closed' && (
                  <button
                    type="button"
                    onClick={() => openMoveModal(wo.woNumber)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>Move Quantity</span>
                  </button>
                )}
              </div>
            </div>

            {/* Order Metadata & Final-Op Progress */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
              <div>
                <p className="text-slate-500">Customer & SO</p>
                <p className="font-semibold text-slate-900 mt-0.5">{wo.customer}</p>
                <p className="font-mono text-slate-500">
                  {wo.soRef} · {formatDateDDMMMYYYY(wo.createdAt)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Required Qty</p>
                <p className="font-mono font-bold text-slate-900 text-sm mt-0.5 tabular-nums">
                  {formatQty(wo.requiredQty, wo.uom)} {wo.uom}
                </p>
                <p className="text-slate-500">{wo.parts.length} tracked BOM part(s)</p>
              </div>
              <div>
                <p className="text-slate-500">Final-Op Completed (FG)</p>
                <p className="font-mono font-bold text-emerald-700 text-sm mt-0.5 tabular-nums">
                  {formatQty(woStats.completedQty, wo.uom)} {wo.uom} ({woStats.completionPct}%)
                </p>
                <p className="text-slate-500">Cleared last routing step only</p>
              </div>
              <div>
                <p className="text-slate-500">Active WIP Value</p>
                <p className="font-mono font-bold text-slate-900 text-sm mt-0.5 tabular-nums">
                  ₹{woStats.wipValueInr.toLocaleString('en-IN')}
                </p>
                <p className="text-slate-500">Excludes FG & scrap</p>
              </div>
            </div>

            {/* Live Reconciliation Identity Bar */}
            <div className="space-y-2 pt-2">
              {woRootIdentities.map((id) => (
                <div
                  key={id.rootLotId}
                  className={`rounded-lg border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums ${
                    id.isValid
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-rose-50 border-rose-300 text-rose-950 font-bold'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {id.isValid ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                    )}
                    <span>
                      {id.rootLotId} ({id.itemCode}):{' '}
                      <strong>Free {formatQty(id.freeQty, id.uom)}</strong> +{' '}
                      <strong>WIP {formatQty(id.wipQty, id.uom)}</strong> +{' '}
                      <strong>Scrap {formatQty(id.scrapQty, id.uom)}</strong> +{' '}
                      <strong>Delivered {formatQty(id.deliveredQty, id.uom)}</strong> +{' '}
                      <strong>Returned {formatQty(id.returnedQty, id.uom)}</strong> ={' '}
                      <strong>{formatQty(id.accountedTotal, id.uom)}</strong> /{' '}
                      {formatQty(id.originalQty, id.uom)} {id.uom}
                    </span>
                  </div>
                  <span>{id.isValid ? 'IDENTITY HOLDS' : `BROKEN (Diff ${id.diff})`}</span>
                </div>
              ))}
            </div>
          </section>

          {/* WORK ORDER WIP MATRIX (Single Most Important Screen) */}
          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Work Order WIP Matrix — Parts × Operations
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every cell shows exact lot quantity sitting at that stage. Row totals reconcile directly to Required Qty.
                </p>
              </div>
              {wo.status !== 'Closed' && (
                <button
                  type="button"
                  onClick={() => openMoveModal(wo.woNumber)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>Move Quantity Across Ops</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-3 px-3 sticky left-0 bg-slate-50 z-10 min-w-[200px]">
                      Part / Item
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">Required</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap bg-sky-50/50">
                      Free Stock
                    </th>
                    {wo.routing.map((step) => (
                      <th
                        key={step.seqNo}
                        className="py-3 px-3 text-right whitespace-nowrap min-w-[115px]"
                        title={`${step.opName} · ${step.workCentre}`}
                      >
                        <div className="font-mono text-slate-800">{step.opCode}</div>
                        <div className="font-normal text-[11px] text-slate-500 truncate max-w-[110px]">
                          {step.opName}
                        </div>
                      </th>
                    ))}
                    <th className="py-3 px-3 text-right whitespace-nowrap bg-emerald-50/60">
                      Completed (FG)
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap bg-rose-50/60">
                      Scrap
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">Returned</th>
                    <th className="py-3 px-3 text-right whitespace-nowrap bg-amber-50/70">
                      Row Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixRows.map((row) => (
                    <tr key={row.itemCode} className="hover:bg-slate-50/60">
                      <td className="py-3 px-3 sticky left-0 bg-white z-10 border-r border-slate-100">
                        <p className="font-mono font-bold text-slate-900">{row.itemCode}</p>
                        <p className="text-slate-600 truncate max-w-[200px]">{row.itemName}</p>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatQty(row.requiredQty, row.uom)} {row.uom}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          row.freeQty > 0
                            ? 'bg-sky-50 text-sky-900 font-bold'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatQty(row.freeQty, row.uom)}
                      </td>
                      {wo.routing.map((step) => {
                        const qty = row.wipByOp[step.seqNo] || 0;
                        const rwQty = row.reworkByOp[step.seqNo] || 0;
                        return (
                          <td
                            key={step.seqNo}
                            className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                              qty > 0
                                ? 'bg-blue-50/70 text-blue-900 font-bold'
                                : 'text-slate-300'
                            }`}
                          >
                            {formatQty(qty, row.uom)}
                            {rwQty > 0 && (
                              <span className="block text-[10px] text-amber-700">
                                ({formatQty(rwQty, row.uom)} rw)
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          row.deliveredQty > 0
                            ? 'bg-emerald-50 text-emerald-800 font-bold'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatQty(row.deliveredQty, row.uom)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          row.scrapQty > 0 ? 'bg-rose-50 text-rose-800 font-bold' : 'text-slate-400'
                        }`}
                      >
                        {formatQty(row.scrapQty, row.uom)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                        {formatQty(row.returnedQty, row.uom)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          row.reconciles
                            ? getCellKindStyle('formula')
                            : 'bg-rose-100 text-rose-900 font-bold'
                        }`}
                      >
                        {formatQty(row.rowTotal, row.uom)} / {formatQty(row.requiredQty, row.uom)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Drillable Lot Tree + Order Closure Gate */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Drillable Lot Tree View */}
            <section className="xl:col-span-7 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Drillable Lot Tree ({wo.woNumber})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Parent-child lot lineage showing exact operation and remaining balance at each node.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {lotTrees.length === 0 ? (
                  <p className="text-xs text-slate-500">No lots initialized on this order.</p>
                ) : (
                  lotTrees.map((rootNode) => (
                    <LotTreeRow
                      key={rootNode.lot.lotId}
                      node={rootNode}
                      depth={0}
                      canMove={wo.status !== 'Closed'}
                      onMoveLot={(lotId) => openMoveModal(wo.woNumber, lotId)}
                      expandedIds={expandedIds}
                      toggleExpand={toggleExpand}
                    />
                  ))
                )}
              </div>
            </section>

            {/* Computed Order Approval & Closure Gate */}
            {closureReadiness && (
              <section className="xl:col-span-5 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
                <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                  <Lock className="w-4 h-4 text-slate-700" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Order Approval & Closure Gate
                    </h3>
                    <p className="text-xs text-slate-500">
                      Closable only when every part satisfies Completed + Rejected + Returned = Required.
                    </p>
                  </div>
                </div>

                {closureError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 font-medium"
                  >
                    {closureError}
                  </div>
                )}

                <div className="space-y-2">
                  {closureReadiness.partChecks.map((pc) => (
                    <div
                      key={pc.itemCode}
                      className={`rounded-lg border p-3 text-xs space-y-1 ${
                        pc.shortQty === 0
                          ? 'bg-emerald-50/50 border-emerald-200'
                          : 'bg-amber-50/60 border-amber-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span className="font-mono text-slate-900">
                          {pc.itemCode} · {pc.itemName}
                        </span>
                        <span
                          className={`font-mono ${
                            pc.shortQty === 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {pc.shortQty === 0
                            ? 'Ready'
                            : `Short ${formatQty(pc.shortQty, pc.uom)} ${pc.uom}`}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                        Completed {formatQty(pc.completedQty, pc.uom)} + Rejected{' '}
                        {formatQty(pc.rejectedQty, pc.uom)} + Returned{' '}
                        {formatQty(pc.returnedQty, pc.uom)} ={' '}
                        <strong>{formatQty(pc.accountedQty, pc.uom)}</strong> /{' '}
                        {formatQty(pc.requiredQty, pc.uom)} {pc.uom}
                      </p>
                    </div>
                  ))}
                </div>

                {wo.status === 'Closed' ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                    Closed on <strong>{formatDateDDMMMYYYY(wo.closedAt)}</strong> · Approved by{' '}
                    <strong>{wo.approvedBy || wo.supervisor}</strong>
                  </div>
                ) : (
                  canManageMasters && (
                    <div className="space-y-3 pt-2 border-t border-slate-100">
                      <div>
                        <label
                          htmlFor="close-approver"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Closure Approver
                        </label>
                        <input
                          id="close-approver"
                          type="text"
                          value={approverName}
                          onChange={(e) => setApproverName(e.target.value)}
                          className={`w-full rounded-lg border px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                            'user'
                          )}`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleCloseOrder}
                        className={`w-full py-2 px-4 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer ${
                          closureReadiness.canClose
                            ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                            : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                        }`}
                      >
                        Approve & Close Work Order
                      </button>
                    </div>
                  )
                )}
              </section>
            )}
          </div>

          {/* Lot Transaction Audit Ledger */}
          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                Lot Movement Audit Log ({woTransactions.length} entries)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Unique process-entry codes (PE), lot lineage, cycle/setup actuals, and operator approvals.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3 whitespace-nowrap">TXN / PE Code</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Lot Lineage</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">From → To Op</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Moved / OK / Rej / Rw</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Cycle / Setup</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Operator & Approver</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {woTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No lot movements logged on {wo.woNumber} yet. Use &ldquo;Move Quantity&rdquo; above to begin.
                      </td>
                    </tr>
                  ) : (
                    woTransactions.map((t) => (
                      <tr key={t.txnId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <p className="font-bold text-slate-900">{t.txnId}</p>
                          <p className="text-[11px] text-blue-800">{t.peCode}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <span>{t.lotId}</span>
                          {t.childLotId && (
                            <span className="text-slate-500"> → {t.childLotId}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          {t.fromOp === 0 ? 'Free' : `Seq ${t.fromOp}`} →{' '}
                          {t.toOp === 9999
                            ? 'Completed (FG)'
                            : t.toOp === 0
                            ? 'Returned'
                            : `Seq ${t.toOp}`}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <strong>{formatQty(t.qtyMoved, t.uom)}</strong> ({formatQty(t.qtyOk, t.uom)} ok /{' '}
                          <span className={t.qtyRejected > 0 ? 'text-rose-700 font-bold' : ''}>
                            {formatQty(t.qtyRejected, t.uom)} rej
                          </span>{' '}
                          / {formatQty(t.qtyRework, t.uom)} rw)
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {t.actualCycleSec}s · {t.actualSetupMin}m
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <p className="font-semibold text-slate-800">{t.operator}</p>
                          <p className="text-[11px] text-slate-500">Approved: {t.approvedBy}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          {formatDateDDMMMYYYY(t.txnDate)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {mesSubTab === 'item-master' && canManageMasters && <ItemMasterPanel />}
      {mesSubTab === 'bom-master' && canManageMasters && <BomMasterPanel />}
      {mesSubTab === 'routing-ops' && canManageMasters && <RoutingOpsPanel />}
    </div>
  );
}
