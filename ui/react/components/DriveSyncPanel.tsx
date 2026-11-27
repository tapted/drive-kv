import { useState } from 'react';
import type { z } from 'zod';
import type { CollectionDef, DriveStore, SyncReport } from '../../../src';
import { useAuthState } from '../hooks/useAuthState';
import { useSyncStatus } from '../hooks/useSyncStatus';
import {
  CheckCircleIcon,
  KeyIcon,
  LoaderIcon,
  LogInIcon,
  LogOutIcon,
  RefreshIcon,
  SettingsIcon,
} from './icons';

export interface DriveRuntimeConfig {
  clientId: string;
  apiKey: string;
  appId: string;
  opfsNamespace: string;
  syncDebounceMs: number;
  maxBlobCacheMb: number;
}

export interface DriveSyncLogEntry {
  id: string;
  timestamp: string;
  scope: string;
  ok: boolean;
  report?: SyncReport;
  error?: string;
}

export interface DriveSyncPanelProps {
  /** Initialized `DriveStore` instance. */
  store: DriveStore;
  /**
   * Collections to expose individual sync buttons for.
   * Accepts either collection names or `CollectionDef` objects.
   */
  collections?: readonly (string | CollectionDef<z.ZodRawShape>)[];
  /** Optional controlled sync log history. If omitted, logs are tracked internally. */
  syncLogs?: readonly DriveSyncLogEntry[];
  /** Called whenever a manual sync finishes (success or failure). */
  onSyncLog?: (entry: DriveSyncLogEntry) => void;
  /**
   * Optional runtime credential config. When both `config` and `onSaveConfig`
   * are provided, an editable `DriveStoreConfig` form is shown (useful for demos
   * and developer tools; omit in production apps with build-time credentials).
   */
  config?: DriveRuntimeConfig;
  onSaveConfig?: (next: DriveRuntimeConfig) => Promise<void> | void;
  /** Show the collapsible Google Cloud OAuth & Picker setup guide. Default `false`. */
  showSetupGuide?: boolean;
  className?: string;
}

/**
 * Self-contained inline panel for Google Drive OAuth sign-in/out, live sync
 * status, manual `syncAll()` / `syncCollection()` triggers, `SyncReport` logs,
 * and optional runtime credential configuration.
 */
export function DriveSyncPanel({
  store,
  collections = [],
  syncLogs,
  onSyncLog,
  config,
  onSaveConfig,
  showSetupGuide = false,
  className,
}: DriveSyncPanelProps) {
  const auth = useAuthState(store);
  const syncStatus = useSyncStatus(store);

  const [prevConfig, setPrevConfig] = useState<DriveRuntimeConfig | undefined>(config);
  const [draft, setDraft] = useState<DriveRuntimeConfig | undefined>(config);
  const [internalLogs, setInternalLogs] = useState<DriveSyncLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (config !== prevConfig) {
    setPrevConfig(config);
    setDraft(config);
  }

  const logs = syncLogs ?? internalLogs;
  const collectionNames = collections.map((c) => (typeof c === 'string' ? c : c.name));

  const pushLog = (entry: DriveSyncLogEntry) => {
    if (onSyncLog) {
      onSyncLog(entry);
    } else {
      setInternalLogs((prev) => [entry, ...prev].slice(0, 15));
    }
  };

  const handleApplyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !onSaveConfig) return;
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await onSaveConfig(draft);
      setMessage('Configuration saved & DriveStore re-initialized.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignIn = async () => {
    setError(null);
    setMessage(null);
    if (draft && onSaveConfig && !draft.clientId.trim()) {
      setError('Enter a Google OAuth 2.0 Web Client ID below and save first.');
      return;
    }
    setBusy(true);
    try {
      await store.signIn();
      setMessage('Signed in via Google Identity Services (drive.appdata + drive.file).');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setError(null);
    setBusy(true);
    try {
      await store.signOut();
      setMessage('Signed out and revoked OAuth token.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async (scope: 'all' | string) => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      if (scope === 'all') {
        const report = await store.syncAll();
        pushLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          scope: 'syncAll()',
          ok: true,
          report,
        });
        setMessage('Completed syncAll().');
      } else {
        const colReport = await store.syncCollection(scope);
        pushLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          scope: `syncCollection('${scope}')`,
          ok: true,
          report: { collections: { [scope]: colReport } },
        });
        setMessage(`Completed syncCollection('${scope}').`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      pushLog({
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        scope: scope === 'all' ? 'syncAll()' : `syncCollection('${scope}')`,
        ok: false,
        error: msg,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`dkv-root ${className ?? ''}`.trim()}
      style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      {message && (
        <div className="dkv-banner dkv-banner-ok">
          <CheckCircleIcon size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{message}</div>
        </div>
      )}
      {error && <div className="dkv-banner dkv-banner-warn">{error}</div>}

      {/* Session & Sync Controls */}
      <div className="dkv-card dkv-card-subtle">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 10,
          }}
        >
          <span style={{ fontWeight: 600, fontSize: 13 }}>Session &amp; Sync Status</span>
          <span
            className={`dkv-pill ${
              auth.status === 'ready'
                ? 'dkv-pill-emerald'
                : auth.status === 'expired'
                  ? 'dkv-pill-amber'
                  : ''
            }`}
          >
            {auth.status}
          </span>
        </div>

        <div
          className="dkv-mono"
          style={{ fontSize: 11.5, color: 'var(--dkv-ink-muted)', marginBottom: 12 }}
        >
          <div>sync.state: {syncStatus.state}</div>
          <div>lastSyncedAt: {syncStatus.lastSyncedAt ?? 'never'}</div>
          <div>
            pendingCollections:{' '}
            {syncStatus.pendingCollections.length > 0
              ? syncStatus.pendingCollections.join(', ')
              : 'none'}
          </div>
          {syncStatus.error && (
            <div style={{ color: 'var(--dkv-rose)' }}>error: {syncStatus.error}</div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {auth.status === 'ready' ? (
            <button
              type="button"
              className="dkv-btn dkv-btn-sm"
              onClick={handleSignOut}
              disabled={busy}
            >
              <LogOutIcon size={13} />
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              className="dkv-btn dkv-btn-sm dkv-btn-primary"
              onClick={handleSignIn}
              disabled={busy}
            >
              <LogInIcon size={13} />
              Sign In with Google
            </button>
          )}

          <button
            type="button"
            className="dkv-btn dkv-btn-sm"
            onClick={() => void handleSync('all')}
            disabled={busy || auth.status !== 'ready'}
          >
            {busy ? <LoaderIcon size={13} /> : <RefreshIcon size={13} />}
            syncAll()
          </button>

          {collectionNames.map((name) => (
            <button
              key={name}
              type="button"
              className="dkv-btn dkv-btn-sm"
              onClick={() => void handleSync(name)}
              disabled={busy || auth.status !== 'ready'}
            >
              Sync {name}
            </button>
          ))}
        </div>
      </div>

      {/* Optional Runtime Config Form */}
      {draft && onSaveConfig && (
        <form className="dkv-card dkv-form-grid" onSubmit={handleApplyConfig}>
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}
          >
            <SettingsIcon size={14} />
            DriveStoreConfig
          </div>

          <div className="dkv-field">
            <label>Google OAuth 2.0 Web Client ID</label>
            <input
              className="dkv-input dkv-mono"
              value={draft.clientId}
              onChange={(e) => setDraft({ ...draft, clientId: e.target.value })}
              placeholder="123456-abc.apps.googleusercontent.com"
            />
          </div>

          <div className="dkv-form-row-2">
            <div className="dkv-field">
              <label>Picker API Key (optional)</label>
              <input
                className="dkv-input dkv-mono"
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder="AIzaSy..."
              />
            </div>
            <div className="dkv-field">
              <label>Project Number / App ID</label>
              <input
                className="dkv-input dkv-mono"
                value={draft.appId}
                onChange={(e) => setDraft({ ...draft, appId: e.target.value })}
                placeholder="123456789012"
              />
            </div>
          </div>

          <div className="dkv-form-row-2">
            <div className="dkv-field">
              <label>syncDebounceMs</label>
              <input
                type="number"
                min={200}
                className="dkv-input dkv-mono"
                value={draft.syncDebounceMs}
                onChange={(e) =>
                  setDraft({ ...draft, syncDebounceMs: Number(e.target.value) || 2000 })
                }
              />
            </div>
            <div className="dkv-field">
              <label>maxBlobCacheBytes (MB)</label>
              <input
                type="number"
                min={1}
                className="dkv-input dkv-mono"
                value={draft.maxBlobCacheMb}
                onChange={(e) =>
                  setDraft({ ...draft, maxBlobCacheMb: Number(e.target.value) || 50 })
                }
              />
            </div>
          </div>

          <button type="submit" className="dkv-btn dkv-btn-primary dkv-btn-sm" disabled={busy}>
            <KeyIcon size={13} />
            Save &amp; Re-initialize Store
          </button>
        </form>
      )}

      {/* Sync Report Log */}
      <div>
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>SyncReport History</div>
        {logs.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--dkv-ink-faint)' }}>
            No sync runs yet. Sign in and click <span className="dkv-mono">syncAll()</span> to
            inspect pulled snapshots, merged records, and garbage-collected snapshots/blobs.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {logs.map((entry) => (
              <pre key={entry.id} className="dkv-code">
                {JSON.stringify(
                  {
                    at: entry.timestamp,
                    scope: entry.scope,
                    ok: entry.ok,
                    ...(entry.report ? { report: entry.report } : { error: entry.error }),
                  },
                  null,
                  2,
                )}
              </pre>
            ))}
          </div>
        )}
      </div>

      {/* Optional Setup Guide */}
      {showSetupGuide && (
        <details style={{ fontSize: 12.5, color: 'var(--dkv-ink-muted)' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--dkv-ink)' }}>
            How to get free Google Cloud OAuth &amp; Picker credentials
          </summary>
          <ol style={{ paddingLeft: 18, marginTop: 8, lineHeight: 1.6 }}>
            <li>
              Open Google Cloud Console and enable the <strong>Google Drive API</strong> (and{' '}
              <strong>Google Picker API</strong> if testing external file links).
            </li>
            <li>
              Configure OAuth Consent Screen (External &rarr; add your email as a Test User). Only
              non-restricted scopes (<span className="dkv-mono">drive.appdata</span> &amp;{' '}
              <span className="dkv-mono">drive.file</span>) are requested.
            </li>
            <li>
              Create an <strong>OAuth 2.0 Web Client ID</strong> with your app origin (e.g.{' '}
              <span className="dkv-mono">http://localhost:5173</span>) under Authorized JavaScript
              Origins.
            </li>
            <li>Paste the Client ID (and optional API Key + Project Number) above and Sign In.</li>
          </ol>
        </details>
      )}
    </div>
  );
}
