import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DriveSyncDrawer } from './components/DriveSyncDrawer';
import { OpfsInspector } from './components/OpfsInspector';
import { SyncLab } from './components/SyncLab';
import { TopBar, type ActiveTab } from './components/TopBar';
import { VaultView } from './components/VaultView';
import {
  initAppStore,
  loadSavedConfig,
  saveConfig,
  useAuthState,
  useSyncStatus,
  type StoredDriveConfig,
  type StoreRuntime,
  type SyncLogEntry,
} from './store';

function AppShell({
  runtime,
  onReinit,
}: {
  runtime: StoreRuntime;
  onReinit: (next: StoredDriveConfig) => Promise<void>;
}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('vault');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);

  const authState = useAuthState(runtime.store);
  const syncStatus = useSyncStatus(runtime.store);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return (
    <div className="app-shell">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        hydrationMs={runtime.hydrationMs}
        authState={authState}
        syncStatus={syncStatus}
        isOnline={isOnline}
        onOpenSyncDrawer={() => setDrawerOpen(true)}
      />

      <main className="main-content">
        {activeTab === 'vault' && (
          <VaultView
            store={runtime.store}
            hasGoogleCredentials={runtime.hasGoogleCredentials}
            onOpenSyncDrawer={() => setDrawerOpen(true)}
          />
        )}
        {activeTab === 'opfs' && <OpfsInspector opfsNamespace={runtime.config.opfsNamespace} />}
        {activeTab === 'lab' && <SyncLab />}
      </main>

      <DriveSyncDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        store={runtime.store}
        config={runtime.config}
        onSaveConfig={onReinit}
        syncLogs={syncLogs}
        onRecordSyncLog={(entry) => setSyncLogs((prev) => [entry, ...prev].slice(0, 15))}
      />
    </div>
  );
}

export function App() {
  const [runtime, setRuntime] = useState<StoreRuntime | null>(null);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    initAppStore(loadSavedConfig())
      .then((rt) => {
        if (!cancelled) setRuntime(rt);
      })
      .catch((err) => {
        if (!cancelled) setInitError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleReinit = async (nextConfig: StoredDriveConfig) => {
    saveConfig(nextConfig);
    const nextRuntime = await initAppStore(nextConfig, { force: true });
    setRuntime(nextRuntime);
  };

  if (initError) {
    return (
      <div style={{ maxWidth: 560, margin: '80px auto', padding: 24 }}>
        <div className="banner-warn">
          <div>
            <strong>Failed to initialize drive-kv OPFS store:</strong>
            <div className="mono" style={{ marginTop: 6 }}>
              {initError}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!runtime) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          color: 'var(--ink-muted)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Loader2 size={18} className="spin" />
          <span>Hydrating OPFS snapshots…</span>
        </div>
      </div>
    );
  }

  return <AppShell runtime={runtime} onReinit={handleReinit} />;
}
