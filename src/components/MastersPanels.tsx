import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Plus,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { useErp } from '../context/ErpContext';
import { formatINR, formatQty, TODAY_ISO } from '../data/initialErpData';
import {
  BomLine,
  BomMaster,
  ItemMaster,
  ItemType,
  MakeOrBuy,
  OperationDef,
  RoutingStep,
  Uom,
} from '../types/erp';
import { getCellKindStyle } from '../utils/lotEngine';

export function ItemMasterPanel() {
  const { state, upsertItem } = useErp();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ItemType>('ALL');
  const [editingCode, setEditingCode] = useState<string>('');
  const [name, setName] = useState('');
  const [uom, setUom] = useState<Uom>('pcs');
  const [type, setType] = useState<ItemType>('part');
  const [makeOrBuy, setMakeOrBuy] = useState<MakeOrBuy>('make');
  const [unitRate, setUnitRate] = useState<number>(45);
  const [sellingPrice, setSellingPrice] = useState<number>(0);
  const [stockFree, setStockFree] = useState<number>(500);
  const [minStock, setMinStock] = useState<number>(200);
  const [warehouse, setWarehouse] = useState('WIP-RACK-A');
  const [supplier, setSupplier] = useState('In-House Manufacturing');
  const [spec, setSpec] = useState('');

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

  const loadForEdit = (item: ItemMaster) => {
    setEditingCode(item.code);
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
  };

  const resetForm = () => {
    setEditingCode('');
    setName('');
    setUom('pcs');
    setType('part');
    setMakeOrBuy('make');
    setUnitRate(45);
    setSellingPrice(0);
    setStockFree(0);
    setMinStock(100);
    setWarehouse('WIP-RACK-A');
    setSupplier('In-House Manufacturing');
    setSpec('');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const res = upsertItem({
      code: editingCode,
      name,
      uom,
      type,
      makeOrBuy,
      unitRate,
      sellingPrice,
      stockFree,
      minStock,
      warehouse,
      supplier,
      spec,
    });
    if (res.ok && !editingCode) {
      resetForm();
    }
  };

  const qtyStep = uom === 'pcs' ? 1 : 0.1;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Add / Edit Item Form */}
      <section className="xl:col-span-5 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-900">
            {editingCode ? `Edit Item: ${editingCode}` : 'Add Catalogue Item'}
          </h3>
          {editingCode && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              + New Item
            </button>
          )}
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="im-code" className="block text-xs font-semibold text-slate-700 mb-1">
                Item Code (auto if blank)
              </label>
              <input
                id="im-code"
                type="text"
                value={editingCode}
                onChange={(e) => setEditingCode(e.target.value)}
                placeholder="Auto e.g. SKP-PRT-00010"
                className={`w-full rounded-lg border px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>

            <div>
              <label htmlFor="im-uom" className="block text-xs font-semibold text-slate-700 mb-1">
                UOM (Unit of Measure)
              </label>
              <select
                id="im-uom"
                value={uom}
                onChange={(e) => setUom(e.target.value as Uom)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                <option value="pcs">pcs (Integer pieces)</option>
                <option value="kg">kg (Decimal weight)</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="im-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Item Name
            </label>
            <input
              id="im-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder="e.g. Precision Ground Shaft 32mm"
              className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                'user'
              )}`}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="im-type" className="block text-xs font-semibold text-slate-700 mb-1">
                Item Type
              </label>
              <select
                id="im-type"
                value={type}
                onChange={(e) => setType(e.target.value as ItemType)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                <option value="finished">Finished Good</option>
                <option value="part">Manufactured Part / Sub-Assembly</option>
                <option value="raw">Raw Material</option>
              </select>
            </div>

            <div>
              <label htmlFor="im-mob" className="block text-xs font-semibold text-slate-700 mb-1">
                Make or Buy
              </label>
              <select
                id="im-mob"
                value={makeOrBuy}
                onChange={(e) => setMakeOrBuy(e.target.value as MakeOrBuy)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              >
                <option value="make">Make (In-House)</option>
                <option value="buy">Buy (Purchased)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="im-rate" className="block text-xs font-semibold text-slate-700 mb-1">
                Std Cost (₹/{uom})
              </label>
              <input
                id="im-rate"
                type="number"
                min={0}
                step={0.05}
                value={unitRate}
                onChange={(e) => setUnitRate(Number(e.target.value))}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
            <div>
              <label htmlFor="im-sell" className="block text-xs font-semibold text-slate-700 mb-1">
                Sell Price (₹/{uom})
              </label>
              <input
                id="im-sell"
                type="number"
                min={0}
                step={0.05}
                value={sellingPrice}
                onChange={(e) => setSellingPrice(Number(e.target.value))}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
            <div>
              <label htmlFor="im-free" className="block text-xs font-semibold text-slate-700 mb-1">
                Free Stock ({uom})
              </label>
              <input
                id="im-free"
                type="number"
                min={0}
                step={qtyStep}
                value={stockFree}
                onChange={(e) => setStockFree(Number(e.target.value))}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
            <div>
              <label htmlFor="im-min" className="block text-xs font-semibold text-slate-700 mb-1">
                Min Level ({uom})
              </label>
              <input
                id="im-min"
                type="number"
                min={0}
                step={qtyStep}
                value={minStock}
                onChange={(e) => setMinStock(Number(e.target.value))}
                className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="im-wh" className="block text-xs font-semibold text-slate-700 mb-1">
                Warehouse / Bay
              </label>
              <input
                id="im-wh"
                type="text"
                value={warehouse}
                onChange={(e) => setWarehouse(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
            <div>
              <label htmlFor="im-sup" className="block text-xs font-semibold text-slate-700 mb-1">
                Supplier / Dept
              </label>
              <input
                id="im-sup"
                type="text"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                  'user'
                )}`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="im-spec" className="block text-xs font-semibold text-slate-700 mb-1">
              Technical Spec
            </label>
            <input
              id="im-spec"
              type="text"
              value={spec}
              onChange={(e) => setSpec(e.target.value)}
              placeholder="e.g. EN19 Steel · Grade A"
              className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                'user'
              )}`}
            />
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold py-2.5 px-4 rounded-lg cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{editingCode ? 'Update Item Master' : 'Save New Item'}</span>
          </button>
        </form>
      </section>

      {/* Item Catalogue Table */}
      <section className="xl:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">
            Item Master ({filteredItems.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="im-search" className="sr-only">
                Search items
              </label>
              <input
                id="im-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code or name..."
                className="rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <label htmlFor="im-filter-type" className="sr-only">
              Filter item type
            </label>
            <select
              id="im-filter-type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ItemType)}
              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Types</option>
              <option value="finished">Finished</option>
              <option value="part">Part</option>
              <option value="raw">Raw</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="py-2.5 px-3">Code & Name</th>
                <th className="py-2.5 px-3">Type / Mode</th>
                <th className="py-2.5 px-3 text-right">Std Rate</th>
                <th className="py-2.5 px-3 text-right">Free Stock</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map((it) => {
                const kind = it.dataSource === 'seeded' ? 'seeded' : 'user';
                return (
                  <tr key={it.code} className="hover:bg-slate-50">
                    <td className={`py-2.5 px-3 ${getCellKindStyle(kind)}`}>
                      <p className="font-mono font-bold text-slate-900">{it.code}</p>
                      <p className="text-slate-700 truncate max-w-[230px]">{it.name}</p>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap capitalize">
                      {it.type} · <span className="font-mono">{it.makeOrBuy}</span> · {it.uom}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatINR(it.unitRate)}/{it.uom}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatQty(it.stockFree, it.uom)} {it.uom}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => loadForEdit(it)}
                        className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function BomMasterPanel() {
  const { state, saveBomMaster } = useErp();

  const [selectedBomCode, setSelectedBomCode] = useState(state.boms[0]?.bomCode || '');
  const selectedBom = useMemo(
    () => state.boms.find((b) => b.bomCode === selectedBomCode) || state.boms[0],
    [state.boms, selectedBomCode]
  );

  const [lineSearch, setLineSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  // Draft new BOM version
  const [newParentCode, setNewParentCode] = useState(
    state.items.find((i) => i.type !== 'raw')?.code || state.items[0]?.code || ''
  );
  const [newVersion, setNewVersion] = useState('R01');
  const [newEffective, setNewEffective] = useState(TODAY_ISO);

  // Add line to current BOM
  const [addChildCode, setAddChildCode] = useState(
    state.items.find((i) => i.type !== 'finished')?.code || state.items[0]?.code || ''
  );
  const [addQtyPer, setAddQtyPer] = useState<number>(1);
  const [addScrapPct, setAddScrapPct] = useState<number>(2);

  const filteredLines = useMemo(() => {
    if (!selectedBom) return [];
    const q = lineSearch.trim().toLowerCase();
    if (!q) return selectedBom.lines;
    return selectedBom.lines.filter((line) => {
      const child = state.items.find((i) => i.code === line.childItemCode);
      return (
        line.childItemCode.toLowerCase().includes(q) ||
        (child?.name || '').toLowerCase().includes(q)
      );
    });
  }, [selectedBom, lineSearch, state.items]);

  const totalPages = Math.max(1, Math.ceil(filteredLines.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedLines = filteredLines.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleAddLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBom) return;
    const nextLine: BomLine = {
      id: `BL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      childItemCode: addChildCode,
      qtyPer: Math.max(0.001, Number(addQtyPer) || 1),
      scrapPct: Math.max(0, Number(addScrapPct) || 0),
    };
    saveBomMaster({
      ...selectedBom,
      lines: [...selectedBom.lines, nextLine],
    });
  };

  const handleDeleteLine = (lineId: string) => {
    if (!selectedBom || selectedBom.lines.length <= 1) return;
    saveBomMaster({
      ...selectedBom,
      lines: selectedBom.lines.filter((l) => l.id !== lineId),
    });
  };

  const handleCreateBomVersion = (e: React.FormEvent) => {
    e.preventDefault();
    const shortParent = newParentCode.replace('SKP-ITM-', '').replace('SKP-PRT-', '');
    const bomCode = `SKP-BOM-${shortParent}-${newVersion.trim().toUpperCase() || 'R01'}`;
    const newBom: BomMaster = {
      bomCode,
      parentItemCode: newParentCode,
      version: newVersion.trim().toUpperCase() || 'R01',
      effectiveFrom: newEffective || TODAY_ISO,
      lines: [
        {
          id: `BL-${Date.now()}`,
          childItemCode: addChildCode,
          qtyPer: Math.max(0.001, Number(addQtyPer) || 1),
          scrapPct: Math.max(0, Number(addScrapPct) || 0),
        },
      ],
    };
    const res = saveBomMaster(newBom);
    if (res.ok) {
      setSelectedBomCode(bomCode);
      setPage(1);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Selector & New Version Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <h3 className="text-base font-bold text-slate-900">
            Select Versioned BOM (Supports 500+ Child Lines)
          </h3>
          <div>
            <label htmlFor="bom-select" className="block text-xs font-semibold text-slate-700 mb-1">
              Active BOM Revision
            </label>
            <select
              id="bom-select"
              value={selectedBom?.bomCode || ''}
              onChange={(e) => {
                setSelectedBomCode(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {state.boms.map((b) => {
                const parent = state.items.find((i) => i.code === b.parentItemCode);
                return (
                  <option key={b.bomCode} value={b.bomCode}>
                    {b.bomCode} · {b.parentItemCode} ({parent?.name || b.parentItemCode}) · Eff {b.effectiveFrom} ({b.lines.length} lines)
                  </option>
                );
              })}
            </select>
          </div>

          {selectedBom && (
            <form onSubmit={handleAddLine} className="pt-2 border-t border-slate-100 space-y-2.5">
              <p className="text-xs font-bold text-slate-700">
                Append Child Component to {selectedBom.bomCode}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <div className="sm:col-span-2">
                  <label htmlFor="bom-add-child" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Child Item
                  </label>
                  <select
                    id="bom-add-child"
                    value={addChildCode}
                    onChange={(e) => setAddChildCode(e.target.value)}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                      'user'
                    )}`}
                  >
                    {state.items.map((it) => (
                      <option key={it.code} value={it.code}>
                        {it.code} — {it.name} ({it.uom})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="bom-add-qty" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Qty Per Parent
                  </label>
                  <input
                    id="bom-add-qty"
                    type="number"
                    min={0.001}
                    step={0.001}
                    value={addQtyPer}
                    onChange={(e) => setAddQtyPer(Number(e.target.value))}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                      'user'
                    )}`}
                  />
                </div>
                <div>
                  <label htmlFor="bom-add-scrap" className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Scrap %
                  </label>
                  <input
                    id="bom-add-scrap"
                    type="number"
                    min={0}
                    step={0.1}
                    value={addScrapPct}
                    onChange={(e) => setAddScrapPct(Number(e.target.value))}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                      'user'
                    )}`}
                  />
                </div>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Child Line</span>
              </button>
            </form>
          )}
        </section>

        <section className="lg:col-span-6 bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <h3 className="text-base font-bold text-slate-900">Create New Versioned BOM</h3>
          <form onSubmit={handleCreateBomVersion} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="nb-parent" className="block text-xs font-semibold text-slate-700 mb-1">
                  Parent Item
                </label>
                <select
                  id="nb-parent"
                  value={newParentCode}
                  onChange={(e) => setNewParentCode(e.target.value)}
                  className={`w-full rounded-lg border px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                >
                  {state.items
                    .filter((i) => i.type !== 'raw')
                    .map((i) => (
                      <option key={i.code} value={i.code}>
                        {i.code} — {i.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label htmlFor="nb-ver" className="block text-xs font-semibold text-slate-700 mb-1">
                  Version
                </label>
                <input
                  id="nb-ver"
                  type="text"
                  value={newVersion}
                  onChange={(e) => setNewVersion(e.target.value)}
                  required
                  className={`w-full rounded-lg border px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label htmlFor="nb-eff" className="block text-xs font-semibold text-slate-700 mb-1">
                  Effective From
                </label>
                <input
                  id="nb-eff"
                  type="date"
                  value={newEffective}
                  onChange={(e) => setNewEffective(e.target.value)}
                  required
                  className={`w-full rounded-lg border px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 ${getCellKindStyle(
                    'user'
                  )}`}
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-blue-700 text-blue-800 hover:bg-blue-50 text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create BOM Version</span>
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Paginated Child Lines Table */}
      {selectedBom && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {selectedBom.bomCode} Component Lines ({filteredLines.length} total)
              </h3>
              <p className="text-xs text-slate-500">
                Paginated at 25 lines per page so 500+ line assemblies stay responsive.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="bom-line-search" className="sr-only">
                Search BOM lines
              </label>
              <input
                id="bom-line-search"
                type="text"
                value={lineSearch}
                onChange={(e) => {
                  setLineSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter child items..."
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2.5 px-4">#</th>
                  <th className="py-2.5 px-4">Child Item Code & Name</th>
                  <th className="py-2.5 px-4">Type / UOM</th>
                  <th className="py-2.5 px-4 text-right">Qty Per</th>
                  <th className="py-2.5 px-4 text-right">Scrap %</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedLines.map((line, i) => {
                  const child = state.items.find((it) => it.code === line.childItemCode);
                  return (
                    <tr key={line.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-slate-500">
                        {(safePage - 1) * pageSize + i + 1}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="font-mono font-bold text-slate-900">
                          {line.childItemCode}
                        </span>{' '}
                        — {child?.name || line.childItemCode}
                      </td>
                      <td className="py-2.5 px-4 capitalize">
                        {child?.type || 'part'} · {child?.uom || 'pcs'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {line.qtyPer}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {line.scrapPct}%
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {selectedBom.lines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteLine(line.id)}
                            className="inline-flex items-center gap-1 text-rose-700 hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-600">
                Page {safePage} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-slate-300 disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded border border-slate-300 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function RoutingOpsPanel() {
  const { state, saveItemRouting, saveOperationsList } = useErp();

  const routableItems = useMemo(
    () => state.items.filter((i) => i.type !== 'raw'),
    [state.items]
  );

  const [selectedItemCode, setSelectedItemCode] = useState(routableItems[0]?.code || 'SKP-ITM-00001');
  const [draftSteps, setDraftSteps] = useState<RoutingStep[]>(
    () => (state.routings[routableItems[0]?.code || 'SKP-ITM-00001'] || []).map((s) => ({ ...s }))
  );

  const handleSelectRoutingItem = (code: string) => {
    setSelectedItemCode(code);
    setDraftSteps((state.routings[code] || []).map((s) => ({ ...s })));
  };

  const handleAddRoutingStep = () => {
    const firstOp = state.operations[0];
    if (!firstOp) return;
    const maxSeq = draftSteps.reduce((m, s) => Math.max(m, s.seqNo), 0);
    setDraftSteps((prev) => [
      ...prev,
      {
        seqNo: maxSeq + 10,
        opCode: firstOp.opCode,
        opName: firstOp.name,
        workCentre: firstOp.defaultWorkCentre,
        cycleTimePerPcSec: 12,
        setupTimeMin: 15,
        isOutsourced: false,
      },
    ]);
  };

  // User-definable Operations Master editor
  const [opsDraft, setOpsDraft] = useState<OperationDef[]>(() =>
    state.operations.map((o) => ({ ...o }))
  );
  const [newOpCode, setNewOpCode] = useState('OP-11');
  const [newOpName, setNewOpName] = useState('');
  const [newOpWc, setNewOpWc] = useState('SKP-MJ-2026-01');

  const moveOp = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= opsDraft.length) return;
    const copy = opsDraft.map((o) => ({ ...o }));
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    setOpsDraft(copy);
  };

  const handleAddOp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOpName.trim() || !newOpCode.trim()) return;
    const nextOps = [
      ...opsDraft,
      {
        opCode: newOpCode.trim().toUpperCase(),
        name: newOpName.trim(),
        short: newOpName.trim().slice(0, 18),
        description: 'User-defined shopfloor operation',
        defaultWorkCentre: newOpWc.trim() || 'SKP-MJ-2026-01',
      },
    ];
    setOpsDraft(nextOps);
    saveOperationsList(nextOps);
    setNewOpName('');
    setNewOpCode(`OP-${nextOps.length + 1}`);
  };

  return (
    <div className="space-y-6">
      {/* Per-Item Routing Master */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Item Routing Master (Copied Automatically to Work Orders)
            </h3>
            <p className="text-xs text-slate-500">
              Define operation sequence, work centre, cycle time (sec/pc), setup time (min), and outsourcing once per item.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="rt-item-select" className="text-xs font-semibold text-slate-600">
              Item:
            </label>
            <select
              id="rt-item-select"
              value={selectedItemCode}
              onChange={(e) => handleSelectRoutingItem(e.target.value)}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {routableItems.map((it) => (
                <option key={it.code} value={it.code}>
                  {it.code} — {it.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="py-2.5 px-3">Seq</th>
                <th className="py-2.5 px-3">Operation</th>
                <th className="py-2.5 px-3">Work Centre</th>
                <th className="py-2.5 px-3 text-right">Cycle (sec/pc)</th>
                <th className="py-2.5 px-3 text-right">Setup (min)</th>
                <th className="py-2.5 px-3 text-center">Outsourced</th>
                <th className="py-2.5 px-3 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {draftSteps.map((step, idx) => (
                <tr key={`${step.seqNo}-${idx}`}>
                  <td className="py-2 px-3">
                    <input
                      type="number"
                      min={1}
                      step={5}
                      aria-label={`Sequence number row ${idx + 1}`}
                      value={step.seqNo}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraftSteps((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, seqNo: val } : s))
                        );
                      }}
                      className={`w-16 rounded border px-2 py-1 font-mono ${getCellKindStyle('user')}`}
                    />
                  </td>
                  <td className="py-2 px-3">
                    <select
                      aria-label={`Operation row ${idx + 1}`}
                      value={step.opCode}
                      onChange={(e) => {
                        const op = state.operations.find((o) => o.opCode === e.target.value);
                        setDraftSteps((prev) =>
                          prev.map((s, i) =>
                            i === idx
                              ? {
                                  ...s,
                                  opCode: e.target.value,
                                  opName: op?.name || e.target.value,
                                  workCentre: op?.defaultWorkCentre || s.workCentre,
                                }
                              : s
                          )
                        );
                      }}
                      className={`rounded border px-2 py-1 ${getCellKindStyle('user')}`}
                    >
                      {state.operations.map((o) => (
                        <option key={o.opCode} value={o.opCode}>
                          {o.opCode} — {o.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="text"
                      aria-label={`Work centre row ${idx + 1}`}
                      value={step.workCentre}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraftSteps((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, workCentre: val } : s))
                        );
                      }}
                      className={`w-32 rounded border px-2 py-1 font-mono ${getCellKindStyle('user')}`}
                    />
                  </td>
                  <td className="py-2 px-3 text-right">
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      aria-label={`Cycle sec row ${idx + 1}`}
                      value={step.cycleTimePerPcSec}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraftSteps((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, cycleTimePerPcSec: val } : s
                          )
                        );
                      }}
                      className={`w-20 rounded border px-2 py-1 text-right font-mono ${getCellKindStyle(
                        'user'
                      )}`}
                    />
                  </td>
                  <td className="py-2 px-3 text-right">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      aria-label={`Setup min row ${idx + 1}`}
                      value={step.setupTimeMin}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraftSteps((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, setupTimeMin: val } : s))
                        );
                      }}
                      className={`w-20 rounded border px-2 py-1 text-right font-mono ${getCellKindStyle(
                        'user'
                      )}`}
                    />
                  </td>
                  <td className="py-2 px-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={`Outsourced row ${idx + 1}`}
                      checked={step.isOutsourced}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setDraftSteps((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, isOutsourced: checked } : s
                          )
                        );
                      }}
                    />
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        setDraftSteps((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-rose-700 hover:underline cursor-pointer"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={handleAddRoutingStep}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Operation Step</span>
          </button>

          <button
            type="button"
            onClick={() => saveItemRouting(selectedItemCode, draftSteps)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Routing for {selectedItemCode}</span>
          </button>
        </div>
      </section>

      {/* User-Definable Operations Master */}
      <section className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Operations Master (User-Definable · Edit, Rename, Reorder or Delete)
            </h3>
            <p className="text-xs text-slate-500">
              Seeded with 10 standard shopfloor operations. Customize names, default work centres, and sequence order.
            </p>
          </div>
          <button
            type="button"
            onClick={() => saveOperationsList(opsDraft)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Operations Order & Edits</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="py-2 px-3">Order</th>
                <th className="py-2 px-3">Code</th>
                <th className="py-2 px-3">Operation Name</th>
                <th className="py-2 px-3">Default Work Centre</th>
                <th className="py-2 px-3 text-right">Action</th>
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
                        onClick={() => moveOp(idx, -1)}
                        aria-label={`Move ${op.opCode} up`}
                        className="p-1 rounded border border-slate-300 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === opsDraft.length - 1}
                        onClick={() => moveOp(idx, 1)}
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
                      aria-label={`Name for ${op.opCode}`}
                      value={op.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOpsDraft((prev) =>
                          prev.map((o, i) => (i === idx ? { ...o, name: val } : o))
                        );
                      }}
                      className={`w-full min-w-[200px] rounded border px-2 py-1 ${getCellKindStyle(
                        'user'
                      )}`}
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="text"
                      aria-label={`Work centre for ${op.opCode}`}
                      value={op.defaultWorkCentre}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOpsDraft((prev) =>
                          prev.map((o, i) =>
                            i === idx ? { ...o, defaultWorkCentre: val } : o
                          )
                        );
                      }}
                      className={`w-40 rounded border px-2 py-1 font-mono ${getCellKindStyle(
                        'user'
                      )}`}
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
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={handleAddOp} className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label htmlFor="op-new-code" className="block text-xs font-semibold text-slate-700 mb-1">
              New Op Code
            </label>
            <input
              id="op-new-code"
              type="text"
              value={newOpCode}
              onChange={(e) => setNewOpCode(e.target.value)}
              required
              className={`w-full rounded-lg border px-3 py-1.5 text-xs font-mono ${getCellKindStyle(
                'user'
              )}`}
            />
          </div>
          <div>
            <label htmlFor="op-new-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Operation Name
            </label>
            <input
              id="op-new-name"
              type="text"
              value={newOpName}
              onChange={(e) => setNewOpName(e.target.value)}
              required
              placeholder="e.g. Heat Treatment"
              className={`w-full rounded-lg border px-3 py-1.5 text-xs ${getCellKindStyle('user')}`}
            />
          </div>
          <div>
            <label htmlFor="op-new-wc" className="block text-xs font-semibold text-slate-700 mb-1">
              Default Work Centre
            </label>
            <input
              id="op-new-wc"
              type="text"
              value={newOpWc}
              onChange={(e) => setNewOpWc(e.target.value)}
              className={`w-full rounded-lg border px-3 py-1.5 text-xs font-mono ${getCellKindStyle(
                'user'
              )}`}
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Operation</span>
          </button>
        </form>
      </section>
    </div>
  );
}
