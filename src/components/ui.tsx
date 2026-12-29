import React, { useId, useState } from 'react';
import { X } from 'lucide-react';

/** Small building blocks shared by the ERP screens, in the existing look of the app. */

export const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-500';
const labelClass = 'block text-[11px] font-semibold text-slate-600 mb-1';

type Tone = 'primary' | 'plain' | 'danger' | 'success';
const TONES: Record<Tone, string> = {
  primary: 'bg-blue-700 hover:bg-blue-800 text-white border-blue-700',
  plain: 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300',
  danger: 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200',
  success: 'bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-700',
};

export function Btn({
  tone = 'plain',
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${TONES[tone]} ${className}`}
    />
  );
}

export function Card({
  title,
  note,
  action,
  children,
  className = '',
}: {
  title?: string;
  note?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3 min-w-0 ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div>
            {title && <h3 className="text-sm font-bold text-slate-900">{title}</h3>}
            {note && <p className="text-[11px] text-slate-500 mt-0.5">{note}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Shows its content to everyone, but only lets the roles that hold the right use the fields and buttons inside. */
export function Allowed({ when, children }: { when: boolean; children: React.ReactNode }) {
  return (
    <fieldset
      disabled={!when}
      className="min-w-0 [&:disabled_button]:opacity-50 [&:disabled_button]:cursor-not-allowed [&:disabled_:is(input,select,textarea)]:opacity-60"
    >
      {!when && <p className="text-xs text-amber-700 mb-2">Your role can view this, but not change it.</p>}
      {children}
    </fieldset>
  );
}

export function Stat({
  label,
  value,
  note,
  tone = 'text-slate-900',
  onClick,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`text-lg font-bold font-mono tabular-nums mt-1 break-words ${tone}`}>{value}</p>
      {note && <p className="text-[11px] text-slate-500 mt-0.5">{note}</p>}
    </>
  );
  const cls = 'bg-white rounded-xl border border-slate-200 p-4 text-left min-w-0';
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:border-blue-400 cursor-pointer`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Meter({ label, pct, detail, onClick }: { label: string; pct: number; detail?: string; onClick?: () => void }) {
  const width = Math.max(0, Math.min(100, pct));
  const body = (
    <>
      <span className="flex justify-between gap-2 text-xs mb-1">
        <span className="font-semibold text-slate-700">{label}</span>
        <span className="font-mono tabular-nums font-bold text-slate-900">{Math.floor(width)}%</span>
      </span>
      <span
        className="block h-2 rounded-sm bg-slate-100 overflow-hidden"
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.floor(width)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span className={`block h-full ${width >= 100 ? 'bg-emerald-600' : 'bg-blue-700'}`} style={{ width: `${width}%` }} />
      </span>
      {detail && <span className="block text-[11px] text-slate-500 mt-1">{detail}</span>}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="block w-full text-left cursor-pointer">
      {body}
    </button>
  ) : (
    <div>{body}</div>
  );
}

export function Badge({ children, className = 'bg-slate-100 text-slate-700 border-slate-200' }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-block border text-[11px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${className}`}>{children}</span>;
}

export interface Column<T> {
  label: string;
  render: (row: T) => React.ReactNode;
  num?: boolean;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
  onRowClick,
  footer,
}: {
  columns: Array<Column<T>>;
  rows: T[];
  rowKey: (row: T, index: number) => string;
  empty: string;
  onRowClick?: (row: T) => void;
  footer?: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
            {columns.map((c, i) => (
              <th key={i} className={`py-2 px-2.5 ${c.num ? 'text-right' : ''}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="py-6 text-center text-slate-500">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={rowKey(row, i)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
                className={onRowClick ? 'hover:bg-blue-50/50 cursor-pointer' : 'hover:bg-slate-50/70'}
              >
                {columns.map((c, j) => (
                  <td key={j} className={`py-2 px-2.5 align-top ${c.num ? 'text-right font-mono tabular-nums whitespace-nowrap' : ''}`}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {footer && rows.length > 0 && <tfoot className="border-t border-slate-300 bg-slate-50 font-semibold">{footer}</tfoot>}
      </table>
    </div>
  );
}

export type FormValues = Record<string, string>;

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'time' | 'email' | 'select' | 'textarea' | 'checkbox';
  value?: string | number;
  options?: Array<string | { value: string; label: string }>;
  required?: boolean;
  placeholder?: string;
  hint?: string;
  wide?: boolean;
}

const startValues = (fields: FieldDef[]): FormValues =>
  Object.fromEntries(
    fields.map((f) => {
      const first = f.options?.[0];
      const fallback = f.type === 'select' && first !== undefined ? (typeof first === 'string' ? first : first.value) : '';
      return [f.name, f.value !== undefined ? String(f.value) : fallback];
    })
  );

/**
 * A form built from a list of fields. Values the user has not touched keep following their defaults,
 * so a suggested quantity stays right after every entry.
 */
export function ActionForm({
  fields,
  submitLabel,
  onSubmit,
  disabledReason,
  columns = 'sm:grid-cols-2 lg:grid-cols-4',
  children,
  onCancel,
}: {
  fields: FieldDef[] | ((values: FormValues) => FieldDef[]);
  submitLabel: string;
  onSubmit: (values: FormValues) => { ok: boolean };
  disabledReason?: string;
  columns?: string;
  children?: (values: FormValues) => React.ReactNode;
  onCancel?: () => void;
}) {
  const uid = useId();
  const [touched, setTouched] = useState<FormValues>({});
  const resolve = (t: FormValues) => {
    if (typeof fields !== 'function') return { list: fields, values: { ...startValues(fields), ...t } };
    // Fields may depend on values and the other way round: two passes settle the defaults.
    const first = { ...startValues(fields(t)), ...t };
    const list = fields(first);
    return { list, values: { ...startValues(list), ...t } };
  };
  const { list, values } = resolve(touched);
  const set = (name: string, v: string) => setTouched((prev) => ({ ...prev, [name]: v }));

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (disabledReason) return;
        if (onSubmit(values).ok) setTouched({});
      }}
    >
      <div className={`grid grid-cols-1 ${columns} gap-3`}>
        {list.map((f) => {
          const id = `${uid}-${f.name}`;
          const common = {
            id,
            value: values[f.name] ?? '',
            required: f.required,
            disabled: Boolean(disabledReason),
            className: inputClass,
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(f.name, e.target.value),
          };
          if (f.type === 'checkbox') {
            return (
              <label key={f.name} htmlFor={id} className="flex items-center gap-2 text-xs text-slate-700 self-end pb-2">
                <input
                  id={id}
                  type="checkbox"
                  checked={values[f.name] === 'true'}
                  disabled={Boolean(disabledReason)}
                  onChange={(e) => set(f.name, String(e.target.checked))}
                />
                {f.label}
              </label>
            );
          }
          return (
            <div key={f.name} className={f.wide ? 'sm:col-span-2' : ''}>
              <label htmlFor={id} className={labelClass}>
                {f.label}{f.required && <span className="text-rose-600" aria-hidden="true"> *</span>}
              </label>
              {f.type === 'select' ? (
                <select {...common}>
                  {(f.options || []).map((o) => {
                    const opt = typeof o === 'string' ? { value: o, label: o } : o;
                    return (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    );
                  })}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea {...common} rows={2} placeholder={f.placeholder} />
              ) : (
                <input {...common} type={f.type || 'text'} step={f.type === 'number' ? 'any' : undefined} placeholder={f.placeholder} />
              )}
              {f.hint && <p className="text-[11px] text-slate-500 mt-0.5">{f.hint}</p>}
            </div>
          );
        })}
      </div>
      {children?.(values)}
      <div className="flex flex-wrap items-center gap-2">
        <Btn type="submit" tone="primary" disabled={Boolean(disabledReason)}>
          {submitLabel}
        </Btn>
        {onCancel && <Btn onClick={onCancel}>Cancel</Btn>}
        {disabledReason && <span className="text-[11px] text-amber-700">{disabledReason}</span>}
      </div>
    </form>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className={`bg-white rounded-xl border border-slate-200 shadow-sm w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[90vh] overflow-y-auto p-5 space-y-4`}>
        <div className="flex items-center justify-between pb-3 border-b border-slate-200">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** A button that asks for a reason before it acts. Used for reversals, cancellations and revisions. */
export function ReasonButton({
  label,
  icon,
  title,
  onConfirm,
  tone = 'plain',
  disabled,
  children,
}: {
  label: string;
  /** Shown instead of the label, which is then the button's accessible name. */
  icon?: React.ReactNode;
  title: string;
  onConfirm: (reason: string) => { ok: boolean };
  tone?: Tone;
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Btn tone={tone} disabled={disabled} aria-label={icon ? label : undefined} title={icon ? label : undefined} onClick={() => setOpen(true)}>
        {icon || label}
      </Btn>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)}>
          {children}
          <ActionForm
            columns=""
            fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
            submitLabel="Confirm"
            onCancel={() => setOpen(false)}
            onSubmit={(v) => {
              const res = onConfirm(v.reason);
              if (res.ok) setOpen(false);
              return res;
            }}
          />
        </Modal>
      )}
    </>
  );
}

/** Two or more values per row as horizontal bars, with the numbers written out. */
export function BarList({
  rows,
  format,
  onClick,
  empty = 'No data yet.',
}: {
  rows: Array<{ key: string; label: string; bars: Array<{ name: string; value: number; color: string }> }>;
  format: (n: number) => string;
  onClick?: (key: string) => void;
  empty?: string;
}) {
  if (rows.length === 0) return <p className="text-xs text-slate-500 py-4">{empty}</p>;
  const max = Math.max(1e-9, ...rows.flatMap((r) => r.bars.map((b) => Math.abs(b.value))));
  const legend = rows[0].bars.length > 1 ? rows[0].bars : [];
  return (
    <div className="space-y-2.5">
      {legend.length > 0 && (
        <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
          {legend.map((b) => (
            <span key={b.name} className="inline-flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-xs ${b.color}`} />
              {b.name}
            </span>
          ))}
        </div>
      )}
      {rows.map((r) => {
        const inner = (
          <>
            <span className="block text-xs text-slate-700 truncate mb-0.5">{r.label}</span>
            {r.bars.map((b) => (
              <span key={b.name} className="flex items-center gap-2 mb-0.5" title={`${b.name}: ${format(b.value)}`}>
                <span className="flex-1 h-2 bg-slate-100 rounded-sm overflow-hidden">
                  <span className={`block h-full ${b.color}`} style={{ width: `${(Math.abs(b.value) / max) * 100}%` }} />
                </span>
                <span className="w-24 text-right font-mono tabular-nums text-[11px] text-slate-800">{format(b.value)}</span>
              </span>
            ))}
          </>
        );
        return onClick ? (
          <button key={r.key} type="button" onClick={() => onClick(r.key)} className="block w-full text-left cursor-pointer hover:bg-slate-50 rounded">
            {inner}
          </button>
        ) : (
          <div key={r.key}>{inner}</div>
        );
      })}
    </div>
  );
}

/** Reads a small file into the form in which it is kept in browser storage. */
export function readFile(file: File): Promise<{ name: string; dataUrl: string; fileSize: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, dataUrl: String(reader.result), fileSize: file.size });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
