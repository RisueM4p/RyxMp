export type EffectPreset =
  | '3d-cursor-light'
  | 'liquid-chrome'
  | 'kinetic-ribbon'
  | 'bass-shockwave'
  | 'kinetic-pop'
  | 'glitch-vhs'
  | 'float-dissolve'
  | 'type-impact';

export type SyncMode = 'smtc' | 'spotify-api';
export type WordSyncMode = 'auto' | 'strict-word-lrc' | 'live-vocal-only';
export type BackingVocalsMode = 'separate' | 'same' | 'hide';
export type ActiveSyncEngine = 'exact-word-lrc' | 'live-vocal-lock' | 'line-fallback' | 'idle';
export type VocalTrack = 'main' | 'backing';

export interface CursorLyricSettings {
  effectPreset: EffectPreset;
  fontFamily: string;
  fontSizePx: number;
  textColor: string;
  glowColor: string;
  autoContrastOutline: boolean;
  dropShadow: boolean;
  minSpawnRadiusPx: number;
  maxSpawnRadiusPx: number;
  preciseCursor: boolean;
  smartWordVibes: boolean;
  wordLifetimeMs: number;
  zDepthSpread: number; // 0.2 .. 1.6 multiplier for [-40px..+240px] foreground-biased Z spread
  cursorLightIntensity: number; // 0.2 .. 1.8 multiplier for spawn-baked key light rim & cast shadow
  backingVocalsMode: BackingVocalsMode;
  overlayPaused: boolean;
  syncMode: SyncMode;
  spotifyOnly: boolean;
  spotifyClientId: string;
  globalHotkey: string;
  launchAtStartup: boolean;
  uppercase: boolean;
  defaultSyncOffsetMs: number;
  songSyncOffsets: Record<string, number>;
  wordSyncMode: WordSyncMode;
  vocalSensitivity: number;
  showSyncBadge: boolean;
}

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
  mode: SyncMode;
  smtcReady: boolean;
  spotifyConnected: boolean;
  lastError: string | null;
}

export interface SyncEngineStatus {
  engine: ActiveSyncEngine;
  provider: string;
  fromCache: boolean;
  audioLoopbackActive: boolean;
  vocalEnergy: number;
  bassEnergy?: number;
}

export interface SyncToastEvent {
  offsetMs: number;
  trackKey: string;
  trackTitle: string;
  timestamp: number;
}

export interface CursorPoint {
  x: number;
  y: number;
  screenWidth: number;
  screenHeight: number;
}

export interface TimedWord {
  id: number;
  lineIndex: number;
  wordIndex: number;
  text: string;
  startTimeMs: number;
  endTimeMs: number;
  lineEndTimeMs: number;
  track: VocalTrack;
  isLineFinal?: boolean;
}

export interface LyricLine {
  index: number;
  timeMs: number;
  endTimeMs: number;
  text: string;
  isBackingOnly?: boolean;
  words: TimedWord[];
}

export interface LyricsLookupResponse {
  status: 'found' | 'instrumental' | 'not-found';
  fromCache: boolean;
  hasWordTimestamps: boolean;
  provider?: string;
  wordSyncedLines?: LyricLine[] | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  reason?: string;
}

export interface CursorLyricApi {
  getSettings: () => Promise<CursorLyricSettings>;
  updateSettings: (patch: Partial<CursorLyricSettings>) => Promise<CursorLyricSettings>;
  setSyncOffset: (trackKey: string, offsetMs: number, showToast?: boolean) => Promise<CursorLyricSettings>;
  nudgeSyncOffset: (deltaMs: number) => Promise<CursorLyricSettings>;
  getMediaState: () => Promise<MediaPlaybackUpdate | null>;
  getBridgeStatus: () => Promise<BridgeStatus>;
  getSyncEngineStatus: () => Promise<SyncEngineStatus>;
  reportSyncEngineStatus: (status: SyncEngineStatus) => void;
  fetchLyrics: (params: {
    trackKey: string;
    title: string;
    artist: string;
    album: string;
    durationMs: number;
  }) => Promise<LyricsLookupResponse>;
  toggleDemo: () => Promise<boolean>;
  getDemoState: () => Promise<boolean>;
  connectSpotify: (clientId: string) => Promise<{ ok: boolean; error?: string }>;
  disconnectSpotify: () => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
  hideSettings: () => void;
  quitApp: () => void;
  onSettingsChanged: (cb: (settings: CursorLyricSettings) => void) => () => void;
  onMediaUpdate: (cb: (update: MediaPlaybackUpdate) => void) => () => void;
  onBridgeStatus: (cb: (status: BridgeStatus) => void) => () => void;
  onSyncEngineStatus: (cb: (status: SyncEngineStatus) => void) => () => void;
  onCursorMove: (cb: (point: CursorPoint) => void) => () => void;
  onDemoChanged: (cb: (running: boolean) => void) => () => void;
  onSyncToast: (cb: (event: SyncToastEvent) => void) => () => void;
}

declare global {
  interface Window {
    cursorLyric: CursorLyricApi;
  }
}
