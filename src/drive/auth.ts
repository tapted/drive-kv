import type { AuthState } from '../types.js';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.file',
].join(' ');

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken(overrideConfig?: { prompt?: '' | 'consent' | 'select_account' }): void;
}

declare global {
  interface GoogleNamespace {
    accounts?: {
      oauth2?: {
        initTokenClient(config: {
          client_id: string;
          scope: string;
          callback: (response: GisTokenResponse) => void;
          error_callback?: (error: { type: string; message?: string }) => void;
        }): GisTokenClient;
        revoke(token: string, done?: () => void): void;
      };
    };
  }

  interface Window {
    google?: GoogleNamespace;
  }
}

let gisLoadPromise: Promise<void> | null = null;

function ensureGisScriptLoaded(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity Services requires a browser environment.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (!gisLoadPromise) {
    gisLoadPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Failed to load GIS script.')));
        return;
      }
      const script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('Failed to load Google Identity Services script.'));
      };
      document.head.appendChild(script);
    });
  }
  return gisLoadPromise;
}

/**
 * Zero-backend Google Identity Services (GIS) OAuth 2.0 Token Client wrapper.
 * Requests non-restricted `drive.appdata` + `drive.file` scopes and attempts
 * silent token renewal (`prompt: ''`) before falling back to user interaction.
 */
export class DriveAuthManager {
  private accessToken: string | null = null;
  private expiresAtMs = 0;
  private state: AuthState = { status: 'signed_out' };
  private readonly listeners = new Set<(state: AuthState) => void>();
  private inFlightRequest: Promise<string> | null = null;

  constructor(private readonly clientId: string) {}

  getState(): AuthState {
    return this.state;
  }

  subscribe(listener: (state: AuthState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(next: AuthState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  async signIn(): Promise<void> {
    await this.requestToken(true);
  }

  async signOut(): Promise<void> {
    const token = this.accessToken;
    this.accessToken = null;
    this.expiresAtMs = 0;
    this.setState({ status: 'signed_out' });

    if (token && window.google?.accounts?.oauth2?.revoke) {
      await new Promise<void>((resolve) => {
        window.google!.accounts!.oauth2!.revoke(token, () => resolve());
      });
    }
  }

  /**
   * Returns a valid bearer token. If expired, attempts a silent refresh when
   * `allowSilentRefresh` is true, or opens an interactive consent/chooser popup
   * if `interactive` is true.
   */
  async getValidToken(
    options: { interactive?: boolean; allowSilentRefresh?: boolean } = {},
  ): Promise<string> {
    const { interactive = false, allowSilentRefresh = true } = options;
    const safetyMarginMs = 60_000;

    if (this.accessToken && Date.now() + safetyMarginMs < this.expiresAtMs) {
      return this.accessToken;
    }

    if (this.state.status === 'signed_out' && !interactive) {
      throw new Error('User is not signed in to Google Drive.');
    }

    if (allowSilentRefresh || interactive) {
      return this.requestToken(interactive);
    }

    this.setState({ status: 'expired', email: this.state.email });
    throw new Error('Google Drive access token expired; user sign-in required.');
  }

  private async requestToken(interactive: boolean): Promise<string> {
    if (this.inFlightRequest) {
      return this.inFlightRequest;
    }

    this.inFlightRequest = (async () => {
      await ensureGisScriptLoaded();
      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        throw new Error('Google OAuth2 client unavailable after loading GIS script.');
      }

      return new Promise<string>((resolve, reject) => {
        const tokenClient = oauth2.initTokenClient({
          client_id: this.clientId,
          scope: DRIVE_SCOPES,
          callback: (resp) => {
            if (resp.error || !resp.access_token) {
              if (this.state.status === 'ready') {
                this.setState({ status: 'expired', email: this.state.email });
              }
              reject(
                new Error(resp.error_description ?? resp.error ?? 'OAuth token request failed.'),
              );
              return;
            }
            const ttlSec = resp.expires_in ?? 3500;
            this.accessToken = resp.access_token;
            this.expiresAtMs = Date.now() + ttlSec * 1000;
            this.setState({ status: 'ready', email: this.state.email });
            resolve(resp.access_token);
          },
          error_callback: (err) => {
            if (this.state.status === 'ready') {
              this.setState({ status: 'expired', email: this.state.email });
            }
            reject(new Error(err.message ?? `GIS auth error: ${err.type}`));
          },
        });

        tokenClient.requestAccessToken({
          prompt: interactive ? 'select_account' : '',
        });
      });
    })();

    try {
      return await this.inFlightRequest;
    } finally {
      this.inFlightRequest = null;
    }
  }
}
