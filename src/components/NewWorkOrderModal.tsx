import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatNum, PRODUCTS_MASTER } from '../data/initialErpData';

export function NewWorkOrderModal() {
  const { state, isNewOrderModalOpen, setIsNewOrderModalOpen, createWorkOrder } = useErp();

  const [customer, setCustomer] = useState('Saurashtra Agro Foods Pvt Ltd');
  const [soRef, setSoRef] = useState('SO-2026-884');
  const [productCode, setProductCode] = useState(PRODUCTS_MASTER[0].code);
  const [requiredQty, setRequiredQty] = useState<number>(10000);
  const [machineId, setMachineId] = useState(state.machines[0]?.id || 'SKP-MJ-2026-01');
  const [shift, setShift] = useState('Shift A (06:00 - 14:00)');
  const [priority, setPriority] = useState<'High (Urgent)' | 'Normal' | 'Low'>('Normal');
  const [supervisor, setSupervisor] = useState(
    'Kiran Parmar · Verify 5-ply bursting strength & print register'
  );

  const mrpPreview = useMemo(() => {
    const prod = PRODUCTS_MASTER.find((p) => p.code === productCode) || PRODUCTS_MASTER[0];
    const rm = state.rawMaterials.find((r) => r.code === prod.rmCode);
    const neededKg = Number(((requiredQty || 0) * prod.stdMatKgPerUnit).toFixed(1));
    const availableKg = rm ? rm.stockKg : 0;
    const shortageKg = Math.max(0, Number((neededKg - availableKg).toFixed(1)));
    return {
      prod,
      rmName: rm ? rm.name : prod.rmCode,
      neededKg,
      availableKg,
      shortageKg,
      isReady: shortageKg === 0,
    };
  }, [productCode, requiredQty, state.rawMaterials]);

  if (!isNewOrderModalOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createWorkOrder({
      customer,
      soRef,
      productCode,
      requiredQty: Math.max(100, Number(requiredQty) || 1000),
      machineId,
      shift,
      priority,
      supervisor,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-wo-title"
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 id="new-wo-title" className="text-lg font-bold text-slate-900">
              Create Production Work Order
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Automatically assigns batch ID, checks raw material stock (MRP), and sets up the 10-stage workflow.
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name
              </label>
              <input
                type="text"
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Sales Order Reference
              </label>
              <input
                type="text"
                value={soRef}
                onChange={(e) => setSoRef(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Product (BOM Linked)
              </label>
              <select
                value={productCode}
                onChange={(e) => setProductCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {PRODUCTS_MASTER.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Required Qty (pcs)
              </label>
              <input
                type="number"
                min={100}
                step={100}
                value={requiredQty}
                onChange={(e) => setRequiredQty(Number(e.target.value))}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Instant MRP Check Preview */}
          <div
            className={`rounded-lg border p-3.5 text-xs sm:text-sm ${
              mrpPreview.isReady
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span>Live MRP Material Check: {mrpPreview.rmName}</span>
              <span>
                {mrpPreview.isReady ? 'Ready for Production' : 'Material Pending (Shortage)'}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-xs tabular-nums">
              <span>
                BOM Required: <strong>{formatNum(mrpPreview.neededKg)} kg</strong>
              </span>
              <span>
                Warehouse Stock: <strong>{formatNum(mrpPreview.availableKg)} kg</strong>
              </span>
              {mrpPreview.shortageKg > 0 && (
                <span className="text-rose-700 font-semibold">
                  Shortfall: {formatNum(mrpPreview.shortageKg)} kg
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Assigned Machine
              </label>
              <select
                value={machineId}
                onChange={(e) => setMachineId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {state.machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} — {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Shift A (06:00 - 14:00)">Shift A (06:00 - 14:00)</option>
                <option value="Shift B (14:00 - 22:00)">Shift B (14:00 - 22:00)</option>
                <option value="Shift C (22:00 - 06:00)">Shift C (22:00 - 06:00)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as 'High (Urgent)' | 'Normal' | 'Low')
                }
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="High (Urgent)">High (Urgent)</option>
                <option value="Normal">Normal</option>
                <option value="Low">Low</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Supervisor & Production Instructions
            </label>
            <input
              type="text"
              value={supervisor}
              onChange={(e) => setSupervisor(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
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
