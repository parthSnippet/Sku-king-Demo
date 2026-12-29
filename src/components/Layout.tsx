import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Calculator,
  CheckCircle2,
  CircleHelp,
  ClipboardList,
  Factory,
  HardDriveDownload,
  Info,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  TriangleAlert,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatQty } from '../data/initialErpData';
import { ErpTab, ToastMessage } from '../types/erp';
import { BackupDialog } from './BackupDialog';
import { HelpGuide } from './HelpGuide';
import { whole } from './ui';

interface NavItem {
  id: ErpTab;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}

/** In the order of the work: order, material, production, then setup and control. */
const NAV: Array<{ title?: string; items: NavItem[] }> = [
  { items: [{ id: 'dashboard', label: 'Dashboard', hint: 'What to do next, and all figures', icon: LayoutDashboard }] },
  {
    title: 'Orders',
    items: [
      { id: 'orders', label: 'Customer Orders', hint: 'Customers, orders, delivery and payment', icon: ClipboardList },
      { id: 'estimation', label: 'Cost Estimation', hint: 'Plan and cost of an order, and its approval', icon: Calculator },
    ],
  },
  {
    title: 'Material',
    items: [
      { id: 'procurement', label: 'Purchases', hint: 'Requests, purchase orders, receipts and suppliers', icon: ShoppingCart },
      { id: 'materials', label: 'Stock & Wastage', hint: 'What is in the store, every movement, and wastage', icon: PackageCheck },
    ],
  },
  {
    title: 'Production',
    items: [
      { id: 'mes', label: 'Work Orders & WIP', hint: 'Where every batch is, operation by operation', icon: Workflow },
      { id: 'workforce', label: 'Employees', hint: 'Staff and their working hours', icon: Users },
      { id: 'machines-costing', label: 'Machines & Costing', hint: 'Machines, maintenance, and the profit of the year', icon: Factory },
    ],
  },
  {
    title: 'Setup and control',
    items: [
      { id: 'products', label: 'Products & Setup', hint: 'Products, their material lists and operations', icon: Layers },
      { id: 'reports', label: 'Reports & Audit', hint: 'Reports to download, and the activity log', icon: BarChart3 },
      { id: 'access', label: 'User Access', hint: 'Logins and roles of the staff', icon: ShieldCheck },
    ],
  },
];

export const pageLabel = (id: ErpTab) => NAV.flatMap((g) => g.items).find((i) => i.id === id)?.label || id;

const YEARS = ['FY 2026-27', 'FY 2025-26', 'FY 2024-25'];

const TOAST_LOOK: Record<ToastMessage['type'], { box: string; Icon: typeof Info }> = {
  success: { box: 'bg-emerald-950 text-emerald-50 border-emerald-800', Icon: CheckCircle2 },
  warn: { box: 'bg-amber-950 text-amber-50 border-amber-800', Icon: TriangleAlert },
  error: { box: 'bg-rose-950 text-rose-50 border-rose-700', Icon: TriangleAlert },
  info: { box: 'bg-slate-900 text-slate-50 border-slate-700', Icon: Info },
};

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { state, view, show, canOpen, can, setSelectedFy, toasts, dismissToast, reconciliationAudit, lastSavedAt } = useErp();

  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<'help' | 'backup' | null>(null);

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => canOpen(i.id)) })).filter((g) => g.items.length > 0);
  const current = groups.flatMap((g) => g.items).find((i) => i.id === view.tab)!;
  const initials = (user?.displayName || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  useEffect(() => {
    document.title = `${view.id && view.tab !== 'mes' ? `${view.id} - ` : ''}${current.label} - Sky King Packing`;
  }, [view.id, view.tab, current.label]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const signOut = () => {
    // The next person starts at the dashboard, not at the last page of this one.
    window.history.replaceState(null, '', window.location.pathname);
    logout();
  };

  const yearSelect = (id: string, className: string) => (
    <select id={id} value={state.selectedFy} onChange={(e) => setSelectedFy(e.target.value)} className={className}>
      {YEARS.map((y) => <option key={y}>{y}</option>)}
    </select>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:z-[70] focus:top-2 focus:left-2 focus:bg-white focus:px-4 focus:py-2 focus:rounded-lg">
        Skip the menu
      </a>

      {menuOpen && <div className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-slate-900 text-slate-100 flex flex-col transition-[translate,visibility] duration-200 lg:visible lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:w-60 shrink-0 ${
          menuOpen ? 'translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        <div className="flex items-center gap-3 px-4 h-16 shrink-0 border-b border-slate-800">
          <div className="w-9 h-9 rounded-lg bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-xs shrink-0" aria-hidden="true">SKP</div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-white truncate">Sky King Packing</p>
            <p className="text-xs text-slate-400 truncate">Shapar, Rajkot · Gujarat</p>
          </div>
          <button type="button" onClick={() => setMenuOpen(false)} className="lg:hidden p-2 -mr-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer" aria-label="Close navigation menu">
            <X className="w-5 h-5 mx-auto" />
          </button>
        </div>

        <nav aria-label="Pages" className="flex-1 min-h-0 overflow-y-auto px-3 py-3 low:py-1 space-y-2.5 low:space-y-0.5 [scrollbar-width:thin] [scrollbar-color:var(--color-slate-600)_transparent]">
          {groups.map((g) => (
            <div key={g.title || 'start'}>
              {g.title && <p className="px-3 mb-0.5 low:mb-0 text-xs text-slate-400">{g.title}</p>}
              {g.items.map(({ id, label, hint, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  title={hint}
                  aria-current={view.tab === id ? 'page' : undefined}
                  onClick={() => {
                    show({ tab: id });
                    setMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 low:py-1 rounded-lg flex items-center gap-3 text-sm font-semibold cursor-pointer ${
                    view.tab === id ? 'bg-blue-700 text-white' : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${view.tab === id ? 'text-white' : 'text-slate-400'}`} />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-slate-800 bg-slate-950/40 p-3 low:py-1.5 space-y-2 low:space-y-1">
          <div className="sm:hidden">
            <label htmlFor="mobile-fy-select" className="block px-1 mb-1 text-xs text-slate-300">Financial year</label>
            {yearSelect('mobile-fy-select', 'w-full rounded-lg bg-slate-800 border border-slate-600 text-white px-3 py-2')}
          </div>
          {can('view_reports') && (
            <button
              type="button"
              onClick={() => { setMenuOpen(false); setDialog('backup'); }}
              className="w-full text-left px-3 py-2 low:py-1 rounded-lg flex items-center gap-3 text-sm font-semibold text-slate-200 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <HardDriveDownload className="w-4 h-4 shrink-0 text-slate-400" />
              Backup & data
            </button>
          )}
          <div className="flex items-center gap-2.5 px-1">
            <span className="w-8 h-8 rounded-full bg-slate-700 text-white text-xs font-bold flex items-center justify-center shrink-0" aria-hidden="true">{initials}</span>
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-semibold text-white line-clamp-2 break-words">{user?.displayName}</p>
              <p className="text-slate-300" title={`@${user?.username} · ${user?.shift}`}>{user?.role}</p>
            </div>
            <button type="button" onClick={signOut} className="inline-flex items-center gap-1.5 px-2 py-2 rounded-lg text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white cursor-pointer whitespace-nowrap">
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
          <p className="px-1 text-xs text-slate-400">Saved in browser · {lastSavedAt}</p>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 min-[85rem]:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                className="lg:hidden inline-flex items-center gap-2 px-2 py-2 -ml-2 rounded-lg text-sm font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                aria-label="Open navigation menu"
                aria-expanded={menuOpen}
              >
                <Menu className="w-5 h-5" /> Menu
              </button>
              <h1 className="font-bold text-slate-900 truncate">
                {current.label}
                {view.tab === 'orders' && view.id && <span className="hidden sm:inline text-slate-600 font-semibold"> / {view.id}</span>}
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="hidden sm:flex items-center gap-2">
                <label htmlFor="header-fy-select" className="text-xs text-slate-600">Financial year</label>
                {yearSelect('header-fy-select', 'min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 cursor-pointer')}
              </div>
              <button type="button" onClick={() => setDialog('help')} className="inline-flex min-h-9 items-center gap-1.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer">
                <CircleHelp className="w-4 h-4" /> Help
              </button>
            </div>
          </div>
        </header>

        {/* The quantities of a lot must always add up. If they do not, everybody has to see it. */}
        {!reconciliationAudit.allValid && (
          <div role="alert" className="bg-rose-700 text-white px-4 sm:px-6 min-[85rem]:px-8 py-3">
            <div className="max-w-[1440px] mx-auto flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1 text-sm">
                <p className="font-bold">Lot alert: the quantities of these lots do not add up to what was started. Check them before you continue.</p>
                <ul className="list-disc pl-5 text-xs space-y-0.5">
                  {reconciliationAudit.violations.map((v) => (
                    <li key={v.rootLotId}>
                      Lot {v.rootLotId} ({v.woNo}, {v.itemCode}): {formatQty(v.accountedTotal, v.uom)} {v.uom} found, {formatQty(v.originalQty, v.uom)} {v.uom} started (difference {v.diff})
                      {v.rule1Violation ? `. ${v.rule1Violation}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        <main id="main" tabIndex={-1} className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 min-[85rem]:px-8 py-5 outline-none">
          {children}
        </main>

        <footer className="border-t border-slate-200 bg-white mt-auto">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 min-[85rem]:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-center text-xs text-slate-600">
            <p><span className="font-semibold text-slate-800">Sky King Packing</span> · Shapar Industrial Area, Rajkot, Gujarat</p>
            <p className="tabular-nums">Parth Javiya · +91 7600738033 · Signed in as {user?.displayName} ({user?.role})</p>
          </div>
        </footer>
      </div>

      {dialog === 'help' && <HelpGuide onClose={() => setDialog(null)} />}
      {dialog === 'backup' && <BackupDialog onClose={() => setDialog(null)} />}

      {/* On a phone below the page header, otherwise at the bottom. index.css moves it out of the way of dialogs and of the Save bar. */}
      <div aria-live="polite" className="messages fixed z-[35] top-16 sm:top-auto sm:bottom-4 inset-x-3 sm:left-auto sm:right-4 sm:w-96 flex flex-col gap-2 pointer-events-none">
        {toasts.map((toast) => {
          const { box, Icon } = TOAST_LOOK[toast.type];
          return (
            <div key={toast.id} className={`pointer-events-auto border rounded-xl px-4 py-3 text-sm shadow-lg flex items-start gap-2.5 ${box}`}>
              <Icon className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0 leading-snug">
                <p>{whole(toast.message)}</p>
                {toast.next && !toast.next.open && <p className="mt-1 font-semibold">Next: {toast.next.title} ({toast.next.who})</p>}
                {toast.next?.open && (
                  <button
                    type="button"
                    onClick={() => { dismissToast(toast.id); toast.next?.open?.(); }}
                    className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white px-3 py-1 text-left text-xs font-semibold text-slate-900 hover:bg-slate-200 cursor-pointer"
                  >
                    Next: {toast.next.title} <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </div>
              <button type="button" onClick={() => dismissToast(toast.id)} className="p-1 -m-1 min-h-0 opacity-80 hover:opacity-100 cursor-pointer" aria-label="Dismiss notification">
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
