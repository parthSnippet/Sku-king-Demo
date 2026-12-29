import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatRate } from '../data/initialErpData';
import { BomLine, BomMaster, QcTemplate, QcTemplateParam, QtyRounding } from '../types/erp';
import { TODAY_ISO } from '../utils/today';
import { Badge, Btn, Card, DataTable, inputClass } from './ui';

const label = 'block text-[11px] font-semibold text-slate-600 mb-1';
const newId = () => `BL-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const statusOf = (b: BomMaster) => b.status || 'Approved';

function BomEditor({ start, onClose }: { start: BomMaster; onClose: () => void }) {
  const { state, saveBomMaster } = useErp();
  const [bom, setBom] = useState<BomMaster>(start);
  const patchLine = (id: string, p: Partial<BomLine>) => setBom((b) => ({ ...b, lines: b.lines.map((l) => (l.id === id ? { ...l, ...p } : l)) }));
  const materials = state.items.filter((i) => i.code !== bom.parentItemCode && i.status !== 'Inactive');
  const item = (code: string) => state.items.find((i) => i.code === code);
  const unitCost = bom.lines.reduce((s, l) => s + l.qtyPer * (1 + l.scrapPct / 100) * (item(l.childItemCode)?.avgCost || item(l.childItemCode)?.unitRate || 0), 0);
  const addLine = () => {
    const next = materials.find((m) => m.type !== 'finished' && !bom.lines.some((l) => l.childItemCode === m.code));
    if (next) setBom((b) => ({ ...b, lines: [...b.lines, { id: newId(), childItemCode: next.code, qtyPer: 1, scrapPct: 0, recoverablePct: 0, rounding: 'Nearest', alternativeItemCodes: [] }] }));
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (saveBomMaster(bom).ok) onClose();
  };
  return (
    <Card title={bom.bomCode ? `Edit draft ${bom.bomCode}` : 'New BOM version'} note="Quantities are for one unit of the product. The new version is used only after approval.">
      <form onSubmit={save} className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label><span className={label}>Variant</span><input className={inputClass} value={bom.variant || ''} onChange={(e) => setBom({ ...bom, variant: e.target.value })} placeholder="Standard" /></label>
          <label><span className={label}>Effective from</span><input className={inputClass} type="date" required value={bom.effectiveFrom} onChange={(e) => setBom({ ...bom, effectiveFrom: e.target.value })} /></label>
          <label><span className={label}>Effective to</span><input className={inputClass} type="date" value={bom.effectiveTo || ''} onChange={(e) => setBom({ ...bom, effectiveTo: e.target.value || undefined })} /></label>
          <label><span className={label}>Reason for the change</span><input className={inputClass} value={bom.revisionNote || ''} onChange={(e) => setBom({ ...bom, revisionNote: e.target.value })} /></label>
        </div>
        {bom.lines.map((l, i) => {
          const child = item(l.childItemCode);
          const alts = l.alternativeItemCodes || [];
          const options = materials.filter((m) => m.uom === child?.uom && m.code !== l.childItemCode && !alts.includes(m.code) && m.type !== 'finished');
          return (
            <div key={l.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end">
                <label className="col-span-2 sm:col-span-3">
                  <span className={label}>Material {i + 1}</span>
                  <select className={inputClass} value={l.childItemCode} onChange={(e) => patchLine(l.id, { childItemCode: e.target.value, alternativeItemCodes: [] })}>
                    {materials.map((m) => <option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}
                  </select>
                </label>
                <label className="sm:col-span-2"><span className={label}>Quantity ({child?.uom})</span><input className={inputClass} type="number" min="0" step="any" required value={l.qtyPer} onChange={(e) => patchLine(l.id, { qtyPer: Number(e.target.value) })} /></label>
                <label className="sm:col-span-2"><span className={label}>Wastage %</span><input className={inputClass} type="number" min="0" max="100" step="any" value={l.scrapPct} onChange={(e) => patchLine(l.id, { scrapPct: Number(e.target.value) })} /></label>
                <label className="sm:col-span-2"><span className={label}>Recoverable %</span><input className={inputClass} type="number" min="0" max="100" step="any" value={l.recoverablePct || 0} onChange={(e) => patchLine(l.id, { recoverablePct: Number(e.target.value) })} /></label>
                <label className="sm:col-span-2">
                  <span className={label}>Rounding</span>
                  <select className={inputClass} value={l.rounding || 'Nearest'} onChange={(e) => patchLine(l.id, { rounding: e.target.value as QtyRounding })}><option>Up</option><option>Nearest</option><option>None</option></select>
                </label>
                <button type="button" aria-label={`Remove material ${i + 1}`} disabled={bom.lines.length === 1} onClick={() => setBom((b) => ({ ...b, lines: b.lines.filter((x) => x.id !== l.id) }))} className="pb-2 justify-self-end text-slate-500 hover:text-rose-700 disabled:opacity-30 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-600">Alternatives:</span>
                {alts.map((a) => (
                  <span key={a} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5">
                    {item(a)?.name || a}
                    <button type="button" aria-label={`Remove alternative ${a}`} className="cursor-pointer" onClick={() => patchLine(l.id, { alternativeItemCodes: alts.filter((x) => x !== a) })}><X className="w-3 h-3" /></button>
                  </span>
                ))}
                <select aria-label={`Add alternative for material ${i + 1}`} className="rounded-md border border-slate-300 bg-white px-2 py-1" value="" onChange={(e) => e.target.value && patchLine(l.id, { alternativeItemCodes: [...alts, e.target.value] })}>
                  <option value="">Add alternative</option>
                  {options.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                </select>
              </div>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Btn onClick={addLine}><Plus className="w-3.5 h-3.5" /> Add material</Btn>
          <p>Material cost per unit with wastage: <strong className="font-mono">{formatRate(unitCost)}</strong></p>
        </div>
        <div className="flex gap-2"><Btn type="submit" tone="primary">Save draft</Btn><Btn onClick={onClose}>Cancel</Btn></div>
      </form>
    </Card>
  );
}

/** BOM versions of one product: view, revise and approve. */
export function BomPanel({ productCode }: { productCode: string }) {
  const { state, approveBom, can } = useErp();
  const [editing, setEditing] = useState<BomMaster | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const boms = state.boms.filter((b) => b.parentItemCode === productCode);
  const shown = boms.find((b) => b.bomCode === viewing) || boms.find((b) => statusOf(b) === 'Approved') || boms[0];
  const name = (code: string) => state.items.find((i) => i.code === code)?.name || code;
  const copyOf = (b: BomMaster): BomMaster => ({
    ...b,
    bomCode: '',
    effectiveFrom: TODAY_ISO,
    effectiveTo: undefined,
    revisionNote: `Based on ${b.bomCode}`,
    lines: b.lines.map((l) => ({ ...l, id: newId() })),
  });
  const blank: BomMaster = {
    bomCode: '',
    parentItemCode: productCode,
    version: '',
    effectiveFrom: TODAY_ISO,
    lines: [{ id: newId(), childItemCode: state.items.find((i) => i.type === 'raw' && i.status !== 'Inactive')?.code || '', qtyPer: 1, scrapPct: 0, rounding: 'Nearest' }],
  };
  if (editing) return <BomEditor key={editing.bomCode || 'new'} start={editing} onClose={() => setEditing(null)} />;
  return (
    <>
      <Card title="BOM versions" note="Existing orders keep the version they were created with." action={can('manage_products') ? <Btn tone="primary" onClick={() => setEditing(shown ? copyOf(shown) : blank)}><Plus className="w-3.5 h-3.5" /> New version</Btn> : undefined}>
        <DataTable
          rows={boms}
          rowKey={(b) => b.bomCode}
          empty="This product has no BOM yet."
          onRowClick={(b) => setViewing(b.bomCode)}
          columns={[
            { label: 'BOM', render: (b) => <strong className={`font-mono ${b.bomCode === shown?.bomCode ? 'text-blue-800' : ''}`}>{b.bomCode}</strong> },
            { label: 'Version and variant', render: (b) => `${b.version}${b.variant ? `, ${b.variant}` : ''}` },
            { label: 'Status', render: (b) => <Badge>{statusOf(b)}</Badge> },
            { label: 'Effective', render: (b) => `${formatDateDDMMMYYYY(b.effectiveFrom)}${b.effectiveTo ? ` to ${formatDateDDMMMYYYY(b.effectiveTo)}` : ''}` },
            { label: 'Approved by', render: (b) => b.approvedBy || '-' },
            { label: 'Note', render: (b) => b.revisionNote || '-' },
            {
              label: '',
              render: (b) =>
                statusOf(b) === 'Draft' && (
                  <span className="flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {can('manage_products') && <Btn onClick={() => setEditing(b)}>Edit</Btn>}
                    {can('approve_estimates') && <Btn tone="success" onClick={() => approveBom(b.bomCode)}>Approve</Btn>}
                  </span>
                ),
            },
          ]}
        />
      </Card>
      {shown && (
        <Card title={`Materials in ${shown.bomCode}`}>
          <DataTable
            rows={shown.lines}
            rowKey={(l) => l.id}
            empty="No materials."
            columns={[
              { label: 'Material', render: (l) => <><strong>{name(l.childItemCode)}</strong><br /><span className="font-mono text-slate-500">{l.childItemCode}</span></> },
              { label: 'Per unit', num: true, render: (l) => `${l.qtyPer} ${state.items.find((i) => i.code === l.childItemCode)?.uom || ''}` },
              { label: 'Wastage', num: true, render: (l) => `${l.scrapPct}%` },
              { label: 'Recoverable', num: true, render: (l) => `${l.recoverablePct || 0}%` },
              { label: 'Rounding', render: (l) => l.rounding || 'Nearest' },
              { label: 'Alternatives', render: (l) => (l.alternativeItemCodes || []).map(name).join(', ') || '-' },
            ]}
          />
        </Card>
      )}
    </>
  );
}

const optional = (v: string) => (v.trim() === '' ? undefined : Number(v));

/** Inspection check lists used in quality control. */
export function QcTemplatePanel() {
  const { state, saveQcTemplate, can } = useErp();
  const [draft, setDraft] = useState<(Omit<QcTemplate, 'id'> & { id?: string }) | null>(null);
  const products = state.items.filter((i) => i.makeOrBuy === 'make');
  const patch = (i: number, p: Partial<QcTemplateParam>) => setDraft((d) => d && { ...d, params: d.params.map((x, n) => (n === i ? { ...x, ...p } : x)) });
  const mayEdit = can('manage_qc') || can('manage_products');
  if (draft) {
    return (
      <Card title={draft.id ? `Edit ${draft.id}` : 'New check list'} note="With a minimum or maximum, the result is decided from the measured value.">
        <form
          className="space-y-3 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            if (saveQcTemplate(draft).ok) setDraft(null);
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label><span className={label}>Name</span><input className={inputClass} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label>
              <span className={label}>Product</span>
              <select className={inputClass} value={draft.productCode} onChange={(e) => setDraft({ ...draft, productCode: e.target.value })}>
                <option value="*">Any product without its own list</option>
                {products.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
              </select>
            </label>
          </div>
          {draft.params.map((p, i) => (
            <div key={i} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end rounded-lg border border-slate-200 bg-slate-50 p-3">
              <label className="sm:col-span-3"><span className={label}>Parameter</span><input className={inputClass} required value={p.parameter} onChange={(e) => patch(i, { parameter: e.target.value })} /></label>
              <label className="sm:col-span-3"><span className={label}>Requirement</span><input className={inputClass} value={p.specification} onChange={(e) => patch(i, { specification: e.target.value })} /></label>
              <label className="sm:col-span-2"><span className={label}>Minimum</span><input className={inputClass} type="number" step="any" value={p.min ?? ''} onChange={(e) => patch(i, { min: optional(e.target.value) })} /></label>
              <label className="sm:col-span-2"><span className={label}>Maximum</span><input className={inputClass} type="number" step="any" value={p.max ?? ''} onChange={(e) => patch(i, { max: optional(e.target.value) })} /></label>
              <label><span className={label}>Unit</span><input className={inputClass} value={p.unit || ''} onChange={(e) => patch(i, { unit: e.target.value })} /></label>
              <button type="button" aria-label={`Remove parameter ${i + 1}`} disabled={draft.params.length === 1} onClick={() => setDraft({ ...draft, params: draft.params.filter((_, n) => n !== i) })} className="pb-2 justify-self-end text-slate-500 hover:text-rose-700 disabled:opacity-30 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <div className="flex gap-2">
            <Btn onClick={() => setDraft({ ...draft, params: [...draft.params, { parameter: '', specification: '' }] })}><Plus className="w-3.5 h-3.5" /> Add parameter</Btn>
            <Btn type="submit" tone="primary">Save check list</Btn>
            <Btn onClick={() => setDraft(null)}>Cancel</Btn>
          </div>
        </form>
      </Card>
    );
  }
  return (
    <Card title="Quality check lists" action={mayEdit ? <Btn tone="primary" onClick={() => setDraft({ name: '', productCode: products[0]?.code || '*', params: [{ parameter: '', specification: '' }] })}><Plus className="w-3.5 h-3.5" /> New check list</Btn> : undefined}>
      <DataTable
        rows={state.qcTemplates}
        rowKey={(t) => t.id}
        empty="No check list yet."
        columns={[
          { label: 'Check list', render: (t) => <><strong>{t.name}</strong><br /><span className="font-mono text-slate-500">{t.id}</span></> },
          { label: 'Product', render: (t) => (t.productCode === '*' ? 'Any product' : state.items.find((i) => i.code === t.productCode)?.name || t.productCode) },
          { label: 'Parameters', render: (t) => t.params.map((p) => p.parameter).join(', ') },
          { label: '', render: (t) => mayEdit && <Btn onClick={() => setDraft({ ...t, params: t.params.map((p) => ({ ...p })) })}>Edit</Btn> },
        ]}
      />
    </Card>
  );
}
