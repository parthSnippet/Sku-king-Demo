import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatINR, formatQty } from '../data/initialErpData';
import { CustomerOrder } from '../types/erp';
import { getBomsInForce, getLatestBomForItem } from '../utils/lotEngine';
import { orderLines, roundRequirement } from '../utils/orderProgress';
import { addDays, TODAY_ISO } from '../utils/today';
import { AttachmentPicker, PickedFile } from './Attachments';
import { Btn, inputClass, Modal } from './ui';

interface Line {
  productCode: string;
  qty: string;
  unitPrice: string;
  spec: string;
  bomCode?: string;
}

const label = 'block text-[11px] font-semibold text-slate-600 mb-1';

/** Creates an order, or changes one whose plan is not approved yet. */
export function OrderFormModal({ order, onClose, onNewCustomer }: { order?: CustomerOrder; onClose: () => void; onNewCustomer?: () => void }) {
  const { state, createCustomerOrder, updateCustomerOrder, openEstimate } = useErp();
  const products = state.items.filter((i) => (i.type === 'finished' || i.category === 'Finished Goods') && i.status !== 'Inactive');
  const customers = state.customers.filter((c) => c.status !== 'Inactive');
  const lineFor = (code: string): Line => {
    const p = state.items.find((i) => i.code === code);
    return { productCode: code, qty: '100', unitPrice: String(p?.sellingPrice || 0), spec: p?.spec || '' };
  };
  const [lines, setLines] = useState<Line[]>(() =>
    order
      ? orderLines(order).map((l) => ({ productCode: l.productCode, qty: String(l.qty), unitPrice: String(l.unitPrice), spec: l.spec, bomCode: l.bomCode }))
      : products[0]
      ? [lineFor(products[0].code)]
      : []
  );
  const [customerId, setCustomerId] = useState(order?.customerId || customers[0]?.id || '');
  const customer = state.customers.find((c) => c.id === customerId);
  const [address, setAddress] = useState<string | null>(null);
  const [orderDate, setOrderDate] = useState(order?.orderDate || TODAY_ISO);
  const [due, setDue] = useState(order?.expectedDeliveryDate || addDays(TODAY_ISO, 21));
  const [priority, setPriority] = useState<CustomerOrder['priority']>(order?.priority || 'Normal');
  const [terms, setTerms] = useState<string | null>(order ? order.paymentTerms : null);
  const [discount, setDiscount] = useState(String(order?.discountAmount || 0));
  const [advance, setAdvance] = useState('0');
  const [notes, setNotes] = useState(order?.specialInstructions || '');
  const [files, setFiles] = useState<PickedFile[]>([]);

  const patch = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, x) => (x === i ? { ...l, ...p } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0);
  const unused = products.find((p) => !lines.some((l) => l.productCode === p.code));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = lines.map((l) => ({ productCode: l.productCode, qty: Number(l.qty), unitPrice: Number(l.unitPrice), spec: l.spec, bomCode: l.bomCode }));
    if (order) {
      const res = updateCustomerOrder(order.orderId, {
        expectedDeliveryDate: due, priority, paymentTerms: terms || '', specialInstructions: notes, discountAmount: Number(discount), lines: clean,
      });
      if (res.ok) onClose();
      return;
    }
    if (!customer) return;
    const res = createCustomerOrder({
      customerId, customerName: customer.name, customerContact: `${customer.contactPerson} · ${customer.phone}`,
      customerAddress: address ?? (customer.shippingAddress || customer.address), orderDate, expectedDeliveryDate: due, lines: clean,
      discountAmount: Number(discount), advancePayment: Number(advance), paymentTerms: terms ?? (customer.paymentTerms || 'Net 30'), priority, specialInstructions: notes,
      documents: files.map((f) => ({ ...f, category: 'Customer PO', notes: '' })),
    });
    if (res.ok && res.id) {
      onClose();
      openEstimate(res.id);
    }
  };

  return (
    <Modal title={order ? `Edit ${order.orderId}` : 'New customer order'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label>
            <span className={label}>Customer</span>
            <select className={inputClass} value={customerId} disabled={Boolean(order)} onChange={(e) => { setCustomerId(e.target.value); setAddress(null); }} required>
              {(order ? state.customers : customers).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>
            <span className={label}>Order date</span>
            <input className={inputClass} type="date" value={orderDate} disabled={Boolean(order)} onChange={(e) => setOrderDate(e.target.value)} required />
          </label>
          <label>
            <span className={label}>Required delivery date</span>
            <input className={inputClass} type="date" value={due} min={orderDate} onChange={(e) => setDue(e.target.value)} required />
          </label>
        </div>
        {onNewCustomer && !order && (
          <button type="button" onClick={onNewCustomer} className="text-blue-700 hover:underline cursor-pointer">
            Customer not in the list? Add them first
          </button>
        )}

        <div className="space-y-2">
          <p className="font-bold text-slate-900">Products</p>
          {lines.map((l, i) => {
            const item = state.items.find((x) => x.code === l.productCode);
            const choices = getBomsInForce(l.productCode, state.boms);
            const bom = choices.find((b) => b.bomCode === l.bomCode) || getLatestBomForItem(l.productCode, state.boms, TODAY_ISO);
            return (
              <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
                  <label className="col-span-2 sm:col-span-5">
                    <span className={label}>Product</span>
                    <select
                      className={inputClass}
                      value={l.productCode}
                      onChange={(e) => {
                        const p = state.items.find((x) => x.code === e.target.value);
                        patch(i, { productCode: e.target.value, unitPrice: String(p?.sellingPrice || 0), spec: p?.spec || '', bomCode: undefined });
                      }}
                    >
                      {products.map((p) => <option key={p.code} value={p.code}>{p.name} ({p.code})</option>)}
                    </select>
                  </label>
                  <label className="sm:col-span-2">
                    <span className={label}>Quantity ({item?.uom})</span>
                    <input className={inputClass} type="number" step="any" min="0" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value })} required />
                  </label>
                  <label className="sm:col-span-2">
                    <span className={label}>Unit price (₹)</span>
                    <input className={inputClass} type="number" step="any" min="0" value={l.unitPrice} onChange={(e) => patch(i, { unitPrice: e.target.value })} required />
                  </label>
                  <p className="sm:col-span-2 text-right font-mono font-bold pb-2">{formatINR((Number(l.qty) || 0) * (Number(l.unitPrice) || 0))}</p>
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((_, x) => x !== i))}
                    className="pb-2 text-slate-500 hover:text-rose-700 disabled:opacity-30 cursor-pointer justify-self-end"
                    aria-label={`Remove product ${i + 1}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <label className="block">
                  <span className={label}>Specification</span>
                  <input className={inputClass} value={l.spec} onChange={(e) => patch(i, { spec: e.target.value })} />
                </label>
                {choices.length > 1 && (
                  <label className="block">
                    <span className={label}>BOM variant</span>
                    <select className={inputClass} value={bom?.bomCode} onChange={(e) => patch(i, { bomCode: e.target.value })}>
                      {choices.map((b) => <option key={b.bomCode} value={b.bomCode}>{b.variant || 'Standard'} ({b.bomCode})</option>)}
                    </select>
                  </label>
                )}
                {bom ? (
                  <p className="text-[11px] text-slate-600">
                    <strong>{bom.bomCode}:</strong>{' '}
                    {bom.lines
                      .map((b) => {
                        const m = state.items.find((x) => x.code === b.childItemCode);
                        const net = roundRequirement((Number(l.qty) || 0) * b.qtyPer, m?.uom || 'pcs', b.rounding);
                        return `${m?.name || b.childItemCode} ${formatQty(net, m?.uom || 'pcs')} ${m?.uom || ''}`;
                      })
                      .join(', ')}{' '}
                    (net, wastage is added in the estimate)
                  </p>
                ) : (
                  <p className="text-[11px] text-amber-700">No approved BOM for this product. Add one in Products & Setup first.</p>
                )}
              </div>
            );
          })}
          <Btn disabled={!unused} onClick={() => unused && setLines((ls) => [...ls, lineFor(unused.code)])}>
            <Plus className="w-3.5 h-3.5" /> Add product
          </Btn>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label>
            <span className={label}>Priority</span>
            <select className={inputClass} value={priority} onChange={(e) => setPriority(e.target.value as CustomerOrder['priority'])}>
              <option>Normal</option>
              <option>High (Urgent)</option>
              <option>Low</option>
            </select>
          </label>
          <label>
            <span className={label}>Payment terms</span>
            <input className={inputClass} value={terms ?? (customer?.paymentTerms || 'Net 30')} onChange={(e) => setTerms(e.target.value)} />
          </label>
          <label>
            <span className={label}>Discount (₹)</span>
            <input className={inputClass} type="number" min="0" step="any" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </label>
          {!order && (
            <label>
              <span className={label}>Advance received (₹)</span>
              <input className={inputClass} type="number" min="0" step="any" value={advance} onChange={(e) => setAdvance(e.target.value)} />
            </label>
          )}
        </div>
        {!order && (
          <label className="block">
            <span className={label}>Delivery address</span>
            <input className={inputClass} value={address ?? (customer?.shippingAddress || customer?.address || '')} onChange={(e) => setAddress(e.target.value)} />
          </label>
        )}
        <label className="block">
          <span className={label}>Delivery instructions</span>
          <textarea className={inputClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {!order && <AttachmentPicker files={files} onAdd={(f) => setFiles((x) => [...x, f])} onRemove={(i) => setFiles((x) => x.filter((_, n) => n !== i))} />}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
          <p className="font-mono text-sm">
            Order value <strong>{formatINR(total - (Number(discount) || 0))}</strong>
          </p>
          <div className="flex gap-2">
            <Btn onClick={onClose}>Cancel</Btn>
            <Btn type="submit" tone="primary">{order ? 'Save order' : 'Create order and open estimate'}</Btn>
          </div>
        </div>
      </form>
    </Modal>
  );
}
