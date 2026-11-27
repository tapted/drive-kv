import { useEffect, useState } from 'react';
import type { DriveStore } from '../../../src/index.js';
import { useAuthState } from '../hooks/useAuthState.js';
import { useSyncStatus } from '../hooks/useSyncStatus.js';
import { CloudIcon, CloudOffIcon, LoaderIcon, WifiIcon, WifiOffIcon, ZapIcon } from './icons.js';

export interface SyncStatusBadgeProps {
  /** Initialized `DriveStore` instance. */
  store: DriveStore;
  /** Optional measured `store.init()` OPFS hydration latency in milliseconds. */
  hydrationMs?: number;
  /** Whether to show the browser online/offline pill. Defaults to `true`. */
  showOnlineStatus?: boolean;
  /** Click handler for the Drive sync button (e.g. open `DriveSyncDrawer`). */
  onClick?: () => void;
  className?: string;
}

/**
 * Compact status strip displaying OPFS hydration speed, online/offline state,
 * Google Drive auth state, pending dirty collections, and live sync progress.
 */
export function SyncStatusBadge({
  store,
  hydrationMs,
  showOnlineStatus = true,
  onClick,
  className,
}: SyncStatusBadgeProps) {
  const authState = useAuthState(store);
  const syncStatus = useSyncStatus(store);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    if (!showOnlineStatus || typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [showOnlineStatus]);

  const pendingCount = syncStatus.pendingCollections.length;
  const label =
    syncStatus.state === 'syncing'
      ? 'Syncing…'
      : authState.status === 'ready'
        ? pendingCount > 0
          ? `Drive (${pendingCount} dirty)`
          : 'Drive Connected'
        : pendingCount > 0
          ? `Drive Sync (${pendingCount} local)`
          : 'Drive Sync';

  return (
    <div className={`dkv-root dkv-status-bar ${className ?? ''}`.trim()}>
      {typeof hydrationMs === 'number' && (
        <span
          className="dkv-pill dkv-pill-accent dkv-mono"
          title="Measured store.init() OPFS cold-start hydration time"
        >
          <ZapIcon size={12} />
          OPFS {hydrationMs.toFixed(1)}ms
        </span>
      )}

      {showOnlineStatus && (
        <span className={`dkv-pill ${isOnline ? 'dkv-pill-emerald' : 'dkv-pill-amber'}`}>
          {isOnline ? <WifiIcon size={12} /> : <WifiOffIcon size={12} />}
          {isOnline ? 'Online' : 'Offline'}
        </span>
      )}

      <button
        type="button"
        className={`dkv-btn dkv-btn-sm ${authState.status === 'ready' ? 'dkv-btn-primary' : ''}`}
        onClick={onClick}
      >
        {syncStatus.state === 'syncing' ? (
          <LoaderIcon size={14} />
        ) : authState.status === 'ready' ? (
          <CloudIcon size={14} />
        ) : (
          <CloudOffIcon size={14} />
        )}
        {label}
      </button>
    </div>
  );
}
