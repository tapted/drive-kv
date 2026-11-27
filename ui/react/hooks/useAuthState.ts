import { useSyncExternalStore } from 'react';
import type { AuthState, DriveStore } from '../../../src/index.js';

/**
 * Subscribes a React component to the store's Google Identity Services auth state.
 */
export function useAuthState(store: DriveStore): AuthState {
  return useSyncExternalStore(
    (onStoreChange) => store.onAuthChange(() => onStoreChange()),
    () => store.getAuthState(),
  );
}
