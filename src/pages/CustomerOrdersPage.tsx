import React, { useMemo, useState } from 'react';
import { Eye, Plus, Search, Trash2, X } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatQty,
  formatSignedINR,
  TODAY_ISO,
} from '../data/initialErpData';
import { calculateOrderCostBreakdown, getOrderStatusStyle } from '../utils/costingEngine';
import { getLatestBomForItem } from '../utils/lotEngine';
import { OrderDetailsPage } from './OrderDetailsPage';

export function CustomerOrdersPage() {
  const {
    state,
    setSelectedOrderId,
    createCustomerOrder,
    createCustomer,
    deleteCustomerOrder,
  } = useErp();

  const [viewingOrderId, setViewingOrderId] = useState<string | null>(
    state.selectedOrderId || null
  );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Create order form
  const finishedItems = useMemo(
    () => state.items.filter((i) => i.type === 'finished' || i.makeOrBuy === 'make'),
    [state.items]
  );
  const [customerId, setCustomerId] = useState(state.customers[0]?.id || '');
  const [customerName, setCustomerName] = useState(state.customers[0]?.name || '');
  const [customerContact, setCustomerContact] = useState(
    state.customers[0] ? `${state.customers[0].contactPerson} · ${state.customers[0].phone}` : ''
  );
  const [customerAddress, setCustomerAddress] = useState(state.customers[0]?.address || '');
  const [productCode, setProductCode] = useState(
    finishedItems.find((i) => i.code === 'MTR-FG-001')?.code || finishedItems[0]?.code || ''
  );
  const [orderQty, setOrderQty] = useState<number>(100);
  const [unitPrice, setUnitPrice] = useState<number>(1500);
  const [advancePayment, setAdvancePayment] = useState<number>(0);
  const [expectedDelivery, setExpectedDelivery] = useState('2026-12-31');
  const [priority, setPriority] = useState<'High (Urgent)' | 'Normal' | 'Low'>('Normal');
  const [paymentTerms, setPaymentTerms] = useState('30% Advance, Balance Net 15');
  const [specialInstructions, setSpecialInstructions] = useState('');

  // Quick customer add
  const [showNewCust, setShowNewCust] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  const selectedProduct = state.items.find((i) => i.code === productCode);
  const previewBom = useMemo(
    () => getLatestBomForItem(productCode, state.boms, TODAY_ISO),
    [productCode, state.boms]
  );

  const viewingOrder = useMemo(
    () =>
      viewingOrderId
        ? state.customerOrders.find((o) => o.orderId === viewingOrderId) || null
        : null,
    [viewingOrderId, state.customerOrders]
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.customerOrders.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderId.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.productName.toLowerCase().includes(q) ||
        o.productCode.toLowerCase().includes(q)
      );
    });
  }, [state.customerOrders, search, statusFilter]);

  if (viewingOrder) {
    return (
      <OrderDetailsPage
        order={viewingOrder}
        onBack={() => setViewingOrderId(null)}
      />
    );
  }

  const handleSelectCustomer = (cid: string) => {
    setCustomerId(cid);
    const c = state.customers.find((x) => x.id === cid);
    if (c) {
      setCustomerName(c.name);
      setCustomerContact(`${c.contactPerson} · ${c.phone}`);
      setCustomerAddress(c.address);
    }
  };

  const handleSelectProduct = (code: string) => {
    setProductCode(code);
    const p = state.items.find((i) => i.code === code);
    if (p && p.sellingPrice > 0) setUnitPrice(p.sellingPrice);
  };

  const handleCreateOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const res = createCustomerOrder({
      customerId,
      customerName,
      customerContact,
      customerAddress,
      orderDate: TODAY_ISO,
      expectedDeliveryDate: expectedDelivery,
      productCode,
      productSpec: selectedProduct?.spec || '',
      orderQty,
      unitSellingPrice: unitPrice,
      advancePayment,
      paymentTerms,
      priority,
      specialInstructions,
    });
    if (res.ok && res.id) {
      setShowCreateModal(false);
      setSelectedOrderId(res.id);
      setViewingOrderId(res.id);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Customer Orders & Order Costing
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Track every order end-to-end: locked BOM snapshot, MRP, production, labour, QC, packaging, dispatch, and true profit.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>New Customer Order</span>
        </button>
      </div>

      {/* Filters & Orders Table */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[220px] flex-1 sm:flex-initial">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="ord-search" className="sr-only">Search orders</label>
            <input
              id="ord-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID, customer, product..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <select
            aria-label="Filter orders by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs sm:text-sm"
          >
            <option value="ALL">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Confirmed">Confirmed</option>
            <option value="Planning">Planning</option>
            <option value="Material Procurement">Material Procurement</option>
            <option value="Material Ready">Material Ready</option>
            <option value="Production In Progress">Production In Progress</option>
            <option value="Quality Inspection">Quality Inspection</option>
            <option value="Rework Required">Rework Required</option>
            <option value="Production Completed">Production Completed</option>
            <option value="Packaging">Packaging</option>
            <option value="Ready for Dispatch">Ready for Dispatch</option>
            <option value="Dispatched">Dispatched</option>
            <option value="Delivered">Delivered</option>
            <option value="Closed">Closed</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Order & Due Date</th>
                <th className="py-3 px-4">Customer & Product</th>
                <th className="py-3 px-4 text-right">Qty</th>
                <th className="py-3 px-4 text-right">Order Value</th>
                <th className="py-3 px-4 text-right">Actual Cost</th>
                <th className="py-3 px-4 text-right">Profit / Margin</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    No customer orders match your filters.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => {
                  const brk = calculateOrderCostBreakdown(o, state);
                  return (
                    <tr key={o.orderId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        <p className="font-bold text-slate-900">{o.orderId}</p>
                        <p className="text-[11px] text-slate-500">Due {formatDateDDMMMYYYY(o.expectedDeliveryDate)}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{o.customerName}</p>
                        <p className="text-xs text-slate-500">{o.productName} ({o.productCode})</p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatQty(o.orderQty, o.uom)} {o.uom}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap font-semibold">
                        {formatINR(o.orderValue)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatINR(brk.totalActualOrderCost)}
                      </td>
                      <td className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap font-bold ${brk.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {formatSignedINR(brk.netProfit)} <span className="text-[11px] font-normal">({brk.profitMarginPct}%)</span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`inline-block border text-xs font-semibold px-2 py-0.5 rounded-md ${getOrderStatusStyle(o.status)}`}>
                          {o.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(o.orderId);
                              setViewingOrderId(o.orderId);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Open Details</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCustomerOrder(o.orderId)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-700 hover:border-rose-200 cursor-pointer"
                            aria-label={`Delete ${o.orderId}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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

      {/* Create Customer Order Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-900">Create Customer Order (Auto BOM Snapshot)</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer" aria-label="Close modal">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateOrder} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label htmlFor="co-cust" className="font-semibold text-slate-700">Customer</label>
                    <button type="button" onClick={() => setShowNewCust((v) => !v)} className="text-blue-700 hover:underline cursor-pointer">+ New</button>
                  </div>
                  <select id="co-cust" value={customerId} onChange={(e) => handleSelectCustomer(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                    {state.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="co-prod" className="block font-semibold text-slate-700 mb-1">Product / Assembly</label>
                  <select id="co-prod" value={productCode} onChange={(e) => handleSelectProduct(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                    {finishedItems.map((it) => <option key={it.code} value={it.code}>{it.code} — {it.name}</option>)}
                  </select>
                </div>
              </div>

              {showNewCust && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 flex flex-wrap gap-2 items-end">
                  <input type="text" placeholder="Customer Name" value={newCustName} onChange={(e) => setNewCustName(e.target.value)} className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5" />
                  <input type="text" placeholder="Phone" value={newCustPhone} onChange={(e) => setNewCustPhone(e.target.value)} className="w-36 rounded border border-slate-300 bg-white px-2.5 py-1.5" />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newCustName.trim()) return;
                      const res = createCustomer({ name: newCustName.trim(), contactPerson: newCustName.trim(), phone: newCustPhone, email: '', address: '' });
                      if (res.ok && res.id) {
                        setCustomerId(res.id);
                        setCustomerName(newCustName.trim());
                        setCustomerContact(newCustPhone);
                        setShowNewCust(false);
                        setNewCustName('');
                        setNewCustPhone('');
                      }
                    }}
                    className="px-3 py-1.5 rounded bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="co-qty" className="block font-semibold text-slate-700 mb-1">Order Qty</label>
                  <input id="co-qty" type="number" min={1} value={orderQty} onChange={(e) => setOrderQty(Number(e.target.value))} required className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label htmlFor="co-price" className="block font-semibold text-slate-700 mb-1">Unit Price (₹)</label>
                  <input id="co-price" type="number" min={1} value={unitPrice} onChange={(e) => setUnitPrice(Number(e.target.value))} required className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label htmlFor="co-adv" className="block font-semibold text-slate-700 mb-1">Advance (₹)</label>
                  <input id="co-adv" type="number" min={0} value={advancePayment} onChange={(e) => setAdvancePayment(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label htmlFor="co-due" className="block font-semibold text-slate-700 mb-1">Expected Delivery</label>
                  <input id="co-due" type="date" value={expectedDelivery} onChange={(e) => setExpectedDelivery(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="co-contact" className="block font-semibold text-slate-700 mb-1">Contact Details</label>
                  <input id="co-contact" type="text" value={customerContact} onChange={(e) => setCustomerContact(e.target.value)} placeholder="Contact person & phone" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label htmlFor="co-addr" className="block font-semibold text-slate-700 mb-1">Delivery Address</label>
                  <input id="co-addr" type="text" value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} placeholder="Customer shipping address" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="co-prio" className="block font-semibold text-slate-700 mb-1">Priority</label>
                  <select id="co-prio" value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                    <option value="Normal">Normal</option>
                    <option value="High (Urgent)">High (Urgent)</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="co-terms" className="block font-semibold text-slate-700 mb-1">Payment Terms</label>
                  <input id="co-terms" type="text" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                </div>
              </div>

              <div>
                <label htmlFor="co-inst" className="block font-semibold text-slate-700 mb-1">Special Instructions</label>
                <input id="co-inst" type="text" value={specialInstructions} onChange={(e) => setSpecialInstructions(e.target.value)} placeholder="Packing, tolerance, inspection, or dispatch notes..." className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              </div>

              {/* Auto BOM Requirement Preview */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                <div className="flex justify-between items-center font-semibold text-slate-800">
                  <span>Locked BOM Preview ({previewBom ? previewBom.bomCode : 'No BOM'})</span>
                  <span className="font-mono">Order Value: {formatINR(orderQty * unitPrice)}</span>
                </div>
                {previewBom ? (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px] text-slate-600 pt-1">
                    {previewBom.lines.map((l) => {
                      const it = state.items.find((x) => x.code === l.childItemCode);
                      const req = orderQty * l.qtyPer * (1 + (l.scrapPct || 0) / 100);
                      return (
                        <div key={l.id} className="flex justify-between">
                          <span className="truncate">{it?.name || l.childItemCode}:</span>
                          <strong>{formatQty(req, it?.uom || 'pcs')} {it?.uom || 'pcs'}</strong>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-amber-700">No BOM configured for this product yet. You can add one in Products & Setup.</p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreateModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer">
                  Create Order & Lock BOM
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
