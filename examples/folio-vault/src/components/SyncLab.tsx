import { useState } from 'react';
import {
  CheckCircle2,
  GitMerge,
  Laptop,
  Play,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { z } from 'zod';
import {
  compareHlc,
  decodeSnapshot,
  defineCollection,
  encodeSnapshot,
  HybridLogicalClock,
  materializeLiveRecords,
  mergeSnapshotRecords,
  parseHlc,
  pruneExpiredTombstones,
  type StoredRecord,
} from 'drive-kv';

interface SimBook {
  id: string;
  title: string;
  status: 'reading' | 'finished';
  pagesRead: number;
}

interface MergeResultView {
  merged: StoredRecord<SimBook>[];
  live: SimBook[];
  remoteApplied: number;
  prunedTombstones: number;
  maxObservedHlc: string | null;
}

interface SchemaRoundTripResult {
  v2Bytes: number;
  v2RawBytes: number;
  v1ReencodedBytes: number;
  preservedNestedField: unknown;
  preservedArrayExtra: unknown;
  v1DecodedJson: string;
  v2AfterV1Json: string;
  allPreserved: boolean;
}

function createInitialSimState() {
  const baseMs = Date.now() - 60_000;
  const clockA = new HybridLogicalClock('dev_laptop');
  const clockB = new HybridLogicalClock('dev_phone');

  const hlc1 = clockA.now(baseMs);
  const hlc2 = clockA.now(baseMs + 100);
  const hlc3 = clockA.now(baseMs + 200);

  // Sync clockB with initial state
  clockB.receive(hlc3, baseMs + 200);

  const shared: StoredRecord<SimBook>[] = [
    { id: 'dune', title: 'Dune', status: 'reading', pagesRead: 120, _hlc: hlc1 },
    { id: 'ddia', title: 'DDIA', status: 'reading', pagesRead: 300, _hlc: hlc2 },
    { id: 'sicp', title: 'SICP', status: 'reading', pagesRead: 45, _hlc: hlc3 },
  ];

  const mapA = new Map(shared.map((r) => [r.id, { ...r }]));
  const mapB = new Map(shared.map((r) => [r.id, { ...r }]));

  return { clockA, clockB, mapA, mapB };
}

export function SyncLab() {
  // --- Lab 1: Multi-Device HLC & LWW Merge Simulator ---
  const [sim, setSim] = useState(() => createInitialSimState());
  const [phoneSkewMs, setPhoneSkewMs] = useState(500);
  const [retentionDays, setRetentionDays] = useState(30);
  const [mergeView, setMergeView] = useState<MergeResultView | null>(null);
  const [eventLog, setEventLog] = useState<string[]>([
    'Initialized Laptop (dev_laptop) and Phone (dev_phone) from a common snapshot.',
  ]);

  const appendLog = (line: string) => {
    setEventLog((prev) => [line, ...prev].slice(0, 12));
  };

  const mutateDevice = (
    device: 'A' | 'B',
    action: 'edit-dune' | 'delete-sicp' | 'add-new' | 'old-tombstone',
  ) => {
    setSim((prev) => {
      const nextA = new Map(prev.mapA);
      const nextB = new Map(prev.mapB);
      const clock = device === 'A' ? prev.clockA : prev.clockB;
      const targetMap = device === 'A' ? nextA : nextB;
      const label = device === 'A' ? 'Laptop' : 'Phone';
      const wallMs = Date.now() + (device === 'B' ? phoneSkewMs : 0);

      if (action === 'edit-dune') {
        const current = targetMap.get('dune');
        const nextPages = (current?.pagesRead ?? 120) + (device === 'A' ? 25 : 40);
        const hlc = clock.now(wallMs);
        targetMap.set('dune', {
          id: 'dune',
          title: device === 'A' ? 'Dune (Laptop edit)' : 'Dune (Phone edit)',
          status: nextPages >= 600 ? 'finished' : 'reading',
          pagesRead: nextPages,
          _hlc: hlc,
        });
        appendLog(`${label} patched #dune -> p.${nextPages} @ ${hlc}`);
      } else if (action === 'delete-sicp') {
        const existing = targetMap.get('sicp');
        const hlc = clock.now(wallMs);
        targetMap.set('sicp', {
          ...(existing ?? { id: 'sicp', title: 'SICP', status: 'reading', pagesRead: 0 }),
          id: 'sicp',
          _hlc: hlc,
          _deleted: true,
        });
        appendLog(`${label} deleted #sicp (tombstone) @ ${hlc}`);
      } else if (action === 'add-new') {
        const id = device === 'A' ? 'paxos' : 'raft';
        const hlc = clock.now(wallMs);
        targetMap.set(id, {
          id,
          title:
            device === 'A'
              ? 'Paxos Made Simple'
              : 'In Search of an Understandable Consensus Algorithm',
          status: 'reading',
          pagesRead: 10,
          _hlc: hlc,
        });
        appendLog(`${label} put #${id} @ ${hlc}`);
      } else if (action === 'old-tombstone') {
        // Inject a tombstone backdated 45 days to demonstrate pruneExpiredTombstones
        const expiredWall = Date.now() - 45 * 24 * 60 * 60 * 1000;
        const oldClock = new HybridLogicalClock(clock.deviceId);
        const hlc = oldClock.now(expiredWall);
        targetMap.set('legacy-note', {
          id: 'legacy-note',
          title: 'Expired Deleted Record (45d ago)',
          status: 'reading',
          pagesRead: 0,
          _hlc: hlc,
          _deleted: true,
        });
        appendLog(`${label} injected 45-day-old tombstone #legacy-note @ ${hlc}`);
      }

      return { ...prev, mapA: nextA, mapB: nextB };
    });
  };

  const runMerge = () => {
    const outcome = mergeSnapshotRecords(sim.mapA, [Array.from(sim.mapB.values())]);
    const pruned = pruneExpiredTombstones(outcome.records, retentionDays);
    const live = materializeLiveRecords(pruned.records);

    if (outcome.maxObservedHlc) {
      sim.clockA.receive(outcome.maxObservedHlc);
      sim.clockB.receive(outcome.maxObservedHlc);
    }

    const sortedMerged = Array.from(pruned.records.values()).sort((a, b) =>
      compareHlc(b._hlc, a._hlc),
    );

    setMergeView({
      merged: sortedMerged,
      live,
      remoteApplied: outcome.remoteRecordsApplied,
      prunedTombstones: pruned.prunedCount,
      maxObservedHlc: outcome.maxObservedHlc,
    });

    // Update both devices to converged state
    setSim((prev) => ({
      ...prev,
      mapA: new Map(pruned.records),
      mapB: new Map(pruned.records),
    }));

    appendLog(
      `Merged Laptop + Phone: ${outcome.remoteRecordsApplied} remote winner(s), ${pruned.prunedCount} expired tombstone(s) pruned.`,
    );
  };

  const resetSim = () => {
    setSim(createInitialSimState());
    setMergeView(null);
    setEventLog(['Reset simulation to shared baseline snapshot.']);
  };

  // --- Lab 2: Forward-Compatible Deep-Passthrough Schema Evolution & Gzip Codec ---
  const [schemaResult, setSchemaResult] = useState<SchemaRoundTripResult | null>(null);

  const runSchemaEvolutionTest = async () => {
    // Older v1 client schema (doesn't know about `aiSummary`, `metrics.streakDays`, or `highlights[].confidence`)
    const V1Book = defineCollection({
      name: 'books-lab',
      schemaRev: 1,
      schema: z.object({
        title: z.string(),
        metrics: z.object({
          pagesRead: z.number(),
        }),
        highlights: z.array(
          z.object({
            quote: z.string(),
          }),
        ),
      }),
    });

    // Newer v2 client schema with additive top-level, nested-object, and nested-array fields
    const V2Book = defineCollection({
      name: 'books-lab',
      schemaRev: 2,
      schema: z.object({
        title: z.string(),
        aiSummary: z.string().optional(),
        metrics: z.object({
          pagesRead: z.number(),
          streakDays: z.number().default(0),
        }),
        highlights: z.array(
          z.object({
            quote: z.string(),
            confidence: z.number().default(1),
          }),
        ),
      }),
    });

    const clock = new HybridLogicalClock('dev_v2_client');
    const hlc = clock.now();

    const v2Record: StoredRecord<z.infer<typeof V2Book.schema>> = {
      id: 'dune-1965',
      _hlc: hlc,
      title: 'Dune',
      aiSummary: 'Generated by v2 PWA client — unknown to v1!',
      metrics: {
        pagesRead: 340,
        streakDays: 14,
      },
      highlights: [
        { quote: 'Fear is the mind-killer.', confidence: 0.99 },
        { quote: 'The sleeper must awaken.', confidence: 0.94 },
      ],
    };

    // 1. v2 client encodes snapshot to gzip
    const v2Gzip = await encodeSnapshot(V2Book, { hlc }, [v2Record]);
    const v2RawBytes = new TextEncoder().encode(JSON.stringify(v2Record)).byteLength;

    // 2. Older v1 client decodes it, modifies `title`, and re-encodes to gzip
    const v1Decoded = await decodeSnapshot<Record<string, unknown>>(V1Book, v2Gzip);
    const v1Modified = {
      ...v1Decoded.records[0]!,
      title: 'Dune (Edited by v1 Client)',
      _hlc: clock.now(),
    };
    const v1Reencoded = await encodeSnapshot(V1Book, { hlc: v1Modified._hlc }, [v1Modified]);

    // 3. v2 client decodes the snapshot written by v1 — verifying zero stripped fields!
    const v2AfterV1 = await decodeSnapshot<z.infer<typeof V2Book.schema>>(V2Book, v1Reencoded);
    const rec = v2AfterV1.records[0]!;

    const allPreserved =
      rec.aiSummary === 'Generated by v2 PWA client — unknown to v1!' &&
      rec.metrics.streakDays === 14 &&
      rec.highlights[0]?.confidence === 0.99;

    setSchemaResult({
      v2Bytes: v2Gzip.byteLength,
      v2RawBytes,
      v1ReencodedBytes: v1Reencoded.byteLength,
      preservedNestedField: rec.metrics.streakDays,
      preservedArrayExtra: rec.highlights[0]?.confidence,
      v1DecodedJson: JSON.stringify(v1Decoded.records[0], null, 2),
      v2AfterV1Json: JSON.stringify(rec, null, 2),
      allPreserved,
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Lab 1 */}
      <section className="card card-padded">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <h1 className="section-title" style={{ fontSize: 28 }}>
              1. Multi-Device HLC &amp; Conflict Resolution Lab
            </h1>
            <p className="section-desc">
              Uses real <span className="mono">HybridLogicalClock</span>,{' '}
              <span className="mono">mergeSnapshotRecords</span>,{' '}
              <span className="mono">pruneExpiredTombstones</span>, and{' '}
              <span className="mono">materializeLiveRecords</span> exports. Edit both devices
              offline, adjust clock skew, then reconcile!
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={resetSim}>
              Reset
            </button>
            <button type="button" className="btn btn-primary" onClick={runMerge}>
              <GitMerge size={15} />
              Reconcile Snapshots
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 20,
            flexWrap: 'wrap',
            padding: '10px 14px',
            background: 'var(--bg)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            marginBottom: 16,
            alignItems: 'center',
          }}
        >
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <span>Phone Clock Skew:</span>
            <input
              type="range"
              min={-5000}
              max={5000}
              step={250}
              value={phoneSkewMs}
              onChange={(e) => setPhoneSkewMs(Number(e.target.value))}
              style={{ accentColor: 'var(--accent)' }}
            />
            <span className="mono" style={{ minWidth: 74 }}>
              {phoneSkewMs >= 0 ? `+${phoneSkewMs}ms` : `${phoneSkewMs}ms`}
            </span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span>Tombstone Retention:</span>
            <input
              type="number"
              min={1}
              max={365}
              className="input mono"
              style={{ width: 72, padding: '4px 8px' }}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Math.max(1, Number(e.target.value) || 30))}
            />
            <span>days</span>
          </label>
        </div>

        <div className="lab-split" style={{ marginBottom: 16 }}>
          {/* Device A */}
          <div className="card card-padded" style={{ background: 'var(--bg)' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 10,
              }}
            >
              <strong style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Laptop size={15} /> Device A (<span className="mono">dev_laptop</span>)
              </strong>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                {sim.mapA.size} records
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => mutateDevice('A', 'edit-dune')}
              >
                Patch #dune (+25p)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => mutateDevice('A', 'add-new')}
              >
                Put #paxos
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => mutateDevice('A', 'delete-sicp')}
              >
                <Trash2 size={12} /> Delete #sicp
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => mutateDevice('A', 'old-tombstone')}
              >
                Inject 45d Tombstone
              </button>
            </div>

            <div className="table-wrap" style={{ background: '#fff' }}>
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Title / Pages</th>
                    <th>_hlc</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(sim.mapA.values()).map((r) => (
                    <tr key={r.id} className={r._deleted ? 'tombstone-row' : undefined}>
                      <td className="mono">{r.id}</td>
                      <td>{r._deleted ? 'TOMBSTONE' : `${r.title} (p.${r.pagesRead})`}</td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {parseHlc(r._hlc).wallMs.toString().slice(-6)}-c{parseHlc(r._hlc).counter}-
                        {parseHlc(r._hlc).deviceId}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Device B */}
          <div className="card card-padded" style={{ background: 'var(--bg)' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 10,
              }}
            >
              <strong style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Smartphone size={15} /> Device B (<span className="mono">dev_phone</span>)
              </strong>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                {sim.mapB.size} records
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => mutateDevice('B', 'edit-dune')}
              >
                Patch #dune (+40p)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => mutateDevice('B', 'add-new')}
              >
                Put #raft
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => mutateDevice('B', 'delete-sicp')}
              >
                <Trash2 size={12} /> Delete #sicp
              </button>
            </div>

            <div className="table-wrap" style={{ background: '#fff' }}>
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Title / Pages</th>
                    <th>_hlc</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from(sim.mapB.values()).map((r) => (
                    <tr key={r.id} className={r._deleted ? 'tombstone-row' : undefined}>
                      <td className="mono">{r.id}</td>
                      <td>{r._deleted ? 'TOMBSTONE' : `${r.title} (p.${r.pagesRead})`}</td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {parseHlc(r._hlc).wallMs.toString().slice(-6)}-c{parseHlc(r._hlc).counter}-
                        {parseHlc(r._hlc).deviceId}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {mergeView && (
          <div className="banner-ok" style={{ marginBottom: 14 }}>
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Converged!</strong> Applied {mergeView.remoteApplied} remote LWW winner(s),
              pruned {mergeView.prunedTombstones} expired tombstone(s), and materialized{' '}
              {mergeView.live.length} clean live record(s) (with internal{' '}
              <span className="mono">_hlc</span> / <span className="mono">_deleted</span> stripped).
            </div>
          </div>
        )}

        <div>
          <div
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 6 }}
          >
            HLC Event Log
          </div>
          <pre className="code-block" style={{ maxHeight: 160 }}>
            {eventLog.join('\n')}
          </pre>
        </div>
      </section>

      {/* Lab 2 */}
      <section className="card card-padded">
        <div className="section-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="section-title" style={{ fontSize: 28 }}>
              2. Forward-Compatible Schema Evolution &amp; Gzip Codec
            </h2>
            <p className="section-desc">
              Proves <span className="mono">makeDeepPassthrough()</span> +{' '}
              <span className="mono">encodeSnapshot()</span> /{' '}
              <span className="mono">decodeSnapshot()</span>: a v2 client writes new top-level,
              nested object, and nested array fields; an older v1 client edits and re-saves the
              gzipped snapshot without losing a single unknown field.
            </p>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void runSchemaEvolutionTest()}
          >
            <Play size={14} />
            Run v2 → v1 → v2 Round-Trip
          </button>
        </div>

        {schemaResult ? (
          <div>
            <div
              className={schemaResult.allPreserved ? 'banner-ok' : 'banner-warn'}
              style={{ marginBottom: 14 }}
            >
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>
                  {schemaResult.allPreserved
                    ? 'PASS: Zero data loss across schema versions!'
                    : 'FAIL: Unknown fields were stripped.'}
                </strong>{' '}
                v2 gzipped snapshot: <span className="mono">{schemaResult.v2Bytes} B</span> (vs{' '}
                <span className="mono">{schemaResult.v2RawBytes} B</span> raw record) · v1
                re-encoded: <span className="mono">{schemaResult.v1ReencodedBytes} B</span> ·
                preserved{' '}
                <span className="mono">
                  metrics.streakDays={String(schemaResult.preservedNestedField)}
                </span>{' '}
                and{' '}
                <span className="mono">
                  highlights[0].confidence={String(schemaResult.preservedArrayExtra)}
                </span>
                .
              </div>
            </div>

            <div className="lab-split">
              <div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--ink-muted)',
                    marginBottom: 6,
                  }}
                >
                  Decoded by Older v1 Client (unknown nested fields preserved)
                </div>
                <pre className="code-block">{schemaResult.v1DecodedJson}</pre>
              </div>
              <div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--ink-muted)',
                    marginBottom: 6,
                  }}
                >
                  Re-decoded by v2 Client after v1 Edit &amp; Re-encode
                </div>
                <pre className="code-block">{schemaResult.v2AfterV1Json}</pre>
              </div>
            </div>
          </div>
        ) : (
          <div className="empty-state" style={{ padding: '26px 20px' }}>
            Click <strong>Run v2 → v1 → v2 Round-Trip</strong> to test live{' '}
            <span className="mono">CompressionStream(&apos;gzip&apos;)</span> encoding and recursive
            Zod passthrough.
          </div>
        )}
      </section>
    </div>
  );
}
