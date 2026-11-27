import { z } from 'zod';
import {
  defineCollection,
  FileRefSchema,
  type BatchOp,
  type InferRecord,
} from 'drive-kv';

export const ReadingProgressSchema = z.object({
  currentPage: z.number().int().min(0).default(0),
  totalPages: z.number().int().min(1).default(100),
});

export const LibraryItemSchema = z.object({
  title: z.string().min(1),
  author: z.string().min(1),
  kind: z.enum(['book', 'paper', 'article', 'manual']).default('paper'),
  status: z.enum(['inbox', 'reading', 'finished']).default('inbox'),
  rating: z.number().int().min(0).max(5).default(0),
  tags: z.array(z.string()).default([]),
  summary: z.string().default(''),
  progress: ReadingProgressSchema.default({ currentPage: 0, totalPages: 100 }),
  attachment: FileRefSchema.optional(),
  createdAt: z.string(),
});

export const LibraryItems = defineCollection({
  name: 'library',
  schema: LibraryItemSchema,
  tombstoneRetentionDays: 30,
  schemaRev: 1,
});

export const ResearchNoteSchema = z.object({
  itemId: z.string().optional(),
  title: z.string().min(1),
  body: z.string().default(''),
  accent: z.enum(['amber', 'emerald', 'sky', 'rose', 'slate']).default('amber'),
  pinned: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  updatedAt: z.string(),
});

export const ResearchNotes = defineCollection({
  name: 'notes',
  schema: ResearchNoteSchema,
  tombstoneRetentionDays: 14,
  schemaRev: 1,
});

export type LibraryItem = InferRecord<typeof LibraryItems>;
export type ResearchNote = InferRecord<typeof ResearchNotes>;

export const ALL_COLLECTIONS = [LibraryItems, ResearchNotes] as const;

export function buildSeedLibraryOps(): BatchOp<LibraryItem>[] {
  const now = new Date().toISOString();
  return [
    {
      type: 'put',
      id: 'paper-hlc-2014',
      value: {
        title: 'Logical Physical Clocks and Consistent Snapshots in Globally Distributed Databases',
        author: 'Sandeep Kulkarni, Murat Demirbas et al.',
        kind: 'paper',
        status: 'finished',
        rating: 5,
        tags: ['distributed-systems', 'hlc', 'sync'],
        summary:
          'Introduces Hybrid Logical Clocks (HLC), combining physical wall time with logical counters to capture causality with bounded drift—the exact algorithm powering drive-kv.',
        progress: { currentPage: 16, totalPages: 16 },
        createdAt: now,
      },
    },
    {
      type: 'put',
      id: 'book-ddia-2017',
      value: {
        title: 'Designing Data-Intensive Applications',
        author: 'Martin Kleppmann',
        kind: 'book',
        status: 'reading',
        rating: 5,
        tags: ['databases', 'replication', 'crdt'],
        summary:
          'Chapter 5 & 9 cover multi-leader replication, LWW conflict resolution, tombstones, and causal ordering across offline-capable clients.',
        progress: { currentPage: 342, totalPages: 611 },
        createdAt: now,
      },
    },
    {
      type: 'put',
      id: 'article-local-first-2019',
      value: {
        title: 'Local-First Software: You Own Your Data, in spite of the Cloud',
        author: 'Ink & Switch',
        kind: 'article',
        status: 'finished',
        rating: 5,
        tags: ['local-first', 'pwa', 'offline'],
        summary:
          'The seven ideals of local-first apps: instant startup from local storage, multi-device sync, offline resilience, and long-term user data ownership.',
        progress: { currentPage: 28, totalPages: 28 },
        createdAt: now,
      },
    },
    {
      type: 'put',
      id: 'book-dune-1965',
      value: {
        title: 'Dune',
        author: 'Frank Herbert',
        kind: 'book',
        status: 'reading',
        rating: 4,
        tags: ['sci-fi', 'classic'],
        summary:
          'Arrakis, desert ecology, and political intrigue. A nod to the drive-kv README quickstart example.',
        progress: { currentPage: 215, totalPages: 688 },
        createdAt: now,
      },
    },
    {
      type: 'put',
      id: 'manual-opfs-spec',
      value: {
        title: 'WHATWG File System Standard (Origin Private File System)',
        author: 'WHATWG Contributors',
        kind: 'manual',
        status: 'inbox',
        rating: 0,
        tags: ['opfs', 'browser-apis', 'storage'],
        summary:
          'Reference for navigator.storage.getDirectory(), FileSystemWritableFileStream, and crash-safe atomic .tmp + rename persistence.',
        progress: { currentPage: 4, totalPages: 42 },
        createdAt: now,
      },
    },
  ];
}

export function buildSeedNoteOps(): BatchOp<ResearchNote>[] {
  const now = new Date().toISOString();
  return [
    {
      type: 'put',
      id: 'note-hlc-format',
      value: {
        itemId: 'paper-hlc-2014',
        title: 'Why fixed-width HLC strings sort lexicographically',
        body: 'drive-kv encodes HLCs as <15-digit-wallMs>-<4-hex-counter>-<deviceId>. Standard ASCII string comparison yields a deterministic total order across offline devices without needing a central coordinator.',
        accent: 'emerald',
        pinned: true,
        tags: ['hlc', 'internals'],
        updatedAt: now,
      },
    },
    {
      type: 'put',
      id: 'note-deep-passthrough',
      value: {
        title: 'Zero-migration additive schemas',
        itemId: 'article-local-first-2019',
        body: 'Because defineCollection() recursively applies Zod looseObject/passthrough across nested objects and arrays, an older PWA tab can decode, modify, and re-upload snapshots without stripping fields written by newer builds.',
        accent: 'sky',
        pinned: true,
        tags: ['zod', 'schema'],
        updatedAt: now,
      },
    },
    {
      type: 'put',
      id: 'note-tombstones',
      value: {
        itemId: 'book-ddia-2017',
        title: 'Tombstone retention vs zombie resurrection',
        body: 'Deleting a record writes { _deleted: true, _hlc: now() } instead of dropping the key immediately. During multi-device merge, the tombstone beats older live writes until tombstoneRetentionDays expires.',
        accent: 'amber',
        pinned: false,
        tags: ['gc', 'sync'],
        updatedAt: now,
      },
    },
  ];
}
