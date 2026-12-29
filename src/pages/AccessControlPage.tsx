import { useCallback, useEffect, useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { pageLabel } from '../components/Layout';
import { ActionForm, Btn, Card, DataTable, Modal, PageTitle, ReasonButton } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useErp } from '../context/ErpContext';
import { formatDateDDMMMYYYY } from '../data/initialErpData';
import { AuthUser, UserRole } from '../types/erp';
import { ALL_ROLES, getAllowedTabsForRole, isAdminRole, PERMISSION_LABEL, ROLE_PERMISSIONS } from '../utils/permissions';

const SHIFTS = ['Shift A (06:00 - 14:00)', 'Shift B (14:00 - 22:00)', 'Shift C (22:00 - 06:00)', 'All Shifts'];

const pagesOf = (role: UserRole) => (isAdminRole(role) ? 'All pages' : getAllowedTabsForRole(role).map(pageLabel).join(', '));
const rightsOf = (role: UserRole) => {
  if (isAdminRole(role)) return 'Everything';
  const text = ROLE_PERMISSIONS[role].filter((p) => p !== 'view_reports').map((p) => PERMISSION_LABEL[p]).join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function AccessControlPage() {
  const { user, fetchUsers, createUserAccount, setUserPassword, deleteUserAccount } = useAuth();
  const { addToast } = useErp();
  const [accounts, setAccounts] = useState<AuthUser[]>([]);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<AuthUser | null>(null);
  const load = useCallback(async () => setAccounts(await fetchUsers()), [fetchUsers]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Tells the result, and on success closes the dialog and reads the list again. */
  const finish = (res: { ok: boolean; error?: string }, done: string) => {
    addToast(res.ok ? done : res.error || 'This did not work.', res.ok ? 'success' : 'error');
    if (res.ok) {
      setAdding(false);
      setChanging(null);
      void load();
    }
    return res;
  };

  return (
    <div className="space-y-5">
      <PageTitle title="User Access" note="Give every person their own login. The role decides which pages open and what can be changed.">
        <Btn tone="primary" onClick={() => setAdding(true)}><UserPlus className="w-4 h-4" /> New login</Btn>
      </PageTitle>

      <Card title="Logins" note="They are stored in this browser and work only on this device.">
        <DataTable
          rows={accounts}
          rowKey={(a) => a.id}
          empty="Loading the logins."
          columns={[
            { label: 'Name', render: (a) => <strong className="text-slate-900">{a.displayName}{a.username === user?.username && ' (you)'}</strong> },
            { label: 'Username', render: (a) => a.username },
            { label: 'Role', render: (a) => a.role },
            { label: 'Shift', render: (a) => a.shift },
            { label: 'Since', render: (a) => formatDateDDMMMYYYY(a.createdAt) },
            {
              label: '',
              render: (a) => {
                const own = a.username === user?.username;
                return (
                  <div className="flex flex-wrap gap-1.5 sm:justify-end">
                    {(own || !a.isPrimaryAdmin) && <Btn onClick={() => setChanging(a)}>New password</Btn>}
                    {!own && !a.isPrimaryAdmin && (
                      <ReasonButton
                        ask={false} tone="danger" label={`Remove ${a.displayName}`} icon={<Trash2 className="w-4 h-4" />} title={`Remove the login of ${a.displayName}`}
                        onConfirm={() => {
                          void deleteUserAccount(a.username).then((res) => finish(res, `The login ${a.username} is removed.`));
                          return { ok: true };
                        }}
                      >
                        <p className="text-sm text-slate-700">{a.displayName} can no longer sign in. Everything they entered stays.</p>
                      </ReasonButton>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
      </Card>

      <Card title="What each role can do">
        <DataTable
          rows={ALL_ROLES}
          rowKey={(r) => r}
          empty=""
          columns={[
            { label: 'Role', render: (r) => <strong className="whitespace-nowrap text-slate-900">{r}</strong> },
            { label: 'Opens these pages', render: pagesOf },
            { label: 'Can change', render: rightsOf },
          ]}
        />
      </Card>

      {adding && (
        <Modal title="New login" onClose={() => setAdding(false)}>
          <ActionForm
            columns="sm:grid-cols-2"
            submitLabel="Create login"
            onCancel={() => setAdding(false)}
            fields={(v) => [
              { name: 'displayName', label: 'Full name', required: true, wide: true },
              { name: 'username', label: 'Username', required: true, hint: 'At least 3 small letters or numbers, no spaces.' },
              { name: 'password', label: 'Password', type: 'password', required: true, hint: 'At least 6 characters.' },
              { name: 'role', label: 'Role', type: 'select', value: 'Supervisor', options: ALL_ROLES, wide: true, hint: `Opens: ${pagesOf((v.role as UserRole) || 'Supervisor')}` },
              { name: 'shift', label: 'Shift', type: 'select', options: SHIFTS, wide: true },
            ]}
            onSubmit={async (v) =>
              finish(
                await createUserAccount({ username: v.username, displayName: v.displayName, password: v.password, role: v.role as UserRole, shift: v.shift }),
                `${v.displayName.trim()} can now sign in as ${v.username.trim().toLowerCase()}.`
              )
            }
          />
        </Modal>
      )}
      {changing && (
        <Modal title={`New password for ${changing.displayName}`} onClose={() => setChanging(null)}>
          <ActionForm
            columns="sm:grid-cols-1"
            submitLabel="Save password"
            onCancel={() => setChanging(null)}
            fields={[
              { name: 'password', label: 'New password', type: 'password', required: true, hint: 'At least 6 characters.' },
              { name: 'again', label: 'New password again', type: 'password', required: true },
            ]}
            onSubmit={async (v) =>
              finish(v.password === v.again ? await setUserPassword(changing.username, v.password) : { ok: false, error: 'The two passwords are not the same.' }, `The password of ${changing.displayName} is changed.`)
            }
          />
        </Modal>
      )}
    </div>
  );
}
