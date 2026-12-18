import { useEffect } from 'react';
import { Layout } from './components/Layout';
import { LoginScreen } from './components/LoginScreen';
import { MoveQuantityModal } from './components/MoveQuantityModal';
import { NewWorkOrderModal } from './components/NewWorkOrderModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErpProvider, useErp } from './context/ErpContext';
import { AccessControlPage } from './pages/AccessControlPage';
import { MachinesCostingPage } from './pages/MachinesCostingPage';
import { MaterialsWastagePage } from './pages/MaterialsWastagePage';
import { MesPipelinePage } from './pages/MesPipelinePage';
import { ProductionDashboard } from './pages/ProductionDashboard';
import { ErpTab, UserRole } from './types/erp';

const ALLOWED_TABS_BY_ROLE: Record<UserRole, ErpTab[]> = {
  Admin: ['dashboard', 'mes', 'materials', 'machines-costing', 'access'],
  Supervisor: ['dashboard', 'mes', 'materials', 'machines-costing'],
  Operator: ['dashboard', 'mes'],
};

function ErpWorkspace() {
  const { user } = useAuth();
  const { activeTab, setActiveTab } = useErp();

  const role: UserRole = user?.role || 'Operator';
  const allowedTabs = ALLOWED_TABS_BY_ROLE[role];

  useEffect(() => {
    if (!allowedTabs.includes(activeTab)) {
      setActiveTab('dashboard');
    }
  }, [activeTab, allowedTabs, setActiveTab]);

  const effectiveTab: ErpTab = allowedTabs.includes(activeTab) ? activeTab : 'dashboard';
  const canCreateWorkOrder = role === 'Admin' || role === 'Supervisor';

  return (
    <Layout>
      {effectiveTab === 'dashboard' && <ProductionDashboard />}
      {effectiveTab === 'mes' && <MesPipelinePage />}
      {effectiveTab === 'materials' && <MaterialsWastagePage />}
      {effectiveTab === 'machines-costing' && <MachinesCostingPage />}
      {effectiveTab === 'access' && <AccessControlPage />}
      {canCreateWorkOrder && <NewWorkOrderModal />}
      <MoveQuantityModal />
    </Layout>
  );
}

function AuthGate() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm font-medium text-slate-600">
          Checking session...
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  return (
    <ErpProvider>
      <ErpWorkspace />
    </ErpProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}
