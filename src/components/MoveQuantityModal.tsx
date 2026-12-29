import { FormEvent, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatQty } from '../data/initialErpData';
import { JobLot, WorkOrder } from '../types/erp';
import { getLotNodeActiveQty, getNextOpSeqForLot } from '../utils/lotEngine';
import { Btn, Field, inputClass, Modal, Notice } from './ui';

export function MoveQuantityModal() {
  const { state, moveModalTarget, closeMoveModal } = useErp();
  const wo = moveModalTarget && state.workOrders.find((w) => w.woNumber === moveModalTarget.woNumber);
  if (!wo) return null;
  return (
    <Modal title={`Move units of ${wo.woNumber}`} onClose={closeMoveModal} wide>
      <MoveForm key={wo.woNumber} wo={wo} lotId={moveModalTarget.lotId} onClose={closeMoveModal} />
    </Modal>
  );
}

const startEntry = (wo: WorkOrder, lot: JobLot, available: number) => {
  const step = wo.routing.find((r) => r.seqNo === lot.currentOpSeq) || wo.routing[0];
  return {
    lotId: lot.lotId,
    back: false,
    toOp: getNextOpSeqForLot(lot, wo),
    moved: String(available),
    rejected: '0',
    rework: '0',
    seconds: String(step?.cycleTimePerPcSec ?? 10),
    setup: String(step?.setupTimeMin ?? 15),
    workers: String(step?.manpowerCount || 1),
    workCentre: step?.workCentre || wo.machineId,
    reason: '',
  };
};

/** Units that finished an operation move to the next one. Rejected and rework units are taken out on the way. */
function MoveForm({ wo, lotId, onClose }: { wo: WorkOrder; lotId?: string; onClose: () => void }) {
  const { user } = useAuth();
  const { state, executeLotMove, can } = useErp();
  const lots = state.jobLots
    .filter((l) => l.woNo === wo.woNumber && l.status !== 'Scrap' && l.status !== 'Delivered')
    .map((lot) => ({ lot, available: getLotNodeActiveQty(lot, state.jobLots) }))
    .filter((l) => l.available > 0.0001);
  const first = lots.find((l) => l.lot.lotId === lotId) || lots[0];

  const [f, setF] = useState(() => first && startEntry(wo, first.lot, first.available));
  const [operator, setOperator] = useState(user?.displayName || wo.operator);
  const [approvedBy, setApprovedBy] = useState(wo.supervisor);
  const [remarks, setRemarks] = useState('');
  const chosen = lots.find((l) => l.lot.lotId === f?.lotId);

  if (wo.status === 'On Hold') return <Notice tone="warn">This work order is on hold. Resume it before units are moved.</Notice>;
  if (!f || !chosen) {
    return (
      <>
        <p className="text-sm text-slate-700">Every unit of this work order is finished, rejected or returned. There is nothing left to move.</p>
        <Btn onClick={onClose}>Close</Btn>
      </>
    );
  }

  const { lot, available } = chosen;
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const place = (seq: number) => (seq === 0 ? 'waiting to start' : seq === 9999 ? 'finished goods' : wo.routing.find((r) => r.seqNo === seq)?.opName || `operation ${seq}`);
  const itemName = (code: string) => state.items.find((i) => i.code === code)?.name || code;
  const uom = lot.uom;
  const step = uom === 'pcs' ? 1 : 'any';
  const moved = Number(f.moved) || 0;
  const ok = f.back ? moved : Number((moved - (Number(f.rejected) || 0) - (Number(f.rework) || 0)).toFixed(3));
  const nextOp = getNextOpSeqForLot(lot, wo);
  const outOfOrder = !f.back && f.toOp !== nextOp;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const res = executeLotMove({
      woNumber: wo.woNumber,
      lotId: lot.lotId,
      qtyMoved: moved,
      toOp: f.back ? 0 : f.toOp,
      qtyOk: ok,
      qtyRejected: f.back ? 0 : Number(f.rejected) || 0,
      qtyRework: f.back ? 0 : Number(f.rework) || 0,
      actualCycleSec: Number(f.seconds) || 0,
      actualSetupMin: Number(f.setup) || 0,
      manpowerActual: Number(f.workers) || 1,
      workCentre: f.workCentre,
      operator,
      approvedBy: approvedBy.trim() || wo.supervisor,
      remarks,
      isReturnToStore: f.back,
      overrideReason: outOfOrder ? f.reason : undefined,
    });
    if (res.ok) onClose();
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Which units?" required>
        <select
          className={inputClass}
          value={lot.lotId}
          onChange={(e) => {
            const next = lots.find((l) => l.lot.lotId === e.target.value);
            if (next) setF(startEntry(wo, next.lot, next.available));
          }}
        >
          {lots.map((l) => (
            <option key={l.lot.lotId} value={l.lot.lotId}>
              {formatQty(l.available, l.lot.uom)} {l.lot.uom} {itemName(l.lot.itemCode)}, {l.lot.status === 'Rework' ? 'rework in ' : l.lot.currentOpSeq ? 'in ' : ''}{place(l.lot.currentOpSeq)} ({l.lot.lotId})
            </option>
          ))}
        </select>
      </Field>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="What happens with them?" required>
          <select className={inputClass} value={f.back ? 'back' : 'on'} onChange={(e) => set({ back: e.target.value === 'back' })}>
            <option value="on">They move on</option>
            <option value="back">They go back to the store unused</option>
          </select>
        </Field>
        <Field label={`How many (${uom})?`} required hint={`${formatQty(available, uom)} ${uom} are here`}>
          <input className={inputClass} type="number" min={uom === 'pcs' ? 1 : 0.001} max={available} step={step} value={f.moved} onChange={(e) => set({ moved: e.target.value })} required />
        </Field>
        {!f.back && (
          <Field label="Move to" required>
            <select className={inputClass} value={f.toOp} onChange={(e) => set({ toOp: Number(e.target.value) })}>
              {wo.routing.map((r) => <option key={r.seqNo} value={r.seqNo}>{r.seqNo}. {r.opName}{r.seqNo === nextOp ? ' (next)' : ''}</option>)}
              <option value={9999}>Finished goods{nextOp === 9999 ? ' (next)' : ''}</option>
            </select>
          </Field>
        )}
        {!f.back && (
          <>
            <Field label={`Of these rejected (${uom})`}>
              <input className={inputClass} type="number" min={0} max={moved} step={step} value={f.rejected} onChange={(e) => set({ rejected: e.target.value })} />
            </Field>
            <Field label={`Of these for rework (${uom})`}>
              <input className={inputClass} type="number" min={0} max={moved} step={step} value={f.rework} onChange={(e) => set({ rework: e.target.value })} />
            </Field>
          </>
        )}
        <Field label="Operator" required>
          <input className={inputClass} value={operator} onChange={(e) => setOperator(e.target.value)} required />
        </Field>
      </div>

      {ok < 0 ? (
        <Notice tone="error">Rejected and rework together are more than the units you move.</Notice>
      ) : (
        <p className="text-sm text-slate-800">
          <strong className="tabular-nums">{formatQty(ok, uom)} {uom}</strong> {f.back ? 'go back to the store.' : `are OK and go to ${place(f.toOp)}.`}
        </p>
      )}

      {outOfOrder &&
        (can('approve_estimates') ? (
          <Field label="This is not the next operation. Why is the order changed?" required>
            <input className={inputClass} value={f.reason} onChange={(e) => set({ reason: e.target.value })} required />
          </Field>
        ) : (
          <Notice tone="warn">This is not the next operation. Only a Production Manager or Admin may change the order.</Notice>
        ))}

      <details className="rounded-lg border border-slate-200 px-3 py-1">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Time, workers and remarks (filled in from the plan)</summary>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3">
          <Field label="Seconds per unit">
            <input className={inputClass} type="number" min={0} step="any" value={f.seconds} onChange={(e) => set({ seconds: e.target.value })} />
          </Field>
          <Field label="Setup minutes">
            <input className={inputClass} type="number" min={0} step="any" value={f.setup} onChange={(e) => set({ setup: e.target.value })} />
          </Field>
          <Field label="Workers">
            <input className={inputClass} type="number" min={1} step={1} value={f.workers} onChange={(e) => set({ workers: e.target.value })} />
          </Field>
          <Field label="Machine or work place">
            <select className={inputClass} value={f.workCentre} onChange={(e) => set({ workCentre: e.target.value })}>
              {!state.machines.some((m) => m.id === f.workCentre) && <option>{f.workCentre}</option>}
              {state.machines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.id})</option>)}
            </select>
          </Field>
          <Field label="Approved by">
            <input className={inputClass} value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} />
          </Field>
          <Field label="Remarks">
            <input className={inputClass} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </div>
      </details>

      <div className="form-actions flex flex-wrap justify-end gap-2">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn type="submit" tone="primary" disabled={ok < 0}>{f.back ? 'Return units' : 'Move units'}</Btn>
      </div>
    </form>
  );
}
