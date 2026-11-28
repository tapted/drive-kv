import { BlobManager } from './blobs/manager';
import { DriveAuthManager } from './drive/auth';
import { DriveApiClient } from './drive/client';
import { GooglePickerHelper } from './drive/picker';
import { withWebLock } from './storage/locks';
import { OpfsStorage } from './storage/opfs';
import { SyncEngine } from './sync/engine';
import { HybridLogicalClock } from './sync/hlc';
import type {
  CollectionDef,
  CollectionHandle,
  DriveStore,
  DriveStoreConfig,
  InferRecord,
} from './types';
import type { z } from 'zod';

export {
  defineCollection,
  FileRefSchema,
  makeDeepPassthrough,
  RecordEnvelopeSchema,
} from './schema/registry';
export { decodeSnapshot, encodeSnapshot } from './schema/codec';
export { compareHlc, formatHlc, HybridLogicalClock, parseHlc } from './sync/hlc';
export { materializeLiveRecords, mergeSnapshotRecords, pruneExpiredTombstones } from './sync/merge';
export type * from './types';

interface DeviceMeta {
  deviceId: string;
}

const DEVICE_META_PATH = ['meta', 'device.json'] as const;

/**
 * Instantiates a zero-backend `DriveStore` backed by local OPFS and Google Drive
 * `appDataFolder` + `drive.file` Picker integration.
 */
export function createDriveStore(config: DriveStoreConfig): DriveStore {
  const opfs = new OpfsStorage(config.opfsNamespace ?? 'drive-kv');
  const auth = config.authProvider ?? new DriveAuthManager(config.clientId);
  const drive = new DriveApiClient(auth);
  const picker = new GooglePickerHelper(auth, config.apiKey, config.appId);

  let engine: SyncEngine | null = null;
  let blobManager: BlobManager | null = null;
  let initPromise: Promise<void> | null = null;

  const ensureInitialized = (): { engine: SyncEngine; blobs: BlobManager } => {
    if (!engine || !blobManager) {
      throw new Error('DriveStore has not been initialized. Call `await store.init()` first.');
    }
    return { engine, blobs: blobManager };
  };

  return {
    async init(): Promise<void> {
      if (initPromise) return initPromise;

      initPromise = (async () => {
        const namespace = config.opfsNamespace ?? 'drive-kv';
        const deviceMeta = await withWebLock(`drive-kv-device-meta:${namespace}`, async () => {
          const existing = await opfs.readJson<DeviceMeta>(DEVICE_META_PATH);
          if (existing?.deviceId) {
            return existing;
          }
          const created: DeviceMeta = { deviceId: `dev_${crypto.randomUUID().slice(0, 8)}` };
          await opfs.writeJsonAtomic(DEVICE_META_PATH, created);
          return created;
        });

        const hlc = new HybridLogicalClock(deviceMeta.deviceId);
        blobManager = new BlobManager(
          opfs,
          drive,
          deviceMeta.deviceId,
          config.maxBlobCacheBytes ?? 50 * 1024 * 1024,
        );
        engine = new SyncEngine(
          opfs,
          drive,
          blobManager,
          hlc,
          config.collections,
          config.syncDebounceMs ?? 2000,
        );

        await engine.init();
      })();

      return initPromise;
    },

    signIn: () => auth.signIn(),
    signOut: () => auth.signOut(),
    getAuthState: () => auth.getState(),
    onAuthChange: (cb) => auth.subscribe(cb),

    collection<TDef extends CollectionDef<z.ZodRawShape>>(
      def: TDef,
    ): CollectionHandle<InferRecord<TDef>> {
      return ensureInitialized().engine.getCollection<InferRecord<TDef>>(def.name);
    },

    syncCollection: (name) => ensureInitialized().engine.syncCollection(name),
    syncAll: () => ensureInitialized().engine.syncAll(),
    getSyncStatus: () => ensureInitialized().engine.getStatus(),
    onSyncStateChange: (cb) => ensureInitialized().engine.onStatusChange(cb),

    attachOwnedBlob: (collection, file, onProgress) =>
      ensureInitialized().blobs.attachOwnedBlob(collection, file, onProgress),

    pickExternalFile: (options) => picker.pickFile(options),

    openFileInNewTab: (ref) => ensureInitialized().blobs.openFileInNewTab(ref),

    getBlobUrl: (ref) => ensureInitialized().blobs.getBlobUrl(ref),

    getBlobBytes: (ref) => ensureInitialized().blobs.getBlobBytes(ref),
  };
}
