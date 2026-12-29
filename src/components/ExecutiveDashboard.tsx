import React, { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatDateTime, formatINR, formatNum, formatQty, formatSignedINR } from '../data/initialErpData';
import { ErpPersistentState, ErpTab, OrderStatus } from '../types/erp';
import { calculateOrderCostBreakdown, getOrderStatusStyle } from '../utils/costingEngine';
import { computeEstimateSummary } from '../utils/estimationEngine';
import { getMaterialPositions, getOrderEstimate, getOrderProgress, getOrderWorkOrders, isLowStock, netOrderValue, newestTransactions, round2 } from '../utils/orderProgress';
import { TODAY_ISO } from '../utils/today';
import { BarList, Btn, Card, DataTable, Meter } from './ui';

const ESTIMATING: OrderStatus[] = ['New Order', 'Under Estimation', 'Estimation Completed', 'Rejected'];
const RUNNING: OrderStatus[] = ['Production In Progress', 'Quality Inspection'];
const PRODUCED: OrderStatus[] = ['Production Completed', 'Packaging', 'Ready for Dispatch', 'Dispatched', 'Delivered', 'Closed'];
const PLANNED: OrderStatus[] = ['Approved', 'Production Scheduled', ...RUNNING, ...PRODUCED];

function buildFigures(state: ErpPersistentState) {
  const orders = state.customerOrders
    .filter((o) => o.status !== 'Cancelled')
    .map((order) => {
      const est = getOrderEstimate(state, order.orderId);
      return {
        order,
        est,
        plan: est ? computeEstimateSummary(est, order, state) : null,
        cost: calculateOrderCostBreakdown(order, state),
        progress: getOrderProgress(state, order),
        materials: getMaterialPositions(state, order),
        workOrders: getOrderWorkOrders(state, order),
      };
    });
  const sum = (f: (x: (typeof orders)[number]) => number) => round2(orders.reduce((s, x) => s + f(x), 0));

  // Hours the plan allows for the units made, against the hours that were really spent.
  let standardHours = 0;
  let actualHours = 0;
  for (const x of orders) {
    const spent = x.cost.labourHours + x.cost.machineHours;
    if (!x.plan || spent <= 0 || x.progress.targetQty <= 0) continue;
    standardHours += ((x.plan.totalLabourHours + x.plan.totalMachineHours) * x.progress.producedQty) / x.progress.targetQty;
    actualHours += spent;
  }

  const consumption = new Map<string, { name: string; planned: number; used: number }>();
  const wastage = new Map<string, number>();
  for (const x of orders) {
    for (const m of x.materials) {
      if (m.issuedQty <= 0) continue;
      const c = consumption.get(m.itemCode) || { name: m.itemName, planned: 0, used: 0 };
      c.planned += m.plannedIssueQty * m.unitCost;
      c.used += (m.usedQty + m.wastageQty) * (m.avgIssueRate || m.unitCost);
      consumption.set(m.itemCode, c);
    }
  }
  for (const w of state.wastageLogs) {
    if (w.fy === state.selectedFy) wastage.set(w.category || 'Other', (wastage.get(w.category || 'Other') || 0) + w.wastageQty * w.ratePerUnit);
  }

  return {
    orders,
    active: orders.filter((x) => !['Delivered', 'Closed'].includes(x.order.status)),
    estimatedCost: sum((x) => x.cost.estimatedTotalCost),
    actualCost: sum((x) => x.cost.totalActualOrderCost),
    expectedRevenue: sum((x) => x.cost.netOrderRevenue),
    actualRevenue: sum((x) => x.cost.realizedRevenue),
    expectedProfit: sum((x) => (x.plan ? x.plan.expectedProfit : x.cost.netOrderRevenue - x.cost.estimatedTotalCost)),
    actualProfit: sum((x) => (x.cost.isRealised ? x.cost.netProfit : 0)),
    wastageCost: sum((x) => x.cost.wastageCost),
    efficiency: actualHours > 0 ? Math.round((standardHours / actualHours) * 100) : null,
    stockValue: round2(state.items.filter((i) => i.category === 'Raw Materials' || i.category === 'Components').reduce((s, i) => s + i.stockFree * (i.avgCost || i.unitRate), 0)),
    lowStock: state.items.filter(isLowStock),
    consumption: [...consumption].map(([key, c]) => ({ key, ...c })).sort((a, b) => b.used - a.used).slice(0, 8),
    wastage: [...wastage].filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]),
  };
}

interface Figure {
  label: string;
  value: React.ReactNode;
  note?: string;
  tone?: string;
  onClick?: () => void;
}

function Figures({ title, rows }: { title: string; rows: Figure[] }) {
  return (
    <Card title={title}>
      <ul className="-mx-2 divide-y divide-slate-100">
        {rows.map((r) => {
          const inner = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block text-slate-700">{r.label}</span>
                {r.note && <span className="block text-xs text-slate-600">{r.note}</span>}
              </span>
              <span className={`font-bold tabular-nums ${r.tone || 'text-slate-900'}`}>{r.value}</span>
              {r.onClick && <ChevronRight className="w-4 h-4 shrink-0 text-slate-600" />}
            </>
          );
          const cls = 'w-full flex items-center gap-2 px-2 py-2 text-left text-sm rounded-md';
          return <li key={r.label}>{r.onClick ? <button type="button" onClick={r.onClick} className={`${cls} hover:bg-blue-50/60 cursor-pointer`}>{inner}</button> : <span className={cls}>{inner}</span>}</li>;
        })}
      </ul>
    </Card>
  );
}

export type DashboardPart = 'today' | 'orders' | 'production' | 'money';

/** The figures and lists of the dashboard, one part at a time. */
export function ExecutiveDashboard({ part }: { part: DashboardPart }) {
  const { state, show, canOpen, openOrderDetails, openOrderList, openEstimate, openMesForWorkOrder } = useErp();
  // A card is a link only for roles that may open the page behind it.
  const go = (tab: ErpTab, section?: string) => (canOpen(tab) ? () => show({ tab, section }) : undefined);
  const f = useMemo(() => buildFigures(state), [state]);
  const cancelled = state.customerOrders.length - f.orders.length;
  const count = (list: OrderStatus[]) => f.orders.filter((x) => list.includes(x.order.status)).length;
  const pendingDelivery: OrderStatus[] = ['Ready for Dispatch', 'Dispatched', 'Packaging'];
  const badge = (status: OrderStatus) => <span className={`inline-block border text-xs font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${getOrderStatusStyle(status)}`}>{status}</span>;
  const id = (orderId: string) => <strong className="font-mono text-blue-800 whitespace-nowrap">{orderId}</strong>;

  const schedule = f.active
    .filter((x) => x.plan && !PRODUCED.includes(x.order.status))
    .flatMap((x) => x.plan!.timeline.map((t) => ({ ...t, order: x.order, approved: x.est?.status === 'Approved' })))
    .filter((t) => t.end.slice(0, 10) >= TODAY_ISO)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 8);
  const shortages = f.active.flatMap((x) => x.materials.filter((m) => m.shortageQty > 0).map((m) => ({ ...m, orderId: x.order.orderId })));
  const pendingApproval = f.orders.filter((x) => x.order.status === 'Awaiting Approval');
  const held = state.qualityInspections.filter((q) => q.status === 'On Hold' && !q.reversed);
  const approvals = [
    ...pendingApproval.map((x) => ({ key: x.order.orderId, what: `Cost estimate, ${formatINR(x.cost.estimatedTotalCost)}`, orderId: x.order.orderId, open: () => (canOpen('estimation') ? openEstimate(x.order.orderId, 'approval') : openOrderDetails(x.order.orderId, 'estimation')) })),
    ...held.map((q) => ({ key: q.id, what: `Quality batch on hold, ${q.acceptedQty} units`, orderId: q.orderId, open: () => openOrderDetails(q.orderId, 'quality') })),
    ...(canOpen('products') ? state.boms : []).filter((b) => b.status === 'Draft').map((b) => ({ key: b.bomCode, what: `Material list ${b.bomCode} ${b.version}`, orderId: '', open: () => show({ tab: 'products', id: b.parentItemCode, section: 'versions' }) })),
  ];
  const deliveries = f.active.filter((x) => x.progress.deliveredQty < x.progress.targetQty).sort((a, b) => a.order.expectedDeliveryDate.localeCompare(b.order.expectedDeliveryDate)).slice(0, 8);

  const gain = (n: number) => (n >= 0 ? 'text-emerald-700' : 'text-rose-700');

  if (part === 'today') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <Figures
          title="Orders"
          rows={[
            { label: 'Customer orders', value: state.customerOrders.length, note: cancelled > 0 ? `${cancelled} cancelled` : undefined, onClick: () => openOrderList() },
            { label: 'New orders', value: count(['New Order']), onClick: () => openOrderList(['New Order']) },
            { label: 'Awaiting cost estimation', value: count(ESTIMATING), onClick: () => openOrderList(ESTIMATING) },
            { label: 'Awaiting approval', value: pendingApproval.length, onClick: () => openOrderList(['Awaiting Approval']) },
            { label: 'Approved production plans', value: count(PLANNED), onClick: () => openOrderList(PLANNED) },
            { label: 'Active production', value: count(RUNNING), onClick: () => openOrderList(RUNNING) },
            { label: 'Completed production', value: count(PRODUCED), onClick: () => openOrderList(PRODUCED) },
            { label: 'Pending deliveries', value: count(pendingDelivery), onClick: () => openOrderList(pendingDelivery) },
          ]}
        />
        <Figures
          title="Money"
          rows={[
            { label: 'Expected revenue', value: formatINR(f.expectedRevenue), onClick: () => openOrderList() },
            { label: 'Actual revenue', value: formatINR(f.actualRevenue), note: 'Goods already dispatched', onClick: go('reports') },
            { label: 'Estimated production cost', value: formatINR(f.estimatedCost), onClick: go('estimation') },
            { label: 'Actual production cost', value: formatINR(f.actualCost), onClick: go('reports') },
            { label: 'Expected profit', value: formatSignedINR(f.expectedProfit), tone: gain(f.expectedProfit), onClick: go('reports') },
            { label: 'Actual profit', value: formatSignedINR(f.actualProfit), tone: gain(f.actualProfit), note: 'Goods already dispatched', onClick: go('reports') },
          ]}
        />
        <Figures
          title="Stock and production"
          rows={[
            { label: 'Raw material stock', value: formatINR(f.stockValue), onClick: go('materials') },
            { label: 'Low stock materials', value: f.lowStock.length, tone: f.lowStock.length ? 'text-amber-800' : undefined, note: f.lowStock.slice(0, 2).map((i) => i.name).join(', ') || undefined, onClick: go('materials') },
            { label: 'Material wastage', value: formatINR(f.wastageCost), note: 'In the customer orders', onClick: go('materials', 'wastage') },
            { label: 'Production efficiency', value: f.efficiency === null ? '-' : `${f.efficiency}%`, note: f.efficiency === null ? 'No hours recorded on planned orders' : f.efficiency > 200 ? 'Far above the plan. Are all working hours entered?' : 'Planned hours against actual hours', onClick: go('machines-costing') },
          ]}
        />
      </div>
    );
  }

  if (part === 'orders') {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <Card title="Recent customer orders" action={<Btn onClick={() => openOrderList()}>All orders</Btn>}>
          <DataTable
            rows={state.customerOrders.slice().sort((a, b) => b.orderId.localeCompare(a.orderId)).slice(0, 6)}
            rowKey={(o) => o.orderId}
            empty="No orders yet."
            onRowClick={(o) => openOrderDetails(o.orderId)}
            columns={[
              { label: 'Order', render: (o) => <>{id(o.orderId)}<span className="block text-slate-600">{o.customerName}</span></> },
              { label: 'Status', render: (o) => badge(o.status) },
              { label: 'Value', num: true, render: (o) => formatINR(netOrderValue(o)) },
            ]}
          />
        </Card>
        <Card title="Upcoming deliveries">
          <DataTable
            rows={deliveries}
            rowKey={(x) => x.order.orderId}
            empty="No delivery is pending."
            onRowClick={(x) => openOrderDetails(x.order.orderId, 'dispatch')}
            columns={[
              { label: 'Due', render: (x) => <span className={`whitespace-nowrap ${x.order.expectedDeliveryDate < TODAY_ISO ? 'text-rose-700 font-bold' : ''}`}>{formatDateDDMMMYYYY(x.order.expectedDeliveryDate)}</span> },
              { label: 'Order', render: (x) => <>{id(x.order.orderId)}<span className="block text-slate-600">{x.order.customerName}</span></> },
              { label: 'Still to deliver', num: true, render: (x) => formatQty(round2(x.progress.targetQty - x.progress.deliveredQty), x.order.uom) },
            ]}
          />
        </Card>
        <Card title="Pending approvals">
          <DataTable
            rows={approvals}
            rowKey={(a) => a.key}
            empty="Nothing is waiting for approval."
            onRowClick={(a) => a.open()}
            columns={[
              { label: 'Waiting for approval', render: (a) => <strong>{a.what}</strong> },
              { label: 'Order', render: (a) => (a.orderId ? id(a.orderId) : '-') },
            ]}
          />
        </Card>
        <Card title="Production progress">
          <div className="space-y-3">
            {f.orders.filter((x) => x.workOrders.length > 0).slice(0, 8).map((x) => (
              <Meter
                key={x.order.orderId}
                label={`${x.order.orderId} ${x.order.productName}`}
                pct={x.progress.targetQty > 0 ? (x.progress.producedQty / x.progress.targetQty) * 100 : 0}
                detail={`${formatNum(x.progress.producedQty)} made, ${formatNum(x.progress.acceptedQty)} accepted, ${formatNum(x.progress.targetQty)} needed`}
                onClick={() => (['Delivered', 'Closed'].includes(x.order.status) || !canOpen('mes') ? openOrderDetails(x.order.orderId, 'schedule') : openMesForWorkOrder(x.workOrders[0].woNumber))}
              />
            ))}
            {f.orders.every((x) => x.workOrders.length === 0) && <p className="text-xs text-slate-600">No order is in production yet.</p>}
          </div>
        </Card>
      </div>
    );
  }

  if (part === 'production') {
    return (
      <div className="space-y-5">
        <Card title="Upcoming production schedule" note="Planned operations from today on. A plan that is not approved can still change.">
          <DataTable
            rows={schedule}
            rowKey={(t, i) => `${t.order.orderId}-${t.opSeq}-${i}`}
            empty="No operation is planned from today on."
            onRowClick={(t) => openOrderDetails(t.order.orderId, 'schedule')}
            columns={[
              { label: 'Operation', render: (t) => <strong>{t.opName}</strong> },
              { label: 'Start', render: (t) => formatDateTime(t.start) },
              { label: 'Machine', render: (t) => state.machines.find((m) => m.id === t.machineId)?.name || 'Manual' },
              { label: 'Order', render: (t) => id(t.order.orderId) },
              { label: 'Plan', render: (t) => (t.approved ? 'Approved' : <span className="text-amber-800">Not approved</span>) },
            ]}
          />
        </Card>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          <Card title="Material shortage alerts">
            <DataTable
              rows={shortages}
              rowKey={(m) => `${m.orderId}-${m.itemCode}`}
              empty="All active orders are covered by stock."
              onRowClick={(m) => openOrderDetails(m.orderId, 'purchase')}
              columns={[
                { label: 'Material', render: (m) => <strong>{m.itemName}</strong> },
                { label: 'Order', render: (m) => id(m.orderId) },
                { label: 'Short', num: true, render: (m) => <span className="text-rose-700 font-bold">{formatQty(m.shortageQty, m.uom)} {m.uom}</span> },
                { label: 'On order', num: true, render: (m) => formatQty(m.onOrderQty, m.uom) },
              ]}
            />
          </Card>
          <Card title="Wastage by reason" note={`All work orders of ${state.selectedFy}`}>
            <BarList rows={f.wastage.map(([k, v]) => ({ key: k, label: k, bars: [{ name: 'Cost', value: v, color: 'bg-rose-600' }] }))} format={formatINR} onClick={go('materials', 'wastage')} empty={`No wastage was entered in ${state.selectedFy}.`} />
          </Card>
        </div>
        <Card title="Material consumption" note="Value of issued materials against the plan">
          <BarList
            rows={f.consumption.map((c) => ({ key: c.key, label: c.name, bars: [{ name: 'Planned', value: c.planned, color: 'bg-slate-400' }, { name: 'Used and wasted', value: c.used, color: 'bg-blue-700' }] }))}
            format={formatINR}
            onClick={go('materials')}
            empty="No material is issued yet."
          />
        </Card>
        <Card title="Recent inventory transactions" action={canOpen('materials') ? <Btn onClick={go('materials', 'movements')}>Stock ledger</Btn> : undefined}>
          <DataTable
            rows={newestTransactions(state).slice(0, 8)}
            rowKey={(t) => t.id}
            empty="No stock movement yet."
            onRowClick={(t) => (t.orderId ? openOrderDetails(t.orderId, 'inventory') : show({ tab: 'materials', section: 'movements' }))}
            columns={[
              { label: 'When', render: (t) => <span className="whitespace-nowrap">{formatDateTime(t.timestamp)}</span> },
              { label: 'Type', render: (t) => t.type },
              { label: 'Item', render: (t) => state.items.find((i) => i.code === t.itemCode)?.name || t.itemCode },
              { label: 'Stock change', num: true, render: (t) => formatQty(t.qtyChange, t.uom) },
              { label: 'Reserve change', num: true, render: (t) => (t.reserveChange ? formatQty(t.reserveChange, t.uom) : '-') },
              { label: 'Order', render: (t) => (t.orderId ? id(t.orderId) : '-') },
              { label: 'By', render: (t) => t.performedBy },
            ]}
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
      <Card title="Profit by order">
        <DataTable
          rows={f.orders.slice(0, 8)}
          rowKey={(x) => x.order.orderId}
          empty="No orders yet."
          onRowClick={(x) => openOrderDetails(x.order.orderId, 'costs')}
          columns={[
            { label: 'Order', render: (x) => id(x.order.orderId) },
            { label: 'Revenue', num: true, render: (x) => formatINR(x.cost.netOrderRevenue) },
            { label: 'Expected profit', num: true, render: (x) => (x.plan ? formatSignedINR(x.plan.expectedProfit) : '-') },
            { label: 'Actual profit', num: true, render: (x) => (x.cost.isRealised ? <span className={x.cost.netProfit >= 0 ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>{formatSignedINR(x.cost.netProfit)}</span> : 'Not dispatched') },
          ]}
        />
      </Card>
      <Card title="Estimated and actual cost by order">
        <BarList
          rows={f.orders.filter((x) => x.cost.estimatedTotalCost > 0).slice(0, 8).map((x) => ({
            key: x.order.orderId,
            label: `${x.order.orderId} ${x.order.customerName}`,
            bars: [
              { name: 'Estimated', value: x.cost.estimatedTotalCost, color: 'bg-slate-400' },
              { name: 'Actual', value: x.cost.totalActualOrderCost, color: 'bg-blue-700' },
            ],
          }))}
          format={formatINR}
          onClick={(k) => openOrderDetails(k, 'costs')}
        />
      </Card>
    </div>
  );
}
