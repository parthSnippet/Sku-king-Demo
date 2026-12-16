import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatINR, formatNum } from '../data/initialErpData';

export function MaterialsWastagePage() {
  const { state, commitMaterialIssue, restockMaterial } = useErp();

  const [selectedRmCode, setSelectedRmCode] = useState(
    state.rawMaterials[0]?.code || 'SKP-RM-00001'
  );
  const [targetWoNumber, setTargetWoNumber] = useState(
    state.workOrders[0]?.woNumber || 'SKP-WO-2026-00101'
  );
  const [stdQty, setStdQty] = useState<number>(450);
  const [openingQty, setOpeningQty] = useState<number>(420);
  const [additionalQty, setAdditionalQty] = useState<number>(65);
  const [returnedQty, setReturnedQty] = useState<number>(18);
  const [wastageQty, setWastageQty] = useState<number>(19);
  const [scrapType, setScrapType] = useState('Reusable Scrap (Granule/Trim Regrind)');

  const selectedRm = useMemo(
    () => state.rawMaterials.find((r) => r.code === selectedRmCode) || state.rawMaterials[0],
    [state.rawMaterials, selectedRmCode]
  );

  const calc = useMemo(() => {
    const consumed = Math.max(0, openingQty + additionalQty - returnedQty);
    const totalInput = openingQty + additionalQty;
    const wastagePct = totalInput > 0 ? ((wastageQty / totalInput) * 100).toFixed(2) : '0.00';
    const varianceKg = consumed - stdQty;
    const rate = selectedRm?.ratePerKg || 0;
    const actualCost = consumed * rate;
    const varianceCost = varianceKg * rate;
    return {
      consumed,
      wastagePct,
      varianceKg,
      actualCost,
      varianceCost,
      excessAlert: varianceKg > 0,
    };
  }, [openingQty, additionalQty, returnedQty, wastageQty, stdQty, selectedRm]);

  const lowStockItems = useMemo(
    () => state.rawMaterials.filter((rm) => rm.stockKg < rm.minStockKg),
    [state.rawMaterials]
  );

  const totalWastageCost = useMemo(
    () =>
      state.wastageLogs.reduce(
        (sum, log) => sum + Math.round(log.wastageQty * log.ratePerUnit),
        0
      ),
    [state.wastageLogs]
  );

  const handleCommit = () => {
    if (!selectedRm) return;
    commitMaterialIssue({
      rmCode: selectedRm.code,
      openingQty,
      additionalQty,
      returnedQty,
      wastageQty,
      scrapType,
      woNumber: targetWoNumber,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
          Raw Material Consumption & Wastage Control
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Calculate net material usage, post warehouse issues directly to work orders, monitor reorder alerts, and audit scrap costs.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Consumption & Variance Calculator */}
        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Material Consumption & Variance Calculator
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Formula: Consumed = Opening Issued + Additional Issued − Unused Returned
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 shrink-0">SKP-MI-2026</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="calc-rm" className="block text-xs font-semibold text-slate-700 mb-1">
                Raw Material
              </label>
              <select
                id="calc-rm"
                value={selectedRmCode}
                onChange={(e) => setSelectedRmCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {state.rawMaterials.map((rm) => (
                  <option key={rm.code} value={rm.code}>
                    {rm.code} — {rm.name} ({formatINR(rm.ratePerKg)}/kg)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="calc-wo" className="block text-xs font-semibold text-slate-700 mb-1">
                Assign to Work Order
              </label>
              <select
                id="calc-wo"
                value={targetWoNumber}
                onChange={(e) => setTargetWoNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {state.workOrders.map((wo) => (
                  <option key={wo.woNumber} value={wo.woNumber}>
                    {wo.woNumber} ({wo.batchNumber})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="calc-std" className="block text-xs font-semibold text-slate-700 mb-1">
                Standard BOM Qty (kg)
              </label>
              <input
                id="calc-std"
                type="number"
                min={0}
                step="1"
                value={stdQty}
                onChange={(e) => setStdQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="calc-open" className="block text-xs font-semibold text-slate-700 mb-1">
                Opening Issued (kg)
              </label>
              <input
                id="calc-open"
                type="number"
                min={0}
                step="1"
                value={openingQty}
                onChange={(e) => setOpeningQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="calc-add" className="block text-xs font-semibold text-slate-700 mb-1">
                Additional Issued (kg)
              </label>
              <input
                id="calc-add"
                type="number"
                min={0}
                step="1"
                value={additionalQty}
                onChange={(e) => setAdditionalQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="calc-ret" className="block text-xs font-semibold text-slate-700 mb-1">
                Unused Returned (kg)
              </label>
              <input
                id="calc-ret"
                type="number"
                min={0}
                step="1"
                value={returnedQty}
                onChange={(e) => setReturnedQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="calc-wst" className="block text-xs font-semibold text-slate-700 mb-1">
                Trim / Wastage (kg)
              </label>
              <input
                id="calc-wst"
                type="number"
                min={0}
                step="0.5"
                value={wastageQty}
                onChange={(e) => setWastageQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label htmlFor="calc-scrap" className="block text-xs font-semibold text-slate-700 mb-1">
                Scrap Classification
              </label>
              <select
                id="calc-scrap"
                value={scrapType}
                onChange={(e) => setScrapType(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="Reusable Scrap (Granule/Trim Regrind)">
                  Reusable (Granule / Trim Regrind)
                </option>
                <option value="Non-Reusable Scrap (Contaminated/Rejected)">
                  Non-Reusable (Contaminated / Rejected)
                </option>
              </select>
            </div>
          </div>

          {/* Live Output Panel */}
          <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
              <span className="text-xs font-mono text-slate-400">Live Reconciliation Result</span>
              <span
                className={`text-xs font-semibold ${
                  calc.excessAlert ? 'text-rose-300' : 'text-emerald-300'
                }`}
              >
                {calc.excessAlert ? 'Excess Consumption Alert' : 'Within BOM Standard'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
              <div>
                <p className="text-xs text-slate-400">Net Consumed</p>
                <p className="text-base font-bold text-white mt-0.5">
                  {formatNum(calc.consumed)} kg
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">BOM Variance</p>
                <p
                  className={`text-base font-bold mt-0.5 ${
                    calc.varianceKg > 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {calc.varianceKg >= 0 ? '+' : ''}
                  {formatNum(calc.varianceKg)} kg
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Wastage %</p>
                <p className="text-base font-bold text-amber-300 mt-0.5">{calc.wastagePct}%</p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Material Cost</p>
                <p className="text-base font-bold text-cyan-300 mt-0.5">
                  {formatINR(calc.actualCost)}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-400 tabular-nums">
              Variance Impact:{' '}
              <span className="font-semibold text-slate-200">
                {calc.varianceCost >= 0 ? '+' : ''}
                {formatINR(calc.varianceCost)}
              </span>{' '}
              @ {formatINR(selectedRm?.ratePerKg || 0)}/kg ({selectedRm?.supplier})
            </p>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCommit}
              className="bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold px-4 py-2.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Post Consumption & Wastage
            </button>
          </div>
        </section>

        {/* Raw Material Inventory & Stock Alerts */}
        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-base font-bold text-slate-900">Raw Material Warehouse Stock</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Live stock balances at Shapar WH-01 & WH-02. Use +500 kg to record incoming GRN stock.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 shrink-0">WH-01 / WH-02</span>
          </div>

          <div className="divide-y divide-slate-100">
            {state.rawMaterials.map((rm) => {
              const isLow = rm.stockKg < rm.minStockKg;
              return (
                <div
                  key={rm.code}
                  className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-slate-700">{rm.code}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span
                        className={`font-semibold ${
                          isLow ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {isLow ? 'Low Stock Alert' : 'Healthy Stock'}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-slate-900 mt-0.5">{rm.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {rm.spec} · {rm.supplier} · {rm.warehouse}
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <div className="text-left sm:text-right tabular-nums">
                      <p className="font-mono text-sm font-bold text-slate-900">
                        {formatNum(rm.stockKg)} kg
                      </p>
                      <p className="text-xs text-slate-500">
                        Min {formatNum(rm.minStockKg)} kg · {formatINR(rm.ratePerKg)}/kg
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => restockMaterial(rm.code, 500)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>500 kg</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className={`rounded-lg border p-3.5 text-xs ${
              lowStockItems.length > 0
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-950'
            }`}
          >
            {lowStockItems.length > 0 ? (
              <p>
                <strong>Purchase Requisition Triggered:</strong>{' '}
                {lowStockItems.map((i) => `${i.code} (${formatNum(i.stockKg)} kg left)`).join(' · ')}
              </p>
            ) : (
              <p>
                <strong>All Material Batches Healthy:</strong> Every raw material is above minimum reorder levels.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Wastage & Scrap Ledger */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">Stage Wastage & Scrap Ledger</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracks cutting trim, printing rejections, and financial impact across all batches.
            </p>
          </div>
          <span className="font-mono text-xs font-bold text-rose-700 tabular-nums">
            Total Wastage Cost: {formatINR(totalWastageCost)}
          </span>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">Wastage ID & Order</th>
                <th className="py-3 px-4">Stage & Category</th>
                <th className="py-3 px-4">Scrap Classification</th>
                <th className="py-3 px-4 text-right">Input Qty</th>
                <th className="py-3 px-4 text-right">Wastage Qty</th>
                <th className="py-3 px-4 text-right">Wastage %</th>
                <th className="py-3 px-4 text-right">Cost Impact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {state.wastageLogs.map((w) => {
                const pct = ((w.wastageQty / (w.inputQty || 1)) * 100).toFixed(2);
                const cost = Math.round(w.wastageQty * w.ratePerUnit);
                const isReusable = w.scrapType.startsWith('Reusable');

                return (
                  <tr key={w.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-xs font-bold text-slate-900">{w.id}</div>
                      <div className="font-mono text-xs text-blue-700 mt-0.5">{w.woNumber}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{w.stageName}</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {w.category} · {w.loggedAt}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block border text-xs font-medium px-2.5 py-0.5 rounded-md ${
                          isReusable
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {w.scrapType}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums">{formatNum(w.inputQty)}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-bold text-rose-700">
                      {formatNum(w.wastageQty)}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">{pct}%</td>
                    <td className="py-3 px-4 text-right tabular-nums font-bold text-slate-900">
                      {formatINR(cost)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-200">
          {state.wastageLogs.map((w) => {
            const pct = ((w.wastageQty / (w.inputQty || 1)) * 100).toFixed(2);
            const cost = Math.round(w.wastageQty * w.ratePerUnit);
            return (
              <div key={w.id} className="p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-900">{w.id}</span>
                  <span className="font-mono font-semibold text-blue-700">{w.woNumber}</span>
                </div>
                <p className="text-sm font-bold text-slate-900">{w.stageName}</p>
                <p className="text-slate-600">
                  {w.category} · {w.scrapType}
                </p>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 tabular-nums">
                  <div>
                    <span className="text-slate-400 block">Wastage</span>
                    <strong className="text-rose-700">
                      {formatNum(w.wastageQty)} ({pct}%)
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Input</span>
                    <strong className="text-slate-800">{formatNum(w.inputQty)}</strong>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 block">Cost Impact</span>
                    <strong className="text-slate-900">{formatINR(cost)}</strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
