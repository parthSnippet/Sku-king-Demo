import { FormEvent, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatNum, formatQty, formatRate } from '../data/initialErpData';
import { ErpPersistentState, InventoryCategory, ItemMaster, ItemType, MakeOrBuy, RoutingStep, Uom } from '../types/erp';
import { getLatestBomForItem, getWaitingBom } from '../utils/lotEngine';
import { WorkCentreSelect } from './ProductMasters';
import { ActionForm, Allowed, Btn, Card, Field, IconBtn, inputClass, Modal, Notice, readFile, UnsavedBar, useDraft } from './ui';

const CATEGORY: Record<ItemType, InventoryCategory> = { finished: 'Finished Goods', part: 'Semi-Finished Goods', raw: 'Raw Materials' };
const PLACE: Record<ItemType, string> = { finished: 'FG-BAY-01', part: 'WIP-RACK-A', raw: 'WH-01 Raw Bay' };
const CATEGORIES: InventoryCategory[] = ['Raw Materials', 'Components', 'Work In Progress (WIP)', 'Semi-Finished Goods', 'Finished Goods', 'Packaging Materials', 'Consumables', 'Rejected Materials', 'Scrap'];
const IN_HOUSE = 'In-House Manufacturing';
const DEFAULT_WAGE = 180;
export const ITEM_TYPE: Record<ItemType, string> = { finished: 'Finished product', part: 'Part', raw: 'Raw material' };

/** 125 seconds as "2 min 5 s". */
export function duration(seconds: number): string {
  if (seconds < 60) return `${formatNum(seconds)} s`;
  const h = Math.floor(seconds / 3600);
  const min = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return [h && `${h} h`, min && `${min} min`, !h && s && `${s} s`].filter(Boolean).join(' ');
}

interface ProductForm extends Omit<ItemMaster, 'dataSource'> {
  lines: Array<{ childItemCode: string; qtyPer: number; scrapPct: number }>;
  steps: RoutingStep[];
}

const blank = (type: ItemType): ProductForm => ({
  code: '', name: '', type, uom: type === 'raw' ? 'kg' : 'pcs', makeOrBuy: type === 'raw' ? 'buy' : 'make', unitRate: 0, sellingPrice: 0, stockFree: 0, minStock: 0,
  warehouse: PLACE[type], supplier: type === 'raw' ? '' : IN_HOUSE, spec: '', category: CATEGORY[type], status: 'Active', lines: [], steps: [],
});

function stored(state: ErpPersistentState, item: ItemMaster): ProductForm {
  return {
    ...item,
    category: item.category || CATEGORY[item.type],
    status: item.status || 'Active',
    lines: ((getWaitingBom(item.code, state.boms) || getLatestBomForItem(item.code, state.boms))?.lines || []).map(({ childItemCode, qtyPer, scrapPct }) => ({ childItemCode, qtyPer, scrapPct })),
    steps: state.routings[item.code] || [],
  };
}

/** Material, labour and time of one unit, from the material list and the operations. */
function costOfOne(form: ProductForm, state: ErpPersistentState) {
  const material = form.lines.reduce((s, l) => s + (l.qtyPer || 0) * (1 + (l.scrapPct || 0) / 100) * (state.items.find((i) => i.code === l.childItemCode)?.unitRate || 0), 0);
  const workers = (st: RoutingStep) => Math.max(1, st.manpowerCount || 1);
  const labour = form.steps.reduce((s, st) => s + (st.cycleTimePerPcSec / 3600) * workers(st) * (st.labourRatePerHr || DEFAULT_WAGE), 0);
  return {
    material, labour,
    total: Number((material + labour).toFixed(2)),
    seconds: form.steps.reduce((s, st) => s + st.cycleTimePerPcSec, 0),
    setupMin: form.steps.reduce((s, st) => s + st.setupTimeMin, 0),
    mostWorkers: Math.max(0, ...form.steps.map(workers)),
    hoursFor100: form.steps.reduce((s, st) => s + ((100 * st.cycleTimePerPcSec) / 3600 + st.setupTimeMin / 60) * workers(st), 0),
  };
}

/** Sets up one item: its details, and if it is made here also its materials and operations. */
export function ProductEditor({ item, newType }: { item?: ItemMaster; newType: ItemType }) {
  const { state, show, saveFullProductSetup, upsertItem, addToast, can, canOpen } = useErp();
  const { user } = useAuth();
  const [newMaterial, setNewMaterial] = useState(false);
  const base = useMemo(() => (item ? stored(state, item) : blank(newType)), [state.items, state.boms, state.routings, item, newType]);
  const { value: form, dirty, change, clear } = useDraft<ProductForm>(`product|${user?.username}|${item?.code || newType}`, base);

  const mayDesign = can('manage_products');
  const mayEdit = mayDesign || (can('manage_inventory') && (!item || item.makeOrBuy === 'buy'));
  const made = form.makeOrBuy === 'make';
  const one = form.uom === 'pcs' ? 'piece' : 'kg';
  const cost = costOfOne(form, state);
  const materials = state.items.filter((i) => i.code !== form.code && (i.status !== 'Inactive' || form.lines.some((l) => l.childItemCode === i.code)));
  const waiting = item && getWaitingBom(item.code, state.boms);
  const inUse = item && getLatestBomForItem(item.code, state.boms);

  const setSource = (makeOrBuy: MakeOrBuy) => change({ makeOrBuy, supplier: makeOrBuy === 'make' ? IN_HOUSE : form.supplier === IN_HOUSE ? '' : form.supplier });
  const setType = (type: ItemType) => {
    change({ type, category: CATEGORY[type], warehouse: Object.values(PLACE).includes(form.warehouse) ? PLACE[type] : form.warehouse });
    if (mayDesign) setSource(type === 'raw' ? 'buy' : 'make');
  };
  const setLine = (i: number, p: Partial<ProductForm['lines'][number]>) => change({ lines: form.lines.map((l, n) => (n === i ? { ...l, ...p } : l)) });
  const setStep = (i: number, p: Partial<RoutingStep>) => change({ steps: form.steps.map((s, n) => (n === i ? { ...s, ...p } : s)) });
  const moveStep = (i: number, by: -1 | 1) =>
    change({ steps: form.steps.map((s, n) => (n === i ? form.steps[i + by] : n === i + by ? form.steps[i] : s)).map((s, n) => ({ ...s, seqNo: (n + 1) * 10 })) });
  const usual = (opCode: string) => {
    const op = state.operations.find((o) => o.opCode === opCode);
    return op ? { opCode, opName: op.name, workCentre: op.defaultWorkCentre, manpowerCount: op.defaultManpower || 1, manpowerRole: op.defaultManpowerRole || 'Operator' } : undefined;
  };
  const addStep = () => {
    const last = state.operations.findIndex((o) => o.opCode === form.steps[form.steps.length - 1]?.opCode);
    const next = usual((state.operations[last + 1] || state.operations[0])?.opCode);
    if (next) change({ steps: [...form.steps, { ...next, seqNo: Math.max(0, ...form.steps.map((s) => s.seqNo)) + 10, cycleTimePerPcSec: 0, setupTimeMin: 0, labourRatePerHr: DEFAULT_WAGE, isOutsourced: false }] });
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const { lines, steps, ...rest } = form;
    const res = saveFullProductSetup({
      isNew: !item,
      item: { ...rest, unitRate: form.unitRate > 0 || !made ? form.unitRate : cost.total },
      bomLines: made ? lines : [],
      routingSteps: made ? steps.map((s) => ({ ...s, manpowerCount: s.manpowerCount || 1, manpowerRole: s.manpowerRole?.trim() || 'Operator', labourRatePerHr: s.labourRatePerHr || DEFAULT_WAGE })) : [],
    });
    if (!res.ok) return;
    clear();
    if (!item) show({ tab: 'products' });
  };
  const leave = () => {
    clear();
    if (!item) show({ tab: 'products' });
  };

  const text = (key: 'name' | 'code' | 'warehouse' | 'spec', extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input className={inputClass} value={form[key]} onChange={(e) => change({ [key]: e.target.value })} {...extra} />
  );
  const amount = (value: number, onChange: (n: number) => void, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input className={inputClass} type="number" min={0} step="any" required value={Number.isNaN(value) ? '' : value} onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} {...extra} />
  );

  return (
    <form onSubmit={save} className="space-y-5">
      {!mayEdit && <Notice>Your login can look at this, but not change it.</Notice>}
      <div className={made ? 'grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_18rem] gap-5 items-start' : ''}>
        <Allowed when={mayEdit}>
          <div className="space-y-5">
            <Card title={made ? '1. Details' : 'Details'}>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="Name" required className="sm:col-span-2">{text('name', { required: true, placeholder: newType === 'raw' ? 'Copper wire 28 SWG' : 'Ceiling fan 1200 mm' })}</Field>
                <Field label="Kind">
                  <select className={inputClass} value={form.type} onChange={(e) => setType(e.target.value as ItemType)}>
                    {(Object.keys(ITEM_TYPE) as ItemType[]).filter((t) => mayDesign || t !== 'finished' || form.type === t).map((t) => <option key={t} value={t}>{ITEM_TYPE[t]}</option>)}
                  </select>
                </Field>
                <Field label="Made or bought">
                  <select className={inputClass} disabled={!mayDesign} value={form.makeOrBuy} onChange={(e) => setSource(e.target.value as MakeOrBuy)}>
                    <option value="make">Made here</option>
                    <option value="buy">Bought</option>
                  </select>
                </Field>
                <Field label="Counted in">
                  <select className={inputClass} value={form.uom} onChange={(e) => change({ uom: e.target.value as Uom })}>
                    <option value="pcs">Pieces (pcs)</option>
                    <option value="kg">Kilograms (kg)</option>
                  </select>
                </Field>
                {!made && (
                  <Field label="Usual supplier">
                    <select className={inputClass} value={form.supplier} onChange={(e) => change({ supplier: e.target.value })}>
                      <option value="">Not decided</option>
                      {[...new Set([...state.suppliers.map((s) => s.name), form.supplier])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}
                    </select>
                  </Field>
                )}
                <Field label={`Cost per ${one} (₹)`} hint={made ? 'With 0, the calculated cost is used.' : undefined}>{amount(form.unitRate, (n) => change({ unitRate: n }))}</Field>
                {(form.type !== 'raw' || form.sellingPrice > 0) && <Field label={`Selling price per ${one} (₹)`}>{amount(form.sellingPrice, (n) => change({ sellingPrice: n }))}</Field>}
                {!item && <Field label={`In the store now (${form.uom})`}>{amount(form.stockFree, (n) => change({ stockFree: n }), { step: form.uom === 'pcs' ? 1 : 'any' })}</Field>}
                <Field label={`Smallest stock (${form.uom})`} hint="Below it, the portal warns.">{amount(form.minStock, (n) => change({ minStock: n }), { step: form.uom === 'pcs' ? 1 : 'any' })}</Field>
              </div>
              {item && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-700">
                  <span>Free stock: <strong className="tabular-nums text-slate-900">{formatQty(item.stockFree, item.uom)} {item.uom}</strong></span>
                  {canOpen('materials') && <Btn onClick={() => show({ tab: 'materials' })}>Correct it in Stock &amp; Wastage</Btn>}
                </p>
              )}
              <details className="rounded-lg border border-slate-200 px-3 py-1">
                <summary className="text-sm font-semibold text-slate-800 cursor-pointer">More details: code, group, place in the store, picture</summary>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3">
                  <Field label="Code" hint={item ? undefined : 'Empty: the portal gives one.'}>{text('code', { readOnly: Boolean(item), className: `${inputClass} read-only:bg-slate-100` })}</Field>
                  <Field label="Stock group">
                    <select className={inputClass} value={form.category} onChange={(e) => change({ category: e.target.value as InventoryCategory })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
                  </Field>
                  <Field label="Place in the store">{text('warehouse')}</Field>
                  <Field label="Status" hint="An inactive item is not offered any more.">
                    <select className={inputClass} value={form.status} onChange={(e) => change({ status: e.target.value as 'Active' | 'Inactive' })}><option>Active</option><option>Inactive</option></select>
                  </Field>
                  <Field label="Size or quality" className="sm:col-span-2">{text('spec')}</Field>
                  <Field label="Description" className="sm:col-span-2"><textarea rows={2} className={inputClass} value={form.description || ''} onChange={(e) => change({ description: e.target.value })} /></Field>
                  <div>
                    <Field label="Picture" hint="JPG, PNG or WebP, up to 100 KB.">
                      <input
                        type="file" accept="image/png,image/jpeg,image/webp" className="file-input"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          if (file.size > 100 * 1024) addToast('The picture is larger than 100 KB.', 'error');
                          else change({ imageUrl: (await readFile(file)).dataUrl });
                        }}
                      />
                    </Field>
                    {form.imageUrl && (
                      <div className="flex items-center gap-2 mt-2">
                        <img src={form.imageUrl} alt={form.name} className="w-14 h-14 rounded object-cover border border-slate-200" />
                        <Btn onClick={() => change({ imageUrl: undefined })}>Remove picture</Btn>
                      </div>
                    )}
                  </div>
                </div>
              </details>
            </Card>

            {made && (
              <Card title={`2. Materials for one ${one}`} note={item && !waiting ? 'A change is saved as a new version. Orders that are planned already keep theirs.' : undefined}>
                {waiting && (
                  <Notice tone="warn" action={<Btn onClick={() => show({ tab: 'products', id: item.code, section: 'versions' })}>Open versions</Btn>}>
                    Version {waiting.version} waits for approval. It is shown below, and a change is saved in it.{' '}
                    {inUse ? `Until it is approved, orders use version ${inUse.version}.` : 'Until it is approved, orders have no materials for this product.'}
                  </Notice>
                )}
                {form.lines.length === 0 && <p className="text-sm text-slate-700">Add everything that goes into one {one}. The portal then knows what to buy for an order.</p>}
                <ol className="space-y-3">
                  {form.lines.map((l, i) => {
                    const mat = state.items.find((x) => x.code === l.childItemCode);
                    return (
                      <li key={i} className="flex items-end gap-2 border-b border-slate-100 pb-3">
                        <div className="grid flex-1 grid-cols-2 sm:grid-cols-[minmax(0,1fr)_8rem_6rem_6rem] gap-3 items-end">
                          <Field label={`Material ${i + 1}`} className="col-span-2 sm:col-span-1">
                            <select className={inputClass} required value={l.childItemCode} onChange={(e) => setLine(i, { childItemCode: e.target.value })}>
                              <option value="">Choose</option>
                              {(['raw', 'part', 'finished'] as const).map((t) => (
                                <optgroup key={t} label={`${ITEM_TYPE[t]}s`}>
                                  {materials.filter((m) => m.type === t).map((m) => <option key={m.code} value={m.code}>{m.name} ({formatRate(m.unitRate)} per {m.uom})</option>)}
                                </optgroup>
                              ))}
                            </select>
                          </Field>
                          <Field label={`Quantity${mat ? ` (${mat.uom})` : ''}`}>{amount(l.qtyPer, (n) => setLine(i, { qtyPer: n }))}</Field>
                          <Field label="Wastage %">{amount(l.scrapPct, (n) => setLine(i, { scrapPct: n }), { max: 100 })}</Field>
                          <p className="hidden sm:block pb-2 text-right text-xs tabular-nums text-slate-700">{formatRate((l.qtyPer || 0) * (1 + (l.scrapPct || 0) / 100) * (mat?.unitRate || 0))}</p>
                        </div>
                        <IconBtn label={`Remove material ${i + 1}`} disabled={form.lines.length === 1 && base.lines.length > 0} onClick={() => change({ lines: form.lines.filter((_, n) => n !== i) })}><Trash2 className="w-4 h-4" /></IconBtn>
                      </li>
                    );
                  })}
                </ol>
                <div className="flex flex-wrap gap-2">
                  <Btn onClick={() => change({ lines: [...form.lines, { childItemCode: '', qtyPer: 1, scrapPct: 0 }] })}><Plus className="w-4 h-4" /> Add material</Btn>
                  <Btn onClick={() => setNewMaterial(true)}>Material is not in the list</Btn>
                </div>
              </Card>
            )}

            {made && (
              <Card title="3. Operations and time" note="In the order of the work. The plan, the people and the machines of an order are calculated from this.">
                {form.steps.length === 0 && <p className="text-sm text-slate-700">Add the first operation, for example cutting or winding.</p>}
                <ol className="space-y-3">
                  {form.steps.map((s, i) => (
                    <li key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                      <div className="flex flex-wrap items-end gap-2">
                        <Field label={`Operation ${i + 1}`} className="flex-1 basis-52">
                          <select className={`${inputClass} font-semibold`} value={s.opCode} onChange={(e) => setStep(i, usual(e.target.value) || {})}>
                            {!state.operations.some((o) => o.opCode === s.opCode) && <option value={s.opCode}>{s.opName}</option>}
                            {state.operations.map((o) => <option key={o.opCode} value={o.opCode}>{o.opCode === s.opCode ? s.opName : o.name}</option>)}
                          </select>
                        </Field>
                        <Field label="Machine or place" className="flex-1 basis-52"><WorkCentreSelect value={s.workCentre} onChange={(id) => setStep(i, { workCentre: id })} /></Field>
                        <div className="flex">
                          <IconBtn label={`Move ${s.opName} up`} disabled={i === 0} onClick={() => moveStep(i, -1)}><ArrowUp className="w-4 h-4" /></IconBtn>
                          <IconBtn label={`Move ${s.opName} down`} disabled={i === form.steps.length - 1} onClick={() => moveStep(i, 1)}><ArrowDown className="w-4 h-4" /></IconBtn>
                          <IconBtn label={`Remove ${s.opName}`} disabled={form.steps.length === 1 && base.steps.length > 0} onClick={() => change({ steps: form.steps.filter((_, n) => n !== i) })}><Trash2 className="w-4 h-4" /></IconBtn>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_5.5rem_1fr_1.7fr] gap-3">
                        <Field label={`Seconds per ${one}`} hint={s.cycleTimePerPcSec > 0 ? undefined : <strong className="text-amber-800">Still missing</strong>}>{amount(s.cycleTimePerPcSec, (n) => setStep(i, { cycleTimePerPcSec: n }))}</Field>
                        <Field label="Minutes to set up">{amount(s.setupTimeMin, (n) => setStep(i, { setupTimeMin: n }))}</Field>
                        <Field label="Workers">{amount(s.manpowerCount ?? 1, (n) => setStep(i, { manpowerCount: n }), { min: 1, step: 1 })}</Field>
                        <Field label="Wage per hour (₹)">{amount(s.labourRatePerHr ?? DEFAULT_WAGE, (n) => setStep(i, { labourRatePerHr: n }))}</Field>
                        <Field label="Kind of worker" className="col-span-2 sm:col-span-1"><input className={inputClass} value={s.manpowerRole ?? 'Operator'} onChange={(e) => setStep(i, { manpowerRole: e.target.value })} /></Field>
                      </div>
                      {i > 0 && (
                        <label className="flex w-fit min-h-9 items-center gap-2 text-sm text-slate-800 cursor-pointer">
                          <input type="checkbox" checked={Boolean(s.parallelWithPrev)} onChange={(e) => setStep(i, { parallelWithPrev: e.target.checked })} />
                          Runs at the same time as the operation before
                        </label>
                      )}
                    </li>
                  ))}
                </ol>
                <Btn onClick={addStep}><Plus className="w-4 h-4" /> Add operation</Btn>
              </Card>
            )}
          </div>
        </Allowed>

        {made && (
          <Card title={`What one ${one} costs`} className="xl:sticky xl:top-24">
            <dl className="space-y-2 text-sm">
              {[
                ['Material', formatRate(cost.material || 0)],
                ['Labour', formatRate(cost.labour || 0)],
              ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-slate-600">{k}</dt><dd className="tabular-nums text-slate-900">{v}</dd></div>)}
              <div className="flex justify-between gap-3 border-t border-slate-200 pt-2 font-bold text-slate-900"><dt>Together</dt><dd className="tabular-nums">{formatRate(cost.total || 0)}</dd></div>
            </dl>
            <p className="text-xs text-slate-600">Machines, overheads and other costs are added in the estimate of each order.</p>
            {mayEdit && cost.total > 0 && cost.total !== form.unitRate && <Btn onClick={() => change({ unitRate: cost.total })}>Use {formatRate(cost.total)} as the cost</Btn>}
            {form.steps.length > 0 && (
              <dl className="space-y-2 border-t border-slate-200 pt-3 text-sm">
                {[
                  [`Working time per ${one}`, duration(cost.seconds || 0)],
                  ['Setting up, once per batch', duration((cost.setupMin || 0) * 60)],
                  ['Most workers at one operation', String(cost.mostWorkers || 0)],
                  [`Working hours for 100 ${form.uom}`, formatNum(Number((cost.hoursFor100 || 0).toFixed(1)))],
                ].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-slate-600">{k}</dt><dd className="text-right font-semibold tabular-nums whitespace-nowrap text-slate-900">{v}</dd></div>)}
              </dl>
            )}
          </Card>
        )}
      </div>

      {mayEdit && (dirty || !item) && (
        <UnsavedBar text={item ? undefined : 'Not saved yet'} undoLabel={item ? undefined : 'Cancel'} onUndo={leave} saveLabel={item ? undefined : newType === 'raw' ? 'Save material' : 'Save product'} />
      )}
      {newMaterial && (
        <Modal title="New raw material" onClose={() => setNewMaterial(false)}>
          <ActionForm
            columns="sm:grid-cols-2"
            submitLabel="Save and add to the product"
            onCancel={() => setNewMaterial(false)}
            fields={(v) => [
              { name: 'name', label: 'Name', required: true, wide: true, placeholder: 'Insulation paper' },
              { name: 'uom', label: 'Counted in', type: 'select', options: [{ value: 'kg', label: 'Kilograms (kg)' }, { value: 'pcs', label: 'Pieces (pcs)' }] },
              { name: 'rate', label: `Cost per ${v.uom === 'pcs' ? 'piece' : 'kg'} (₹)`, type: 'number', required: true },
              { name: 'stock', label: 'In the store now', type: 'number', value: 0 },
              { name: 'min', label: 'Smallest stock', type: 'number', value: 0, hint: 'Below it, the portal warns.' },
              { name: 'supplier', label: 'Usual supplier', type: 'select', wide: true, options: [{ value: '', label: 'Not decided' }, ...state.suppliers.map((s) => ({ value: s.name, label: s.name }))] },
            ]}
            onSubmit={(v) => {
              const res = upsertItem({
                code: '', name: v.name.trim(), uom: v.uom as Uom, type: 'raw', makeOrBuy: 'buy', unitRate: Number(v.rate), sellingPrice: 0, stockFree: Number(v.stock), minStock: Number(v.min),
                warehouse: PLACE.raw, supplier: v.supplier, spec: '',
              });
              if (res.ok && res.id) {
                change({ lines: [...form.lines.filter((l) => l.childItemCode), { childItemCode: res.id, qtyPer: 1, scrapPct: 0 }] });
                setNewMaterial(false);
              }
              return res;
            }}
          />
        </Modal>
      )}
    </form>
  );
}
