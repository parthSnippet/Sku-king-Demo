import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  History,
  Layers,
  Lock,
  Play,
  ShieldAlert,
  Table2,
} from 'lucide-react';
import { ConsumptionPanel, ExecutionSummary, MaterialActions, OperationsPanel } from '../components/ProductionPanels';
import { Btn } from '../components/ui';
import { CellColorKey } from '../components/CellColorKey';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatQty,
  getStatusStyle,
} from '../data/initialErpData';
import {
  buildLotTreesForWorkOrder,
  buildWorkOrderWipMatrix,
  getCellKindStyle,
  getWorkOrderClosureReadiness,
  getWorkOrderCompletionStats,
  isOpenWorkOrder,
  LotTreeNode,
} from '../utils/lotEngine';
import { hasPermission } from '../utils/permissions';

type WoViewSection = 'execution' | 'matrix' | 'tree' | 'closure-logs';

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
  const isExpanded = expandedIds[node.lot.lotId] !== false;

  return (
    <div className="space-y-1.5">
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs hover:bg-slate-50"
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
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-slate-900">{node.lot.lotId}</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-mono text-slate-500">{node.lot.itemCode}</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-semibold text-slate-700">{node.opLabel}</span>
              {node.lot.status === 'Rework' && (
                <span className="font-semibold text-amber-800">· Rework Hold</span>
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer shrink-0"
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
    setActiveTab,
    setSelectedWoId,
    openMoveModal,
    closeWorkOrder,
    reconciliationAudit,
    openOrderDetails,
    canOpen,
  } = useErp();

  const [section, setSection] = useState<WoViewSection>('execution');
  const [showAllFyOrders, setShowAllFyOrders] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [closureError, setClosureError] = useState<string | null>(null);
  const [approverName, setApproverName] = useState(user?.displayName || 'Parth Javiya');

  const role = user?.role || 'Operator';
  const canManage = hasPermission(role, 'manage_production');
  const canRecord = hasPermission(role, 'record_production');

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

  const order = state.customerOrders.find((o) => o.orderId === wo?.orderId);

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

  if (!wo || !woStats) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
        No Work Orders available yet. Click &ldquo;New Work Order&rdquo; at the top right to create one.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Page Title & Quick Product Link */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Work Orders & WIP Tracking
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Track part quantities across every making process and move lots forward in one click.
          </p>
        </div>

        {canManage && canOpen('products') && (
          <button
            type="button"
            onClick={() => setActiveTab('products')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            <Layers className="w-4 h-4" />
            <span>Add / Edit Products & Processes</span>
          </button>
        )}
      </div>

      {/* Work Order Picker & Summary Strip */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4 flex-1">
            <div className="min-w-[260px] flex-1 max-w-md">
              <label htmlFor="wo-wip-select" className="block text-xs font-semibold text-slate-600 mb-1">
                Select Work Order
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
                    {item.woNumber} · {item.customer} ({item.productCode})
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showAllFyOrders}
                onChange={(e) => setShowAllFyOrders(e.target.checked)}
              />
              <span>Show prior FY orders</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`border text-xs font-semibold px-2.5 py-1.5 rounded-md ${getStatusStyle(
                wo.status
              )}`}
            >
              {wo.status}
            </span>
            {order && <Btn onClick={() => openOrderDetails(order.orderId, 'schedule')}>{order.orderId}</Btn>}
            {canRecord && isOpenWorkOrder(wo) && (
              <button
                type="button"
                onClick={() => openMoveModal(wo.woNumber)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="w-4 h-4" />
                <span>Move Quantity</span>
              </button>
            )}
          </div>
        </div>

        {/* Clean 4-Metric Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-100 text-xs">
          <div>
            <p className="text-slate-500">Customer & Date</p>
            <p className="font-semibold text-slate-900 mt-0.5 truncate">{wo.customer}</p>
            <p className="font-mono text-slate-500">
              {wo.soRef} · {formatDateDDMMMYYYY(wo.createdAt)}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Order Qty</p>
            <p className="font-mono font-bold text-slate-900 text-sm mt-0.5 tabular-nums">
              {formatQty(wo.requiredQty, wo.uom)} {wo.uom}
            </p>
            <p className="text-slate-500">{wo.parts.length} tracked part(s)</p>
          </div>
          <div>
            <p className="text-slate-500">Completed (Final Op)</p>
            <p className="font-mono font-bold text-emerald-700 text-sm mt-0.5 tabular-nums">
              {formatQty(woStats.completedQty, wo.uom)} {wo.uom} ({woStats.completionPct}%)
            </p>
            <p className="text-slate-500">Cleared last process only</p>
          </div>
          <div>
            <p className="text-slate-500">Active WIP Value</p>
            <p className="font-mono font-bold text-slate-900 text-sm mt-0.5 tabular-nums">
              ₹{woStats.wipValueInr.toLocaleString('en-IN')}
            </p>
            <p className="text-slate-500">Excludes FG & scrap</p>
          </div>
        </div>

        {/* Concise Reconciliation Identity Check */}
        <div className="space-y-1.5 pt-2 border-t border-slate-100">
          {woRootIdentities.map((id) => (
            <div
              key={id.rootLotId}
              className={`flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums ${
                id.isValid ? 'text-emerald-800' : 'text-rose-800 font-bold bg-rose-50 p-2 rounded-lg'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                {id.isValid ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                )}
                <span>
                  {id.rootLotId} ({id.itemCode}): Free {formatQty(id.freeQty, id.uom)} + WIP{' '}
                  {formatQty(id.wipQty, id.uom)} + Scrap {formatQty(id.scrapQty, id.uom)} + Delivered{' '}
                  {formatQty(id.deliveredQty, id.uom)} + Returned {formatQty(id.returnedQty, id.uom)} ={' '}
                  <strong>{formatQty(id.accountedTotal, id.uom)}</strong> /{' '}
                  {formatQty(id.originalQty, id.uom)} {id.uom}
                </span>
              </span>
              <span className="font-semibold">
                {id.isValid ? 'Reconciled' : `Mismatch (${id.diff})`}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Clean 3-Button View Switcher (Eliminates Vertical Overload) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg max-w-full overflow-x-auto">
          <button
            type="button"
            onClick={() => setSection('execution')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              section === 'execution' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Play className="w-4 h-4" />
            <span>1. Production</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('matrix')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              section === 'matrix'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Table2 className="w-4 h-4" />
            <span>2. WIP Matrix</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('tree')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              section === 'tree'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="w-4 h-4" />
            <span>3. Lot Tree ({lotTrees.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('closure-logs')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              section === 'closure-logs'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-4 h-4" />
            <span>4. Close Order & Logs ({woTransactions.length})</span>
          </button>
        </div>

        <CellColorKey compact />
      </div>

      {section === 'execution' && (
        <div className="space-y-5">
          {order && (
            <div className="space-y-2">
              <p className="text-xs text-slate-600">
                Totals and material below cover the whole order <strong className="font-mono">{order.orderId}</strong>. The operations are of this work order.
              </p>
              <ExecutionSummary order={order} />
            </div>
          )}
          <OperationsPanel key={wo.woNumber} wo={wo} />
          {order && <ConsumptionPanel order={order} />}
          {order && !['Closed', 'Cancelled'].includes(wo.status) && <MaterialActions key={`m-${wo.woNumber}`} order={order} wo={wo} />}
          {!order && <p className="text-xs text-slate-600">This work order has no customer order. Post its material on the Inventory screen.</p>}
        </div>
      )}

      {/* WORK ORDER WIP MATRIX */}
      {section === 'matrix' && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Work Order WIP Matrix — Parts × Making Processes
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Shows where every piece sits right now. Every row reconciles to Required Qty.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-3 sticky left-0 bg-slate-50 z-10 min-w-[190px]">
                    Part / Product
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Required</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Free Stock</th>
                  {wo.routing.map((step) => (
                    <th
                      key={step.seqNo}
                      className="py-3 px-3 text-right whitespace-nowrap min-w-[125px]"
                      title={`${step.opName} · ${step.workCentre}`}
                    >
                      <div className="font-mono text-slate-900">{step.opCode}</div>
                      <div className="font-normal text-[11px] text-slate-600 truncate max-w-[120px]">
                        {step.opName}
                      </div>
                      <div className="font-mono font-normal text-[10px] text-slate-400">
                        {step.cycleTimePerPcSec}s · {step.manpowerCount || 1}w
                      </div>
                    </th>
                  ))}
                  <th className="py-3 px-3 text-right whitespace-nowrap">Completed (FG)</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Scrap</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Returned</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Row Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {matrixRows.map((row) => (
                  <tr key={row.itemCode} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3 sticky left-0 bg-white z-10 border-r border-slate-100">
                      <p className="font-mono font-bold text-slate-900">{row.itemCode}</p>
                      <p className="text-slate-600 truncate max-w-[190px]">{row.itemName}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                      {formatQty(row.requiredQty, row.uom)} {row.uom}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.freeQty > 0 ? 'text-sky-800 font-bold' : 'text-slate-300'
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
                            qty > 0 ? 'bg-blue-50/50 text-blue-900 font-bold' : 'text-slate-300'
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
                        row.deliveredQty > 0 ? 'text-emerald-700 font-bold' : 'text-slate-300'
                      }`}
                    >
                      {formatQty(row.deliveredQty, row.uom)}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.scrapQty > 0 ? 'text-rose-700 font-bold' : 'text-slate-300'
                      }`}
                    >
                      {formatQty(row.scrapQty, row.uom)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500">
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
      )}

      {/* SECTION 2: DRILLABLE LOT TREE */}
      {section === 'tree' && (
        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">
              Lot Lineage Tree ({wo.woNumber})
            </h3>
            <p className="text-xs text-slate-500">
              Click any node&apos;s &ldquo;Move Qty&rdquo; button to advance part or all of that lot to the next making process.
            </p>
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
                  canMove={canRecord && isOpenWorkOrder(wo)}
                  onMoveLot={(lotId) => openMoveModal(wo.woNumber, lotId)}
                  expandedIds={expandedIds}
                  toggleExpand={toggleExpand}
                />
              ))
            )}
          </div>
        </section>
      )}

      {/* SECTION 3: ORDER CLOSURE GATE + TRANSACTION LOGS */}
      {section === 'closure-logs' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {closureReadiness && (
            <section className="xl:col-span-5 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <Lock className="w-4 h-4 text-slate-700" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">Order Approval & Closure</h3>
                  <p className="text-xs text-slate-500">
                    Closable when Completed + Rejected + Returned = Required for every part.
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

              <div className="space-y-2.5">
                {closureReadiness.partChecks.map((pc) => (
                  <div
                    key={pc.itemCode}
                    className="rounded-lg border border-slate-200 p-3 text-xs space-y-1"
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
                      Done {formatQty(pc.completedQty, pc.uom)} + Scrap{' '}
                      {formatQty(pc.rejectedQty, pc.uom)} + Ret{' '}
                      {formatQty(pc.returnedQty, pc.uom)} ={' '}
                      <strong>{formatQty(pc.accountedQty, pc.uom)}</strong> /{' '}
                      {formatQty(pc.requiredQty, pc.uom)} {pc.uom}
                    </p>
                  </div>
                ))}
              </div>

              {wo.status === 'Cancelled' ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                  Cancelled with its customer order. Nothing more can be recorded.
                </div>
              ) : wo.status === 'Closed' ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                  Closed on <strong>{formatDateDDMMMYYYY(wo.closedAt)}</strong> · Approved by{' '}
                  <strong>{wo.approvedBy || wo.supervisor}</strong>
                </div>
              ) : (
                canManage && (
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
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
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

          <section className="xl:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                Movement History ({woTransactions.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable audit log with cycle time, manpower, and process-entry codes.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">PE Code</th>
                    <th className="py-2.5 px-3">From → To</th>
                    <th className="py-2.5 px-3 text-right">Qty (OK / Rej / Rw)</th>
                    <th className="py-2.5 px-3 text-right">Time & Workers</th>
                    <th className="py-2.5 px-3">By</th>
                    <th className="py-2.5 px-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {woTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No movements logged yet.
                      </td>
                    </tr>
                  ) : (
                    woTransactions.map((t) => (
                      <tr key={t.txnId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <p className="font-bold text-slate-900">{t.peCode}</p>
                          <p className="text-[11px] text-slate-500">{t.lotId}</p>
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          {t.fromOp === 0 ? 'Free' : `Seq ${t.fromOp}`} →{' '}
                          {t.toOp === 9999
                            ? 'FG'
                            : t.toOp === 0
                            ? 'Returned'
                            : `Seq ${t.toOp}`}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <strong>{formatQty(t.qtyMoved, t.uom)}</strong> ({formatQty(t.qtyOk, t.uom)}/
                          {formatQty(t.qtyRejected, t.uom)}/{formatQty(t.qtyRework, t.uom)})
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {t.actualCycleSec}s · {t.actualSetupMin}m · {t.manpowerActual || 1}w
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">{t.operator}</td>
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
    </div>
  );
}
