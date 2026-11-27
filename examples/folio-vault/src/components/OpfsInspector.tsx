import { useCallback, useEffect, useState } from 'react';
import { FileArchive, HardDrive, RefreshCw, RotateCcw } from 'lucide-react';
import { decodeSnapshot, parseHlc, type StoredRecord } from 'drive-kv';
import { ALL_COLLECTIONS } from '../schema';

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

interface OpfsInspectorProps {
  opfsNamespace: string;
}

async function walkDirectory(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  out: OpfsFileEntry[],
): Promise<void> {
  // TypeScript's DOM lib may not type entries() on FileSystemDirectoryHandle in all configs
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

export function OpfsInspector({ opfsNamespace }: OpfsInspectorProps) {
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
      const opfsRoot = await navigator.storage.getDirectory();
      const nsDir = await opfsRoot.getDirectoryHandle(opfsNamespace, { create: true });

      const foundFiles: OpfsFileEntry[] = [];
      await walkDirectory(nsDir, '', foundFiles);
      foundFiles.sort((a, b) => a.path.localeCompare(b.path));
      setFiles(foundFiles);

      const deviceBytes = await readOpfsFile(nsDir, ['meta', 'device.json']);
      setDeviceMeta(deviceBytes ? new TextDecoder().decode(deviceBytes) : '(not created yet)');

      const syncBytes = await readOpfsFile(nsDir, ['meta', 'sync-state.json']);
      setSyncMeta(
        syncBytes
          ? JSON.stringify(JSON.parse(new TextDecoder().decode(syncBytes)), null, 2)
          : '(no sync state written yet)',
      );

      const nextDumps: DecodedCollectionDump[] = [];
      for (const def of ALL_COLLECTIONS) {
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
      setDumps(nextDumps);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [opfsNamespace]);

  useEffect(() => {
    void inspect();
  }, [inspect]);

  const totalCompressed = dumps.reduce((s, d) => s + d.compressedBytes, 0);
  const totalRaw = dumps.reduce((s, d) => s + d.rawJsonBytes, 0);
  const ratio = totalRaw > 0 ? Math.round((1 - totalCompressed / totalRaw) * 100) : 0;

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">OPFS &amp; Wire-Format Inspector</h1>
          <p className="section-desc">
            Direct read-only view of <span className="mono">opfs://{opfsNamespace}/</span> showing
            gzipped <span className="mono">head.json.gz</span> snapshots, HLC envelopes, and
            deletion tombstones.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            <RotateCcw size={14} />
            Reload to Test Cold Start
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void inspect()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            Refresh OPFS
          </button>
        </div>
      </div>

      {error && (
        <div className="banner-warn" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}

      <div className="stats-grid">
        <div className="card stat-card">
          <div className="stat-label">OPFS Files</div>
          <div className="stat-value">{files.length}</div>
          <div className="stat-sub mono">opfs://{opfsNamespace}/</div>
        </div>
        <div className="card stat-card">
          <div className="stat-label">Gzip Wire Size</div>
          <div className="stat-value mono">{formatBytes(totalCompressed)}</div>
          <div className="stat-sub">Raw JSON: {formatBytes(totalRaw)}</div>
        </div>
        <div className="card stat-card">
          <div className="stat-label">Compression Savings</div>
          <div className="stat-value" style={{ color: 'var(--emerald)' }}>
            {ratio}%
          </div>
          <div className="stat-sub">Native CompressionStream(&apos;gzip&apos;)</div>
        </div>
      </div>

      <div className="lab-split" style={{ marginBottom: 20 }}>
        <div className="card card-padded">
          <h3
            style={{
              margin: '0 0 10px',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 15,
            }}
          >
            <HardDrive size={15} />
            OPFS Directory Tree
          </h3>
          {files.length === 0 ? (
            <div style={{ color: 'var(--ink-faint)', fontSize: 13 }}>No files written yet.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Path</th>
                    <th>Size</th>
                  </tr>
                </thead>
                <tbody>
                  {files.map((f) => (
                    <tr key={f.path}>
                      <td className="mono">{f.path}</td>
                      <td className="mono">{formatBytes(f.sizeBytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card card-padded">
          <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Metadata Files</h3>
          <div
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 4 }}
          >
            meta/device.json
          </div>
          <pre className="code-block" style={{ marginBottom: 12 }}>
            {deviceMeta}
          </pre>
          <div
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 4 }}
          >
            meta/sync-state.json
          </div>
          <pre className="code-block">{syncMeta}</pre>
        </div>
      </div>

      {dumps.map((dump) => (
        <div key={dump.name} className="card card-padded" style={{ marginBottom: 16 }}>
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
                style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, fontSize: 16 }}
              >
                <FileArchive size={16} style={{ color: 'var(--accent)' }} />
                collections/{dump.name}/head.json.gz
              </h3>
              <div
                className="mono"
                style={{ fontSize: 11.5, color: 'var(--ink-faint)', marginTop: 2 }}
              >
                headHlc: {dump.hlc} · schemaRev: {dump.schemaRev} ·{' '}
                {formatBytes(dump.compressedBytes)} gzip ({formatBytes(dump.rawJsonBytes)} raw)
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <span className="pill pill-emerald">
                {dump.records.filter((r) => !r._deleted).length} live
              </span>
              <span className="pill pill-rose">
                {dump.records.filter((r) => r._deleted).length} tombstones
              </span>
            </div>
          </div>

          <div className="table-wrap">
            <table>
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
                    <tr key={rec.id} className={rec._deleted ? 'tombstone-row' : undefined}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {rec.id}
                      </td>
                      <td>
                        {rec._deleted ? (
                          <span className="pill pill-rose">TOMBSTONE</span>
                        ) : (
                          <span className="pill pill-emerald">LIVE</span>
                        )}
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        <div>{rec._hlc}</div>
                        <div style={{ color: 'var(--ink-faint)' }}>
                          {new Date(parsed.wallMs).toISOString()} · c={parsed.counter} ·{' '}
                          {parsed.deviceId}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11.5, maxWidth: 360 }}>
                        {String(rec.title ?? JSON.stringify(rec).slice(0, 90))}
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
