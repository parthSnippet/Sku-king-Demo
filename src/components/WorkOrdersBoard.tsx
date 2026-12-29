import { useMemo, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Plus, TriangleAlert } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY, formatINR, formatQty, getStatusStyle } from '../data/initialErpData';
import { WorkOrder } from '../types/erp';
import { getWorkOrderCompletionStats, isOpenWorkOrder } from '../utils/lotEngine';
import { availableStock, isLowStock } from '../utils/orderProgress';
import { Badge, Btn, Card, DataTable, inputClass, Stat } from './ui';

const share = (part: number, whole: number) => (whole > 0 ? Number(((part / whole) * 100).toFixed(2)) : 0);

/** The work orders of the financial year, with their quantities, wastage and low stock. */
export function WorkOrdersBoard() {
  const { state, openMesForWorkOrder, openMoveModal, reconciliationAudit, canOpen, can, setIsNewOrderModalOpen } = useErp();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [product, setProduct] = useState('');

  const rows = useMemo(
    () =>
      state.workOrders
        .filter((w) => w.fy === state.selectedFy)
        .map((wo) => ({ wo, item: state.items.find((i) => i.code === wo.productCode), stats: getWorkOrderCompletionStats(wo, state.jobLots, state.items) })),
    [state.workOrders, state.selectedFy, state.jobLots, state.items]
  );

  const kpis = useMemo(() => {
    const open = rows.filter((r) => isOpenWorkOrder(r.wo));
    const inPieces = rows.filter((r) => r.wo.uom === 'pcs');
    const requiredPcs = inPieces.filter((r) => r.wo.status !== 'Cancelled').reduce((s, r) => s + r.wo.requiredQty, 0);
    const wastage = state.wastageLogs.filter((l) => l.fy === state.selectedFy);
    // Pieces and kilograms are never added together.
    const wasted = (uom: 'pcs' | 'kg') => wastage.filter((l) => l.uom === uom).reduce((s, l) => s + l.wastageQty, 0);
    const worked = (uom: 'pcs' | 'kg') => wastage.filter((l) => l.uom === uom).reduce((s, l) => s + l.inputQty, 0);
    const consumedKg = state.materialIssues.filter((m) => m.fy === state.selectedFy && m.uom === 'kg').reduce((s, m) => s + m.consumedQty, 0);
    const lots = reconciliationAudit.identities.filter((id) => rows.some((r) => r.wo.woNumber === id.woNo));
    return {
      active: open.filter((r) => r.wo.status !== 'Completed').length,
      requiredPcs,
      finishedPcs: inPieces.reduce((s, r) => s + r.stats.completedQty, 0),
      wipValue: open.reduce((s, r) => s + r.stats.wipValueInr, 0),
      finishedValue: rows.reduce((s, r) => s + r.stats.fgValueInr, 0),
      pcsWasted: wasted('pcs'),
      pcsPct: share(wasted('pcs'), worked('pcs') || requiredPcs),
      kgWasted: wasted('kg'),
      kgPct: share(wasted('kg'), consumedKg || worked('kg')),
      wastageValue: wastage.reduce((s, l) => s + l.wastageQty * l.ratePerUnit, 0),
      lots: lots.length,
      lotsWrong: lots.filter((i) => !i.isValid).length,
    };
  }, [rows, state.wastageLogs, state.materialIssues, state.selectedFy, reconciliationAudit.identities]);

  const q = search.trim().toLowerCase();
  const shown = rows.filter(
    ({ wo, item }) =>
      (!status || wo.status === status) &&
      (!product || wo.productCode === product) &&
      (!q || `${wo.woNumber} ${wo.batchNumber} ${wo.customer} ${wo.soRef} ${item?.name || ''}`.toLowerCase().includes(q))
  );
  const lowStock = state.items.filter(isLowStock);
  const amount = (n: number, wo: WorkOrder) => formatQty(n, wo.uom);

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3" aria-label={`Figures of ${state.selectedFy}`}>
        <Stat label="Open work orders" value={`${kpis.active} of ${rows.length}`} note={`${formatQty(kpis.finishedPcs)} of ${formatQty(kpis.requiredPcs)} pcs finished`} />
        <Stat label="Value of work in progress" value={formatINR(kpis.wipValue)} note={`Finished goods made: ${formatINR(kpis.finishedValue)}`} />
        <Stat
          label="Wastage"
          value={`${kpis.pcsPct}% of pieces, ${kpis.kgPct}% of kg`}
          note={`${formatQty(kpis.pcsWasted, 'pcs')} pcs and ${formatQty(kpis.kgWasted, 'kg')} kg, worth ${formatINR(kpis.wastageValue)}`}
        />
        <Stat
          label="Lot check"
          value={
            <span className="inline-flex items-center gap-1.5">
              {kpis.lotsWrong === 0 ? <CheckCircle2 className="w-5 h-5 text-emerald-700" /> : <TriangleAlert className="w-5 h-5 text-rose-700" />}
              {kpis.lotsWrong === 0 ? `All ${kpis.lots} correct` : `${kpis.lotsWrong} wrong`}
            </span>
          }
          note="Waiting, in work, finished, scrap and returned units add up to what was started"
        />
      </section>

      <Card
        title={`Work orders, ${state.selectedFy}`}
        action={can('manage_production') ? <Btn tone="primary" onClick={() => setIsNewOrderModalOpen(true)}><Plus className="w-4 h-4" /> New Work Order</Btn> : undefined}
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-3xl">
          <input type="search" aria-label="Search work orders" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number, customer, product" className={inputClass} />
          <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}>
            <option value="">All statuses</option>
            {['Planned', 'Material Pending', 'Ready for Production', 'In Progress', 'On Hold', 'Quality Inspection', 'Rework Required', 'Completed', 'Closed', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}
          </select>
          <select aria-label="Filter by product" value={product} onChange={(e) => setProduct(e.target.value)} className={inputClass}>
            <option value="">All products</option>
            {state.items.filter((i) => i.type !== 'raw').map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}
          </select>
        </div>
        <DataTable
          rows={shown}
          rowKey={({ wo }) => wo.woNumber}
          empty={`No work order of ${state.selectedFy} matches.`}
          onRowClick={canOpen('mes') ? ({ wo }) => openMesForWorkOrder(wo.woNumber) : undefined}
          columns={[
            { label: 'Work order', render: ({ wo }) => <><strong className="whitespace-nowrap text-blue-800">{wo.woNumber}</strong><span className="block text-slate-600">{formatDateDDMMMYYYY(wo.createdAt)}</span></> },
            { label: 'Customer and product', render: ({ wo, item }) => <><strong>{wo.customer}</strong><span className="block text-slate-600">{item?.name || wo.productCode}</span></> },
            { label: 'Needed', num: true, render: ({ wo }) => `${amount(wo.requiredQty, wo)} ${wo.uom}` },
            { label: 'Waiting', num: true, render: ({ wo, stats }) => amount(stats.freeQty, wo) },
            { label: 'In work', num: true, render: ({ wo, stats }) => amount(stats.wipQty, wo) },
            { label: 'Finished', num: true, render: ({ wo, stats }) => <strong>{amount(stats.completedQty, wo)} ({stats.completionPct}%)</strong> },
            { label: 'Status', render: ({ wo }) => <Badge className={getStatusStyle(wo.status)}>{wo.status}</Badge> },
            {
              label: '',
              render: ({ wo, stats }) =>
                can('record_production') && isOpenWorkOrder(wo) && stats.freeQty + stats.wipQty > 0 ? (
                  <Btn onClick={(e) => { e.stopPropagation(); openMoveModal(wo.woNumber); }}><ArrowRightLeft className="w-3.5 h-3.5" /> Move units</Btn>
                ) : null,
            },
          ]}
        />
      </Card>

      {lowStock.length > 0 && (
        <Card title={`Stock below the minimum (${lowStock.length})`}>
          <DataTable
            rows={lowStock}
            rowKey={(i) => i.code}
            empty=""
            columns={[
              { label: 'Material', render: (i) => <><strong>{i.name}</strong><span className="block text-slate-600">{i.code}</span></> },
              { label: 'Available', num: true, render: (i) => <strong className="text-rose-700">{formatQty(availableStock(i), i.uom)} {i.uom}</strong> },
              { label: 'Minimum', num: true, render: (i) => `${formatQty(i.minStock, i.uom)} ${i.uom}` },
              { label: 'Supplier', render: (i) => i.supplier || '-' },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
