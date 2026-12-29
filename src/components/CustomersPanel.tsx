import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatINR } from '../data/initialErpData';
import { Customer, OrderDocument } from '../types/erp';
import { TODAY_ISO } from '../utils/today';
import { ActionForm, Badge, Btn, Card, DataTable, inputClass, Modal, ReasonButton } from './ui';
import { AttachmentPicker, DocumentLink } from './Attachments';
import { netOrderValue } from '../utils/orderProgress';

export function CustomersPanel() {
  const { state, createCustomer, deleteCustomer, openOrderDetails, can } = useErp();
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const [documents, setDocuments] = useState<OrderDocument[]>([]);
  const [viewing, setViewing] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const canEdit = can('manage_orders');

  const open = (c: Customer | 'new') => {
    setDocuments(c === 'new' ? [] : c.documents || []);
    setEditing(c);
  };
  const q = search.trim().toLowerCase();
  const rows = state.customers.filter((c) => !q || `${c.id} ${c.name} ${c.contactPerson} ${c.phone} ${c.gstNo || ''}`.toLowerCase().includes(q));
  const ordersOf = (id: string) => state.customerOrders.filter((o) => o.customerId === id);
  const viewed = state.customers.find((c) => c.id === viewing);
  const cur = editing && editing !== 'new' ? editing : undefined;

  return (
    <Card
      title={`Customers (${state.customers.length})`}
      action={
        <div className="flex flex-1 basis-72 sm:max-w-md flex-wrap gap-2">
          <input
            type="search"
            aria-label="Search customers"
            placeholder="Search name, phone or GST"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} flex-1 basis-52`}
          />
          {canEdit && (
            <Btn tone="primary" onClick={() => open('new')}>
              <Plus className="w-3.5 h-3.5" /> New Customer
            </Btn>
          )}
        </div>
      }
    >
      <DataTable
        rows={rows}
        rowKey={(c) => c.id}
        empty="No customer found."
        onRowClick={(c) => setViewing(c.id)}
        columns={[
          { label: 'Company', render: (c) => <><strong>{c.name}</strong><span className="block text-slate-600 font-normal">{c.id}</span></> },
          { label: 'Contact', render: (c) => <span>{c.contactPerson}<span className="block text-slate-600">{c.phone} {c.email}</span></span> },
          { label: 'GST number', render: (c) => c.gstNo || '-' },
          { label: 'Type and terms', render: (c) => <>{c.customerType || '-'}{c.paymentTerms && <span className="block whitespace-nowrap text-slate-600">{c.paymentTerms}</span>}</> },
          { label: 'Status', render: (c) => <Badge>{c.status || 'Active'}</Badge> },
          { label: 'Orders', num: true, render: (c) => ordersOf(c.id).length },
          { label: 'Order value', num: true, render: (c) => formatINR(ordersOf(c.id).filter((o) => o.status !== 'Cancelled').reduce((s, o) => s + netOrderValue(o), 0)) },
          {
            label: '',
            render: (c) =>
              canEdit && (
                <span className="flex gap-1.5 sm:justify-end" onClick={(e) => e.stopPropagation()}>
                  <Btn onClick={() => open(c)}>Edit</Btn>
                  <ReasonButton label="Delete" tone="danger" title={`Delete ${c.name}`} onConfirm={(r) => deleteCustomer(c.id, r)} />
                </span>
              ),
          },
        ]}
      />

      {viewed && (
        <Modal title={`${viewed.name} (${viewed.id})`} onClose={() => setViewing(null)} wide>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {[
              ['Contact person', viewed.contactPerson], ['Phone', viewed.phone], ['Email', viewed.email], ['GST number', viewed.gstNo],
              ['Payment terms', viewed.paymentTerms], ['Customer type', viewed.customerType], ['Address', viewed.address],
              ['Billing address', viewed.billingAddress || viewed.address], ['Shipping address', viewed.shippingAddress || viewed.address], ['Notes', viewed.notes],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-slate-600">{k}</dt>
                <dd className="font-semibold text-slate-900 break-words">{v || '-'}</dd>
              </div>
            ))}
          </dl>
          {(viewed.documents || []).length > 0 && (
            <div className="flex flex-wrap gap-2 text-xs">{viewed.documents!.map((d) => <DocumentLink key={d.id} doc={d} />)}</div>
          )}
          <DataTable
            rows={ordersOf(viewed.id)}
            rowKey={(o) => o.orderId}
            empty="No orders from this customer yet."
            onRowClick={(o) => openOrderDetails(o.orderId)}
            columns={[
              { label: 'Order', render: (o) => <strong className="text-blue-800">{o.orderId}</strong> },
              { label: 'Product', render: (o) => o.productName },
              { label: 'Status', render: (o) => <Badge>{o.status}</Badge> },
              { label: 'Value', num: true, render: (o) => formatINR(netOrderValue(o)) },
            ]}
          />
        </Modal>
      )}

      {editing && (
        <Modal title={cur ? `Edit ${cur.name}` : 'New customer'} onClose={() => setEditing(null)} wide>
          <ActionForm
            columns="sm:grid-cols-2 lg:grid-cols-3"
            fields={[
              { name: 'name', label: 'Company name', required: true, value: cur?.name },
              { name: 'contactPerson', label: 'Contact person', required: true, value: cur?.contactPerson },
              { name: 'phone', label: 'Phone', required: true, value: cur?.phone },
              { name: 'email', label: 'Email', type: 'email', value: cur?.email },
              { name: 'gstNo', label: 'GST number', value: cur?.gstNo, hint: '15 characters' },
              { name: 'customerType', label: 'Customer type', type: 'select', options: ['Corporate', 'Distributor', 'Retailer', 'OEM', 'Government', 'Other'], value: cur?.customerType || 'Corporate' },
              { name: 'paymentTerms', label: 'Payment terms', value: cur?.paymentTerms || 'Net 30' },
              { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive'], value: cur?.status || 'Active' },
              { name: 'address', label: 'Address', required: true, value: cur?.address },
              { name: 'billingAddress', label: 'Billing address (if different)', value: cur?.billingAddress },
              { name: 'shippingAddress', label: 'Shipping address (if different)', value: cur?.shippingAddress },
              { name: 'notes', label: 'Notes', value: cur?.notes },
            ]}
            submitLabel={cur ? 'Save customer' : 'Add customer'}
            onCancel={() => setEditing(null)}
            onSubmit={(v) => {
              const res = createCustomer({ ...cur, ...(v as unknown as Customer), status: v.status as Customer['status'], documents, id: cur?.id as string });
              if (res.ok) setEditing(null);
              return res;
            }}
          >
            {() => (
              <AttachmentPicker
                files={documents}
                onAdd={(f) => setDocuments((d) => [...d, { id: `DOC-${Date.now()}`, category: 'Customer', notes: '', uploadedBy: '', uploadedAt: TODAY_ISO, ...f }])}
                onRemove={(i) => setDocuments((d) => d.filter((_, x) => x !== i))}
              />
            )}
          </ActionForm>
        </Modal>
      )}
    </Card>
  );
}
