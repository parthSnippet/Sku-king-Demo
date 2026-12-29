import React, { useState } from 'react';
import { ReasonButton } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, TODAY_ISO } from '../data/initialErpData';
import { Employee } from '../types/erp';
import { isOpenWorkOrder } from '../utils/lotEngine';

export function WorkforcePage() {
  const { state, upsertEmployee, addLabourEntry, reverseEntry, can } = useErp();

  // Add / Edit Employee form
  const [editingEmpId, setEditingEmpId] = useState<string | undefined>(undefined);
  const [empName, setEmpName] = useState('');
  const [empDesig, setEmpDesig] = useState('');
  const [empDept, setEmpDept] = useState('Machining');
  const [empSkills, setEmpSkills] = useState('');
  const [empRate, setEmpRate] = useState<number>(200);
  const [empStatus, setEmpStatus] = useState<Employee['status']>('Active');
  const [empShift, setEmpShift] = useState('Shift A (06:00 - 14:00)');

  // Add Labour log form
  const [labDate, setLabDate] = useState(TODAY_ISO);
  const [labEmpId, setLabEmpId] = useState(state.employees[0]?.id || '');
  const [labWo, setLabWo] = useState(state.workOrders.find(isOpenWorkOrder)?.woNumber || '');
  const [labOp, setLabOp] = useState('OP-03');
  const [labShift, setLabShift] = useState('Shift A (06:00 - 14:00)');
  const [labReg, setLabReg] = useState<number>(8);
  const [labOt, setLabOt] = useState<number>(0);
  const [labDoneQty, setLabDoneQty] = useState<number>(0);

  const activeEmployees = state.employees.filter((em) => em.status === 'Active');
  const openWorkOrders = state.workOrders.filter(isOpenWorkOrder);
  const empId = activeEmployees.some((em) => em.id === labEmpId) ? labEmpId : activeEmployees[0]?.id || '';
  const woNumber = openWorkOrders.some((w) => w.woNumber === labWo) ? labWo : openWorkOrders[0]?.woNumber || '';
  const steps = openWorkOrders.find((w) => w.woNumber === woNumber)?.routing || [];
  const totalLabourCost = state.labourEntries.reduce((s, l) => s + l.totalCost, 0);
  const totalHours = state.labourEntries.reduce((s, l) => s + l.regularHours + l.overtimeHours, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Employees & Labour Cost Tracking
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Manage shopfloor employees, hourly rates, and production time entries with automatic duplicate-entry protection.
          </p>
        </div>
        <div className="flex items-center gap-4 font-mono tabular-nums text-xs bg-white border border-slate-200 rounded-lg px-4 py-2">
          <span>Logged: <strong>{totalHours} hrs</strong></span>
          <span className="text-slate-300">|</span>
          <span>Labour Cost: <strong>{formatINR(totalLabourCost)}</strong></span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Employee Master */}
        <section className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {editingEmpId ? `Edit Employee (${editingEmpId})` : 'Add Employee'}
            </h3>
            {editingEmpId && (
              <button
                type="button"
                onClick={() => {
                  setEditingEmpId(undefined);
                  setEmpName('');
                  setEmpDesig('');
                  setEmpSkills('');
                  setEmpRate(200);
                }}
                className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                + New
              </button>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!empName.trim()) return;
              const res = upsertEmployee({
                id: editingEmpId,
                name: empName.trim(),
                designation: empDesig.trim() || 'Operator',
                department: empDept,
                skills: empSkills.trim() || 'General Production',
                hourlyRate: empRate,
                shift: empShift,
                status: empStatus,
              });
              if (!res.ok) return;
              setEditingEmpId(undefined);
              setEmpStatus('Active');
              setEmpName('');
              setEmpDesig('');
              setEmpSkills('');
            }}
            className="grid grid-cols-2 gap-2.5 text-xs"
          >
            <input type="text" required placeholder="Full Name" value={empName} onChange={(e) => setEmpName(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5" />
            <input type="text" placeholder="Designation" value={empDesig} onChange={(e) => setEmpDesig(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5" />
            <input type="text" placeholder="Skills (e.g. CNC, Grinding)" value={empSkills} onChange={(e) => setEmpSkills(e.target.value)} className="col-span-2 rounded border border-slate-300 px-2.5 py-1.5" />
            <select aria-label="Department" value={empDept} onChange={(e) => setEmpDept(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5">
              <option value="Machining">Machining</option>
              <option value="Assembly">Assembly</option>
              <option value="Quality Control">Quality Control</option>
              <option value="Logistics">Logistics</option>
            </select>
            <input type="number" min={50} step="any" value={empRate} onChange={(e) => setEmpRate(Number(e.target.value))} placeholder="₹/hr" aria-label="Hourly Rate" className="rounded border border-slate-300 px-2.5 py-1.5 font-mono" />
            <select aria-label="Default Shift" value={empShift} onChange={(e) => setEmpShift(e.target.value)} className="col-span-2 rounded border border-slate-300 px-2.5 py-1.5">
              <option value="Shift A (06:00 - 14:00)">Shift A (06:00 - 14:00)</option>
              <option value="Shift B (14:00 - 22:00)">Shift B (14:00 - 22:00)</option>
              <option value="Shift C (22:00 - 06:00)">Shift C (22:00 - 06:00)</option>
            </select>
            <select aria-label="Employee status" value={empStatus} onChange={(e) => setEmpStatus(e.target.value as Employee['status'])} className="col-span-2 rounded border border-slate-300 px-2.5 py-1.5">
              <option>Active</option>
              <option>On Leave</option>
              <option>Inactive</option>
            </select>
            <button type="submit" className="col-span-2 px-3 py-2 rounded bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer">
              {editingEmpId ? 'Update Employee' : 'Save Employee'}
            </button>
          </form>

          <div className="divide-y divide-slate-100 text-xs pt-2">
            {state.employees.map((em) => (
              <div key={em.id} className="py-2.5 flex justify-between items-center gap-2">
                <div>
                  <p className="font-semibold text-slate-900">{em.name} · <span className="font-normal text-slate-500">{em.designation}</span></p>
                  <p className="text-[11px] text-slate-500">{em.department} · {em.skills}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-bold text-slate-900">₹{em.hourlyRate}/hr</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEmpId(em.id);
                      setEmpName(em.name);
                      setEmpDesig(em.designation);
                      setEmpDept(em.department);
                      setEmpSkills(em.skills);
                      setEmpRate(em.hourlyRate);
                      setEmpShift(em.shift);
                      setEmpStatus(em.status);
                    }}
                    className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Labour Entries */}
        <section className="lg:col-span-7 space-y-5">
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Record Working Hours (Overlap Protected)</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const woObj = openWorkOrders.find((w) => w.woNumber === woNumber);
                addLabourEntry({
                  date: labDate,
                  orderId: woObj?.orderId,
                  woNumber,
                  operationCode: steps.some((r) => r.opCode === labOp) ? labOp : steps[0]?.opCode || labOp,
                  employeeId: empId,
                  shift: labShift,
                  regularHours: labReg,
                  overtimeHours: labOt,
                  completedQty: labDoneQty,
                  remarks: 'Logged from Workforce module',
                });
              }}
              className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end text-xs"
            >
              <div>
                <label htmlFor="wf-date" className="block font-semibold text-slate-600 mb-0.5">Date</label>
                <input id="wf-date" type="date" value={labDate} onChange={(e) => setLabDate(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
              </div>
              <div>
                <label htmlFor="wf-emp" className="block font-semibold text-slate-600 mb-0.5">Employee</label>
                <select id="wf-emp" value={empId} onChange={(e) => setLabEmpId(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  {activeEmployees.map((em) => <option key={em.id} value={em.id}>{em.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="wf-wo" className="block font-semibold text-slate-600 mb-0.5">Work Order</label>
                <select id="wf-wo" value={woNumber} onChange={(e) => setLabWo(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono">
                  {openWorkOrders.map((w) => <option key={w.woNumber} value={w.woNumber}>{w.woNumber}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="wf-op" className="block font-semibold text-slate-600 mb-0.5">Op Code</label>
                <select id="wf-op" value={steps.some((r) => r.opCode === labOp) ? labOp : steps[0]?.opCode} onChange={(e) => setLabOp(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  {steps.map((r) => <option key={r.seqNo} value={r.opCode}>{r.opName}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="wf-hrs" className="block font-semibold text-slate-600 mb-0.5">Reg / OT Hrs</label>
                <div className="grid grid-cols-2 gap-1">
                  <input id="wf-hrs" type="number" min={0} step="any" value={labReg} onChange={(e) => setLabReg(Number(e.target.value))} className="w-full rounded border border-slate-300 px-1.5 py-1.5 font-mono" />
                  <input type="number" min={0} step="any" value={labOt} onChange={(e) => setLabOt(Number(e.target.value))} aria-label="Overtime Hours" className="w-full rounded border border-slate-300 px-1.5 py-1.5 font-mono" />
                </div>
              </div>
              <div>
                <label htmlFor="wf-qty" className="block font-semibold text-slate-600 mb-0.5">Qty Done</label>
                <input id="wf-qty" type="number" min={0} step="any" value={labDoneQty} onChange={(e) => setLabDoneQty(Number(e.target.value))} className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono" />
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label htmlFor="wf-shift" className="block font-semibold text-slate-600 mb-0.5">Shift</label>
                <select id="wf-shift" value={labShift} onChange={(e) => setLabShift(e.target.value)} className="w-full rounded border border-slate-300 px-2 py-1.5">
                  <option value="Shift A (06:00 - 14:00)">Shift A (06:00 - 14:00)</option>
                  <option value="Shift B (14:00 - 22:00)">Shift B (14:00 - 22:00)</option>
                  <option value="Shift C (22:00 - 06:00)">Shift C (22:00 - 06:00)</option>
                </select>
              </div>
              <button type="submit" className="col-span-2 px-3 py-1.5 rounded bg-slate-900 text-white font-semibold cursor-pointer">Log Hours</button>
            </form>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Employee</th>
                    <th className="py-2.5 px-3">WO / Order</th>
                    <th className="py-2.5 px-3 text-right">Hours</th>
                    <th className="py-2.5 px-3 text-right">Cost</th>
                    <th className="py-2.5 px-3"><span className="sr-only">Action</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {state.labourEntries.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-3">{formatDateDDMMMYYYY(l.date)}</td>
                      <td className="py-2.5 px-3 font-sans font-semibold">{l.employeeName}</td>
                      <td className="py-2.5 px-3">{l.woNumber} ({l.operationCode})</td>
                      <td className="py-2.5 px-3 text-right">{l.regularHours}h + {l.overtimeHours}h OT</td>
                      <td className="py-2.5 px-3 text-right font-bold">{formatINR(l.totalCost)}</td>
                      <td className="py-2.5 px-3 text-right font-sans">
                        {l.reversed ? 'Reversed' : l.reversalOf ? 'Reversal' : can('manage_workforce') && <ReasonButton label="Reverse" title={`Reverse ${l.id}`} onConfirm={(r) => reverseEntry('labour', l.id, r)} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
