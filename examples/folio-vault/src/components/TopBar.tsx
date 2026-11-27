import {
  BookOpen,
  Cloud,
  CloudOff,
  FlaskConical,
  HardDrive,
  Loader2,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { AuthState, SyncStatus } from 'drive-kv';

export type ActiveTab = 'vault' | 'opfs' | 'lab';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  hydrationMs: number;
  authState: AuthState;
  syncStatus: SyncStatus;
  isOnline: boolean;
  onOpenSyncDrawer: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  hydrationMs,
  authState,
  syncStatus,
  isOnline,
  onOpenSyncDrawer,
}: TopBarProps) {
  const pendingCount = syncStatus.pendingCollections.length;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <div className="brand-mark">
            <BookOpen size={18} />
          </div>
          <div>
            <div className="brand-title">Folio</div>
            <div className="brand-sub">drive-kv interactive demo</div>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Workspace views">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'vault' ? 'active' : ''}`}
            onClick={() => onSelectTab('vault')}
          >
            <BookOpen size={15} />
            Vault
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'opfs' ? 'active' : ''}`}
            onClick={() => onSelectTab('opfs')}
          >
            <HardDrive size={15} />
            OPFS &amp; Wire Inspector
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'lab' ? 'active' : ''}`}
            onClick={() => onSelectTab('lab')}
          >
            <FlaskConical size={15} />
            Sync &amp; Schema Lab
          </button>
        </nav>

        <div className="topbar-status">
          <span
            className="pill pill-accent mono"
            title="Measured store.init() OPFS cold-start hydration time"
          >
            <Zap size={12} />
            OPFS {hydrationMs.toFixed(1)}ms
          </span>

          <span className={`pill ${isOnline ? 'pill-emerald' : 'pill-amber'}`}>
            {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            {isOnline ? 'Online' : 'Offline'}
          </span>

          <button
            type="button"
            className={`btn btn-sm ${authState.status === 'ready' ? 'btn-primary' : ''}`}
            onClick={onOpenSyncDrawer}
          >
            {syncStatus.state === 'syncing' ? (
              <Loader2 size={14} className="spin" />
            ) : authState.status === 'ready' ? (
              <Cloud size={14} />
            ) : (
              <CloudOff size={14} />
            )}
            {syncStatus.state === 'syncing'
              ? 'Syncing…'
              : authState.status === 'ready'
                ? pendingCount > 0
                  ? `Drive (${pendingCount} dirty)`
                  : 'Drive Connected'
                : pendingCount > 0
                  ? `Drive Sync (${pendingCount} local)`
                  : 'Drive Sync'}
          </button>
        </div>
      </div>
    </header>
  );
}
