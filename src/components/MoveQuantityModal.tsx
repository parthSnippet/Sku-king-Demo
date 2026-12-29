import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatQty } from '../data/initialErpData';
import {
  getCellKindStyle,
  getLotNodeActiveQty,
  getNextOpSeqForLot,
  getOpLabelForLot,
} from '../utils/lotEngine';

export function MoveQuantityModal() {
  const { user } = useAuth();
  const {
    state,
    moveModalTarget,
    closeMoveModal,
    executeLotMove,
    can,
  } = useErp();

  const dialogRef = useRef<HTMLDivElement | null>(null);

  const wo = useMemo(
    () =>
      moveModalTarget
        ? state.workOrders.find((w) => w.woNumber === moveModalTarget.woNumber) || null
        : null,
    [moveModalTarget, state.workOrders]
  );

  const movableLots = useMemo(() => {
    if (!wo) return [];
    return state.jobLots
      .filter((l) => l.woNo === wo.woNumber && l.status !== 'Scrap' && l.status !== 'Delivered')
      .map((l) => ({
        lot: l,
        activeQty: getLotNodeActiveQty(l, state.jobLots),
        opLabel: getOpLabelForLot(l, wo, state.operations),
      }))
      .filter((entry) => entry.activeQty > 0.0001);
  }, [wo, state.jobLots, state.operations]);

  const [selectedLotId, setSelectedLotId] = useState('');
  const [moveMode, setMoveMode] = useState<'forward' | 'return'>('forward');
  const [toOp, setToOp] = useState<number>(10);
  const [qtyMoved, setQtyMoved] = useState<number>(0);
  const [qtyOk, setQtyOk] = useState<number>(0);
  const [qtyRejected, setQtyRejected] = useState<number>(0);
  const [qtyRework, setQtyRework] = useState<number>(0);
  const [breakdownTouched, setBreakdownTouched] = useState(false);
  const [actualCycleSec, setActualCycleSec] = useState<number>(10);
  const [actualSetupMin, setActualSetupMin] = useState<number>(15);
  const [manpowerActual, setManpowerActual] = useState<number>(1);
  const [workCentre, setWorkCentre] = useState<string>('');
  const [operator, setOperator] = useState<string>('');
  const [approvedBy, setApprovedBy] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [overrideReason, setOverrideReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeEntry = useMemo(
    () => movableLots.find((m) => m.lot.lotId === selectedLotId) || movableLots[0] || null,
    [movableLots, selectedLotId]
  );

  // Initialize form whenever modal opens or target changes
  useEffect(() => {
    if (!moveModalTarget || !wo) return;
    const preferred =
      movableLots.find((m) => m.lot.lotId === moveModalTarget.lotId) || movableLots[0];
    if (preferred) {
      setSelectedLotId(preferred.lot.lotId);
      const nextSeq = getNextOpSeqForLot(preferred.lot, wo);
      setToOp(nextSeq);
      setMoveMode('forward');
      const defaultQty = preferred.lot.uom === 'pcs' ? Math.min(preferred.activeQty, preferred.activeQty) : preferred.activeQty;
      setQtyMoved(defaultQty);
      setQtyOk(defaultQty);
      setQtyRejected(0);
      setQtyRework(0);
      setBreakdownTouched(false);
      const currStep = wo.routing.find((r) => r.seqNo === preferred.lot.currentOpSeq) || wo.routing[0];
      setActualCycleSec(currStep ? currStep.cycleTimePerPcSec : 10);
      setActualSetupMin(currStep ? currStep.setupTimeMin : 15);
      setManpowerActual(currStep?.manpowerCount || 1);
      setWorkCentre(currStep ? currStep.workCentre : wo.machineId);
    }
    setOperator(user?.displayName || wo.operator);
    setApprovedBy(wo.supervisor);
    setRemarks('');
    setOverrideReason('');
    setErrorMsg(null);
  }, [moveModalTarget, wo, movableLots, user?.displayName]);

  // Update defaults when user switches selected lot
  const handleSelectLot = (lotId: string) => {
    setSelectedLotId(lotId);
    setErrorMsg(null);
    if (!wo) return;
    const found = movableLots.find((m) => m.lot.lotId === lotId);
    if (!found) return;
    const nextSeq = getNextOpSeqForLot(found.lot, wo);
    setToOp(nextSeq);
    setQtyMoved(found.activeQty);
    setQtyOk(found.activeQty);
    setQtyRejected(0);
    setQtyRework(0);
    setBreakdownTouched(false);
    const currStep = wo.routing.find((r) => r.seqNo === found.lot.currentOpSeq) || wo.routing[0];
    if (currStep) {
      setActualCycleSec(currStep.cycleTimePerPcSec);
      setActualSetupMin(currStep.setupTimeMin);
      setManpowerActual(currStep.manpowerCount || 1);
      setWorkCentre(currStep.workCentre);
    }
  };

  // Focus trap and Escape to close
  useEffect(() => {
    if (!moveModalTarget) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMoveModal();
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
  }, [moveModalTarget, closeMoveModal]);

  if (!moveModalTarget || !wo) return null;

  const nextOp = activeEntry ? getNextOpSeqForLot(activeEntry.lot, wo) : toOp;
  const outOfSequence = moveMode === 'forward' && toOp !== nextOp;
  const uom = activeEntry?.lot.uom || wo.uom;
  const qtyStep = uom === 'pcs' ? 1 : 'any';
  const breakdownSum = Number(((qtyOk || 0) + (qtyRejected || 0) + (qtyRework || 0)).toFixed(4));
  const gap = Number(((qtyMoved || 0) - breakdownSum).toFixed(4));
  const isReconciled = moveMode === 'return' || Math.abs(gap) <= 0.001;

  const handleQtyMovedChange = (val: number) => {
    setQtyMoved(val);
    setErrorMsg(null);
    if (!breakdownTouched) {
      setQtyOk(val);
      setQtyRejected(0);
      setQtyRework(0);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntry) {
      setErrorMsg('No active lot quantity available to move on this work order.');
      return;
    }

    const res = executeLotMove({
      woNumber: wo.woNumber,
      lotId: activeEntry.lot.lotId,
      qtyMoved,
      toOp: moveMode === 'return' ? 0 : toOp,
      qtyOk: moveMode === 'return' ? qtyMoved : qtyOk,
      qtyRejected: moveMode === 'return' ? 0 : qtyRejected,
      qtyRework: moveMode === 'return' ? 0 : qtyRework,
      actualCycleSec,
      actualSetupMin,
      manpowerActual,
      workCentre,
      operator,
      approvedBy,
      remarks,
      isReturnToStore: moveMode === 'return',
      overrideReason: outOfSequence ? overrideReason : undefined,
    });

    if (!res.ok) {
      setErrorMsg(res.error || 'Could not record lot movement.');
      return;
    }
    closeMoveModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-qty-title"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-xl border border-slate-200 shadow-sm max-w-2xl w-full max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div>
            <h2 id="move-qty-title" className="text-lg font-bold text-slate-900">
              Move Lot Quantity — {wo.woNumber}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Every movement writes an immutable transaction log. Moving a partial quantity automatically creates a tracked child lot.
            </p>
          </div>
          <button
            type="button"
            onClick={closeMoveModal}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Close move quantity dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {movableLots.length === 0 ? (
          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-700">
              All lot quantities on <span className="font-mono font-semibold">{wo.woNumber}</span> have already been delivered, scrapped, or returned.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={closeMoveModal}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-900 font-medium"
              >
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="mv-lot" className="block text-xs font-semibold text-slate-700 mb-1">
                  Source Lot & Current Operation
                </label>
                <select
                  id="mv-lot"
                  value={activeEntry?.lot.lotId || ''}
                  onChange={(e) => handleSelectLot(e.target.value)}
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                >
                  {movableLots.map((m) => (
                    <option key={m.lot.lotId} value={m.lot.lotId}>
                      {m.lot.lotId} ({m.lot.itemCode}) · {formatQty(m.activeQty, m.lot.uom)} {m.lot.uom} @ {m.opLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="mv-mode" className="block text-xs font-semibold text-slate-700 mb-1">
                  Movement Type
                </label>
                <select
                  id="mv-mode"
                  value={moveMode}
                  onChange={(e) => setMoveMode(e.target.value as 'forward' | 'return')}
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                >
                  <option value="forward">Move to Operation / Finished Goods</option>
                  <option value="return">Return Unused Qty to Store</option>
                </select>
              </div>
            </div>

            {activeEntry && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  Selected Lot: <strong className="font-mono text-slate-900">{activeEntry.lot.lotId}</strong> · Item{' '}
                  <strong className="font-mono text-slate-900">{activeEntry.lot.itemCode}</strong>
                </span>
                <span className="font-mono font-semibold text-blue-800 tabular-nums">
                  Available here: {formatQty(activeEntry.activeQty, uom)} {uom}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="mv-qty" className="block text-xs font-semibold text-slate-700 mb-1">
                  Quantity to Move ({uom})
                </label>
                <input
                  id="mv-qty"
                  type="number"
                  min={uom === 'pcs' ? 1 : 0.001}
                  max={activeEntry?.activeQty}
                  step={qtyStep}
                  value={qtyMoved}
                  onChange={(e) => handleQtyMovedChange(Number(e.target.value))}
                  required
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>

              {moveMode === 'forward' ? (
                <div>
                  <label htmlFor="mv-to-op" className="block text-xs font-semibold text-slate-700 mb-1">
                    Destination Operation (Pre-filled from Routing)
                  </label>
                  <select
                    id="mv-to-op"
                    value={toOp}
                    onChange={(e) => setToOp(Number(e.target.value))}
                    className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                      'user'
                    )}`}
                  >
                    {wo.routing.map((step) => (
                      <option key={step.seqNo} value={step.seqNo}>
                        Seq {step.seqNo} · {step.opCode} — {step.opName}
                      </option>
                    ))}
                    <option value={9999}>Final Completion — Transfer to Finished Goods</option>
                  </select>
                </div>
              ) : (
                <div className="flex items-end">
                  <div className="w-full rounded-lg border border-slate-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Marks <strong>{formatQty(qtyMoved, uom)} {uom}</strong> as returned to store for order reconciliation.
                  </div>
                </div>
              )}
            </div>

            {moveMode === 'forward' && (
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-800">
                    Outcome Breakdown (Must equal Qty Moved)
                  </p>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      isReconciled ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {isReconciled
                      ? `Balanced: ${formatQty(breakdownSum, uom)} / ${formatQty(qtyMoved, uom)} ${uom}`
                      : `Gap: ${gap > 0 ? `+${gap}` : gap} ${uom}`}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="mv-ok" className="block text-xs font-semibold text-emerald-800 mb-1">
                      OK / Good ({uom})
                    </label>
                    <input
                      id="mv-ok"
                      type="number"
                      min={0}
                      step={qtyStep}
                      value={qtyOk}
                      onChange={(e) => {
                        setBreakdownTouched(true);
                        setQtyOk(Number(e.target.value));
                        setErrorMsg(null);
                      }}
                      required
                      className={`w-full rounded-lg border px-3 py-1.5 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                        'user'
                      )}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="mv-rej" className="block text-xs font-semibold text-rose-800 mb-1">
                      Rejected / Scrap ({uom})
                    </label>
                    <input
                      id="mv-rej"
                      type="number"
                      min={0}
                      step={qtyStep}
                      value={qtyRejected}
                      onChange={(e) => {
                        setBreakdownTouched(true);
                        setQtyRejected(Number(e.target.value));
                        setErrorMsg(null);
                      }}
                      required
                      className={`w-full rounded-lg border px-3 py-1.5 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                        'user'
                      )}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="mv-rew" className="block text-xs font-semibold text-amber-800 mb-1">
                      Rework Hold ({uom})
                    </label>
                    <input
                      id="mv-rew"
                      type="number"
                      min={0}
                      step={qtyStep}
                      value={qtyRework}
                      onChange={(e) => {
                        setBreakdownTouched(true);
                        setQtyRework(Number(e.target.value));
                        setErrorMsg(null);
                      }}
                      required
                      className={`w-full rounded-lg border px-3 py-1.5 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                        'user'
                      )}`}
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label htmlFor="mv-cycle" className="block text-xs font-semibold text-slate-700 mb-1">
                  Cycle (sec/pc)
                </label>
                <input
                  id="mv-cycle"
                  type="number"
                  min={0}
                  step="any"
                  value={actualCycleSec}
                  onChange={(e) => setActualCycleSec(Number(e.target.value))}
                  className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div>
                <label htmlFor="mv-setup" className="block text-xs font-semibold text-slate-700 mb-1">
                  Setup (min)
                </label>
                <input
                  id="mv-setup"
                  type="number"
                  min={0}
                  step="any"
                  value={actualSetupMin}
                  onChange={(e) => setActualSetupMin(Number(e.target.value))}
                  className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div>
                <label htmlFor="mv-manpower" className="block text-xs font-semibold text-slate-700 mb-1">
                  Workers
                </label>
                <input
                  id="mv-manpower"
                  type="number"
                  min={1}
                  step={1}
                  value={manpowerActual}
                  onChange={(e) => setManpowerActual(Number(e.target.value))}
                  className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div>
                <label htmlFor="mv-wc" className="block text-xs font-semibold text-slate-700 mb-1">
                  Work Centre
                </label>
                <input
                  id="mv-wc"
                  type="text"
                  value={workCentre}
                  onChange={(e) => setWorkCentre(e.target.value)}
                  className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label htmlFor="mv-op-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Operator
                </label>
                <input
                  id="mv-op-name"
                  type="text"
                  value={operator}
                  onChange={(e) => setOperator(e.target.value)}
                  required
                  className={`w-full rounded-lg border px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mv-approved" className="block text-xs font-semibold text-slate-700 mb-1">
                  Approved By
                </label>
                <input
                  id="mv-approved"
                  type="text"
                  value={approvedBy}
                  onChange={(e) => setApprovedBy(e.target.value)}
                  required
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div>
                <label htmlFor="mv-remarks" className="block text-xs font-semibold text-slate-700 mb-1">
                  Shopfloor Remarks
                </label>
                <input
                  id="mv-remarks"
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional inspection or batch note"
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
            </div>

            {outOfSequence && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {can('approve_estimates') ? (
                  <label>
                    <span className="block font-semibold mb-1">This is not the next operation. Reason for changing the sequence</span>
                    <input required value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm" />
                  </label>
                ) : (
                  'This is not the next operation. Only a production manager or admin may change the sequence.'
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={closeMoveModal}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold cursor-pointer"
              >
                <span>Confirm Movement</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
