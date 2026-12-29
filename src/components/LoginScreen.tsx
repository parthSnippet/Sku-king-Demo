import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Btn, Field, inputClass, Notice } from './ui';

const STEPS = ['Enter the order of the customer', 'Plan material, people and cost, and approve', 'Make it, and enter what was really used', 'Deliver, get paid, and see the profit'];

export function LoginScreen() {
  const { initialized, authError, clearAuthError, setupFirstAdmin, login } = useAuth();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [visible, setVisible] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const type = visible ? 'text' : 'password';
  const error = problem || authError;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    const wrong = initialized ? '' : password.length < 6 ? 'The password needs at least 6 characters.' : password !== again ? 'The two passwords are not the same.' : '';
    setProblem(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      if (initialized) await login(username, password);
      else await setupFirstAdmin({ username, displayName: name, password });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-slate-50 flex flex-col justify-center py-6 px-4 sm:px-6">
      <div className="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="lg:col-span-5 bg-slate-900 text-slate-100 p-5 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-sm shrink-0" aria-hidden="true">SKP</div>
            <div>
              <p className="text-base font-bold text-white">Sky King Packing</p>
              <p className="text-xs text-slate-300">Shapar, Rajkot · Gujarat</p>
            </div>
          </div>
          <div className="max-lg:hidden pt-10">
            <p className="text-lg font-bold text-white">From the order to the profit</p>
            <ol className="mt-4 space-y-3 text-sm text-slate-200">
              {STEPS.map((s, i) => (
                <li key={s} className="flex items-start gap-3">
                  <span className="flex items-center justify-center w-6 h-6 rounded-full bg-slate-700 text-xs font-bold text-white shrink-0" aria-hidden="true">{i + 1}</span>
                  <span className="pt-0.5">{s}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <main className="lg:col-span-7 p-5 sm:p-8 space-y-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{initialized ? 'Sign in' : 'Create the first login'}</h1>
            <p className="text-sm text-slate-600 mt-1">
              {initialized ? 'Enter your username and password.' : 'It is for the owner or manager and opens every page. Logins for the staff are added later, under User Access.'}
            </p>
          </div>
          {error && <Notice tone="error">{error}</Notice>}

          <form onSubmit={submit} className="space-y-4">
            {initialized ? (
              <>
                <Field label="Username" required>
                  <input id="login-username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoCapitalize="none" className={inputClass} />
                </Field>
                <Field label="Password" required>
                  <input id="login-password" type={type} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" className={inputClass} />
                </Field>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="Your name" required>
                    <input id="setup-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" className={inputClass} />
                  </Field>
                  <Field label="Username" required hint="Small letters or numbers, no spaces.">
                    <input id="setup-username" type="text" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoCapitalize="none" className={inputClass} />
                  </Field>
                  <Field label="Password" required hint="At least 6 characters.">
                    <input id="setup-pass" type={type} value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" className={inputClass} />
                  </Field>
                  <Field label="Password again" required>
                    <input id="setup-confirm" type={type} value={again} onChange={(e) => setAgain(e.target.value)} required autoComplete="new-password" className={inputClass} />
                  </Field>
                </div>
              </>
            )}
            <label className="flex w-fit min-h-9 items-center gap-2 text-sm text-slate-800 cursor-pointer">
              <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Show password
            </label>
            <Btn type="submit" tone="primary" disabled={busy}>{initialized ? 'Sign In' : 'Create login and start'}</Btn>
          </form>

          <p className="text-xs text-slate-600 border-t border-slate-200 pt-4">
            {initialized
              ? 'Forgotten the password? Whoever manages the logins can set a new one under User Access.'
              : 'Your data stays in this browser on this device. Already using the portal on another device? Create a login here, then bring your data over with a backup file (menu, Backup & data).'}
          </p>
        </main>
      </div>
    </div>
  );
}
