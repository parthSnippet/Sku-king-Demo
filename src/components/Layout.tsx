import React, { useState } from 'react';
import {
  CheckCircle2,
  Factory,
  Info,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  Plus,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  Workflow,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { ErpTab, UserRole } from '../types/erp';

const NAV_ITEMS: Array<{
  id: ErpTab;
  label: string;
  hint: string;
  roles: UserRole[];
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'dashboard',
    label: 'Production Control',
    hint: 'Live orders, KPIs & floor status',
    roles: ['Admin', 'Supervisor', 'Operator'],
    icon: LayoutDashboard,
  },
  {
    id: 'mes',
    label: '10-Stage MES & MRP',
    hint: 'Material check & stage runs',
    roles: ['Admin', 'Supervisor', 'Operator'],
    icon: Workflow,
  },
  {
    id: 'materials',
    label: 'Materials & Wastage',
    hint: 'Consumption, stock & scrap',
    roles: ['Admin', 'Supervisor'],
    icon: PackageCheck,
  },
  {
    id: 'machines-costing',
    label: 'Machines & Costing',
    hint: 'Floor machines & FY profit',
    roles: ['Admin', 'Supervisor'],
    icon: Factory,
  },
  {
    id: 'access',
    label: 'User Access',
    hint: 'Staff logins & permissions',
    roles: ['Admin'],
    icon: ShieldCheck,
  },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const {
    state,
    activeTab,
    setActiveTab,
    setSelectedFy,
    setIsNewOrderModalOpen,
    toasts,
    dismissToast,
    resetErpData,
    lastSavedAt,
  } = useErp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const role: UserRole = user?.role || 'Operator';
  const visibleNavItems = NAV_ITEMS.filter((item) => item.roles.includes(role));
  const currentNav = visibleNavItems.find((item) => item.id === activeTab) || visibleNavItems[0];
  const canCreateWorkOrder = role === 'Admin' || role === 'Supervisor';

  const handleNavClick = (tab: ErpTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const handleConfirmReset = () => {
    resetErpData();
    setConfirmReset(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-slate-900 text-slate-100 flex flex-col justify-between border-r border-slate-800 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:w-64 shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-5 space-y-6 overflow-y-auto">
          {/* Brand Header */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-sm shrink-0">
                SKP
              </div>
              <div className="min-w-0">
                <p className="text-base font-bold tracking-tight text-white truncate">
                  Sky King Packing
                </p>
                <p className="text-xs text-slate-400 truncate">Shapar, Rajkot · Gujarat</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Primary Navigation */}
          <nav aria-label="ERP Sections" className="space-y-1.5">
            <p className="px-3 text-xs font-medium text-slate-400 mb-2">Workspace Modules</p>
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      isActive ? 'text-white' : 'text-slate-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-tight truncate">{item.label}</p>
                    <p
                      className={`text-xs mt-0.5 leading-snug truncate ${
                        isActive ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {item.hint}
                    </p>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Financial Year Quick Switcher (Mobile convenience) */}
          <div className="sm:hidden pt-4 border-t border-slate-800 space-y-2">
            <label htmlFor="mobile-fy-select" className="block text-xs font-medium text-slate-400">
              Financial Year
            </label>
            <select
              id="mobile-fy-select"
              value={state.selectedFy}
              onChange={(e) => setSelectedFy(e.target.value)}
              className="w-full rounded-lg bg-slate-800 border border-slate-700 text-white text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="FY 2026-27">FY 2026-27</option>
              <option value="FY 2025-26">FY 2025-26</option>
              <option value="FY 2024-25">FY 2024-25</option>
            </select>
          </div>
        </div>

        {/* Sidebar Footer: Active Signed-in User, Sign Out, Browser Storage & Reset */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/40 space-y-3 text-xs">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-slate-100 truncate">{user?.displayName}</p>
              <span className="font-mono text-[11px] text-amber-300 shrink-0">{user?.role}</span>
            </div>
            <p className="text-slate-400 font-mono truncate">
              @{user?.username} · {user?.shift}
            </p>
            <p className="text-slate-400">
              Saved in browser · <span className="font-mono text-slate-300">{lastSavedAt}</span>
            </p>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={logout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>

            {role === 'Admin' &&
              (!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-800 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Demo Data</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmReset}
                    className="flex-1 px-2.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="px-2.5 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ))}
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, FY + 1 Primary CTA on right */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="hidden sm:inline font-medium text-slate-500 whitespace-nowrap">
                  Sky King Packing
                </span>
                <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                  /
                </span>
                <h1 className="font-bold text-slate-900 truncate">{currentNav.label}</h1>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden sm:flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-1.5 bg-slate-50">
                <label htmlFor="header-fy-select" className="text-xs font-medium text-slate-500">
                  FY
                </label>
                <select
                  id="header-fy-select"
                  value={state.selectedFy}
                  onChange={(e) => setSelectedFy(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-900 focus:outline-none cursor-pointer"
                >
                  <option value="FY 2026-27">FY 2026-27</option>
                  <option value="FY 2025-26">FY 2025-26</option>
                  <option value="FY 2024-25">FY 2024-25</option>
                </select>
              </div>

              {canCreateWorkOrder && (
                <button
                  type="button"
                  onClick={() => setIsNewOrderModalOpen(true)}
                  className="inline-flex items-center gap-1.5 bg-blue-700 hover:bg-blue-800 active:bg-blue-900 text-white text-xs sm:text-sm font-semibold px-3.5 sm:px-4 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Work Order</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>

        {/* Clean Footer */}
        <footer className="border-t border-slate-200 bg-white mt-auto">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <p>
              <span className="font-semibold text-slate-800">Sky King Packing</span> · Shapar Industrial Area, Rajkot, Gujarat
            </p>
            <p className="font-mono tabular-nums">
              Parth Javiya · +91 7600738033 · Signed in as {user?.displayName} ({user?.role})
            </p>
          </div>
        </footer>
      </div>

      {/* Toast Notification Stack */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0 pointer-events-none"
      >
        {toasts.map((toast) => {
          const styleMap = {
            success: 'bg-emerald-950 text-emerald-50 border-emerald-800',
            warn: 'bg-amber-950 text-amber-50 border-amber-800',
            info: 'bg-slate-900 text-slate-50 border-slate-700',
          };
          const Icon =
            toast.type === 'success'
              ? CheckCircle2
              : toast.type === 'warn'
              ? TriangleAlert
              : Info;
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto border rounded-xl px-4 py-3 text-xs sm:text-sm shadow-lg flex items-start gap-2.5 ${styleMap[toast.type]}`}
            >
              <Icon className="w-4 h-4 mt-0.5 shrink-0" />
              <p className="flex-1 leading-snug">{toast.message}</p>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
