import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { Allowed, Btn, ReasonButton } from '../components/ui';
import { formatDateDDMMMYYYY, formatINR, formatQty, formatRate } from '../data/initialErpData';
import { addDays, TODAY_ISO } from '../utils/today';

export function ProcurementPage() {
  const {
    state,
    upsertSupplier,
    createPurchaseOrder,
    receivePurchaseOrderItem,
    updatePoPaymentStatus,
    cancelPurchaseRequisition,
    cancelPurchaseOrder,
    openOrderDetails,
    can,
  } = useErp();

  const [subTab, setSubTab] = useState<'pos' | 'prs' | 'grns' | 'suppliers'>('pos');

  // New PO form
  const rawItems = state.items.filter((i) => i.type === 'raw' || i.type === 'part' || i.makeOrBuy === 'buy');
  const usualSupplierId = (itemCode: string) =>
    state.suppliers.find((x) => x.name === state.items.find((i) => i.code === itemCode)?.supplier)?.id;
  const [poSupplierId, setPoSupplierId] = useState(usualSupplierId(rawItems[0]?.code) || state.suppliers[0]?.id || '');
  const [poOrderId, setPoOrderId] = useState('');
  const [poItemCode, setPoItemCode] = useState(rawItems[0]?.code || '');
  const [poQty, setPoQty] = useState<number>(100);
  const [poPrice, setPoPrice] = useState<number>(rawItems[0]?.unitRate || 68);
  const [poFreight, setPoFreight] = useState<number>(500);
  const [poTax, setPoTax] = useState<number>(0);
  const [poExpectedDate, setPoExpectedDate] = useState(addDays(TODAY_ISO, 7));
  const [poInv, setPoInv] = useState('');
  const [fromPrId, setFromPrId] = useState<string | undefined>(undefined);

  // GRN receive inputs
  const [grnQtyMap, setGrnQtyMap] = useState<Record<string, { acc: number; rej: number }>>({});

  // Supplier form
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [supTerms, setSupTerms] = useState('Net 30');
  const [supLead, setSupLead] = useState<number>(5);

  const pickPoItem = (itemCode: string) => {
    setPoItemCode(itemCode);
    const supplierId = usualSupplierId(itemCode);
    if (supplierId) setPoSupplierId(supplierId);
  };

  const handleCreatePo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupplierId || !poItemCode || poQty <= 0) return;
    const res = createPurchaseOrder({
      supplierId: poSupplierId,
      orderId: poOrderId || undefined,
      expectedDelivery: poExpectedDate,
      items: [{ itemCode: poItemCode, orderedQty: poQty, unitPrice: poPrice }],
      taxAmount: poTax,
      freightCost: poFreight,
      otherExpense: 0,
      invoiceNo: poInv,
      remarks: fromPrId ? `Converted from ${fromPrId}` : 'Direct Purchase Order',
      fromPrId,
    });
    if (!res.ok) return;
    setFromPrId(undefined);
    setPoInv('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Purchases, Suppliers & Goods Receipt
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Convert MRP shortages into Purchase Orders. Accepting Goods Receipts automatically updates inventory and weighted average cost.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg max-w-full overflow-x-auto sm:shrink-0">
          {(
            [
              { id: 'pos', label: 'Purchase Orders' },
              { id: 'prs', label: `Requisitions (${state.purchaseRequisitions.filter((p) => p.status === 'Open').length})` },
              { id: 'grns', label: 'Goods Receipts' },
              { id: 'suppliers', label: 'Suppliers' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'pos' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Create Purchase Order {fromPrId ? `(from ${fromPrId})` : ''}
            </h3>
            <Allowed when={can('manage_procurement')}>
            <form onSubmit={handleCreatePo} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end text-xs">
              <div>
                <label htmlFor="po-sup" className="block font-semibold text-slate-600 mb-0.5">Supplier</label>
                <select id="po-sup" value={poSupplierId} onChange={(e) => setPoSupplierId(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  {state.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="po-item" className="block font-semibold text-slate-600 mb-0.5">Item</label>
                <select
                  id="po-item"
                  value={poItemCode}
                  onChange={(e) => {
                    pickPoItem(e.target.value);
                    const it = state.items.find((x) => x.code === e.target.value);
                    if (it) setPoPrice(it.unitRate);
                  }}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                >
                  {rawItems.map((i) => <option key={i.code} value={i.code}>{i.code} — {i.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="po-qty" className="block font-semibold text-slate-600 mb-0.5">Qty / Unit ₹</label>
                <div className="grid grid-cols-2 gap-1">
                  <input id="po-qty" type="number" min={0} step="any" value={poQty} onChange={(e) => setPoQty(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
                  <input type="number" min={0} step="any" value={poPrice} onChange={(e) => setPoPrice(Number(e.target.value))} aria-label="Unit Price" className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
                </div>
              </div>
              <div>
                <label htmlFor="po-fr" className="block font-semibold text-slate-600 mb-0.5">Freight / Tax ₹</label>
                <div className="grid grid-cols-2 gap-1">
                  <input id="po-fr" type="number" min={0} step="any" value={poFreight} onChange={(e) => setPoFreight(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
                  <input type="number" min={0} step="any" value={poTax} onChange={(e) => setPoTax(Number(e.target.value))} aria-label="Tax" className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
                </div>
              </div>
              <div>
                <label htmlFor="po-ord" className="block font-semibold text-slate-600 mb-0.5">Link Order (Opt.)</label>
                <select id="po-ord" value={poOrderId} onChange={(e) => setPoOrderId(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  <option value="">General Stock</option>
                  {state.customerOrders.map((o) => <option key={o.orderId} value={o.orderId}>{o.orderId} ({o.customerName})</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="po-due" className="block font-semibold text-slate-600 mb-0.5">Expected Delivery</label>
                <input id="po-due" type="date" value={poExpectedDate} onChange={(e) => setPoExpectedDate(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
              </div>
              <div>
                <label htmlFor="po-inv" className="block font-semibold text-slate-600 mb-0.5">Invoice / Quote Ref</label>
                <input id="po-inv" type="text" value={poInv} onChange={(e) => setPoInv(e.target.value)} placeholder="Optional" className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
              </div>
              <button type="submit" className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer">
                <Plus className="w-3.5 h-3.5" />
                <span>Issue PO</span>
              </button>
            </form>
            </Allowed>
          </section>

          <section className="space-y-3">
            {state.purchaseOrders.map((po) => (
              <div key={po.poId} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-bold text-sm text-slate-900">
                      {po.poId} · {po.supplierName}
                    </p>
                    <p className="text-slate-500">
                      {formatDateDDMMMYYYY(po.orderDate)} · Status: <strong>{po.status}</strong> · Payment: <strong>{po.paymentStatus}</strong>
                      {po.orderId ? ` · Linked Order: ${po.orderId}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 font-mono">
                    <span className="font-bold text-slate-900">Total: {formatINR(po.totalAmount)}</span>
                    <select
                      aria-label={`Payment status for ${po.poId}`}
                      value={po.paymentStatus}
                      disabled={!can('manage_procurement') && !can('manage_finance')}
                      onChange={(e) => updatePoPaymentStatus(po.poId, e.target.value as typeof po.paymentStatus)}
                      className="rounded border border-slate-300 px-2 py-1 font-sans"
                    >
                      <option value="Unpaid">Unpaid</option>
                      <option value="Partial">Partial</option>
                      <option value="Paid">Paid</option>
                    </select>
                    {can('manage_procurement') && !['Received', 'Cancelled'].includes(po.status) && po.items.every((l) => l.receivedQty === 0) && (
                      <ReasonButton label="Cancel order" tone="danger" title={`Cancel ${po.poId}`} onConfirm={(r) => cancelPurchaseOrder(po.poId, r)} />
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="py-2 px-3">Item</th>
                        <th className="py-2 px-3 text-right">Ordered</th>
                        <th className="py-2 px-3 text-right">Received</th>
                        <th className="py-2 px-3 text-right">Rate</th>
                        <th className="py-2 px-3 text-right">Receive Goods (GRN)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {po.items.map((l) => {
                        const rem = Math.max(0, l.orderedQty - l.receivedQty);
                        const key = `${po.poId}-${l.itemCode}`;
                        const draft = grnQtyMap[key] || { acc: rem, rej: 0 };
                        return (
                          <tr key={l.itemCode}>
                            <td className="py-2 px-3"><span className="font-sans font-semibold">{state.items.find((i) => i.code === l.itemCode)?.name}</span> {l.itemCode}</td>
                            <td className="py-2 px-3 text-right">{formatQty(l.orderedQty, l.uom)} {l.uom}</td>
                            <td className="py-2 px-3 text-right">{formatQty(l.receivedQty, l.uom)} {l.uom}</td>
                            <td className="py-2 px-3 text-right">{formatRate(l.unitPrice)}</td>
                            <td className="py-2 px-3 text-right">
                              {po.status === 'Cancelled' ? (
                                <span className="text-slate-500 font-sans">Cancelled</span>
                              ) : rem <= 0 ? (
                                <span className="text-emerald-700 font-sans font-semibold">Fully Received</span>
                              ) : !can('manage_procurement') && !can('manage_inventory') ? (
                                <span className="text-slate-500 font-sans">Not received yet</span>
                              ) : (
                                <div className="inline-flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min={0} step="any"
                                    value={draft.acc}
                                    onChange={(e) => setGrnQtyMap((p) => ({ ...p, [key]: { ...draft, acc: Number(e.target.value) } }))}
                                    className="w-16 rounded border border-slate-300 px-1.5 py-1 text-right"
                                    aria-label="Accepted Qty"
                                  />
                                  <input
                                    type="number"
                                    min={0} step="any"
                                    value={draft.rej}
                                    onChange={(e) => setGrnQtyMap((p) => ({ ...p, [key]: { ...draft, rej: Number(e.target.value) } }))}
                                    className="w-14 rounded border border-slate-300 px-1.5 py-1 text-right"
                                    aria-label="Rejected Qty"
                                    placeholder="Rej"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const res = receivePurchaseOrderItem({
                                        poId: po.poId,
                                        itemCode: l.itemCode,
                                        receivedQty: draft.acc + draft.rej,
                                        acceptedQty: draft.acc,
                                        rejectedQty: draft.rej,
                                        remarks: 'GRN posted from Procurement',
                                      });
                                      if (res.ok) setGrnQtyMap(({ [key]: _done, ...rest }) => rest);
                                    }}
                                    className="px-2.5 py-1 rounded bg-emerald-700 text-white font-sans font-semibold cursor-pointer"
                                  >
                                    Post GRN
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {subTab === 'prs' && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">PR ID</th>
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4">Order Ref</th>
                  <th className="py-3 px-4 text-right">Qty</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {state.purchaseRequisitions.map((pr) => (
                  <tr key={pr.id}>
                    <td className="py-3 px-4 font-bold">{pr.id}</td>
                    <td className="py-3 px-4"><span className="font-sans font-semibold">{state.items.find((i) => i.code === pr.itemCode)?.name}</span><br />{pr.itemCode}</td>
                    <td className="py-3 px-4">{pr.orderId ? <button type="button" className="text-blue-700 hover:underline cursor-pointer" onClick={() => openOrderDetails(pr.orderId!, 'purchase')}>{pr.orderId}</button> : 'Stock'}</td>
                    <td className="py-3 px-4 text-right">{formatQty(pr.requestedQty, pr.uom)} {pr.uom}</td>
                    <td className="py-3 px-4 font-sans font-semibold">{pr.status}</td>
                    <td className="py-3 px-4 text-right">
                      {pr.status === 'Open' && (
                        <button
                          type="button"
                          onClick={() => {
                            pickPoItem(pr.itemCode);
                            setPoQty(pr.requestedQty);
                            setPoPrice(pr.estimatedUnitCost);
                            setPoOrderId(pr.orderId || '');
                            setFromPrId(pr.id);
                            setSubTab('pos');
                          }}
                          className="px-2.5 py-1 rounded bg-blue-700 text-white font-sans font-semibold cursor-pointer"
                        >
                          Convert to PO
                        </button>
                      )}
                      {pr.status === 'Open' && can('manage_procurement') && (
                        <span className="ml-1.5 font-sans"><Btn onClick={() => cancelPurchaseRequisition(pr.id)}>Cancel</Btn></span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'grns' && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">GRN ID & Date</th>
                  <th className="py-3 px-4">PO / Order</th>
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4 text-right">Accepted / Rej</th>
                  <th className="py-3 px-4 text-right">Unit Cost</th>
                  <th className="py-3 px-4">Received By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {state.goodsReceipts.map((g) => (
                  <tr key={g.grnId}>
                    <td className="py-3 px-4 font-bold">{g.grnId}<br /><span className="font-normal text-slate-500">{formatDateDDMMMYYYY(g.receiptDate)}</span></td>
                    <td className="py-3 px-4">{g.poId} · {g.orderId || 'Stock'}</td>
                    <td className="py-3 px-4">{g.itemCode}</td>
                    <td className="py-3 px-4 text-right"><strong className="text-emerald-700">{g.acceptedQty}</strong> / <span className="text-rose-700">{g.rejectedQty}</span></td>
                    <td className="py-3 px-4 text-right">{formatRate(g.effectiveUnitCost)}</td>
                    <td className="py-3 px-4 font-sans">{g.receivedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {subTab === 'suppliers' && (
        <div className="space-y-5">
          <section className="bg-white rounded-xl border border-slate-200 p-4">
            <Allowed when={can('manage_procurement')}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!supName.trim()) return;
                const res = upsertSupplier({ name: supName.trim(), contactPerson: supContact.trim() || supName.trim(), phone: supPhone.trim(), email: '', address: supAddress.trim(), paymentTerms: supTerms, leadTimeDays: supLead });
                if (!res.ok) return;
                setSupName('');
                setSupContact('');
                setSupPhone('');
                setSupAddress('');
              }}
              className="grid grid-cols-1 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 items-end text-xs"
            >
              <input type="text" required placeholder="Supplier Name" value={supName} onChange={(e) => setSupName(e.target.value)} className="rounded border border-slate-300 px-3 py-2" />
              <input type="text" placeholder="Contact Person" value={supContact} onChange={(e) => setSupContact(e.target.value)} className="rounded border border-slate-300 px-3 py-2" />
              <input type="text" placeholder="Phone" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} className="rounded border border-slate-300 px-3 py-2" />
              <input type="text" placeholder="City or address" value={supAddress} onChange={(e) => setSupAddress(e.target.value)} className="rounded border border-slate-300 px-3 py-2" />
              <input type="text" placeholder="Terms (e.g. Net 30)" value={supTerms} onChange={(e) => setSupTerms(e.target.value)} className="rounded border border-slate-300 px-3 py-2" />
              <input type="number" min={1} value={supLead} onChange={(e) => setSupLead(Number(e.target.value))} placeholder="Lead days" className="rounded border border-slate-300 px-3 py-2 font-mono" />
              <button type="submit" className="px-3 py-2 rounded bg-blue-700 text-white font-semibold cursor-pointer">Add Supplier</button>
            </form>
            </Allowed>
          </section>

          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Terms</th>
                    <th className="py-3 px-4 text-right">Lead Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="py-3 px-4 font-semibold text-slate-900">{s.name}<br /><span className="font-mono text-[11px] text-slate-500">{s.id}</span></td>
                      <td className="py-3 px-4">
                        {[s.contactPerson, s.phone].filter(Boolean).join(' · ')}
                        {s.address && <span className="block text-slate-500">{s.address}</span>}
                      </td>
                      <td className="py-3 px-4">{s.paymentTerms}</td>
                      <td className="py-3 px-4 text-right font-mono">{s.leadTimeDays} days</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
