import type { StoredRecord } from '../types.js';
import { compareHlc, isHlcOlderThanDays } from './hlc.js';

export interface MergeOutcome<T> {
  records: Map<string, StoredRecord<T>>;
  changed: boolean;
  remoteRecordsApplied: number;
  maxObservedHlc: string | null;
}

/**
 * Reconciles a local record map with one or more remote snapshot record lists
 * using per-record Last-Write-Wins (LWW) on `_hlc`.
 *
 * Deletion tombstones (`_deleted: true`) participate identically so offline
 * deletes win over older remote versions without resurrecting deleted rows.
 */
export function mergeSnapshotRecords<T>(
  localRecords: ReadonlyMap<string, StoredRecord<T>>,
  remoteBatches: readonly (readonly StoredRecord<T>[])[],
): MergeOutcome<T> {
  const merged = new Map<string, StoredRecord<T>>(localRecords);
  let changed = false;
  let remoteRecordsApplied = 0;
  let maxObservedHlc: string | null = null;

  for (const batch of remoteBatches) {
    for (const remoteRec of batch) {
      if (!maxObservedHlc || compareHlc(remoteRec._hlc, maxObservedHlc) > 0) {
        maxObservedHlc = remoteRec._hlc;
      }

      const existing = merged.get(remoteRec.id);
      if (!existing || compareHlc(remoteRec._hlc, existing._hlc) > 0) {
        merged.set(remoteRec.id, remoteRec);
        changed = true;
        remoteRecordsApplied += 1;
      }
    }
  }

  return {
    records: merged,
    changed,
    remoteRecordsApplied,
    maxObservedHlc,
  };
}

/**
 * Strips expired deletion tombstones older than `retentionDays`.
 */
export function pruneExpiredTombstones<T>(
  records: ReadonlyMap<string, StoredRecord<T>>,
  retentionDays: number,
  nowMs: number = Date.now(),
): { records: Map<string, StoredRecord<T>>; prunedCount: number } {
  const next = new Map<string, StoredRecord<T>>();
  let prunedCount = 0;

  for (const [id, rec] of records.entries()) {
    if (rec._deleted && isHlcOlderThanDays(rec._hlc, retentionDays, nowMs)) {
      prunedCount += 1;
      continue;
    }
    next.set(id, rec);
  }

  return { records: next, prunedCount };
}

/**
 * Materializes clean application-level records (excluding tombstones and
 * stripping internal `_hlc` / `_deleted` fields).
 */
export function materializeLiveRecords<T>(
  records: ReadonlyMap<string, StoredRecord<T>>,
): T[] {
  const result: T[] = [];
  for (const rec of records.values()) {
    if (rec._deleted) continue;
    const { _hlc: _ignoredHlc, _deleted: _ignoredDeleted, ...clean } = rec;
    result.push(clean as unknown as T);
  }
  return result;
}
