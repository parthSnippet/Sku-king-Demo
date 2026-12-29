import { useState } from 'react';
import { Plus } from 'lucide-react';
import { BackupReminder } from '../components/BackupDialog';
import { DashboardPart, ExecutiveDashboard } from '../components/ExecutiveDashboard';
import { OrderFormModal } from '../components/OrderFormModal';
import { Btn, PageTitle, Tabs } from '../components/ui';
import { TodoList, WorkflowStrip } from '../components/WorkflowPanels';
import { WorkOrdersBoard } from '../components/WorkOrdersBoard';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';

const PARTS: Array<{ id: DashboardPart | 'work'; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'orders', label: 'Orders and deliveries' },
  { id: 'production', label: 'Material and production' },
  { id: 'money', label: 'Cost and profit' },
  { id: 'work', label: 'Work orders' },
];

export function ProductionDashboard() {
  const { user } = useAuth();
  const { view, show, can } = useErp();
  const [creating, setCreating] = useState(false);
  // An operator works on work orders only; prices and customers are not shown.
  const isOperator = user?.role === 'Operator';
  const part = PARTS.find((p) => p.id === view.section)?.id || 'today';

  return (
    <div className="space-y-5">
      <PageTitle title={`Hello, ${user?.displayName}`} note={user?.role === 'Operator' ? 'Your work orders and what is ready to be recorded.' : undefined}>
        {can('manage_orders') && (
          <Btn tone="primary" className="px-4 sm:text-sm" onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> New Customer Order</Btn>
        )}
      </PageTitle>

      {!isOperator && <Tabs label="Parts of the dashboard" items={PARTS} value={part} onChange={(id) => show({ tab: 'dashboard', section: id === 'today' ? undefined : id })} />}

      {(isOperator || part === 'today') && <TodoList />}
      {!isOperator && part === 'today' && (
        <>
          <WorkflowStrip />
          <BackupReminder />
        </>
      )}
      {isOperator || part === 'work' ? <WorkOrdersBoard /> : <ExecutiveDashboard part={part} />}

      {creating && <OrderFormModal onClose={() => setCreating(false)} onNewCustomer={() => show({ tab: 'orders', section: 'customers' })} />}
    </div>
  );
}
