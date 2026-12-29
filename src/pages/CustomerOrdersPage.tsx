import { useMemo, useState } from 'react';
import { Calculator, Eye, Plus, Search, Trash2 } from 'lucide-react';
import { CustomersPanel } from '../components/CustomersPanel';
import { OrderFormModal } from '../components/OrderFormModal';
import { Btn, DataTable, ReasonButton } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, formatSignedINR } from '../data/initialErpData';
import { CustomerOrder } from '../types/erp';
import { calculateOrderCostBreakdown, getOrderStatusStyle, ORDER_STATUSES } from '../utils/costingEngine';
import { canDeleteCustomerOrder } from '../utils/erpTransactions';
import { orderLines } from '../utils/orderProgress';
import { OrderDetailsPage } from './OrderDetailsPage';

export function CustomerOrdersPage() {
  const { state, openOrderDetails, openEstimate, deleteCustomerOrder, isOrderOpen, setIsOrderOpen, orderFilter, setOrderFilter, can, canOpen } = useErp();
  const [view, setView] = useState<'orders' | 'customers'>('orders');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.customerOrders.filter((o) => {
      if (orderFilter.length > 0 && !orderFilter.includes(o.status)) return false;
      return !q || `${o.orderId} ${o.customerName} ${orderLines(o).map((l) => `${l.productName} ${l.productCode}`).join(' ')}`.toLowerCase().includes(q);
    });
  }, [state.customerOrders, search, orderFilter]);

  const deleteButton = (o: CustomerOrder) => {
    const check = canDeleteCustomerOrder(o, state);
    const icon = <Trash2 className="w-3.5 h-3.5" />;
    if (!check.ok) return <Btn tone="danger" disabled aria-label={`Delete ${o.orderId}`} title={check.reason}>{icon}</Btn>;
    return (
      <ReasonButton label={`Delete ${o.orderId}`} icon={icon} tone="danger" title={`Delete ${o.orderId}`} onConfirm={(r) => deleteCustomerOrder(o.orderId, r)}>
        <p className="mb-3 text-sm text-slate-600">The order and its saved estimate will be removed. The reason stays in the audit log.</p>
      </ReasonButton>
    );
  };

  const viewing = isOrderOpen ? state.customerOrders.find((o) => o.orderId === state.selectedOrderId) : undefined;
  if (viewing) return <OrderDetailsPage key={viewing.orderId} order={viewing} onBack={() => setIsOrderOpen(false)} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">Customers & Orders</h2>
          <p className="text-sm text-slate-500 mt-1">Every order from estimate to delivery, with its real cost and profit.</p>
        </div>
        {can('manage_orders') && (
          <Btn tone="primary" className="sm:text-sm px-4 py-2" onClick={() => setCreating(true)}>
            <Plus className="w-4 h-4" /> New Customer Order
          </Btn>
        )}
      </div>

      <div className="inline-flex gap-1 p-1 bg-slate-200/70 rounded-lg">
        {(['orders', 'customers'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${view === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            {v === 'orders' ? `Orders (${state.customerOrders.length})` : `Customers (${state.customers.length})`}
          </button>
        ))}
      </div>

      {view === 'customers' ? (
        <CustomersPanel />
      ) : (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[220px] flex-1 sm:flex-initial">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                aria-label="Search orders"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order, customer, product..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex items-center gap-2">
              {orderFilter.length > 1 && (
                <button type="button" className="text-xs text-blue-700 underline cursor-pointer" onClick={() => setOrderFilter([])}>
                  Showing {orderFilter.length} statuses. Clear
                </button>
              )}
              <select
                aria-label="Filter orders by status"
                value={orderFilter.length === 1 ? orderFilter[0] : 'ALL'}
                onChange={(e) => setOrderFilter(e.target.value === 'ALL' ? [] : [e.target.value])}
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs sm:text-sm"
              >
                <option value="ALL">{orderFilter.length > 1 ? 'Several statuses' : 'All statuses'}</option>
                {ORDER_STATUSES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <DataTable
            rows={filtered.map((o) => ({ o, b: calculateOrderCostBreakdown(o, state) }))}
            rowKey={({ o }) => o.orderId}
            empty="No orders match your filters."
            onRowClick={({ o }) => openOrderDetails(o.orderId)}
            columns={[
              { label: 'Order', render: ({ o }) => <span className="font-mono whitespace-nowrap"><strong>{o.orderId}</strong><br /><span className="text-[11px] text-slate-500">Due {formatDateDDMMMYYYY(o.expectedDeliveryDate)}</span></span> },
              { label: 'Customer and product', render: ({ o }) => <><strong>{o.customerName}</strong><br /><span className="text-slate-500">{orderLines(o).map((l) => l.productName).join(', ')}</span></> },
              { label: 'Qty', num: true, render: ({ o }) => orderLines(o).map((l) => <span key={l.productCode} className="block">{formatQty(l.qty, l.uom)} {l.uom}</span>) },
              { label: 'Order value', num: true, render: ({ b }) => <strong>{formatINR(b.netOrderRevenue)}</strong> },
              {
                label: 'Cost',
                num: true,
                render: ({ b }) => (
                  <span className="whitespace-nowrap">
                    {formatINR(b.totalActualOrderCost)} <span className="text-[11px] text-slate-500">actual</span>
                    <span className="block text-slate-500">{formatINR(b.estimatedTotalCost)} <span className="text-[11px]">planned</span></span>
                  </span>
                ),
              },
              {
                label: 'Profit',
                num: true,
                render: ({ o, b }) => (
                  <span className={`font-bold ${b.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {formatSignedINR(b.netProfit)}
                    <span className="block text-[11px] font-normal">{o.status === 'Cancelled' ? 'cancelled' : `${b.isRealised ? 'actual' : 'expected'} ${b.profitMarginPct}%`}</span>
                  </span>
                ),
              },
              { label: 'Status', render: ({ o }) => <span className={`inline-block border text-xs font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${getOrderStatusStyle(o.status)}`}>{o.status}</span> },
              {
                label: '',
                render: ({ o }) => (
                  <span className="flex flex-wrap gap-1.5 justify-end w-[148px] 2xl:w-auto 2xl:flex-nowrap ml-auto" onClick={(e) => e.stopPropagation()}>
                    <Btn onClick={() => openOrderDetails(o.orderId)}><Eye className="w-3.5 h-3.5" /> Open</Btn>
                    {canOpen('estimation') && <Btn onClick={() => openEstimate(o.orderId)}><Calculator className="w-3.5 h-3.5" /> Estimate</Btn>}
                    {can('manage_orders') && deleteButton(o)}
                  </span>
                ),
              },
            ]}
          />
        </section>
      )}

      {creating && <OrderFormModal onClose={() => setCreating(false)} onNewCustomer={() => { setCreating(false); setView('customers'); }} />}
    </div>
  );
}
