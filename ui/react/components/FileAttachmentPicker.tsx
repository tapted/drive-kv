import { useState } from 'react';
import type { DriveStore, FileRef } from '../../../src';
import { useAuthState } from '../hooks/useAuthState';
import {
  CloseIcon,
  ExternalLinkIcon,
  EyeIcon,
  FolderIcon,
  PaperclipIcon,
  UploadIcon,
} from './icons';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface FileRefBadgeProps {
  store: DriveStore;
  fileRef: FileRef;
  onError?: (message: string) => void;
  className?: string;
}

/**
 * Compact display chip for a `FileRef` with inline preview modal (for `appdata`
 * blobs via `getBlobUrl`) and open-in-new-tab support (`openFileInNewTab`).
 */
export function FileRefBadge({ store, fileRef, onError, className }: FileRefBadgeProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const handlePreview = async () => {
    try {
      if (fileRef.source === 'external') {
        await store.openFileInNewTab(fileRef);
        return;
      }
      const url = await store.getBlobUrl(fileRef);
      setPreviewUrl(url);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={`dkv-root ${className ?? ''}`.trim()}>
      <div className="dkv-attachment-chip">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <PaperclipIcon size={14} style={{ color: 'var(--dkv-accent)', flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div
              title={fileRef.name}
              style={{
                fontWeight: 500,
                fontSize: 13,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {fileRef.name}
            </div>
            <div
              className="dkv-mono"
              style={{
                fontSize: 11,
                color: 'var(--dkv-ink-faint)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {fileRef.source === 'appdata'
                ? `appDataFolder · ${formatBytes(fileRef.sizeBytes)}${
                    fileRef.sha256 ? ` · sha256:${fileRef.sha256.slice(0, 8)}…` : ''
                  }`
                : `external (drive.file) · ${fileRef.mimeType}`}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          {fileRef.source === 'appdata' && (
            <button
              type="button"
              className="dkv-btn dkv-btn-sm"
              onClick={() => void handlePreview()}
            >
              <EyeIcon size={13} />
              Preview
            </button>
          )}
          <button
            type="button"
            className="dkv-btn dkv-btn-sm"
            onClick={() => void store.openFileInNewTab(fileRef)}
          >
            <ExternalLinkIcon size={13} />
            Open
          </button>
        </div>
      </div>

      {previewUrl && (
        <div className="dkv-modal-overlay" onClick={() => setPreviewUrl(null)}>
          <div className="dkv-modal" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <h3 style={{ margin: 0 }}>{fileRef.name}</h3>
              <button
                type="button"
                className="dkv-btn dkv-btn-icon dkv-btn-ghost"
                onClick={() => setPreviewUrl(null)}
                aria-label="Close preview"
              >
                <CloseIcon size={16} />
              </button>
            </div>
            {fileRef.mimeType.startsWith('image/') ? (
              <img
                src={previewUrl}
                alt={fileRef.name}
                style={{ maxWidth: '100%', borderRadius: 8 }}
              />
            ) : (
              <iframe
                src={previewUrl}
                title={fileRef.name}
                style={{
                  width: '100%',
                  height: '65vh',
                  border: '1px solid var(--dkv-border)',
                  borderRadius: 8,
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface FileAttachmentPickerProps {
  /** Initialized `DriveStore` instance. */
  store: DriveStore;
  /** Target collection name for `attachOwnedBlob(collection, file)`. */
  collection: string;
  /** Currently attached `FileRef`, if any. */
  value?: FileRef;
  /** Called when a file is uploaded, picked, or removed. */
  onChange: (ref: FileRef | undefined) => void;
  /** Enable resumable upload to Drive `appDataFolder`. Defaults to `true`. */
  allowOwnedUpload?: boolean;
  /** Enable external file selection via Google Picker (`drive.file`). Defaults to `true`. */
  allowExternalPicker?: boolean;
  /** Optional `accept` attribute for the file input (e.g. `'.pdf,image/*'`). */
  accept?: string;
  /** Optional Google Picker filter, title, and starting folder options. */
  pickerOptions?: { mimeTypes?: string[]; title?: string; parentFolderId?: string };
  /** Called if upload or Picker fails. */
  onError?: (message: string) => void;
  className?: string;
}

/**
 * Form control for attaching either an app-owned blob (`attachOwnedBlob` with
 * resumable upload progress) or an external Google Drive file (`pickExternalFile`).
 */
export function FileAttachmentPicker({
  store,
  collection,
  value,
  onChange,
  allowOwnedUpload = true,
  allowExternalPicker = true,
  accept,
  pickerOptions,
  onError,
  className,
}: FileAttachmentPickerProps) {
  const auth = useAuthState(store);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const reportError = (msg: string) => {
    setLocalError(msg);
    onError?.(msg);
  };

  const handleOwnedUpload = async (file: File) => {
    setLocalError(null);
    if (auth.status !== 'ready') {
      reportError('Sign in to Google Drive first to upload owned blobs to appDataFolder.');
      return;
    }
    try {
      setUploadPct(0);
      const ref = await store.attachOwnedBlob(collection, file, (pct) => setUploadPct(pct));
      setUploadPct(null);
      onChange(ref);
    } catch (err) {
      setUploadPct(null);
      reportError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickExternal = async () => {
    setLocalError(null);
    try {
      const ref = await store.pickExternalFile(pickerOptions);
      if (ref) {
        onChange(ref);
      }
    } catch (err) {
      reportError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={`dkv-root dkv-card dkv-card-subtle ${className ?? ''}`.trim()}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
        Attachment (<span className="dkv-mono">FileRefSchema</span>)
      </div>
      <div style={{ fontSize: 12, color: 'var(--dkv-ink-muted)', marginBottom: 10 }}>
        Upload an owned binary to Drive <span className="dkv-mono">appDataFolder</span> (resumable
        upload + OPFS LRU cache) or link an external user file via Google Picker (
        <span className="dkv-mono">drive.file</span>).
      </div>

      {localError && (
        <div className="dkv-banner dkv-banner-warn" style={{ marginBottom: 10 }}>
          {localError}
        </div>
      )}

      {value ? (
        <div className="dkv-attachment-chip">
          <div>
            <div style={{ fontWeight: 500 }}>{value.name}</div>
            <div className="dkv-mono" style={{ fontSize: 11, color: 'var(--dkv-ink-faint)' }}>
              source: {value.source} · {value.mimeType}
            </div>
          </div>
          <button
            type="button"
            className="dkv-btn dkv-btn-sm dkv-btn-danger"
            onClick={() => onChange(undefined)}
          >
            Remove
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {allowOwnedUpload && (
            <label className="dkv-btn dkv-btn-sm">
              <UploadIcon size={13} />
              Upload Owned Blob
              <input
                type="file"
                accept={accept}
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleOwnedUpload(file);
                }}
              />
            </label>
          )}
          {allowExternalPicker && (
            <button
              type="button"
              className="dkv-btn dkv-btn-sm"
              onClick={() => void handlePickExternal()}
            >
              <FolderIcon size={13} />
              Pick from Google Drive
            </button>
          )}
        </div>
      )}

      {uploadPct !== null && (
        <div style={{ marginTop: 10 }}>
          <div className="dkv-mono" style={{ fontSize: 11, marginBottom: 4 }}>
            Resumable upload: {uploadPct}%
          </div>
          <div className="dkv-progress-track">
            <div className="dkv-progress-fill" style={{ width: `${uploadPct}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
