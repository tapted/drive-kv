import { useSyncExternalStore } from 'react';
import {
  createDriveStore,
  type AuthState,
  type CollectionDef,
  type DriveStore,
  type InferRecord,
  type SyncReport,
  type SyncStatus,
} from 'drive-kv';
import type { z } from 'zod';
import { ALL_COLLECTIONS } from './schema';

export interface StoredDriveConfig {
  clientId: string;
  apiKey: string;
  appId: string;
  opfsNamespace: string;
  syncDebounceMs: number;
  maxBlobCacheMb: number;
}

const CONFIG_STORAGE_KEY = 'drive-kv-folio-config-v1';

export const DEFAULT_CONFIG: StoredDriveConfig = {
  clientId: '',
  apiKey: '',
  appId: '',
  opfsNamespace: 'drive-kv-folio',
  syncDebounceMs: 2000,
  maxBlobCacheMb: 50,
};

export function loadSavedConfig(): StoredDriveConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<StoredDriveConfig>;
    return {
      clientId: parsed.clientId ?? DEFAULT_CONFIG.clientId,
      apiKey: parsed.apiKey ?? DEFAULT_CONFIG.apiKey,
      appId: parsed.appId ?? DEFAULT_CONFIG.appId,
      opfsNamespace: parsed.opfsNamespace || DEFAULT_CONFIG.opfsNamespace,
      syncDebounceMs:
        typeof parsed.syncDebounceMs === 'number' && parsed.syncDebounceMs >= 200
          ? parsed.syncDebounceMs
          : DEFAULT_CONFIG.syncDebounceMs,
      maxBlobCacheMb:
        typeof parsed.maxBlobCacheMb === 'number' && parsed.maxBlobCacheMb >= 1
          ? parsed.maxBlobCacheMb
          : DEFAULT_CONFIG.maxBlobCacheMb,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(config: StoredDriveConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export interface SyncLogEntry {
  id: string;
  timestamp: string;
  scope: string;
  ok: boolean;
  report?: SyncReport;
  error?: string;
}

export interface StoreRuntime {
  store: DriveStore;
  config: StoredDriveConfig;
  hydrationMs: number;
  hasGoogleCredentials: boolean;
}

let activeRuntime: StoreRuntime | null = null;
let initInFlight: Promise<StoreRuntime> | null = null;

export async function initAppStore(
  config: StoredDriveConfig = loadSavedConfig(),
  options: { force?: boolean } = {},
): Promise<StoreRuntime> {
  if (!options.force) {
    if (activeRuntime) return activeRuntime;
    if (initInFlight) return initInFlight;
  }

  const promise = (async () => {
    const start = performance.now();
    const store = createDriveStore({
      clientId: config.clientId.trim() || 'demo-offline-only.apps.googleusercontent.com',
      apiKey: config.apiKey.trim() || undefined,
      appId: config.appId.trim() || undefined,
      collections: ALL_COLLECTIONS,
      opfsNamespace: config.opfsNamespace,
      syncDebounceMs: config.syncDebounceMs,
      maxBlobCacheBytes: config.maxBlobCacheMb * 1024 * 1024,
    });

    await store.init();
    const hydrationMs = Math.max(0.1, performance.now() - start);

    const runtime: StoreRuntime = {
      store,
      config,
      hydrationMs,
      hasGoogleCredentials: config.clientId.trim().length > 0,
    };
    activeRuntime = runtime;
    return runtime;
  })();

  initInFlight = promise;
  try {
    return await promise;
  } finally {
    if (initInFlight === promise) {
      initInFlight = null;
    }
  }
}

export function getActiveRuntime(): StoreRuntime {
  if (!activeRuntime) {
    throw new Error('Store runtime not initialized.');
  }
  return activeRuntime;
}

/**
 * React 19 hook binding directly to CollectionHandle's referentially stable
 * `getAll()` + `subscribe()` contract via `useSyncExternalStore`.
 */
export function useCollection<TDef extends CollectionDef<z.ZodRawShape>>(
  store: DriveStore,
  def: TDef,
): readonly InferRecord<TDef>[] {
  const handle = store.collection(def);
  return useSyncExternalStore(
    (onStoreChange) => handle.subscribe(onStoreChange),
    () => handle.getAll(),
  );
}

export function useAuthState(store: DriveStore): AuthState {
  return useSyncExternalStore(
    (onStoreChange) => store.onAuthChange(() => onStoreChange()),
    () => store.getAuthState(),
  );
}

export function useSyncStatus(store: DriveStore): SyncStatus {
  return useSyncExternalStore(
    (onStoreChange) => store.onSyncStateChange(() => onStoreChange()),
    () => store.getSyncStatus(),
  );
}
