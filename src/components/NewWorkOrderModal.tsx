import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatQty, TODAY_ISO } from '../data/initialErpData';
import { WorkOrder } from '../types/erp';
import { getLatestBomForItem, roundByUom } from '../utils/lotEngine';
import { ActionForm, DataTable, Modal, Notice } from './ui';

/** A work order without a customer order, for example to fill the stock. */
export function NewWorkOrderModal() {
  const { user } = useAuth();
  const { state, isNewOrderModalOpen, setIsNewOrderModalOpen, createWorkOrder, openMesForWorkOrder } = useErp();
  if (!isNewOrderModalOpen) return null;
  const close = () => setIsNewOrderModalOpen(false);
  const products = state.items.filter((i) => i.type === 'finished' || (i.type === 'part' && i.makeOrBuy === 'make'));

  return (
    <Modal title="New work order" onClose={close} wide>
      <Notice>
        Use this for goods without a customer order, for example to fill the stock. The work for a customer order is released in that order, under Production Schedule.
      </Notice>
      <ActionForm
        columns="sm:grid-cols-2 lg:grid-cols-3"
        submitLabel="Create work order"
        disabledReason={products.length === 0 ? 'Add a product that you make in Products & Setup first.' : undefined}
        onCancel={close}
        fields={(v) => [
          { name: 'productCode', label: 'Product', type: 'select', options: products.map((p) => ({ value: p.code, label: `${p.name} (${p.code})` })), wide: true },
          { name: 'qty', label: `Quantity (${products.find((p) => p.code === v.productCode)?.uom || 'pcs'})`, type: 'number', required: true },
          { name: 'customer', label: 'Customer or purpose', required: true, placeholder: 'For example: Stock' },
          { name: 'soRef', label: 'Reference' },
          { name: 'priority', label: 'Priority', type: 'select', options: ['Normal', 'High (Urgent)', 'Low'] },
          { name: 'machineId', label: 'Main machine', type: 'select', options: state.machines.map((m) => ({ value: m.id, label: `${m.name} (${m.status})` })) },
          { name: 'shift', label: 'Shift', type: 'select', options: ['Shift A (06:00 - 14:00)', 'Shift B (14:00 - 22:00)', 'Shift C (22:00 - 06:00)'] },
          { name: 'supervisor', label: 'Supervisor', value: user?.displayName || '', required: true },
        ]}
        onSubmit={(v) => {
          const res = createWorkOrder({
            customer: v.customer,
            soRef: v.soRef,
            productCode: v.productCode,
            requiredQty: Number(v.qty),
            machineId: v.machineId,
            shift: v.shift,
            priority: v.priority as WorkOrder['priority'],
            supervisor: v.supervisor,
          });
          if (res.ok && res.id) {
            close();
            openMesForWorkOrder(res.id);
          }
          return res;
        }}
      >
        {(v) => <MaterialCheck productCode={v.productCode} qty={Number(v.qty) || 0} />}
      </ActionForm>
    </Modal>
  );
}

function MaterialCheck({ productCode, qty }: { productCode: string; qty: number }) {
  const { state } = useErp();
  const bom = getLatestBomForItem(productCode, state.boms, TODAY_ISO);
  if (!bom) return <Notice tone="warn">This product has no material list (BOM), so the stock cannot be checked.</Notice>;
  const rows = bom.lines.map((line) => {
    const item = state.items.find((i) => i.code === line.childItemCode);
    const uom = item?.uom || 'pcs';
    const needed = roundByUom(qty * line.qtyPer * (1 + (line.scrapPct || 0) / 100), uom);
    const available = item ? Math.max(0, roundByUom(item.stockFree - (item.reservedStock || 0), uom)) : 0;
    return { code: line.childItemCode, name: item?.name || line.childItemCode, uom, needed, available, short: Math.max(0, roundByUom(needed - available, uom)) };
  });
  const missing = rows.some((r) => r.short > 0);
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-bold text-slate-900">Material for this quantity</h4>
      <DataTable
        rows={rows}
        rowKey={(r) => r.code}
        empty="The material list is empty."
        columns={[
          { label: 'Material', render: (r) => <strong>{r.name}</strong> },
          { label: 'Needed', num: true, render: (r) => `${formatQty(r.needed, r.uom)} ${r.uom}` },
          { label: 'Available', num: true, render: (r) => `${formatQty(r.available, r.uom)} ${r.uom}` },
          { label: 'Short', num: true, render: (r) => (r.short > 0 ? <strong className="text-rose-700">{formatQty(r.short, r.uom)} {r.uom}</strong> : '0') },
        ]}
      />
      {missing && <Notice tone="warn">Some material is missing. The work order can be created, and waits with the status Material Pending.</Notice>}
    </div>
  );
}
