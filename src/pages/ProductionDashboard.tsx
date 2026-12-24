import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  Layers,
  Search,
  ShoppingCart,
  Upload,
} from 'lucide-react';
import { CellColorKey } from '../components/CellColorKey';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatQty,
  getStatusStyle,
  TODAY_ISO,
} from '../data/initialErpData';
import {
  calculateOrderCostBreakdown,
  calculateOrderMrp,
  round2,
} from '../utils/costingEngine';
import {
  getCellKindStyle,
  getWorkOrderCompletionStats,
} from '../utils/lotEngine';
import { hasPermission } from '../utils/permissions';

export function ProductionDashboard() {
  const { user } = useAuth();
  const {
    state,
    setActiveTab,
    openMesForWorkOrder,
    openOrderDetails,
    openMoveModal,
    reconciliationAudit,
    exportErpJson,
    importErpJson,
    addToast,
  } = useErp();

  const canManageProducts = hasPermission(user?.role, 'manage_products');
  const canViewOrders = user?.role !== 'Operator';

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [itemFilter, setItemFilter] = useState('ALL');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Bug 9 fix: strictly scope Dashboard orders, wastage logs, and KPIs to selectedFy
  const fyWorkOrders = useMemo(
    () => state.workOrders.filter((w) => w.fy === state.selectedFy),
    [state.workOrders, state.selectedFy]
  );

  const fyWastageLogs = useMemo(
    () => state.wastageLogs.filter((l) => l.fy === state.selectedFy),
    [state.wastageLogs, state.selectedFy]
  );

  const fyMaterialIssues = useMemo(
    () => state.materialIssues.filter((m) => m.fy === state.selectedFy),
    [state.materialIssues, state.selectedFy]
  );

  const statsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getWorkOrderCompletionStats>>();
    for (const wo of fyWorkOrders) {
      map.set(wo.woNumber, getWorkOrderCompletionStats(wo, state.jobLots, state.items));
    }
    return map;
  }, [fyWorkOrders, state.jobLots, state.items]);

  const kpis = useMemo(() => {
    let activeOrders = 0;
    let totalWipValue = 0;
    let totalDeliveredPcs = 0;
    let totalRequiredPcs = 0;
    let fgValue = 0;

    for (const wo of fyWorkOrders) {
      const st = statsMap.get(wo.woNumber);
      if (!st) continue;
      if (wo.status !== 'Closed' && wo.status !== 'Completed') {
        activeOrders += 1;
      }
      if (wo.status !== 'Closed') {
        totalWipValue += st.wipValueInr;
      }
      if (wo.uom === 'pcs') {
        totalDeliveredPcs += st.completedQty;
        totalRequiredPcs += wo.requiredQty;
      }
      fgValue += st.fgValueInr;
    }

    // Bug 8 fix: NEVER add kg and pcs! Calculate wastage % separately by UOM.
    const pcsLogs = fyWastageLogs.filter((l) => l.uom === 'pcs');
    const kgLogs = fyWastageLogs.filter((l) => l.uom === 'kg');

    const pcsWasteQty = pcsLogs.reduce((s, l) => s + l.wastageQty, 0);
    const pcsInputBase =
      pcsLogs.reduce((s, l) => s + l.inputQty, 0) || totalRequiredPcs;
    const pcsWastagePct =
      pcsInputBase > 0 ? Number(((pcsWasteQty / pcsInputBase) * 100).toFixed(2)) : 0;

    const kgWasteQty = kgLogs.reduce((s, l) => s + l.wastageQty, 0);
    const kgInputBase =
      fyMaterialIssues.filter((m) => m.uom === 'kg').reduce((s, m) => s + m.consumedQty, 0) ||
      kgLogs.reduce((s, l) => s + l.inputQty, 0);
    const kgWastagePct =
      kgInputBase > 0 ? Number(((kgWasteQty / kgInputBase) * 100).toFixed(2)) : 0;

    const totalWastageValue = fyWastageLogs.reduce(
      (s, l) => s + l.wastageQty * l.ratePerUnit,
      0
    );

    const fyRootIdentities = reconciliationAudit.identities.filter((id) =>
      fyWorkOrders.some((w) => w.woNumber === id.woNo)
    );
    const fyBroken = fyRootIdentities.filter((i) => !i.isValid).length;

    return {
      activeOrders,
      totalOrders: fyWorkOrders.length,
      totalWipValue,
      totalDeliveredPcs,
      totalRequiredPcs,
      fgValue,
      pcsWasteQty,
      pcsWastagePct,
      kgWasteQty,
      kgWastagePct,
      totalWastageValue,
      fyLotRootsCount: fyRootIdentities.length,
      fyBroken,
    };
  }, [fyWorkOrders, statsMap, fyWastageLogs, fyMaterialIssues, reconciliationAudit.identities]);

  const filteredWorkOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fyWorkOrders.filter((wo) => {
      if (statusFilter !== 'ALL' && wo.status !== statusFilter) return false;
      if (itemFilter !== 'ALL' && wo.productCode !== itemFilter) return false;
      if (!q) return true;
      const item = state.items.find((i) => i.code === wo.productCode);
      return (
        wo.woNumber.toLowerCase().includes(q) ||
        wo.batchNumber.toLowerCase().includes(q) ||
        wo.customer.toLowerCase().includes(q) ||
        wo.soRef.toLowerCase().includes(q) ||
        (item?.name || '').toLowerCase().includes(q)
      );
    });
  }, [fyWorkOrders, statusFilter, itemFilter, searchQuery, state.items]);

  const lowStockItems = useMemo(
    () => state.items.filter((i) => i.stockFree < i.minStock),
    [state.items]
  );

  // Global End-to-End Customer Order, Inventory Valuation & Profit KPIs
  const erpOverview = useMemo(() => {
    const orders = state.customerOrders;
    const closedStatuses = new Set(['Delivered', 'Closed', 'Cancelled']);
    const pendingOrders = orders.filter((o) => !closedStatuses.has(o.status));
    const delayedOrders = pendingOrders.filter(
      (o) => o.expectedDeliveryDate && o.expectedDeliveryDate < TODAY_ISO
    );

    let totalOrderValue = 0;
    let totalRealizedRevenue = 0;
    let totalNetProfit = 0;
    const shortageItems: Array<{ orderId: string; itemCode: string; itemName: string; shortageQty: number; uom: string }> = [];

    for (const o of orders) {
      if (o.status !== 'Cancelled') {
        totalOrderValue += o.orderValue;
        const cb = calculateOrderCostBreakdown(o, state);
        totalRealizedRevenue += cb.realizedRevenue;
        totalNetProfit += cb.netProfit;
      }
      if (!closedStatuses.has(o.status)) {
        const mrp = calculateOrderMrp(o, state.items, orders);
        for (const line of mrp) {
          if (line.shortageQty > 0) {
            shortageItems.push({
              orderId: o.orderId,
              itemCode: line.childItemCode,
              itemName: line.itemName,
              shortageQty: line.shortageQty,
              uom: line.uom,
            });
          }
        }
      }
    }

    const rawStockValue = state.items
      .filter((i) => i.category === 'Raw Materials' || i.category === 'Components' || i.type === 'raw' || i.type === 'part')
      .reduce((s, i) => s + i.stockFree * (i.avgCost || i.unitRate), 0);

    const fgStockValue = state.items
      .filter((i) => i.category === 'Finished Goods' || i.type === 'finished')
      .reduce((s, i) => s + i.stockFree * (i.avgCost || i.unitRate), 0);

    return {
      totalOrders: orders.length,
      pendingCount: pendingOrders.length,
      delayedCount: delayedOrders.length,
      totalOrderValue: round2(totalOrderValue),
      totalRealizedRevenue: round2(totalRealizedRevenue),
      totalNetProfit: round2(totalNetProfit),
      rawStockValue: round2(rawStockValue),
      fgStockValue: round2(fgStockValue),
      shortageItems,
    };
  }, [state]);

  const handleExport = () => {
    try {
      const jsonText = exportErpJson();
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sky-king-erp-${state.selectedFy.replace(/\s+/g, '-').toLowerCase()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addToast('Exported ERP snapshot JSON.', 'success');
    } catch {
      addToast('Could not download JSON snapshot.', 'error');
    }
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        importErpJson(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Page Title & JSON Snapshot Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Production Control — {state.selectedFy}
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Lot-reconciled shopfloor overview. Completion %, WIP value, and wastage are scoped strictly to{' '}
            <span className="font-semibold text-slate-700">{state.selectedFy}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageProducts && (
            <button
              type="button"
              onClick={() => setActiveTab('products')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-800 cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Add / Setup Products</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImport}
            className="hidden"
            aria-label="Import ERP snapshot file"
          />
        </div>
      </div>

      {/* Executive End-to-End ERP Strip */}
      {canViewOrders && (
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className="text-left bg-white hover:bg-slate-50 rounded-xl border border-slate-200 p-4 sm:p-5 space-y-1.5 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-500">Customer Orders</p>
              <ClipboardList className="w-4 h-4 text-blue-700 shrink-0" />
            </div>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">
              {erpOverview.totalOrders}{' '}
              <span className="text-sm font-medium text-slate-500">
                ({erpOverview.pendingCount} active)
              </span>
            </p>
            <p className="text-xs text-slate-600 tabular-nums flex items-center justify-between">
              <span>
                Book: <strong className="font-mono">{formatINR(erpOverview.totalOrderValue)}</strong>
                {erpOverview.delayedCount > 0 && (
                  <span className="text-rose-700 font-semibold ml-1.5">
                    · {erpOverview.delayedCount} delayed
                  </span>
                )}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('materials')}
            className="text-left bg-white hover:bg-slate-50 rounded-xl border border-slate-200 p-4 sm:p-5 space-y-1.5 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-slate-500">Inventory Valuation (Free)</p>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">
              {formatINR(erpOverview.rawStockValue)}
            </p>
            <p className="text-xs text-slate-600 font-mono tabular-nums">
              RM/Comp · FG Value: {formatINR(erpOverview.fgStockValue)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className="text-left bg-white hover:bg-slate-50 rounded-xl border border-slate-200 p-4 sm:p-5 space-y-1.5 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-slate-500">Order Revenue & Net Profit</p>
            <p
              className={`text-2xl font-bold tabular-nums ${
                erpOverview.totalNetProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {erpOverview.totalNetProfit >= 0 ? '+' : ''}
              {formatINR(erpOverview.totalNetProfit)}
            </p>
            <p className="text-xs text-slate-600 font-mono tabular-nums">
              Realized Sales: {formatINR(erpOverview.totalRealizedRevenue)}
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              erpOverview.shortageItems.length > 0
                ? openOrderDetails(erpOverview.shortageItems[0].orderId)
                : setActiveTab('procurement')
            }
            className={`text-left rounded-xl border p-4 sm:p-5 space-y-1.5 transition-colors cursor-pointer ${
              erpOverview.shortageItems.length > 0
                ? 'bg-amber-50/70 hover:bg-amber-50 border-amber-200'
                : 'bg-white hover:bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-600">Material Shortages & Low Stock</p>
              <ShoppingCart className="w-4 h-4 text-amber-700 shrink-0" />
            </div>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">
              {erpOverview.shortageItems.length}{' '}
              <span className="text-sm font-medium text-slate-500">
                MRP / {lowStockItems.length} min
              </span>
            </p>
            <p className="text-xs text-slate-600 truncate">
              {erpOverview.shortageItems.length > 0
                ? `${erpOverview.shortageItems[0].orderId}: ${erpOverview.shortageItems[0].itemName} (${erpOverview.shortageItems[0].shortageQty} ${erpOverview.shortageItems[0].uom})`
                : 'All active orders covered by stock'}
            </p>
          </button>
        </section>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">
            Orders & Output ({state.selectedFy})
          </p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.activeOrders}{' '}
            <span className="text-sm font-medium text-slate-500">
              active / {kpis.totalOrders} total
            </span>
          </p>
          <p className="text-xs font-mono text-slate-600 tabular-nums">
            Delivered FG: {formatQty(kpis.totalDeliveredPcs, 'pcs')} / {formatQty(kpis.totalRequiredPcs, 'pcs')} pcs
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">
            Active WIP Value
          </p>
          <p className="text-2xl font-bold text-slate-900 tabular-nums">
            {formatINR(kpis.totalWipValue)}
          </p>
          <p className="text-xs font-mono text-slate-600 tabular-nums">
            FG Delivered: {formatINR(kpis.fgValue)} · Excl. scrap
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-2">
          <p className="text-xs font-semibold text-slate-500">
            Wastage by UOM ({state.selectedFy})
          </p>
          <div className="flex items-baseline gap-4 tabular-nums">
            <div>
              <p className="text-xl font-bold text-rose-700">{kpis.pcsWastagePct}%</p>
              <p className="text-[11px] font-mono text-slate-500">
                {formatQty(kpis.pcsWasteQty, 'pcs')} pcs
              </p>
            </div>
            <div className="h-7 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <p className="text-xl font-bold text-amber-700">{kpis.kgWastagePct}%</p>
              <p className="text-[11px] font-mono text-slate-500">
                {formatQty(kpis.kgWasteQty, 'kg')} kg
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Scrap Cost (same-unit): <strong>{formatINR(kpis.totalWastageValue)}</strong>
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-2">
          <p className="text-xs font-semibold text-slate-500">
            Lot Tree Reconciliation ({state.selectedFy})
          </p>
          <div className="flex items-center gap-2">
            {kpis.fyBroken === 0 ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <p className="text-lg font-bold text-slate-900">
              {kpis.fyBroken === 0
                ? `${kpis.fyLotRootsCount} / ${kpis.fyLotRootsCount} Balanced`
                : `${kpis.fyBroken} Broken`}
            </p>
          </div>
          <p className="text-xs text-slate-500">
            Free + WIP + Scrap + Delivered + Returned = Initial
          </p>
        </div>
      </section>

      {/* Work Orders Table */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Work Orders — {state.selectedFy}
            </h3>
            <div className="mt-1">
              <CellColorKey compact />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:flex-initial min-w-[210px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="dash-search" className="sr-only">
                Search work orders
              </label>
              <input
                id="dash-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search WO, customer, SO..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="dash-status-filter" className="sr-only">
                Filter by status
              </label>
              <select
                id="dash-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">All Statuses</option>
                <option value="Ready for Production">Ready for Production</option>
                <option value="Material Pending">Material Pending</option>
                <option value="In Progress">In Progress</option>
                <option value="Quality Inspection">Quality Inspection</option>
                <option value="Rework Required">Rework Required</option>
                <option value="Completed">Completed</option>
                <option value="Closed">Closed</option>
              </select>
            </div>

            <div>
              <label htmlFor="dash-item-filter" className="sr-only">
                Filter by item
              </label>
              <select
                id="dash-item-filter"
                value={itemFilter}
                onChange={(e) => setItemFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs sm:text-sm max-w-[210px] focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">All Catalogue Items</option>
                {state.items
                  .filter((it) => it.type !== 'raw')
                  .map((it) => (
                    <option key={it.code} value={it.code}>
                      {it.code} — {it.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Work Order & Date</th>
                <th className="py-3 px-4">Customer & Item</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Required</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Free</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">In WIP</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Final Delivered</th>
                <th className="py-3 px-4 whitespace-nowrap">Completion</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
              {filteredWorkOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No Work Orders found in {state.selectedFy} matching your filters.
                  </td>
                </tr>
              ) : (
                filteredWorkOrders.map((wo) => {
                  const st = statsMap.get(wo.woNumber);
                  const item = state.items.find((i) => i.code === wo.productCode);
                  const kind = wo.dataSource === 'seeded' ? 'seeded' : 'user';
                  const hasMovable = (st?.freeQty || 0) + (st?.wipQty || 0) > 0;

                  return (
                    <tr key={wo.woNumber} className="hover:bg-slate-50/70">
                      <td className={`py-3 px-4 whitespace-nowrap ${getCellKindStyle(kind)}`}>
                        <p className="font-mono font-bold text-slate-900">{wo.woNumber}</p>
                        <p className="text-xs text-slate-500 font-mono">
                          {formatDateDDMMMYYYY(wo.createdAt)} · {wo.soRef}
                        </p>
                      </td>
                      <td className={`py-3 px-4 min-w-[210px] max-w-[290px] ${getCellKindStyle(kind)}`}>
                        <p className="font-semibold text-slate-900 truncate">{wo.customer}</p>
                        <p className="text-xs text-slate-500 truncate">
                          <span className="font-mono">{wo.productCode}</span> — {item?.name || wo.productCode}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatQty(wo.requiredQty, wo.uom)} {wo.uom}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                          'formula'
                        )}`}
                      >
                        {formatQty(st?.freeQty || 0, wo.uom)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                          'formula'
                        )}`}
                      >
                        {formatQty(st?.wipQty || 0, wo.uom)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                          'formula'
                        )}`}
                      >
                        {formatQty(st?.completedQty || 0, wo.uom)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap min-w-[130px]">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-blue-600 rounded-full"
                              style={{ width: `${st?.completionPct || 0}%` }}
                            />
                          </div>
                          <span className="font-mono text-xs font-semibold tabular-nums">
                            {st?.completionPct || 0}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block border text-xs font-semibold px-2 py-0.5 rounded-md ${getStatusStyle(
                            wo.status
                          )}`}
                        >
                          {wo.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {wo.status !== 'Closed' && hasMovable && (
                            <button
                              type="button"
                              onClick={() => openMoveModal(wo.woNumber)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              <span>Move</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openMesForWorkOrder(wo.woNumber)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            <span>WIP Matrix</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Warehouse Low Free Stock Watchlist */}
      {lowStockItems.length > 0 && (
        <section className="bg-white rounded-xl border border-amber-200 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Warehouse Free Stock Below Reorder Level ({lowStockItems.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {lowStockItems.map((it) => (
              <div
                key={it.code}
                className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-mono font-bold text-slate-900">{it.code}</p>
                  <p className="text-slate-700 truncate">{it.name}</p>
                  <p className="text-slate-500 mt-0.5">{it.supplier}</p>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <p className="font-bold text-rose-700">
                    {formatQty(it.stockFree, it.uom)} {it.uom}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Min: {formatQty(it.minStock, it.uom)} {it.uom}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
