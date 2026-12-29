import { ErpTab, UserRole } from '../types/erp';

export type ErpPermission =
  | 'manage_orders'
  | 'manage_estimates'
  | 'approve_estimates'
  | 'release_qc'
  | 'manage_products'
  | 'manage_inventory'
  | 'manage_procurement'
  | 'manage_production'
  | 'record_production'
  | 'manage_workforce'
  | 'manage_qc'
  | 'manage_dispatch'
  | 'manage_finance'
  | 'manage_users'
  | 'view_reports'
  | 'reset_data';

const ALL_PERMISSIONS: ErpPermission[] = [
  'manage_orders',
  'manage_estimates',
  'approve_estimates',
  'release_qc',
  'manage_products',
  'manage_inventory',
  'manage_procurement',
  'manage_production',
  'record_production',
  'manage_workforce',
  'manage_qc',
  'manage_dispatch',
  'manage_finance',
  'manage_users',
  'view_reports',
  'reset_data',
];

export const ROLE_PERMISSIONS: Record<UserRole, ErpPermission[]> = {
  'Super Admin': ALL_PERMISSIONS,
  Admin: ALL_PERMISSIONS,
  'Order Manager': ['manage_orders', 'manage_estimates', 'view_reports'],
  'Purchase Manager': ['manage_procurement', 'manage_inventory', 'view_reports'],
  'Inventory Manager': ['manage_inventory', 'view_reports'],
  'Production Manager': ['manage_estimates', 'approve_estimates', 'release_qc', 'manage_production', 'record_production', 'manage_products', 'manage_workforce', 'manage_qc', 'view_reports'],
  'Production Supervisor': ['manage_production', 'record_production', 'manage_workforce', 'view_reports'],
  Supervisor: [
    'manage_estimates',
    'manage_orders',
    'manage_products',
    'manage_inventory',
    'manage_procurement',
    'manage_production',
    'record_production',
    'manage_workforce',
    'manage_qc',
    'manage_dispatch',
    'view_reports',
  ],
  'Quality Inspector': ['manage_qc', 'record_production', 'view_reports'],
  Accountant: ['manage_finance', 'view_reports'],
  'Dispatch Manager': ['manage_dispatch', 'view_reports'],
  Operator: ['record_production'],
};

/** What a permission allows, in plain words. */
export const PERMISSION_LABEL: Record<ErpPermission, string> = {
  manage_orders: 'customers and orders',
  manage_estimates: 'cost estimates',
  approve_estimates: 'approval of plans and material lists',
  release_qc: 'release of goods on hold',
  manage_products: 'products and material lists',
  manage_inventory: 'stock',
  manage_procurement: 'purchases',
  manage_production: 'production and machines',
  record_production: 'production progress',
  manage_workforce: 'employees and working hours',
  manage_qc: 'quality checks',
  manage_dispatch: 'packing and delivery',
  manage_finance: 'expenses and payments',
  manage_users: 'logins',
  view_reports: 'reports',
  reset_data: 'restoring and resetting data',
};

export function hasPermission(role: UserRole | undefined, permission: ErpPermission): boolean {
  if (!role) return false;
  return (ROLE_PERMISSIONS[role] || []).includes(permission);
}

export function isAdminRole(role: UserRole | undefined): boolean {
  return role === 'Admin' || role === 'Super Admin';
}

export function getAllowedTabsForRole(role: UserRole): ErpTab[] {
  if (role === 'Super Admin' || role === 'Admin') {
    return [
      'dashboard',
      'orders',
      'estimation',
      'mes',
      'products',
      'materials',
      'procurement',
      'workforce',
      'machines-costing',
      'reports',
      'access',
    ];
  }
  if (role === 'Supervisor' || role === 'Production Manager') {
    return [
      'dashboard',
      'orders',
      'estimation',
      'mes',
      'products',
      'materials',
      'procurement',
      'workforce',
      'machines-costing',
      'reports',
    ];
  }
  if (role === 'Order Manager') {
    return ['dashboard', 'orders', 'estimation', 'products', 'reports'];
  }
  if (role === 'Purchase Manager') {
    return ['dashboard', 'orders', 'materials', 'procurement', 'reports'];
  }
  if (role === 'Inventory Manager') {
    return ['dashboard', 'orders', 'materials', 'products', 'reports'];
  }
  if (role === 'Production Supervisor') {
    return ['dashboard', 'orders', 'estimation', 'mes', 'workforce', 'machines-costing', 'reports'];
  }
  if (role === 'Quality Inspector') {
    return ['dashboard', 'orders', 'mes', 'reports'];
  }
  if (role === 'Accountant') {
    return ['dashboard', 'orders', 'estimation', 'procurement', 'machines-costing', 'reports'];
  }
  if (role === 'Dispatch Manager') {
    return ['dashboard', 'orders', 'materials', 'reports'];
  }
  return ['dashboard', 'mes'];
}

export const ALL_ROLES: UserRole[] = [
  'Super Admin',
  'Admin',
  'Order Manager',
  'Purchase Manager',
  'Inventory Manager',
  'Production Manager',
  'Production Supervisor',
  'Supervisor',
  'Quality Inspector',
  'Accountant',
  'Dispatch Manager',
  'Operator',
];
