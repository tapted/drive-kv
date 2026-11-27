import { z } from 'zod';
import type { CollectionDef } from '../types.js';

/**
 * Envelope schema automatically merged onto every collection record.
 */
export const RecordEnvelopeSchema = z.object({
  id: z.string().min(1),
  _hlc: z.string().min(1),
  _deleted: z.boolean().optional(),
});

/**
 * Discriminated union schema for large binary attachments (such as PDFs).
 * Apps can embed this directly inside their collection schemas.
 */
export const FileRefSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('appdata'),
    fileId: z.string().min(1),
    name: z.string().min(1),
    mimeType: z.string().min(1),
    sizeBytes: z.number().nonnegative(),
    sha256: z.string().optional(),
  }),
  z.object({
    source: z.literal('external'),
    fileId: z.string().min(1),
    name: z.string().min(1),
    mimeType: z.string().min(1),
    webViewLink: z.string().url(),
  }),
]);

/**
 * Recursively transforms every `z.object(...)` inside a Zod schema tree to use
 * `.passthrough()`. This prevents an older PWA client from silently stripping
 * unknown nested fields written by a newer PWA client when re-serializing snapshots.
 */
export function makeDeepPassthrough<T extends z.ZodTypeAny>(schema: T): T {
  if (schema instanceof z.ZodObject) {
    const mappedShape: Record<string, z.ZodTypeAny> = {};
    for (const [key, child] of Object.entries(schema.shape)) {
      mappedShape[key] = makeDeepPassthrough(child as z.ZodTypeAny);
    }
    return z.looseObject(mappedShape) as unknown as T;
  }

  if (schema instanceof z.ZodArray) {
    return z.array(makeDeepPassthrough(schema.element as z.ZodTypeAny)) as unknown as T;
  }

  if (schema instanceof z.ZodOptional) {
    return makeDeepPassthrough(schema.unwrap() as z.ZodTypeAny).optional() as unknown as T;
  }

  if (schema instanceof z.ZodNullable) {
    return makeDeepPassthrough(schema.unwrap() as z.ZodTypeAny).nullable() as unknown as T;
  }

  if (schema instanceof z.ZodDefault) {
    const inner = makeDeepPassthrough(schema.unwrap() as z.ZodTypeAny);
    return inner.default(() => schema.def.defaultValue) as unknown as T;
  }

  if (schema instanceof z.ZodRecord) {
    return z.record(
      schema.keyType,
      makeDeepPassthrough(schema.valueType as z.ZodTypeAny),
    ) as unknown as T;
  }

  if (schema instanceof z.ZodDiscriminatedUnion) {
    const options = (schema.options as z.ZodObject<z.ZodRawShape>[]).map((opt) =>
      makeDeepPassthrough(opt),
    );
      return z.discriminatedUnion(
        schema.def.discriminator,
        options as [z.ZodObject<z.ZodRawShape>, ...z.ZodObject<z.ZodRawShape>[]],
      ) as unknown as T;
    }

  if (schema instanceof z.ZodUnion) {
      const options = (schema.options as z.ZodTypeAny[]).map((opt) =>
        makeDeepPassthrough(opt),
      );
      return z.union(options as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]) as unknown as T;
    }

    return schema;
  }

  export interface DefineCollectionOptions<TShape extends z.ZodRawShape> {
    /** Logical collection name mapped to Drive `appProperties.collection`. */
    name: string;
    /** Zod object schema describing user fields on each record. */
    schema: z.ZodObject<TShape>;
    /** How long deleted record tombstones are kept before GC prunes them. Default: 30 days. */
    tombstoneRetentionDays?: number;
    /** Optional additive schema revision counter. Default: 1. */
    schemaRev?: number;
  }

  /**
   * Registers a typed collection definition with recursive forward-compatible
   * passthrough validation and automatic LWW envelope injection.
   */
  export function defineCollection<TShape extends z.ZodRawShape>(
    options: DefineCollectionOptions<TShape>,
  ): CollectionDef<TShape> {
    if (!/^[a-zA-Z0-9_-]+$/.test(options.name)) {
      throw new Error(
        `Invalid collection name "${options.name}". Use only alphanumeric characters, hyphens, and underscores.`,
      );
    }

    const combined = z.object({
      ...options.schema.shape,
      ...RecordEnvelopeSchema.shape,
    });

    const storedSchema = makeDeepPassthrough(combined);

    return {
      name: options.name,
      schema: options.schema,
      storedSchema,
      tombstoneRetentionDays: options.tombstoneRetentionDays ?? 30,
      schemaRev: options.schemaRev ?? 1,
    };
  }
