import React, { useState } from 'react';
import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatINR, formatQty } from '../data/initialErpData';
import { CustomerOrder } from '../types/erp';
import { getBomsInForce, getLatestBomForItem } from '../utils/lotEngine';
import { orderLines, roundRequirement } from '../utils/orderProgress';
import { addDays, TODAY_ISO } from '../utils/today';
import { AttachmentPicker, PickedFile } from './Attachments';
import { Btn, Field, inputClass, Modal } from './ui';

interface Line {
  productCode: string;
  qty: string;
  unitPrice: string;
  spec: string;
  bomCode?: string;
}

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
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Customer" required>
            <select className={inputClass} value={customerId} disabled={Boolean(order)} onChange={(e) => { setCustomerId(e.target.value); setAddress(null); }} required>
              {(order ? state.customers : customers).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Order date" required>
            <input className={inputClass} type="date" value={orderDate} disabled={Boolean(order)} onChange={(e) => setOrderDate(e.target.value)} required />
          </Field>
          <Field label="Required delivery date" required>
            <input className={inputClass} type="date" value={due} min={orderDate} onChange={(e) => setDue(e.target.value)} required />
          </Field>
        </div>
        {onNewCustomer && !order && (
          <button type="button" onClick={onNewCustomer} className="text-sm font-semibold text-blue-800 underline underline-offset-2 cursor-pointer">
            Customer not in the list? Add them first
          </button>
        )}

        <div className="space-y-2">
          <h4 className="text-sm font-bold text-slate-900">Products</h4>
          {lines.map((l, i) => {
            const item = state.items.find((x) => x.code === l.productCode);
            const choices = getBomsInForce(l.productCode, state.boms);
            const bom = choices.find((b) => b.bomCode === l.bomCode) || getLatestBomForItem(l.productCode, state.boms, TODAY_ISO);
            return (
              <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                  <Field label="Product" required className="col-span-2 sm:col-span-5">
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
                  </Field>
                  <Field label={`Quantity (${item?.uom || 'pcs'})`} required className="sm:col-span-2">
                    <input className={inputClass} type="number" step="any" min="0" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value })} required />
                  </Field>
                  <Field label="Unit price (₹)" required className="sm:col-span-2">
                    <input className={inputClass} type="number" step="any" min="0" value={l.unitPrice} onChange={(e) => patch(i, { unitPrice: e.target.value })} required />
                  </Field>
                  <p className="sm:col-span-2 sm:text-right text-sm font-bold tabular-nums pb-2">{formatINR((Number(l.qty) || 0) * (Number(l.unitPrice) || 0))}</p>
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((_, x) => x !== i))}
                    className="inline-flex items-center justify-center min-w-9 min-h-9 rounded-lg text-slate-600 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-30 cursor-pointer justify-self-end"
                    aria-label={`Remove product ${i + 1}`}
                    title="Remove this product"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className={choices.length > 1 ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : ''}>
                  <Field label="Specification">
                    <input className={inputClass} value={l.spec} onChange={(e) => patch(i, { spec: e.target.value })} />
                  </Field>
                  {choices.length > 1 && (
                    <Field label="Material list (BOM)">
                      <select className={inputClass} value={bom?.bomCode} onChange={(e) => patch(i, { bomCode: e.target.value })}>
                        {choices.map((b) => <option key={b.bomCode} value={b.bomCode}>{b.variant || 'Standard'} ({b.bomCode})</option>)}
                      </select>
                    </Field>
                  )}
                </div>
                {bom ? (
                  <p className="text-xs text-slate-700">
                    <strong>Material needed:</strong>{' '}
                    {bom.lines
                      .map((b) => {
                        const m = state.items.find((x) => x.code === b.childItemCode);
                        const net = roundRequirement((Number(l.qty) || 0) * b.qtyPer, m?.uom || 'pcs', b.rounding);
                        return `${m?.name || b.childItemCode} ${formatQty(net, m?.uom || 'pcs')} ${m?.uom || ''}`;
                      })
                      .join(', ')}
                    . Wastage is added in the estimate.
                  </p>
                ) : (
                  <p className="flex items-start gap-2 text-xs text-amber-900"><TriangleAlert className="w-4 h-4 shrink-0" /> This product has no approved material list (BOM). Add it in Products & Setup first.</p>
                )}
              </div>
            );
          })}
          <Btn disabled={!unused} onClick={() => unused && setLines((ls) => [...ls, lineFor(unused.code)])}>
            <Plus className="w-3.5 h-3.5" /> Add product
          </Btn>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="Priority">
            <select className={inputClass} value={priority} onChange={(e) => setPriority(e.target.value as CustomerOrder['priority'])}>
              <option>Normal</option>
              <option>High (Urgent)</option>
              <option>Low</option>
            </select>
          </Field>
          <Field label="Payment terms">
            <input className={inputClass} value={terms ?? (customer?.paymentTerms || 'Net 30')} onChange={(e) => setTerms(e.target.value)} />
          </Field>
          <Field label="Discount (₹)">
            <input className={inputClass} type="number" min="0" step="any" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </Field>
          {!order && (
            <Field label="Advance received (₹)">
              <input className={inputClass} type="number" min="0" step="any" value={advance} onChange={(e) => setAdvance(e.target.value)} />
            </Field>
          )}
        </div>
        {!order && (
          <Field label="Delivery address">
            <input className={inputClass} value={address ?? (customer?.shippingAddress || customer?.address || '')} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        )}
        <Field label="Delivery instructions">
          <textarea className={inputClass} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {!order && <AttachmentPicker files={files} onAdd={(f) => setFiles((x) => [...x, f])} onRemove={(i) => setFiles((x) => x.filter((_, n) => n !== i))} />}

        <div className="form-actions flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            Order value <strong className="tabular-nums">{formatINR(total - (Number(discount) || 0))}</strong>
          </p>
          <div className="flex flex-wrap gap-2">
            <Btn onClick={onClose}>Cancel</Btn>
            <Btn type="submit" tone="primary">{order ? 'Save order' : 'Create order and open estimate'}</Btn>
          </div>
        </div>
      </form>
    </Modal>
  );
}
