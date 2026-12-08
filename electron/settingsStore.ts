import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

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
  zDepthSpread: number;
  cursorLightIntensity: number;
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

export const DEFAULT_SETTINGS: CursorLyricSettings = {
  effectPreset: '3d-cursor-light',
  fontFamily: '"Space Grotesk", "Segoe UI Variable Display", "Segoe UI", sans-serif',
  fontSizePx: 36,
  textColor: '#FFFFFF',
  glowColor: '#00F5FF',
  autoContrastOutline: true,
  dropShadow: true,
  minSpawnRadiusPx: 46,
  maxSpawnRadiusPx: 140,
  preciseCursor: false,
  smartWordVibes: true,
  wordLifetimeMs: 1550,
  zDepthSpread: 1.0,
  cursorLightIntensity: 1.0,
  backingVocalsMode: 'separate',
  overlayPaused: false,
  syncMode: 'smtc',
  spotifyOnly: false,
  spotifyClientId: '',
  globalHotkey: 'CommandOrControl+Shift+L',
  launchAtStartup: false,
  uppercase: false,
  defaultSyncOffsetMs: 0,
  songSyncOffsets: {},
  wordSyncMode: 'auto',
  vocalSensitivity: 0.55,
  showSyncBadge: true
};

const MAX_SAVED_SONG_OFFSETS = 400;

export class SettingsStore {
  private readonly filePath: string;
  private current: CursorLyricSettings;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'settings.json');
    this.current = this.load();
  }

  get(): CursorLyricSettings {
    return {
      ...this.current,
      songSyncOffsets: { ...this.current.songSyncOffsets }
    };
  }

  update(patch: Partial<CursorLyricSettings>): CursorLyricSettings {
    const merged: CursorLyricSettings = {
      ...this.current,
      ...patch,
      songSyncOffsets: patch.songSyncOffsets
        ? { ...patch.songSyncOffsets }
        : { ...this.current.songSyncOffsets }
    };
    merged.fontSizePx = clamp(merged.fontSizePx, 18, 72);
    merged.minSpawnRadiusPx = clamp(merged.minSpawnRadiusPx, 24, 180);
    merged.maxSpawnRadiusPx = clamp(
      Math.max(merged.maxSpawnRadiusPx, merged.minSpawnRadiusPx + 20),
      50,
      280
    );
    merged.wordLifetimeMs = clamp(merged.wordLifetimeMs, 500, 4500);
    merged.zDepthSpread = clamp(Number(merged.zDepthSpread) || 1.0, 0.2, 1.6);
    merged.cursorLightIntensity = clamp(Number(merged.cursorLightIntensity) || 1.0, 0.2, 1.8);
    merged.defaultSyncOffsetMs = clamp(Math.round(merged.defaultSyncOffsetMs), -2000, 2000);
    merged.vocalSensitivity = clamp(Number(merged.vocalSensitivity) || 0.55, 0.1, 1.0);

    this.current = merged;
    this.save();
    return this.get();
  }

  getOffsetForTrack(trackKey: string): number {
    if (trackKey && typeof this.current.songSyncOffsets[trackKey] === 'number') {
      return this.current.songSyncOffsets[trackKey];
    }
    return this.current.defaultSyncOffsetMs;
  }

  setOffsetForTrack(trackKey: string, offsetMs: number): CursorLyricSettings {
    const clamped = clamp(Math.round(offsetMs), -2000, 2000);
    if (!trackKey) {
      return this.update({ defaultSyncOffsetMs: clamped });
    }

    const nextMap = { ...this.current.songSyncOffsets, [trackKey]: clamped };
    const keys = Object.keys(nextMap);
    if (keys.length > MAX_SAVED_SONG_OFFSETS) {
      delete nextMap[keys[0]];
    }
    return this.update({ songSyncOffsets: nextMap });
  }

  private load(): CursorLyricSettings {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<CursorLyricSettings>;
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          songSyncOffsets: { ...(parsed.songSyncOffsets ?? {}) }
        };
      }
    } catch {
      // Fallback to defaults
    }
    return { ...DEFAULT_SETTINGS, songSyncOffsets: {} };
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.current, null, 2), 'utf-8');
    } catch {
      // Ignore write failures
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
