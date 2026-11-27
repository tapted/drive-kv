import { useSyncExternalStore } from 'react';
import type { DriveStore, SyncStatus } from '../../../src/index.js';

/**
 * Subscribes a React component to the store's live background/manual sync status.
 */
export function useSyncStatus(store: DriveStore): SyncStatus {
  return useSyncExternalStore(
    (onStoreChange) => store.onSyncStateChange(() => onStoreChange()),
    () => store.getSyncStatus(),
  );
}
