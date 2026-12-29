import { ComponentType, lazy, Suspense, useEffect, useReducer } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { LoginScreen } from './components/LoginScreen';
import { MoveQuantityModal } from './components/MoveQuantityModal';
import { NewWorkOrderModal } from './components/NewWorkOrderModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErpProvider, useErp } from './context/ErpContext';
import { ErpTab } from './types/erp';

type PageFile = Promise<{ default: ComponentType }>;

/** Each page is its own file, so the first screen does not wait for all the others. */
const LOADERS: Record<ErpTab, () => PageFile> = {
  dashboard: () => import('./pages/ProductionDashboard').then((m) => ({ default: m.ProductionDashboard })),
  orders: () => import('./pages/CustomerOrdersPage').then((m) => ({ default: m.CustomerOrdersPage })),
  estimation: () => import('./pages/CostEstimationPage').then((m) => ({ default: m.CostEstimationPage })),
  mes: () => import('./pages/MesPipelinePage').then((m) => ({ default: m.MesPipelinePage })),
  products: () => import('./pages/ProductsSetupPage').then((m) => ({ default: m.ProductsSetupPage })),
  materials: () => import('./pages/MaterialsWastagePage').then((m) => ({ default: m.MaterialsWastagePage })),
  procurement: () => import('./pages/ProcurementPage').then((m) => ({ default: m.ProcurementPage })),
  workforce: () => import('./pages/WorkforcePage').then((m) => ({ default: m.WorkforcePage })),
  'machines-costing': () => import('./pages/MachinesCostingPage').then((m) => ({ default: m.MachinesCostingPage })),
  reports: () => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
  access: () => import('./pages/AccessControlPage').then((m) => ({ default: m.AccessControlPage })),
};

/** A page file is missing when the internet is gone, or when a new version went live since the portal was opened. */
async function fetchPage(load: () => PageFile): PageFile {
  try {
    return await load();
  } catch {
    const online = await fetch(window.location.pathname, { method: 'HEAD', cache: 'no-store' }).then((r) => r.ok, () => false);
    if (!online) throw new Error('There is no internet connection. Check it, then press "Try again".');
    const key = 'sky_king_packing_reloaded';
    if (Date.now() - Number(sessionStorage.getItem(key) || 0) > 60_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
      // Still here after that: something is not saved yet, and the user chose to stay.
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
    throw new Error('The portal has to be loaded again to open this page. Save what you typed, then press "Reload the app".');
  }
}

const PAGES = {} as Record<ErpTab, ComponentType>;
/** React remembers a page that failed. A new entry lets "Try again", or the next visit, fetch it once more. */
function prepare(tab: ErpTab) {
  PAGES[tab] = lazy(() =>
    fetchPage(LOADERS[tab]).catch((error) => {
      prepare(tab);
      throw error;
    })
  );
}
(Object.keys(LOADERS) as ErpTab[]).forEach(prepare);

/** Fetches the other pages once the first one is on screen. They then open at once, also after a new version went live. */
function preloadPages() {
  for (const load of Object.values(LOADERS)) load().catch(() => {});
}

function ErpWorkspace() {
  const { view, can } = useErp();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const Page = PAGES[view.tab];

  useEffect(() => {
    const timer = window.setTimeout(preloadPages, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <Layout>
      <ErrorBoundary key={view.tab} onRetry={redraw}>
        <Suspense fallback={<p role="status" className="py-16 text-center text-sm text-slate-600">Opening the page...</p>}>
          <Page />
        </Suspense>
      </ErrorBoundary>
      <ErrorBoundary>
        {can('manage_production') && <NewWorkOrderModal />}
        <MoveQuantityModal />
      </ErrorBoundary>
    </Layout>
  );
}

function AuthGate() {
  const { user, loading } = useAuth();

  if (loading) return <p role="status" className="min-h-screen flex items-center justify-center text-sm text-slate-600">Opening the portal...</p>;
  if (!user) return <LoginScreen />;

  return (
    <ErpProvider key={user.username}>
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
