import type { DriveAuthProvider } from '../types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface DriveFileMeta {
  id: string;
  name: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  appProperties?: Record<string, string>;
}

interface DriveFileListResponse {
  nextPageToken?: string;
  files?: DriveFileMeta[];
}

export class DriveApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DriveApiError';
  }
}

/**
 * Typed Google Drive REST v3 client focused on `appDataFolder` operations:
 * - Filtered `appProperties` queries
 * - Atomic `multipart/related` snapshot uploads
 * - Chunked `resumable` uploads for multi-MB PDF blobs
 */
export class DriveApiClient {
  constructor(private readonly auth: DriveAuthProvider) {}

  private async authorizedFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.auth.getValidToken({ interactive: false, allowSilentRefresh: true });
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);

    const response = await fetch(url, { ...init, headers });
    if (!response.ok) {
      const detail = await response.text().catch(() => response.statusText);
      throw new DriveApiError(response.status, `Drive API ${response.status}: ${detail}`);
    }
    return response;
  }

  /**
   * Lists all matching files inside the hidden `appDataFolder` space.
   */
  async listAppDataFiles(query: string): Promise<DriveFileMeta[]> {
    const collected: DriveFileMeta[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams({
        spaces: 'appDataFolder',
        q: query,
        pageSize: '100',
        fields: 'nextPageToken, files(id, name, size, modifiedTime, md5Checksum, appProperties)',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const res = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
      const data = (await res.json()) as DriveFileListResponse;
      if (data.files) {
        collected.push(...data.files);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return collected;
  }

  /**
   * Downloads raw binary contents of a Drive file (`alt=media`).
   */
  async downloadBytes(fileId: string): Promise<Uint8Array> {
    const res = await this.authorizedFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    );
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * Atomically uploads metadata + binary payload to `appDataFolder` in a single
   * `multipart/related` request. Google Drive never exposes partial bytes.
   */
  async uploadMultipartAppData(params: {
    name: string;
    mimeType: string;
    bytes: Uint8Array;
    appProperties: Record<string, string>;
  }): Promise<DriveFileMeta> {
    const boundary = `drive_kv_${crypto.randomUUID().replace(/-/g, '')}`;
    const metadata = {
      name: params.name,
      parents: ['appDataFolder'],
      mimeType: params.mimeType,
      appProperties: params.appProperties,
    };

    const preamble = new TextEncoder().encode(
      `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${params.mimeType}\r\n\r\n`,
    );
    const epilogue = new TextEncoder().encode(`\r\n--${boundary}--`);

    const body = new Blob([preamble, params.bytes as Uint8Array<ArrayBuffer>, epilogue]);
    const url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,modifiedTime,md5Checksum,appProperties`;

    const res = await this.authorizedFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });

    return (await res.json()) as DriveFileMeta;
  }

  /**
   * Uploads large files (e.g. multi-MB PDFs) to `appDataFolder` using Drive's
   * resumable upload protocol with progress reporting.
   */
  async uploadResumableAppData(params: {
    name: string;
    mimeType: string;
    file: Blob;
    appProperties: Record<string, string>;
    onProgress?: (pct: number) => void;
  }): Promise<DriveFileMeta> {
    const token = await this.auth.getValidToken({ interactive: false, allowSilentRefresh: true });
    const initUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,modifiedTime,md5Checksum,appProperties`;

    const metadata = {
      name: params.name,
      parents: ['appDataFolder'],
      mimeType: params.mimeType,
      appProperties: params.appProperties,
    };

    const initRes = await fetch(initUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(params.file.size),
      },
      body: JSON.stringify(metadata),
    });

    if (!initRes.ok) {
      throw new DriveApiError(
        initRes.status,
        `Failed to initiate resumable upload: ${initRes.statusText}`,
      );
    }

    const sessionUri = initRes.headers.get('Location');
    if (!sessionUri) {
      throw new Error('Google Drive resumable upload did not return a Location header.');
    }

    // Upload in 4 MB chunks (multiple of 256 KB required by Google Drive)
    const chunkSize = 4 * 1024 * 1024;
    const totalSize = params.file.size;
    let offset = 0;

    while (offset < totalSize) {
      const end = Math.min(offset + chunkSize, totalSize);
      const chunk = params.file.slice(offset, end);

      const chunkRes = await fetch(sessionUri, {
        method: 'PUT',
        headers: {
          'Content-Length': String(end - offset),
          'Content-Range': `bytes ${offset}-${end - 1}/${totalSize}`,
        },
        body: chunk,
      });

      if (chunkRes.status === 200 || chunkRes.status === 201) {
        params.onProgress?.(100);
        return (await chunkRes.json()) as DriveFileMeta;
      }

      if (chunkRes.status !== 308) {
        throw new DriveApiError(
          chunkRes.status,
          `Resumable chunk upload failed: ${chunkRes.statusText}`,
        );
      }

      offset = end;
      params.onProgress?.(Math.min(99, Math.round((offset / totalSize) * 100)));
    }

    throw new Error('Resumable upload ended without final metadata response.');
  }

  /**
   * Permanently deletes a file in `appDataFolder` (bypasses trash).
   */
  async deleteFile(fileId: string): Promise<void> {
    try {
      await this.authorizedFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
      });
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 404) {
        return;
      }
      throw err;
    }
  }
}
