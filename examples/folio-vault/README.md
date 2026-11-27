# Folio Vault — `drive-kv` Interactive Demo

A zero-backend, offline-first Research & Reading Vault PWA built with React 19, Vite, and TypeScript that demonstrates every feature of **`drive-kv`**.

## What This Demo Showcases

1. **Multi-Collection Typed Persistence (`defineCollection` + Zod)**
   - Two collections (`library` and `notes`) with nested objects, defaults, arrays, and `FileRefSchema` attachments.
   - Direct React 19 integration via `useSyncExternalStore` bound to `CollectionHandle.getAll()` and `subscribe()`.
2. **Instant OPFS Cold Start & Full CRUD**
   - Measures and displays the real `store.init()` OPFS cold-start hydration latency in the top bar.
   - Exercises `put()`, `patch()` (status cycling, star rating, page progress slider, note pinning), `delete()` (HLC tombstones), and atomic `batch()` operations (one-click seed & bulk status update).
3. **OPFS & Wire-Format Inspector**
   - Reads the live `opfs://drive-kv-folio/` directory tree (`meta/device.json`, `meta/sync-state.json`, `collections/*/head.json.gz`).
   - Shows real `CompressionStream('gzip')` savings and inspects decoded `StoredRecord` rows including `_hlc` timestamps and `_deleted: true` tombstones.
4. **Sync & Schema Evolution Lab (Works Offline, Zero Credentials Needed)**
   - **Multi-Device HLC Conflict Simulator**: Simulate two offline devices (with adjustable clock skew) editing and deleting records, then reconcile via `mergeSnapshotRecords()`, `pruneExpiredTombstones()`, and `materializeLiveRecords()`.
   - **Forward-Compatible Schema Evolution**: Round-trips a v2 record (with unknown nested object & array fields) through an older v1 client using `encodeSnapshot()` / `decodeSnapshot()` and `makeDeepPassthrough()`, proving zero data loss.
5. **Live Google Drive Sync & Large Attachments (`appDataFolder` + Google Picker)**
   - Open the **Drive Sync** drawer to enter your Google OAuth 2.0 Web Client ID (and optional Picker API Key + App ID), sign in via GIS, and run `syncCollection()` / `syncAll()` with full `SyncReport` logging.
   - Attach owned binaries to `appDataFolder` via `attachOwnedBlob()` (resumable upload progress + OPFS LRU cache + inline preview via `getBlobUrl()`) or link external user Drive files via `pickExternalFile()` (`drive.file` scope).

## Running Locally

```bash
cd examples/folio-vault
npm install
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173).

## Integration Test (Playwright + Real OPFS)

```bash
npx playwright install chromium
npm run test:e2e
```
