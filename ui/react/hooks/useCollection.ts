import { useSyncExternalStore } from 'react';
import type { z } from 'zod';
import type { CollectionDef, DriveStore, InferRecord } from '../../../src/index.js';

/**
 * Subscribes a React component to a `drive-kv` collection via
 * `useSyncExternalStore`, leveraging `CollectionHandle.getAll()`'s
 * referentially stable snapshot array.
 */
export function useCollection<TDef extends CollectionDef<z.ZodRawShape>>(
  store: DriveStore,
  def: TDef,
): readonly InferRecord<TDef>[] {
  const handle = store.collection(def);
  return useSyncExternalStore(
    (onStoreChange) => handle.subscribe(onStoreChange),
    () => handle.getAll(),
  );
}
