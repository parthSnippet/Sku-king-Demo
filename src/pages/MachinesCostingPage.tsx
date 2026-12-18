import { useMemo } from 'react';
import { AlertTriangle, Clock, Factory, IndianRupee } from 'lucide-react';
import { CellColorKey } from '../components/CellColorKey';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatQty,
  formatSignedINR,
  TODAY_ISO,
} from '../data/initialErpData';
import {
  computeCycleTimeVariance,
  getCellKindStyle,
  getLatestBomForItem,
  getWorkOrderCompletionStats,
  isMaintenanceOverdue,
} from '../utils/lotEngine';

const ALL_FINANCIAL_YEARS = ['FY 2024-25', 'FY 2025-26', 'FY 2026-27'];

export function MachinesCostingPage() {
  const { state, toggleMachineStatus } = useErp();

  const fyWorkOrders = useMemo(
    () => state.workOrders.filter((w) => w.fy === state.selectedFy),
    [state.workOrders, state.selectedFy]
  );

  // Batch Costing scoped to selectedFy — Bug 4 fix: NO revenue or margin when goodOutput === 0!
  const costingRows = useMemo(() => {
    return fyWorkOrders.map((wo) => {
      const item = state.items.find((i) => i.code === wo.productCode);
      const stats = getWorkOrderCompletionStats(wo, state.jobLots, state.items);
      const goodOutput = stats.completedQty;

      // Actual posted material issues for this WO
      const postedIssues = state.materialIssues.filter((m) => m.woNumber === wo.woNumber);
      let materialCost = postedIssues.reduce(
        (s, m) => s + m.consumedQty * m.unitRate,
        0
      );

      // If no explicit material issue posted yet, only apply BOM std cost on manufactured good+scrap output (never unstarted orders)
      if (postedIssues.length === 0 && goodOutput + stats.scrapQty > 0) {
        const bom = getLatestBomForItem(wo.productCode, state.boms, wo.createdAt);
        if (bom) {
          for (const line of bom.lines) {
            const child = state.items.find((i) => i.code === line.childItemCode);
            if (!child) continue;
            materialCost +=
              (goodOutput + stats.scrapQty) *
              line.qtyPer *
              (1 + (line.scrapPct || 0) / 100) *
              child.unitRate;
          }
        }
      }

      const wastageCost = state.wastageLogs
        .filter((w) => w.woNumber === wo.woNumber)
        .reduce((s, w) => s + w.wastageQty * w.ratePerUnit, 0);

      const conversionCost = wo.labourCost + wo.machineCost + wo.overheadCost;
      const totalCost = Math.round(materialCost + conversionCost + wastageCost);

      const hasGoodOutput = goodOutput > 0;
      const revenue = hasGoodOutput
        ? Math.round(goodOutput * (item?.sellingPrice || 0))
        : null;
      const netProfit = revenue !== null ? revenue - totalCost : null;
      const marginPct =
        revenue !== null && revenue > 0
          ? Number((((revenue - totalCost) / revenue) * 100).toFixed(1))
          : null;

      return {
        wo,
        item,
        goodOutput,
        materialCost: Math.round(materialCost),
        conversionCost,
        wastageCost: Math.round(wastageCost),
        totalCost,
        revenue,
        netProfit,
        marginPct,
      };
    });
  }, [fyWorkOrders, state.items, state.jobLots, state.materialIssues, state.boms, state.wastageLogs]);

  // Dynamic FY Comparison computed from actual records across all years
  const fyComparison = useMemo(() => {
    return ALL_FINANCIAL_YEARS.map((fy) => {
      const orders = state.workOrders.filter((w) => w.fy === fy);
      let goodRevenue = 0;
      let totalCost = 0;
      let deliveredPcs = 0;

      for (const wo of orders) {
        const item = state.items.find((i) => i.code === wo.productCode);
        const st = getWorkOrderCompletionStats(wo, state.jobLots, state.items);
        if (wo.uom === 'pcs') deliveredPcs += st.completedQty;
        if (st.completedQty > 0) {
          goodRevenue += st.completedQty * (item?.sellingPrice || 0);
        }
        const issuesCost = state.materialIssues
          .filter((m) => m.woNumber === wo.woNumber)
          .reduce((s, m) => s + m.consumedQty * m.unitRate, 0);
        const wasteCost = state.wastageLogs
          .filter((w) => w.woNumber === wo.woNumber)
          .reduce((s, w) => s + w.wastageQty * w.ratePerUnit, 0);
        totalCost +=
          issuesCost + wasteCost + wo.labourCost + wo.machineCost + wo.overheadCost;
      }

      const profit = Math.round(goodRevenue - totalCost);
      const margin =
        goodRevenue > 0 ? Number(((profit / goodRevenue) * 100).toFixed(1)) : 0;

      return {
        fy,
        orderCount: orders.length,
        deliveredPcs,
        revenue: Math.round(goodRevenue),
        totalCost: Math.round(totalCost),
        profit,
        margin,
      };
    });
  }, [state.workOrders, state.items, state.jobLots, state.materialIssues, state.wastageLogs]);

  const cycleVarianceRows = useMemo(
    () =>
      computeCycleTimeVariance(
        state.lotTransactions.filter((t) =>
          fyWorkOrders.some((w) => w.woNumber === t.woNo)
        ),
        state.workOrders
      ),
    [state.lotTransactions, fyWorkOrders, state.workOrders]
  );

  const overdueCount = useMemo(
    () => state.machines.filter((m) => isMaintenanceOverdue(m.nextMaintenance, TODAY_ISO)).length,
    [state.machines]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Machines, Cycle Time & Batch Costing ({state.selectedFy})
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Maintenance dates compared against {formatDateDDMMMYYYY(TODAY_ISO)}. Revenue and margins apply strictly to final-op good output.
          </p>
        </div>
        <CellColorKey compact />
      </div>

      {/* Overdue Maintenance Alert Strip */}
      {overdueCount > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 flex items-center gap-3 text-xs sm:text-sm text-rose-900"
        >
          <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0" />
          <p>
            <strong>Maintenance Overdue Alert:</strong> {overdueCount} machine(s) have preventive maintenance dates prior to{' '}
            <span className="font-mono font-semibold">{formatDateDDMMMYYYY(TODAY_ISO)}</span>. Schedule servicing immediately.
          </p>
        </div>
      )}

      {/* Shopfloor Machine Fleet Grid */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Factory className="w-4 h-4 text-slate-700" />
          <h3 className="text-base font-bold text-slate-900">Shopfloor Machines & Utilization</h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {state.machines.map((m) => {
            const overdue = isMaintenanceOverdue(m.nextMaintenance, TODAY_ISO);
            const statusClass =
              m.status === 'Running'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : m.status === 'Idle'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-rose-50 text-rose-800 border-rose-200';
            return (
              <div
                key={m.id}
                className={`bg-white rounded-xl border p-4 space-y-3 ${
                  overdue ? 'border-rose-300' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-bold text-slate-500">{m.id}</p>
                    <p className="text-sm font-bold text-slate-900 leading-snug mt-0.5">{m.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleMachineStatus(m.id)}
                    className={`border text-xs font-semibold px-2 py-0.5 rounded-md shrink-0 cursor-pointer ${statusClass}`}
                  >
                    {m.status}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums pt-2 border-t border-slate-100">
                  <div>
                    <span className="text-slate-500 block">Utilization</span>
                    <strong>{m.utilization}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Hourly Rate</span>
                    <strong>{formatINR(m.hourlyCost)}/hr</strong>
                  </div>
                </div>

                <div
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-mono flex items-center justify-between ${
                    overdue
                      ? 'bg-rose-100 text-rose-900 font-bold'
                      : 'bg-slate-50 text-slate-700'
                  }`}
                >
                  <span>Next Maint: {formatDateDDMMMYYYY(m.nextMaintenance)}</span>
                  {overdue && <span>OVERDUE</span>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Batch Costing Table (Bug 4 & +/- Format Fixes) */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-emerald-700" />
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Work Order Costing & Margin ({state.selectedFy})
            </h3>
            <p className="text-xs text-slate-500">
              Orders with 0 final-op good output display no revenue or gross margin. Profit carries leading +, loss carries leading −.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="py-3 px-4">Work Order</th>
                <th className="py-3 px-4 text-right">Final Good Output</th>
                <th className="py-3 px-4 text-right">Material Cost</th>
                <th className="py-3 px-4 text-right">Lab/Mach/OH</th>
                <th className="py-3 px-4 text-right">Wastage Cost</th>
                <th className="py-3 px-4 text-right">Total Cost</th>
                <th className="py-3 px-4 text-right">Realized Revenue</th>
                <th className="py-3 px-4 text-right">Profit / Loss & Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {costingRows.map((row) => (
                <tr key={row.wo.woNumber} className="hover:bg-slate-50">
                  <td className="py-3 px-4 whitespace-nowrap">
                    <p className="font-mono font-bold text-slate-900">{row.wo.woNumber}</p>
                    <p className="text-[11px] text-slate-500">{row.wo.customer}</p>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatQty(row.goodOutput, row.wo.uom)} / {formatQty(row.wo.requiredQty, row.wo.uom)}{' '}
                    {row.wo.uom}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatINR(row.materialCost)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatINR(row.conversionCost)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700">
                    {formatINR(row.wastageCost)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums ${getCellKindStyle(
                      'formula'
                    )}`}
                  >
                    {formatINR(row.totalCost)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {row.revenue !== null ? (
                      formatINR(row.revenue)
                    ) : (
                      <span className="text-slate-400">— (0 output)</span>
                    )}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                      'formula'
                    )}`}
                  >
                    {row.netProfit !== null && row.marginPct !== null ? (
                      <span
                        className={
                          row.netProfit >= 0 ? 'text-emerald-800 font-bold' : 'text-rose-700 font-bold'
                        }
                      >
                        {formatSignedINR(row.netProfit)} ({row.marginPct >= 0 ? '+' : ''}
                        {row.marginPct}%)
                      </span>
                    ) : (
                      <span className="text-slate-500 font-normal">No good output yet</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dynamic Multi-Year Financial Comparison + Cycle Time Variance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-6 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-base font-bold text-slate-900">
              Dynamic Financial Year Comparison (Computed from Orders)
            </h3>
            <p className="text-xs text-slate-500">
              Calculated live across preserved historical and current FY records.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Financial Year</th>
                  <th className="py-2.5 px-3 text-right">WOs / FG (pcs)</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-3 text-right">Total Cost</th>
                  <th className="py-2.5 px-3 text-right">Profit / Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fyComparison.map((row) => {
                  const isCurrent = row.fy === state.selectedFy;
                  return (
                    <tr key={row.fy} className={isCurrent ? 'bg-blue-50/50 font-semibold' : ''}>
                      <td className="py-2.5 px-3 font-mono text-slate-900">
                        {row.fy} {isCurrent ? '(Selected)' : ''}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {row.orderCount} / {formatQty(row.deliveredPcs, 'pcs')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatINR(row.revenue)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatINR(row.totalCost)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                          row.profit >= 0 ? 'text-emerald-800' : 'text-rose-700'
                        }`}
                      >
                        {formatSignedINR(row.profit)} ({row.margin}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="xl:col-span-6 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Cycle Time Recording — Standard vs Actual ({state.selectedFy})
              </h3>
              <p className="text-xs text-slate-500">
                Records actual cycle & setup times per lot movement (capacity scheduling is scoped for Phase 2).
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Work Order & Op</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Std / Actual Cycle</th>
                  <th className="py-2.5 px-3 text-right">Setup (Std/Act)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cycleVarianceRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      No operation cycle times recorded in {state.selectedFy} yet.
                    </td>
                  </tr>
                ) : (
                  cycleVarianceRows.map((c, idx) => (
                    <tr key={`${c.woNo}-${c.opSeq}-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <p className="font-mono font-bold text-slate-900">{c.woNo}</p>
                        <p className="text-[11px] text-slate-600">{c.opName}</p>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatQty(c.qtyMoved, 'pcs')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {c.stdCycleSec}s / <strong>{c.actualCycleSec}s</strong>{' '}
                        <span
                          className={
                            c.varianceSecPerPc <= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }
                        >
                          ({c.varianceSecPerPc > 0 ? `+${c.varianceSecPerPc}` : c.varianceSecPerPc}s)
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {c.stdSetupMin}m / {c.actualSetupMin}m
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
