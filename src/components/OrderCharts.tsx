import { CustomerOrder, ErpPersistentState } from '../types/erp';
import { formatINR } from '../data/initialErpData';
import { OrderCostBreakdown } from '../utils/costingEngine';

interface OrderChartsProps {
  order: CustomerOrder;
  breakdown: OrderCostBreakdown;
  state: ErpPersistentState;
}

export function OrderCharts({ order, breakdown, state }: OrderChartsProps) {
  // 1. Estimated vs Actual Cost
  const maxEstAct = Math.max(1, breakdown.estimatedTotalCost, breakdown.totalActualOrderCost);
  const estPct = (breakdown.estimatedTotalCost / maxEstAct) * 100;
  const actPct = (breakdown.totalActualOrderCost / maxEstAct) * 100;

  // 2. Material Cost Breakdown
  const linkedWos = new Set(order.linkedWoNumbers);
  const matTotals = new Map<string, number>();
  for (const mi of state.materialIssues) {
    if (mi.orderId === order.orderId || linkedWos.has(mi.woNumber)) {
      matTotals.set(mi.itemCode, (matTotals.get(mi.itemCode) || 0) + mi.consumedQty * mi.unitRate);
    }
  }
  const matBars = Array.from(matTotals.entries())
    .map(([code, cost]) => {
      const it = state.items.find((i) => i.code === code);
      return { label: it ? it.name.slice(0, 22) : code, cost: Math.round(cost) };
    })
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 6);
  const maxMat = Math.max(1, ...matBars.map((b) => b.cost));

  // 3. Labour vs Machine Cost
  const maxLM = Math.max(1, breakdown.labourCost, breakdown.machineCost);
  const labPct = (breakdown.labourCost / maxLM) * 100;
  const machPct = (breakdown.machineCost / maxLM) * 100;

  // 4. Expense Category Breakdown
  const expCategories = [
    { label: 'Direct Materials', value: breakdown.directMaterialCost, color: 'bg-slate-800' },
    { label: 'Labour Cost', value: breakdown.labourCost, color: 'bg-blue-700' },
    { label: 'Machine Cost', value: breakdown.machineCost, color: 'bg-sky-600' },
    { label: 'Prod. Overheads', value: breakdown.productionOverheads, color: 'bg-indigo-600' },
    { label: 'Packaging', value: breakdown.packagingTotalCost, color: 'bg-teal-600' },
    { label: 'Delivery & Logistics', value: breakdown.deliveryCost + breakdown.procurementLogisticsCost, color: 'bg-amber-600' },
    { label: 'Wastage (net scrap)', value: Math.max(0, breakdown.wastageCost - breakdown.scrapRecoveries), color: 'bg-rose-600' },
    { label: 'Other Expenses', value: breakdown.otherExpenses, color: 'bg-slate-500' },
  ].filter((e) => e.value > 0);
  const totalExpSum = Math.max(1, expCategories.reduce((s, e) => s + e.value, 0));

  // 5. Profitability vs Revenue
  const revBase = breakdown.profitRevenue;
  const costBase = breakdown.profitCost;
  const maxRevCost = Math.max(1, revBase, costBase);
  const cancelled = order.status === 'Cancelled';

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {/* 1. Estimated vs Actual */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h4 className="text-xs font-bold text-slate-900">1. Estimated vs Actual Cost</h4>
        <div className="space-y-3 text-xs font-mono tabular-nums">
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">Estimated Total</span>
              <span className="font-semibold text-slate-900">{formatINR(breakdown.estimatedTotalCost)}</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-sm overflow-hidden">
              <div className="h-full bg-slate-500" style={{ width: `${estPct}%` }} />
            </div>
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">Actual Order Cost</span>
              <span className="font-semibold text-slate-900">{formatINR(breakdown.totalActualOrderCost)}</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-sm overflow-hidden">
              <div
                className={`h-full ${breakdown.costVariance > 0 ? 'bg-rose-600' : 'bg-blue-700'}`}
                style={{ width: `${actPct}%` }}
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
            Variance:{' '}
            <strong className={breakdown.costVariance > 0 ? 'text-rose-700' : 'text-emerald-700'}>
              {breakdown.costVariance > 0 ? '+' : ''}
              {formatINR(breakdown.costVariance)}
            </strong>
          </p>
        </div>
      </div>

      {/* 2. Material Cost Breakdown */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h4 className="text-xs font-bold text-slate-900">2. Material Cost Breakdown</h4>
        {matBars.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">No material issues posted for this order yet.</p>
        ) : (
          <div className="space-y-2 text-[11px] font-mono tabular-nums">
            {matBars.map((b) => (
              <div key={b.label}>
                <div className="flex justify-between mb-0.5 gap-2">
                  <span className="text-slate-700 truncate">{b.label}</span>
                  <span className="font-semibold text-slate-900 shrink-0">{formatINR(b.cost)}</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-sm overflow-hidden">
                  <div className="h-full bg-slate-800" style={{ width: `${(b.cost / maxMat) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Labour vs Machine Cost */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h4 className="text-xs font-bold text-slate-900">3. Labour vs Machine Cost</h4>
        <div className="space-y-3 text-xs font-mono tabular-nums">
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">Labour ({breakdown.labourHours}h)</span>
              <span className="font-semibold text-slate-900">{formatINR(breakdown.labourCost)}</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-sm overflow-hidden">
              <div className="h-full bg-blue-700" style={{ width: `${labPct}%` }} />
            </div>
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <span className="text-slate-600">Machine ({breakdown.machineHours}h)</span>
              <span className="font-semibold text-slate-900">{formatINR(breakdown.machineCost)}</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-sm overflow-hidden">
              <div className="h-full bg-amber-600" style={{ width: `${machPct}%` }} />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
            Combined Conversion: <strong>{formatINR(breakdown.labourCost + breakdown.machineCost)}</strong>
          </p>
        </div>
      </div>

      {/* 4. Expense Category Breakdown */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h4 className="text-xs font-bold text-slate-900">4. Expense Category Breakdown</h4>
        {expCategories.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">No actual expenses booked yet.</p>
        ) : (
          <div className="space-y-2">
            <div className="h-3 w-full flex rounded-sm overflow-hidden bg-slate-100">
              {expCategories.map((e) => (
                <div
                  key={e.label}
                  className={e.color}
                  style={{ width: `${(e.value / totalExpSum) * 100}%` }}
                  title={`${e.label}: ${formatINR(e.value)}`}
                />
              ))}
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums pt-1">
              {expCategories.map((e) => (
                <div key={e.label} className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 text-slate-600 truncate">
                    <span className={`w-2 h-2 rounded-xs shrink-0 ${e.color}`} />
                    <span className="truncate">{e.label}</span>
                  </span>
                  <span className="font-semibold text-slate-900">
                    {Math.round((e.value / totalExpSum) * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 5. Production Progress */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h4 className="text-xs font-bold text-slate-900">5. Order Lifecycle Progress</h4>
        <div className="space-y-2.5 text-xs font-mono tabular-nums">
          {[
            { label: 'Materials Issued', pct: breakdown.materialProgressPct, color: 'bg-slate-700' },
            { label: 'Produced', pct: breakdown.productionProgressPct, color: 'bg-blue-700' },
            { label: 'Delivered to Customer', pct: breakdown.deliveryProgressPct, color: 'bg-emerald-600' },
          ].map((row) => (
            <div key={row.label}>
              <div className="flex justify-between mb-0.5">
                <span className="text-slate-600">{row.label}</span>
                <span className="font-semibold text-slate-900">{row.pct}%</span>
              </div>
              <div className="h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                <div className={`h-full ${row.color}`} style={{ width: `${row.pct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. Order Profitability */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <h4 className="text-xs font-bold text-slate-900">6. Order Profitability</h4>
        <div className="space-y-2.5 text-xs font-mono tabular-nums">
          <div>
            <div className="flex justify-between mb-0.5">
              <span className="text-slate-600">
                {breakdown.isRealised ? 'Net Revenue of Dispatched Units' : cancelled ? 'Net Revenue' : 'Projected Net Revenue'}
              </span>
              <span className="font-semibold text-slate-900">{formatINR(revBase)}</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-sm overflow-hidden">
              <div className="h-full bg-emerald-600" style={{ width: `${(revBase / maxRevCost) * 100}%` }} />
            </div>
          </div>
          <div>
            <div className="flex justify-between mb-0.5">
              <span className="text-slate-600">
                {breakdown.isRealised ? 'Cost of Dispatched Units' : cancelled ? 'Total Actual Cost' : 'Projected Cost'}
              </span>
              <span className="font-semibold text-slate-900">{formatINR(costBase)}</span>
            </div>
            <div className="h-3 bg-slate-100 rounded-sm overflow-hidden">
              <div
                className="h-full bg-slate-800"
                style={{ width: `${(costBase / maxRevCost) * 100}%` }}
              />
            </div>
          </div>
          <div className="pt-1 border-t border-slate-100 flex justify-between">
            <span className="text-slate-600">Net Profit / Margin</span>
            <strong className={breakdown.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
              {breakdown.netProfit >= 0 ? '+' : ''}
              {formatINR(breakdown.netProfit)} ({breakdown.profitMarginPct}%)
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
}
