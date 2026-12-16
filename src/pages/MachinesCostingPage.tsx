import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import {
  FINANCIAL_YEARS_DATA,
  formatINR,
  formatNum,
  PRODUCTS_MASTER,
} from '../data/initialErpData';

export function MachinesCostingPage() {
  const { state, toggleMachineStatus } = useErp();

  const [costingWoNumber, setCostingWoNumber] = useState(
    state.workOrders[0]?.woNumber || 'SKP-WO-2026-00101'
  );

  const inspectedWo = useMemo(
    () =>
      state.workOrders.find((w) => w.woNumber === costingWoNumber) || state.workOrders[0],
    [state.workOrders, costingWoNumber]
  );

  const costing = useMemo(() => {
    if (!inspectedWo) return null;
    const prod =
      PRODUCTS_MASTER.find((p) => p.code === inspectedWo.productCode) || PRODUCTS_MASTER[0];
    const rm =
      state.rawMaterials.find((r) => r.code === prod.rmCode) || state.rawMaterials[0];

    const rmCost = Math.round(inspectedWo.rmConsumedKg * rm.ratePerKg);
    const totalCost =
      rmCost + inspectedWo.labourCost + inspectedWo.machineCost + inspectedWo.overheadCost;
    const activeUnits = Math.max(1, inspectedWo.completedQty || inspectedWo.requiredQty);
    const costPerUnit = totalCost / activeUnits;
    const revenue = activeUnits * prod.unitPrice;
    const grossProfit = revenue - totalCost;
    const grossMarginPct = revenue > 0 ? ((grossProfit / revenue) * 100).toFixed(1) : '0.0';

    return {
      prod,
      rmCost,
      totalCost,
      activeUnits,
      costPerUnit,
      revenue,
      grossProfit,
      grossMarginPct,
    };
  }, [inspectedWo, state.rawMaterials]);

  const fyRows = useMemo(() => {
    const [fy24, fy25, fy26] = FINANCIAL_YEARS_DATA;
    return [
      {
        label: 'Production Work Orders',
        v24: String(fy24.totalOrders),
        v25: String(fy25.totalOrders),
        v26: String(fy26.totalOrders),
        trend: '+28.2%',
      },
      {
        label: 'Manufacturing Volume',
        v24: fy24.productionVolume,
        v25: fy25.productionVolume,
        v26: fy26.productionVolume,
        trend: '+34.9%',
      },
      {
        label: 'Raw Material Cost',
        v24: formatINR(fy24.rmCost),
        v25: formatINR(fy25.rmCost),
        v26: formatINR(fy26.rmCost),
        trend: '+29.8%',
      },
      {
        label: 'Wastage Rate',
        v24: `${fy24.wastagePct}%`,
        v25: `${fy25.wastagePct}%`,
        v26: `${fy26.wastagePct}%`,
        trend: '-0.7% pts',
      },
      {
        label: 'Machine Utilization',
        v24: `${fy24.machineUtil}%`,
        v25: `${fy25.machineUtil}%`,
        v26: `${fy26.machineUtil}%`,
        trend: '+6.7% pts',
      },
      {
        label: 'Gross Margin',
        v24: `${fy24.grossMarginPct}%`,
        v25: `${fy25.grossMarginPct}%`,
        v26: `${fy26.grossMarginPct}%`,
        trend: '+3.6% pts',
      },
      {
        label: 'Annual Net Profit',
        v24: formatINR(fy24.netProfit),
        v25: formatINR(fy25.netProfit),
        v26: formatINR(fy26.netProfit),
        trend: '+49.9%',
      },
    ];
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
          Machines, Batch Costing & Financial Year Analytics
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Monitor floor machine utilization, inspect unit economics per batch, and compare multi-year plant profitability.
        </p>
      </div>

      {/* Floor Machines */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900">Shopfloor Machine Monitor</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Cycle a machine between Running, Idle, and Maintenance to test floor scheduling updates.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500">Shapar Floor · 4 Lines</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {state.machines.map((m) => {
            const statusClass =
              m.status === 'Running'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : m.status === 'Idle'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-rose-50 text-rose-800 border-rose-200';

            return (
              <div
                key={m.id}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-mono text-xs font-bold text-slate-600">{m.id}</span>
                    <span
                      className={`border text-xs font-semibold px-2 py-0.5 rounded-md ${statusClass}`}
                    >
                      {m.status}
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 leading-snug">{m.name}</h4>
                  <p className="text-xs text-slate-500 mt-1">
                    {m.category} · <span className="font-mono text-slate-700">{m.speed}</span>
                  </p>
                </div>

                <div className="space-y-2 text-xs tabular-nums">
                  <div className="flex justify-between text-slate-700">
                    <span>Utilization</span>
                    <span className="font-bold">{m.utilization}%</span>
                  </div>
                  <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-blue-600 h-2 rounded-full transition-all"
                      style={{ width: `${m.utilization}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-slate-500 pt-1">
                    <span>Downtime: {m.downtimeHrs} hrs</span>
                    <span>Maint: {m.nextMaintenance}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Power: {m.powerKw} kW</span>
                    <span>Rate: {formatINR(m.hourlyCost)}/hr</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => toggleMachineStatus(m.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Cycle Status</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Batch Costing & Profitability */}
      {inspectedWo && costing && (
        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Order Costing & Gross Margin Analysis
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Breaks down raw material, labour, machine hours, and overheads for any work order.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <label htmlFor="costing-wo" className="text-xs font-semibold text-slate-600">
                Inspect Order
              </label>
              <select
                id="costing-wo"
                value={inspectedWo.woNumber}
                onChange={(e) => setCostingWoNumber(e.target.value)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {state.workOrders.map((w) => (
                  <option key={w.woNumber} value={w.woNumber}>
                    {w.woNumber} ({w.batchNumber})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5 text-sm">
              <p className="text-xs font-semibold text-slate-500">Cost Components (₹)</p>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">
                  Raw Material ({formatNum(inspectedWo.rmConsumedKg)} kg)
                </span>
                <span className="font-semibold text-slate-900">{formatINR(costing.rmCost)}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Direct & Shift Labour</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(inspectedWo.labourCost)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Machine ({inspectedWo.machineId})</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(inspectedWo.machineCost)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Factory Overheads</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(inspectedWo.overheadCost)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums pt-2.5 border-t border-slate-200 font-bold text-slate-900">
                <span>Total Batch Cost</span>
                <span>{formatINR(costing.totalCost)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-2.5 text-sm">
              <p className="text-xs font-semibold text-slate-500">Unit Economics</p>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Actual Cost / Unit</span>
                <span className="font-bold text-blue-700">{formatINR(costing.costPerUnit)}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Standard BOM Cost / Unit</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(costing.prod.stdCost)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Selling Price / Unit</span>
                <span className="font-semibold text-slate-900">
                  {formatINR(costing.prod.unitPrice)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-slate-600">Wastage Units Logged</span>
                <span className="font-semibold text-rose-700">
                  {formatNum(inspectedWo.wastageQty)}
                </span>
              </div>
              <div className="flex justify-between tabular-nums pt-2.5 border-t border-slate-200 text-xs text-slate-500">
                <span>Units Evaluated</span>
                <span className="font-semibold text-slate-800">
                  {formatNum(costing.activeUnits)} units
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900 text-white p-5 flex flex-col justify-between space-y-4">
              <div>
                <p className="text-xs font-medium text-amber-300">Estimated Order Profitability</p>
                <p className="text-3xl font-bold mt-1 tabular-nums">
                  {costing.grossMarginPct}%{' '}
                  <span className="text-sm font-normal text-slate-300">Gross Margin</span>
                </p>
              </div>
              <div className="text-xs sm:text-sm space-y-1.5 tabular-nums border-t border-slate-800 pt-3">
                <div className="flex justify-between">
                  <span className="text-slate-400">Projected Order Value</span>
                  <span className="font-semibold">{formatINR(costing.revenue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Gross Profit</span>
                  <span className="text-emerald-400 font-bold">
                    {formatINR(costing.grossProfit)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Financial Year Comparison */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200">
          <h3 className="text-base font-bold text-slate-900">
            Financial Year Manufacturing Comparison
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Side-by-side historical records across FY 2024-25, FY 2025-26, and FY 2026-27 (YTD).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">Metric</th>
                <th className="py-3 px-4 text-right">FY 2024-25</th>
                <th className="py-3 px-4 text-right">FY 2025-26</th>
                <th className="py-3 px-4 text-right">FY 2026-27 (YTD)</th>
                <th className="py-3 px-4 text-right">YoY Trend (25→26)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fyRows.map((row) => (
                <tr key={row.label} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                    {row.label}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                    {row.v24}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-slate-800 font-medium whitespace-nowrap">
                    {row.v25}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums font-bold text-blue-700 whitespace-nowrap">
                    {row.v26}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-emerald-700 whitespace-nowrap">
                    {row.trend}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
