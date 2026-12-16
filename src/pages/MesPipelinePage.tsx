import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, Clock, MinusCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatNum, getStatusStyle, PRODUCTS_MASTER } from '../data/initialErpData';

export function MesPipelinePage() {
  const { user } = useAuth();
  const { state, setSelectedWoId, logStageRun, setActiveTab } = useErp();
  const canManageMaterials = user?.role === 'Admin' || user?.role === 'Supervisor';

  const wo = useMemo(
    () =>
      state.workOrders.find((w) => w.woNumber === state.selectedWoId) || state.workOrders[0],
    [state.workOrders, state.selectedWoId]
  );

  const prod = useMemo(
    () => PRODUCTS_MASTER.find((p) => p.code === wo?.productCode) || PRODUCTS_MASTER[0],
    [wo]
  );

  const rm = useMemo(
    () => state.rawMaterials.find((r) => r.code === prod.rmCode) || state.rawMaterials[0],
    [state.rawMaterials, prod]
  );

  const defaultStageId = useMemo(() => {
    if (!wo) return 1;
    const current = wo.stages[wo.currentStageIndex];
    if (current && current.applicable) return current.id;
    return prod.activeStages[0] || 1;
  }, [wo, prod]);

  const [selectedStageId, setSelectedStageId] = useState<number>(defaultStageId);
  const [inQty, setInQty] = useState<number>(0);
  const [outQty, setOutQty] = useState<number>(0);
  const [rejQty, setRejQty] = useState<number>(0);
  const [wasteQty, setWasteQty] = useState<number>(0);
  const [machineId, setMachineId] = useState<string>(wo?.machineId || 'SKP-MJ-2026-01');
  const [operator, setOperator] = useState<string>(wo?.operator || 'Ramesh Patel');
  const [shift, setShift] = useState<string>(wo?.shift || 'Shift A (06:00 - 14:00)');
  const [durationHrs, setDurationHrs] = useState<number>(4.0);
  const [downtimeMins, setDowntimeMins] = useState<number>(15);
  const [remarks, setRemarks] = useState<string>('');
  const [qcApproved, setQcApproved] = useState<boolean>(true);

  useEffect(() => {
    setSelectedStageId(defaultStageId);
  }, [wo?.woNumber, defaultStageId]);

  useEffect(() => {
    if (!wo) return;
    const st = wo.stages.find((s) => s.id === selectedStageId);
    if (!st) return;

    const suggestedIn =
      st.inQty > 0 ? st.inQty : Math.max(100, wo.requiredQty - wo.completedQty);
    const suggestedOut = st.outQty > 0 ? st.outQty : Math.round(suggestedIn * 0.97);
    setInQty(suggestedIn);
    setOutQty(suggestedOut);
    setRejQty(st.rejQty || 0);
    setWasteQty(st.wasteQty || 0);
    setMachineId(wo.machineId);
    setOperator(wo.operator);
    setShift(wo.shift);
    setRemarks(st.remarks || '');
  }, [wo, selectedStageId]);

  if (!wo) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center">
        <p className="text-sm text-slate-600">No work orders available yet.</p>
      </div>
    );
  }

  const bomReqKg = Number((wo.requiredQty * prod.stdMatKgPerUnit).toFixed(1));
  const shortageKg = Math.max(0, Number((bomReqKg - rm.stockKg).toFixed(1)));
  const activeStageObj = wo.stages.find((s) => s.id === selectedStageId) || wo.stages[0];
  const liveWastagePct = inQty > 0 ? ((wasteQty / inQty) * 100).toFixed(2) : '0.00';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    logStageRun({
      woNumber: wo.woNumber,
      stageId: selectedStageId,
      inQty: Number(inQty) || 0,
      outQty: Number(outQty) || 0,
      rejQty: Number(rejQty) || 0,
      wasteQty: Number(wasteQty) || 0,
      machineId,
      operator,
      shift,
      durationHrs: Number(durationHrs) || 1,
      downtimeMins: Number(downtimeMins) || 0,
      remarks,
      qcApproved,
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Active Order Selector */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              MRP Check & 10-Stage Production Execution
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Verify Bill of Materials stock, click any stage below to inspect or log output, and advance finished units automatically.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <label htmlFor="mes-wo-select" className="text-xs font-semibold text-slate-600">
              Active Work Order
            </label>
            <select
              id="mes-wo-select"
              value={wo.woNumber}
              onChange={(e) => setSelectedWoId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {state.workOrders.map((w) => (
                <option key={w.woNumber} value={w.woNumber}>
                  {w.woNumber} · {w.status}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 3-Column Order & MRP Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold text-blue-700">{wo.woNumber}</span>
              <span
                className={`border text-xs font-semibold px-2 py-0.5 rounded-md ${getStatusStyle(
                  wo.status
                )}`}
              >
                {wo.status}
              </span>
            </div>
            <p className="text-sm font-bold text-slate-900">{prod.name}</p>
            <p className="text-xs text-slate-600">
              {wo.customer} · <span className="font-mono">{wo.soRef}</span>
            </p>
            <p className="text-xs text-slate-500 font-mono">
              BOM: {prod.bomCode} · Batch: {wo.batchNumber}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">
                MRP Material Availability
              </span>
              {canManageMaterials && (
                <button
                  type="button"
                  onClick={() => setActiveTab('materials')}
                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  Manage Stock
                </button>
              )}
            </div>
            <p className="text-sm font-bold text-slate-900">
              {rm.name} ({rm.code})
            </p>
            <div className="text-xs text-slate-700 tabular-nums space-y-0.5">
              <p>
                BOM Needed: <strong>{formatNum(bomReqKg)} kg</strong> ({prod.stdMatKgPerUnit} kg/unit)
              </p>
              <p>
                Available Stock: <strong>{formatNum(rm.stockKg)} kg</strong> ({rm.warehouse})
              </p>
              <p
                className={
                  shortageKg > 0 ? 'text-rose-700 font-semibold' : 'text-emerald-700 font-semibold'
                }
              >
                {shortageKg > 0
                  ? `Shortage: ${formatNum(shortageKg)} kg (Purchase Requisition Needed)`
                  : 'Sufficient stock available'}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-1.5">
            <span className="text-xs font-semibold text-slate-500">Floor Allocation</span>
            <p className="text-sm font-bold text-slate-900 tabular-nums">
              Output: {formatNum(wo.completedQty)} / {formatNum(wo.requiredQty)} units
            </p>
            <p className="text-xs text-slate-600">
              Machine: <span className="font-mono font-medium">{wo.machineId}</span> · {wo.shift}
            </p>
            <p className="text-xs text-slate-600">
              Supervisor: {wo.supervisor} · Priority: {wo.priority}
            </p>
          </div>
        </div>
      </div>

      {/* 10-Stage Configurable Pipeline */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">10-Stage Workflow Pipeline</h3>
            <p className="text-xs text-slate-500">
              Click any active stage card to load it into the production logger below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              Completed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              Current Stage
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MinusCircle className="w-3.5 h-3.5 text-slate-400" />
              Pending / Skipped
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          {wo.stages.map((st, idx) => {
            const isSelected = st.id === selectedStageId;
            const isCurrent = idx === wo.currentStageIndex;

            let borderClass = 'border-slate-200 bg-white hover:border-slate-300';
            if (!st.applicable) {
              borderClass = 'border-slate-200 bg-slate-50 opacity-55 cursor-not-allowed';
            } else if (isSelected) {
              borderClass = 'border-blue-600 bg-blue-50/40 ring-2 ring-blue-600/20';
            } else if (st.status === 'Completed') {
              borderClass = 'border-emerald-200 bg-emerald-50/30 hover:border-emerald-300';
            } else if (isCurrent) {
              borderClass = 'border-blue-300 bg-blue-50/20';
            }

            return (
              <button
                key={st.id}
                type="button"
                disabled={!st.applicable}
                onClick={() => st.applicable && setSelectedStageId(st.id)}
                className={`text-left rounded-xl border p-3.5 flex flex-col justify-between transition-all ${
                  st.applicable ? 'cursor-pointer' : ''
                } ${borderClass}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="font-mono text-xs font-semibold text-slate-500">
                      Stage {String(st.id).padStart(2, '0')}
                    </span>
                    {!st.applicable ? (
                      <span className="text-xs font-medium text-slate-400">Skipped</span>
                    ) : st.status === 'Completed' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <Check className="w-3.5 h-3.5" />
                        Done
                      </span>
                    ) : isCurrent ? (
                      <span className="text-xs font-semibold text-blue-700">Active</span>
                    ) : (
                      <span className="text-xs font-medium text-slate-500">Pending</span>
                    )}
                  </div>

                  <p className="text-sm font-bold text-slate-900 leading-snug">{st.name}</p>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{st.description}</p>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-200/70 text-xs tabular-nums space-y-1 text-slate-600">
                  <div className="flex justify-between">
                    <span>In / Out</span>
                    <span className="font-semibold text-slate-900">
                      {formatNum(st.inQty)} / {formatNum(st.outQty)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Rej / Waste</span>
                    <span className="font-semibold text-rose-700">
                      {formatNum(st.rejQty)} / {formatNum(st.wasteQty)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Interactive Stage Execution Logger */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Log Production Run · Stage {activeStageObj.id}: {activeStageObj.name}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter output, rejections, and wastage. Approved runs automatically advance the batch to the next stage.
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-600">
            {activeStageObj.peCode} · {wo.batchNumber}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="log-stage" className="block text-xs font-semibold text-slate-700 mb-1">
              Target Stage
            </label>
            <select
              id="log-stage"
              value={selectedStageId}
              onChange={(e) => setSelectedStageId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {wo.stages.map((st) => (
                <option key={st.id} value={st.id} disabled={!st.applicable}>
                  Stage {st.id}: {st.name} {!st.applicable ? '(N/A)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="log-in" className="block text-xs font-semibold text-slate-700 mb-1">
              Input Qty (units/kg)
            </label>
            <input
              id="log-in"
              type="number"
              min={0}
              step="0.1"
              value={inQty}
              onChange={(e) => setInQty(Number(e.target.value))}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label htmlFor="log-out" className="block text-xs font-semibold text-slate-700 mb-1">
              Good Output Qty
            </label>
            <input
              id="log-out"
              type="number"
              min={0}
              step="0.1"
              value={outQty}
              onChange={(e) => setOutQty(Number(e.target.value))}
              required
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="log-rej" className="block text-xs font-semibold text-slate-700 mb-1">
                Rejected Qty
              </label>
              <input
                id="log-rej"
                type="number"
                min={0}
                step="0.1"
                value={rejQty}
                onChange={(e) => setRejQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label htmlFor="log-waste" className="block text-xs font-semibold text-slate-700 mb-1">
                Wastage Qty
              </label>
              <input
                id="log-waste"
                type="number"
                min={0}
                step="0.1"
                value={wasteQty}
                onChange={(e) => setWasteQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="log-machine" className="block text-xs font-semibold text-slate-700 mb-1">
              Machine Used
            </label>
            <select
              id="log-machine"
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

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="log-op" className="block text-xs font-semibold text-slate-700 mb-1">
                Operator
              </label>
              <input
                id="log-op"
                type="text"
                value={operator}
                onChange={(e) => setOperator(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label htmlFor="log-shift" className="block text-xs font-semibold text-slate-700 mb-1">
                Shift
              </label>
              <select
                id="log-shift"
                value={shift}
                onChange={(e) => setShift(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Shift A (06:00 - 14:00)">Shift A</option>
                <option value="Shift B (14:00 - 22:00)">Shift B</option>
                <option value="Shift C (22:00 - 06:00)">Shift C</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="log-hrs" className="block text-xs font-semibold text-slate-700 mb-1">
                Run Hrs
              </label>
              <input
                id="log-hrs"
                type="number"
                min={0.1}
                step="0.1"
                value={durationHrs}
                onChange={(e) => setDurationHrs(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label htmlFor="log-down" className="block text-xs font-semibold text-slate-700 mb-1">
                Downtime (min)
              </label>
              <input
                id="log-down"
                type="number"
                min={0}
                step="5"
                value={downtimeMins}
                onChange={(e) => setDowntimeMins(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="log-remarks" className="block text-xs font-semibold text-slate-700 mb-1">
              Supervisor Notes & QC
            </label>
            <div className="flex items-center gap-2.5">
              <input
                id="log-remarks"
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="e.g. GSM & seal verified"
                className="flex-1 min-w-0 rounded-lg border border-slate-300 px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 whitespace-nowrap cursor-pointer">
                <input
                  type="checkbox"
                  checked={qcApproved}
                  onChange={(e) => setQcApproved(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                QC OK
              </label>
            </div>
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <p className="text-xs text-slate-500 tabular-nums">
              Live Wastage Preview: <strong className="text-slate-800">{liveWastagePct}%</strong>{' '}
              (Wastage ÷ Input) · Completing Stage 10 adds output to Finished Goods.
            </p>
            <button
              type="submit"
              className="bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Record Stage Entry
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
