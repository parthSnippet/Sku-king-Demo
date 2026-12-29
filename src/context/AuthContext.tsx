import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AuthUser, UserRole } from '../types/erp';
import { STORAGE_FULL } from '../utils/storage';
import { toIsoDate } from '../utils/today';

const USERS_STORAGE_KEY = 'skp_auth_users_v1';
const SESSION_STORAGE_KEY = 'skp_auth_session_v1';

interface StoredUserRecord extends AuthUser {
  salt: string;
  passwordHash: string;
}

interface StoredSession {
  username: string;
  signedInAt: number;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  initialized: boolean;
  authError: string | null;
  clearAuthError: () => void;
  setupFirstAdmin: (input: {
    username: string;
    displayName: string;
    password: string;
  }) => Promise<boolean>;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  fetchUsers: () => Promise<AuthUser[]>;
  createUserAccount: (input: {
    username: string;
    displayName: string;
    password: string;
    role: UserRole;
    shift: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  /** A new password, for the own account or, by an Admin, for another one. */
  setUserPassword: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  deleteUserAccount: (username: string) => Promise<{ ok: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function generateSaltHex(): string {
  const bytes = new Uint8Array(16);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Pure-JS SHA-256 fallback if running on a non-HTTPS local IP where crypto.subtle is unavailable
function fallbackSha256Hex(input: string): string {
  const utf8 = unescape(encodeURIComponent(input));
  const words: number[] = [];
  for (let i = 0; i < utf8.length; i += 1) {
    words[i >> 2] |= (utf8.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  }
  const bitLen = utf8.length * 8;
  words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
  words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let [h0, h1, h2, h3, h4, h5, h6, h7] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Array<number>(64).fill(0);

  for (let i = 0; i < words.length; i += 16) {
    for (let j = 0; j < 16; j += 1) w[j] = words[i + j] || 0;
    for (let j = 16; j < 64; j += 1) {
      const s0 = ((w[j - 15] >>> 7) | (w[j - 15] << 25)) ^ ((w[j - 15] >>> 18) | (w[j - 15] << 14)) ^ (w[j - 15] >>> 3);
      const s1 = ((w[j - 2] >>> 17) | (w[j - 2] << 15)) ^ ((w[j - 2] >>> 19) | (w[j - 2] << 13)) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let j = 0; j < 64; j += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + k[j] + w[j]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((val) => (val >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

async function hashPasswordWithSalt(password: string, salt: string): Promise<string> {
  const payload = `${salt}:${password}`;
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return fallbackSha256Hex(payload);
}

function toPublicUser(rec: StoredUserRecord): AuthUser {
  return {
    id: rec.id,
    username: rec.username,
    displayName: rec.displayName,
    role: rec.role,
    shift: rec.shift,
    createdAt: rec.createdAt,
    isPrimaryAdmin: rec.isPrimaryAdmin,
  };
}

function loadUsersFromStorage(): StoredUserRecord[] {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredUserRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** False if the browser refuses, for example because its storage is full. Nothing has changed then. */
function saveUsersToStorage(users: StoredUserRecord[]): boolean {
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
    return true;
  } catch {
    return false;
  }
}

function loadSessionFromStorage(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed && typeof parsed.username === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function saveSessionToStorage(session: StoredSession | null): void {
  if (!session) {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    return;
  }
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // The login works all the same. It only has to be entered again after the page is loaded anew.
  }
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

function isValidUsername(username: string): boolean {
  return /^[a-z0-9._-]{3,32}$/.test(username);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [initialized, setInitialized] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  useEffect(() => {
    const users = loadUsersFromStorage();
    const hasAdmin = users.some((u) => u.role === 'Admin' || u.role === 'Super Admin');
    setInitialized(hasAdmin);

    const session = loadSessionFromStorage();
    if (session) {
      const matched = users.find((u) => u.username === normalizeUsername(session.username));
      if (matched) {
        setUser(toPublicUser(matched));
      } else {
        saveSessionToStorage(null);
      }
    }
    setLoading(false);
  }, []);

  const setupFirstAdmin = useCallback(
    async (input: { username: string; displayName: string; password: string }) => {
      setAuthError(null);
      const users = loadUsersFromStorage();
      if (users.some((u) => u.role === 'Admin' || u.role === 'Super Admin')) {
        setInitialized(true);
        setAuthError('Admin account is already set up in this browser. Please sign in.');
        return false;
      }

      const username = normalizeUsername(input.username || 'admin');
      const displayName = input.displayName.trim().slice(0, 60) || username;
      const password = input.password || '';

      if (!isValidUsername(username)) {
        setAuthError(
          'Username must be 3–32 characters (letters, numbers, dot, underscore, or hyphen).'
        );
        return false;
      }
      if (password.length < 6 || password.length > 128) {
        setAuthError('The password needs at least 6 characters, and at most 128.');
        return false;
      }

      const salt = generateSaltHex();
      const passwordHash = await hashPasswordWithSalt(password, salt);

      const adminRecord: StoredUserRecord = {
        id: 'usr-admin-1',
        username,
        displayName,
        role: 'Admin',
        shift: 'All Shifts',
        salt,
        passwordHash,
        createdAt: toIsoDate(new Date()),
        isPrimaryAdmin: true,
      };

      const nextUsers = [adminRecord, ...users];
      if (!saveUsersToStorage(nextUsers)) {
        setAuthError('The login could not be saved, because this browser stores nothing. Its storage is full or switched off. Try a normal window instead of a private one, or another browser.');
        return false;
      }
      saveSessionToStorage({ username, signedInAt: Date.now() });

      setInitialized(true);
      setUser(toPublicUser(adminRecord));
      return true;
    },
    []
  );

  const login = useCallback(async (usernameInput: string, password: string) => {
    setAuthError(null);
    const username = normalizeUsername(usernameInput);
    if (!username || !password) {
      setAuthError('Username and password are required.');
      return false;
    }

    const users = loadUsersFromStorage();
    const record = users.find((u) => u.username === username);
    if (!record) {
      setAuthError('Invalid username or password.');
      return false;
    }

    const candidateHash = await hashPasswordWithSalt(password, record.salt);
    if (candidateHash !== record.passwordHash) {
      setAuthError('Invalid username or password.');
      return false;
    }

    saveSessionToStorage({ username: record.username, signedInAt: Date.now() });
    setUser(toPublicUser(record));
    setInitialized(true);
    return true;
  }, []);

  const logout = useCallback(() => {
    saveSessionToStorage(null);
    setUser(null);
    setAuthError(null);
  }, []);

  const fetchUsers = useCallback(async (): Promise<AuthUser[]> => {
    if (!user || (user.role !== 'Admin' && user.role !== 'Super Admin')) return [];
    return loadUsersFromStorage().map(toPublicUser);
  }, [user]);

  const createUserAccount = useCallback(
    async (input: {
      username: string;
      displayName: string;
      password: string;
      role: UserRole;
      shift: string;
    }) => {
      if (!user || (user.role !== 'Admin' && user.role !== 'Super Admin')) {
        return { ok: false, error: 'Admin access is required.' };
      }

      const username = normalizeUsername(input.username);
      const displayName = input.displayName.trim().slice(0, 60);
      const password = input.password || '';

      if (!isValidUsername(username)) {
        return {
          ok: false,
          error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, or hyphen).',
        };
      }
      if (!displayName) {
        return { ok: false, error: 'Full name is required.' };
      }
      if (password.length < 6 || password.length > 128) {
        return { ok: false, error: 'The password needs at least 6 characters, and at most 128.' };
      }

      const users = loadUsersFromStorage();
      if (users.some((u) => u.username === username)) {
        return { ok: false, error: 'That username already exists.' };
      }

      const salt = generateSaltHex();
      const passwordHash = await hashPasswordWithSalt(password, salt);

      const newRecord: StoredUserRecord = {
        id: `usr-${generateSaltHex().slice(0, 8)}`,
        username,
        displayName,
        role: input.role,
        shift: input.shift || 'Shift A (06:00 - 14:00)',
        salt,
        passwordHash,
        createdAt: toIsoDate(new Date()),
        isPrimaryAdmin: false,
      };

      return saveUsersToStorage([...users, newRecord]) ? { ok: true } : { ok: false, error: STORAGE_FULL };
    },
    [user]
  );

  const setUserPassword = useCallback(
    async (targetUsername: string, password: string) => {
      if (!user || (user.role !== 'Admin' && user.role !== 'Super Admin')) {
        return { ok: false, error: 'Admin access is required.' };
      }
      if (password.length < 6 || password.length > 128) {
        return { ok: false, error: 'The password needs at least 6 characters, and at most 128.' };
      }
      const salt = generateSaltHex();
      const passwordHash = await hashPasswordWithSalt(password, salt);
      const users = loadUsersFromStorage();
      const target = users.find((u) => u.username === normalizeUsername(targetUsername));
      if (!target) return { ok: false, error: 'User account not found.' };
      if (target.isPrimaryAdmin && target.username !== user.username) {
        return { ok: false, error: 'Only the owner of the main account can change its password.' };
      }
      const saved = saveUsersToStorage(users.map((u) => (u === target ? { ...u, salt, passwordHash } : u)));
      return saved ? { ok: true } : { ok: false, error: STORAGE_FULL };
    },
    [user]
  );

  const deleteUserAccount = useCallback(
    async (targetUsername: string) => {
      if (!user || (user.role !== 'Admin' && user.role !== 'Super Admin')) {
        return { ok: false, error: 'Admin access is required.' };
      }
      const normalized = normalizeUsername(targetUsername);
      const users = loadUsersFromStorage();
      const target = users.find((u) => u.username === normalized);
      if (!target) {
        return { ok: false, error: 'User account not found.' };
      }
      if (target.isPrimaryAdmin || target.username === user.username) {
        return {
          ok: false,
          error: 'Cannot delete the primary or currently signed-in account.',
        };
      }

      return saveUsersToStorage(users.filter((u) => u.username !== normalized)) ? { ok: true } : { ok: false, error: STORAGE_FULL };
    },
    [user]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      initialized,
      authError,
      clearAuthError,
      setupFirstAdmin,
      login,
      logout,
      fetchUsers,
      createUserAccount,
      setUserPassword,
      deleteUserAccount,
    }),
    [
      user,
      loading,
      initialized,
      authError,
      clearAuthError,
      setupFirstAdmin,
      login,
      logout,
      fetchUsers,
      createUserAccount,
      setUserPassword,
      deleteUserAccount,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
