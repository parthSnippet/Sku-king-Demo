export function CellColorKey({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs ${
        compact ? '' : 'bg-white border border-slate-200 rounded-lg px-3 py-2'
      }`}
      aria-label="Cell data source colour key"
    >
      <span className="font-semibold text-slate-600">Cell Colour Key:</span>
      <span className="inline-flex items-center gap-1.5 text-slate-700">
        <span className="w-3 h-3 rounded-sm bg-slate-100 border border-slate-300 inline-block" />
        <span>Seeded / Imported</span>
      </span>
      <span className="inline-flex items-center gap-1.5 text-sky-900">
        <span className="w-3 h-3 rounded-sm bg-sky-100 border border-sky-300 inline-block" />
        <span>User-Typed / Editable</span>
      </span>
      <span className="inline-flex items-center gap-1.5 text-amber-900">
        <span className="w-3 h-3 rounded-sm bg-amber-100 border border-amber-300 inline-block" />
        <span>Formula / Computed</span>
      </span>
    </div>
  );
}
