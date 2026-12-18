import React, { useMemo, useState } from 'react';
import { PackageCheck, Plus, Recycle } from 'lucide-react';
import { CellColorKey } from '../components/CellColorKey';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatQty,
} from '../data/initialErpData';
import {
  computeThreeBucketStock,
  getCellKindStyle,
  getLatestBomForItem,
  roundByUom,
} from '../utils/lotEngine';

export function MaterialsWastagePage() {
  const {
    state,
    setSelectedMaterialWoId,
    commitMaterialIssue,
    restockItem,
  } = useErp();

  const [bucketFilter, setBucketFilter] = useState<'ALL' | 'raw' | 'part' | 'finished'>('ALL');
  const [restockInputs, setRestockInputs] = useState<Record<string, number>>({});

  // Scope Work Order selector to selectedFy (with fallback to all if FY empty)
  const fyWorkOrders = useMemo(() => {
    const list = state.workOrders.filter((w) => w.fy === state.selectedFy && w.status !== 'Closed');
    return list.length > 0 ? list : state.workOrders;
  }, [state.workOrders, state.selectedFy]);

  const targetWo = useMemo(
    () =>
      fyWorkOrders.find((w) => w.woNumber === state.selectedMaterialWoId) ||
      fyWorkOrders[0] ||
      state.workOrders[0],
    [fyWorkOrders, state.selectedMaterialWoId, state.workOrders]
  );

  const issuableItems = useMemo(
    () => state.items.filter((i) => i.type === 'raw' || i.type === 'part'),
    [state.items]
  );

  const [selectedItemCode, setSelectedItemCode] = useState(
    issuableItems[0]?.code || 'SKP-RM-00001'
  );
  const [openingQty, setOpeningQty] = useState<number>(420);
  const [additionalQty, setAdditionalQty] = useState<number>(65);
  const [returnedQty, setReturnedQty] = useState<number>(18);
  const [wastageQty, setWastageQty] = useState<number>(12);
  const [scrapType, setScrapType] = useState('Reusable Scrap (Trim Regrind)');

  const selectedItem = useMemo(
    () => state.items.find((i) => i.code === selectedItemCode) || issuableItems[0],
    [state.items, selectedItemCode, issuableItems]
  );

  // Three-bucket stock calculation
  const stockBuckets = useMemo(
    () =>
      computeThreeBucketStock(
        state.items,
        state.workOrders,
        state.jobLots,
        state.operations
      ).filter((row) => bucketFilter === 'ALL' || row.item.type === bucketFilter),
    [state.items, state.workOrders, state.jobLots, state.operations, bucketFilter]
  );

  // Material consumption preview (Bug 5 fix: deduct consumed ONCE)
  const preview = useMemo(() => {
    const uom = selectedItem?.uom || 'kg';
    const consumed = roundByUom(
      Math.max(0, (openingQty || 0) + (additionalQty || 0) - (returnedQty || 0)),
      uom
    );
    const currentFree = selectedItem ? selectedItem.stockFree : 0;
    const projectedFree = roundByUom(Math.max(0, currentFree - consumed), uom);

    const bom = targetWo
      ? getLatestBomForItem(targetWo.productCode, state.boms, targetWo.createdAt)
      : undefined;
    const bomLine = bom?.lines.find((l) => l.childItemCode === selectedItem?.code);
    const stdBomNeed =
      bomLine && targetWo
        ? roundByUom(targetWo.requiredQty * bomLine.qtyPer, uom)
        : 0;
    const variance = stdBomNeed > 0 ? roundByUom(consumed - stdBomNeed, uom) : 0;

    return {
      uom,
      consumed,
      currentFree,
      projectedFree,
      stdBomNeed,
      variance,
      wastageCost: Math.round((wastageQty || 0) * (selectedItem?.unitRate || 0)),
    };
  }, [selectedItem, openingQty, additionalQty, returnedQty, wastageQty, targetWo, state.boms]);

  const fyMaterialIssues = useMemo(
    () => state.materialIssues.filter((m) => m.fy === state.selectedFy),
    [state.materialIssues, state.selectedFy]
  );

  const fyWastageLogs = useMemo(
    () => state.wastageLogs.filter((w) => w.fy === state.selectedFy),
    [state.wastageLogs, state.selectedFy]
  );

  const wastageSummary = useMemo(() => {
    const pcsTotal = fyWastageLogs
      .filter((w) => w.uom === 'pcs')
      .reduce((s, w) => s + w.wastageQty, 0);
    const kgTotal = fyWastageLogs
      .filter((w) => w.uom === 'kg')
      .reduce((s, w) => s + w.wastageQty, 0);
    const totalCostInr = fyWastageLogs.reduce(
      (s, w) => s + w.wastageQty * w.ratePerUnit,
      0
    );
    return { pcsTotal, kgTotal, totalCostInr };
  }, [fyWastageLogs]);

  const handleIssueSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetWo || !selectedItem) return;
    commitMaterialIssue({
      woNumber: targetWo.woNumber,
      itemCode: selectedItem.code,
      openingQty,
      additionalQty,
      returnedQty,
      wastageQty,
      scrapType,
    });
  };

  const qtyStep = selectedItem?.uom === 'pcs' ? 1 : 0.1;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Materials, 3-Bucket Stock & Wastage Ledger ({state.selectedFy})
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Tracks inventory across Free Warehouse, Allocated to Orders, and WIP by Stage. Material postings target an explicitly selected Work Order.
          </p>
        </div>
        <CellColorKey compact />
      </div>

      {/* THREE-BUCKET STOCK VIEW */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-blue-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Inventory in Three Buckets (Free / Allocated to Orders / WIP by Stage)
              </h3>
              <p className="text-xs text-slate-500">
                Allocated = Free Ready queue on open orders; WIP by Stage = quantities active in shopfloor operations.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="bucket-filter" className="text-xs font-semibold text-slate-600">
              Filter:
            </label>
            <select
              id="bucket-filter"
              value={bucketFilter}
              onChange={(e) =>
                setBucketFilter(e.target.value as 'ALL' | 'raw' | 'part' | 'finished')
              }
              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Items</option>
              <option value="raw">Raw Materials</option>
              <option value="part">Sub-Parts</option>
              <option value="finished">Finished Goods</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="py-3 px-4">Item & UOM</th>
                <th className="py-3 px-4 text-right whitespace-nowrap bg-sky-50/60">
                  1. Free (Warehouse)
                </th>
                <th className="py-3 px-4 text-right whitespace-nowrap bg-blue-50/60">
                  2. Allocated to Orders
                </th>
                <th className="py-3 px-4 bg-amber-50/50">3. WIP by Stage</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Tracked</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Receive Stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stockBuckets.map((row) => {
                const step = row.item.uom === 'pcs' ? 1 : 0.1;
                const addVal = restockInputs[row.item.code] ?? (row.item.uom === 'pcs' ? 100 : 250);
                return (
                  <tr key={row.item.code} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <p className="font-mono font-bold text-slate-900">{row.item.code}</p>
                      <p className="text-slate-700 truncate max-w-[230px]">{row.item.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {row.item.warehouse} · Min {formatQty(row.item.minStock, row.item.uom)}{' '}
                        {row.item.uom}
                      </p>
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        row.freeWarehouseQty < row.item.minStock
                          ? 'text-rose-700 font-bold bg-rose-50/40'
                          : 'text-slate-900 font-semibold'
                      }`}
                    >
                      {formatQty(row.freeWarehouseQty, row.item.uom)} {row.item.uom}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap text-blue-900 font-semibold">
                      {formatQty(row.allocatedToOrdersQty, row.item.uom)} {row.item.uom}
                    </td>
                    <td className="py-3 px-4 min-w-[220px]">
                      {row.wipTotalQty === 0 ? (
                        <span className="text-slate-400 font-mono">0 {row.item.uom}</span>
                      ) : (
                        <div className="space-y-0.5 font-mono text-[11px]">
                          <p className="font-bold text-amber-900 tabular-nums">
                            Total WIP: {formatQty(row.wipTotalQty, row.item.uom)} {row.item.uom}
                          </p>
                          {row.wipStageBreakdown.map((b) => (
                            <p key={b.label} className="text-slate-600 tabular-nums">
                              • {b.label}: <strong>{formatQty(b.qty, row.item.uom)}</strong>
                            </p>
                          ))}
                        </div>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                        'formula'
                      )}`}
                    >
                      {formatQty(row.totalTrackedQty, row.item.uom)} {row.item.uom}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <input
                          type="number"
                          min={step}
                          step={step}
                          aria-label={`Add stock qty for ${row.item.code}`}
                          value={addVal}
                          onChange={(e) =>
                            setRestockInputs((prev) => ({
                              ...prev,
                              [row.item.code]: Number(e.target.value),
                            }))
                          }
                          className={`w-20 rounded border px-2 py-1 text-right font-mono ${getCellKindStyle(
                            'user'
                          )}`}
                        />
                        <button
                          type="button"
                          onClick={() => restockItem(row.item.code, addVal)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* MATERIAL CONSUMPTION CALCULATOR (Selected WO + Single Deduction) + ISSUE LOG */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-5 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900">
              Post Material Consumption to Work Order
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Consumed = Opening + Additional − Returned. Deducted once from Free Stock and booked to the selected Work Order.
            </p>
          </div>

          <form onSubmit={handleIssueSubmit} className="space-y-3">
            <div>
              <label htmlFor="mat-wo-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Target Work Order
              </label>
              <select
                id="mat-wo-select"
                value={targetWo?.woNumber || ''}
                onChange={(e) => setSelectedMaterialWoId(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                {fyWorkOrders.map((wo) => (
                  <option key={wo.woNumber} value={wo.woNumber}>
                    {wo.woNumber} — {wo.customer} ({wo.productCode})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="mat-item-select" className="block text-xs font-semibold text-slate-700 mb-1">
                Raw Material / Sub-Part
              </label>
              <select
                id="mat-item-select"
                value={selectedItem?.code || ''}
                onChange={(e) => setSelectedItemCode(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                {issuableItems.map((it) => (
                  <option key={it.code} value={it.code}>
                    {it.code} — {it.name} ({formatQty(it.stockFree, it.uom)} {it.uom} free)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="mat-open" className="block text-xs font-semibold text-slate-700 mb-1">
                  Opening Issued ({preview.uom})
                </label>
                <input
                  id="mat-open"
                  type="number"
                  min={0}
                  step={qtyStep}
                  value={openingQty}
                  onChange={(e) => setOpeningQty(Number(e.target.value))}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div>
                <label htmlFor="mat-add" className="block text-xs font-semibold text-slate-700 mb-1">
                  Additional Issued ({preview.uom})
                </label>
                <input
                  id="mat-add"
                  type="number"
                  min={0}
                  step={qtyStep}
                  value={additionalQty}
                  onChange={(e) => setAdditionalQty(Number(e.target.value))}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="mat-ret" className="block text-xs font-semibold text-slate-700 mb-1">
                  Returned to Store ({preview.uom})
                </label>
                <input
                  id="mat-ret"
                  type="number"
                  min={0}
                  step={qtyStep}
                  value={returnedQty}
                  onChange={(e) => setReturnedQty(Number(e.target.value))}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <div>
                <label htmlFor="mat-waste" className="block text-xs font-semibold text-slate-700 mb-1">
                  Process Wastage ({preview.uom})
                </label>
                <input
                  id="mat-waste"
                  type="number"
                  min={0}
                  step={qtyStep}
                  value={wastageQty}
                  onChange={(e) => setWastageQty(Number(e.target.value))}
                  className={`w-full rounded-lg border px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="mat-scrap-type" className="block text-xs font-semibold text-slate-700 mb-1">
                Scrap Classification
              </label>
              <select
                id="mat-scrap-type"
                value={scrapType}
                onChange={(e) => setScrapType(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                <option value="Reusable Scrap (Trim Regrind)">Reusable Scrap (Trim Regrind)</option>
                <option value="Reusable Scrap (Granule Regrind)">Reusable Scrap (Granule Regrind)</option>
                <option value="Non-Reusable Scrap">Non-Reusable Scrap</option>
              </select>
            </div>

            {/* Live Single-Deduction Preview */}
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1 font-mono tabular-nums">
              <div className="flex justify-between">
                <span>Net Consumed (Open + Add − Ret):</span>
                <strong>
                  {formatQty(preview.consumed, preview.uom)} {preview.uom}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Free Stock After Posting:</span>
                <strong>
                  {formatQty(preview.projectedFree, preview.uom)} {preview.uom}
                </strong>
              </div>
              {preview.stdBomNeed > 0 && (
                <div className="flex justify-between">
                  <span>Std BOM Req ({targetWo?.woNumber}):</span>
                  <span>
                    {formatQty(preview.stdBomNeed, preview.uom)} {preview.uom} (Var:{' '}
                    {preview.variance >= 0 ? '+' : ''}
                    {formatQty(preview.variance, preview.uom)})
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Wastage Cost ({preview.uom} × ₹/{preview.uom}):</span>
                <strong>{formatINR(preview.wastageCost)}</strong>
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold py-2.5 px-4 rounded-lg cursor-pointer"
            >
              Post Material Issue to {targetWo?.woNumber}
            </button>
          </form>
        </section>

        {/* UOM-Safe Wastage & Material Issue Ledger */}
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Recycle className="w-4 h-4 text-rose-700" />
                <h3 className="text-base font-bold text-slate-900">
                  Wastage & Scrap Ledger ({state.selectedFy})
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
                <span>
                  Pieces: <strong>{formatQty(wastageSummary.pcsTotal, 'pcs')} pcs</strong>
                </span>
                <span>
                  Weight: <strong>{formatQty(wastageSummary.kgTotal, 'kg')} kg</strong>
                </span>
                <span>
                  Same-UOM Cost: <strong>{formatINR(wastageSummary.totalCostInr)}</strong>
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">ID & Date</th>
                    <th className="py-2.5 px-3">WO & Item</th>
                    <th className="py-2.5 px-3">Stage / Classification</th>
                    <th className="py-2.5 px-3 text-right">Scrap Qty (UOM)</th>
                    <th className="py-2.5 px-3 text-right">Unit Rate</th>
                    <th className="py-2.5 px-3 text-right">Cost (Same UOM)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fyWastageLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No wastage entries logged in {state.selectedFy}.
                      </td>
                    </tr>
                  ) : (
                    fyWastageLogs.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                          <p className="font-bold text-slate-900">{w.id}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateDDMMMYYYY(w.loggedAt)}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <p className="font-mono font-semibold text-slate-900">{w.woNumber}</p>
                          <p className="text-[11px] font-mono text-slate-500">{w.itemCode}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-slate-800">{w.stageName}</p>
                          <p className="text-[11px] text-slate-500">{w.scrapType}</p>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-700 tabular-nums whitespace-nowrap">
                          {formatQty(w.wastageQty, w.uom)} {w.uom}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatINR(w.ratePerUnit)}/{w.uom}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                            'formula'
                          )}`}
                        >
                          {formatINR(w.wastageQty * w.ratePerUnit)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                Posted Material Issues ({state.selectedFy})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Issue ID</th>
                    <th className="py-2.5 px-3">Work Order & Item</th>
                    <th className="py-2.5 px-3 text-right">Open / Add / Ret</th>
                    <th className="py-2.5 px-3 text-right">Net Consumed</th>
                    <th className="py-2.5 px-3 text-right">Material Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fyMaterialIssues.map((mi) => (
                    <tr key={mi.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                        <p className="font-bold text-slate-900">{mi.id}</p>
                        <p className="text-[11px] text-slate-500">
                          {formatDateDDMMMYYYY(mi.loggedAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <p className="font-mono font-semibold text-slate-900">{mi.woNumber}</p>
                        <p className="text-[11px] font-mono text-slate-500">{mi.itemCode}</p>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatQty(mi.openingIssued, mi.uom)} + {formatQty(mi.additionalIssued, mi.uom)} −{' '}
                        {formatQty(mi.returnedQty, mi.uom)} {mi.uom}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {formatQty(mi.consumedQty, mi.uom)} {mi.uom}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                          'formula'
                        )}`}
                      >
                        {formatINR(mi.consumedQty * mi.unitRate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
