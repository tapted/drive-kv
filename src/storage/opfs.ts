import { withWebLock } from './locks.js';

// Chromium/Android WebView exposes FileSystemFileHandle.move(), which may not
// be present in all TypeScript DOM library versions.
interface MovableFileHandle extends FileSystemFileHandle {
  move?(destinationDirectory: FileSystemDirectoryHandle, newName: string): Promise<void>;
}

/**
 * Origin Private File System (OPFS) persistence helper with crash-safe atomic
 * writes (write to `.tmp` file -> close -> atomic rename).
 */
export class OpfsStorage {
  private rootPromise: Promise<FileSystemDirectoryHandle> | null = null;

  constructor(private readonly namespace: string = 'drive-kv') {}

  private async getRoot(): Promise<FileSystemDirectoryHandle> {
    if (!this.rootPromise) {
      this.rootPromise = (async () => {
        if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
          throw new Error(
            'Origin Private File System (OPFS) is not supported in this environment.',
          );
        }
        const opfsRoot = await navigator.storage.getDirectory();
        return opfsRoot.getDirectoryHandle(this.namespace, { create: true });
      })();
    }
    return this.rootPromise;
  }

  private async resolveDir(
    segments: readonly string[],
    create: boolean,
  ): Promise<FileSystemDirectoryHandle | null> {
    let dir = await this.getRoot();
    for (const seg of segments) {
      try {
        dir = await dir.getDirectoryHandle(seg, { create });
      } catch (err) {
        if (!create && err instanceof DOMException && err.name === 'NotFoundError') {
          return null;
        }
        throw err;
      }
    }
    return dir;
  }

  async writeBytesAtomic(pathSegments: readonly string[], bytes: Uint8Array): Promise<void> {
    if (pathSegments.length === 0) {
      throw new Error('writeBytesAtomic requires at least a filename segment.');
    }

    const lockKey = `drive-kv-opfs:${this.namespace}:${pathSegments.join('/')}`;
    await withWebLock(lockKey, async () => {
      const fileName = pathSegments[pathSegments.length - 1]!;
      const dirSegments = pathSegments.slice(0, -1);
      const dir = await this.resolveDir(dirSegments, true);
      if (!dir) throw new Error('Failed to create OPFS directory path.');

      const tempName = `.${fileName}.${crypto.randomUUID()}.tmp`;
      const tempHandle = (await dir.getFileHandle(tempName, {
        create: true,
      })) as MovableFileHandle;

      try {
        const chunk = bytes as Uint8Array<ArrayBuffer>;
        const writable = await tempHandle.createWritable();
        await writable.write(chunk);
        await writable.close();

        if (typeof tempHandle.move === 'function') {
          await tempHandle.move(dir, fileName);
        } else {
          // Fallback for browsers without FileSystemFileHandle.move()
          const targetHandle = await dir.getFileHandle(fileName, { create: true });
          const targetWritable = await targetHandle.createWritable();
          await targetWritable.write(chunk);
          await targetWritable.close();
          await dir.removeEntry(tempName);
        }
      } catch (err) {
        try {
          await dir.removeEntry(tempName);
        } catch {
          // Ignore cleanup failure
        }
        throw err;
      }
    });
  }

  async writeJsonAtomic(pathSegments: readonly string[], data: unknown): Promise<void> {
    const encoded = new TextEncoder().encode(JSON.stringify(data));
    await this.writeBytesAtomic(pathSegments, encoded);
  }

  async readBytes(pathSegments: readonly string[]): Promise<Uint8Array | null> {
    if (pathSegments.length === 0) return null;
    const fileName = pathSegments[pathSegments.length - 1]!;
    const dirSegments = pathSegments.slice(0, -1);
    const dir = await this.resolveDir(dirSegments, false);
    if (!dir) return null;

    try {
      const handle = await dir.getFileHandle(fileName, { create: false });
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        return null;
      }
      throw err;
    }
  }

  async readJson<T>(pathSegments: readonly string[]): Promise<T | null> {
    const bytes = await this.readBytes(pathSegments);
    if (!bytes) return null;
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as T;
  }

  async deleteFile(pathSegments: readonly string[]): Promise<void> {
    if (pathSegments.length === 0) return;
    const fileName = pathSegments[pathSegments.length - 1]!;
    const dirSegments = pathSegments.slice(0, -1);
    const dir = await this.resolveDir(dirSegments, false);
    if (!dir) return;

    try {
      await dir.removeEntry(fileName);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        return;
      }
      throw err;
    }
  }
}
