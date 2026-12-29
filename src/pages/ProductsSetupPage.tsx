import { useMemo, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { duration, ITEM_TYPE, ProductEditor } from '../components/ProductEditor';
import { CheckListPanel, MaterialListPanel, OperationsPanel } from '../components/ProductMasters';
import { Btn, Card, DataTable, inputClass, PageTitle, SubTabs, Tabs } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatQty, formatRate } from '../data/initialErpData';
import { ItemMaster, ItemType } from '../types/erp';
import { getLatestBomForItem, getWaitingBom } from '../utils/lotEngine';

const TABS = [
  { id: 'items', label: 'Products and materials' },
  { id: 'operations', label: 'Operations' },
  { id: 'checklists', label: 'Quality check lists' },
] as const;
const KINDS = [
  { id: 'all', label: 'All' },
  { id: 'finished', label: 'Finished products' },
  { id: 'part', label: 'Parts' },
  { id: 'raw', label: 'Raw materials' },
] as const;

const missing = (text: string) => <span className="font-semibold text-amber-800">{text}</span>;

function ItemList() {
  const { state, show } = useErp();
  const [kind, setKind] = useState<'all' | ItemType>('all');
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const rows = useMemo(
    () => state.items.filter((i) => (kind === 'all' || i.type === kind) && (!q || [i.name, i.code, i.supplier].some((t) => t.toLowerCase().includes(q)))),
    [state.items, kind, q]
  );
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Kind of item" items={KINDS} value={kind} onChange={setKind} />
        <input type="search" aria-label="Search products and materials" placeholder="Search name, code or supplier" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} sm:w-64`} />
      </div>
      <DataTable
        rows={rows}
        rowKey={(i) => i.code}
        empty={q ? 'Nothing fits this search.' : 'Nothing here yet.'}
        onRowClick={(i) => show({ tab: 'products', id: i.code })}
        columns={[
          {
            label: 'Name',
            render: (i) => (
              <div className="flex items-start gap-2.5 sm:min-w-56">
                {i.imageUrl && <img src={i.imageUrl} alt="" className="w-9 h-9 shrink-0 rounded object-cover border border-slate-200" />}
                <div className="min-w-0"><strong className="text-slate-900">{i.name}</strong><span className="block text-slate-600">{i.code}, {ITEM_TYPE[i.type].toLowerCase()}{i.status === 'Inactive' && ', inactive'}</span></div>
              </div>
            ),
          },
          {
            label: 'Materials',
            render: (i) => {
              if (i.makeOrBuy === 'buy') return <>Bought{i.supplier && <span className="block text-slate-600">{i.supplier}</span>}</>;
              const inUse = getLatestBomForItem(i.code, state.boms);
              const count = (inUse || getWaitingBom(i.code, state.boms))?.lines.length || 0;
              const waits = state.boms.some((b) => b.parentItemCode === i.code && b.status === 'Draft');
              return <>{count ? `${count} material${count > 1 ? 's' : ''}` : missing('None yet')}{waits && <span className="block">{missing(inUse ? 'New version waits for approval' : 'Waits for approval')}</span>}</>;
            },
          },
          {
            label: 'Operations',
            render: (i) => {
              if (i.makeOrBuy === 'buy') return <span className="phone-hide">-</span>;
              const steps = state.routings[i.code] || [];
              if (steps.length === 0) return missing('None yet');
              const workers = Math.max(...steps.map((x) => x.manpowerCount || 1));
              return (
                <>
                  {steps.length} operation{steps.length > 1 && 's'}
                  <span className="block text-slate-600">{duration(steps.reduce((s, x) => s + x.cycleTimePerPcSec, 0))} per {i.uom === 'pcs' ? 'piece' : 'kg'}{workers > 1 && `, up to ${workers} workers`}</span>
                </>
              );
            },
          },
          { label: 'Free stock', num: true, render: (i) => `${formatQty(i.stockFree, i.uom)} ${i.uom}` },
          { label: 'Cost', num: true, render: (i) => formatRate(i.unitRate) },
          { label: 'Selling price', num: true, render: (i) => (i.sellingPrice > 0 ? formatRate(i.sellingPrice) : <span className="phone-hide">-</span>) },
        ]}
      />
    </Card>
  );
}

function ItemPage({ item, section }: { item: ItemMaster; section?: string }) {
  const { state, show } = useErp();
  const versions = state.boms.filter((b) => b.parentItemCode === item.code).length;
  const tab = section === 'versions' && item.makeOrBuy === 'make' ? 'versions' : 'setup';
  return (
    <>
      {item.makeOrBuy === 'make' && (
        <SubTabs
          label="Parts of the product"
          items={[{ id: 'setup', label: 'Setup' }, { id: 'versions', label: `Material list versions (${versions})` }]}
          value={tab}
          onChange={(id) => show({ tab: 'products', id: item.code, section: id === 'versions' ? id : undefined })}
        />
      )}
      {tab === 'versions' ? <MaterialListPanel productCode={item.code} /> : <ProductEditor key={item.code} item={item} newType={item.type} />}
    </>
  );
}

export function ProductsSetupPage() {
  const { state, view, show, can } = useErp();
  const mayDesign = can('manage_products');
  const mayAddMaterial = mayDesign || can('manage_inventory');
  const item = view.id ? state.items.find((i) => i.code === view.id) : undefined;
  const adding = !item && ((view.section === 'new' && mayDesign) || (view.section === 'new-material' && mayAddMaterial));

  if (item || adding) {
    const newType: ItemType = view.section === 'new-material' ? 'raw' : 'finished';
    return (
      <div className="space-y-5">
        <Btn onClick={() => show({ tab: 'products' })} aria-label="Back to the products"><ArrowLeft className="w-4 h-4" /> Products</Btn>
        <PageTitle title={item ? item.name : newType === 'raw' ? 'New material' : 'New product'} note={item ? `${item.code}, ${ITEM_TYPE[item.type].toLowerCase()}` : newType === 'raw' ? 'Something that you buy.' : 'First the details, then the materials, then the operations.'} />
        {item ? <ItemPage item={item} section={view.section} /> : <ProductEditor key={newType} newType={newType} />}
      </div>
    );
  }

  const section = TABS.find((t) => t.id === view.section)?.id || 'items';
  return (
    <div className="space-y-5">
      <PageTitle title="Products & Setup" note="What you make and what you buy. Set up a product once, and every order for it is planned from here.">
        {section === 'items' && mayAddMaterial && <Btn onClick={() => show({ tab: 'products', section: 'new-material' })}><Plus className="w-4 h-4" /> New material</Btn>}
        {section === 'items' && mayDesign && <Btn tone="primary" onClick={() => show({ tab: 'products', section: 'new' })}><Plus className="w-4 h-4" /> New product</Btn>}
      </PageTitle>
      <SubTabs label="Parts of the products page" items={TABS} value={section} onChange={(id) => show({ tab: 'products', section: id })} />
      {section === 'items' && <ItemList />}
      {section === 'operations' && <OperationsPanel />}
      {section === 'checklists' && <CheckListPanel />}
    </div>
  );
}
