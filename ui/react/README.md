# `drive-kv/react` — Reusable React Hooks & Components

Optional, zero-dependency React bindings and drop-in UI components for [`drive-kv`](../../README.md).

- **Framework-agnostic core:** `drive-kv` itself has zero React dependency (`react` is an optional `peerDependency`).
- **Zero extra runtime deps:** Components use tiny inline SVGs and a single optional, namespaced stylesheet (`drive-kv/react/styles.css`) using `.dkv-*` classes and `--dkv-*` CSS variables.
- **Individually importable:** Import everything from `drive-kv/react`, or import hooks (`drive-kv/react/hooks`) and components (`drive-kv/react/components`) separately.

---

## Integration Guide

### 1. Subpath Imports (Package or Git Submodule)

If you installed `drive-kv` as a package, the subpath exports in `package.json` work out of the box:

```ts
import { useCollection, useAuthState, useSyncStatus } from 'drive-kv/react/hooks';
import {
  SyncStatusBadge,
  DriveSyncPanel,
  DriveSyncDrawer,
  OpfsInspector,
  FileAttachmentPicker,
  FileRefBadge,
} from 'drive-kv/react/components';
import 'drive-kv/react/styles.css';
```

If you consume `drive-kv` as a **git submodule** (e.g. `packages/drive-kv`), add these aliases to your `tsconfig.json` and `vite.config.ts`:

```json
// tsconfig.json
{
  "compilerOptions": {
    "paths": {
      "drive-kv": ["./packages/drive-kv/src/index.ts"],
      "drive-kv/react": ["./packages/drive-kv/ui/react/index.ts"],
      "drive-kv/react/hooks": ["./packages/drive-kv/ui/react/hooks/index.ts"],
      "drive-kv/react/components": ["./packages/drive-kv/ui/react/components/index.ts"],
      "drive-kv/react/styles.css": ["./packages/drive-kv/ui/react/styles.css"]
    }
  }
}
```

```ts
// vite.config.ts
resolve: {
  dedupe: ['react', 'react-dom'], // Required in Vite 8 so `ui/react` resolves React from your app
  alias: {
    'drive-kv/react/styles.css': path.resolve(driveKvRoot, 'ui/react/styles.css'),
    'drive-kv/react/hooks': path.resolve(driveKvRoot, 'ui/react/hooks/index.ts'),
    'drive-kv/react/components': path.resolve(driveKvRoot, 'ui/react/components/index.ts'),
    'drive-kv/react': path.resolve(driveKvRoot, 'ui/react/index.ts'),
    'drive-kv': path.resolve(driveKvRoot, 'src/index.ts'),
  },
}
```

_(Note: list the more specific `drive-kv/react/*` aliases before `drive-kv` in Vite so prefix matching resolves them first.)_

---

### 2. Hooks (`drive-kv/react/hooks`)

All hooks use React's `useSyncExternalStore` for tear-free concurrent rendering:

```tsx
import { useAuthState, useCollection, useSyncStatus } from 'drive-kv/react/hooks';

const books = useCollection(store, Books); // readonly Book[]
const auth = useAuthState(store); // AuthState
const sync = useSyncStatus(store); // SyncStatus
```

---

### 3. Components (`drive-kv/react/components`)

#### `<SyncStatusBadge />`

Compact status strip for headers/toolbars showing optional OPFS cold-start latency, online/offline status, auth state, dirty collections, and sync spinner:

```tsx
<SyncStatusBadge store={store} hydrationMs={hydrationMs} onClick={() => setDrawerOpen(true)} />
```

#### `<DriveSyncPanel />` and `<DriveSyncDrawer />`

Google Drive OAuth sign-in/out, live sync status, `syncAll()` + per-collection sync buttons, and `SyncReport` log.

- **Production mode (fixed build-time credentials):** omit `config` / `onSaveConfig` — users only see Sign In, Sync, and status.
- **Dev / Demo mode (runtime credentials):** pass `config`, `onSaveConfig`, and `showSetupGuide` to expose the editable `DriveStoreConfig` form.

```tsx
<DriveSyncDrawer
  open={drawerOpen}
  onClose={() => setDrawerOpen(false)}
  store={store}
  collections={[Books, Notes]}
/>
```

#### `<OpfsInspector />`

Drop-in diagnostic panel that reads `opfs://<opfsNamespace>/` directly to show the OPFS file tree, gzip compression savings, `meta/device.json`, `meta/sync-state.json`, and decoded records including `_hlc` timestamps and `_deleted` tombstones:

```tsx
<OpfsInspector collections={[Books, Notes]} opfsNamespace="drive-kv" />
```

#### `<FileAttachmentPicker />` and `<FileRefBadge />`

Form control for `FileRefSchema` attachments (resumable upload to `appDataFolder` with progress bar + Google Picker `drive.file` selection), paired with a compact display chip that previews `appdata` blobs inline via `getBlobUrl()` and opens external files via `openFileInNewTab()`:

```tsx
<FileAttachmentPicker
  store={store}
  collection="books"
  value={attachment}
  onChange={setAttachment}
  pickerOptions={{ mimeTypes: ['application/pdf'], title: 'Select a PDF' }}
/>;

{
  book.pdf && <FileRefBadge store={store} fileRef={book.pdf} />;
}
```

---

### 4. Theming & Headless Usage

Import `drive-kv/react/styles.css` once in your app entry point, then override any `--dkv-*` CSS custom property to match your app's palette (including dark mode):

```css
:root {
  --dkv-accent: #4f46e5;
  --dkv-accent-hover: #4338ca;
  --dkv-surface: #ffffff;
  --dkv-bg: #f8fafc;
  --dkv-ink: #0f172a;
  --dkv-border: #e2e8f0;
}
```

If you prefer completely custom styling (e.g. Tailwind or your own design system), skip importing `drive-kv/react/styles.css` and style the `.dkv-*` classes or compose directly with the hooks from `drive-kv/react/hooks`.
