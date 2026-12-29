import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatQty, TODAY_ISO } from '../data/initialErpData';
import { getCellKindStyle, getLatestBomForItem, roundByUom } from '../utils/lotEngine';

export function NewWorkOrderModal() {
  const { state, isNewOrderModalOpen, setIsNewOrderModalOpen, createWorkOrder } = useErp();

  const dialogRef = useRef<HTMLDivElement | null>(null);

  const producibleItems = useMemo(
    () => state.items.filter((it) => it.type === 'finished' || (it.type === 'part' && it.makeOrBuy === 'make')),
    [state.items]
  );

  const [customer, setCustomer] = useState('Deccan Precision Buyers');
  const [soRef, setSoRef] = useState('SO-2026-884');
  const [productCode, setProductCode] = useState(producibleItems[0]?.code || 'SKP-ITM-00001');
  const [requiredQty, setRequiredQty] = useState<number>(1000);
  const [machineId, setMachineId] = useState(state.machines[0]?.id || 'SKP-MJ-2026-01');
  const [shift, setShift] = useState('Shift A (06:00 - 14:00)');
  const [priority, setPriority] = useState<'High (Urgent)' | 'Normal' | 'Low'>('Normal');
  const [supervisor, setSupervisor] = useState('Kiran Parmar');

  const selectedItem = useMemo(
    () => producibleItems.find((p) => p.code === productCode) || producibleItems[0],
    [producibleItems, productCode]
  );

  useEffect(() => {
    if (!isNewOrderModalOpen) return;
    if (producibleItems.length > 0 && !producibleItems.some((p) => p.code === productCode)) {
      setProductCode(producibleItems[0].code);
    }
  }, [isNewOrderModalOpen, producibleItems, productCode]);

  // Focus trap & Escape-to-close
  useEffect(() => {
    if (!isNewOrderModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsNewOrderModalOpen(false);
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isNewOrderModalOpen, setIsNewOrderModalOpen]);

  const mrpPreview = useMemo(() => {
    if (!selectedItem) {
      return { lines: [], isReady: true, routingSteps: 0 };
    }
    const bom = getLatestBomForItem(selectedItem.code, state.boms, TODAY_ISO);
    const lines = (bom?.lines || []).map((line) => {
      const child = state.items.find((i) => i.code === line.childItemCode);
      const uom = child?.uom || 'pcs';
      const grossFactor = 1 + (line.scrapPct || 0) / 100;
      const needed = roundByUom((requiredQty || 0) * line.qtyPer * grossFactor, uom);
      const available = child ? Math.max(0, roundByUom(child.stockFree - (child.reservedStock || 0), uom)) : 0;
      const shortage = Math.max(0, roundByUom(needed - available, uom));
      return {
        code: line.childItemCode,
        name: child?.name || line.childItemCode,
        uom,
        needed,
        available,
        shortage,
      };
    });
    const routingSteps = (state.routings[selectedItem.code] || []).length;
    return {
      bomCode: bom?.bomCode || 'No BOM linked',
      lines,
      isReady: lines.every((l) => l.shortage <= 0),
      routingSteps,
    };
  }, [selectedItem, requiredQty, state.boms, state.items, state.routings]);

  if (!isNewOrderModalOpen || !selectedItem) return null;

  const qtyStep = selectedItem.uom === 'pcs' ? 1 : 'any';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = createWorkOrder({
      customer,
      soRef,
      productCode: selectedItem.code,
      requiredQty: Math.max(1, Number(requiredQty) || 1),
      machineId,
      shift,
      priority,
      supervisor,
    });
    if (res.ok) setIsNewOrderModalOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-wo-title"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-xl border border-slate-200 shadow-sm max-w-2xl w-full max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 id="new-wo-title" className="text-lg font-bold text-slate-900">
              Create Production Work Order ({state.selectedFy})
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Copies Item Routing Master & BOM parts, initializes tracked Free root lots, and checks MRP stock.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsNewOrderModalOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="nwo-cust" className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name
              </label>
              <input
                id="nwo-cust"
                type="text"
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
                required
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>

            <div>
              <label htmlFor="nwo-so" className="block text-xs font-semibold text-slate-700 mb-1">
                Sales Order Reference
              </label>
              <input
                id="nwo-so"
                type="text"
                value={soRef}
                onChange={(e) => setSoRef(e.target.value)}
                required
                className={`w-full rounded-lg border px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="nwo-item" className="block text-xs font-semibold text-slate-700 mb-1">
                Item from Item Master (BOM & Routing Linked)
              </label>
              <select
                id="nwo-item"
                value={selectedItem.code}
                onChange={(e) => setProductCode(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                {producibleItems.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code} — {p.name} ({p.uom})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="nwo-qty" className="block text-xs font-semibold text-slate-700 mb-1">
                Required Qty ({selectedItem.uom})
              </label>
              <input
                id="nwo-qty"
                type="number"
                min={selectedItem.uom === 'pcs' ? 1 : 0.001}
                step={qtyStep}
                value={requiredQty}
                onChange={(e) => setRequiredQty(Number(e.target.value))}
                required
                className={`w-full rounded-lg border px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
          </div>

          {/* Instant Multi-Line BOM MRP & Routing Preview */}
          <div
            className={`rounded-lg border p-3.5 text-xs space-y-2 ${
              mrpPreview.isReady
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span>
                BOM MRP Check ({mrpPreview.bomCode}) · Routing Steps Copied: {mrpPreview.routingSteps || 'Default'}
              </span>
              <span>
                {mrpPreview.isReady ? 'Ready for Production' : 'Material Pending (Shortage)'}
              </span>
            </div>
            {mrpPreview.lines.length === 0 ? (
              <p className="text-slate-600">No BOM child lines defined for {selectedItem.code}.</p>
            ) : (
              <div className="space-y-1">
                {mrpPreview.lines.slice(0, 5).map((l) => (
                  <div key={l.code} className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                    <span className="truncate">
                      {l.code} ({l.name})
                    </span>
                    <span>
                      Req {formatQty(l.needed, l.uom)} {l.uom} / Free {formatQty(l.available, l.uom)} {l.uom}
                      {l.shortage > 0 && (
                        <strong className="text-rose-700 ml-2">
                          (Short {formatQty(l.shortage, l.uom)})
                        </strong>
                      )}
                    </span>
                  </div>
                ))}
                {mrpPreview.lines.length > 5 && (
                  <p className="text-slate-600">+{mrpPreview.lines.length - 5} more BOM child lines</p>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="nwo-mach" className="block text-xs font-semibold text-slate-700 mb-1">
                Primary Machine
              </label>
              <select
                id="nwo-mach"
                value={machineId}
                onChange={(e) => setMachineId(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                {state.machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} — {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="nwo-shift" className="block text-xs font-semibold text-slate-700 mb-1">
                Shift
              </label>
              <select
                id="nwo-shift"
                value={shift}
                onChange={(e) => setShift(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                <option value="Shift A (06:00 - 14:00)">Shift A (06:00 - 14:00)</option>
                <option value="Shift B (14:00 - 22:00)">Shift B (14:00 - 22:00)</option>
                <option value="Shift C (22:00 - 06:00)">Shift C (22:00 - 06:00)</option>
              </select>
            </div>

            <div>
              <label htmlFor="nwo-prio" className="block text-xs font-semibold text-slate-700 mb-1">
                Priority
              </label>
              <select
                id="nwo-prio"
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as 'High (Urgent)' | 'Normal' | 'Low')
                }
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                <option value="High (Urgent)">High (Urgent)</option>
                <option value="Normal">Normal</option>
                <option value="Low">Low</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="nwo-sup" className="block text-xs font-semibold text-slate-700 mb-1">
              Approving Supervisor
            </label>
            <input
              id="nwo-sup"
              type="text"
              value={supervisor}
              onChange={(e) => setSupervisor(e.target.value)}
              required
              className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                'user'
              )}`}
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setIsNewOrderModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold cursor-pointer"
            >
              Generate Work Order
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
