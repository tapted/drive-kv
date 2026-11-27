import type { FileRef } from '../types.js';
import type { DriveAuthManager } from './auth.js';

const GAPI_SCRIPT_URL = 'https://apis.google.com/js/api.js';

declare global {
  interface GoogleNamespace {
    picker?: {
      Action: { PICKED: string; CANCEL: string };
      ViewId: { DOCS: string };
      Feature: { NAV_HIDDEN: string };
      DocsView: new (viewId?: string) => {
        setMimeTypes(mimeTypes: string): unknown;
        setIncludeFolders(include: boolean): unknown;
      };
      PickerBuilder: new () => {
        setAppId(appId: string): unknown;
        setOAuthToken(token: string): unknown;
        setDeveloperKey(key: string): unknown;
        setTitle(title: string): unknown;
        addView(view: unknown): unknown;
        setCallback(cb: (data: PickerCallbackData) => void): unknown;
        build(): { setVisible(visible: boolean): void };
      };
    };
  }

  interface Window {
    gapi?: {
      load(api: string, callback: () => void): void;
    };
    google?: GoogleNamespace;
  }
}

interface PickerDocument {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
}

interface PickerCallbackData {
  action: string;
  docs?: PickerDocument[];
}

let pickerLoadPromise: Promise<void> | null = null;

function ensurePickerLoaded(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker requires a browser environment.'));
  }
  if (window.google?.picker) {
    return Promise.resolve();
  }
  if (!pickerLoadPromise) {
    pickerLoadPromise = new Promise<void>((resolve, reject) => {
      const loadPickerModule = () => {
        if (!window.gapi?.load) {
          reject(new Error('gapi.load unavailable after loading api.js'));
          return;
        }
        window.gapi.load('picker', () => resolve());
      };

      const existing = document.querySelector(`script[src="${GAPI_SCRIPT_URL}"]`);
      if (existing) {
        loadPickerModule();
        return;
      }

      const script = document.createElement('script');
      script.src = GAPI_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = loadPickerModule;
      script.onerror = () => {
        pickerLoadPromise = null;
        reject(new Error('Failed to load Google API (gapi) script for Picker.'));
      };
      document.head.appendChild(script);
    });
  }
  return pickerLoadPromise;
}

/**
 * Opens the Google Picker modal so the user can grant per-file `drive.file`
 * access to an existing PDF or document in their main Google Drive without
 * requiring restricted OAuth scopes.
 */
export class GooglePickerHelper {
  constructor(
    private readonly auth: DriveAuthManager,
    private readonly apiKey?: string,
    private readonly appId?: string,
  ) {}

  async pickFile(options: { mimeTypes?: string[]; title?: string } = {}): Promise<FileRef | null> {
    if (!this.apiKey) {
      throw new Error('Google Picker requires `apiKey` to be configured on DriveStoreConfig.');
    }

    const token = await this.auth.getValidToken({ interactive: true });
    await ensurePickerLoaded();

    const pickerNs = window.google?.picker;
    if (!pickerNs) {
      throw new Error('Google Picker namespace failed to initialize.');
    }

    return new Promise<FileRef | null>((resolve) => {
      const view = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
      view.setIncludeFolders(true);
      if (options.mimeTypes && options.mimeTypes.length > 0) {
        view.setMimeTypes(options.mimeTypes.join(','));
      }

      const builder = new pickerNs.PickerBuilder();
      builder.setOAuthToken(token);
      builder.setDeveloperKey(this.apiKey!);
      if (this.appId) {
        builder.setAppId(this.appId);
      }
      if (options.title) {
        builder.setTitle(options.title);
      }
      builder.addView(view);
      builder.setCallback((data: PickerCallbackData) => {
        if (data.action === pickerNs.Action.CANCEL) {
          resolve(null);
          return;
        }
        if (data.action === pickerNs.Action.PICKED && data.docs && data.docs.length > 0) {
          const doc = data.docs[0]!;
          resolve({
            source: 'external',
            fileId: doc.id,
            name: doc.name,
            mimeType: doc.mimeType,
            webViewLink:
              doc.url ?? `https://drive.google.com/file/d/${encodeURIComponent(doc.id)}/view`,
          });
        }
      });

      const picker = builder.build();
      picker.setVisible(true);
    });
  }
}
