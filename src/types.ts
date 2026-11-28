import type { z } from 'zod';

/**
 * Metadata envelope injected onto every stored record for per-record LWW sync.
 */
export interface RecordEnvelope {
  id: string;
  _hlc: string;
  _deleted?: boolean;
}

/**
 * Full record shape persisted in OPFS and Drive snapshots.
 * Index signature reflects deep passthrough preservation of unknown future fields.
 */
export type StoredRecord<T> = T & RecordEnvelope & Record<string, unknown>;

/**
 * Unified attachment reference pointing either to an app-owned blob in
 * Google Drive's hidden appDataFolder or an external user Drive file selected
 * via the Google Picker API (drive.file scope).
 */
export type FileRef =
  | {
      source: 'appdata';
      fileId: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      sha256?: string;
    }
  | {
      source: 'external';
      fileId: string;
      name: string;
      mimeType: string;
      webViewLink: string;
      parentId?: string;
    };

export interface CollectionDef<TShape extends z.ZodRawShape = z.ZodRawShape> {
  /** Logical collection name mapped to Drive `appProperties.collection`. */
  readonly name: string;
  /** User-supplied record schema (excluding internal `_hlc` / `_deleted` metadata). */
  readonly schema: z.ZodObject<TShape>;
  /** Deep-passthrough schema including RecordEnvelope used for snapshot codec. */
  readonly storedSchema: z.ZodTypeAny;
  /** Retention window for deletion tombstones before GC purges them. */
  readonly tombstoneRetentionDays: number;
  /** Additive schema revision tag stored in Drive `appProperties.schemaRev`. */
  readonly schemaRev: number;
}

export type InferRecord<TDef extends CollectionDef<z.ZodRawShape>> = z.infer<TDef['schema']> & {
  id: string;
};

export type BatchOp<T> =
  | { type: 'put'; id: string; value: Omit<T, 'id'> & { id?: string } }
  | { type: 'patch'; id: string; partial: Partial<Omit<T, 'id'>> }
  | { type: 'delete'; id: string };

export interface AuthState {
  status: 'signed_out' | 'ready' | 'expired';
  email?: string;
}

export interface DriveAuthProvider {
  getState(): AuthState;
  subscribe(listener: (state: AuthState) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  getValidToken(options?: {
    interactive?: boolean;
    allowSilentRefresh?: boolean;
  }): Promise<string>;
}

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'error';
  lastSyncedAt?: string;
  error?: string;
  pendingCollections: string[];
}

export interface CollectionSyncReport {
  pulledSnapshots: number;
  mergedRecords: number;
  pushedSnapshot: boolean;
  deletedSnapshots: number;
  deletedOrphanBlobs: number;
}

export interface SyncReport {
  collections: Record<string, CollectionSyncReport>;
}

export interface DriveStoreConfig {
  /** Google OAuth 2.0 Web Client ID. */
  clientId: string;
  /** Google Cloud API Key (required for Google Picker). */
  apiKey?: string;
  /** Google Cloud numeric Project Number (recommended for Google Picker `setAppId`). */
  appId?: string;
  /** Optional custom auth provider (e.g. Cloudflare Worker OAuth2 refresh-token endpoint). */
  authProvider?: DriveAuthProvider;
  /** Collections managed by this store instance. */
  collections: readonly CollectionDef<z.ZodRawShape>[];
  /** OPFS root directory name. Defaults to `'drive-kv'`. */
  opfsNamespace?: string;
  /** Debounce window (ms) before pushing local edits to Drive. Defaults to `2000`. */
  syncDebounceMs?: number;
  /** Maximum local OPFS blob cache size in bytes. Defaults to 50 MB. */
  maxBlobCacheBytes?: number;
}

export interface CollectionHandle<T> {
  /** Synchronous lookup from the in-memory snapshot. */
  get(id: string): T | undefined;
  /**
   * Synchronous list of all live (non-deleted) records.
   * Returns a referentially stable array until the next mutation or sync change,
   * making it directly compatible with React's `useSyncExternalStore`.
   */
  getAll(): readonly T[];
  /** Subscribe to local mutations and remote sync updates. */
  subscribe(listener: () => void): () => void;

  /** Insert or replace a record by ID. */
  put(id: string, value: Omit<T, 'id'> & { id?: string }): Promise<void>;
  /** Shallow-merge fields onto an existing record. Throws if record does not exist. */
  patch(id: string, partial: Partial<Omit<T, 'id'>>): Promise<void>;
  /** Mark a record as deleted with a tombstone HLC. */
  delete(id: string): Promise<void>;
  /** Atomically apply multiple mutations and persist once to OPFS. */
  batch(ops: readonly BatchOp<T>[]): Promise<void>;
}

export interface DriveStore {
  /** Hydrate local OPFS snapshots into memory. Must be called before reading/mutating. */
  init(): Promise<void>;

  /** Auth & Session Lifecycle */
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  getAuthState(): AuthState;
  onAuthChange(cb: (state: AuthState) => void): () => void;

  /** Retrieve a typed collection handle. */
  collection<TDef extends CollectionDef<z.ZodRawShape>>(
    def: TDef,
  ): CollectionHandle<InferRecord<TDef>>;

  /** Sync Control */
  syncCollection(name: string): Promise<CollectionSyncReport>;
  syncAll(): Promise<SyncReport>;
  getSyncStatus(): SyncStatus;
  onSyncStateChange(cb: (status: SyncStatus) => void): () => void;

  /** Large PDF / Attachment Helpers */
  attachOwnedBlob(
    collection: string,
    file: File,
    onProgress?: (pct: number) => void,
  ): Promise<FileRef>;
  pickExternalFile(options?: {
    mimeTypes?: string[];
    title?: string;
    parentFolderId?: string;
  }): Promise<FileRef | null>;
  openFileInNewTab(ref: FileRef): Promise<void>;
  getBlobUrl(ref: FileRef): Promise<string>;
  getBlobBytes(ref: FileRef): Promise<Uint8Array>;
}
