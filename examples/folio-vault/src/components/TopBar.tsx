import { BookOpen, FlaskConical, HardDrive } from 'lucide-react';
import type { DriveStore } from 'drive-kv';
import { SyncStatusBadge } from 'drive-kv/react/components';

export type ActiveTab = 'vault' | 'opfs' | 'lab';

interface TopBarProps {
  store: DriveStore;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  hydrationMs: number;
  onOpenSyncDrawer: () => void;
}

export function TopBar({
  store,
  activeTab,
  onSelectTab,
  hydrationMs,
  onOpenSyncDrawer,
}: TopBarProps) {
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

        <SyncStatusBadge store={store} hydrationMs={hydrationMs} onClick={onOpenSyncDrawer} />
      </div>
    </header>
  );
}
