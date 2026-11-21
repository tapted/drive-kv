import type { BlobManager } from '../blobs/manager.js';
import type { DriveApiClient, DriveFileMeta } from '../drive/client.js';
import { decodeSnapshot, encodeSnapshot } from '../schema/codec.js';
import { withWebLock } from '../storage/locks.js';
import type { OpfsStorage } from '../storage/opfs.js';
import type {
  BatchOp,
  CollectionDef,
  CollectionHandle,
  CollectionSyncReport,
  StoredRecord,
  SyncReport,
  SyncStatus,
} from '../types.js';
import type { HybridLogicalClock } from './hlc.js';
import {
  materializeLiveRecords,
  mergeSnapshotRecords,
  pruneExpiredTombstones,
} from './merge.js';

interface CollectionSyncMeta {
  /** Drive fileIds already ingested into local OPFS head. */
  knownSnapshotIds: string[];
  /** True when local OPFS has mutations not yet pushed to Drive. */
  dirty: boolean;
  /** Highest snapshot HLC persisted locally. */
  headHlc: string | null;
}

type SyncStateMap = Record<string, CollectionSyncMeta>;

const SYNC_STATE_PATH = ['meta', 'sync-state.json'] as const;

/**
 * Recursively scans a record for embedded `FileRef` objects (`source: 'appdata'`)
 * so orphaned `appDataFolder` blobs can be safely garbage-collected.
 */
function collectReferencedAppDataFileIds(value: unknown, out: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) {
      collectReferencedAppDataFileIds(item, out);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  if (obj.source === 'appdata' && typeof obj.fileId === 'string') {
    out.add(obj.fileId);
  }
  for (const child of Object.values(obj)) {
    collectReferencedAppDataFileIds(child, out);
  }
}

class CollectionStore<T> implements CollectionHandle<T> {
  private records = new Map<string, StoredRecord<T>>();
  private cachedLiveList: readonly T[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(
    public readonly def: CollectionDef,
    private readonly opfs: OpfsStorage,
    private readonly hlc: HybridLogicalClock,
    private readonly onLocalMutation: (collectionName: string) => void,
  ) {}

  async hydrate(): Promise<void> {
    const bytes = await this.opfs.readBytes(['collections', this.def.name, 'head.json.gz']);
    if (!bytes) {
      this.records = new Map();
      this.cachedLiveList = [];
      return;
    }

    const decoded = await decodeSnapshot<T>(this.def, bytes);
    if (decoded.hlc) {
      this.hlc.receive(decoded.hlc);
    }

    const next = new Map<string, StoredRecord<T>>();
    for (const rec of decoded.records) {
      this.hlc.receive(rec._hlc);
      next.set(rec.id, rec);
    }

    this.records = next;
    this.cachedLiveList = materializeLiveRecords(this.records);
    this.notify();
  }

  getSnapshotMap(): ReadonlyMap<string, StoredRecord<T>> {
    return this.records;
  }

  async replaceFromSync(
    nextRecords: Map<string, StoredRecord<T>>,
    snapshotHlc: string,
  ): Promise<void> {
    this.records = nextRecords;
    this.cachedLiveList = materializeLiveRecords(this.records);
    await this.persistHeadToOpfs(snapshotHlc);
    this.notify();
  }

  get(id: string): T | undefined {
    const rec = this.records.get(id);
    if (!rec || rec._deleted) return undefined;
    const { _hlc: _h, _deleted: _d, ...clean } = rec;
    return clean as unknown as T;
  }

  getAll(): readonly T[] {
    return this.cachedLiveList;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async put(id: string, value: Omit<T, 'id'> & { id?: string }): Promise<void> {
    await this.batch([{ type: 'put', id, value }]);
  }

  async patch(id: string, partial: Partial<Omit<T, 'id'>>): Promise<void> {
    await this.batch([{ type: 'patch', id, partial }]);
  }

  async delete(id: string): Promise<void> {
    await this.batch([{ type: 'delete', id }]);
  }

  async batch(ops: readonly BatchOp<T>[]): Promise<void> {
    if (ops.length === 0) return;

    await withWebLock(`drive-kv-col-${this.def.name}`, async () => {
      let batchHlc = this.hlc.peek();

      for (const op of ops) {
        const writeHlc = this.hlc.now();
        batchHlc = writeHlc;

        if (op.type === 'put') {
          const rawCandidate = {
            ...op.value,
            id: op.id,
            _hlc: writeHlc,
          };
          const validated = this.def.storedSchema.parse(rawCandidate) as StoredRecord<T>;
          delete validated._deleted;
          this.records.set(op.id, validated);
        } else if (op.type === 'patch') {
          const existing = this.records.get(op.id);
          if (!existing || existing._deleted) {
            throw new Error(`Cannot patch missing or deleted record "${op.id}" in "${this.def.name}".`);
          }
          const mergedCandidate = {
            ...existing,
            ...op.partial,
            id: op.id,
            _hlc: writeHlc,
          };
          const validated = this.def.storedSchema.parse(mergedCandidate) as StoredRecord<T>;
          delete validated._deleted;
          this.records.set(op.id, validated);
        } else if (op.type === 'delete') {
          const existing = this.records.get(op.id);
          const tombstone = {
            ...(existing ?? {}),
            id: op.id,
            _hlc: writeHlc,
            _deleted: true,
          } as StoredRecord<T>;
          this.records.set(op.id, tombstone);
        }
      }

      this.cachedLiveList = materializeLiveRecords(this.records);
      await this.persistHeadToOpfs(batchHlc);
    });

    this.notify();
    this.onLocalMutation(this.def.name);
  }

  private async persistHeadToOpfs(headHlc: string): Promise<void> {
    const encoded = await encodeSnapshot(
      this.def,
      { hlc: headHlc },
      this.records.values(),
    );
    await this.opfs.writeBytesAtomic(['collections', this.def.name, 'head.json.gz'], encoded);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/**
 * Coordinates local OPFS hydration, debounced background uploads, multi-device
 * snapshot reconciliation, and post-upload snapshot + orphan blob GC.
 */
export class SyncEngine {
  private readonly stores = new Map<string, CollectionStore<unknown>>();
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly statusListeners = new Set<(status: SyncStatus) => void>();
  private status: SyncStatus = { state: 'idle', pendingCollections: [] };

  constructor(
    private readonly opfs: OpfsStorage,
    private readonly drive: DriveApiClient,
    private readonly blobs: BlobManager,
    private readonly hlc: HybridLogicalClock,
    collections: readonly CollectionDef[],
    private readonly syncDebounceMs: number = 2000,
  ) {
    for (const def of collections) {
      const store = new CollectionStore<unknown>(def, opfs, hlc, (name) => {
        this.scheduleDebouncedSync(name);
      });
      this.stores.set(def.name, store);
    }
  }

  async init(): Promise<void> {
    await Promise.all(Array.from(this.stores.values()).map((s) => s.hydrate()));
  }

  getCollection<T>(name: string): CollectionHandle<T> {
    const store = this.stores.get(name);
    if (!store) {
      throw new Error(`Collection "${name}" was not registered in DriveStoreConfig.`);
    }
    return store as unknown as CollectionHandle<T>;
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  onStatusChange(cb: (status: SyncStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  private updateStatus(partial: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...partial };
    for (const listener of this.statusListeners) {
      listener(this.status);
    }
  }

  private scheduleDebouncedSync(collectionName: string): void {
    void this.markCollectionDirty(collectionName);

    const existingTimer = this.debounceTimers.get(collectionName);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const pending = new Set(this.status.pendingCollections);
    pending.add(collectionName);
    this.updateStatus({ pendingCollections: Array.from(pending) });

    const timer = setTimeout(() => {
      this.debounceTimers.delete(collectionName);
      void this.syncCollection(collectionName).catch(() => {
        // Error state is captured in `this.status` for subscribers
      });
    }, this.syncDebounceMs);

    this.debounceTimers.set(collectionName, timer);
  }

  private async markCollectionDirty(collectionName: string): Promise<void> {
    await withWebLock('drive-kv-sync-meta', async () => {
      const map = (await this.opfs.readJson<SyncStateMap>(SYNC_STATE_PATH)) ?? {};
      const current = map[collectionName] ?? {
        knownSnapshotIds: [],
        dirty: false,
        headHlc: null,
      };
      current.dirty = true;
      map[collectionName] = current;
      await this.opfs.writeJsonAtomic(SYNC_STATE_PATH, map);
    });
  }

  async syncAll(): Promise<SyncReport> {
    const collections: Record<string, CollectionSyncReport> = {};
    for (const name of this.stores.keys()) {
      collections[name] = await this.syncCollection(name);
    }
    return { collections };
  }

  async syncCollection(collectionName: string): Promise<CollectionSyncReport> {
    const store = this.stores.get(collectionName);
    if (!store) {
      throw new Error(`Unknown collection "${collectionName}".`);
    }

    return withWebLock(`drive-kv-sync-${collectionName}`, async () => {
      this.updateStatus({ state: 'syncing', error: undefined });

      try {
        const syncMap = (await this.opfs.readJson<SyncStateMap>(SYNC_STATE_PATH)) ?? {};
        const meta: CollectionSyncMeta = syncMap[collectionName] ?? {
          knownSnapshotIds: [],
          dirty: false,
          headHlc: null,
        };

        // 1. Query Drive appDataFolder for all snapshots belonging to this collection
        const query = [
          `appProperties has { key='lib' and value='drive-kv' }`,
          `and appProperties has { key='kind' and value='snapshot' }`,
          `and appProperties has { key='collection' and value='${collectionName}' }`,
          `and trashed=false`,
        ].join(' ');

        const remoteSnapshots = await this.drive.listAppDataFiles(query);
        const knownSet = new Set(meta.knownSnapshotIds);
        const unseenSnapshots = remoteSnapshots.filter((f) => !knownSet.has(f.id));

        // 2. Download unseen remote snapshots in parallel
        const remoteBatches: StoredRecord<unknown>[][] = [];
        for (const snapMeta of unseenSnapshots) {
          const bytes = await this.drive.downloadBytes(snapMeta.id);
          const decoded = await decodeSnapshot<unknown>(store.def, bytes);
          remoteBatches.push(decoded.records);
        }

        // 3. Reconcile local + remote records via per-record HLC LWW
        const localBefore = store.getSnapshotMap();
        const mergeOutcome = mergeSnapshotRecords(localBefore, remoteBatches);

        if (mergeOutcome.maxObservedHlc) {
          this.hlc.receive(mergeOutcome.maxObservedHlc);
        }

        // Decide whether we need to write a new compacted snapshot to Drive:
        // - Local had unpushed mutations (`meta.dirty`), OR
        // - Multiple remote snapshots diverged (`remoteSnapshots.length > 1`) and need compaction
        const needsUpload =
          meta.dirty ||
          (unseenSnapshots.length > 0 && remoteSnapshots.length > 1) ||
          (remoteSnapshots.length === 0 && localBefore.size > 0);

        let workingMap = mergeOutcome.records;
        let pushedSnapshot = false;
        let uploadedFile: DriveFileMeta | null = null;

        if (needsUpload) {
          const pruned = pruneExpiredTombstones(
            workingMap,
            store.def.tombstoneRetentionDays,
          );
          workingMap = pruned.records;

          const snapshotHlc = this.hlc.now();
          const encodedBytes = await encodeSnapshot(
            store.def,
            { hlc: snapshotHlc },
            workingMap.values(),
          );

          uploadedFile = await this.drive.uploadMultipartAppData({
            name: `snap-${snapshotHlc}-${this.hlc.deviceId}.json.gz`,
            mimeType: 'application/gzip',
            bytes: encodedBytes,
            appProperties: {
              lib: 'drive-kv',
              kind: 'snapshot',
              collection: collectionName,
              hlc: snapshotHlc,
              deviceId: this.hlc.deviceId,
              schemaRev: String(store.def.schemaRev),
            },
          });

          pushedSnapshot = true;
          await store.replaceFromSync(workingMap, snapshotHlc);
        } else if (mergeOutcome.changed) {
          const headHlc = mergeOutcome.maxObservedHlc ?? this.hlc.peek();
          await store.replaceFromSync(workingMap, headHlc);
        }

        // 4. Garbage-collect old snapshots (keep newest head + 1 fallback)
        let deletedSnapshots = 0;
        const allCurrentSnapshots: DriveFileMeta[] = uploadedFile
          ? [...remoteSnapshots, uploadedFile]
          : [...remoteSnapshots];

        allCurrentSnapshots.sort((a, b) => {
          const hlcA = a.appProperties?.hlc ?? a.name;
          const hlcB = b.appProperties?.hlc ?? b.name;
          return hlcB.localeCompare(hlcA);
        });

        const retainedSnapshots = allCurrentSnapshots.slice(0, 2);
        const obsoleteSnapshots = allCurrentSnapshots.slice(2);

        for (const oldSnap of obsoleteSnapshots) {
          await this.drive.deleteFile(oldSnap.id);
          deletedSnapshots += 1;
        }

        // 5. Garbage-collect orphaned appDataFolder blobs if we compacted/uploaded
        let deletedOrphanBlobs = 0;
        if (pushedSnapshot) {
          const referencedIds = new Set<string>();
          for (const rec of workingMap.values()) {
            if (!rec._deleted) {
              collectReferencedAppDataFileIds(rec, referencedIds);
            }
          }
          deletedOrphanBlobs = await this.blobs.gcOrphanedBlobs(
            collectionName,
            referencedIds,
          );
        }

        // 6. Persist updated sync metadata
        syncMap[collectionName] = {
          knownSnapshotIds: retainedSnapshots.map((s) => s.id),
          dirty: false,
          headHlc: retainedSnapshots[0]?.appProperties?.hlc ?? meta.headHlc,
        };
        await this.opfs.writeJsonAtomic(SYNC_STATE_PATH, syncMap);

        const pending = this.status.pendingCollections.filter((c) => c !== collectionName);
        this.updateStatus({
          state: 'idle',
          lastSyncedAt: new Date().toISOString(),
          pendingCollections: pending,
        });

        return {
          pulledSnapshots: unseenSnapshots.length,
          mergedRecords: mergeOutcome.remoteRecordsApplied,
          pushedSnapshot,
          deletedSnapshots,
          deletedOrphanBlobs,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.updateStatus({ state: 'error', error: message });
        throw err;
      }
    });
  }
}
