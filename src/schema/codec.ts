import { z } from 'zod';
import type { CollectionDef, StoredRecord } from '../types.js';

export interface SnapshotEnvelope<T> {
  format: 'drive-kv-snapshot';
  version: 1;
  collection: string;
  schemaRev: number;
  hlc: string;
  createdAt: string;
  records: StoredRecord<T>[];
}

const SnapshotHeaderSchema = z.object({
  format: z.literal('drive-kv-snapshot'),
  version: z.literal(1),
  collection: z.string(),
  schemaRev: z.number(),
  hlc: z.string(),
  createdAt: z.string(),
  records: z.array(z.unknown()),
});

/**
 * Validates records through the collection's deep-passthrough Zod schema,
 * serializes to JSON, and compresses with native `CompressionStream('gzip')`.
 */
export async function encodeSnapshot<T>(
  def: CollectionDef<z.ZodRawShape>,
  meta: { hlc: string; createdAt?: string },
  records: Iterable<StoredRecord<T>>,
): Promise<Uint8Array> {
  const validatedRecords: StoredRecord<T>[] = [];
  for (const record of records) {
    validatedRecords.push(def.storedSchema.parse(record) as StoredRecord<T>);
  }

  const payload: SnapshotEnvelope<T> = {
    format: 'drive-kv-snapshot',
    version: 1,
    collection: def.name,
    schemaRev: def.schemaRev,
    hlc: meta.hlc,
    createdAt: meta.createdAt ?? new Date().toISOString(),
    records: validatedRecords,
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  const stream = new Blob([jsonBytes])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));

  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Decompresses gzipped snapshot bytes, parses JSON, and validates every record
 * with `.default()` population and deep `.passthrough()` preservation.
 */
export async function decodeSnapshot<T>(
  def: CollectionDef<z.ZodRawShape>,
  bytes: Uint8Array,
): Promise<SnapshotEnvelope<T>> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));

  const text = await new Response(stream).text();
  const parsedJson: unknown = JSON.parse(text);
  const header = SnapshotHeaderSchema.parse(parsedJson);

  if (header.collection !== def.name) {
    throw new Error(
      `Snapshot collection mismatch: expected "${def.name}", got "${header.collection}"`,
    );
  }

  const records = header.records.map(
    (item) => def.storedSchema.parse(item) as StoredRecord<T>,
  );

  return {
    format: 'drive-kv-snapshot',
    version: 1,
    collection: header.collection,
    schemaRev: header.schemaRev,
    hlc: header.hlc,
    createdAt: header.createdAt,
    records,
  };
}
