import { useEffect } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { LoginScreen } from './components/LoginScreen';
import { MoveQuantityModal } from './components/MoveQuantityModal';
import { NewWorkOrderModal } from './components/NewWorkOrderModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErpProvider, useErp } from './context/ErpContext';
import { AccessControlPage } from './pages/AccessControlPage';
import { CostEstimationPage } from './pages/CostEstimationPage';
import { CustomerOrdersPage } from './pages/CustomerOrdersPage';
import { MachinesCostingPage } from './pages/MachinesCostingPage';
import { MaterialsWastagePage } from './pages/MaterialsWastagePage';
import { MesPipelinePage } from './pages/MesPipelinePage';
import { ProcurementPage } from './pages/ProcurementPage';
import { ProductionDashboard } from './pages/ProductionDashboard';
import { ProductsSetupPage } from './pages/ProductsSetupPage';
import { ReportsPage } from './pages/ReportsPage';
import { WorkforcePage } from './pages/WorkforcePage';
import { ErpTab, UserRole } from './types/erp';
import { getAllowedTabsForRole, hasPermission } from './utils/permissions';

function ErpWorkspace() {
  const { user } = useAuth();
  const { activeTab, setActiveTab } = useErp();

  const role: UserRole = user?.role || 'Operator';
  const allowedTabs = getAllowedTabsForRole(role);

  useEffect(() => {
    if (!allowedTabs.includes(activeTab)) {
      setActiveTab('dashboard');
    }
  }, [activeTab, allowedTabs, setActiveTab]);

  const effectiveTab: ErpTab = allowedTabs.includes(activeTab) ? activeTab : 'dashboard';
  const canCreateWorkOrder = hasPermission(role, 'manage_production');

  return (
    <Layout>
      <ErrorBoundary key={effectiveTab}>
        {effectiveTab === 'dashboard' && <ProductionDashboard />}
        {effectiveTab === 'orders' && <CustomerOrdersPage />}
        {effectiveTab === 'estimation' && <CostEstimationPage />}
        {effectiveTab === 'mes' && <MesPipelinePage />}
        {effectiveTab === 'products' && <ProductsSetupPage />}
        {effectiveTab === 'materials' && <MaterialsWastagePage />}
        {effectiveTab === 'procurement' && <ProcurementPage />}
        {effectiveTab === 'workforce' && <WorkforcePage />}
        {effectiveTab === 'machines-costing' && <MachinesCostingPage />}
        {effectiveTab === 'reports' && <ReportsPage />}
        {effectiveTab === 'access' && <AccessControlPage />}
      </ErrorBoundary>
      <ErrorBoundary>
        {canCreateWorkOrder && <NewWorkOrderModal />}
        <MoveQuantityModal />
      </ErrorBoundary>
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
    <ErrorBoundary>
      <AuthProvider>
        <AuthGate />
      </AuthProvider>
    </ErrorBoundary>
  );
}
