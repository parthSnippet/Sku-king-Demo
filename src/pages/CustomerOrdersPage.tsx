import { useMemo, useState } from 'react';
import { ArrowRight, Plus, Search } from 'lucide-react';
import { CustomersPanel } from '../components/CustomersPanel';
import { OrderFormModal } from '../components/OrderFormModal';
import { Badge, Btn, Card, DataTable, inputClass, PageTitle, Tabs } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, formatSignedINR } from '../data/initialErpData';
import { CustomerOrder } from '../types/erp';
import { calculateOrderCostBreakdown, getOrderStatusStyle, ORDER_STATUSES } from '../utils/costingEngine';
import { orderLines } from '../utils/orderProgress';
import { getOrderTodos, targetFor, WORKFLOW } from '../utils/workflow';
import { OrderDetailsPage } from './OrderDetailsPage';

const OPEN = ORDER_STATUSES.filter((s) => s !== 'Closed' && s !== 'Cancelled');
const key = (statuses: string[]) => [...statuses].sort().join('|');

export function CustomerOrdersPage() {
  const { user } = useAuth();
  const { state, view, show, openOrderDetails, openOrderList, backToOrderList, can } = useErp();
  const role = user?.role || 'Operator';
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const statuses = view.statuses || [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.customerOrders.filter((o) => {
      if (statuses.length > 0 && !statuses.includes(o.status)) return false;
      return !q || `${o.orderId} ${o.customerName} ${orderLines(o).map((l) => `${l.productName} ${l.productCode}`).join(' ')}`.toLowerCase().includes(q);
    });
  }, [state.customerOrders, search, statuses.join()]);

  const filters = [
    { label: 'Show', options: [{ name: 'All orders', statuses: [] as string[] }, { name: 'Open orders', statuses: OPEN as string[] }] },
    { label: 'By step', options: WORKFLOW.map((s, i) => ({ name: `${i + 1}. ${s.label}`, statuses: s.statuses as string[] })) },
    { label: 'By status', options: ORDER_STATUSES.map((s) => ({ name: s as string, statuses: [s as string] })) },
  ];
  // A step with one status and that status are the same filter; the first one is shown as chosen.
  const chosen = filters.flatMap((g) => g.options).find((o) => key(o.statuses) === key(statuses));

  const viewing = view.id ? state.customerOrders.find((o) => o.orderId === view.id) : undefined;
  if (viewing) return <OrderDetailsPage key={viewing.orderId} order={viewing} onBack={backToOrderList} />;

  const nextStep = (o: CustomerOrder) => {
    const next = getOrderTodos(state, o)[0];
    if (!next) return <span className="text-slate-600">{o.status === 'Closed' ? 'Finished' : '-'}</span>;
    const target = targetFor(next, role);
    if (!target) return <span>{next.title}<span className="block text-slate-600">{next.who}</span></span>;
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); show(target); }}
        className="inline-flex items-start gap-1 py-1 -my-1 text-left font-semibold text-blue-800 hover:underline underline-offset-2 cursor-pointer"
      >
        {next.title} <ArrowRight className="w-3.5 h-3.5 mt-0.5 shrink-0" />
      </button>
    );
  };

  return (
    <div className="space-y-5">
      <PageTitle title="Customers and orders" note="Every order from the first estimate to the payment. Select an order to open it.">
        {can('manage_orders') && (
          <Btn tone="primary" className="px-4 sm:text-sm" onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> New Customer Order</Btn>
        )}
      </PageTitle>

      <Tabs
        label="Orders or customers"
        items={[
          { id: 'orders', label: `Orders (${state.customerOrders.length})` },
          { id: 'customers', label: `Customers (${state.customers.length})` },
        ]}
        value={view.section === 'customers' ? 'customers' : 'orders'}
        onChange={(id) => show({ tab: 'orders', section: id === 'customers' ? 'customers' : undefined })}
      />

      {view.section === 'customers' ? (
        <CustomersPanel />
      ) : (
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 basis-56 max-w-md">
              <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input type="search" aria-label="Search orders" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search order, customer or product" className={`${inputClass} pl-9`} />
            </div>
            <select
              aria-label="Filter orders"
              value={chosen ? key(chosen.statuses) : 'other'}
              onChange={(e) => openOrderList(filters.flatMap((g) => g.options).find((o) => key(o.statuses) === e.target.value)?.statuses)}
              className={`${inputClass} flex-1 basis-44 sm:max-w-60`}
            >
              {!chosen && <option value="other">Several statuses ({statuses.length})</option>}
              {filters.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.map((o) => <option key={o.name} value={key(o.statuses)}>{o.name}</option>)}
                </optgroup>
              ))}
            </select>
            {(statuses.length > 0 || search) && <Btn onClick={() => { setSearch(''); openOrderList(); }}>Show all orders</Btn>}
          </div>
          <DataTable
            rows={filtered.map((o) => ({ o, b: calculateOrderCostBreakdown(o, state) }))}
            rowKey={({ o }) => o.orderId}
            empty={state.customerOrders.length === 0 ? 'There is no order yet. Start with "New Customer Order".' : 'No order matches. Choose "Show all orders" to see the whole list.'}
            onRowClick={({ o }) => openOrderDetails(o.orderId)}
            columns={[
              { label: 'Order', render: ({ o }) => <><strong className="text-blue-800 whitespace-nowrap">{o.orderId}</strong><span className="block text-slate-600 font-normal whitespace-nowrap">Due {formatDateDDMMMYYYY(o.expectedDeliveryDate)}</span></> },
              { label: 'Customer and product', render: ({ o }) => <span><strong>{o.customerName}</strong><span className="block text-slate-600">{orderLines(o).map((l) => l.productName).join(', ')}</span></span> },
              { label: 'Quantity', num: true, render: ({ o }) => <span>{orderLines(o).map((l) => <span key={l.productCode} className="block">{formatQty(l.qty, l.uom)} {l.uom}</span>)}</span> },
              { label: 'Order value', num: true, render: ({ b }) => <strong>{formatINR(b.netOrderRevenue)}</strong> },
              { label: 'Cost', num: true, render: ({ b }) => <span>{formatINR(b.totalActualOrderCost)} spent<span className="block text-slate-600">{formatINR(b.estimatedTotalCost)} planned</span></span> },
              {
                label: 'Profit',
                num: true,
                render: ({ o, b }) => (
                  <span className={`font-bold ${b.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {formatSignedINR(b.netProfit)}
                    <span className="block font-normal">{o.status === 'Cancelled' ? 'cancelled' : `${b.isRealised ? 'actual' : 'expected'} ${b.profitMarginPct}%`}</span>
                  </span>
                ),
              },
              { label: 'Status and next step', render: ({ o }) => <span className="block"><Badge className={getOrderStatusStyle(o.status)}>{o.status}</Badge><span className="block mt-1.5">{nextStep(o)}</span></span> },
            ]}
          />
        </Card>
      )}

      {creating && <OrderFormModal onClose={() => setCreating(false)} onNewCustomer={() => { setCreating(false); show({ tab: 'orders', section: 'customers' }); }} />}
    </div>
  );
}
