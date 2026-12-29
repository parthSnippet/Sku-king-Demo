import React, { useEffect, useId, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, CircleAlert, CircleCheckBig, Info, Save, TriangleAlert, X } from 'lucide-react';
import { getDraft, keepDraft } from '../utils/drafts';

/** Small building blocks shared by the ERP screens, in the existing look of the app. */

export const inputClass =
  'w-full min-h-9 rounded-lg border border-slate-400 bg-white px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-500';
export const labelClass = 'block text-xs font-semibold text-slate-700 mb-1';

/** Amounts, dates and numbers of records, such as +₹4,500, 30-Dec-2026 and ORD-2026-0004. */
const PIECE = /([+-]?₹\d[\d,.]*|\b\d{2}-[A-Z][a-z]{2}-\d{4}\b|\b[A-Z0-9]{2,}(?:[-/][A-Z0-9]+)+\b)/;
const TEXT_TAGS: unknown[] = [React.Fragment, 'p', 'span', 'strong', 'div', 'ul', 'ol', 'li'];

/** The same text, but an amount, a date or a number in it is never broken into two lines. */
export function whole(text: React.ReactNode): React.ReactNode {
  if (typeof text === 'string') {
    const parts = text.split(PIECE);
    // Every second part is a piece. A very long one may still break, so that it fits on a phone.
    return parts.length === 1 ? text : parts.map((part, i) => (i % 2 && part.length <= 28 ? <span key={i} className="whole">{part}</span> : part));
  }
  if (Array.isArray(text)) return React.Children.map(text, whole);
  if (!React.isValidElement<{ children?: React.ReactNode }>(text) || !TEXT_TAGS.includes(text.type)) return text;
  const inner = text.props.children;
  return React.cloneElement(text, undefined, ...(Array.isArray(inner) ? inner.map(whole) : [whole(inner)]));
}

/** A field with its label above it. */
export function Field({ label, required, hint, className = '', children }: { label: React.ReactNode; required?: boolean; hint?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className={labelClass}>{label}{required && <span className="text-rose-600" aria-hidden="true"> *</span>}</span>
      {children}
      {hint && <span className="block text-xs text-slate-600 mt-0.5">{whole(hint)}</span>}
    </label>
  );
}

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
      className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap [&>svg]:shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${TONES[tone]} ${className}`}
    />
  );
}

/** A button with a picture only. Its label is read out and shown as a tooltip. */
export function IconBtn({ label, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={`inline-flex min-w-9 min-h-9 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer ${className}`}
    />
  );
}

/** A number in a table. While somebody types, the field keeps exactly what was typed, so it can be emptied first. */
export function NumberInput({
  label,
  value,
  onChange,
  min = 0,
  step = 'any',
  className = 'w-20',
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  step?: number | 'any';
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      step={step}
      value={text ?? value}
      onFocus={(e) => e.target.select()}
      onBlur={() => setText(null)}
      onChange={(e) => {
        setText(e.target.value);
        onChange(Math.max(min, Number(e.target.value) || 0));
      }}
      className={`min-h-9 rounded-lg border border-slate-400 bg-white px-2 text-right text-xs tabular-nums ${className}`}
    />
  );
}

const NOTICES = {
  info: { look: 'bg-blue-50 border-blue-200 text-blue-950', Icon: Info },
  good: { look: 'bg-emerald-50 border-emerald-200 text-emerald-950', Icon: CircleCheckBig },
  warn: { look: 'bg-amber-50 border-amber-300 text-amber-950', Icon: TriangleAlert },
  error: { look: 'bg-rose-50 border-rose-300 text-rose-950', Icon: CircleAlert },
};

/** A message inside a page, with the buttons that deal with it. */
export function Notice({ tone = 'info', children, action }: { tone?: keyof typeof NOTICES; children: React.ReactNode; action?: React.ReactNode }) {
  const { look, Icon } = NOTICES[tone];
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 rounded-xl border px-4 py-3 text-sm ${look}`}>
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-2.5">
        <Icon className="w-5 h-5 shrink-0" />
        <div className="min-w-0">{whole(children)}</div>
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/** The heading of a page, what the page is for, and its main buttons. */
export function PageTitle({ title, note, children }: { title: string; note?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 max-w-3xl">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">{title}</h2>
        {note && <p className="text-sm text-slate-600 mt-1">{whole(note)}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Switches between the parts of a page. */
export function Tabs<T extends string>({ items, value, onChange, label }: { items: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-lg w-fit max-w-full" role="tablist" aria-label={label}>
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`min-h-9 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${value === t.id ? 'bg-white text-blue-800 shadow-sm' : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** The parts of one record: a row of tabs, on a phone a drop-down list. */
export function SubTabs<T extends string>({ items, value, onChange, label, list = true }: { items: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (id: T) => void; label: string; list?: boolean }) {
  return (
    <>
      {list && (
        <label className="sm:hidden block">
          <span className="sr-only">{label}</span>
          <select className={`${inputClass} font-semibold`} value={value} onChange={(e) => onChange(e.target.value as T)}>
            {items.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
      )}
      <div className="max-sm:hidden flex flex-wrap gap-x-1 border-b border-slate-300" role="tablist" aria-label={label}>
        {items.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={value === t.id}
            onClick={() => onChange(t.id)}
            className={`-mb-px min-h-10 px-3 text-sm font-semibold whitespace-nowrap border-b-2 cursor-pointer ${value === t.id ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-700 hover:text-slate-900 hover:border-slate-400'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </>
  );
}

export interface TabGroup {
  id: string;
  label: string;
  tabs: ReadonlyArray<{ id: string; label: string }>;
}

/** Many parts of a page in two rows, first the groups and below them the parts of the open group. On a phone it is one list. */
export function GroupedTabs({ groups, value, onChange, label }: { groups: ReadonlyArray<TabGroup>; value: string; onChange: (id: string) => void; label: string }) {
  const group = groups.find((g) => g.tabs.some((t) => t.id === value)) || groups[0];
  return (
    <>
      <label className="sm:hidden block">
        <span className="sr-only">{label}</span>
        <select className={`${inputClass} font-semibold`} value={value} onChange={(e) => onChange(e.target.value)}>
          {groups.map((g) => (
            <optgroup key={g.id} label={g.label}>
              {g.tabs.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="max-sm:hidden space-y-1">
        <Tabs label={label} items={groups} value={group.id} onChange={(id) => onChange(groups.find((g) => g.id === id)!.tabs[0].id)} />
        <SubTabs label={group.label} items={group.tabs} value={value} onChange={onChange} list={false} />
      </div>
    </>
  );
}

export function Card({
  title,
  note,
  action,
  step,
  children,
  className = '',
}: {
  title?: string;
  note?: string;
  action?: React.ReactNode;
  /** The to-dos that are done here, such as "issue floor". Their buttons bring this card into view. */
  step?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section data-step={step} className={`bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-3 min-w-0 ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div>
            {title && <h3 className="text-base font-bold text-slate-900">{whole(title)}</h3>}
            {note && <p className="text-xs text-slate-600 mt-0.5">{whole(note)}</p>}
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
      {!when && <p className="text-xs text-amber-800 mb-2">Your role can view this, but not change it.</p>}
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
      <p className="text-xs text-slate-600">{label}</p>
      <p className={`text-lg font-bold tabular-nums mt-0.5 break-words ${tone}`}>{value}</p>
      {note && <p className="text-xs text-slate-600 mt-0.5">{whole(note)}</p>}
    </>
  );
  const cls = 'bg-white rounded-xl border border-slate-200 px-4 py-3 text-left min-w-0';
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} flex flex-col justify-start hover:border-blue-500 cursor-pointer`}>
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
        <span className="tabular-nums font-bold text-slate-900">{Math.floor(width)}%</span>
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
      {detail && <span className="block text-xs text-slate-600 mt-1">{whole(detail)}</span>}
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
  return <span className={`inline-block border text-xs font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${className}`}>{children}</span>;
}

export interface Column<T> {
  label: string;
  render: (row: T) => React.ReactNode;
  num?: boolean;
}

/** A number or name in a table that opens its own page. */
export function LinkBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="py-1 -my-1 text-left font-semibold text-blue-800 underline underline-offset-2 hover:text-blue-950 whitespace-nowrap cursor-pointer">
      {children}
    </button>
  );
}

/** Dates and numbers of records are not broken into two lines. */
const isShort = (content: React.ReactNode) => typeof content === 'string' && (content.length <= 16 || /^[A-Z0-9-]{1,20}$/.test(content));

/** The number of a record with its date below, never broken into two lines. */
export function RecordId({ id, date, children }: { id: string; date?: string; children?: React.ReactNode }) {
  return (
    <span className="whitespace-nowrap">
      <strong className="text-slate-900">{id}</strong>
      {date && <span className="block text-slate-600">{date}</span>}
      {children && <span className="block whitespace-normal text-slate-600">{whole(children)}</span>}
    </span>
  );
}

/** Long lists are drawn in steps, so that the page stays fast. */
const ROWS_PER_STEP = 50;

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
  const [limit, setLimit] = useState(ROWS_PER_STEP);
  if (rows.length === 0) return empty ? <p className="py-2 text-sm text-slate-700">{empty}</p> : null;
  return (
    <div className="relative overflow-x-auto">
      <table className="stack-table w-full text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
            {columns.map((c, i) => (
              <th key={i} scope="col" className={`py-2 px-2.5 ${c.num ? 'text-right' : ''}`}>
                {c.label}
              </th>
            ))}
            {onRowClick && <th className="w-6" aria-hidden="true" />}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.slice(0, limit).map((row, i) => (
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
              className={onRowClick ? 'relative hover:bg-blue-50/60 cursor-pointer' : 'hover:bg-slate-50/70'}
            >
              {columns.map((c, j) => {
                const content = c.render(row);
                return (
                  <td key={j} data-label={c.label} className={`py-2 px-2.5 align-top ${c.num ? 'text-right tabular-nums whitespace-nowrap' : isShort(content) ? 'whitespace-nowrap' : ''}`}>
                    <div className="min-w-0">{whole(content)}</div>
                  </td>
                );
              })}
              {onRowClick && (
                <td className="py-2 pr-2 align-top text-slate-500 max-sm:absolute max-sm:right-1 max-sm:top-2" aria-hidden="true">
                  <ChevronRight className="w-4 h-4" />
                </td>
              )}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot className="border-t border-slate-300 bg-slate-50 font-semibold">{footer}</tfoot>}
      </table>
      {rows.length > limit && (
        <div className="flex flex-wrap items-center justify-center gap-3 pt-3 text-xs text-slate-700">
          {limit} of {rows.length} shown
          <Btn onClick={() => setLimit(limit + ROWS_PER_STEP)}>Show more</Btn>
        </div>
      )}
    </div>
  );
}

export type FormValues = Record<string, string>;

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'time' | 'email' | 'password' | 'select' | 'textarea' | 'checkbox';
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
  submitTone = 'primary',
}: {
  fields: FieldDef[] | ((values: FormValues) => FieldDef[]);
  submitLabel: string;
  onSubmit: (values: FormValues) => { ok: boolean } | Promise<{ ok: boolean }>;
  disabledReason?: string;
  columns?: string;
  children?: (values: FormValues) => React.ReactNode;
  onCancel?: () => void;
  /** 'plain' when another button beside the form is the usual way. */
  submitTone?: 'primary' | 'plain';
}) {
  const uid = useId();
  const [touched, setTouched] = useState<FormValues>({});
  const [busy, setBusy] = useState(false);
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
      onSubmit={async (e) => {
        e.preventDefault();
        if (disabledReason || busy) return;
        let res = onSubmit(values);
        if (res instanceof Promise) {
          setBusy(true);
          try {
            res = await res;
          } finally {
            setBusy(false);
          }
        }
        if (res.ok) setTouched({});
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
              <label key={f.name} htmlFor={id} className="flex min-h-9 items-center gap-2 text-sm text-slate-800 self-end cursor-pointer">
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
                <input {...common} type={f.type || 'text'} step={f.type === 'number' ? 'any' : undefined} placeholder={f.placeholder} autoComplete={f.type === 'password' ? 'new-password' : undefined} />
              )}
              {f.hint && <p className="text-xs text-slate-600 mt-0.5">{f.hint}</p>}
            </div>
          );
        })}
      </div>
      {children?.(values)}
      <div className="form-actions flex flex-wrap items-center gap-2">
        <Btn type="submit" tone={submitTone} disabled={Boolean(disabledReason) || busy}>
          {submitLabel}
        </Btn>
        {onCancel && <Btn onClick={onCancel}>Cancel</Btn>}
        {disabledReason && <span className="text-xs text-amber-800">{disabledReason}</span>}
      </div>
    </form>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/** Drawn at the end of the page, so that the table or card it belongs to cannot cut it off or restyle it. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const el = box.current!;
    const openedFrom = document.activeElement as HTMLElement | null;
    const scroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // On a phone, focus in a field would open the keyboard over the dialog at once.
    const first = window.matchMedia('(pointer: coarse)').matches ? null : el.querySelector<HTMLElement>('.dialog-body :is(input, select, textarea, button):not([disabled])');
    (first || el).focus();

    const onKey = (e: KeyboardEvent) => {
      if ([...document.querySelectorAll('[role="dialog"]')].pop() !== el.parentElement) return;
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (!el.contains(document.activeElement) || document.activeElement === edge || document.activeElement === el) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
      }
    };
    // While the event is on its way down: the dialog itself stops it on the way up.
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = scroll;
      openedFrom?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      // React passes events on to the row, card or form that opened the dialog; they are not meant for it.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onSubmit={(e) => e.stopPropagation()}
    >
      <div ref={box} tabIndex={-1} className={`bg-white rounded-t-xl sm:rounded-xl shadow-xl w-full ${wide ? 'sm:max-w-4xl' : 'sm:max-w-lg'} max-h-[92dvh] flex flex-col outline-none`}>
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 shrink-0">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} className="inline-flex items-center justify-center min-w-9 min-h-9 -mr-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="dialog-body overflow-y-auto overscroll-contain px-5 pt-4 space-y-4 [&:not(:has(.form-actions))]:pb-5">{children}</div>
      </div>
    </div>,
    document.body
  );
}

/**
 * The changed fields of a long form. They stay while the user looks at other pages, until they are saved or undone.
 * Fields that nobody touched keep following the stored record, so saving never brings back an old value.
 */
export function useDraft<T extends object>(key: string, stored: T) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const changes = getDraft(key) as Partial<T> | undefined;
  return {
    value: { ...stored, ...changes } as T,
    dirty: changes !== undefined,
    change: (patch: Partial<T>) => {
      keepDraft(key, { ...(getDraft(key) as Partial<T> | undefined), ...patch });
      redraw();
    },
    clear: () => {
      keepDraft(key);
      redraw();
    },
  };
}

/** Stays in view at the bottom of a long form while it holds changes that are not saved. */
export function UnsavedBar({ text = 'Changes are not saved yet', undoLabel = 'Undo', onUndo, saveLabel = 'Save changes', onSave, children }: { text?: string; undoLabel?: string; onUndo: () => void; saveLabel?: string; onSave?: () => void; children?: React.ReactNode }) {
  return (
    <div className="unsaved-bar sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-900 px-4 py-3 text-white shadow-lg" role="status">
      <p className="text-sm font-semibold">{text}</p>
      {children}
      <div className="flex gap-2">
        <Btn onClick={onUndo}>{undoLabel}</Btn>
        <Btn type={onSave ? 'button' : 'submit'} tone="primary" className="border-blue-400" onClick={onSave}><Save className="w-4 h-4" /> {saveLabel}</Btn>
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
  ask = true,
  children,
}: {
  label: string;
  /** Shown instead of the label, which is then the button's accessible name. */
  icon?: React.ReactNode;
  title: string;
  onConfirm: (reason: string) => { ok: boolean };
  tone?: Tone;
  disabled?: boolean;
  /** Without a question for the reason it only asks whether to go on. */
  ask?: boolean;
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
            fields={ask ? [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }] : []}
            submitLabel="Confirm"
            onCancel={() => setOpen(false)}
            onSubmit={(v) => {
              const res = onConfirm(v.reason || '');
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
  if (rows.length === 0) return <p className="text-xs text-slate-600 py-4">{empty}</p>;
  const max = Math.max(1e-9, ...rows.flatMap((r) => r.bars.map((b) => Math.abs(b.value))));
  const legend = rows[0].bars.length > 1 ? rows[0].bars : [];
  return (
    <div className="space-y-2.5">
      {legend.length > 0 && (
        <div className="flex flex-wrap gap-3 text-xs text-slate-700">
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
                <span className="w-24 text-right tabular-nums text-xs text-slate-800">{format(b.value)}</span>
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
