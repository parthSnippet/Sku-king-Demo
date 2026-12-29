import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { AuthUser, UserRole } from '../types/erp';
import { ALL_ROLES, isAdminRole, ROLE_PERMISSIONS } from '../utils/permissions';

export function AccessControlPage() {
  const { user, fetchUsers, createUserAccount, deleteUserAccount } = useAuth();
  const { addToast } = useErp();

  const [accounts, setAccounts] = useState<AuthUser[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('Supervisor');
  const [newShift, setNewShift] = useState('Shift A (06:00 - 14:00)');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAccounts = useCallback(async () => {
    setLoadingList(true);
    const list = await fetchUsers();
    setAccounts(list);
    setLoadingList(false);
  }, [fetchUsers]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);

    const result = await createUserAccount({
      username: newUsername,
      displayName: newDisplayName,
      password: newPassword,
      role: newRole,
      shift: newShift,
    });

    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error || 'Could not create user.');
      return;
    }

    addToast(`Created ${newRole} login for ${newDisplayName} (@${newUsername.trim().toLowerCase()}).`, 'success');
    setNewUsername('');
    setNewDisplayName('');
    setNewPassword('');
    await loadAccounts();
  };

  const handleDeleteUser = async (targetUsername: string) => {
    const result = await deleteUserAccount(targetUsername);
    if (!result.ok) {
      addToast(result.error || 'Could not remove user.', 'warn');
      return;
    }
    addToast(`Removed login account @${targetUsername}.`, 'info');
    await loadAccounts();
  };

  if (!isAdminRole(user?.role)) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center">
        <p className="text-sm font-semibold text-slate-800">
          Admin or Super Admin access is required to manage user accounts.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
          User Access & Role Permissions
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Create staff logins across 12 enterprise ERP roles. Accounts and ERP data are saved directly in browser localStorage with salted SHA-256 password hashes.
        </p>
      </div>

      {/* Role Permissions Matrix */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-amber-700">Super Admin / Admin</p>
          <p className="text-sm font-bold text-slate-900">Full Plant & Financial Control</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            Accesses every ERP module, order P&L, procurement, audit logs, demo reset, and user management.
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-blue-700">Department Managers & Supervisors</p>
          <p className="text-sm font-bold text-slate-900">Scoped Functional Permissions</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            Order, Purchase, Inventory, Production, Quality, Dispatch, and Accountant roles restrict tabs and write actions to each department.
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-emerald-700">Operator</p>
          <p className="text-sm font-bold text-slate-900">Shopfloor Execution Only</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            Views live work orders and records stage run output, rejections, and downtime in the 10-stage MES board.
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Create Account Form */}
        <section className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <UserPlus className="w-4 h-4 text-blue-700" />
            <h3 className="text-base font-bold text-slate-900">Add Staff Login</h3>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 font-medium"
            >
              {formError}
            </div>
          )}

          <form onSubmit={handleCreateUser} className="space-y-3.5">
            <div>
              <label htmlFor="u-name" className="block text-xs font-semibold text-slate-700 mb-1">
                Full Name
              </label>
              <input
                id="u-name"
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                required
                placeholder="e.g. Kiran Parmar"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="u-user" className="block text-xs font-semibold text-slate-700 mb-1">
                  Username
                </label>
                <input
                  id="u-user"
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  required
                  placeholder="e.g. kiran.p"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label htmlFor="u-role" className="block text-xs font-semibold text-slate-700 mb-1">
                  Role
                </label>
                <select
                  id="u-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  {ROLE_PERMISSIONS[newRole].length} permission{ROLE_PERMISSIONS[newRole].length === 1 ? '' : 's'} enabled
                </p>
              </div>
            </div>

            <div>
              <label htmlFor="u-shift" className="block text-xs font-semibold text-slate-700 mb-1">
                Assigned Shift
              </label>
              <select
                id="u-shift"
                value={newShift}
                onChange={(e) => setNewShift(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="All Shifts">All Shifts</option>
                <option value="Shift A (06:00 - 14:00)">Shift A (06:00 - 14:00)</option>
                <option value="Shift B (14:00 - 22:00)">Shift B (14:00 - 22:00)</option>
                <option value="Shift C (22:00 - 06:00)">Shift C (22:00 - 06:00)</option>
              </select>
            </div>

            <div>
              <label htmlFor="u-pass" className="block text-xs font-semibold text-slate-700 mb-1">
                Password (min 6 characters)
              </label>
              <input
                id="u-pass"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={6}
                placeholder="Assign login password"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors cursor-pointer"
            >
              {submitting ? 'Creating Account...' : 'Create Staff Account'}
            </button>
          </form>
        </section>

        {/* Active Accounts List */}
        <section className="lg:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-bold text-slate-900">Active Plant Accounts</h3>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {accounts.length} account{accounts.length === 1 ? '' : 's'}
            </span>
          </div>

          {loadingList ? (
            <div className="p-6 text-sm text-slate-500">Loading accounts...</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {accounts.map((acc) => {
                const roleStyle = isAdminRole(acc.role)
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : acc.role === 'Operator'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-blue-50 text-blue-700 border-blue-200';

                return (
                  <div
                    key={acc.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-bold text-slate-900">{acc.displayName}</p>
                        <span
                          className={`border text-xs font-semibold px-2 py-0.5 rounded-md ${roleStyle}`}
                        >
                          {acc.role}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono">
                        @{acc.username} · {acc.shift} · {acc.createdAt}
                      </p>
                    </div>

                    {!acc.isPrimaryAdmin && acc.username !== user?.username && (
                      <button
                        type="button"
                        onClick={() => handleDeleteUser(acc.username)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-rose-700 hover:bg-rose-50 self-start sm:self-auto cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
