import { useState } from 'react';
import { Plus } from 'lucide-react';
import { ActionForm, Badge, Btn, Card, DataTable, inputClass, LinkBtn, Modal, PageTitle, ReasonButton, Stat, SubTabs } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatNum, formatRate, TODAY_ISO } from '../data/initialErpData';
import { Employee } from '../types/erp';
import { OVERTIME_MULTIPLIER } from '../utils/costingEngine';
import { isOpenWorkOrder } from '../utils/lotEngine';

const SHIFTS = ['Shift A (06:00 - 14:00)', 'Shift B (14:00 - 22:00)', 'Shift C (22:00 - 06:00)'];
const DEPARTMENTS = ['Machining', 'Assembly', 'Quality Control', 'Logistics'];
const STATUS_STYLE: Record<Employee['status'], string> = {
  Active: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'On Leave': 'bg-amber-50 text-amber-900 border-amber-300',
  Inactive: 'bg-slate-100 text-slate-700 border-slate-300',
};
const TABS = [
  { id: 'people', label: 'Employees' },
  { id: 'hours', label: 'Working hours' },
] as const;

/** Keeps a value that is not in the usual list. */
const withOwn = (list: string[], own?: string) => (own && !list.includes(own) ? [own, ...list] : list);

function EmployeeDialog({ employee, onClose }: { employee?: Employee; onClose: () => void }) {
  const { upsertEmployee } = useErp();
  return (
    <Modal title={employee ? employee.name : 'New employee'} onClose={onClose}>
      <ActionForm
        columns="sm:grid-cols-2"
        submitLabel={employee ? 'Save employee' : 'Add employee'}
        onCancel={onClose}
        fields={[
          { name: 'name', label: 'Full name', required: true, wide: true, value: employee?.name },
          { name: 'designation', label: 'Job', value: employee?.designation, placeholder: 'Machine operator' },
          { name: 'department', label: 'Department', type: 'select', value: employee?.department, options: withOwn(DEPARTMENTS, employee?.department) },
          { name: 'skills', label: 'Skills', wide: true, value: employee?.skills, placeholder: 'CNC turning, grinding' },
          { name: 'hourlyRate', label: 'Cost per hour (₹)', type: 'number', required: true, value: employee?.hourlyRate, hint: 'Used for the cost of the orders. Hours already entered keep their old rate.' },
          { name: 'shift', label: 'Usual shift', type: 'select', value: employee?.shift, options: withOwn(SHIFTS, employee?.shift) },
          { name: 'status', label: 'Status', type: 'select', value: employee?.status, options: Object.keys(STATUS_STYLE), hint: 'Hours can be entered only for active employees.' },
        ]}
        onSubmit={(v) => {
          const res = upsertEmployee({
            id: employee?.id, name: v.name.trim(), designation: v.designation.trim() || 'Operator', department: v.department, skills: v.skills.trim() || 'General Production',
            hourlyRate: Number(v.hourlyRate), shift: v.shift, status: v.status as Employee['status'],
          });
          if (res.ok) onClose();
          return res;
        }}
      />
    </Modal>
  );
}

export function WorkforcePage() {
  const { state, view, show, addLabourEntry, reverseEntry, can, openOrderDetails, openMesForWorkOrder, canOpen } = useErp();
  const [dialog, setDialog] = useState<{ employee?: Employee } | null>(null);
  const [person, setPerson] = useState('');
  const mayEdit = can('manage_workforce');
  const section = TABS.find((t) => t.id === view.section)?.id || 'people';

  const active = state.employees.filter((e) => e.status === 'Active');
  const openWos = state.workOrders.filter(isOpenWorkOrder);
  const hoursOf = (id: string) => state.labourEntries.filter((l) => l.employeeId === id).reduce((s, l) => s + l.regularHours + l.overtimeHours, 0);
  const sum = (pick: (l: (typeof state.labourEntries)[number]) => number) => state.labourEntries.reduce((s, l) => s + pick(l), 0);
  const entries = state.labourEntries.filter((l) => !person || l.employeeId === person);

  return (
    <div className="space-y-5">
      <PageTitle title="Employees" note="Who works here, what an hour costs, and who worked how long on which job.">
        {mayEdit && section === 'people' && <Btn tone="primary" onClick={() => setDialog({})}><Plus className="w-4 h-4" /> New employee</Btn>}
      </PageTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Stat label="Active employees" value={active.length} note={`${state.employees.length} in total`} onClick={() => show({ tab: 'workforce', section: 'people' })} />
        <Stat label="Hours worked" value={formatNum(sum((l) => l.regularHours + l.overtimeHours))} note={`${formatNum(sum((l) => l.overtimeHours))} of them overtime`} onClick={() => show({ tab: 'workforce', section: 'hours' })} />
        <Stat label="Labour cost" value={formatINR(sum((l) => l.totalCost))} note="all orders" onClick={() => show({ tab: 'workforce', section: 'hours' })} />
      </div>
      <SubTabs label="Parts of the employees page" items={TABS} value={section} onChange={(id) => show({ tab: 'workforce', section: id })} />

      {section === 'people' && (
        <Card title="Employees">
          <DataTable
            rows={state.employees}
            rowKey={(e) => e.id}
            empty="No employee yet."
            onRowClick={mayEdit ? (e) => setDialog({ employee: e }) : undefined}
            columns={[
              { label: 'Name', render: (e) => <><strong className="text-slate-900">{e.name}</strong><span className="block text-slate-600">{e.id}</span></> },
              { label: 'Job', render: (e) => <>{e.designation}<span className="block text-slate-600">{e.department}</span></> },
              { label: 'Skills', render: (e) => e.skills },
              { label: 'Usual shift', render: (e) => { const [name, times] = e.shift.split(' ('); return <span className="whitespace-nowrap">{name}{times && <span className="block text-slate-600">{times.replace(')', '')}</span>}</span>; } },
              { label: 'Cost per hour', num: true, render: (e) => formatRate(e.hourlyRate) },
              { label: 'Hours so far', num: true, render: (e) => formatNum(hoursOf(e.id)) },
              { label: 'Status', render: (e) => <Badge className={STATUS_STYLE[e.status]}>{e.status}</Badge> },
            ]}
          />
        </Card>
      )}

      {section === 'hours' && (
        <>
          {mayEdit && (
            <Card title="Enter working hours" note={`The cost goes to the order at once. Overtime counts ${OVERTIME_MULTIPLIER} times.`}>
              <ActionForm
                submitLabel="Add hours"
                disabledReason={openWos.length === 0 ? 'No work order is open.' : active.length === 0 ? 'Add an active employee first.' : undefined}
                fields={(v) => {
                  const wo = openWos.find((w) => w.woNumber === v.woNumber) || openWos[0];
                  return [
                    { name: 'date', label: 'Date', type: 'date', required: true, value: TODAY_ISO },
                    { name: 'employeeId', label: 'Employee', type: 'select', options: active.map((e) => ({ value: e.id, label: e.name })) },
                    {
                      name: 'woNumber', label: 'Work order', type: 'select', wide: true,
                      options: openWos.map((w) => ({ value: w.woNumber, label: `${w.woNumber}, ${state.items.find((i) => i.code === w.productCode)?.name || w.productCode}, ${w.customer}` })),
                    },
                    { name: 'operationCode', label: 'Operation', type: 'select', value: wo?.routing[0]?.opCode, options: (wo?.routing || []).map((r) => ({ value: r.opCode, label: r.opName })) },
                    { name: 'shift', label: 'Shift', type: 'select', value: active.find((e) => e.id === (v.employeeId || active[0]?.id))?.shift, options: withOwn(SHIFTS, active.find((e) => e.id === v.employeeId)?.shift) },
                    { name: 'regularHours', label: 'Regular hours', type: 'number', value: 8 },
                    { name: 'overtimeHours', label: 'Overtime hours', type: 'number', value: 0 },
                    { name: 'completedQty', label: 'Completed quantity', type: 'number', value: 0 },
                    { name: 'remarks', label: 'Remarks', wide: true },
                  ];
                }}
                onSubmit={(v) => {
                  const wo = openWos.find((w) => w.woNumber === v.woNumber);
                  return addLabourEntry({
                    date: v.date, orderId: wo?.orderId, woNumber: v.woNumber, employeeId: v.employeeId, shift: v.shift,
                    // An operation chosen for another work order does not count for this one.
                    operationCode: wo?.routing.some((r) => r.opCode === v.operationCode) ? v.operationCode : wo?.routing[0]?.opCode || '',
                    regularHours: Number(v.regularHours), overtimeHours: Number(v.overtimeHours), completedQty: Number(v.completedQty), remarks: v.remarks.trim(),
                  });
                }}
              >
                {(v) => {
                  const rate = active.find((e) => e.id === v.employeeId)?.hourlyRate || 0;
                  return (
                    <p className="text-sm text-slate-700">
                      Cost: <strong className="tabular-nums text-slate-900">{formatINR(((Number(v.regularHours) || 0) + (Number(v.overtimeHours) || 0) * OVERTIME_MULTIPLIER) * rate)}</strong> at {formatRate(rate)} per hour
                    </p>
                  );
                }}
              </ActionForm>
            </Card>
          )}
          <Card
            title="Hours entered"
            action={
              <select aria-label="Employee" value={person} onChange={(e) => setPerson(e.target.value)} className={`${inputClass} sm:w-56`}>
                <option value="">All employees</option>
                {state.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            }
          >
            <DataTable
              rows={entries}
              rowKey={(l) => l.id}
              empty="No hours entered yet."
              columns={[
                { label: 'Date', render: (l) => formatDateDDMMMYYYY(l.date) },
                { label: 'Employee', render: (l) => <strong className="text-slate-900">{l.employeeName}</strong> },
                {
                  label: 'Work order',
                  render: (l) => {
                    const step = state.workOrders.find((w) => w.woNumber === l.woNumber)?.routing.find((r) => r.opCode === l.operationCode);
                    return (
                      <>
                        {l.orderId ? <LinkBtn onClick={() => openOrderDetails(l.orderId!, 'employees')}>{l.woNumber}</LinkBtn> : canOpen('mes') ? <LinkBtn onClick={() => openMesForWorkOrder(l.woNumber)}>{l.woNumber}</LinkBtn> : l.woNumber}
                        <span className="block text-slate-600">{step?.opName || l.operationCode}</span>
                      </>
                    );
                  },
                },
                { label: 'Regular hours', num: true, render: (l) => formatNum(l.regularHours) },
                { label: 'Overtime', num: true, render: (l) => (l.overtimeHours ? formatNum(l.overtimeHours) : <span className="phone-hide">0</span>) },
                { label: 'Cost', num: true, render: (l) => <strong>{formatINR(l.totalCost)}</strong> },
                { label: 'Remarks', render: (l) => l.remarks || <span className="phone-hide">-</span> },
                { label: '', render: (l) => (l.reversed ? 'Reversed' : l.reversalOf ? `Reversal of ${l.reversalOf}` : mayEdit && <ReasonButton label="Reverse" title={`Reverse ${l.id}`} onConfirm={(r) => reverseEntry('labour', l.id, r)} />) },
              ]}
            />
          </Card>
        </>
      )}
      {dialog && <EmployeeDialog employee={dialog.employee} onClose={() => setDialog(null)} />}
    </div>
  );
}
