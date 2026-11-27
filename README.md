# drive-kv

Zero-backend, framework-agnostic TypeScript storage and sync library for static PWAs.

## Architecture Overview

- **Local Persistence (OPFS):** Instant cold starts (`<15ms`) from Origin Private File System (`opfs://drive-kv/`) using atomic `.tmp` + rename writes and Web Locks (`navigator.locks`) for cross-tab safety.
- **Wire Format:** Gzipped JSON (`CompressionStream('gzip')`) with **recursive Zod `.passthrough()`** so older clients preserve unknown nested fields written by newer clients without schema migration hooks.
- **Remote Sync (Google Drive `appDataFolder`):** Immutable timestamped snapshots (`snap-<hlc>-<deviceId>.json.gz`) indexed flat via Drive `appProperties`. Multi-device edits reconcile per-record via a **Hybrid Logical Clock (HLC)** with tombstone retention and automatic snapshot garbage collection.
- **Large PDFs & Attachments:** Supports both owned files inside `appDataFolder` (with a bounded OPFS LRU cache) and user-owned Drive files linked via the **Google Picker API** (`drive.file` scope—avoiding Google's restricted-scope verification audit).

## Usage as a Git Submodule

```bash
git submodule add <your-repo-url> packages/drive-kv
```

In your PWA's `tsconfig.json`:

```json
{
  "compilerOptions": {
    "paths": {
      "drive-kv": ["./packages/drive-kv/src/index.ts"]
    }
  }
}
```

## Quickstart

```ts
import { z } from 'zod';
import { createDriveStore, defineCollection, FileRefSchema } from 'drive-kv';

const BookSchema = z.object({
  title: z.string(),
  author: z.string(),
  tags: z.array(z.string()).default([]),
  pdf: FileRefSchema.optional(),
});

export const Books = defineCollection({
  name: 'books',
  schema: BookSchema,
  tombstoneRetentionDays: 30,
});

const store = createDriveStore({
  clientId: 'YOUR_GOOGLE_OAUTH_CLIENT_ID.apps.googleusercontent.com',
  apiKey: 'YOUR_GOOGLE_PICKER_API_KEY',
  appId: 'YOUR_GOOGLE_CLOUD_PROJECT_NUMBER',
  collections: [Books],
});

await store.init();
const books = store.collection(Books);
await books.put('dune-1965', { title: 'Dune', author: 'Frank Herbert', tags: ['sci-fi'] });
```

## Additive Schema Evolution Rules

1. **Adding fields:** Always provide `.default(...)` or `.optional()`.
2. **Nested objects:** Define with standard `z.object({ ... })`—`defineCollection` automatically applies deep `.passthrough()` recursively across nested objects and arrays.
3. **Removing fields:** Stop reading them in app code or mark `.optional()`; never reuse an old field name with an incompatible type.

## Optional UI Integrations

The core library (`src/`) is 100% framework-agnostic. Optional, zero-dependency framework adapters live under `ui/<framework>/`:

- **React (`drive-kv/react`):** See [`ui/react/README.md`](./ui/react/README.md) for `useCollection`, `useAuthState`, `useSyncStatus`, `<SyncStatusBadge />`, `<DriveSyncPanel />`, `<DriveSyncDrawer />`, `<OpfsInspector />`, and `<FileAttachmentPicker />`.
- **Interactive Demo:** See [`examples/folio-vault`](./examples/folio-vault/README.md) for a full React 19 + Vite PWA consuming `drive-kv` and `drive-kv/react`.
