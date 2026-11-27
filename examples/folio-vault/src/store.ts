import { createDriveStore, type DriveStore } from 'drive-kv';
import type { DriveRuntimeConfig } from 'drive-kv/react/components';
import { ALL_COLLECTIONS } from './schema';

export type StoredDriveConfig = DriveRuntimeConfig;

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
