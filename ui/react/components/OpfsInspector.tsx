import { useCallback, useEffect, useState } from 'react';
import type { z } from 'zod';
import { decodeSnapshot, parseHlc, type CollectionDef, type StoredRecord } from '../../../src';
import { ArchiveIcon, HardDriveIcon, RefreshIcon, RotateCcwIcon } from './icons';

interface OpfsFileEntry {
  path: string;
  sizeBytes: number;
}

interface DecodedCollectionDump {
  name: string;
  compressedBytes: number;
  rawJsonBytes: number;
  hlc: string;
  schemaRev: number;
  createdAt: string;
  records: StoredRecord<Record<string, unknown>>[];
}

export interface OpfsInspectorProps {
  /** Collection definitions to decode from `collections/<name>/head.json.gz`. */
  collections: readonly CollectionDef<z.ZodRawShape>[];
  /** OPFS namespace matching `DriveStoreConfig.opfsNamespace`. Defaults to `'drive-kv'`. */
  opfsNamespace?: string;
  /** Show a "Reload to Test Cold Start" convenience button. Defaults to `true`. */
  showReloadButton?: boolean;
  /** Optional custom formatter for the payload preview column. */
  renderRecordPreview?: (record: StoredRecord<Record<string, unknown>>) => string;
  className?: string;
}

async function walkDirectory(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  out: OpfsFileEntry[],
): Promise<void> {
  const iterable = dir as FileSystemDirectoryHandle & {
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  };
  for await (const [name, handle] of iterable.entries()) {
    const fullPath = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      await walkDirectory(handle as FileSystemDirectoryHandle, fullPath, out);
    } else {
      const file = await (handle as FileSystemFileHandle).getFile();
      out.push({ path: fullPath, sizeBytes: file.size });
    }
  }
}

async function readOpfsFile(
  root: FileSystemDirectoryHandle,
  segments: string[],
): Promise<Uint8Array | null> {
  let dir = root;
  for (let i = 0; i < segments.length - 1; i++) {
    try {
      dir = await dir.getDirectoryHandle(segments[i]!);
    } catch {
      return null;
    }
  }
  try {
    const handle = await dir.getFileHandle(segments[segments.length - 1]!);
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function defaultPreview(rec: StoredRecord<Record<string, unknown>>): string {
  if (typeof rec.title === 'string') return rec.title;
  if (typeof rec.name === 'string') return rec.name;
  return JSON.stringify(rec).slice(0, 90);
}

async function readOpfsState(
  collections: readonly CollectionDef<z.ZodRawShape>[],
  opfsNamespace: string,
): Promise<{
  files: OpfsFileEntry[];
  deviceMeta: string;
  syncMeta: string;
  dumps: DecodedCollectionDump[];
}> {
  const opfsRoot = await navigator.storage.getDirectory();
  const nsDir = await opfsRoot.getDirectoryHandle(opfsNamespace, { create: true });

  const foundFiles: OpfsFileEntry[] = [];
  await walkDirectory(nsDir, '', foundFiles);
  foundFiles.sort((a, b) => a.path.localeCompare(b.path));

  const deviceBytes = await readOpfsFile(nsDir, ['meta', 'device.json']);
  const deviceMeta = deviceBytes ? new TextDecoder().decode(deviceBytes) : '(not created yet)';

  const syncBytes = await readOpfsFile(nsDir, ['meta', 'sync-state.json']);
  const syncMeta = syncBytes
    ? JSON.stringify(JSON.parse(new TextDecoder().decode(syncBytes)), null, 2)
    : '(no sync state written yet)';

  const nextDumps: DecodedCollectionDump[] = [];
  for (const def of collections) {
    const bytes = await readOpfsFile(nsDir, ['collections', def.name, 'head.json.gz']);
    if (!bytes) continue;
    const decoded = await decodeSnapshot<Record<string, unknown>>(def, bytes);
    const rawJsonBytes = new TextEncoder().encode(JSON.stringify(decoded)).byteLength;
    nextDumps.push({
      name: def.name,
      compressedBytes: bytes.byteLength,
      rawJsonBytes,
      hlc: decoded.hlc,
      schemaRev: decoded.schemaRev,
      createdAt: decoded.createdAt,
      records: decoded.records,
    });
  }

  return { files: foundFiles, deviceMeta, syncMeta, dumps: nextDumps };
}

/**
 * Self-contained read-only inspector for a `drive-kv` OPFS namespace.
 * Displays the live OPFS file tree, gzip compression savings, `device.json` &
 * `sync-state.json`, and decoded records with `_hlc` timestamps & tombstones.
 */
export function OpfsInspector({
  collections,
  opfsNamespace = 'drive-kv',
  showReloadButton = true,
  renderRecordPreview = defaultPreview,
  className,
}: OpfsInspectorProps) {
  const [files, setFiles] = useState<OpfsFileEntry[]>([]);
  const [deviceMeta, setDeviceMeta] = useState<string>('');
  const [syncMeta, setSyncMeta] = useState<string>('');
  const [dumps, setDumps] = useState<DecodedCollectionDump[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const inspect = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await readOpfsState(collections, opfsNamespace);
      setFiles(result.files);
      setDeviceMeta(result.deviceMeta);
      setSyncMeta(result.syncMeta);
      setDumps(result.dumps);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [collections, opfsNamespace]);

  useEffect(() => {
    let cancelled = false;
    readOpfsState(collections, opfsNamespace)
      .then((result) => {
        if (cancelled) return;
        setFiles(result.files);
        setDeviceMeta(result.deviceMeta);
        setSyncMeta(result.syncMeta);
        setDumps(result.dumps);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [collections, opfsNamespace]);

  const totalCompressed = dumps.reduce((s, d) => s + d.compressedBytes, 0);
  const totalRaw = dumps.reduce((s, d) => s + d.rawJsonBytes, 0);
  const ratio = totalRaw > 0 ? Math.round((1 - totalCompressed / totalRaw) * 100) : 0;

  return (
    <div className={`dkv-root ${className ?? ''}`.trim()}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 16,
          marginBottom: 18,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>
            OPFS &amp; Wire-Format Inspector
          </h2>
          <p style={{ margin: '4px 0 0', color: 'var(--dkv-ink-muted)', fontSize: 13 }}>
            Read-only view of <span className="dkv-mono">opfs://{opfsNamespace}/</span> showing
            gzipped <span className="dkv-mono">head.json.gz</span> snapshots, HLC envelopes, and
            tombstones.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          {showReloadButton && (
            <button type="button" className="dkv-btn" onClick={() => window.location.reload()}>
              <RotateCcwIcon size={14} />
              Reload to Test Cold Start
            </button>
          )}
          <button
            type="button"
            className="dkv-btn dkv-btn-primary"
            onClick={() => void inspect()}
            disabled={loading}
          >
            <RefreshIcon size={14} className={loading ? 'dkv-spin' : undefined} />
            Refresh OPFS
          </button>
        </div>
      </div>

      {error && (
        <div className="dkv-banner dkv-banner-warn" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}

      <div className="dkv-stats-grid">
        <div className="dkv-card">
          <div className="dkv-stat-label">OPFS Files</div>
          <div className="dkv-stat-value">{files.length}</div>
          <div className="dkv-stat-sub dkv-mono">opfs://{opfsNamespace}/</div>
        </div>
        <div className="dkv-card">
          <div className="dkv-stat-label">Gzip Wire Size</div>
          <div className="dkv-stat-value dkv-mono">{formatBytes(totalCompressed)}</div>
          <div className="dkv-stat-sub">Raw JSON: {formatBytes(totalRaw)}</div>
        </div>
        <div className="dkv-card">
          <div className="dkv-stat-label">Compression Savings</div>
          <div className="dkv-stat-value" style={{ color: 'var(--dkv-emerald)' }}>
            {ratio}%
          </div>
          <div className="dkv-stat-sub">Native CompressionStream(&apos;gzip&apos;)</div>
        </div>
      </div>

      <div className="dkv-split" style={{ marginBottom: 18 }}>
        <div className="dkv-card">
          <h3
            style={{
              margin: '0 0 10px',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 15,
            }}
          >
            <HardDriveIcon size={15} />
            OPFS Directory Tree
          </h3>
          {files.length === 0 ? (
            <div style={{ color: 'var(--dkv-ink-faint)', fontSize: 13 }}>No files written yet.</div>
          ) : (
            <div className="dkv-table-wrap">
              <table className="dkv-table">
                <thead>
                  <tr>
                    <th>Path</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody>
                  {files.map((f) => (
                    <tr key={f.path}>
                      <td className="dkv-mono">{f.path}</td>
                      <td className="dkv-mono">{formatBytes(f.sizeBytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="dkv-card">
          <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Metadata Files</h3>
          <div
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--dkv-ink-muted)',
              marginBottom: 4,
            }}
          >
            meta/device.json
          </div>
          <pre className="dkv-code" style={{ marginBottom: 12 }}>
            {deviceMeta}
          </pre>
          <div
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--dkv-ink-muted)',
              marginBottom: 4,
            }}
          >
            meta/sync-state.json
          </div>
          <pre className="dkv-code">{syncMeta}</pre>
        </div>
      </div>

      {dumps.map((dump) => (
        <div key={dump.name} className="dkv-card" style={{ marginBottom: 16 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div>
              <h3
                style={{
                  margin: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 15.5,
                }}
              >
                <ArchiveIcon size={16} style={{ color: 'var(--dkv-accent)' }} />
                collections/{dump.name}/head.json.gz
              </h3>
              <div
                className="dkv-mono"
                style={{ fontSize: 11.5, color: 'var(--dkv-ink-faint)', marginTop: 2 }}
              >
                headHlc: {dump.hlc} · schemaRev: {dump.schemaRev} ·{' '}
                {formatBytes(dump.compressedBytes)} gzip ({formatBytes(dump.rawJsonBytes)} raw)
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <span className="dkv-pill dkv-pill-emerald">
                {dump.records.filter((r) => !r._deleted).length} live
              </span>
              <span className="dkv-pill dkv-pill-rose">
                {dump.records.filter((r) => r._deleted).length} tombstones
              </span>
            </div>
          </div>

          <div className="dkv-table-wrap">
            <table className="dkv-table">
              <thead>
                <tr>
                  <th>Record ID</th>
                  <th>State</th>
                  <th>_hlc (Wall / Counter / Device)</th>
                  <th>Payload Preview</th>
                </tr>
              </thead>
              <tbody>
                {dump.records.map((rec) => {
                  const parsed = parseHlc(rec._hlc);
                  return (
                    <tr key={rec.id} className={rec._deleted ? 'dkv-tombstone-row' : undefined}>
                      <td className="dkv-mono" style={{ fontWeight: 600 }}>
                        {rec.id}
                      </td>
                      <td>
                        {rec._deleted ? (
                          <span className="dkv-pill dkv-pill-rose">TOMBSTONE</span>
                        ) : (
                          <span className="dkv-pill dkv-pill-emerald">LIVE</span>
                        )}
                      </td>
                      <td className="dkv-mono" style={{ fontSize: 11.5 }}>
                        <div>{rec._hlc}</div>
                        <div style={{ color: 'var(--dkv-ink-faint)' }}>
                          {new Date(parsed.wallMs).toISOString()} · c={parsed.counter} ·{' '}
                          {parsed.deviceId}
                        </div>
                      </td>
                      <td className="dkv-mono" style={{ fontSize: 11.5, maxWidth: 360 }}>
                        {renderRecordPreview(rec)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
