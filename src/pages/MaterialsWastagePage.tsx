import { useMemo, useState } from 'react';
import { Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { ActionForm, Badge, BarList, Btn, Card, DataTable, FieldDef, inputClass, LinkBtn, Modal, Notice, PageTitle, ReasonButton, Stat, SubTabs } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatDateTime, formatINR, formatQty, formatRate } from '../data/initialErpData';
import { InventoryCategory, InventoryTxnType, ItemMaster } from '../types/erp';
import { canDeleteInventoryItem } from '../utils/erpTransactions';
import { computeThreeBucketStock, getLatestBomForItem, isOpenWorkOrder, roundByUom } from '../utils/lotEngine';
import { availableStock, getMaterialPositions, getOnOrderQty, isLowStock, needsRefill, newestTransactions } from '../utils/orderProgress';

const CATEGORIES: InventoryCategory[] = [
  'Raw Materials', 'Components', 'Work In Progress (WIP)', 'Semi-Finished Goods', 'Finished Goods', 'Packaging Materials', 'Consumables', 'Rejected Materials', 'Scrap',
];

const ENTRY_TYPES: Array<{ id: InventoryTxnType; label: string }> = [
  { id: 'Stock In', label: 'Stock In: goods came without a purchase order' },
  { id: 'Stock Out', label: 'Stock Out: goods left the store' },
  { id: 'Reconciliation', label: 'Reconciliation: enter the counted stock' },
  { id: 'Stock Adjustment', label: 'Stock Adjustment: correct by plus or minus' },
  { id: 'Stock Transfer', label: 'Stock Transfer: move to another warehouse' },
  { id: 'Stock Reservation', label: 'Stock Reservation: keep for later' },
  { id: 'Stock Release', label: 'Stock Release: undo a reservation made by hand' },
  { id: 'Scrap Entry', label: 'Scrap Entry: throw away' },
];

const SCRAP_TYPES = ['Reusable Scrap (Trim Regrind)', 'Reusable Scrap (Granule Regrind)', 'Non-Reusable Scrap'];

const TABS = [
  { id: 'stock', label: 'Stock' },
  { id: 'shortages', label: 'Shortages' },
  { id: 'use', label: 'Material use' },
  { id: 'wastage', label: 'Wastage' },
  { id: 'movements', label: 'Stock movements' },
] as const;

/** A zero says nothing on a small screen, where every value has its own line. */
const orZero = (qty: number, uom: ItemMaster['uom']) => (qty === 0 ? <span className="phone-hide">0</span> : formatQty(qty, uom));
/** "OP-01 · Issue to Production (RM Prep)" as "Issue to Production". */
const stageName = (label: string) => label.replace(/^\S+ · /, '').replace(/ \(.*\)$/, '');
/** What the factory makes itself is produced, not bought. */
const isBought = (i: ItemMaster) => i.makeOrBuy === 'buy' || i.type === 'raw';

const itemLabel = (i: ItemMaster) => `${i.name} (${formatQty(i.stockFree, i.uom)} ${i.uom} in store)`;

/** Stock changes that no purchase, production or dispatch entry makes. */
function StockEntryDialog({ itemCode, onClose }: { itemCode?: string; onClose: () => void }) {
  const { state, recordInventoryOp } = useErp();
  const itemOf = (code: string) => state.items.find((i) => i.code === code) || state.items[0];
  return (
    <Modal title="New stock entry" onClose={onClose} wide>
      <ActionForm
        submitLabel="Save stock entry"
        onCancel={onClose}
        fields={(v) => {
          const type = (v.type || 'Stock In') as InventoryTxnType;
          const item = itemOf(v.itemCode || itemCode || '');
          const mustExplain = type === 'Stock Adjustment' || type === 'Reconciliation';
          const fields: FieldDef[] = [
            { name: 'type', label: 'What happened?', type: 'select', wide: true, options: ENTRY_TYPES.map((t) => ({ value: t.id, label: t.label })) },
            { name: 'itemCode', label: 'Item', type: 'select', wide: true, value: itemCode, options: state.items.map((i) => ({ value: i.code, label: `${itemLabel(i)}, ${i.code}` })) },
            {
              name: 'qty', type: 'number', required: true,
              label: `${type === 'Reconciliation' ? 'Counted stock' : type === 'Stock Adjustment' ? 'Plus or minus' : 'Quantity'} (${item?.uom})`,
              value: type === 'Stock Transfer' ? item?.stockFree : undefined,
              hint: type === 'Stock Adjustment' ? 'For example -5 to take away 5.' : undefined,
            },
          ];
          if (['Stock In', 'Stock Adjustment', 'Reconciliation'].includes(type)) {
            fields.push({ name: 'unitCost', label: `Price per ${item?.uom} (₹)`, type: 'number', hint: `Empty means ${formatRate(item?.avgCost || item?.unitRate || 0)}, the average price.` });
          }
          if (type === 'Stock Transfer') fields.push({ name: 'warehouse', label: 'To which warehouse?', required: true });
          fields.push(
            { name: 'orderId', label: 'Belongs to an order?', type: 'select', options: [{ value: '', label: 'No' }, ...state.customerOrders.map((o) => ({ value: o.orderId, label: `${o.orderId}, ${o.customerName}` }))] },
            { name: 'remarks', label: mustExplain ? 'Reason' : 'Remarks', required: mustExplain, wide: true }
          );
          return fields;
        }}
        onSubmit={(v) => {
          const res = recordInventoryOp({
            type: v.type as InventoryTxnType,
            itemCode: v.itemCode,
            qty: Number(v.qty),
            unitCost: v.unitCost?.trim() ? Number(v.unitCost) : undefined,
            warehouse: v.warehouse?.trim() || undefined,
            orderId: v.orderId || undefined,
            remarks: v.remarks.trim() || v.type,
          });
          if (res.ok) onClose();
          return res;
        }}
      >
        {(v) => {
          const item = itemOf(v.itemCode);
          if (!item) return null;
          return (
            <p className="text-sm text-slate-700">
              Now in store: <strong>{formatQty(item.stockFree, item.uom)} {item.uom}</strong>, of which {formatQty(item.reservedStock || 0, item.uom)} reserved. Place: {item.warehouse}.
            </p>
          );
        }}
      </ActionForm>
    </Modal>
  );
}

function RequestDialog({ item, onClose }: { item: ItemMaster; onClose: () => void }) {
  const { state, createPurchaseRequisition } = useErp();
  const coming = getOnOrderQty(state, undefined, item.code);
  const suggested = roundByUom(Math.max(item.uom === 'pcs' ? 1 : 0.001, item.minStock * 2 - availableStock(item) - coming), item.uom);
  return (
    <Modal title={`Ask for ${item.name}`} onClose={onClose}>
      <p className="text-sm text-slate-700">Available: {formatQty(availableStock(item), item.uom)} {item.uom}. Minimum: {formatQty(item.minStock, item.uom)} {item.uom}.{coming > 0 && ` On the way: ${formatQty(coming, item.uom)} ${item.uom}.`}</p>
      <ActionForm
        columns="sm:grid-cols-2"
        submitLabel="Request purchase"
        onCancel={onClose}
        fields={[
          { name: 'qty', label: `Quantity (${item.uom})`, type: 'number', required: true, value: suggested },
          { name: 'remarks', label: 'Remarks', wide: true },
        ]}
        onSubmit={(v) => {
          const res = createPurchaseRequisition({ itemCode: item.code, requestedQty: Number(v.qty), remarks: v.remarks.trim() || 'Stock below the minimum' });
          if (res.ok) onClose();
          return res;
        }}
      />
    </Modal>
  );
}

function StockSection({ onAdd }: { onAdd: (itemCode: string) => void }) {
  const { state, can, deleteInventoryItem } = useErp();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [asking, setAsking] = useState<ItemMaster | null>(null);
  const mayStock = can('manage_inventory');
  const mayDelete = mayStock || can('manage_products');
  const mayRequest = mayStock || can('manage_procurement') || can('manage_production') || can('manage_estimates');

  const stock = useMemo(() => computeThreeBucketStock(state.items, state.workOrders, state.jobLots, state.operations), [state.items, state.workOrders, state.jobLots, state.operations]);
  const low = state.items.filter(isLowStock);
  const q = search.trim().toLowerCase();
  const categoryOf = (i: ItemMaster) => i.category || (i.type === 'raw' ? 'Raw Materials' : i.type === 'part' ? 'Components' : 'Finished Goods');
  const rows = stock.filter(({ item }) => (!lowOnly || isLowStock(item)) && (!category || categoryOf(item) === category) && (!q || `${item.name} ${item.code} ${item.warehouse}`.toLowerCase().includes(q)));
  const onTheWay = (code: string) =>
    state.purchaseRequisitions.filter((r) => r.itemCode === code && r.status === 'Open').reduce((s, r) => s + r.requestedQty, 0) +
    state.purchaseOrders
      .filter((o) => !['Received', 'Cancelled'].includes(o.status))
      .flatMap((o) => o.items)
      .filter((l) => l.itemCode === code)
      .reduce((s, l) => s + Math.max(0, l.orderedQty - l.receivedQty), 0);

  return (
    <>
      {low.length > 0 && (
        <Notice tone="warn" action={<Btn onClick={() => setLowOnly(!lowOnly)}>{lowOnly ? 'Show all items' : 'Show only these'}</Btn>}>
          Below the minimum stock: {low.slice(0, 3).map((i) => i.name).join(', ')}{low.length > 3 && ` and ${low.length - 3} more`}.
        </Notice>
      )}
      <Card
        title="Items in stock"
        note="Available is what is in the store less what is reserved for approved orders."
        action={
          <div className="flex flex-wrap gap-2 max-sm:w-full">
            <input type="search" aria-label="Search items" placeholder="Search name or code" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} sm:w-52`} />
            <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className={`${inputClass} sm:w-52`}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
        }
      >
        <DataTable
          rows={rows}
          rowKey={(r) => r.item.code}
          empty="No item fits this search."
          columns={[
            { label: 'Item', render: ({ item }) => <div className="sm:min-w-56"><strong className="text-slate-900">{item.name}</strong><span className="block text-slate-600">{item.code}, {item.warehouse}</span></div> },
            { label: 'In store', num: true, render: ({ item }) => `${formatQty(item.stockFree, item.uom)} ${item.uom}` },
            { label: 'Reserved', num: true, render: ({ item }) => orZero(item.reservedStock || 0, item.uom) },
            {
              label: 'Available', num: true,
              render: ({ item }) => (
                <>
                  <strong className={isLowStock(item) ? 'text-rose-700' : 'text-slate-900'}>{formatQty(availableStock(item), item.uom)}</strong>
                  {isLowStock(item) && <span className="ml-1.5 font-bold text-rose-700">Low</span>}
                  {item.minStock > 0 && <span className="block text-slate-600">min. {formatQty(item.minStock, item.uom)}</span>}
                  {onTheWay(item.code) > 0 && <span className="block text-slate-600">{formatQty(onTheWay(item.code), item.uom)} on the way</span>}
                </>
              ),
            },
            {
              label: 'In production', num: true,
              render: (r) => {
                const all = r.allocatedToOrdersQty + r.wipTotalQty;
                if (all <= 0) return orZero(0, r.item.uom);
                return (
                  <>
                    <strong>{formatQty(all, r.item.uom)}</strong>
                    {r.allocatedToOrdersQty > 0 && <span className="block text-slate-600">Waiting to start: {formatQty(r.allocatedToOrdersQty, r.item.uom)}</span>}
                    {r.wipStageBreakdown.map((b) => <span key={b.label} className="block text-slate-600">{stageName(b.label)}: {formatQty(b.qty, r.item.uom)}</span>)}
                  </>
                );
              },
            },
            { label: 'Total', num: true, render: (r) => formatQty(r.totalTrackedQty, r.item.uom) },
            {
              label: '',
              render: ({ item }) => {
                const unused = mayDelete && canDeleteInventoryItem(item.code, state).ok;
                const toBuy = mayRequest && needsRefill(state, item) && isBought(item);
                if (!mayStock && !unused && !toBuy) return null;
                return (
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    {toBuy && <Btn onClick={() => setAsking(item)}><ShoppingCart className="w-4 h-4" /> Request purchase</Btn>}
                    {mayStock && <Btn aria-label={`Add stock of ${item.name}`} onClick={() => onAdd(item.code)}><Plus className="w-4 h-4" /> Add stock</Btn>}
                    {unused && (
                      <ReasonButton ask={false} tone="danger" label={`Delete ${item.name}`} icon={<Trash2 className="w-4 h-4" />} title={`Delete ${item.name}`} onConfirm={() => deleteInventoryItem(item.code)}>
                        <p className="text-sm text-slate-700">This item was never used. It will be removed from the list.</p>
                      </ReasonButton>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
      </Card>
      {asking && <RequestDialog item={asking} onClose={() => setAsking(null)} />}
    </>
  );
}

function ShortageSection() {
  const { state, can, createPurchaseRequisition, openOrderDetails } = useErp();
  const [all, setAll] = useState(false);
  const mayRequest = (['manage_inventory', 'manage_procurement', 'manage_production', 'manage_estimates'] as const).some(can);
  const needs = useMemo(
    () => state.customerOrders.filter((o) => !['Dispatched', 'Delivered', 'Closed', 'Cancelled'].includes(o.status)).flatMap((order) => getMaterialPositions(state, order).map((m) => ({ order, m }))),
    [state]
  );
  return (
    <Card
      title="Material for the open orders"
      note="What each order needs according to its material list, and what is missing."
      action={
        <label className="flex min-h-9 items-center gap-2 text-sm text-slate-800 cursor-pointer">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also show what is covered
        </label>
      }
    >
      <DataTable
        rows={needs.filter(({ m }) => all || m.shortageQty > 0)}
        rowKey={({ order, m }) => `${order.orderId}-${m.itemCode}`}
        empty="Nothing is missing. All open orders are covered by stock."
        columns={[
          { label: 'Material', render: ({ m }) => <><strong className="text-slate-900">{m.itemName}</strong><span className="block text-slate-600">{m.itemCode}</span></> },
          {
            label: 'Order',
            render: ({ order }) => (
              <>
                <LinkBtn onClick={() => openOrderDetails(order.orderId, 'purchase')}>{order.orderId}</LinkBtn>
                <span className="block text-slate-600">{order.customerName}, {order.status}</span>
              </>
            ),
          },
          { label: 'Needed', num: true, render: ({ m }) => `${formatQty(m.plannedIssueQty, m.uom)} ${m.uom}` },
          { label: 'Given out', num: true, render: ({ m }) => formatQty(m.netIssuedQty, m.uom) },
          { label: 'Available', num: true, render: ({ m }) => formatQty(m.availableForOrder, m.uom) },
          { label: 'Missing', num: true, render: ({ m }) => (m.shortageQty > 0 ? <strong className="text-rose-700">{formatQty(m.shortageQty, m.uom)} {m.uom}</strong> : <span className="text-emerald-700">Covered</span>) },
          { label: 'Requested or ordered', num: true, render: ({ m }) => (m.onOrderQty > 0 ? formatQty(m.onOrderQty, m.uom) : '-') },
          { label: 'Expected cost', num: true, render: ({ m }) => (m.shortageQty > 0 ? formatINR(m.shortageQty * m.unitCost) : '-') },
          {
            label: '',
            render: ({ order, m }) => {
              const need = roundByUom(m.shortageQty - m.onOrderQty, m.uom);
              if (m.shortageQty <= 0 || !mayRequest) return null;
              if (need <= 0) return <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200">Requested</Badge>;
              return (
                <Btn tone="primary" onClick={() => createPurchaseRequisition({ orderId: order.orderId, itemCode: m.itemCode, requestedQty: need, remarks: `Shortage for ${order.orderId}` })}>
                  <ShoppingCart className="w-4 h-4" /> Request {formatQty(need, m.uom)} {m.uom}
                </Btn>
              );
            },
          },
        ]}
      />
    </Card>
  );
}

function UseSection() {
  const { state, can, commitMaterialIssue, setSelectedMaterialWoId, openOrderDetails, openMesForWorkOrder, canOpen } = useErp();
  const mayUse = can('manage_inventory') || can('manage_production');
  const open = state.workOrders.filter(isOpenWorkOrder);
  const woOf = (woNumber: string) => open.find((w) => w.woNumber === woNumber) || open[0];
  const linesOf = (woNumber: string) => {
    const wo = woOf(woNumber);
    return wo ? getLatestBomForItem(wo.productCode, state.boms, wo.createdAt)?.lines || [] : [];
  };
  const materials = state.items.filter((i) => i.type !== 'finished');
  const issues = state.materialIssues.filter((m) => m.fy === state.selectedFy);
  const name = (code: string) => state.items.find((i) => i.code === code)?.name || code;

  return (
    <>
      {mayUse && (
        <Card title="Enter material of a work order" note="One entry for what was given out, returned and wasted. For customer orders the page of the order shows more.">
          {open.length === 0 ? (
            <p className="text-sm text-slate-700">No work order is open.</p>
          ) : (
            <ActionForm
              submitLabel="Save material use"
              fields={(v) => {
                const wo = woOf(v.woNumber || state.selectedMaterialWoId);
                const planned = new Set(linesOf(wo.woNumber).map((l) => l.childItemCode));
                const sorted = [...materials.filter((i) => planned.has(i.code)), ...materials.filter((i) => !planned.has(i.code))];
                const uom = (state.items.find((i) => i.code === v.itemCode) || sorted[0])?.uom || 'pcs';
                return [
                  { name: 'woNumber', label: 'Work order', type: 'select', wide: true, value: wo.woNumber, options: open.map((w) => ({ value: w.woNumber, label: `${w.woNumber}, ${name(w.productCode)}, ${w.customer}` })) },
                  { name: 'itemCode', label: 'Material', type: 'select', wide: true, options: sorted.map((i) => ({ value: i.code, label: itemLabel(i) })) },
                  { name: 'openingQty', label: `Given out (${uom})`, type: 'number', value: 0 },
                  { name: 'additionalQty', label: `Extra, above the plan (${uom})`, type: 'number', value: 0 },
                  { name: 'returnedQty', label: `Returned to the store (${uom})`, type: 'number', value: 0 },
                  { name: 'wastageQty', label: `Wasted (${uom})`, type: 'number', value: 0 },
                  { name: 'scrapType', label: 'What about the waste?', type: 'select', options: SCRAP_TYPES, wide: true },
                ];
              }}
              onSubmit={(v) => {
                setSelectedMaterialWoId(v.woNumber);
                return commitMaterialIssue({
                  woNumber: v.woNumber, itemCode: v.itemCode, openingQty: Number(v.openingQty), additionalQty: Number(v.additionalQty), returnedQty: Number(v.returnedQty), wastageQty: Number(v.wastageQty), scrapType: v.scrapType,
                });
              }}
            >
              {(v) => {
                const wo = woOf(v.woNumber);
                const item = state.items.find((i) => i.code === v.itemCode);
                if (!item) return null;
                const taken = roundByUom((Number(v.openingQty) || 0) + (Number(v.additionalQty) || 0) - (Number(v.returnedQty) || 0), item.uom);
                const line = linesOf(wo.woNumber).find((l) => l.childItemCode === item.code);
                const plan = line ? roundByUom(wo.requiredQty * line.qtyPer, item.uom) : 0;
                const waste = Number(v.wastageQty) || 0;
                return (
                  <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700">
                    <li>Taken from the store: <strong className="text-slate-900">{formatQty(taken, item.uom)} {item.uom}</strong></li>
                    <li>In store afterwards: <strong className="text-slate-900">{formatQty(item.stockFree - taken, item.uom)} {item.uom}</strong></li>
                    {plan > 0 && <li>Needed according to the material list: <strong className="text-slate-900">{formatQty(plan, item.uom)} {item.uom}</strong></li>}
                    {waste > 0 && <li>Cost of the wastage: <strong className="text-slate-900">{formatINR(waste * (item.avgCost || item.unitRate))}</strong></li>}
                  </ul>
                );
              }}
            </ActionForm>
          )}
        </Card>
      )}
      <Card title="Material given out" note={state.selectedFy}>
        <DataTable
          rows={issues}
          rowKey={(m) => m.id}
          empty={`No material was given out in ${state.selectedFy}.`}
          columns={[
            { label: 'Entry', render: (m) => <><strong className="text-slate-900">{m.id}</strong><span className="block text-slate-600">{formatDateDDMMMYYYY(m.loggedAt)}</span></> },
            { label: 'Material', render: (m) => <><strong>{name(m.itemCode)}</strong><span className="block text-slate-600">{m.itemCode}</span></> },
            {
              label: 'For',
              render: (m) => {
                const go = m.orderId ? () => openOrderDetails(m.orderId!, 'consumption') : canOpen('mes') ? () => openMesForWorkOrder(m.woNumber) : undefined;
                return (
                  <>
                    {go ? <LinkBtn onClick={go}>{m.orderId || m.woNumber}</LinkBtn> : m.orderId || m.woNumber}
                    {m.orderId && <span className="block text-slate-600">{m.woNumber}</span>}
                  </>
                );
              },
            },
            { label: 'Given out', num: true, render: (m) => `${formatQty(m.openingIssued + m.additionalIssued, m.uom)} ${m.uom}` },
            { label: 'Returned', num: true, render: (m) => (m.returnedQty > 0 ? formatQty(m.returnedQty, m.uom) : '-') },
            { label: 'Cost', num: true, render: (m) => formatINR(m.consumedQty * m.unitRate) },
            { label: 'By', render: (m) => <>{m.responsibleEmployee || '-'}{m.reason && <span className="block text-slate-600">{m.reason}</span>}</> },
          ]}
        />
      </Card>
    </>
  );
}

function WastageSection() {
  const { state } = useErp();
  const logs = state.wastageLogs.filter((w) => w.fy === state.selectedFy);
  const sum = (uom: string) => logs.filter((w) => w.uom === uom).reduce((s, w) => s + w.wastageQty, 0);
  const byReason = new Map<string, number>();
  for (const w of logs) byReason.set(w.category || 'Other', (byReason.get(w.category || 'Other') || 0) + w.wastageQty * w.ratePerUnit);
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Cost of the wastage" value={formatINR(logs.reduce((s, w) => s + w.wastageQty * w.ratePerUnit, 0))} note={state.selectedFy} />
        <Stat label="Wasted by weight" value={`${formatQty(sum('kg'), 'kg')} kg`} />
        <Stat label="Wasted in pieces" value={`${formatQty(sum('pcs'))} pcs`} />
        <Stat label="Value of the recovered scrap" value={formatINR(logs.reduce((s, w) => s + (w.scrapRecoveryValue || 0), 0))} />
      </div>
      {byReason.size > 1 && (
        <Card title="Cost by reason">
          <BarList format={formatINR} rows={[...byReason].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, label: k, bars: [{ name: 'Cost', value: v, color: 'bg-rose-600' }] }))} />
        </Card>
      )}
      <Card title="Wastage entries" note={state.selectedFy}>
        <DataTable
          rows={logs}
          rowKey={(w) => w.id}
          empty={`No wastage was entered in ${state.selectedFy}.`}
          columns={[
            { label: 'Entry', render: (w) => <span className="whitespace-nowrap"><strong className="text-slate-900">{w.id}</strong><span className="block text-slate-600">{formatDateDDMMMYYYY(w.loggedAt)}</span></span> },
            { label: 'Material', render: (w) => <><strong>{state.items.find((i) => i.code === w.itemCode)?.name || w.itemCode}</strong><span className="block text-slate-600">{w.itemCode}</span></> },
            { label: 'Work order', render: (w) => <span className="whitespace-nowrap">{w.woNumber}{w.orderId && <span className="block text-slate-600">{w.orderId}</span>}</span> },
            { label: 'Where and why', render: (w) => <>{w.stageName}<span className="block text-slate-600">{[w.category, w.scrapType].filter(Boolean).join(', ')}</span></> },
            { label: 'Wasted', num: true, render: (w) => <strong className={w.wastageQty > 0 ? 'text-rose-700' : ''}>{formatQty(w.wastageQty, w.uom)} {w.uom}</strong> },
            { label: 'Price per unit', num: true, render: (w) => formatRate(w.ratePerUnit) },
            { label: 'Cost', num: true, render: (w) => formatINR(w.wastageQty * w.ratePerUnit) },
          ]}
        />
      </Card>
    </>
  );
}

function MovementSection() {
  const { state, openOrderDetails } = useErp();
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const name = (code: string) => state.items.find((i) => i.code === code)?.name || code;
  const rows = useMemo(
    () => newestTransactions(state).filter((t) => !q || [t.id, t.itemCode, name(t.itemCode), t.type, t.orderId, t.referenceId, t.remarks, t.performedBy].some((x) => (x || '').toLowerCase().includes(q))),
    [state, q]
  );
  const signed = (v: number, uom: ItemMaster['uom']) => `${v > 0 ? '+' : ''}${formatQty(v, uom)} ${uom}`;
  return (
    <Card
      title="Stock movements"
      note="Every change of the stock. Nothing here can be deleted; a mistake is corrected by a new entry."
      action={<input type="search" aria-label="Search stock movements" placeholder="Search item, order or type" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} sm:w-60`} />}
    >
      <DataTable
        rows={rows}
        rowKey={(t) => t.id}
        empty={q ? 'No stock movement fits this search.' : 'No stock movement yet.'}
        columns={[
          { label: 'Entry', render: (t) => <><strong className="whitespace-nowrap text-slate-900">{t.id}</strong><span className="block text-slate-600">{formatDateTime(t.timestamp)}</span></> },
          { label: 'Type', render: (t) => t.type },
          { label: 'Item', render: (t) => <><strong>{name(t.itemCode)}</strong><span className="block text-slate-600">{t.itemCode}</span></> },
          {
            label: 'Change', num: true,
            render: (t) =>
              t.qtyChange === 0 && t.reserveChange ? (
                <>{signed(t.reserveChange, t.uom)}<span className="block text-slate-600">reserved</span></>
              ) : (
                <strong className={t.qtyChange > 0 ? 'text-emerald-700' : t.qtyChange < 0 ? 'text-rose-700' : ''}>{signed(t.qtyChange, t.uom)}</strong>
              ),
          },
          { label: 'Stock before', num: true, render: (t) => formatQty(t.beforeQty, t.uom) },
          { label: 'Stock after', num: true, render: (t) => formatQty(t.afterQty, t.uom) },
          { label: 'Value', num: true, render: (t) => formatINR(t.totalValue) },
          {
            label: 'Belongs to',
            render: (t) => (t.orderId ? <LinkBtn onClick={() => openOrderDetails(t.orderId!, 'inventory')}>{t.orderId}</LinkBtn> : t.referenceId || '-'),
          },
          { label: 'By', render: (t) => <>{t.performedBy}{t.remarks && <span className="block text-slate-600">{t.remarks}</span>}</> },
        ]}
      />
    </Card>
  );
}

export function MaterialsWastagePage() {
  const { view, show, can } = useErp();
  const [entry, setEntry] = useState<{ itemCode?: string } | null>(null);
  const section = TABS.find((t) => t.id === view.section)?.id || 'stock';
  return (
    <div className="space-y-5">
      <PageTitle title="Stock & Wastage" note="What is in the store, what is missing for the orders, and where material was used or lost.">
        {can('manage_inventory') && <Btn tone="primary" onClick={() => setEntry({})}><Plus className="w-4 h-4" /> New stock entry</Btn>}
      </PageTitle>
      <SubTabs label="Parts of the stock" items={TABS} value={section} onChange={(id) => show({ tab: 'materials', section: id })} />
      {section === 'stock' && <StockSection onAdd={(itemCode) => setEntry({ itemCode })} />}
      {section === 'shortages' && <ShortageSection />}
      {section === 'use' && <UseSection />}
      {section === 'wastage' && <WastageSection />}
      {section === 'movements' && <MovementSection />}
      {entry && <StockEntryDialog itemCode={entry.itemCode} onClose={() => setEntry(null)} />}
    </div>
  );
}
