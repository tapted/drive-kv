import { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import type { DriveStore } from 'drive-kv';
import { useAuthState, useSyncStatus, type StoredDriveConfig, type SyncLogEntry } from '../store';

interface DriveSyncDrawerProps {
  open: boolean;
  onClose: () => void;
  store: DriveStore;
  config: StoredDriveConfig;
  onSaveConfig: (next: StoredDriveConfig) => Promise<void>;
  syncLogs: SyncLogEntry[];
  onRecordSyncLog: (entry: SyncLogEntry) => void;
}

export function DriveSyncDrawer({
  open,
  onClose,
  store,
  config,
  onSaveConfig,
  syncLogs,
  onRecordSyncLog,
}: DriveSyncDrawerProps) {
  const auth = useAuthState(store);
  const syncStatus = useSyncStatus(store);

  const [draft, setDraft] = useState<StoredDriveConfig>(config);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleApplyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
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
    if (!draft.clientId.trim()) {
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

  const handleSync = async (scope: 'all' | 'library' | 'notes') => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      if (scope === 'all') {
        const report = await store.syncAll();
        onRecordSyncLog({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          scope: 'syncAll()',
          ok: true,
          report,
        });
        setMessage('Completed syncAll() across library & notes.');
      } else {
        const colReport = await store.syncCollection(scope);
        onRecordSyncLog({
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
      onRecordSyncLog({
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
    <div className="drawer-overlay" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 19 }}>
            <Cloud size={18} style={{ color: 'var(--accent)' }} />
            Google Drive Sync
          </h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {message && (
          <div className="banner-ok">
            <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>{message}</div>
          </div>
        )}
        {error && <div className="banner-warn">{error}</div>}

        {/* Auth & Sync Controls */}
        <div className="card card-padded" style={{ background: 'var(--bg)' }}>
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
              className={`pill ${
                auth.status === 'ready'
                  ? 'pill-emerald'
                  : auth.status === 'expired'
                    ? 'pill-amber'
                    : ''
              }`}
            >
              {auth.status}
            </span>
          </div>

          <div
            className="mono"
            style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 12 }}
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
              <div style={{ color: 'var(--rose)' }}>error: {syncStatus.error}</div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {auth.status === 'ready' ? (
              <button type="button" className="btn btn-sm" onClick={handleSignOut} disabled={busy}>
                <LogOut size={13} />
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={handleSignIn}
                disabled={busy}
              >
                <LogIn size={13} />
                Sign In with Google
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleSync('all')}
              disabled={busy || auth.status !== 'ready'}
            >
              {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
              syncAll()
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleSync('library')}
              disabled={busy || auth.status !== 'ready'}
            >
              Sync Library
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleSync('notes')}
              disabled={busy || auth.status !== 'ready'}
            >
              Sync Notes
            </button>
          </div>
        </div>

        {/* Credentials Form */}
        <form className="card card-padded form-grid" onSubmit={handleApplyConfig}>
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}
          >
            <Settings size={14} />
            DriveStoreConfig (persisted in localStorage)
          </div>

          <div className="field">
            <label>Google OAuth 2.0 Web Client ID</label>
            <input
              className="input mono"
              style={{ fontSize: 12 }}
              value={draft.clientId}
              onChange={(e) => setDraft({ ...draft, clientId: e.target.value })}
              placeholder="123456-abc.apps.googleusercontent.com"
            />
          </div>

          <div className="form-row-2">
            <div className="field">
              <label>Picker API Key (optional)</label>
              <input
                className="input mono"
                style={{ fontSize: 12 }}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder="AIzaSy..."
              />
            </div>
            <div className="field">
              <label>Project Number / App ID</label>
              <input
                className="input mono"
                style={{ fontSize: 12 }}
                value={draft.appId}
                onChange={(e) => setDraft({ ...draft, appId: e.target.value })}
                placeholder="123456789012"
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label>syncDebounceMs</label>
              <input
                type="number"
                min={200}
                className="input mono"
                value={draft.syncDebounceMs}
                onChange={(e) =>
                  setDraft({ ...draft, syncDebounceMs: Number(e.target.value) || 2000 })
                }
              />
            </div>
            <div className="field">
              <label>maxBlobCacheBytes (MB)</label>
              <input
                type="number"
                min={1}
                className="input mono"
                value={draft.maxBlobCacheMb}
                onChange={(e) =>
                  setDraft({ ...draft, maxBlobCacheMb: Number(e.target.value) || 50 })
                }
              />
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            <KeyRound size={13} />
            Save &amp; Re-initialize Store
          </button>
        </form>

        {/* Sync Report Log */}
        <div>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>SyncReport History</div>
          {syncLogs.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--ink-faint)' }}>
              No sync runs yet. Sign in and click <span className="mono">syncAll()</span> to inspect
              pulled snapshots, merged records, and garbage-collected snapshots/blobs.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {syncLogs.map((entry) => (
                <pre key={entry.id} className="code-block" style={{ fontSize: 11 }}>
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

        {/* Setup Guide */}
        <details style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
            How to get free Google Cloud OAuth &amp; Picker credentials
          </summary>
          <ol style={{ paddingLeft: 18, marginTop: 8, lineHeight: 1.6 }}>
            <li>
              Open Google Cloud Console and enable the <strong>Google Drive API</strong> (and{' '}
              <strong>Google Picker API</strong> if testing external file links).
            </li>
            <li>
              Configure OAuth Consent Screen (External → add your email as a Test User). Only
              non-restricted scopes (<span className="mono">drive.appdata</span> &amp;{' '}
              <span className="mono">drive.file</span>) are requested.
            </li>
            <li>
              Create an <strong>OAuth 2.0 Web Client ID</strong> with Authorized JavaScript Origin{' '}
              <span className="mono">http://localhost:5173</span>.
            </li>
            <li>
              Paste the Client ID (and optional API Key + Project Number) above and click Sign In!
            </li>
          </ol>
        </details>
      </div>
    </div>
  );
}
