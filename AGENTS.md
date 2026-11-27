# AGENTS.md — `drive-kv` Guide

`drive-kv` is a zero-backend, offline-first TypeScript storage and sync library for static PWAs backed by the **Origin Private File System (OPFS)**, **gzipped JSON (`CompressionStream('gzip')`)**, **Zod v4** schemas with recursive forward-compatible passthrough, and **Google Drive** (`appDataFolder` + `drive.file` Picker).

## Repository Layout

- `src/index.ts` — Public entry point (`createDriveStore` + re-exports).
- `src/types.ts` — All public TypeScript interfaces (`DriveStore`, `DriveStoreConfig`, `CollectionDef`, `CollectionHandle`, `BatchOp`, `FileRef`, `AuthState`, `SyncStatus`, `SyncReport`, `StoredRecord`, `InferRecord`).
- `src/schema/registry.ts` — `defineCollection`, `FileRefSchema`, `RecordEnvelopeSchema`, `makeDeepPassthrough`.
- `src/schema/codec.ts` — `encodeSnapshot` / `decodeSnapshot` (Zod validation + native gzip).
- `src/sync/hlc.ts` — `HybridLogicalClock`, `formatHlc`, `parseHlc`, `compareHlc`, `isHlcOlderThanDays`.
- `src/sync/merge.ts` — `mergeSnapshotRecords`, `pruneExpiredTombstones`, `materializeLiveRecords`.
- `src/sync/engine.ts` — `SyncEngine` & `CollectionStore` (OPFS hydration, debounced sync, snapshot GC, orphan blob GC).
- `src/storage/opfs.ts` — `OpfsStorage` (crash-safe `.tmp` + atomic `move()` protected by per-path Web Locks).
- `src/storage/locks.ts` — `withWebLock` (`navigator.locks.request` wrapper with fallback).
- `src/drive/auth.ts`, `src/drive/client.ts`, `src/drive/picker.ts` — GIS OAuth2 token client, Drive REST v3 `appDataFolder` client (multipart + resumable uploads), and Google Picker helper.
- `src/blobs/manager.ts` — `BlobManager` (resumable upload, bounded OPFS LRU cache, `getBlobUrl`, `openFileInNewTab`, orphan GC).
- `ui/react/` — Optional, zero-dependency React bindings (`drive-kv/react`, `drive-kv/react/hooks`, `drive-kv/react/components`, `drive-kv/react/styles.css`): `useCollection`, `useAuthState`, `useSyncStatus`, `SyncStatusBadge`, `DriveSyncPanel`, `DriveSyncDrawer`, `OpfsInspector`, `FileAttachmentPicker`, `FileRefBadge`. See `ui/react/README.md`.
- `examples/folio-vault/` — Reference React 19 + Vite + TypeScript demo PWA exercising `drive-kv` and `drive-kv/react`, plus a Playwright real-browser integration test.

## Commands

Run from repo root (`c:\Users\tapte\dev\drive-kv`):

```bash
npm run typecheck        # Typecheck core library + ui/react
npm run typecheck:core   # Typecheck framework-agnostic src/ only
npm run typecheck:react  # Typecheck ui/react/ only (tsconfig.react.json)
npm run build            # Emit dist/ (.js + .d.ts) for core src/
npm run lint             # Lint core, ui/react, and examples with ESLint
npm run lint:fix         # Auto-fix ESLint issues
npm run format           # Format entire repo (library + ui + examples) with Prettier
npm run format:check     # Verify Prettier formatting
```

Run for the reference example (`examples/folio-vault`):

```bash
npm --prefix examples/folio-vault run dev          # Vite dev server (http://localhost:5173)
npm --prefix examples/folio-vault run typecheck    # Typecheck example + library
npm --prefix examples/folio-vault run build        # Typecheck + production Vite bundle
npm --prefix examples/folio-vault run test:e2e     # Playwright integration test (real Chromium OPFS)
```

> **Code Style:** Enforced via root `.prettierrc.json` — 2-space indents, 100-char `printWidth`, single quotes, semicolons, trailing commas (`all`), `lf` line endings. Run `npm run format:check` after edits.

---

## Using `drive-kv` in an App

### 1. Define Collections (`defineCollection` + Zod v4)

- Peer dependency is `zod` (`^4.6.7`).
- Collection names must match `/^[a-zA-Z0-9_-]+$/`.
- Do **not** include `id`, `_hlc`, or `_deleted` in your Zod schema — `defineCollection` injects `RecordEnvelopeSchema` automatically, and `InferRecord<typeof MyCol>` adds `id: string` to the inferred type.
- Embed `FileRefSchema.optional()` (or an array of `FileRefSchema`) anywhere in a schema for binary attachments; `SyncEngine` recursively scans records for `{ source: 'appdata', fileId }` during orphan blob GC.
- **Additive schema evolution:** `defineCollection` runs `makeDeepPassthrough()` recursively over objects, arrays, optionals, nullables, defaults, records, and unions (using Zod v4's `z.looseObject`). Always give new fields `.default(...)` or `.optional()`, and never reuse an old field name with an incompatible type.

```ts
import { z } from 'zod';
import { defineCollection, FileRefSchema, type InferRecord } from 'drive-kv';

export const Books = defineCollection({
  name: 'books',
  schema: z.object({
    title: z.string().min(1),
    tags: z.array(z.string()).default([]),
    progress: z.object({ page: z.number().default(0) }).default({ page: 0 }),
    pdf: FileRefSchema.optional(),
  }),
  tombstoneRetentionDays: 30, // default: 30
  schemaRev: 1, // default: 1
});

export type Book = InferRecord<typeof Books>;
```

### 2. Initialize the Store (`createDriveStore`)

```ts
import { createDriveStore } from 'drive-kv';

const store = createDriveStore({
  clientId: 'YOUR_OAUTH_CLIENT_ID.apps.googleusercontent.com', // required string; dummy value works for offline-only mode
  apiKey: 'YOUR_PICKER_API_KEY', // optional; required only for pickExternalFile()
  appId: 'YOUR_GCP_PROJECT_NUMBER', // optional; recommended for Picker
  collections: [Books],
  opfsNamespace: 'drive-kv', // optional; default 'drive-kv'
  syncDebounceMs: 2000, // optional; default 2000ms
  maxBlobCacheBytes: 50 * 1024 * 1024, // optional; default 50 MB
});

await store.init(); // Must be called before collection(), sync*(), or blob helpers
```

- **Local-first / offline-only mode:** `store.init()` and all `CollectionHandle` reads/writes work completely offline without Google credentials. Background debounced sync will fail silently into `syncStatus.state === 'error'` when signed out, without affecting local OPFS persistence.
- **React `<StrictMode>` tip:** Deduplicate your app's `store.init()` singleton with an in-flight promise so dev-mode double-mounting doesn't instantiate two `DriveStore` instances needlessly. (The library itself also guards `meta/device.json` and atomic OPFS writes with Web Locks so concurrent `init()` calls across tabs or instances are safe.)

### 3. Reading, Mutating, and Subscribing (`CollectionHandle<T>`)

```ts
const books = store.collection(Books);

// Synchronous reads from in-memory snapshot
const one = books.get('dune-1965');
const all = books.getAll(); // Referentially stable array until next mutation/sync

// Mutations (validated via storedSchema, persisted atomically to OPFS, schedule debounced sync)
await books.put('dune-1965', { title: 'Dune', tags: ['sci-fi'], progress: { page: 1 } });
await books.patch('dune-1965', { progress: { page: 42 } }); // Shallow merge; throws if missing/deleted
await books.delete('dune-1965'); // Writes an HLC tombstone (_deleted: true)

// Atomic multi-op write (single OPFS write + single notify)
await books.batch([
  { type: 'put', id: 'a', value: { title: 'A', tags: [], progress: { page: 0 } } },
  { type: 'patch', id: 'a', partial: { tags: ['updated'] } },
  { type: 'delete', id: 'old-id' },
]);
```

**React 19 integration:** Because `getAll()` returns a referentially stable array and `subscribe(cb)` returns an unsubscribe function, bind directly with `useSyncExternalStore`:

```ts
export function useCollection<TDef extends CollectionDef<z.ZodRawShape>>(
  store: DriveStore,
  def: TDef,
): readonly InferRecord<TDef>[] {
  const handle = store.collection(def);
  return useSyncExternalStore(
    (onChange) => handle.subscribe(onChange),
    () => handle.getAll(),
  );
}
```

Similarly, bind `store.onAuthChange` + `store.getAuthState` and `store.onSyncStateChange` + `store.getSyncStatus` with `useSyncExternalStore`.

### 4. Google Drive Auth, Sync, and Attachments

- **Auth:** `store.signIn()` (interactive GIS popup requesting `drive.appdata` + `drive.file`), `store.signOut()` (revokes token), `store.getAuthState()`, `store.onAuthChange(cb)`.
- **Sync:** `store.syncCollection(name)` -> `CollectionSyncReport`, `store.syncAll()` -> `SyncReport`, `store.getSyncStatus()`, `store.onSyncStateChange(cb)`.
- **Owned blobs (`appDataFolder`):** `await store.attachOwnedBlob(collectionName, file, onProgress)` performs a resumable upload, seeds the OPFS LRU cache if the file fits `maxBlobCacheBytes`, and returns a `FileRef` (`source: 'appdata'`). Embed that `FileRef` inside a record before syncing; unreferenced blobs are garbage-collected automatically on the next snapshot upload.
- **External Drive files (Picker / `drive.file`):** `await store.pickExternalFile({ mimeTypes, title })` opens Google Picker (requires `apiKey` in config) and returns `FileRef` (`source: 'external'`) or `null` if cancelled.
- **Viewing files:** `await store.getBlobUrl(ref)` returns an Object URL (for `appdata`, served from OPFS LRU cache or downloaded from Drive) or `webViewLink` (for `external`). `await store.openFileInNewTab(ref)` opens it in a new tab.

### 5. Low-Level Pure Primitives (Useful for Testing & Simulators)

Directly exported from `drive-kv` without needing OPFS or Drive:

- **HLC:** `new HybridLogicalClock(deviceId, initialHlc?)`, `.now(physicalMs?)`, `.receive(remoteHlc, physicalMs?)`, `.peek()`, `formatHlc`, `parseHlc`, `compareHlc`. Format is `<15-digit-wallMs>-<4-hex-counter>-<deviceId>` (lexicographically sortable).
- **Merge & GC:** `mergeSnapshotRecords(localMap, remoteBatches)`, `pruneExpiredTombstones(recordsMap, retentionDays, nowMs?)`, `materializeLiveRecords(recordsMap)`.
- **Wire Codec:** `encodeSnapshot(def, { hlc, createdAt? }, recordsIterable)` -> `Uint8Array` (gzipped), `decodeSnapshot(def, bytes)` -> `SnapshotEnvelope<T>`.

---

## Internals & Gotchas to Keep in Mind

1. **OPFS Directory Layout (`opfs://<opfsNamespace>/`):**
   - `meta/device.json` — `{ deviceId: "dev_<8-hex>" }`
   - `meta/sync-state.json` — per-collection `{ knownSnapshotIds, dirty, headHlc }`
   - `collections/<name>/head.json.gz` — gzipped `SnapshotEnvelope` containing live records + unpruned tombstones
   - `blob-cache/<fileId>.bin` & `blob-cache/lru-index.json` — bounded LRU cache for `appdata` blobs
2. **Web Locks Ordering (avoid deadlocks):**
   - Outer locks: `drive-kv-device-meta:<ns>`, `drive-kv-col-<name>`, `drive-kv-sync-meta`, `drive-kv-sync-<name>`, `drive-kv-blob-cache`.
   - Inner lock (acquired inside `OpfsStorage.writeBytesAtomic`): `drive-kv-opfs:<ns>:<path>`.
   - `OpfsStorage` never calls back into outer layers, keeping lock acquisition strictly hierarchical. Never acquire an outer lock while holding an `OpfsStorage` lock.
3. **Why Chromium `FileSystemFileHandle.move()` Needs Locks:**
   - Chromium throws `A FileSystemHandle cannot be moved to a destination which is locked` if two concurrent writes move onto the same OPFS file. Keep all atomic writes going through `OpfsStorage.writeBytesAtomic`.
4. **Testing OPFS Requires a Real Browser:**
   - `navigator.storage.getDirectory()`, `FileSystemFileHandle.move()`, `navigator.locks`, and `CompressionStream('gzip')` are real browser APIs that jsdom/happy-dom do not faithfully emulate. Use Playwright (`npm --prefix examples/folio-vault run test:e2e`) for end-to-end verification of OPFS persistence and `<StrictMode>` cold starts.
5. **Submodule / Local Alias Pattern:**
   - `package.json` exports `./src/index.ts` directly. Bundler apps (like `examples/folio-vault`) can alias `'drive-kv'` to `src/index.ts` in both `tsconfig.json` and `vite.config.ts` for instant HMR against library source changes.
