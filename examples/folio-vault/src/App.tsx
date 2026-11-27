import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DriveSyncDrawer, OpfsInspector, type DriveSyncLogEntry } from 'drive-kv/react/components';
import { SyncLab } from './components/SyncLab';
import { TopBar, type ActiveTab } from './components/TopBar';
import { VaultView } from './components/VaultView';
import { ALL_COLLECTIONS } from './schema';
import {
  initAppStore,
  loadSavedConfig,
  saveConfig,
  type StoredDriveConfig,
  type StoreRuntime,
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
  const [syncLogs, setSyncLogs] = useState<DriveSyncLogEntry[]>([]);

  return (
    <div className="app-shell">
      <TopBar
        store={runtime.store}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        hydrationMs={runtime.hydrationMs}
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
        {activeTab === 'opfs' && (
          <OpfsInspector
            collections={ALL_COLLECTIONS}
            opfsNamespace={runtime.config.opfsNamespace}
          />
        )}
        {activeTab === 'lab' && <SyncLab />}
      </main>

      <DriveSyncDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        store={runtime.store}
        collections={ALL_COLLECTIONS}
        config={runtime.config}
        onSaveConfig={onReinit}
        syncLogs={syncLogs}
        onSyncLog={(entry) => setSyncLogs((prev) => [entry, ...prev].slice(0, 15))}
        showSetupGuide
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
