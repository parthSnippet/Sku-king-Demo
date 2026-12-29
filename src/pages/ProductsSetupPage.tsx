import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Clock,
  Layers,
  Plus,
  Save,
  Search,
  Settings2,
  Trash2,
  Users,
} from 'lucide-react';
import { BomPanel, QcTemplatePanel } from '../components/ProductMasters';
import { Btn, readFile } from '../components/ui';
import { useErp } from '../context/ErpContext';
import { formatINR, formatQty, formatRate, TODAY_ISO } from '../data/initialErpData';
import {
  InventoryCategory,
  ItemMaster,
  ItemType,
  MakeOrBuy,
  OperationDef,
  RoutingStep,
  Uom,
} from '../types/erp';
import { getLatestBomForItem } from '../utils/lotEngine';

const DEFAULT_CATEGORY: Record<ItemType, InventoryCategory> = { finished: 'Finished Goods', part: 'Semi-Finished Goods', raw: 'Raw Materials' };
const DEFAULT_BAY: Record<ItemType, string> = { finished: 'FG-BAY-01', part: 'WIP-RACK-A', raw: 'WH-01 Raw Bay' };
const IN_HOUSE = 'In-House Manufacturing';
const CATEGORIES: InventoryCategory[] = [
  'Raw Materials', 'Components', 'Work In Progress (WIP)', 'Semi-Finished Goods', 'Finished Goods', 'Packaging Materials', 'Consumables', 'Rejected Materials', 'Scrap',
];

const FIXED_WORK_CENTRES: Record<string, string> = {
  'QC-LAB-01': 'Quality Inspection Lab',
  'FG-BAY-01': 'Packing & Dispatch Bay 1',
  'FG-BAY-02': 'Packing & Dispatch Bay 2',
};

interface DraftBomRow {
  childItemCode: string;
  qtyPer: number;
  scrapPct: number;
}

/** The first free code after the last operation. */
function nextOpCode(ops: OperationDef[]): string {
  let n = ops.length + 1;
  while (ops.some((o) => o.opCode === `OP-${String(n).padStart(2, '0')}`)) n += 1;
  return `OP-${String(n).padStart(2, '0')}`;
}

export function ProductsSetupPage() {
  const {
    state,
    saveFullProductSetup,
    upsertItem,
    saveOperationsList,
    addToast,
    can,
  } = useErp();
  const mayDesign = can('manage_products');
  const mayAddMaterial = mayDesign || can('manage_inventory');

  const [viewMode, setViewMode] = useState<'list' | 'builder' | 'operations' | 'bom' | 'qc'>('list');
  const [bomProduct, setBomProduct] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ItemType>('ALL');

  // === Guided Product Builder State ===
  /** Code of the product being changed; empty for a new one. */
  const [editingCode, setEditingCode] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [uom, setUom] = useState<Uom>('pcs');
  const [type, setType] = useState<ItemType>('finished');
  const [makeOrBuy, setMakeOrBuy] = useState<MakeOrBuy>('make');
  const [unitRate, setUnitRate] = useState<number>(85);
  const [sellingPrice, setSellingPrice] = useState<number>(125);
  const [stockFree, setStockFree] = useState<number>(0);
  const [minStock, setMinStock] = useState<number>(100);
  const [warehouse, setWarehouse] = useState(DEFAULT_BAY.finished);
  const [supplier, setSupplier] = useState(IN_HOUSE);
  const [spec, setSpec] = useState('');
  const [category, setCategory] = useState<InventoryCategory>('Finished Goods');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [status, setStatus] = useState<'Active' | 'Inactive'>('Active');

  const [bomRows, setBomRows] = useState<DraftBomRow[]>([]);
  const [processSteps, setProcessSteps] = useState<RoutingStep[]>([]);

  // Inline quick-create raw material inside Section 2
  const [showQuickMat, setShowQuickMat] = useState(false);
  const [quickMatName, setQuickMatName] = useState('');
  const [quickMatUom, setQuickMatUom] = useState<Uom>('kg');
  const [quickMatRate, setQuickMatRate] = useState<number>(80);
  const [quickMatStock, setQuickMatStock] = useState<number>(500);

  // Operations Master Draft
  const [opsDraft, setOpsDraft] = useState<OperationDef[]>(() =>
    state.operations.map((o) => ({ ...o }))
  );
  const [newOpCode, setNewOpCode] = useState(() => nextOpCode(state.operations));
  const [newOpName, setNewOpName] = useState('');
  const [newOpWc, setNewOpWc] = useState(state.machines[0]?.id || 'SKP-MJ-2026-01');
  const [newOpManpower, setNewOpManpower] = useState<number>(2);
  const [newOpRole, setNewOpRole] = useState('Machine Operator');

  const availableMaterials = useMemo(
    () => state.items.filter((it) => it.code !== code),
    [state.items, code]
  );

  const openNewProductBuilder = () => {
    const firstOp = state.operations[0];
    const defaultRm = state.items.find((i) => i.type === 'raw');
    setEditingCode('');
    setCode('');
    setName('');
    setUom('pcs');
    setType('finished');
    setMakeOrBuy('make');
    setUnitRate(0);
    setSellingPrice(0);
    setStockFree(0);
    setMinStock(100);
    setWarehouse(DEFAULT_BAY.finished);
    setSupplier(IN_HOUSE);
    setSpec('');
    setCategory('Finished Goods');
    setDescription('');
    setImageUrl('');
    setStatus('Active');
    setBomRows(
      defaultRm ? [{ childItemCode: defaultRm.code, qtyPer: 0.5, scrapPct: 2 }] : []
    );
    setProcessSteps(
      firstOp
        ? [
            {
              seqNo: 10,
              opCode: firstOp.opCode,
              opName: firstOp.name,
              workCentre: firstOp.defaultWorkCentre,
              cycleTimePerPcSec: 12,
              setupTimeMin: 15,
              manpowerCount: firstOp.defaultManpower || 1,
              manpowerRole: firstOp.defaultManpowerRole || 'Machine Operator',
              labourRatePerHr: 180,
              isOutsourced: false,
            },
          ]
        : []
    );
    setShowQuickMat(false);
    setViewMode('builder');
  };

  const openEditProductBuilder = (item: ItemMaster) => {
    const latestBom = getLatestBomForItem(item.code, state.boms, TODAY_ISO);
    const routing = state.routings[item.code] || [];
    setEditingCode(item.code);
    setCode(item.code);
    setName(item.name);
    setUom(item.uom);
    setType(item.type);
    setMakeOrBuy(item.makeOrBuy);
    setUnitRate(item.unitRate);
    setSellingPrice(item.sellingPrice);
    setStockFree(item.stockFree);
    setMinStock(item.minStock);
    setWarehouse(item.warehouse);
    setSupplier(item.supplier);
    setSpec(item.spec);
    setCategory(item.category || DEFAULT_CATEGORY[item.type]);
    setDescription(item.description || '');
    setImageUrl(item.imageUrl || '');
    setStatus(item.status || 'Active');
    setBomRows(
      latestBom
        ? latestBom.lines.map((l) => ({
            childItemCode: l.childItemCode,
            qtyPer: l.qtyPer,
            scrapPct: l.scrapPct,
          }))
        : []
    );
    setProcessSteps(
      routing.map((s) => ({
        ...s,
        manpowerCount: s.manpowerCount || 1,
        manpowerRole: s.manpowerRole || 'Operator',
        labourRatePerHr: s.labourRatePerHr || 180,
      }))
    );
    setShowQuickMat(false);
    setViewMode('builder');
  };

  const changeSource = (next: MakeOrBuy) => {
    setMakeOrBuy(next);
    setSupplier((cur) => (next === 'make' ? IN_HOUSE : cur === IN_HOUSE ? '' : cur));
  };

  const changeType = (next: ItemType) => {
    setType(next);
    setCategory(DEFAULT_CATEGORY[next]);
    setWarehouse((cur) => (Object.values(DEFAULT_BAY).includes(cur) ? DEFAULT_BAY[next] : cur));
    changeSource(next === 'raw' ? 'buy' : 'make');
  };

  const builderSummary = useMemo(() => {
    // A bought item has no materials or processes of its own.
    const rows = makeOrBuy === 'make' ? bomRows : [];
    const steps = makeOrBuy === 'make' ? processSteps : [];
    let materialCostPerUnit = 0;
    for (const row of rows) {
      const mat = state.items.find((i) => i.code === row.childItemCode);
      if (!mat) continue;
      const grossQty = (Number(row.qtyPer) || 0) * (1 + (Number(row.scrapPct) || 0) / 100);
      materialCostPerUnit += grossQty * mat.unitRate;
    }

    let totalCycleSec = 0;
    let totalSetupMin = 0;
    let peakManpower = 0;
    let totalWorkerSlots = 0;
    let labourCostPerUnit = 0;

    for (const step of steps) {
      const sec = Number(step.cycleTimePerPcSec) || 0;
      const setup = Number(step.setupTimeMin) || 0;
      const workers = Math.max(1, Number(step.manpowerCount) || 1);
      const rate = Number(step.labourRatePerHr) || 180;
      totalCycleSec += sec;
      totalSetupMin += setup;
      peakManpower = Math.max(peakManpower, workers);
      totalWorkerSlots += workers;
      labourCostPerUnit += (sec / 3600) * workers * rate;
    }

    const estimatedTotalCost = Number((materialCostPerUnit + labourCostPerUnit).toFixed(2));
    const workerHoursPer100 = Number(
      (
        steps.reduce(
          (sum, st) =>
            sum +
            ((100 * (Number(st.cycleTimePerPcSec) || 0)) / 3600 +
              (Number(st.setupTimeMin) || 0) / 60) *
              Math.max(1, Number(st.manpowerCount) || 1),
          0
        )
      ).toFixed(2)
    );

    return {
      materialCostPerUnit: Number(materialCostPerUnit.toFixed(2)),
      labourCostPerUnit: Number(labourCostPerUnit.toFixed(2)),
      estimatedTotalCost,
      totalCycleSec: Number(totalCycleSec.toFixed(1)),
      totalSetupMin,
      peakManpower,
      totalWorkerSlots,
      workerHoursPer100,
    };
  }, [bomRows, processSteps, state.items, makeOrBuy]);

  const handleAddBomRow = () => {
    const fallback = availableMaterials[0]?.code || '';
    if (!fallback) return;
    setBomRows((prev) => [...prev, { childItemCode: fallback, qtyPer: 1, scrapPct: 1 }]);
  };

  const handleQuickCreateMaterial = () => {
    if (!quickMatName.trim()) {
      addToast('Enter a name for the new material.', 'warn');
      return;
    }
    const newCode = `SKP-RM-${String(state.counters.itemSeq + 1).padStart(5, '0')}`;
    const res = upsertItem({
      code: newCode,
      name: quickMatName.trim(),
      uom: quickMatUom,
      type: 'raw',
      makeOrBuy: 'buy',
      unitRate: quickMatRate,
      sellingPrice: 0,
      stockFree: quickMatStock,
      minStock: Math.round(quickMatStock * 0.3),
      warehouse: 'WH-01 Raw Bay',
      supplier: 'Local Supplier',
      spec: 'Added from Product Builder',
    });
    if (res.ok) {
      setBomRows((prev) => [...prev, { childItemCode: newCode, qtyPer: 1, scrapPct: 2 }]);
      setQuickMatName('');
      setShowQuickMat(false);
    }
  };

  const handleAddProcessStep = () => {
    const nextOp =
      state.operations[processSteps.length % state.operations.length] || state.operations[0];
    if (!nextOp) return;
    const maxSeq = processSteps.reduce((m, s) => Math.max(m, s.seqNo), 0);
    setProcessSteps((prev) => [
      ...prev,
      {
        seqNo: maxSeq + 10,
        opCode: nextOp.opCode,
        opName: nextOp.name,
        workCentre: nextOp.defaultWorkCentre,
        cycleTimePerPcSec: 15,
        setupTimeMin: 15,
        manpowerCount: nextOp.defaultManpower || 2,
        manpowerRole: nextOp.defaultManpowerRole || 'Machine Operator',
        labourRatePerHr: 180,
        isOutsourced: false,
      },
    ]);
  };

  const moveProcessStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= processSteps.length) return;
    const copy = processSteps.map((s) => ({ ...s }));
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    // Re-number seqNo cleanly in 10s so matrix & routing follow visual order
    const renumbered = copy.map((s, i) => ({ ...s, seqNo: (i + 1) * 10 }));
    setProcessSteps(renumbered);
  };

  const handleSaveProductSetup = (e: React.FormEvent) => {
    e.preventDefault();
    const finalUnitRate =
      unitRate > 0 ? unitRate : builderSummary.estimatedTotalCost || 0;
    const res = saveFullProductSetup({
      isNew: !editingCode,
      item: {
        code,
        name,
        uom,
        type,
        makeOrBuy,
        unitRate: finalUnitRate,
        sellingPrice,
        stockFree,
        minStock,
        warehouse,
        supplier,
        spec,
        category,
        description,
        imageUrl: imageUrl || undefined,
        status,
      },
      bomLines: makeOrBuy === 'make' ? bomRows : [],
      routingSteps: makeOrBuy === 'make' ? processSteps : [],
    });
    if (res.ok) {
      setViewMode('list');
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.items.filter((it) => {
      if (typeFilter !== 'ALL' && it.type !== typeFilter) return false;
      if (!q) return true;
      return (
        it.code.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        it.supplier.toLowerCase().includes(q)
      );
    });
  }, [state.items, search, typeFilter]);

  const moveOpDraft = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= opsDraft.length) return;
    const copy = opsDraft.map((o) => ({ ...o }));
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    setOpsDraft(copy);
  };

  const handleAddStandardOp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOpName.trim() || !newOpCode.trim()) return;
    const updated: OperationDef[] = [
      ...opsDraft,
      {
        opCode: newOpCode.trim().toUpperCase(),
        name: newOpName.trim(),
        short: newOpName.trim().slice(0, 18),
        description: 'Custom plant operation',
        defaultWorkCentre: newOpWc.trim() || 'SKP-MJ-2026-01',
        defaultManpower: Math.max(1, Number(newOpManpower) || 1),
        defaultManpowerRole: newOpRole.trim() || 'Operator',
      },
    ];
    if (!saveOperationsList(updated).ok) return;
    setOpsDraft(updated);
    setNewOpName('');
    setNewOpCode(nextOpCode(updated));
  };

  const qtyStep = uom === 'pcs' ? 1 : 'any';

  // === VIEW 1: SIMPLE PRODUCT & PROCESS CATALOGUE ===
  if (viewMode === 'list') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Products, Processes & Manpower
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Add any product along with its required materials, making processes, cycle time, and manpower in one place.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {mayDesign && <button
              type="button"
              onClick={() => {
                setOpsDraft(state.operations.map((o) => ({ ...o })));
                setViewMode('operations');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs sm:text-sm font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
            >
              <Settings2 className="w-4 h-4" />
              <span>Standard Processes</span>
            </button>}
            <Btn onClick={() => setViewMode('qc')}>Quality check lists</Btn>
            {mayAddMaterial && <button
              type="button"
              onClick={openNewProductBuilder}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{mayDesign ? 'Add Product' : 'Add Material'}</span>
            </button>}
          </div>
        </div>

        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'ALL', label: 'All Items' },
                  { id: 'finished', label: 'Finished Products' },
                  { id: 'part', label: 'Sub-Parts' },
                  { id: 'raw', label: 'Raw Materials' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTypeFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    typeFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[220px] flex-1 sm:flex-initial">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="prod-search" className="sr-only">
                Search products
              </label>
              <input
                id="prod-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search product name or code..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Product / Item</th>
                  <th className="py-3 px-4">Materials (BOM)</th>
                  <th className="py-3 px-4">Making Processes & Time</th>
                  <th className="py-3 px-4">Manpower Needed</th>
                  <th className="py-3 px-4 text-right">Stock & Price</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      No products match your search. Click &ldquo;Add Product&rdquo; to create one.
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((it) => {
                    const bom = getLatestBomForItem(it.code, state.boms, TODAY_ISO);
                    const steps = state.routings[it.code] || [];
                    const totalCycle = steps.reduce((s, st) => s + st.cycleTimePerPcSec, 0);
                    const totalSetup = steps.reduce((s, st) => s + st.setupTimeMin, 0);
                    const peakWorkers = steps.reduce(
                      (m, st) => Math.max(m, st.manpowerCount || 1),
                      0
                    );
                    const totalWorkers = steps.reduce(
                      (s, st) => s + (st.manpowerCount || 1),
                      0
                    );
                    const typeLabel =
                      it.type === 'finished'
                        ? 'Finished Product'
                        : it.type === 'part'
                        ? 'Sub-Part'
                        : 'Raw Material';

                    return (
                      <tr key={it.code} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 max-w-[280px]">
                          {it.imageUrl && <img src={it.imageUrl} alt="" className="w-9 h-9 rounded object-cover border border-slate-200 float-left mr-2.5" />}
                          <p className="font-semibold text-slate-900 truncate">{it.name}{it.status === 'Inactive' ? ' (inactive)' : ''}</p>
                          <p className="text-xs text-slate-500 font-mono mt-0.5">
                            {it.code} · {typeLabel} · {it.uom}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {it.makeOrBuy === 'buy' ? (
                            <span className="text-slate-500">Purchased{it.supplier && ` (${it.supplier})`}</span>
                          ) : bom && bom.lines.length > 0 ? (
                            <span>
                              <strong>{bom.lines.length}</strong> material{bom.lines.length > 1 ? 's' : ''}, {bom.version}
                            </span>
                          ) : (
                            <span className="text-amber-700">No materials added yet</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {it.makeOrBuy === 'buy' ? (
                            <span className="text-slate-400">—</span>
                          ) : steps.length > 0 ? (
                            <div className="font-mono tabular-nums">
                              <p className="font-semibold text-slate-900">
                                {steps.length} step{steps.length > 1 ? 's' : ''} · {totalCycle}s / {it.uom}
                              </p>
                              <p className="text-slate-500">{totalSetup}m setup time</p>
                            </div>
                          ) : (
                            <span className="text-amber-700">No processes set</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {it.makeOrBuy === 'buy' || steps.length === 0 ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <div className="font-mono tabular-nums">
                              <p className="font-semibold text-slate-900">
                                {peakWorkers} peak · {totalWorkers} total roles
                              </p>
                              <p className="text-slate-500 truncate max-w-[180px]">
                                {steps.map((s) => s.manpowerRole || 'Operator').slice(0, 2).join(', ')}
                              </p>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <p className="font-semibold text-slate-900">
                            {formatQty(it.stockFree, it.uom)} {it.uom} free
                          </p>
                          <p className="text-slate-500">
                            Cost {formatRate(it.unitRate)}
                            {it.sellingPrice > 0 ? ` · Sell ${formatRate(it.sellingPrice)}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {it.makeOrBuy === 'make' && (
                            <span className="mr-1.5"><Btn onClick={() => { setBomProduct(it.code); setViewMode('bom'); }}>BOM versions</Btn></span>
                          )}
                          {(mayDesign || (mayAddMaterial && it.makeOrBuy === 'buy')) && <button
                            type="button"
                            onClick={() => openEditProductBuilder(it)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            Edit Setup
                          </button>}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  if (viewMode === 'bom' || viewMode === 'qc') {
    const product = state.items.find((i) => i.code === bomProduct);
    return (
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Btn onClick={() => setViewMode('list')}><ArrowLeft className="w-3.5 h-3.5" /> Products</Btn>
          <h2 className="text-xl font-bold text-slate-900">{viewMode === 'bom' ? `${product?.name} BOM` : 'Quality check lists'}</h2>
        </div>
        {viewMode === 'bom' ? <BomPanel key={bomProduct} productCode={bomProduct} /> : <QcTemplatePanel />}
      </div>
    );
  }

  // === VIEW 2: STANDARD OPERATIONS MANAGER ===
  if (viewMode === 'operations') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Products</span>
            </button>
            <div>
              <h2 className="text-xl font-bold text-slate-900">Standard Making Processes</h2>
              <p className="text-xs text-slate-500">
                Rename, reorder, or add plant operations along with default manpower.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => saveOperationsList(opsDraft)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Save Process List</span>
          </button>
        </div>

        <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-5">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Order</th>
                  <th className="py-2.5 px-3">Code</th>
                  <th className="py-2.5 px-3">Process Name</th>
                  <th className="py-2.5 px-3">Default Machine / Bay</th>
                  <th className="py-2.5 px-3 text-right">Default Workers</th>
                  <th className="py-2.5 px-3">Default Role</th>
                  <th className="py-2.5 px-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {opsDraft.map((op, idx) => (
                  <tr key={`${op.opCode}-${idx}`}>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveOpDraft(idx, -1)}
                          aria-label={`Move ${op.opCode} up`}
                          className="p-1 rounded border border-slate-300 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === opsDraft.length - 1}
                          onClick={() => moveOpDraft(idx, 1)}
                          aria-label={`Move ${op.opCode} down`}
                          className="p-1 rounded border border-slate-300 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-slate-900">{op.opCode}</td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        aria-label={`Process name for ${op.opCode}`}
                        value={op.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOpsDraft((prev) =>
                            prev.map((o, i) => (i === idx ? { ...o, name: val } : o))
                          );
                        }}
                        className="w-full min-w-[200px] rounded-lg border border-slate-300 px-2.5 py-1.5"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        aria-label={`Default station for ${op.opCode}`}
                        value={op.defaultWorkCentre}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOpsDraft((prev) =>
                            prev.map((o, i) => (i === idx ? { ...o, defaultWorkCentre: val } : o))
                          );
                        }}
                        className="w-36 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        aria-label={`Default manpower for ${op.opCode}`}
                        value={op.defaultManpower || 1}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setOpsDraft((prev) =>
                            prev.map((o, i) => (i === idx ? { ...o, defaultManpower: val } : o))
                          );
                        }}
                        className="w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-right font-mono"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        aria-label={`Default worker role for ${op.opCode}`}
                        value={op.defaultManpowerRole || 'Operator'}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOpsDraft((prev) =>
                            prev.map((o, i) => (i === idx ? { ...o, defaultManpowerRole: val } : o))
                          );
                        }}
                        className="w-36 rounded-lg border border-slate-300 px-2.5 py-1.5"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      {opsDraft.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setOpsDraft((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-700 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form
            onSubmit={handleAddStandardOp}
            className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
          >
            <div>
              <label htmlFor="sop-code" className="block text-xs font-semibold text-slate-700 mb-1">
                Code
              </label>
              <input
                id="sop-code"
                type="text"
                value={newOpCode}
                onChange={(e) => setNewOpCode(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="sop-name" className="block text-xs font-semibold text-slate-700 mb-1">
                New Process Name
              </label>
              <input
                id="sop-name"
                type="text"
                value={newOpName}
                onChange={(e) => setNewOpName(e.target.value)}
                required
                placeholder="e.g. Heat Treatment / Coating"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="sop-wc" className="block text-xs font-semibold text-slate-700 mb-1">
                Machine / Bay
              </label>
              <input
                id="sop-wc"
                type="text"
                value={newOpWc}
                onChange={(e) => setNewOpWc(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="sop-mp" className="block text-xs font-semibold text-slate-700 mb-1">
                Workers
              </label>
              <input
                id="sop-mp"
                type="number"
                min={1}
                step={1}
                value={newOpManpower}
                onChange={(e) => setNewOpManpower(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Process</span>
            </button>
          </form>
        </section>
      </div>
    );
  }

  // === VIEW 3: UNIFIED ADD / EDIT PRODUCT BUILDER (PRODUCT + MATERIALS + PROCESSES + TIME + MANPOWER) ===
  return (
    <form onSubmit={handleSaveProductSetup} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Products</span>
          </button>
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              {code ? `Edit Product: ${code}` : 'Add New Product & Manufacturing Setup'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Set up product info, materials needed, making processes, cycle time, and manpower on one screen.
            </p>
          </div>
        </div>

        <button
          type="submit"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
        >
          <Save className="w-4 h-4" />
          <span>Save Product & Setup</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          {/* 1. Product Basics */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 pb-2 border-b border-slate-100">
              1. Product Details
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="pb-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Product / Item Name *
                </label>
                <input
                  id="pb-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="e.g. Heavy Duty Export Carton 5-Ply"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pb-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  {editingCode ? 'Product Code' : 'Product Code (auto if blank)'}
                </label>
                <input
                  id="pb-code"
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  readOnly={Boolean(editingCode)}
                  placeholder="Auto e.g. SKP-ITM-00010"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono read-only:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label htmlFor="pb-type" className="block text-xs font-semibold text-slate-700 mb-1">
                  Item type
                </label>
                <select
                  id="pb-type"
                  value={type}
                  onChange={(e) => changeType(e.target.value as ItemType)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="finished">Finished Product</option>
                  <option value="part">Sub-Part</option>
                  <option value="raw">Raw Material</option>
                </select>
              </div>
              <div>
                <label htmlFor="pb-uom" className="block text-xs font-semibold text-slate-700 mb-1">
                  Unit (UOM)
                </label>
                <select
                  id="pb-uom"
                  value={uom}
                  onChange={(e) => setUom(e.target.value as Uom)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="pcs">pcs (Pieces)</option>
                  <option value="kg">kg (Weight)</option>
                </select>
              </div>
              <div>
                <label htmlFor="pb-mob" className="block text-xs font-semibold text-slate-700 mb-1">
                  Source
                </label>
                <select
                  id="pb-mob"
                  value={makeOrBuy}
                  onChange={(e) => changeSource(e.target.value as MakeOrBuy)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="make">Made In-House</option>
                  <option value="buy">Purchased</option>
                </select>
              </div>
              <div>
                <label htmlFor="pb-stock" className="block text-xs font-semibold text-slate-700 mb-1">
                  Opening Stock ({uom})
                </label>
                <input
                  id="pb-stock"
                  type="number"
                  min={0}
                  step={qtyStep}
                  value={stockFree}
                  onChange={(e) => setStockFree(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label htmlFor="pb-cost" className="block text-xs font-semibold text-slate-700 mb-1">
                  Std Cost (₹/{uom})
                </label>
                <input
                  id="pb-cost"
                  type="number"
                  min={0}
                  step="any"
                  value={unitRate}
                  onChange={(e) => setUnitRate(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pb-sell" className="block text-xs font-semibold text-slate-700 mb-1">
                  Selling Price (₹/{uom})
                </label>
                <input
                  id="pb-sell"
                  type="number"
                  min={0}
                  step="any"
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pb-min" className="block text-xs font-semibold text-slate-700 mb-1">
                  Min Stock Alert ({uom})
                </label>
                <input
                  id="pb-min"
                  type="number"
                  min={0}
                  step={qtyStep}
                  value={minStock}
                  onChange={(e) => setMinStock(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pb-wh" className="block text-xs font-semibold text-slate-700 mb-1">
                  Storage Bay
                </label>
                <input
                  id="pb-wh"
                  type="text"
                  value={warehouse}
                  onChange={(e) => setWarehouse(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label>
                <span className="block text-xs font-semibold text-slate-700 mb-1">Stock category</span>
                <select value={category} onChange={(e) => setCategory(e.target.value as InventoryCategory)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>
                <span className="block text-xs font-semibold text-slate-700 mb-1">Status</span>
                <select value={status} onChange={(e) => setStatus(e.target.value as 'Active' | 'Inactive')} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option>Active</option>
                  <option>Inactive</option>
                </select>
              </label>
              {makeOrBuy === 'buy' && (
                <label>
                  <span className="block text-xs font-semibold text-slate-700 mb-1">Usual supplier</span>
                  <select id="pb-supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                    <option value="">Not decided</option>
                    {[...new Set([...state.suppliers.map((s) => s.name), supplier])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}
                  </select>
                </label>
              )}
              <label>
                <span className="block text-xs font-semibold text-slate-700 mb-1">Specification</span>
                <input value={spec} onChange={(e) => setSpec(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="sm:col-span-2">
                <span className="block text-xs font-semibold text-slate-700 mb-1">Description</span>
                <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <div>
                <label htmlFor="pb-image" className="block text-xs font-semibold text-slate-700 mb-1">Image (up to 100 KB)</label>
                <input
                  id="pb-image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="w-full text-xs"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (file.size > 100 * 1024) addToast('The image is larger than 100 KB.', 'error');
                    else setImageUrl((await readFile(file)).dataUrl);
                  }}
                />
                {imageUrl && (
                  <span className="flex items-center gap-2 mt-2">
                    <img src={imageUrl} alt={name} className="w-12 h-12 rounded object-cover border border-slate-200" />
                    <Btn onClick={() => setImageUrl('')}>Remove</Btn>
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* 2. Materials Needed (BOM) */}
          {makeOrBuy === 'make' && (
            <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    2. Materials Needed (Per 1 {uom})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Specify raw materials or sub-parts consumed to manufacture 1 unit of this product.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuickMat((v) => !v)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    + New Raw Material
                  </button>
                  <button
                    type="button"
                    onClick={handleAddBomRow}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Material</span>
                  </button>
                </div>
              </div>

              {showQuickMat && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 space-y-3">
                  <p className="text-xs font-bold text-blue-950">
                    Quick Add New Raw Material to Catalogue
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                    <div className="sm:col-span-2">
                      <label htmlFor="qm-name" className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Material Name
                      </label>
                      <input
                        id="qm-name"
                        type="text"
                        value={quickMatName}
                        onChange={(e) => setQuickMatName(e.target.value)}
                        placeholder="e.g. Corrugation Starch Gum"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="qm-uom" className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Unit
                      </label>
                      <select
                        id="qm-uom"
                        value={quickMatUom}
                        onChange={(e) => setQuickMatUom(e.target.value as Uom)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="kg">kg</option>
                        <option value="pcs">pcs</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="qm-rate" className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Cost (₹/{quickMatUom})
                      </label>
                      <input
                        id="qm-rate"
                        type="number"
                        min={0}
                        step="any"
                        value={quickMatRate}
                        onChange={(e) => setQuickMatRate(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label htmlFor="qm-stock" className="text-[11px] font-semibold text-slate-700">
                        Opening Stock:
                      </label>
                      <input
                        id="qm-stock"
                        type="number"
                        min={0}
                        step={quickMatUom === 'pcs' ? 1 : 'any'}
                        value={quickMatStock}
                        onChange={(e) => setQuickMatStock(Number(e.target.value))}
                        className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleQuickCreateMaterial}
                      className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      Save & Link Material
                    </button>
                  </div>
                </div>
              )}

              {bomRows.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  No materials added yet. Click &ldquo;Add Material&rdquo; above if this product uses raw materials or sub-parts.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {bomRows.map((row, idx) => {
                    const matItem = state.items.find((i) => i.code === row.childItemCode);
                    return (
                      <div
                        key={`bom-row-${idx}`}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pb-2.5 border-b border-slate-100 last:border-0 last:pb-0"
                      >
                        <div className="sm:col-span-6">
                          <label
                            htmlFor={`bom-mat-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Material / Sub-Part
                          </label>
                          <select
                            id={`bom-mat-${idx}`}
                            value={row.childItemCode}
                            onChange={(e) => {
                              const val = e.target.value;
                              setBomRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, childItemCode: val } : r))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-xs"
                          >
                            {availableMaterials.map((m) => (
                              <option key={m.code} value={m.code}>
                                {m.code} — {m.name} ({formatRate(m.unitRate)}/{m.uom})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-3">
                          <label
                            htmlFor={`bom-qty-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Qty Needed ({matItem?.uom || 'unit'})
                          </label>
                          <input
                            id={`bom-qty-${idx}`}
                            type="number"
                            min={0.001}
                            step="any"
                            value={row.qtyPer}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setBomRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, qtyPer: val } : r))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`bom-scrap-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Scrap %
                          </label>
                          <input
                            id={`bom-scrap-${idx}`}
                            type="number"
                            min={0}
                            step="any"
                            value={row.scrapPct}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setBomRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, scrapPct: val } : r))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setBomRows((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Remove material row ${idx + 1}`}
                            className="p-2 rounded-lg text-rose-700 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 3. Making Processes, Time & Manpower */}
          {makeOrBuy === 'make' && (
            <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    3. Making Processes, Time & Manpower
                  </h3>
                  <p className="text-xs text-slate-500">
                    List the step-by-step making operations in order, along with cycle time, setup time, and workers required.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddProcessStep}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Process Step</span>
                </button>
              </div>

              {processSteps.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  No making processes defined yet. Click &ldquo;Add Process Step&rdquo; above.
                </p>
              ) : (
                <div className="space-y-4">
                  {processSteps.map((step, idx) => (
                    <div
                      key={`proc-${idx}`}
                      className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Step {idx + 1} (Seq {step.seqNo})
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveProcessStep(idx, -1)}
                            aria-label={`Move step ${idx + 1} up`}
                            className="p-1 rounded border border-slate-300 bg-white disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === processSteps.length - 1}
                            onClick={() => moveProcessStep(idx, 1)}
                            aria-label={`Move step ${idx + 1} down`}
                            className="p-1 rounded border border-slate-300 bg-white disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setProcessSteps((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Delete step ${idx + 1}`}
                            className="p-1 rounded border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`ps-op-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Making Process
                          </label>
                          <select
                            id={`ps-op-${idx}`}
                            value={step.opCode}
                            onChange={(e) => {
                              const op = state.operations.find((o) => o.opCode === e.target.value);
                              setProcessSteps((prev) =>
                                prev.map((s, i) =>
                                  i === idx
                                    ? {
                                        ...s,
                                        opCode: e.target.value,
                                        opName: op?.name || e.target.value,
                                        workCentre: op?.defaultWorkCentre || s.workCentre,
                                        manpowerCount: op?.defaultManpower || s.manpowerCount || 1,
                                        manpowerRole: op?.defaultManpowerRole || s.manpowerRole || 'Operator',
                                      }
                                    : s
                                )
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                          >
                            {!state.operations.some((o) => o.opCode === step.opCode) && (
                              <option value={step.opCode}>{step.opCode} — {step.opName}</option>
                            )}
                            {state.operations.map((o) => (
                              <option key={o.opCode} value={o.opCode}>
                                {o.opCode} — {o.opCode === step.opCode ? step.opName : o.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={`ps-wc-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Machine / Work Centre
                          </label>
                          <select
                            id={`ps-wc-${idx}`}
                            value={step.workCentre}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProcessSteps((prev) =>
                                prev.map((s, i) => (i === idx ? { ...s, workCentre: val } : s))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono"
                          >
                            {!state.machines.some((m) => m.id === step.workCentre) && !(step.workCentre in FIXED_WORK_CENTRES) && (
                              <option value={step.workCentre}>{step.workCentre}</option>
                            )}
                            {state.machines.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.id} — {m.name}
                              </option>
                            ))}
                            {Object.entries(FIXED_WORK_CENTRES).map(([id, label]) => (
                              <option key={id} value={id}>{id} — {label}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        <div>
                          <label
                            htmlFor={`ps-cyc-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Cycle Time (sec/{uom})
                          </label>
                          <input
                            id={`ps-cyc-${idx}`}
                            type="number"
                            min={0}
                            step="any"
                            value={step.cycleTimePerPcSec}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setProcessSteps((prev) =>
                                prev.map((s, i) =>
                                  i === idx ? { ...s, cycleTimePerPcSec: val } : s
                                )
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`ps-set-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Setup Time (min)
                          </label>
                          <input
                            id={`ps-set-${idx}`}
                            type="number"
                            min={0}
                            step="any"
                            value={step.setupTimeMin}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setProcessSteps((prev) =>
                                prev.map((s, i) => (i === idx ? { ...s, setupTimeMin: val } : s))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`ps-mp-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Workers (Manpower)
                          </label>
                          <input
                            id={`ps-mp-${idx}`}
                            type="number"
                            min={1}
                            step={1}
                            value={step.manpowerCount || 1}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setProcessSteps((prev) =>
                                prev.map((s, i) => (i === idx ? { ...s, manpowerCount: val } : s))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`ps-role-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Worker Role
                          </label>
                          <input
                            id={`ps-role-${idx}`}
                            type="text"
                            value={step.manpowerRole || 'Operator'}
                            onChange={(e) => {
                              const val = e.target.value;
                              setProcessSteps((prev) =>
                                prev.map((s, i) => (i === idx ? { ...s, manpowerRole: val } : s))
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`ps-rate-${idx}`}
                            className="block text-[11px] font-semibold text-slate-600 mb-1"
                          >
                            Rate (₹/hr/worker)
                          </label>
                          <input
                            id={`ps-rate-${idx}`}
                            type="number"
                            min={0}
                            step="any"
                            value={step.labourRatePerHr || 180}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setProcessSteps((prev) =>
                                prev.map((s, i) =>
                                  i === idx ? { ...s, labourRatePerHr: val } : s
                                )
                              );
                            }}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                      </div>
                      {idx > 0 && (
                        <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(step.parallelWithPrev)}
                            onChange={(e) => {
                              const val = e.target.checked;
                              setProcessSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, parallelWithPrev: val } : s)));
                            }}
                          />
                          Plan at the same time as the step before
                        </label>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Live Product Time, Material, Manpower & Cost Summary */}
        <aside className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-5 space-y-5 lg:sticky lg:top-24">
          <div>
            <h3 className="text-base font-bold text-slate-900">Live Setup Summary</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {makeOrBuy === 'make'
                ? 'Automatically calculated from your materials, process times, and manpower.'
                : 'A purchased item needs no materials or processes. Its standard cost is the rate you enter.'}
            </p>
          </div>

          {makeOrBuy === 'make' && <div className="space-y-3 pt-2 border-t border-slate-100 text-xs sm:text-sm">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-600">
                <Layers className="w-4 h-4 text-slate-400" />
                <span>Materials Listed</span>
              </span>
              <strong className="font-mono tabular-nums">{bomRows.length} items</strong>
            </div>

            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-600">
                <Clock className="w-4 h-4 text-slate-400" />
                <span>Total Making Time</span>
              </span>
              <strong className="font-mono tabular-nums">
                {builderSummary.totalCycleSec}s / {uom}
              </strong>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-600 pl-6">Total Machine Setup</span>
              <strong className="font-mono tabular-nums">
                {builderSummary.totalSetupMin} min
              </strong>
            </div>

            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-600">
                <Users className="w-4 h-4 text-slate-400" />
                <span>Peak Manpower Needed</span>
              </span>
              <strong className="font-mono tabular-nums">
                {builderSummary.peakManpower} workers
              </strong>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-600 pl-6">Effort per 100 {uom}</span>
              <strong className="font-mono tabular-nums">
                {builderSummary.workerHoursPer100} worker-hrs
              </strong>
            </div>
          </div>}

          {makeOrBuy === 'make' && <div className="space-y-2 pt-3 border-t border-slate-200 text-xs">
            <div className="flex justify-between font-mono tabular-nums">
              <span className="text-slate-600">Material Cost / {uom}:</span>
              <span>₹{builderSummary.materialCostPerUnit}</span>
            </div>
            <div className="flex justify-between font-mono tabular-nums">
              <span className="text-slate-600">Manpower Labour / {uom}:</span>
              <span>₹{builderSummary.labourCostPerUnit}</span>
            </div>
            <div className="flex justify-between text-sm font-bold text-slate-900 font-mono tabular-nums pt-1 border-t border-slate-100">
              <span>Est. Direct Cost / {uom}:</span>
              <span>₹{builderSummary.estimatedTotalCost}</span>
            </div>

            {builderSummary.estimatedTotalCost > 0 && (
              <button
                type="button"
                onClick={() => setUnitRate(builderSummary.estimatedTotalCost)}
                className="w-full mt-2 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Use ₹{builderSummary.estimatedTotalCost} as Standard Cost
              </button>
            )}
          </div>}

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Save Product & Setup</span>
          </button>
        </aside>
      </div>
    </form>
  );
}
