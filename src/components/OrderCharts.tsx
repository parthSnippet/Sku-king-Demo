import { formatINR, formatNum } from '../data/initialErpData';
import { CustomerOrder, ErpPersistentState } from '../types/erp';
import { OrderCostBreakdown } from '../utils/costingEngine';
import { BarList, Card, Meter } from './ui';

const bar = (label: string, value: number, color = 'bg-blue-700') => ({ key: label, label, bars: [{ name: label, value, color }] });

/** The costs of one order as pictures. */
export function OrderCharts({ order, breakdown: b, state }: { order: CustomerOrder; breakdown: OrderCostBreakdown; state: ErpPersistentState }) {
  const linked = new Set(order.linkedWoNumbers);
  const byMaterial = new Map<string, number>();
  for (const m of state.materialIssues) {
    if (m.orderId === order.orderId || linked.has(m.woNumber)) byMaterial.set(m.itemCode, (byMaterial.get(m.itemCode) || 0) + m.consumedQty * m.unitRate);
  }
  const materials = [...byMaterial]
    .map(([code, cost]) => bar(state.items.find((i) => i.code === code)?.name || code, Math.round(cost)))
    .sort((x, y) => y.bars[0].value - x.bars[0].value)
    .slice(0, 6);
  const types = [
    ['Material', b.directMaterialCost],
    ['Labour', b.labourCost],
    ['Machines', b.machineCost],
    ['Production overhead', b.productionOverheads],
    ['Packing', b.packagingTotalCost],
    ['Delivery and transport', b.deliveryCost + b.procurementLogisticsCost],
    ['Wastage less scrap value', Math.max(0, b.wastageCost - b.scrapRecoveries)],
    ['Other', b.otherExpenses],
  ].filter(([, v]) => (v as number) > 0) as Array<[string, number]>;
  const all = types.reduce((s, [, v]) => s + v, 0) || 1;
  const cancelled = order.status === 'Cancelled';
  const finished = ['Delivered', 'Closed', 'Cancelled'].includes(order.status);
  const over = b.costVariance > 0;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
      <Card title="Estimated and actual cost">
        <BarList format={formatINR} rows={[bar('Estimated', b.estimatedTotalCost, 'bg-slate-400'), bar('Actual so far', b.totalActualOrderCost)]} />
        <p className="text-xs text-slate-700">
          {b.totalActualOrderCost === 0 ? (
            'Nothing is spent yet.'
          ) : over || finished ? (
            <><strong className={over ? 'text-rose-700' : 'text-emerald-700'}>{formatINR(Math.abs(b.costVariance))} {over ? 'more' : 'less'}</strong> than estimated</>
          ) : (
            <><strong className="text-slate-900">{formatINR(-b.costVariance)}</strong> of the estimate is not spent yet</>
          )}
        </p>
      </Card>
      <Card title="Cost by type">
        <BarList format={formatINR} empty="No cost recorded yet." rows={types.map(([label, v]) => bar(`${label} (${Math.round((v / all) * 100)}%)`, v))} />
      </Card>
      <Card title="Cost by material">
        <BarList format={formatINR} empty="No material was issued for this order yet." rows={materials} />
      </Card>
      <Card title="Labour and machines">
        <BarList format={formatINR} rows={[bar(`Labour, ${formatNum(b.labourHours)} hours`, b.labourCost), bar(`Machines, ${formatNum(b.machineHours)} hours`, b.machineCost)]} />
      </Card>
      <Card title="Progress">
        <Meter label="Material issued" pct={b.materialProgressPct} />
        <Meter label="Produced" pct={b.productionProgressPct} />
        <Meter label="Delivered to the customer" pct={b.deliveryProgressPct} />
      </Card>
      <Card title="Revenue and profit">
        <BarList
          format={formatINR}
          rows={[
            bar(b.isRealised ? 'Revenue of dispatched units' : cancelled ? 'Revenue' : 'Expected revenue', b.profitRevenue, 'bg-emerald-600'),
            bar(b.isRealised ? 'Cost of dispatched units' : cancelled ? 'Actual cost' : 'Expected cost', b.profitCost, 'bg-slate-500'),
          ]}
        />
        <p className="text-xs text-slate-700">
          {b.netProfit >= 0 ? 'Profit' : 'Loss'}: <strong className={b.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{formatINR(Math.abs(b.netProfit))} ({b.profitMarginPct}%)</strong>
        </p>
      </Card>
    </div>
  );
}
