import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { app, shell } from 'electron';

export interface MediaPlaybackUpdate {
  active: boolean;
  anchorChanged: boolean;
  source: 'smtc' | 'spotify-api' | 'demo';
  appId: string;
  trackKey: string;
  title: string;
  artist: string;
  album: string;
  isPlaying: boolean;
  positionMs: number;
  rawPositionMs: number;
  lastUpdatedUtcMs: number;
  durationMs: number;
  playbackRate: number;
  syncedAtEpochMs: number;
}

export interface BridgeStatus {
  mode: 'smtc' | 'spotify-api';
  smtcReady: boolean;
  spotifyConnected: boolean;
  lastError: string | null;
}

interface SmtcMessage {
  type: 'ready' | 'media' | 'error';
  active?: boolean;
  anchorChanged?: boolean;
  appId?: string;
  title?: string;
  artist?: string;
  album?: string;
  isPlaying?: boolean;
  positionMs?: number;
  rawPositionMs?: number;
  durationMs?: number;
  playbackRate?: number;
  lastUpdatedUtcMs?: number;
  serverUtcMs?: number;
  message?: string;
}

const SPOTIFY_LOOPBACK_PORT = 43821;
const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_LOOPBACK_PORT}/callback`;

export class MediaBridge {
  private psProcess: ChildProcessWithoutNullStreams | null = null;
  private spotifyOnly = false;
  private mode: 'smtc' | 'spotify-api' = 'smtc';
  private smtcReady = false;
  private lastError: string | null = null;

  // Optional Spotify Web API fallback state
  private spotifyClientId = '';
  private spotifyAccessToken: string | null = null;
  private spotifyRefreshToken: string | null = null;
  private spotifyTokenExpiresAt = 0;
  private spotifyPollTimer: NodeJS.Timeout | null = null;
  private authServer: http.Server | null = null;

  constructor(
    private readonly onUpdate: (update: MediaPlaybackUpdate) => void,
    private readonly onStatusChange: (status: BridgeStatus) => void
  ) {}

  start(options: {
    mode: 'smtc' | 'spotify-api';
    spotifyOnly: boolean;
    spotifyClientId: string;
  }): void {
    this.mode = options.mode;
    this.spotifyOnly = options.spotifyOnly;
    this.spotifyClientId = options.spotifyClientId.trim();

    if (this.mode === 'spotify-api' && this.spotifyClientId) {
      this.stopSmtc();
      this.startSpotifyPoller();
    } else {
      this.stopSpotifyPoller();
      this.startSmtc();
    }
    this.emitStatus();
  }

  updateConfig(options: {
    mode: 'smtc' | 'spotify-api';
    spotifyOnly: boolean;
    spotifyClientId: string;
  }): void {
    const modeChanged = options.mode !== this.mode;
    const filterChanged = options.spotifyOnly !== this.spotifyOnly;
    this.spotifyClientId = options.spotifyClientId.trim();
    this.mode = options.mode;
    this.spotifyOnly = options.spotifyOnly;

    if (this.mode === 'spotify-api') {
      this.stopSmtc();
      if (this.spotifyAccessToken) {
        this.startSpotifyPoller();
      }
    } else {
      this.stopSpotifyPoller();
      if (modeChanged || filterChanged || !this.psProcess) {
        this.stopSmtc();
        this.startSmtc();
      }
    }
    this.emitStatus();
  }

  getStatus(): BridgeStatus {
    return {
      mode: this.mode,
      smtcReady: this.smtcReady,
      spotifyConnected: Boolean(this.spotifyAccessToken),
      lastError: this.lastError
    };
  }

  async connectSpotifyWebApi(clientId: string): Promise<{ ok: boolean; error?: string }> {
    const cleanId = clientId.trim();
    if (!cleanId) {
      return { ok: false, error: 'Enter a Spotify Client ID first.' };
    }
    this.spotifyClientId = cleanId;

    const codeVerifier = crypto.randomBytes(48).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const state = crypto.randomBytes(16).toString('base64url');

    this.closeAuthServer();

    return new Promise((resolve) => {
      const server = http.createServer(async (req, res) => {
        try {
          const url = new URL(req.url ?? '/', `http://127.0.0.1:${SPOTIFY_LOOPBACK_PORT}`);
          if (url.pathname !== '/callback') {
            res.writeHead(404);
            res.end();
            return;
          }
          const code = url.searchParams.get('code');
          const returnedState = url.searchParams.get('state');
          const err = url.searchParams.get('error');

          if (err || !code || returnedState !== state) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<h2>RyxMp: Spotify login cancelled or failed. You may close this tab.</h2>');
            this.closeAuthServer();
            resolve({ ok: false, error: err ?? 'Authorization failed' });
            return;
          }

          const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: cleanId,
              grant_type: 'authorization_code',
              code,
              redirect_uri: SPOTIFY_REDIRECT_URI,
              code_verifier: codeVerifier
            })
          });

          if (!tokenRes.ok) {
            const text = await tokenRes.text();
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<h2>Token exchange failed (${tokenRes.status}).</h2><pre>${text}</pre>`);
            this.closeAuthServer();
            resolve({ ok: false, error: `Token exchange HTTP ${tokenRes.status}` });
            return;
          }

          const data = (await tokenRes.json()) as {
            access_token: string;
            refresh_token?: string;
            expires_in: number;
          };
          this.spotifyAccessToken = data.access_token;
          this.spotifyRefreshToken = data.refresh_token ?? null;
          this.spotifyTokenExpiresAt = Date.now() + data.expires_in * 1000;
          this.lastError = null;

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>RyxMp connected to Spotify! You can close this browser tab.</h2>');
          this.closeAuthServer();

          if (this.mode === 'spotify-api') {
            this.startSpotifyPoller();
          }
          this.emitStatus();
          resolve({ ok: true });
        } catch (error) {
          this.closeAuthServer();
          resolve({
            ok: false,
            error: error instanceof Error ? error.message : 'Spotify login failed'
          });
        }
      });

      this.authServer = server;
      server.on('error', (err) => {
        resolve({ ok: false, error: `Local callback server error: ${err.message}` });
      });

      server.listen(SPOTIFY_LOOPBACK_PORT, '127.0.0.1', () => {
        const authUrl = new URL('https://accounts.spotify.com/authorize');
        authUrl.searchParams.set('client_id', cleanId);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('redirect_uri', SPOTIFY_REDIRECT_URI);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('state', state);
        authUrl.searchParams.set('scope', 'user-read-currently-playing user-read-playback-state');
        void shell.openExternal(authUrl.toString());
      });
    });
  }

  disconnectSpotifyWebApi(): void {
    this.spotifyAccessToken = null;
    this.spotifyRefreshToken = null;
    this.spotifyTokenExpiresAt = 0;
    this.stopSpotifyPoller();
    this.emitStatus();
  }

  stop(): void {
    this.stopSmtc();
    this.stopSpotifyPoller();
    this.closeAuthServer();
  }

  private resolveScriptPath(): string {
    const localPath = path.join(__dirname, 'smtc-bridge.ps1');
    if (app.isPackaged && localPath.includes('app.asar')) {
      return localPath.replace('app.asar', 'app.asar.unpacked');
    }
    return localPath;
  }

  private startSmtc(): void {
    if (this.psProcess) return;
    if (process.platform !== 'win32') {
      this.lastError = 'Windows SMTC bridge requires Windows 10/11.';
      this.emitStatus();
      return;
    }

    const scriptPath = this.resolveScriptPath();
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath
    ];
    if (this.spotifyOnly) {
      args.push('-SpotifyOnly');
    }

    const child = spawn('powershell.exe', args, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    this.psProcess = child;
    this.lastError = null;

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const msg = JSON.parse(trimmed) as SmtcMessage;
        if (msg.type === 'ready') {
          this.smtcReady = true;
          this.lastError = null;
          this.emitStatus();
        } else if (msg.type === 'error') {
          this.lastError = msg.message ?? 'WinRT SMTC error';
          this.emitStatus();
        } else if (msg.type === 'media') {
          const title = (msg.title ?? '').trim();
          const artist = (msg.artist ?? '').trim();
          const album = (msg.album ?? '').trim();
          const active = Boolean(msg.active && title.length > 0);
          const now = Date.now();
          const playbackRate = msg.playbackRate && msg.playbackRate > 0 ? msg.playbackRate : 1;
          const rawPositionMs = Math.max(0, Math.round(msg.rawPositionMs ?? msg.positionMs ?? 0));
          const lastUpdatedUtcMs = Math.max(0, Math.round(msg.lastUpdatedUtcMs ?? 0));
          const durationMs = Math.max(0, Math.round(msg.durationMs ?? 0));

          // Recompute exact real-time position at Node receive time from LastUpdatedTime when Playing
          let actualPositionMs = rawPositionMs;
          if (msg.isPlaying && lastUpdatedUtcMs > 0) {
            const elapsedSinceSmtcUpdate = now - lastUpdatedUtcMs;
            if (elapsedSinceSmtcUpdate > 0 && elapsedSinceSmtcUpdate < 7_200_000) {
              actualPositionMs = rawPositionMs + Math.round(elapsedSinceSmtcUpdate * playbackRate);
            }
          } else if (typeof msg.positionMs === 'number') {
            const pipeDelay =
              msg.isPlaying && typeof msg.serverUtcMs === 'number'
                ? Math.max(0, Math.min(500, now - msg.serverUtcMs))
                : 0;
            actualPositionMs = Math.max(0, Math.round(msg.positionMs + pipeDelay * playbackRate));
          }
          if (durationMs > 0 && actualPositionMs > durationMs) {
            actualPositionMs = durationMs;
          }

          this.onUpdate({
            active,
            anchorChanged: Boolean(msg.anchorChanged),
            source: 'smtc',
            appId: msg.appId ?? '',
            trackKey: active ? `${artist.toLowerCase()}|${title.toLowerCase()}` : '',
            title,
            artist,
            album,
            isPlaying: Boolean(msg.isPlaying),
            positionMs: actualPositionMs,
            rawPositionMs,
            lastUpdatedUtcMs,
            durationMs,
            playbackRate,
            syncedAtEpochMs: now
          });
        }
      } catch {
        // Ignore malformed non-JSON lines
      }
    });

    child.on('exit', () => {
      if (this.psProcess === child) {
        this.psProcess = null;
        this.smtcReady = false;
        this.emitStatus();
      }
    });
  }

  private stopSmtc(): void {
    if (this.psProcess) {
      try {
        this.psProcess.kill();
      } catch {
        // ignore
      }
      this.psProcess = null;
    }
    this.smtcReady = false;
  }

  private startSpotifyPoller(): void {
    this.stopSpotifyPoller();
    const poll = async () => {
      const token = await this.getValidSpotifyToken();
      if (!token) return;
      try {
        const reqStart = Date.now();
        const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
          headers: { Authorization: `Bearer ${token}` }
        });
        const reqMid = Math.round((reqStart + Date.now()) / 2);

        if (res.status === 204) {
          this.onUpdate({
            active: false,
            anchorChanged: true,
            source: 'spotify-api',
            appId: 'Spotify Web API',
            trackKey: '',
            title: '',
            artist: '',
            album: '',
            isPlaying: false,
            positionMs: 0,
            rawPositionMs: 0,
            lastUpdatedUtcMs: reqMid,
            durationMs: 0,
            playbackRate: 1,
            syncedAtEpochMs: reqMid
          });
          return;
        }

        if (res.status === 403) {
          this.lastError = 'Spotify Web API returned 403. Switch to Instant Local Windows Sync for zero-setup tracking.';
          this.emitStatus();
          return;
        }

        if (!res.ok) return;

        const data = (await res.json()) as {
          is_playing?: boolean;
          progress_ms?: number;
          item?: {
            name?: string;
            duration_ms?: number;
            artists?: Array<{ name?: string }>;
            album?: { name?: string };
          };
        };

        const item = data.item;
        if (!item?.name) return;
        const artist = (item.artists ?? [])
          .map((a) => a.name ?? '')
          .filter(Boolean)
          .join(', ');
        const title = item.name.trim();
        this.lastError = null;

        this.onUpdate({
          active: true,
          anchorChanged: false,
          source: 'spotify-api',
          appId: 'Spotify Web API',
          trackKey: `${artist.toLowerCase()}|${title.toLowerCase()}`,
          title,
          artist,
          album: item.album?.name ?? '',
          isPlaying: Boolean(data.is_playing),
          positionMs: Math.max(0, data.progress_ms ?? 0),
          rawPositionMs: Math.max(0, data.progress_ms ?? 0),
          lastUpdatedUtcMs: reqMid,
          durationMs: Math.max(0, item.duration_ms ?? 0),
          playbackRate: 1,
          syncedAtEpochMs: reqMid
        });
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : 'Spotify poll error';
        this.emitStatus();
      }
    };

    void poll();
    this.spotifyPollTimer = setInterval(() => void poll(), 2000);
  }

  private stopSpotifyPoller(): void {
    if (this.spotifyPollTimer) {
      clearInterval(this.spotifyPollTimer);
      this.spotifyPollTimer = null;
    }
  }

  private async getValidSpotifyToken(): Promise<string | null> {
    if (!this.spotifyAccessToken) return null;
    if (Date.now() < this.spotifyTokenExpiresAt - 60_000) {
      return this.spotifyAccessToken;
    }
    if (!this.spotifyRefreshToken || !this.spotifyClientId) {
      return this.spotifyAccessToken;
    }
    try {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.spotifyClientId,
          grant_type: 'refresh_token',
          refresh_token: this.spotifyRefreshToken
        })
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in: number;
      };
      this.spotifyAccessToken = data.access_token;
      if (data.refresh_token) this.spotifyRefreshToken = data.refresh_token;
      this.spotifyTokenExpiresAt = Date.now() + data.expires_in * 1000;
      return this.spotifyAccessToken;
    } catch {
      return null;
    }
  }

  private closeAuthServer(): void {
    if (this.authServer) {
      try {
        this.authServer.close();
      } catch {
        // ignore
      }
      this.authServer = null;
    }
  }

  private emitStatus(): void {
    this.onStatusChange(this.getStatus());
  }
}
