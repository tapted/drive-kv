import { useEffect, useState } from 'react';
import type { DriveStore } from '../../../src';
import { useAuthState } from '../hooks/useAuthState';
import { useSyncStatus } from '../hooks/useSyncStatus';
import { CloudIcon, CloudOffIcon, LoaderIcon, WifiIcon, WifiOffIcon, ZapIcon } from './icons';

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
          title={`OPFS hydrated in ${hydrationMs.toFixed(1)}ms`}
          aria-label={`OPFS ${hydrationMs.toFixed(1)}ms`}
        >
          <ZapIcon size={12} />
          <span className="dkv-status-label">OPFS {hydrationMs.toFixed(1)}ms</span>
        </span>
      )}

      {showOnlineStatus && (
        <span
          className={`dkv-pill ${isOnline ? 'dkv-pill-emerald' : 'dkv-pill-amber'}`}
          title={isOnline ? 'Online' : 'Offline'}
          aria-label={isOnline ? 'Online' : 'Offline'}
        >
          {isOnline ? <WifiIcon size={12} /> : <WifiOffIcon size={12} />}
          <span className="dkv-status-label">{isOnline ? 'Online' : 'Offline'}</span>
        </span>
      )}

      <button
        type="button"
        className={`dkv-btn dkv-btn-sm ${authState.status === 'ready' ? 'dkv-btn-primary' : ''}`}
        onClick={onClick}
        title={label}
        aria-label={label}
      >
        {syncStatus.state === 'syncing' ? (
          <LoaderIcon size={14} />
        ) : authState.status === 'ready' ? (
          <CloudIcon size={14} />
        ) : (
          <CloudOffIcon size={14} />
        )}
        <span className="dkv-status-label">{label}</span>
      </button>
    </div>
  );
}
