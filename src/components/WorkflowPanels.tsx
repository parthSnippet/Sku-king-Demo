import React, { useMemo, useState } from 'react';
import { ArrowRight, CalendarClock, Check, CircleCheckBig, Flame } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY } from '../data/initialErpData';
import { CustomerOrder } from '../types/erp';
import { isAdminRole } from '../utils/permissions';
import { getOrderTodos, getStepIndex, getTodos, stepOf, targetFor, Todo, WORKFLOW } from '../utils/workflow';
import { Btn, Card, whole } from './ui';

function Urgency({ todo }: { todo: Todo }) {
  return (
    <>
      {todo.lateDays ? (
        <span className="inline-flex items-center gap-1 font-semibold text-rose-700"><CalendarClock className="w-3.5 h-3.5" /> {todo.lateDays} {todo.lateDays === 1 ? 'day' : 'days'} late</span>
      ) : null}
      {todo.urgent && <span className="inline-flex items-center gap-1 font-semibold text-amber-800"><Flame className="w-3.5 h-3.5" /> Urgent</span>}
    </>
  );
}

const FIRST = 5;

/** What the signed-in person can do now, across all orders. Each line opens the place where it is done. */
export function TodoList() {
  const { user } = useAuth();
  const { state, show } = useErp();
  const role = user?.role || 'Operator';
  const todos = useMemo(() => getTodos(state, role), [state, role]);
  const [all, setAll] = useState(false);

  return (
    <Card
      title={todos.length > 0 ? `What to do next (${todos.length})` : 'What to do next'}
      note={todos.length > 0 ? 'Late and urgent work comes first. Select a line to open the right page.' : undefined}
    >
      {todos.length === 0 ? (
        <p className="flex items-center gap-2 py-3 text-sm text-slate-700"><CircleCheckBig className="w-5 h-5 text-emerald-700" /> Nothing is waiting for you. New work appears here by itself.</p>
      ) : (
        <ul className="divide-y divide-slate-200 -mx-2">
          {(all ? todos : todos.slice(0, FIRST)).map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => show(t.target)} className="group w-full text-left px-2 py-2.5 rounded-lg grid grid-cols-1 md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_12.5rem] gap-x-6 gap-y-1.5 md:items-center hover:bg-blue-50/60 cursor-pointer">
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-900">{t.title}</span>
                  <span className="block text-xs text-slate-700">{whole(t.why)}</span>
                </span>
                <span className="min-w-0 text-xs text-slate-700">
                  {t.orderId && <span className="block"><strong className="text-slate-900">{t.orderId}</strong> {t.customerName}</span>}
                  <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                    {t.due && <span className="whitespace-nowrap">Due {formatDateDDMMMYYYY(t.due)}</span>}
                    <Urgency todo={t} />
                    {isAdminRole(role) && <span className="text-slate-600">For: {t.who}</span>}
                  </span>
                </span>
                <span className="inline-flex min-h-9 w-fit md:w-full items-center md:justify-between gap-1.5 whitespace-nowrap rounded-lg border border-blue-700 px-3 text-xs font-semibold text-blue-800 group-hover:bg-blue-700 group-hover:text-white">
                  {t.button} <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {todos.length > FIRST && <Btn onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${todos.length}`}</Btn>}
    </Card>
  );
}

/** How many orders stand in each step. A step opens its orders. */
export function WorkflowStrip() {
  const { state, openOrderList } = useErp();
  const count = (statuses: string[]) => state.customerOrders.filter((o) => statuses.includes(o.status)).length;
  return (
    <Card
      title="Production pipeline"
      note="Orders in each step. Select a step to see them."
      action={
        <div className="flex gap-2">
          <Btn onClick={() => openOrderList(['Closed'])}>Closed {count(['Closed'])}</Btn>
          <Btn onClick={() => openOrderList(['Cancelled'])}>Cancelled {count(['Cancelled'])}</Btn>
        </div>
      }
    >
      <ol className="grid grid-cols-2 sm:grid-cols-5 xl:grid-cols-10 gap-2">
        {WORKFLOW.map((s, i) => {
          const n = count(s.statuses);
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => openOrderList(s.statuses)}
                className={`w-full h-full flex flex-col justify-start text-left rounded-lg border px-3 py-2 cursor-pointer hover:border-blue-600 ${n > 0 ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white'}`}
              >
                <span className={`block text-xl font-bold tabular-nums ${n > 0 ? 'text-blue-800' : 'text-slate-500'}`}>{n}</span>
                <span className="block text-xs text-slate-700"><span className="xl:hidden">{i + 1}. </span>{s.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Where one order stands, and the next thing to do on it. A step in `actions` is done right here, the others open their place. */
export function OrderNextStep({ order, onOpen, actions = {} }: { order: CustomerOrder; onOpen: (section: string, step?: string) => void; actions?: Record<string, React.ReactNode> }) {
  const { user } = useAuth();
  const { state, show } = useErp();
  const role = user?.role || 'Operator';
  const [next, ...others] = useMemo(() => getOrderTodos(state, order), [state, order]);
  const at = getStepIndex(order.status);
  if (order.status === 'Cancelled') return null;

  const open = (t: Todo) => {
    const target = targetFor(t, role);
    if (!target) return undefined;
    return () => (target.tab === 'orders' ? onOpen(target.section || 'overview', target.step) : show(target));
  };
  const openNext = next && open(next);
  const nextAction = openNext && actions[stepOf(next)];

  return (
    <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3" aria-label="Progress and next step">
      <div>
        <p className="xl:hidden text-xs font-semibold text-slate-700 mb-1.5">{at < WORKFLOW.length ? `Step ${at + 1} of ${WORKFLOW.length}: ${WORKFLOW[at].label}` : `All ${WORKFLOW.length} steps are done`}</p>
        <ol className="flex gap-1 xl:gap-1.5">
          {WORKFLOW.map((s, i) => (
            <li key={s.id} className="flex-1 min-w-0" aria-current={i === at ? 'step' : undefined}>
              <span className={`block h-1.5 rounded-full ${i < at ? 'bg-emerald-600' : i === at ? 'bg-blue-700' : 'bg-slate-200'}`} />
              <span className={`max-xl:sr-only flex items-start gap-1 mt-1 text-xs leading-tight ${i < at ? 'text-emerald-800' : i === at ? 'font-bold text-blue-800' : 'text-slate-600'}`}>
                {i < at && <Check className="w-3 h-3 mt-0.5 shrink-0" aria-label="Done:" />}
                {s.label}
              </span>
            </li>
          ))}
        </ol>
      </div>

      {next ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-72">
            <p className="text-base font-bold text-slate-900">Next: {next.title}</p>
            <p className="text-sm text-slate-700">{whole(next.why)} <span className="whitespace-nowrap text-slate-600">Done by: {next.who}.</span></p>
          </div>
          {nextAction ? (
            nextAction
          ) : openNext ? (
            <Btn tone="primary" className="px-4 sm:text-sm" onClick={openNext}>{next.button} <ArrowRight className="w-4 h-4" /></Btn>
          ) : (
            <span className="text-xs text-slate-600">Your role cannot do this step.</span>
          )}
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-slate-700"><CircleCheckBig className="w-5 h-5 text-emerald-700" /> {order.status === 'Closed' ? 'This order is finished and closed.' : 'Nothing is open on this order now.'}</p>
      )}

      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 pt-2.5 text-xs text-slate-700">
          <span>Can be done at the same time:</span>
          {others.map((t) => {
            const go = open(t);
            return go ? (
              <button key={t.id} type="button" onClick={go} className="py-1 font-semibold text-blue-800 underline underline-offset-2 hover:text-blue-950 cursor-pointer">{t.title}</button>
            ) : (
              <span key={t.id}>{t.title} ({t.who})</span>
            );
          })}
        </div>
      )}
    </section>
  );
}
