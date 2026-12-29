import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ClipboardCheck,
  History,
  PackageCheck,
  Plus,
  Recycle,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { CellColorKey } from '../components/CellColorKey';
import { Allowed } from '../components/ui';
import { useErp } from '../context/ErpContext';
import {
  formatDateDDMMMYYYY,
  formatINR,
  formatRate,
  formatQty,
} from '../data/initialErpData';
import { InventoryCategory, InventoryTxnType, Uom } from '../types/erp';
import { calculateOrderMrp } from '../utils/costingEngine';
import { canDeleteInventoryItem } from '../utils/erpTransactions';
import {
  computeThreeBucketStock,
  getCellKindStyle,
  getLatestBomForItem,
  isOpenWorkOrder,
  roundByUom,
} from '../utils/lotEngine';
import { availableStock, isLowStock, newestTransactions } from '../utils/orderProgress';

const INVENTORY_CATEGORIES: InventoryCategory[] = [
  'Raw Materials',
  'Components',
  'Work In Progress (WIP)',
  'Semi-Finished Goods',
  'Finished Goods',
  'Packaging Materials',
  'Consumables',
  'Rejected Materials',
  'Scrap',
];

const INVENTORY_OP_TYPES: InventoryTxnType[] = [
  'Stock In',
  'Stock Out',
  'Stock Adjustment',
  'Stock Transfer',
  'Stock Reservation',
  'Stock Release',
  'Scrap Entry',
  'Reconciliation',
];

export function MaterialsWastagePage() {
  const {
    state,
    setSelectedMaterialWoId,
    commitMaterialIssue,
    restockItem,
    recordInventoryOp,
    deleteInventoryItem,
    createPurchaseRequisition,
    openOrderDetails,
    can,
  } = useErp();
  const mayStock = can('manage_inventory');
  const mayDelete = mayStock || can('manage_products');
  const mayRequest = mayStock || can('manage_procurement') || can('manage_production') || can('manage_estimates');

  const [invView, setInvView] = useState<'overview' | 'operations' | 'mrp'>('overview');
  const [bucketFilter, setBucketFilter] = useState<'ALL' | 'raw' | 'part' | 'finished'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | InventoryCategory>('ALL');
  const [restockInputs, setRestockInputs] = useState<Record<string, number>>({});

  // Inventory Operations Form State
  const [opType, setOpType] = useState<InventoryTxnType>('Stock In');
  const [opItemCode, setOpItemCode] = useState(state.items[0]?.code || 'SKP-RM-00001');
  const [opQty, setOpQty] = useState<number>(10);
  const [opUnitCost, setOpUnitCost] = useState<string>('');
  const [opWarehouse, setOpWarehouse] = useState<string>('Raw Material Store');
  const [opOrderId, setOpOrderId] = useState<string>('');
  const [opRemarks, setOpRemarks] = useState<string>('');
  const [txnSearch, setTxnSearch] = useState<string>('');

  // Scope Work Order selector to selectedFy (with fallback to all if FY empty)
  const fyWorkOrders = useMemo(() => {
    const list = state.workOrders.filter((w) => w.fy === state.selectedFy && isOpenWorkOrder(w));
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
  const [openingQty, setOpeningQty] = useState<number>(0);
  const [additionalQty, setAdditionalQty] = useState<number>(0);
  const [returnedQty, setReturnedQty] = useState<number>(0);
  const [wastageQty, setWastageQty] = useState<number>(0);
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
      ).filter((row) => {
        if (bucketFilter !== 'ALL' && row.item.type !== bucketFilter) return false;
        if (categoryFilter !== 'ALL') {
          const itemCat =
            row.item.category ||
            (row.item.type === 'raw'
              ? 'Raw Materials'
              : row.item.type === 'part'
              ? 'Components'
              : 'Finished Goods');
          if (itemCat !== categoryFilter) return false;
        }
        return true;
      }),
    [state.items, state.workOrders, state.jobLots, state.operations, bucketFilter, categoryFilter]
  );

  // Live MRP Shortage Report across open Customer Orders
  const mrpRows = useMemo(() => {
    const closed = new Set(['Delivered', 'Closed', 'Cancelled']);
    const list: Array<{
      orderId: string;
      customerName: string;
      status: string;
      itemCode: string;
      itemName: string;
      uom: Uom;
      totalRequired: number;
      availableStock: number;
      reservedStock: number;
      shortageQty: number;
      estCost: number;
    }> = [];
    for (const o of state.customerOrders) {
      if (closed.has(o.status)) continue;
      const calc = calculateOrderMrp(o, state);
      for (const row of calc) {
        list.push({
          orderId: o.orderId,
          customerName: o.customerName,
          status: o.status,
          itemCode: row.childItemCode,
          itemName: row.itemName,
          uom: row.uom,
          totalRequired: row.requiredQty,
          availableStock: row.availableStock,
          reservedStock: row.reservedOtherOrders,
          shortageQty: row.shortageQty,
          estCost: row.expectedProcurementCost,
        });
      }
    }
    return list;
  }, [state]);

  const filteredTxns = useMemo(() => {
    const q = txnSearch.trim().toLowerCase();
    return newestTransactions(state)
      .filter((t) => {
        if (!q) return true;
        const itemName = state.items.find((i) => i.code === t.itemCode)?.name || '';
        return (
          t.id.toLowerCase().includes(q) ||
          t.itemCode.toLowerCase().includes(q) ||
          itemName.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q) ||
          (t.orderId || '').toLowerCase().includes(q) ||
          t.remarks.toLowerCase().includes(q)
        );
      });
  }, [state, txnSearch]);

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

  const handleInventoryOpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = recordInventoryOp({
      type: opType,
      itemCode: opItemCode,
      qty: Number(opQty),
      unitCost: opUnitCost.trim() ? Number(opUnitCost) : undefined,
      warehouse: opWarehouse.trim() || undefined,
      orderId: opOrderId || undefined,
      remarks: opRemarks.trim() || `${opType} posted from Inventory screen`,
    });
    if (res.ok) {
      setOpRemarks('');
      setOpUnitCost('');
    }
  };

  const qtyStep = selectedItem?.uom === 'pcs' ? 1 : 'any';
  const shortageCount = mrpRows.filter((r) => r.shortageQty > 0).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Inventory, Stock Ops & Wastage ({state.selectedFy})
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            9-category master stock across Free, Reserved, and WIP buckets with immutable transaction ledger and live MRP shortage detection.
          </p>
        </div>
        <CellColorKey compact />
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setInvView('overview')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            invView === 'overview'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <PackageCheck className="w-4 h-4" />
          <span>3-Bucket Stock & Issues</span>
        </button>
        <button
          type="button"
          onClick={() => setInvView('operations')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            invView === 'operations'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>Stock Ops & Ledger ({state.inventoryTransactions.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setInvView('mrp')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            invView === 'mrp'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>Live MRP ({shortageCount} shortage{shortageCount === 1 ? '' : 's'})</span>
        </button>
      </div>

      {invView === 'overview' && (
      <>
      {/* THREE-BUCKET STOCK VIEW */}
      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-blue-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Stock, reservations and work in progress
              </h3>
              <p className="text-xs text-slate-500">
                Available = physical stock less what is reserved for approved orders.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="cat-filter" className="text-xs font-semibold text-slate-600">
              Category:
            </label>
            <select
              id="cat-filter"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'ALL' | InventoryCategory)
              }
              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All 9 Categories</option>
              {INVENTORY_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <label htmlFor="bucket-filter" className="text-xs font-semibold text-slate-600">
              Type:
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
                <th className="py-3 px-1.5">Item & UOM</th>
                <th className="py-3 px-1.5 text-right whitespace-nowrap bg-sky-50/60">
                  1. Physical stock
                </th>
                <th className="py-3 px-1.5 text-right whitespace-nowrap bg-sky-50/60">Reserved</th>
                <th className="py-3 px-1.5 text-right whitespace-nowrap bg-sky-50/60">Available</th>
                <th className="py-3 px-1.5 text-right bg-blue-50/60">
                  2. Released to shop floor
                </th>
                <th className="py-3 px-1.5 bg-amber-50/50">3. WIP by Stage</th>
                <th className="py-3 px-1.5 text-right whitespace-nowrap">Total Tracked</th>
                <th className="py-3 px-1.5 text-right whitespace-nowrap">Receive Stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stockBuckets.map((row) => {
                const step = row.item.uom === 'pcs' ? 1 : 'any';
                const addVal = restockInputs[row.item.code] ?? (row.item.uom === 'pcs' ? 100 : 250);
                return (
                  <tr key={row.item.code} className="hover:bg-slate-50">
                    <td className="py-3 px-1.5">
                      <p className="font-mono font-bold text-slate-900">{row.item.code}</p>
                      <p className="text-slate-700 truncate max-w-[200px]">{row.item.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {row.item.warehouse} · Min {formatQty(row.item.minStock, row.item.uom)}{' '}
                        {row.item.uom}
                      </p>
                    </td>
                    <td className="py-3 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-900 font-semibold">
                      {formatQty(row.freeWarehouseQty, row.item.uom)} {row.item.uom}
                    </td>
                    <td className="py-3 px-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatQty(row.item.reservedStock || 0, row.item.uom)}
                    </td>
                    <td
                      className={`py-3 px-1.5 text-right font-mono tabular-nums whitespace-nowrap font-bold ${
                        isLowStock(row.item) ? 'text-rose-700 bg-rose-50/40' : ''
                      }`}
                    >
                      {formatQty(availableStock(row.item), row.item.uom)}
                    </td>
                    <td className="py-3 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-blue-900 font-semibold">
                      {formatQty(row.allocatedToOrdersQty, row.item.uom)} {row.item.uom}
                    </td>
                    <td className="py-3 px-1.5 min-w-[220px]">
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
                      className={`py-3 px-1.5 text-right font-mono tabular-nums whitespace-nowrap ${getCellKindStyle(
                        'formula'
                      )}`}
                    >
                      {formatQty(row.totalTrackedQty, row.item.uom)} {row.item.uom}
                    </td>
                    <td className="py-3 px-1.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {mayStock && <input
                          type="number"
                          min={0}
                          step={step}
                          aria-label={`Add stock qty for ${row.item.code}`}
                          value={addVal}
                          onChange={(e) =>
                            setRestockInputs((prev) => ({
                              ...prev,
                              [row.item.code]: Number(e.target.value),
                            }))
                          }
                          className={`w-16 rounded border px-1.5 py-1 text-right font-mono ${getCellKindStyle(
                            'user'
                          )}`}
                        />}
                        {mayStock && <button
                          type="button"
                          onClick={() => restockItem(row.item.code, addVal)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add</span>
                        </button>}
                        {mayDelete && (() => {
                          const guard = canDeleteInventoryItem(row.item.code, state);
                          return (
                            <button
                              type="button"
                              disabled={!guard.ok}
                              title={guard.ok ? 'Delete unused item' : guard.reason}
                              onClick={() => deleteInventoryItem(row.item.code)}
                              className="inline-flex items-center p-1.5 rounded border border-slate-200 text-slate-400 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
                              aria-label={`Delete item ${row.item.code}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          );
                        })()}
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

          <Allowed when={mayStock || can('manage_production')}>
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
          </Allowed>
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
                          {formatRate(w.ratePerUnit)}/{w.uom}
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
      </>
      )}

      {invView === 'operations' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Inventory Transaction Form */}
          <section className="xl:col-span-4 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">Record Inventory Operation</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Transaction-safe stock updates prevent negative inventory and log weighted-average cost changes.
              </p>
            </div>

            <Allowed when={mayStock}>
            <form onSubmit={handleInventoryOpSubmit} className="space-y-3">
              <div>
                <label htmlFor="inv-op-type" className="block text-xs font-semibold text-slate-700 mb-1">
                  Operation Type
                </label>
                <select
                  id="inv-op-type"
                  value={opType}
                  onChange={(e) => setOpType(e.target.value as InventoryTxnType)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {INVENTORY_OP_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="inv-op-item" className="block text-xs font-semibold text-slate-700 mb-1">
                  Item / SKU
                </label>
                <select
                  id="inv-op-item"
                  value={opItemCode}
                  onChange={(e) => setOpItemCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {state.items.map((it) => (
                    <option key={it.code} value={it.code}>
                      {it.code} — {it.name} ({formatQty(it.stockFree, it.uom)} {it.uom} free)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-op-qty" className="block text-xs font-semibold text-slate-700 mb-1">
                    Quantity {opType === 'Reconciliation' ? '(counted stock)' : opType === 'Stock Adjustment' ? '(+ or -)' : ''}
                  </label>
                  <input
                    id="inv-op-qty"
                    type="number"
                    step="any"
                    min={opType === 'Stock Adjustment' ? -999999 : 0}
                    required
                    value={opQty}
                    onChange={(e) => setOpQty(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="inv-op-cost" className="block text-xs font-semibold text-slate-700 mb-1">
                    Unit Cost ₹ (optional)
                  </label>
                  <input
                    id="inv-op-cost"
                    type="number"
                    step="any"
                    min={0}
                    value={opUnitCost}
                    onChange={(e) => setOpUnitCost(e.target.value)}
                    placeholder="Auto avg cost"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-op-wh" className="block text-xs font-semibold text-slate-700 mb-1">
                    Warehouse
                  </label>
                  <input
                    id="inv-op-wh"
                    type="text"
                    value={opWarehouse}
                    onChange={(e) => setOpWarehouse(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="inv-op-order" className="block text-xs font-semibold text-slate-700 mb-1">
                    Link Order (optional)
                  </label>
                  <select
                    id="inv-op-order"
                    value={opOrderId}
                    onChange={(e) => setOpOrderId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">None</option>
                    {state.customerOrders.map((o) => (
                      <option key={o.orderId} value={o.orderId}>
                        {o.orderId}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="inv-op-remarks" className="block text-xs font-semibold text-slate-700 mb-1">
                  Remarks
                </label>
                <input
                  id="inv-op-remarks"
                  type="text"
                  value={opRemarks}
                  onChange={(e) => setOpRemarks(e.target.value)}
                  placeholder="Reason, lot ref, or rack transfer note"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold py-2.5 px-4 rounded-lg cursor-pointer"
              >
                Post {opType}
              </button>
            </form>
            </Allowed>
          </section>

          {/* Immutable Inventory Transaction Ledger */}
          <section className="xl:col-span-8 bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-700" />
                <h3 className="text-base font-bold text-slate-900">
                  Inventory Transaction History ({filteredTxns.length})
                </h3>
              </div>
              <div className="min-w-[200px]">
                <label htmlFor="inv-txn-search" className="sr-only">
                  Search inventory transactions
                </label>
                <input
                  id="inv-txn-search"
                  type="text"
                  value={txnSearch}
                  onChange={(e) => setTxnSearch(e.target.value)}
                  placeholder="Search SKU, order, type..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <th className="py-2.5 px-1.5">Txn & Date</th>
                    <th className="py-2.5 px-1.5">Type</th>
                    <th className="py-2.5 px-1.5">Item</th>
                    <th className="py-2.5 px-1.5 text-right">Change</th>
                    <th className="py-2.5 px-1.5 text-right">Before → After</th>
                    <th className="py-2.5 px-1.5 text-right">Total Value</th>
                    <th className="py-2.5 px-1.5">Order / By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTxns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No matching inventory transactions found.
                      </td>
                    </tr>
                  ) : (
                    filteredTxns.map((t) => {
                      const itemName = state.items.find((i) => i.code === t.itemCode)?.name || t.itemCode;
                      return (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-1.5 font-mono whitespace-nowrap">
                          <p className="font-bold text-slate-900">{t.id}</p>
                          <p className="text-[11px] text-slate-500 whitespace-normal">{t.timestamp}</p>
                        </td>
                        <td className="py-2.5 px-1.5 max-w-[95px] font-semibold text-slate-800">
                          {t.type}
                        </td>
                        <td className="py-2.5 px-1.5 min-w-[105px]">
                          <p className="font-mono font-semibold text-slate-900">{t.itemCode}</p>
                          <p className="text-[11px] text-slate-500 truncate max-w-[105px]" title={itemName}>{itemName}</p>
                        </td>
                        <td
                          className={`py-2.5 px-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            t.qtyChange > 0 ? 'text-emerald-700' : t.qtyChange < 0 ? 'text-rose-700' : 'text-slate-700'
                          }`}
                        >
                          {t.qtyChange === 0 && t.reserveChange ? (
                            <>
                              {t.reserveChange > 0 ? '+' : ''}
                              {formatQty(t.reserveChange, t.uom)} {t.uom}
                              <span className="block font-sans font-normal text-[11px] text-slate-500">reserved</span>
                            </>
                          ) : (
                            <>
                              {t.qtyChange > 0 ? '+' : ''}
                              {formatQty(t.qtyChange, t.uom)} {t.uom}
                            </>
                          )}
                        </td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700">
                          {formatQty(t.beforeQty, t.uom)} → {formatQty(t.afterQty, t.uom)}
                        </td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatINR(t.totalValue)}
                        </td>
                        <td className="py-2.5 px-1.5 whitespace-nowrap">
                          {t.orderId ? (
                            <button
                              type="button"
                              onClick={() => openOrderDetails(t.orderId!)}
                              className="font-mono font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {t.orderId}
                            </button>
                          ) : (
                            <span className="font-mono text-slate-400">{t.referenceId || '—'}</span>
                          )}
                          <p className="text-[11px] text-slate-500">{t.performedBy}</p>
                        </td>
                      </tr>
                    );})
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {invView === 'mrp' && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Live Material Requirement Planning (MRP)
              </h3>
              <p className="text-xs text-slate-500">
                Net material shortage across all open Customer Orders using each order&apos;s locked BOM snapshot.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Material</th>
                  <th className="py-3 px-4 text-right">Required</th>
                  <th className="py-3 px-4 text-right">Free Stock</th>
                  <th className="py-3 px-4 text-right">Reserved</th>
                  <th className="py-3 px-4 text-right">Net Shortage</th>
                  <th className="py-3 px-4 text-right">Est. Cost</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mrpRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No open Customer Orders require MRP planning.
                    </td>
                  </tr>
                ) : (
                  mrpRows.map((row) => (
                    <tr
                      key={`${row.orderId}-${row.itemCode}`}
                      className={row.shortageQty > 0 ? 'bg-amber-50/50' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openOrderDetails(row.orderId)}
                          className="font-mono font-bold text-blue-700 hover:underline cursor-pointer"
                        >
                          {row.orderId}
                        </button>
                        <p className="text-[11px] text-slate-500">{row.customerName}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-mono font-semibold text-slate-900">{row.itemCode}</p>
                        <p className="text-[11px] text-slate-500">{row.itemName}</p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatQty(row.totalRequired, row.uom)} {row.uom}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatQty(row.availableStock, row.uom)} {row.uom}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap text-slate-600">
                        {formatQty(row.reservedStock, row.uom)} {row.uom}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          row.shortageQty > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {row.shortageQty > 0
                          ? `${formatQty(row.shortageQty, row.uom)} ${row.uom}`
                          : 'Covered'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatINR(row.estCost)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {row.shortageQty > 0 && mayRequest && (
                          <button
                            type="button"
                            onClick={() =>
                              createPurchaseRequisition({
                                orderId: row.orderId,
                                itemCode: row.itemCode,
                                requestedQty: row.shortageQty,
                                remarks: `MRP shortage for ${row.orderId}`,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                          >
                            <ShoppingCart className="w-3 h-3" />
                            <span>Raise PR</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
