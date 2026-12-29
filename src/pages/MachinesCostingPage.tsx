import { useMemo, useState } from 'react';
import { Plus, Wrench } from 'lucide-react';
import { ActionForm, Btn, Card, DataTable, inputClass, LinkBtn, Modal, Notice, PageTitle, SubTabs } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatNum, formatQty, formatRate, formatSignedINR, TODAY_ISO } from '../data/initialErpData';
import { ErpPersistentState, Machine, MachineStatus, WorkOrder } from '../types/erp';
import { computeCycleTimeVariance, getLatestBomForItem, getWorkOrderCompletionStats, isMaintenanceOverdue } from '../utils/lotEngine';
import { getSaleableOutput } from '../utils/orderProgress';
import { addDays } from '../utils/today';

const YEARS = ['FY 2026-27', 'FY 2025-26', 'FY 2024-25'];
const STATUSES: MachineStatus[] = ['Running', 'Idle', 'Maintenance'];
const STATUS_STYLE: Record<MachineStatus, string> = {
  Running: 'bg-emerald-50 text-emerald-900',
  Idle: 'bg-white text-slate-900',
  Maintenance: 'bg-amber-50 text-amber-900',
};
const TABS = [
  { id: 'machines', label: 'Machines' },
  { id: 'costs', label: 'Work order costs' },
  { id: 'years', label: 'Years compared' },
  { id: 'times', label: 'Cycle times' },
] as const;

const toInput = (m: Machine) => ({ id: m.id, name: m.name, category: m.category, speed: m.speed, capacity: m.capacity, status: m.status, powerKw: m.powerKw, hourlyCost: m.hourlyCost, nextMaintenance: m.nextMaintenance });

/** Cost and value of one work order. Without good output there is no revenue and no margin. */
function costOf(state: ErpPersistentState, wo: WorkOrder) {
  const stats = getWorkOrderCompletionStats(wo, state.jobLots, state.items);
  const good = getSaleableOutput(state, wo);
  const issues = state.materialIssues.filter((m) => m.woNumber === wo.woNumber);
  const made = stats.completedQty + stats.scrapQty;
  let material = issues.reduce((s, m) => s + m.consumedQty * m.unitRate, 0);
  if (issues.length === 0 && made > 0) {
    // Nothing was booked: the material list tells what the made pieces needed.
    for (const line of getLatestBomForItem(wo.productCode, state.boms, wo.createdAt)?.lines || []) {
      const child = state.items.find((i) => i.code === line.childItemCode);
      if (child) material += made * line.qtyPer * (1 + (line.scrapPct || 0) / 100) * child.unitRate;
    }
  }
  const conversion = wo.labourCost + wo.machineCost + wo.overheadCost;
  // Wasted material was issued first, so it is already inside the material cost.
  const total = Math.round(material + conversion);
  const value = good > 0 ? Math.round(good * (state.items.find((i) => i.code === wo.productCode)?.sellingPrice || 0)) : null;
  return {
    wo, good, material: Math.round(material), conversion, total, value,
    wastage: Math.round(state.wastageLogs.filter((w) => w.woNumber === wo.woNumber).reduce((s, w) => s + w.wastageQty * w.ratePerUnit, 0)),
  };
}

function MachineDialog({ machine, onClose }: { machine?: Machine; onClose: () => void }) {
  const { saveMachine } = useErp();
  return (
    <Modal title={machine ? machine.name : 'New machine'} onClose={onClose}>
      <ActionForm
        columns="sm:grid-cols-2"
        submitLabel={machine ? 'Save machine' : 'Add machine'}
        onCancel={onClose}
        fields={[
          { name: 'name', label: 'Machine name', required: true, wide: true, value: machine?.name },
          { name: 'category', label: 'Used for', value: machine?.category, placeholder: 'Grinding' },
          { name: 'status', label: 'Status', type: 'select', value: machine?.status || 'Idle', options: STATUSES },
          { name: 'hourlyCost', label: 'Cost per hour (₹)', type: 'number', required: true, value: machine?.hourlyCost, hint: 'Used for the cost of the orders.' },
          { name: 'powerKw', label: 'Power (kW)', type: 'number', value: machine?.powerKw ?? 0, hint: 'Suggests the energy when hours are entered.' },
          { name: 'speed', label: 'Speed', value: machine?.speed, placeholder: '120 m/min' },
          { name: 'capacity', label: 'Capacity', value: machine?.capacity, placeholder: '200 pieces per shift' },
          { name: 'nextMaintenance', label: 'Next service on', type: 'date', required: true, value: machine?.nextMaintenance || addDays(TODAY_ISO, 90) },
        ]}
        onSubmit={(v) => {
          const res = saveMachine({
            id: machine?.id, name: v.name.trim(), category: v.category.trim(), speed: v.speed.trim(), capacity: v.capacity.trim(), status: v.status as MachineStatus,
            hourlyCost: Number(v.hourlyCost), powerKw: Number(v.powerKw), nextMaintenance: v.nextMaintenance,
          });
          if (res.ok) onClose();
          return res;
        }}
      />
    </Modal>
  );
}

function ServiceDialog({ machine, onClose }: { machine: Machine; onClose: () => void }) {
  const { saveMachine } = useErp();
  return (
    <Modal title={`${machine.name} was serviced`} onClose={onClose}>
      <ActionForm
        columns="sm:grid-cols-2"
        submitLabel="Save service"
        onCancel={onClose}
        fields={[
          { name: 'next', label: 'Next service on', type: 'date', required: true, value: addDays(TODAY_ISO, 90) },
          { name: 'status', label: 'Status now', type: 'select', value: machine.status === 'Maintenance' ? 'Idle' : machine.status, options: STATUSES },
        ]}
        onSubmit={(v) => {
          const res = saveMachine({ ...toInput(machine), nextMaintenance: v.next, status: v.status as MachineStatus });
          if (res.ok) onClose();
          return res;
        }}
      />
    </Modal>
  );
}

export function MachinesCostingPage() {
  const { state, view, show, saveMachine, can, canOpen, openOrderDetails, openMesForWorkOrder } = useErp();
  const [dialog, setDialog] = useState<{ machine?: Machine } | null>(null);
  const [serviced, setServiced] = useState<Machine | null>(null);
  const mayEdit = can('manage_production');
  const section = TABS.find((t) => t.id === view.section)?.id || 'machines';

  const costs = useMemo(() => state.workOrders.map((wo) => costOf(state, wo)), [state]);
  const ofYear = costs.filter((c) => c.wo.fy === state.selectedFy);
  const years = YEARS.map((fy) => {
    const rows = costs.filter((c) => c.wo.fy === fy);
    const value = rows.reduce((s, c) => s + (c.value || 0), 0);
    const cost = rows.reduce((s, c) => s + c.total, 0);
    return { fy, orders: rows.length, pieces: rows.filter((c) => c.wo.uom === 'pcs').reduce((s, c) => s + c.good, 0), value, cost };
  });
  const times = useMemo(
    () => computeCycleTimeVariance(state.lotTransactions.filter((t) => state.workOrders.some((w) => w.woNumber === t.woNo && w.fy === state.selectedFy)), state.workOrders),
    [state.lotTransactions, state.workOrders, state.selectedFy]
  );
  const overdue = state.machines.filter((m) => isMaintenanceOverdue(m.nextMaintenance, TODAY_ISO));
  const usage = (id: string, key: 'actualHours' | 'downtimeHours') => state.machineUsageLogs.filter((l) => l.machineId === id).reduce((s, l) => s + l[key], 0);
  const profit = (value: number, cost: number) => (
    <>
      <strong className={value >= cost ? 'text-emerald-700' : 'text-rose-700'}>{formatSignedINR(value - cost)}</strong>
      {value > 0 && <span className="block text-slate-600">{(((value - cost) / value) * 100).toFixed(1)}% of the value</span>}
    </>
  );
  const woLink = (woNumber: string, orderId?: string) =>
    orderId ? <LinkBtn onClick={() => openOrderDetails(orderId, 'costs')}>{woNumber}</LinkBtn> : canOpen('mes') ? <LinkBtn onClick={() => openMesForWorkOrder(woNumber)}>{woNumber}</LinkBtn> : <strong className="whitespace-nowrap">{woNumber}</strong>;

  return (
    <div className="space-y-5">
      <PageTitle title="Machines & Costing" note="The machines and their service, and what the work orders cost and earned.">
        {mayEdit && section === 'machines' && <Btn tone="primary" onClick={() => setDialog({})}><Plus className="w-4 h-4" /> New machine</Btn>}
      </PageTitle>
      <SubTabs label="Parts of the machines page" items={TABS} value={section} onChange={(id) => show({ tab: 'machines-costing', section: id })} />

      {section === 'machines' && (
        <>
          {overdue.length > 0 && (
            <Notice tone="warn">
              Service is overdue for {overdue.map((m) => m.name).join(', ')}. {mayEdit && 'After the service, press "Service done".'}
            </Notice>
          )}
          <Card title="Machines" note="Running hours are entered on the page of the order.">
            <DataTable
              rows={state.machines}
              rowKey={(m) => m.id}
              empty="No machine yet."
              columns={[
                { label: 'Machine', render: (m) => <div className="sm:min-w-56"><strong className="text-slate-900">{m.name}</strong><span className="block text-slate-600">{[m.id, m.category].filter(Boolean).join(', ')}</span></div> },
                {
                  label: 'Status',
                  render: (m) =>
                    mayEdit ? (
                      <select aria-label={`Status of ${m.name}`} value={m.status} onChange={(e) => saveMachine({ ...toInput(m), status: e.target.value as MachineStatus })} className={`${inputClass} min-w-38 font-semibold ${STATUS_STYLE[m.status]}`}>
                        {STATUSES.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    ) : (
                      m.status
                    ),
                },
                { label: 'Speed and capacity', render: (m) => <>{m.speed || '-'}{m.capacity && <span className="block text-slate-600">{m.capacity}</span>}</> },
                { label: 'Cost per hour', num: true, render: (m) => formatRate(m.hourlyCost) },
                { label: 'Hours so far', num: true, render: (m) => <>{formatNum(usage(m.id, 'actualHours'))}{usage(m.id, 'downtimeHours') > 0 && <span className="block text-slate-600">{formatNum(usage(m.id, 'downtimeHours'))} standing still</span>}</> },
                {
                  label: 'Next service',
                  render: (m) => {
                    const late = isMaintenanceOverdue(m.nextMaintenance, TODAY_ISO);
                    return (
                      <>
                        <span className={`whitespace-nowrap ${late ? 'font-bold text-rose-700' : ''}`}>{m.nextMaintenance ? formatDateDDMMMYYYY(m.nextMaintenance) : 'Not planned'}{late && ', overdue'}</span>
                        {mayEdit && (late || m.status === 'Maintenance') && <div className="pt-1"><Btn onClick={() => setServiced(m)}><Wrench className="w-4 h-4" /> Service done</Btn></div>}
                      </>
                    );
                  },
                },
                { label: '', render: (m) => mayEdit && <Btn aria-label={`Change ${m.name}`} onClick={() => setDialog({ machine: m })}>Change</Btn> },
              ]}
            />
          </Card>
        </>
      )}

      {section === 'costs' && (
        <Card title="Work order costs" note={`${state.selectedFy}. The value counts only good pieces that passed the last operation.`}>
          <DataTable
            rows={ofYear}
            rowKey={(c) => c.wo.woNumber}
            empty={`No work order in ${state.selectedFy}.`}
            columns={[
              { label: 'Work order', render: (c) => <>{woLink(c.wo.woNumber, c.wo.orderId)}<span className="block text-slate-600">{c.wo.customer}</span></> },
              { label: 'Good output', num: true, render: (c) => <>{formatQty(c.good, c.wo.uom)}<span className="block text-slate-600">of {formatQty(c.wo.requiredQty, c.wo.uom)} {c.wo.uom}</span></> },
              { label: 'Material', num: true, render: (c) => <>{formatINR(c.material)}{c.wastage > 0 && <span className="block text-slate-600">{formatINR(c.wastage)} wasted</span>}</> },
              { label: 'Labour, machines, overhead', num: true, render: (c) => formatINR(c.conversion) },
              { label: 'Total cost', num: true, render: (c) => <strong>{formatINR(c.total)}</strong> },
              { label: 'Value of the output', num: true, render: (c) => (c.value === null ? '-' : formatINR(c.value)) },
              { label: 'Profit', num: true, render: (c) => (c.value === null ? 'No good output yet' : profit(c.value, c.total)) },
            ]}
          />
        </Card>
      )}

      {section === 'years' && (
        <Card title="Years compared" note="All work orders of each financial year.">
          <DataTable
            rows={years}
            rowKey={(y) => y.fy}
            empty="No figures yet."
            columns={[
              { label: 'Financial year', render: (y) => <strong className="text-slate-900">{y.fy}{y.fy === state.selectedFy && ' (selected)'}</strong> },
              { label: 'Work orders', num: true, render: (y) => y.orders },
              { label: 'Good pieces', num: true, render: (y) => formatNum(y.pieces) },
              { label: 'Value of the output', num: true, render: (y) => formatINR(y.value) },
              { label: 'Total cost', num: true, render: (y) => formatINR(y.cost) },
              { label: 'Profit', num: true, render: (y) => (y.value + y.cost === 0 ? '-' : profit(y.value, y.cost)) },
            ]}
          />
        </Card>
      )}

      {section === 'times' && (
        <Card title="Cycle times" note={`${state.selectedFy}. Planned and actual time per piece, entered when units move on.`}>
          <DataTable
            rows={times}
            rowKey={(t, i) => `${t.woNo}-${t.opSeq}-${i}`}
            empty={`No times were entered in ${state.selectedFy}.`}
            columns={[
              { label: 'Work order', render: (t) => <>{woLink(t.woNo)}<span className="block text-slate-600">{t.opName.replace(/^\S+ · /, '')}</span></> },
              { label: 'Quantity', num: true, render: (t) => formatNum(t.qtyMoved) },
              { label: 'Planned seconds', num: true, render: (t) => formatNum(t.stdCycleSec) },
              { label: 'Actual seconds', num: true, render: (t) => <strong>{formatNum(t.actualCycleSec)}</strong> },
              { label: 'Difference', num: true, render: (t) => <span className={t.varianceSecPerPc > 0 ? 'text-rose-700' : 'text-emerald-700'}>{t.varianceSecPerPc > 0 ? `${formatNum(t.varianceSecPerPc)} slower` : t.varianceSecPerPc < 0 ? `${formatNum(-t.varianceSecPerPc)} faster` : 'as planned'}</span> },
              { label: 'Setup minutes, planned', num: true, render: (t) => formatNum(t.stdSetupMin) },
              { label: 'Setup minutes, actual', num: true, render: (t) => formatNum(t.actualSetupMin) },
            ]}
          />
        </Card>
      )}

      {dialog && <MachineDialog machine={dialog.machine} onClose={() => setDialog(null)} />}
      {serviced && <ServiceDialog machine={serviced} onClose={() => setServiced(null)} />}
    </div>
  );
}
