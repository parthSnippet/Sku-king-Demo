import { useMemo, useState } from 'react';
import { ArrowRight, RotateCcw, Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import {
  formatINR,
  formatNum,
  getStatusStyle,
  PRODUCTS_MASTER,
  STAGE_DEFINITIONS,
} from '../data/initialErpData';
import { WorkOrderStatus } from '../types/erp';

const STATUS_OPTIONS: WorkOrderStatus[] = [
  'Planned',
  'Material Pending',
  'Ready for Production',
  'In Progress',
  'On Hold',
  'Quality Inspection',
  'Rework Required',
  'Completed',
  'Closed',
];

export function ProductionDashboard() {
  const { user } = useAuth();
  const { state, openMesForWorkOrder, setIsNewOrderModalOpen, addToast } = useErp();
  const canCreateWorkOrder = user?.role === 'Admin' || user?.role === 'Supervisor';

  const [searchQuery, setSearchQuery] = useState('');
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [machineFilter, setMachineFilter] = useState('ALL');
  const [productFilter, setProductFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const kpis = useMemo(() => {
    const orders = state.workOrders;
    const activeCount = orders.filter((w) => !['Completed', 'Closed'].includes(w.status)).length;
    const waitingMaterial = orders.filter((w) => w.status === 'Material Pending').length;
    const waitingMachine = orders.filter(
      (w) => w.status === 'Ready for Production' || w.status === 'On Hold'
    ).length;
    const runningNow = orders.filter((w) => w.status === 'In Progress').length;
    const pendingQty = orders.reduce(
      (acc, w) => acc + Math.max(0, w.requiredQty - w.completedQty),
      0
    );

    const wipValue = orders.reduce((acc, w) => {
      const prod = PRODUCTS_MASTER.find((p) => p.code === w.productCode) || PRODUCTS_MASTER[0];
      return acc + Math.max(0, w.completedQty) * prod.stdCost;
    }, 0);

    const totalReq = orders.reduce((acc, w) => acc + w.requiredQty, 0) || 1;
    const totalWasteUnits = state.wastageLogs.reduce((acc, l) => acc + l.wastageQty, 0);
    const wastagePct = ((totalWasteUnits / totalReq) * 100).toFixed(2);
    const totalRmConsumed = orders.reduce((s, w) => s + w.rmConsumedKg, 0);
    const totalDowntime = state.machines.reduce((s, m) => s + m.downtimeHrs, 0).toFixed(1);

    return {
      activeCount,
      totalCount: orders.length,
      waitingMaterial,
      waitingMachine,
      runningNow,
      pendingQty,
      wipValue,
      wastagePct,
      totalWasteUnits,
      totalRmConsumed,
      totalDowntime,
    };
  }, [state]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.workOrders.filter((wo) => {
      if (shiftFilter !== 'ALL' && wo.shift !== shiftFilter) return false;
      if (machineFilter !== 'ALL' && wo.machineId !== machineFilter) return false;
      if (productFilter !== 'ALL' && wo.productCode !== productFilter) return false;
      if (statusFilter !== 'ALL' && wo.status !== statusFilter) return false;
      if (q) {
        const prod = PRODUCTS_MASTER.find((p) => p.code === wo.productCode);
        const haystack = `${wo.woNumber} ${wo.batchNumber} ${wo.customer} ${wo.soRef} ${
          prod?.name || ''
        }`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [state.workOrders, searchQuery, shiftFilter, machineFilter, productFilter, statusFilter]);

  const hasActiveFilters =
    searchQuery !== '' ||
    shiftFilter !== 'ALL' ||
    machineFilter !== 'ALL' ||
    productFilter !== 'ALL' ||
    statusFilter !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setShiftFilter('ALL');
    setMachineFilter('ALL');
    setProductFilter('ALL');
    setStatusFilter('ALL');
    addToast('All production filters cleared.', 'info');
  };

  return (
    <div className="space-y-6">
      {/* Page Introduction */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Live Production Control Tower
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Monitor active work orders, work-in-progress value, wastage rates, and open any batch in the 10-stage MES pipeline.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span>Shapar Unit</span>
          <span aria-hidden="true">·</span>
          <span>Currency: INR (₹)</span>
          <span aria-hidden="true">·</span>
          <span>FY: {state.selectedFy}</span>
        </div>
      </div>

      {/* Primary KPI Grid (9 core metrics cleanly grouped) */}
      <section aria-label="Key production metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Active Work Orders</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpis.activeCount}</p>
          <p className="text-xs text-slate-400 mt-1">{kpis.totalCount} total batches</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Running on Floor</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{kpis.runningNow}</p>
          <p className="text-xs text-slate-400 mt-1">Active production lines</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Waiting for Material</p>
          <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{kpis.waitingMaterial}</p>
          <p className="text-xs text-slate-400 mt-1">MRP stock shortage</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Queue / Machine Hold</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpis.waitingMachine}</p>
          <p className="text-xs text-slate-400 mt-1">Ready or paused orders</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Completed Today</p>
          <p className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
            {formatNum(state.completedTodayQty)}
          </p>
          <p className="text-xs text-slate-400 mt-1">Approved units today</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Pending Output Qty</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {formatNum(kpis.pendingQty)}
          </p>
          <p className="text-xs text-slate-400 mt-1">Remaining units to build</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">WIP Valuation</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {formatINR(kpis.wipValue)}
          </p>
          <p className="text-xs text-slate-400 mt-1">In-progress inventory</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Overall Wastage Rate</p>
          <p className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">{kpis.wastagePct}%</p>
          <p className="text-xs text-slate-400 mt-1 tabular-nums">
            {formatNum(kpis.totalWasteUnits)} waste units logged
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 sm:col-span-2 lg:col-span-1 xl:col-span-2">
          <p className="text-xs font-medium text-slate-500">Finished Goods Ready</p>
          <div className="flex items-baseline justify-between gap-4 mt-1">
            <p className="text-2xl font-bold text-emerald-700 tabular-nums">
              {formatINR(state.finishedGoodsValueInr)}
            </p>
            <p className="text-xs font-mono text-slate-600 tabular-nums">
              {formatNum(state.finishedGoodsReadyQty)} units ready
            </p>
          </div>
          <p className="text-xs text-slate-400 mt-1 tabular-nums">
            {formatNum(kpis.totalRmConsumed)} kg RM consumed · {kpis.totalDowntime} hrs downtime ·{' '}
            {state.qualityPendingCount} QC lots
          </p>
        </div>
      </section>

      {/* Search & Filter Toolbar */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search work order, batch, customer, or product..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 self-start sm:self-auto cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="dash-shift" className="block text-xs font-medium text-slate-600 mb-1">
              Shift
            </label>
            <select
              id="dash-shift"
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Shifts (A, B, C)</option>
              <option value="Shift A (06:00 - 14:00)">Shift A (06:00 - 14:00)</option>
              <option value="Shift B (14:00 - 22:00)">Shift B (14:00 - 22:00)</option>
              <option value="Shift C (22:00 - 06:00)">Shift C (22:00 - 06:00)</option>
            </select>
          </div>

          <div>
            <label htmlFor="dash-machine" className="block text-xs font-medium text-slate-600 mb-1">
              Machine
            </label>
            <select
              id="dash-machine"
              value={machineFilter}
              onChange={(e) => setMachineFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Machines</option>
              {state.machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} — {m.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dash-product" className="block text-xs font-medium text-slate-600 mb-1">
              Product
            </label>
            <select
              id="dash-product"
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Packaging Products</option>
              {PRODUCTS_MASTER.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dash-status" className="block text-xs font-medium text-slate-600 mb-1">
              Status
            </label>
            <select
              id="dash-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Statuses</option>
              {STATUS_OPTIONS.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Work Orders Table (Desktop) + Card List (Mobile) */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">Work Orders & Floor Progress</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Select “Open MES” on any order to record stage runs, QC checks, or wastage.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600 tabular-nums">
            Showing {filteredOrders.length} of {state.workOrders.length} orders
          </span>
        </div>

        {filteredOrders.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700">
              No work orders match your current search or filter settings.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={resetFilters}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Clear Filters
              </button>
              {canCreateWorkOrder && (
                <button
                  type="button"
                  onClick={() => setIsNewOrderModalOpen(true)}
                  className="px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 cursor-pointer"
                >
                  Create Work Order
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-4">Work Order & Batch</th>
                    <th className="py-3 px-4">Product & Customer</th>
                    <th className="py-3 px-4">Current Stage</th>
                    <th className="py-3 px-4">Machine & Shift</th>
                    <th className="py-3 px-4 text-right">Progress (Done / Req)</th>
                    <th className="py-3 px-4 text-right">Wastage</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredOrders.map((wo) => {
                    const prod =
                      PRODUCTS_MASTER.find((p) => p.code === wo.productCode) || PRODUCTS_MASTER[0];
                    const stage = STAGE_DEFINITIONS[wo.currentStageIndex] || STAGE_DEFINITIONS[0];
                    const pct = Math.min(
                      100,
                      Math.round((wo.completedQty / (wo.requiredQty || 1)) * 100)
                    );

                    return (
                      <tr key={wo.woNumber} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-mono font-semibold text-blue-700 text-xs">
                            {wo.woNumber}
                          </div>
                          <div className="font-mono text-xs text-slate-500 mt-0.5">
                            {wo.batchNumber}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 max-w-xs">
                          <div className="font-semibold text-slate-900 truncate">{prod.name}</div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {wo.customer} · {wo.soRef}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="text-xs font-semibold text-slate-800">
                            Stage {stage.id}/10 · {stage.short}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">{wo.operator}</div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                          <div className="font-mono font-medium text-slate-800">{wo.machineId}</div>
                          <div className="text-slate-500 mt-0.5">
                            {wo.shift.split('(')[0].trim()}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                          <div className="text-xs font-bold text-slate-900">
                            {formatNum(wo.completedQty)} / {formatNum(wo.requiredQty)}
                          </div>
                          <div className="w-24 ml-auto bg-slate-200 rounded-full h-1.5 mt-1.5 overflow-hidden">
                            <div
                              className="bg-blue-600 h-1.5 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums text-xs font-semibold text-rose-700 whitespace-nowrap">
                          {formatNum(wo.wastageQty)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-block border text-xs font-semibold px-2.5 py-0.5 rounded-md ${getStatusStyle(
                              wo.status
                            )}`}
                          >
                            {wo.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openMesForWorkOrder(wo.woNumber)}
                            className="inline-flex items-center gap-1 bg-slate-900 hover:bg-blue-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                          >
                            <span>Open MES</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredOrders.map((wo) => {
                const prod =
                  PRODUCTS_MASTER.find((p) => p.code === wo.productCode) || PRODUCTS_MASTER[0];
                const stage = STAGE_DEFINITIONS[wo.currentStageIndex] || STAGE_DEFINITIONS[0];
                const pct = Math.min(
                  100,
                  Math.round((wo.completedQty / (wo.requiredQty || 1)) * 100)
                );

                return (
                  <div key={wo.woNumber} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-bold text-blue-700">{wo.woNumber}</p>
                        <p className="text-sm font-bold text-slate-900 mt-0.5">{prod.name}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {wo.customer} · {wo.soRef}
                        </p>
                      </div>
                      <span
                        className={`border text-xs font-semibold px-2 py-0.5 rounded-md whitespace-nowrap shrink-0 ${getStatusStyle(
                          wo.status
                        )}`}
                      >
                        {wo.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                      <div>
                        <span className="text-slate-400">Stage:</span>{' '}
                        <span className="font-semibold text-slate-800">
                          {stage.id}/10 ({stage.short})
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">Machine:</span>{' '}
                        <span className="font-mono font-medium text-slate-800">{wo.machineId}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Operator:</span>{' '}
                        <span className="font-medium text-slate-800">{wo.operator}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Wastage:</span>{' '}
                        <span className="font-semibold text-rose-700 tabular-nums">
                          {formatNum(wo.wastageQty)}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs tabular-nums">
                        <span className="text-slate-500">Completed Qty</span>
                        <span className="font-bold text-slate-900">
                          {formatNum(wo.completedQty)} / {formatNum(wo.requiredQty)} ({pct}%)
                        </span>
                      </div>
                      <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                        <div className="bg-blue-600 h-2 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openMesForWorkOrder(wo.woNumber)}
                      className="w-full inline-flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-blue-700 text-white text-xs font-semibold px-3 py-2.5 rounded-lg transition-colors cursor-pointer"
                    >
                      <span>Open 10-Stage MES Board</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
