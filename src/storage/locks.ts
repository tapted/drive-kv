/**
 * Coordinates critical sections (OPFS writes, Drive sync cycles, blob cache
 * eviction) across multiple open browser tabs using the Web Locks API.
 */
export async function withWebLock<T>(
  lockName: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(lockName, async () => fn());
  }
  return fn();
}
