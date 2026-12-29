import { ErpPersistentState } from '../types/erp';
import { createSeededState, isValidErpState, upgradeState } from './migrations';

export const STORAGE_KEY = 'sky_king_packing_erp_v3';
const LEGACY_STORAGE_KEY_V2 = 'sky_king_packing_erp_v2';
export const REVISION_KEY = `${STORAGE_KEY}_rev`;
const BACKUP_KEY = `${STORAGE_KEY}_before_upgrade`;
const DAMAGED_KEY = `${STORAGE_KEY}_damaged`;
export const RESET_BACKUP_KEY = `${STORAGE_KEY}_before_reset`;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LoadResult {
  state: ErpPersistentState;
  revision: string | null;
  notice?: string;
}

/** Reads the saved data. Old data is copied aside before it is upgraded; damaged data is never thrown away. */
export function loadState(store: KeyValueStore): LoadResult {
  const revision = store.getItem(REVISION_KEY);
  for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY_V2]) {
    const raw = store.getItem(key);
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (isValidErpState(parsed)) {
      const state = upgradeState(parsed);
      if (state === parsed) return { state, revision };
      const saved = trySet(store, BACKUP_KEY, raw);
      return {
        state,
        revision,
        notice: saved
          ? 'Your saved data was upgraded. The old copy is kept in this browser.'
          : 'Your saved data was upgraded, but browser storage is too full to keep the old copy. Export a backup now.',
      };
    }
    trySet(store, DAMAGED_KEY, raw);
    return {
      state: createSeededState(),
      revision,
      notice: 'The saved data could not be read, so demo data is shown. The unreadable copy is kept in this browser.',
    };
  }
  return { state: createSeededState(), revision };
}

function trySet(store: KeyValueStore, key: string, value: string): boolean {
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export const STORAGE_FULL = 'Not saved: browser storage is full. Export a backup (menu, Backup & data), then remove large attachments.';

export type SaveResult = { ok: true; revision: string } | { ok: false; error: string };

export function saveState(store: KeyValueStore, state: ErpPersistentState): SaveResult {
  const revision = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
    store.setItem(REVISION_KEY, revision);
    return { ok: true, revision };
  } catch {
    return { ok: false, error: STORAGE_FULL };
  }
}

/**
 * Holds the current data and applies every change in one step: take the newest saved data, run the
 * action on it, save, and only then show the result. A change that cannot be saved is not made.
 */
export class ErpStore {
  private current: ErpPersistentState;
  private revision: string | null;
  readonly notice?: string;

  constructor(private readonly store: KeyValueStore) {
    const loaded = loadState(store);
    this.current = loaded.state;
    this.revision = loaded.revision;
    this.notice = loaded.notice;
  }

  get(): ErpPersistentState {
    return this.current;
  }

  /** Loads what another browser tab saved. Returns true if anything changed. */
  syncFromStorage(): boolean {
    const saved = this.store.getItem(REVISION_KEY);
    if (!saved || saved === this.revision) return false;
    const loaded = loadState(this.store);
    this.current = loaded.state;
    this.revision = saved;
    return true;
  }

  commit(next: ErpPersistentState): SaveResult {
    if (next === this.current) return { ok: true, revision: this.revision || '' };
    const res = saveState(this.store, next);
    if (res.ok) {
      this.current = next;
      this.revision = res.revision;
    }
    return res;
  }
}
