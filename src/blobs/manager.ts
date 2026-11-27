import type { DriveApiClient } from '../drive/client.js';
import { withWebLock } from '../storage/locks.js';
import type { OpfsStorage } from '../storage/opfs.js';
import type { FileRef } from '../types.js';

interface CacheEntry {
  fileId: string;
  sizeBytes: number;
  lastAccessedAt: number;
}

interface LruIndex {
  entries: Record<string, CacheEntry>;
}

const LRU_INDEX_PATH = ['blob-cache', 'lru-index.json'] as const;

async function computeSha256Hex(file: Blob): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return undefined;
  const buf = await file.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Manages large binary attachments (such as multi-MB PDFs):
 * - Uploads owned blobs to Drive `appDataFolder` via resumable upload
 * - Caches downloaded owned blobs in a bounded OPFS LRU cache
 * - Opens `external` Picker files directly in Google Drive's web viewer or
 *   materializes an ObjectURL tab for `appdata` blobs
 * - Garbage-collects orphaned `appDataFolder` blobs no longer referenced by records
 */
export class BlobManager {
  private readonly objectUrls = new Map<string, string>();

  constructor(
    private readonly opfs: OpfsStorage,
    private readonly drive: DriveApiClient,
    private readonly deviceId: string,
    private readonly maxCacheBytes: number = 50 * 1024 * 1024,
  ) {}

  async attachOwnedBlob(
    collection: string,
    file: File,
    onProgress?: (pct: number) => void,
  ): Promise<FileRef> {
    const mimeType = file.type || 'application/octet-stream';
    const sha256 = await computeSha256Hex(file);

    const meta = await this.drive.uploadResumableAppData({
      name: `blob-${crypto.randomUUID()}-${file.name}`,
      mimeType,
      file,
      appProperties: {
        lib: 'drive-kv',
        kind: 'blob',
        collection,
        deviceId: this.deviceId,
      },
      onProgress,
    });

    // Seed local OPFS LRU cache immediately if the file fits within budget
    if (file.size <= this.maxCacheBytes) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await this.putCachedBytes(meta.id, bytes);
    }

    return {
      source: 'appdata',
      fileId: meta.id,
      name: file.name,
      mimeType,
      sizeBytes: file.size,
      sha256,
    };
  }

  async getBlobBytes(ref: Extract<FileRef, { source: 'appdata' }>): Promise<Uint8Array> {
    const cached = await this.getCachedBytes(ref.fileId);
    if (cached) {
      return cached;
    }

    const downloaded = await this.drive.downloadBytes(ref.fileId);
    if (downloaded.byteLength <= this.maxCacheBytes) {
      await this.putCachedBytes(ref.fileId, downloaded);
    }
    return downloaded;
  }

  async getBlobUrl(ref: FileRef): Promise<string> {
    if (ref.source === 'external') {
      return ref.webViewLink;
    }

    const existingUrl = this.objectUrls.get(ref.fileId);
    if (existingUrl) {
      return existingUrl;
    }

    const bytes = await this.getBlobBytes(ref);
    const url = URL.createObjectURL(
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: ref.mimeType }),
    );
    this.objectUrls.set(ref.fileId, url);
    return url;
  }

  async openFileInNewTab(ref: FileRef): Promise<void> {
    const url = await this.getBlobUrl(ref);
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async gcOrphanedBlobs(
    collection: string,
    referencedFileIds: ReadonlySet<string>,
  ): Promise<number> {
    const query = [
      `appProperties has { key='lib' and value='drive-kv' }`,
      `and appProperties has { key='kind' and value='blob' }`,
      `and appProperties has { key='collection' and value='${collection}' }`,
      `and trashed=false`,
    ].join(' ');

    const remoteBlobs = await this.drive.listAppDataFiles(query);
    let deletedCount = 0;

    for (const remote of remoteBlobs) {
      if (!referencedFileIds.has(remote.id)) {
        await this.drive.deleteFile(remote.id);
        await this.evictCacheEntry(remote.id);
        deletedCount += 1;
      }
    }

    return deletedCount;
  }

  private async getCachedBytes(fileId: string): Promise<Uint8Array | null> {
    return withWebLock('drive-kv-blob-cache', async () => {
      const bytes = await this.opfs.readBytes(['blob-cache', `${fileId}.bin`]);
      if (!bytes) return null;

      const index = (await this.opfs.readJson<LruIndex>(LRU_INDEX_PATH)) ?? { entries: {} };
      const entry = index.entries[fileId];
      if (entry) {
        entry.lastAccessedAt = Date.now();
        await this.opfs.writeJsonAtomic(LRU_INDEX_PATH, index);
      }
      return bytes;
    });
  }

  private async putCachedBytes(fileId: string, bytes: Uint8Array): Promise<void> {
    await withWebLock('drive-kv-blob-cache', async () => {
      const index = (await this.opfs.readJson<LruIndex>(LRU_INDEX_PATH)) ?? { entries: {} };

      await this.opfs.writeBytesAtomic(['blob-cache', `${fileId}.bin`], bytes);
      index.entries[fileId] = {
        fileId,
        sizeBytes: bytes.byteLength,
        lastAccessedAt: Date.now(),
      };

      // Evict least-recently-used cached blobs until total bytes fit within cap
      const sorted = Object.values(index.entries).sort(
        (a, b) => a.lastAccessedAt - b.lastAccessedAt,
      );
      let totalBytes = sorted.reduce((sum, item) => sum + item.sizeBytes, 0);

      for (const candidate of sorted) {
        if (totalBytes <= this.maxCacheBytes) break;
        if (candidate.fileId === fileId) continue;

        await this.opfs.deleteFile(['blob-cache', `${candidate.fileId}.bin`]);
        delete index.entries[candidate.fileId];
        totalBytes -= candidate.sizeBytes;
      }

      await this.opfs.writeJsonAtomic(LRU_INDEX_PATH, index);
    });
  }

  private async evictCacheEntry(fileId: string): Promise<void> {
    const objectUrl = this.objectUrls.get(fileId);
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      this.objectUrls.delete(fileId);
    }

    await withWebLock('drive-kv-blob-cache', async () => {
      await this.opfs.deleteFile(['blob-cache', `${fileId}.bin`]);
      const index = await this.opfs.readJson<LruIndex>(LRU_INDEX_PATH);
      if (index && index.entries[fileId]) {
        delete index.entries[fileId];
        await this.opfs.writeJsonAtomic(LRU_INDEX_PATH, index);
      }
    });
  }
}
