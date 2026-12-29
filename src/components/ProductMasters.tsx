import { FormEvent, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatRate } from '../data/initialErpData';
import { BomLine, BomMaster, OperationDef, QcTemplate, QcTemplateParam, QtyRounding } from '../types/erp';
import { TODAY_ISO } from '../utils/today';
import { ActionForm, Badge, Btn, Card, DataTable, Field, IconBtn, inputClass, Modal, Notice, NumberInput, ReasonButton, UnsavedBar, useDraft } from './ui';

const newId = () => `BL-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const PLACES: Record<string, string> = {
  'QC-LAB-01': 'Quality inspection room',
  'FG-BAY-01': 'Packing and dispatch bay 1',
  'FG-BAY-02': 'Packing and dispatch bay 2',
};

/** Chooses the machine or place where an operation is done. */
export function WorkCentreSelect({ value, onChange, ariaLabel }: { value: string; onChange: (id: string) => void; ariaLabel?: string }) {
  const { state } = useErp();
  return (
    <select aria-label={ariaLabel} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
      {!(value in PLACES) && !state.machines.some((m) => m.id === value) && <option value={value}>{value || 'Not chosen'}</option>}
      <optgroup label="Machines">{state.machines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>
      <optgroup label="Other places">{Object.entries(PLACES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</optgroup>
    </select>
  );
}

/** What a version of a material list is good for today. */
function stageOf(b: BomMaster): { label: string; look: string } {
  if (b.status === 'Draft') return { label: 'Waits for approval', look: 'bg-amber-50 text-amber-900 border-amber-300' };
  if (b.status === 'Obsolete') return { label: 'Replaced', look: 'bg-slate-100 text-slate-700 border-slate-300' };
  if (b.effectiveTo && b.effectiveTo < TODAY_ISO) return { label: 'Ended', look: 'bg-slate-100 text-slate-700 border-slate-300' };
  if (b.effectiveFrom > TODAY_ISO) return { label: 'Starts later', look: 'bg-blue-50 text-blue-800 border-blue-200' };
  return { label: 'In use', look: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
}

function VersionDialog({ start, onClose }: { start: BomMaster; onClose: () => void }) {
  const { state, saveBomMaster } = useErp();
  const [bom, setBom] = useState<BomMaster>(start);
  const item = (code: string) => state.items.find((i) => i.code === code);
  const materials = state.items.filter((i) => i.code !== bom.parentItemCode && i.status !== 'Inactive');
  const patchLine = (id: string, p: Partial<BomLine>) => setBom((b) => ({ ...b, lines: b.lines.map((l) => (l.id === id ? { ...l, ...p } : l)) }));
  const unitCost = bom.lines.reduce((s, l) => s + l.qtyPer * (1 + l.scrapPct / 100) * (item(l.childItemCode)?.avgCost || item(l.childItemCode)?.unitRate || 0), 0);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (saveBomMaster(bom).ok) onClose();
  };
  return (
    <Modal wide title={bom.bomCode ? `Version ${bom.version}` : 'New version of the material list'} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Field label="Valid from" required><input className={inputClass} type="date" required value={bom.effectiveFrom} onChange={(e) => setBom({ ...bom, effectiveFrom: e.target.value })} /></Field>
          <Field label="Valid until" hint="Empty: until a new version starts."><input className={inputClass} type="date" value={bom.effectiveTo || ''} onChange={(e) => setBom({ ...bom, effectiveTo: e.target.value || undefined })} /></Field>
          <Field label="Variant" hint="Only if the product is made in more than one way."><input className={inputClass} value={bom.variant || ''} onChange={(e) => setBom({ ...bom, variant: e.target.value })} placeholder="Standard" /></Field>
          <Field label="Reason for the change"><input className={inputClass} value={bom.revisionNote || ''} onChange={(e) => setBom({ ...bom, revisionNote: e.target.value })} /></Field>
        </div>
        <ol className="space-y-3">
          {bom.lines.map((l, i) => {
            const child = item(l.childItemCode);
            const others = l.alternativeItemCodes || [];
            const options = materials.filter((m) => m.uom === child?.uom && m.code !== l.childItemCode && !others.includes(m.code) && m.type !== 'finished');
            return (
              <li key={l.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                <div className="flex items-end gap-2">
                  <Field label={`Material ${i + 1}`} className="flex-1">
                    <select className={inputClass} required value={l.childItemCode} onChange={(e) => patchLine(l.id, { childItemCode: e.target.value, alternativeItemCodes: [] })}>
                      <option value="">Choose</option>
                      {materials.map((m) => <option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}
                    </select>
                  </Field>
                  <IconBtn label={`Remove material ${i + 1}`} disabled={bom.lines.length === 1} onClick={() => setBom((b) => ({ ...b, lines: b.lines.filter((x) => x.id !== l.id) }))}><Trash2 className="w-4 h-4" /></IconBtn>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Field label={`Quantity${child ? ` (${child.uom})` : ''}`} required><input className={inputClass} type="number" min="0" step="any" required value={l.qtyPer} onChange={(e) => patchLine(l.id, { qtyPer: Number(e.target.value) })} /></Field>
                  <Field label="Wastage %"><input className={inputClass} type="number" min="0" max="100" step="any" value={l.scrapPct} onChange={(e) => patchLine(l.id, { scrapPct: Number(e.target.value) })} /></Field>
                  <Field label="Usable again %"><input className={inputClass} type="number" min="0" max="100" step="any" value={l.recoverablePct || 0} onChange={(e) => patchLine(l.id, { recoverablePct: Number(e.target.value) })} /></Field>
                  <Field label="Rounding">
                    <select className={inputClass} value={l.rounding || 'Nearest'} onChange={(e) => patchLine(l.id, { rounding: e.target.value as QtyRounding })}><option>Up</option><option>Nearest</option><option>None</option></select>
                  </Field>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Can be replaced by" className="w-full sm:w-72">
                    <select className={inputClass} value="" onChange={(e) => e.target.value && patchLine(l.id, { alternativeItemCodes: [...others, e.target.value] })}>
                      <option value="">{others.length ? 'Add another' : 'Nothing'}</option>
                      {options.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                    </select>
                  </Field>
                  {others.map((a) => (
                    <span key={a} className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white pl-3 text-xs text-slate-800">
                      {item(a)?.name || a}
                      <IconBtn label={`Remove ${item(a)?.name || a}`} onClick={() => patchLine(l.id, { alternativeItemCodes: others.filter((x) => x !== a) })}><X className="w-4 h-4" /></IconBtn>
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Btn onClick={() => setBom((b) => ({ ...b, lines: [...b.lines, { id: newId(), childItemCode: '', qtyPer: 1, scrapPct: 0, recoverablePct: 0, rounding: 'Nearest', alternativeItemCodes: [] }] }))}><Plus className="w-4 h-4" /> Add material</Btn>
          <p className="text-sm text-slate-700">Material for one unit, with wastage: <strong className="tabular-nums text-slate-900">{formatRate(unitCost)}</strong></p>
        </div>
        <div className="form-actions flex gap-2"><Btn type="submit" tone="primary">Save version</Btn><Btn onClick={onClose}>Cancel</Btn></div>
      </form>
    </Modal>
  );
}

/** The versions of a product's material list: view, change and approve. */
export function MaterialListPanel({ productCode }: { productCode: string }) {
  const { state, approveBom, can } = useErp();
  const [editing, setEditing] = useState<BomMaster | null>(null);
  const [chosen, setChosen] = useState('');
  const boms = state.boms.filter((b) => b.parentItemCode === productCode);
  const shown = boms.find((b) => b.bomCode === chosen) || boms.find((b) => stageOf(b).label === 'In use') || boms[0];
  const item = (code: string) => state.items.find((i) => i.code === code);
  const start: BomMaster = shown
    ? { ...shown, bomCode: '', effectiveFrom: TODAY_ISO, effectiveTo: undefined, revisionNote: '', lines: shown.lines.map((l) => ({ ...l, id: newId() })) }
    : { bomCode: '', parentItemCode: productCode, version: '', effectiveFrom: TODAY_ISO, lines: [{ id: newId(), childItemCode: '', qtyPer: 1, scrapPct: 0, rounding: 'Nearest' }] };
  return (
    <>
      <Card
        title="Versions of the material list (BOM)"
        note="A change starts as a new version. Orders that are planned already keep theirs."
        action={can('manage_products') ? <Btn tone="primary" onClick={() => setEditing(start)}><Plus className="w-4 h-4" /> New version</Btn> : undefined}
      >
        <DataTable
          rows={boms}
          rowKey={(b) => b.bomCode}
          empty="This product has no material list yet."
          columns={[
            {
              label: 'Version',
              render: (b) => (
                <button type="button" aria-pressed={b === shown} onClick={() => setChosen(b.bomCode)} className={`py-1 -my-1 text-left font-semibold cursor-pointer ${b === shown ? 'text-slate-900' : 'text-blue-800 underline underline-offset-2'}`}>
                  {b.version}{b.variant && `, ${b.variant}`}{b === shown && ' (shown below)'}
                </button>
              ),
            },
            { label: 'Status', render: (b) => <Badge className={stageOf(b).look}>{stageOf(b).label}</Badge> },
            { label: 'Valid', render: (b) => `from ${formatDateDDMMMYYYY(b.effectiveFrom)}${b.effectiveTo ? ` to ${formatDateDDMMMYYYY(b.effectiveTo)}` : ''}` },
            { label: 'Approved by', render: (b) => b.approvedBy || <span className="phone-hide">-</span> },
            { label: 'Reason', render: (b) => b.revisionNote || <span className="phone-hide">-</span> },
            {
              label: '',
              render: (b) =>
                b.status === 'Draft' && (
                  <div className="flex flex-wrap gap-1.5 sm:justify-end">
                    {can('manage_products') && <Btn onClick={() => setEditing(b)}>Change</Btn>}
                    {can('approve_estimates') && (
                      <ReasonButton ask={false} tone="success" label="Approve" title={`Approve version ${b.version}`} onConfirm={() => approveBom(b.bomCode)}>
                        <p className="text-sm text-slate-700">New orders use this version from {formatDateDDMMMYYYY(b.effectiveFrom)}. The version before it ends then. Orders that are planned already do not change.</p>
                      </ReasonButton>
                    )}
                  </div>
                ),
            },
          ]}
        />
      </Card>
      {shown && (
        <Card title={`Materials in version ${shown.version}`} note="For one unit of the product.">
          <DataTable
            rows={shown.lines}
            rowKey={(l) => l.id}
            empty="No materials."
            columns={[
              { label: 'Material', render: (l) => <><strong className="text-slate-900">{item(l.childItemCode)?.name || l.childItemCode}</strong><span className="block text-slate-600">{l.childItemCode}</span></> },
              { label: 'Quantity', num: true, render: (l) => `${l.qtyPer} ${item(l.childItemCode)?.uom || ''}` },
              { label: 'Wastage', num: true, render: (l) => `${l.scrapPct}%` },
              { label: 'Usable again', num: true, render: (l) => `${l.recoverablePct || 0}%` },
              { label: 'Rounding', render: (l) => l.rounding || 'Nearest' },
              { label: 'Can be replaced by', render: (l) => (l.alternativeItemCodes || []).map((c) => item(c)?.name || c).join(', ') || <span className="phone-hide">-</span> },
            ]}
          />
        </Card>
      )}
      {editing && <VersionDialog start={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

type CheckList = Omit<QcTemplate, 'id'> & { id?: string };
const optional = (v: string) => (v.trim() === '' ? undefined : Number(v));

function CheckListDialog({ start, onClose }: { start: CheckList; onClose: () => void }) {
  const { state, saveQcTemplate } = useErp();
  const [list, setList] = useState(start);
  const patch = (i: number, p: Partial<QcTemplateParam>) => setList((d) => ({ ...d, params: d.params.map((x, n) => (n === i ? { ...x, ...p } : x)) }));
  return (
    <Modal wide title={start.id ? start.name : 'New check list'} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (saveQcTemplate(list).ok) onClose();
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Name of the check list" required><input className={inputClass} required value={list.name} onChange={(e) => setList({ ...list, name: e.target.value })} placeholder="Final check of the fan" /></Field>
          <Field label="Used for">
            <select className={inputClass} value={list.productCode} onChange={(e) => setList({ ...list, productCode: e.target.value })}>
              <option value="*">Every product without its own list</option>
              {state.items.filter((i) => i.makeOrBuy === 'make').map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-sm text-slate-700">With a lowest or highest value, the portal itself decides from the measured value whether the check is passed.</p>
        <ol className="space-y-3">
          {list.params.map((p, i) => (
            <li key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
              <div className="flex items-end gap-2">
                <Field label={`Check ${i + 1}`} required className="flex-1"><input className={inputClass} required value={p.parameter} onChange={(e) => patch(i, { parameter: e.target.value })} placeholder="Actual speed" /></Field>
                <IconBtn label={`Remove check ${i + 1}`} disabled={list.params.length === 1} onClick={() => setList({ ...list, params: list.params.filter((_, n) => n !== i) })}><Trash2 className="w-4 h-4" /></IconBtn>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                <Field label="What is required" className="col-span-3 sm:col-span-2"><input className={inputClass} value={p.specification} onChange={(e) => patch(i, { specification: e.target.value })} placeholder="370 to 390 rpm" /></Field>
                <Field label="Lowest"><input className={inputClass} type="number" step="any" value={p.min ?? ''} onChange={(e) => patch(i, { min: optional(e.target.value) })} /></Field>
                <Field label="Highest"><input className={inputClass} type="number" step="any" value={p.max ?? ''} onChange={(e) => patch(i, { max: optional(e.target.value) })} /></Field>
                <Field label="Unit"><input className={inputClass} value={p.unit || ''} onChange={(e) => patch(i, { unit: e.target.value })} placeholder="rpm" /></Field>
              </div>
            </li>
          ))}
        </ol>
        <Btn onClick={() => setList({ ...list, params: [...list.params, { parameter: '', specification: '' }] })}><Plus className="w-4 h-4" /> Add check</Btn>
        <div className="form-actions flex gap-2"><Btn type="submit" tone="primary">Save check list</Btn><Btn onClick={onClose}>Cancel</Btn></div>
      </form>
    </Modal>
  );
}

/** The check lists that the quality inspection of an order follows. */
export function CheckListPanel() {
  const { state, can } = useErp();
  const [editing, setEditing] = useState<CheckList | null>(null);
  const mayEdit = can('manage_qc') || can('manage_products');
  return (
    <Card
      title="Quality check lists"
      note="The quality inspection of an order asks for exactly these checks."
      action={mayEdit ? <Btn tone="primary" onClick={() => setEditing({ name: '', productCode: state.items.find((i) => i.makeOrBuy === 'make')?.code || '*', params: [{ parameter: '', specification: '' }] })}><Plus className="w-4 h-4" /> New check list</Btn> : undefined}
    >
      <DataTable
        rows={state.qcTemplates}
        rowKey={(t) => t.id}
        empty="No check list yet."
        onRowClick={mayEdit ? (t) => setEditing({ ...t, params: t.params.map((p) => ({ ...p })) }) : undefined}
        columns={[
          { label: 'Check list', render: (t) => <strong className="text-slate-900">{t.name}</strong> },
          { label: 'Used for', render: (t) => (t.productCode === '*' ? 'Every product without its own list' : state.items.find((i) => i.code === t.productCode)?.name || t.productCode) },
          { label: 'Checks', render: (t) => t.params.map((p) => p.parameter).join(', ') },
        ]}
      />
      {editing && <CheckListDialog start={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

/** The first free code after the last operation. */
function nextOpCode(ops: OperationDef[]): string {
  let n = ops.length + 1;
  while (ops.some((o) => o.opCode === `OP-${String(n).padStart(2, '0')}`)) n += 1;
  return `OP-${String(n).padStart(2, '0')}`;
}

/** The operations that can be chosen for a product, in their usual order. */
export function OperationsPanel() {
  const { state, saveOperationsList, can } = useErp();
  const { user } = useAuth();
  const [adding, setAdding] = useState(false);
  const { value, dirty, change, clear } = useDraft('operations|' + user?.username, { ops: state.operations });
  const { ops } = value;
  const mayEdit = can('manage_products');
  const patch = (i: number, p: Partial<OperationDef>) => change({ ops: ops.map((o, n) => (n === i ? { ...o, ...p } : o)) });
  const move = (i: number, by: -1 | 1) => change({ ops: ops.map((o, n) => (n === i ? ops[i + by] : n === i + by ? ops[i] : o)) });
  const save = (list: OperationDef[]) => {
    const res = saveOperationsList(list);
    if (res.ok) clear();
    return res;
  };
  if (!mayEdit) {
    return (
      <Card title="Operations">
        <DataTable
          rows={ops}
          rowKey={(o) => o.opCode}
          empty="No operation yet."
          columns={[
            { label: 'Operation', render: (o) => <strong className="text-slate-900">{o.name}</strong> },
            { label: 'Usual place', render: (o) => state.machines.find((m) => m.id === o.defaultWorkCentre)?.name || PLACES[o.defaultWorkCentre] || o.defaultWorkCentre },
            { label: 'Workers', num: true, render: (o) => o.defaultManpower || 1 },
            { label: 'Kind of worker', render: (o) => o.defaultManpowerRole || 'Operator' },
          ]}
        />
      </Card>
    );
  }
  return (
    <>
      <Notice>These are the usual values. They fill in the operations of a new product; products that are set up already do not change.</Notice>
      <Card title="Operations" action={<Btn tone="primary" onClick={() => setAdding(true)}><Plus className="w-4 h-4" /> New operation</Btn>}>
        <DataTable
          rows={ops.map((op, i) => ({ op, i }))}
          rowKey={(r) => r.op.opCode}
          empty="No operation yet."
          columns={[
            {
              label: 'Operation',
              render: ({ op, i }) => (
                <div className="flex items-center gap-2 sm:min-w-64">
                  <span className="w-14 shrink-0 text-slate-600">{op.opCode}</span>
                  <input aria-label={`Name of ${op.opCode}`} className={inputClass} value={op.name} onChange={(e) => patch(i, { name: e.target.value })} />
                </div>
              ),
            },
            { label: 'Usual place', render: ({ op, i }) => <div className="sm:min-w-52"><WorkCentreSelect ariaLabel={`Usual place of ${op.name}`} value={op.defaultWorkCentre} onChange={(id) => patch(i, { defaultWorkCentre: id })} /></div> },
            { label: 'Workers', num: true, render: ({ op, i }) => <NumberInput label={`Workers for ${op.name}`} min={1} step={1} className="w-20" value={op.defaultManpower || 1} onChange={(n) => patch(i, { defaultManpower: n })} /> },
            { label: 'Kind of worker', render: ({ op, i }) => <input aria-label={`Kind of worker for ${op.name}`} className={`${inputClass} sm:min-w-36`} value={op.defaultManpowerRole ?? 'Operator'} onChange={(e) => patch(i, { defaultManpowerRole: e.target.value })} /> },
            {
              label: '',
              render: ({ op, i }) => (
                <div className="flex sm:justify-end">
                  <IconBtn label={`Move ${op.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`Move ${op.name} down`} disabled={i === ops.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`Remove ${op.name}`} disabled={ops.length === 1} onClick={() => change({ ops: ops.filter((_, n) => n !== i) })}><Trash2 className="w-4 h-4" /></IconBtn>
                </div>
              ),
            },
          ]}
        />
      </Card>
      {dirty && <UnsavedBar onUndo={clear} onSave={() => save(ops)} />}
      {adding && (
        <Modal title="New operation" onClose={() => setAdding(false)}>
          <ActionForm
            columns="sm:grid-cols-2"
            submitLabel="Add operation"
            onCancel={() => setAdding(false)}
            fields={[
              { name: 'name', label: 'Name', required: true, wide: true, placeholder: 'Heat treatment' },
              { name: 'place', label: 'Usual place', type: 'select', wide: true, options: [...state.machines.map((m) => ({ value: m.id, label: m.name })), ...Object.entries(PLACES).map(([id, name]) => ({ value: id, label: name }))] },
              { name: 'workers', label: 'Workers', type: 'number', value: 1, required: true },
              { name: 'role', label: 'Kind of worker', value: 'Operator' },
              { name: 'code', label: 'Code', value: nextOpCode(ops), required: true },
            ]}
            onSubmit={(v) => {
              const name = v.name.trim();
              const res = save([...ops, { opCode: v.code.trim().toUpperCase(), name, short: name.slice(0, 18), description: '', defaultWorkCentre: v.place, defaultManpower: Math.max(1, Math.round(Number(v.workers)) || 1), defaultManpowerRole: v.role.trim() || 'Operator' }]);
              if (res.ok) setAdding(false);
              return res;
            }}
          />
        </Modal>
      )}
    </>
  );
}
