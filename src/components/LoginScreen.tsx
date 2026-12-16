import React, { useState } from 'react';
import { Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LoginScreen() {
  const { initialized, authError, clearAuthError, setupFirstAdmin, login } = useAuth();

  // First-run admin setup fields
  const [setupUsername, setSetupUsername] = useState('admin');
  const [setupDisplayName, setSetupDisplayName] = useState('Parth Javiya');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Standard sign-in fields
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    if (setupPassword.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setLocalError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    await setupFirstAdmin({
      username: setupUsername,
      displayName: setupDisplayName,
      password: setupPassword,
    });
    setSubmitting(false);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    setSubmitting(true);
    await login(username, password);
    setSubmitting(false);
  };

  const displayedError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        {/* Left Context Panel */}
        <div className="lg:col-span-5 bg-slate-900 text-slate-100 p-6 sm:p-8 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-sm shrink-0">
                SKP
              </div>
              <div>
                <p className="text-base font-bold text-white">Sky King Packing</p>
                <p className="text-xs text-slate-400">Shapar, Rajkot · Gujarat</p>
              </div>
            </div>

            <div className="pt-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                Manufacturing Automation ERP
              </h1>
              <p className="text-sm text-slate-300 mt-2 leading-relaxed">
                Sign in with your plant account to access production work orders, the 10-stage MES pipeline, material inventory, and costing controls.
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-800 text-xs text-slate-300">
            <p className="font-semibold text-slate-200">Role-Based Access Levels</p>
            <div className="space-y-2">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                <p>
                  <strong className="text-white">Admin:</strong> Full ERP, costing, financial years, and user accounts.
                </p>
              </div>
              <div className="flex items-start gap-2">
                <UserCheck className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
                <p>
                  <strong className="text-white">Supervisor:</strong> Work orders, 10-stage MES, materials, and machines.
                </p>
              </div>
              <div className="flex items-start gap-2">
                <Lock className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                <p>
                  <strong className="text-white">Operator:</strong> Live production board and stage output logging.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
          {!initialized ? (
            <div className="space-y-5">
              <div>
                <p className="text-xs font-semibold text-blue-700">First-Run Admin Setup</p>
                <h2 className="text-xl font-bold text-slate-900 mt-1">
                  Claim Primary Admin Account
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Create the plant owner password to lock this ERP workspace. Once claimed, you can add Supervisor and Operator logins inside User Access.
                </p>
              </div>

              {displayedError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800 font-medium"
                >
                  {displayedError}
                </div>
              )}

              <form onSubmit={handleSetupSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="setup-username"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Admin Username
                    </label>
                    <input
                      id="setup-username"
                      type="text"
                      value={setupUsername}
                      onChange={(e) => setSetupUsername(e.target.value)}
                      required
                      autoComplete="username"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-name"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Full Name
                    </label>
                    <input
                      id="setup-name"
                      type="text"
                      value={setupDisplayName}
                      onChange={(e) => setSetupDisplayName(e.target.value)}
                      required
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-pass"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Create Admin Password (min 6 characters)
                  </label>
                  <input
                    id="setup-pass"
                    type="password"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Enter a strong password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setup-confirm"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Confirm Password
                  </label>
                  <input
                    id="setup-confirm"
                    type="password"
                    value={setupConfirm}
                    onChange={(e) => setSetupConfirm(e.target.value)}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting ? 'Setting Up Account...' : 'Claim Admin Access & Enter ERP'}
                </button>
              </form>
            </div>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Sign In to ERP Workspace</h2>
                <p className="text-sm text-slate-500 mt-1">
                  Enter your assigned username and password stored in this browser.
                </p>
              </div>

              {displayedError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800 font-medium"
                >
                  {displayedError}
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Username
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    autoComplete="username"
                    placeholder="e.g. admin"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold py-2.5 px-4 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting ? 'Signing In...' : 'Sign In'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
