import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  computeCursorLight3d,
  computeSpawn3dPose,
  hexToRgba,
  sampleForegroundZDepth
} from '../shared/cursorLight3d';
import {
  classifyBackingVoice,
  evaluateWordOverdrive
} from '../shared/kineticClassifier';
import {
  DEMO_TRACK_DURATION_MS,
  DEMO_TRACK_LRC,
  findActiveLineIndex,
  findActiveWordIndex,
  flattenTimedWords,
  parseLrc,
  parsePlainLyricsFallback
} from '../shared/lrcParser';
import { getWordSemanticVibe } from '../shared/semanticVibe';
import {
  computePreciseCursorSpawnPoint,
  computeRadialSpawnPoint
} from '../shared/spawnMath';
import type {
  ActiveSyncEngine,
  CursorLyricSettings,
  CursorPoint,
  LyricLine,
  MediaPlaybackUpdate,
  SyncToastEvent,
  TimedWord
} from '../shared/types';
import {
  buildWordId,
  markAllMainWordsExiting,
  markSupersededLineExiting,
  pruneExpiredWords,
  resolveHandoverExitDurationMs
} from '../shared/wordLifecycle';
import {
  KineticWord,
  type SpawnedWordInstance,
  type Word3dDomHandle
} from './KineticWord';
import { VocalOnsetDetector } from './vocalOnsetDetector';

const DEFAULT_FALLBACK_SETTINGS: CursorLyricSettings = {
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

const ANIMATION_ATTACK_LOOKAHEAD_MS = 40;
const MAX_CONCURRENT_WORDS = 42;
const TOAST_VISIBLE_MS = 1400;

interface ClockState {
  active: boolean;
  trackKey: string;
  isPlaying: boolean;
  basePositionMs: number;
  basePerfTime: number;
  playbackRate: number;
  durationMs: number;
}

interface QueuedVocalWord {
  word: TimedWord;
  maxDeadlineMs: number;
}

interface TrackLyricsState {
  allLines: LyricLine[];
  mainLines: LyricLine[];
  mainWords: TimedWord[];
  backingWords: TimedWord[];
  hasExactWordTimestamps: boolean;
  provider: string;
  fromCache: boolean;
}

function getActiveSyncOffsetMs(settings: CursorLyricSettings, trackKey: string): number {
  if (trackKey && typeof settings.songSyncOffsets?.[trackKey] === 'number') {
    return settings.songSyncOffsets[trackKey];
  }
  return settings.defaultSyncOffsetMs ?? 0;
}

function formatOffsetLabel(offsetMs: number): string {
  if (offsetMs > 0) return `+${offsetMs}ms`;
  return `${offsetMs}ms`;
}

function resolveActiveEngine(
  settings: CursorLyricSettings,
  lyrics: TrackLyricsState,
  audioLoopbackActive: boolean
): ActiveSyncEngine {
  if (lyrics.allLines.length === 0) return 'idle';
  if (settings.wordSyncMode === 'strict-word-lrc') {
    return lyrics.hasExactWordTimestamps ? 'exact-word-lrc' : 'line-fallback';
  }
  if (settings.wordSyncMode === 'live-vocal-only') {
    return audioLoopbackActive ? 'live-vocal-lock' : 'line-fallback';
  }
  if (lyrics.hasExactWordTimestamps) {
    return 'exact-word-lrc';
  }
  return audioLoopbackActive ? 'live-vocal-lock' : 'line-fallback';
}

function splitLyricsIntoLayers(lines: LyricLine[]): {
  mainLines: LyricLine[];
  mainWords: TimedWord[];
  backingWords: TimedWord[];
} {
  const mainLines: LyricLine[] = [];
  for (const line of lines) {
    const mainOnlyWords = line.words
      .filter((w) => w.track === 'main')
      .map((w, idx, arr) => ({
        ...w,
        isLineFinal: idx === arr.length - 1
      }));
    if (mainOnlyWords.length > 0) {
      mainLines.push({
        ...line,
        words: mainOnlyWords
      });
    }
  }
  const mainWords = flattenTimedWords(mainLines, 'main');
  const backingWords = flattenTimedWords(lines, 'backing');
  return { mainLines, mainWords, backingWords };
}

export const OverlayApp: React.FC = () => {
  const [settings, setSettings] = useState<CursorLyricSettings>(DEFAULT_FALLBACK_SETTINGS);
  const [activeWordsState, setActiveWordsState] = useState<SpawnedWordInstance[]>([]);
  const [syncToast, setSyncToast] = useState<SyncToastEvent | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const word3dMapRef = useRef<Map<string, Word3dDomHandle>>(new Map());

  const settingsRef = useRef<CursorLyricSettings>(DEFAULT_FALLBACK_SETTINGS);
  const activeWordsRef = useRef<SpawnedWordInstance[]>([]);
  const toastExpiresAtPerfRef = useRef<number>(0);

  const cursorRef = useRef<CursorPoint>({
    x: Math.round(window.innerWidth / 2),
    y: Math.round(window.innerHeight / 2),
    screenWidth: window.innerWidth,
    screenHeight: window.innerHeight
  });

  const clockRef = useRef<ClockState>({
    active: false,
    trackKey: '',
    isPlaying: false,
    basePositionMs: 0,
    basePerfTime: performance.now(),
    playbackRate: 1,
    durationMs: 0
  });

  const lyricsStateRef = useRef<TrackLyricsState>({
    allLines: [],
    mainLines: [],
    mainWords: [],
    backingWords: [],
    hasExactWordTimestamps: false,
    provider: '',
    fromCache: false
  });

  const vocalDetectorRef = useRef<VocalOnsetDetector>(new VocalOnsetDetector());
  const vocalQueueRef = useRef<QueuedVocalWord[]>([]);
  const lastVocalWordPopPerfRef = useRef<number>(0);
  const activeVocalMainLineIdxRef = useRef<number>(-1);
  const lastStatusReportPerfRef = useRef<number>(0);

  const lastLoadedTrackKeyRef = useRef<string>('');
  const lastMainWordIdxRef = useRef<number>(-1);
  const lastMainLineIdxRef = useRef<number>(-1);
  const lastBackingWordIdxRef = useRef<number>(-1);
  const lastBeatEnergyStrRef = useRef<string>('');

  const recentSpawnPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const uidCounterRef = useRef<number>(0);

  const register3dHandle = useCallback((uid: string, handle: Word3dDomHandle | null) => {
    if (handle) {
      word3dMapRef.current.set(uid, handle);
    } else {
      word3dMapRef.current.delete(uid);
    }
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
    // Keep silent WASAPI loopback active for both Vocal Onset and 20–140Hz Sub-Bass Beat Pulse
    if (!settings.overlayPaused && !vocalDetectorRef.current.getActive()) {
      void vocalDetectorRef.current.start();
    }
  }, [settings]);

  const commitWords = (next: SpawnedWordInstance[]) => {
    activeWordsRef.current = next;
    setActiveWordsState(next);
  };

  useEffect(() => {
    let mounted = true;
    const api = window.cursorLyric;
    if (!api) return;

    void vocalDetectorRef.current.start();

    const resetCursors = () => {
      vocalQueueRef.current = [];
      activeVocalMainLineIdxRef.current = -1;
      lastMainWordIdxRef.current = -1;
      lastMainLineIdxRef.current = -1;
      lastBackingWordIdxRef.current = -1;
    };

    const realignCursorsToTime = (effectiveMs: number, isNewTrack: boolean) => {
      const lyrics = lyricsStateRef.current;
      if (isNewTrack) {
        resetCursors();
        return;
      }
      const mainWIdx = findActiveWordIndex(lyrics.mainWords, effectiveMs);
      const backWIdx = findActiveWordIndex(lyrics.backingWords, effectiveMs);
      const mainLIdx = findActiveLineIndex(lyrics.mainLines, effectiveMs);

      lastMainWordIdxRef.current = Math.max(-1, mainWIdx - 1);
      lastMainLineIdxRef.current = mainWIdx >= 0 ? lyrics.mainWords[mainWIdx].lineIndex : -1;
      lastBackingWordIdxRef.current = Math.max(-1, backWIdx - 1);
      activeVocalMainLineIdxRef.current = mainLIdx;
      vocalQueueRef.current = [];
    };

    const loadLyricsForTrack = async (update: MediaPlaybackUpdate) => {
      if (!update.active || !update.trackKey) {
        lastLoadedTrackKeyRef.current = '';
        lyricsStateRef.current = {
          allLines: [],
          mainLines: [],
          mainWords: [],
          backingWords: [],
          hasExactWordTimestamps: false,
          provider: '',
          fromCache: false
        };
        resetCursors();
        commitWords([]);
        return;
      }

      if (update.trackKey === lastLoadedTrackKeyRef.current) return;
      lastLoadedTrackKeyRef.current = update.trackKey;
      lyricsStateRef.current = {
        allLines: [],
        mainLines: [],
        mainWords: [],
        backingWords: [],
        hasExactWordTimestamps: false,
        provider: 'Searching...',
        fromCache: false
      };
      resetCursors();
      commitWords([]);

      if (update.source === 'demo') {
        const parsed = parseLrc(DEMO_TRACK_LRC, DEMO_TRACK_DURATION_MS);
        const layers = splitLyricsIntoLayers(parsed);
        lyricsStateRef.current = {
          allLines: parsed,
          ...layers,
          hasExactWordTimestamps: false,
          provider: 'Demo',
          fromCache: true
        };
        return;
      }

      const res = await api.fetchLyrics({
        trackKey: update.trackKey,
        title: update.title,
        artist: update.artist,
        album: update.album,
        durationMs: update.durationMs
      });

      if (!mounted || lastLoadedTrackKeyRef.current !== update.trackKey) return;

      if (res.status === 'found') {
        const lines: LyricLine[] =
          res.wordSyncedLines && res.wordSyncedLines.length > 0
            ? res.wordSyncedLines
            : res.syncedLyrics
              ? parseLrc(res.syncedLyrics, update.durationMs)
              : res.plainLyrics
                ? parsePlainLyricsFallback(res.plainLyrics, update.durationMs)
                : [];
        const layers = splitLyricsIntoLayers(lines);

        lyricsStateRef.current = {
          allLines: lines,
          ...layers,
          hasExactWordTimestamps: Boolean(res.hasWordTimestamps),
          provider: res.provider ?? (res.hasWordTimestamps ? 'Word-Sync LRC' : 'LRCLIB Line-Sync'),
          fromCache: res.fromCache
        };

        const offsetMs = getActiveSyncOffsetMs(settingsRef.current, update.trackKey);
        const effectiveNow =
          getCurrentClockMs(clockRef.current) + offsetMs + ANIMATION_ATTACK_LOOKAHEAD_MS;
        realignCursorsToTime(effectiveNow, false);
      } else {
        lyricsStateRef.current = {
          allLines: [],
          mainLines: [],
          mainWords: [],
          backingWords: [],
          hasExactWordTimestamps: false,
          provider: res.status === 'instrumental' ? 'Instrumental' : 'No Lyrics Found',
          fromCache: res.fromCache
        };
      }
    };

    const calibrateClock = (update: MediaPlaybackUpdate) => {
      const nowPerf = performance.now();
      const clock = clockRef.current;

      if (!update.active) {
        clock.active = false;
        clock.isPlaying = false;
        clock.trackKey = '';
        return;
      }

      const trackChanged = update.trackKey !== clock.trackKey;
      const playStateChanged = update.isPlaying !== clock.isPlaying;
      const rate = update.playbackRate > 0 ? update.playbackRate : 1;

      let authoritativePos = update.positionMs;
      if (update.isPlaying) {
        if (update.source === 'smtc' && update.lastUpdatedUtcMs > 0) {
          const elapsedSinceWinUpdate = Date.now() - update.lastUpdatedUtcMs;
          if (elapsedSinceWinUpdate >= 0 && elapsedSinceWinUpdate < 7_200_000) {
            authoritativePos = update.rawPositionMs + elapsedSinceWinUpdate * rate;
          }
        } else {
          const ipcAge = Math.max(0, Math.min(1200, Date.now() - update.syncedAtEpochMs));
          authoritativePos = update.positionMs + ipcAge * rate;
        }
      }
      if (update.durationMs > 0) {
        authoritativePos = Math.min(authoritativePos, update.durationMs);
      }
      authoritativePos = Math.max(0, authoritativePos);

      const currentEstimate = getCurrentClockMs(clock, nowPerf);
      const drift = authoritativePos - currentEstimate;

      clock.active = true;
      clock.trackKey = update.trackKey;
      clock.isPlaying = update.isPlaying;
      clock.playbackRate = rate;
      clock.durationMs = update.durationMs;

      if (
        trackChanged ||
        playStateChanged ||
        update.anchorChanged ||
        !update.isPlaying ||
        Math.abs(drift) >= 300
      ) {
        clock.basePositionMs = authoritativePos;
        clock.basePerfTime = nowPerf;

        if (trackChanged || Math.abs(drift) >= 450) {
          const offsetMs = getActiveSyncOffsetMs(settingsRef.current, update.trackKey);
          const effectiveNow = authoritativePos + offsetMs + ANIMATION_ATTACK_LOOKAHEAD_MS;
          realignCursorsToTime(effectiveNow, trackChanged);
          if (Math.abs(drift) >= 700 || trackChanged) {
            commitWords([]);
          }
        }
      } else if (Math.abs(drift) >= 35) {
        clock.basePositionMs = Math.max(0, currentEstimate + drift * 0.45);
        clock.basePerfTime = nowPerf;
      }
    };

    void api.getSettings().then((initial) => {
      if (mounted && initial) setSettings(initial);
    });

    void api.getMediaState().then((initialMedia) => {
      if (mounted && initialMedia) {
        calibrateClock(initialMedia);
        void loadLyricsForTrack(initialMedia);
      }
    });

    const unsubSettings = api.onSettingsChanged((next) => {
      if (!mounted) return;
      const prevOffset = getActiveSyncOffsetMs(settingsRef.current, clockRef.current.trackKey);
      const nextOffset = getActiveSyncOffsetMs(next, clockRef.current.trackKey);
      const modeChanged = settingsRef.current.wordSyncMode !== next.wordSyncMode;
      setSettings(next);

      if (
        (prevOffset !== nextOffset || modeChanged) &&
        lyricsStateRef.current.allLines.length > 0 &&
        clockRef.current.active
      ) {
        const effectiveNow =
          getCurrentClockMs(clockRef.current) + nextOffset + ANIMATION_ATTACK_LOOKAHEAD_MS;
        realignCursorsToTime(effectiveNow, false);
      }
    });

    const unsubCursor = api.onCursorMove((point) => {
      cursorRef.current = point;
    });

    const unsubMedia = api.onMediaUpdate((update) => {
      calibrateClock(update);
      void loadLyricsForTrack(update);
    });

    const unsubToast = api.onSyncToast((event) => {
      if (!mounted) return;
      toastExpiresAtPerfRef.current = performance.now() + TOAST_VISIBLE_MS;
      setSyncToast(event);
    });

    return () => {
      mounted = false;
      unsubSettings();
      unsubCursor();
      unsubMedia();
      unsubToast();
      vocalDetectorRef.current.stop();
    };
  }, []);

  // Single 60/120fps requestAnimationFrame loop driving clock, bass beat-pulse, 3D lighting,
  // Liquid Chrome specular sweep, dual-layer triggers, and line-end constellation threads!
  useEffect(() => {
    let rafId = 0;

    const buildSpawnedWord = (
      word: TimedWord,
      nowPerf: number,
      effectiveClockMs: number
    ): SpawnedWordInstance => {
      const cfg = settingsRef.current;
      const cursor = cursorRef.current;
      const vw = cursor.screenWidth || window.innerWidth;
      const vh = cursor.screenHeight || window.innerHeight;
      const isSecondaryBacking = word.track === 'backing' && cfg.backingVocalsMode === 'separate';
      const fontSize = cfg.fontSizePx * (isSecondaryBacking ? 0.78 : 1);
      const estimatedWidth = Math.max(56, word.text.length * fontSize * 0.62);
      const estimatedHeight = fontSize * 1.25;

      const wordDurationMs = Math.max(0, word.endTimeMs - word.startTimeMs);
      const overdriveProfile = isSecondaryBacking
        ? { active: false, energy: 0 }
        : evaluateWordOverdrive(word.text, wordDurationMs);
      const backingStyle = isSecondaryBacking ? classifyBackingVoice(word.text) : 'echo';
      const vibe = cfg.smartWordVibes ? getWordSemanticVibe(word.text) : null;

      const point =
        cfg.preciseCursor && !isSecondaryBacking
          ? computePreciseCursorSpawnPoint({
              cursorX: cursor.x,
              cursorY: cursor.y,
              viewportWidth: vw,
              viewportHeight: vh,
              estimatedWordWidthPx: estimatedWidth,
              estimatedWordHeightPx: estimatedHeight
            })
          : computeRadialSpawnPoint({
              cursorX: cursor.x,
              cursorY: cursor.y,
              viewportWidth: vw,
              viewportHeight: vh,
              minRadiusPx: isSecondaryBacking
                ? cfg.preciseCursor
                  ? 64
                  : cfg.minSpawnRadiusPx + 45
                : cfg.minSpawnRadiusPx,
              maxRadiusPx: isSecondaryBacking
                ? cfg.preciseCursor
                  ? 128
                  : cfg.maxSpawnRadiusPx + 85
                : cfg.maxSpawnRadiusPx,
              estimatedWordWidthPx: estimatedWidth,
              estimatedWordHeightPx: estimatedHeight,
              recentPoints: recentSpawnPointsRef.current
            });

      recentSpawnPointsRef.current.push({ x: point.x, y: point.y });
      if (recentSpawnPointsRef.current.length > 8) {
        recentSpawnPointsRef.current.shift();
      }

      const zDepth = sampleForegroundZDepth({
        isSecondaryBacking,
        isOverdrive: overdriveProfile.active,
        zDepthSpread: cfg.zDepthSpread
      });
      const pose3d = computeSpawn3dPose(zDepth, point.rotationDeg);

      // Line-End Finale: add +250ms hold to the final main word of a lyric line
      const lineFinalBonusMs = !isSecondaryBacking && word.isLineFinal ? 250 : 0;
      const baseLife = isSecondaryBacking
        ? Math.round(cfg.wordLifetimeMs * 0.92)
        : (overdriveProfile.active
            ? Math.max(cfg.wordLifetimeMs, Math.min(3400, wordDurationMs + 520))
            : cfg.wordLifetimeMs) + lineFinalBonusMs;

      const msUntilNextLine = word.lineEndTimeMs - effectiveClockMs;
      const cappedLifetimeMs =
        msUntilNextLine > 280
          ? Math.min(baseLife, Math.round(msUntilNextLine + 240 + lineFinalBonusMs))
          : Math.min(baseLife, 520 + lineFinalBonusMs);

      uidCounterRef.current += 1;
      const spawnTimestamp = Math.round(nowPerf);
      const wordId = buildWordId(word.lineIndex, word.wordIndex, spawnTimestamp, uidCounterRef.current);
      const exitDurationMs = resolveHandoverExitDurationMs(cfg.effectPreset);
      const lifetimeMs = Math.max(380, cappedLifetimeMs);

      return {
        wordId,
        uid: wordId,
        lineIndex: word.lineIndex,
        wordIndex: word.wordIndex,
        spawnTimestamp,
        track: word.track,
        text: word.text,
        x: point.x,
        y: point.y,
        spawnCursorX: cursor.x,
        spawnCursorY: cursor.y,
        zDepth,
        pose3d,
        rotationDeg: point.rotationDeg,
        preset: cfg.effectPreset,
        lifetimeMs,
        wordDurationMs,
        overdrive: overdriveProfile.active,
        overdriveEnergy: overdriveProfile.energy,
        backingStyle,
        stereoDir: Math.random() < 0.5 ? -1 : 1,
        vibe,
        isLineFinal: Boolean(word.isLineFinal),
        isExiting: false,
        exitDurationMs,
        exitDriftSign: Math.random() < 0.5 ? -1 : 1,
        expiresAtPerf: nowPerf + lifetimeMs + 40
      };
    };

    const tick = (nowPerf: number) => {
      const clock = clockRef.current;
      const cfg = settingsRef.current;
      const lyrics = lyricsStateRef.current;
      const cursor = cursorRef.current;
      const vw = cursor.screenWidth || window.innerWidth || 1920;
      const vh = cursor.screenHeight || window.innerHeight || 1080;

      // 1. Sample Dual-Band WASAPI Audio (300–3400Hz Vocal Onset + 20–140Hz Sub-Bass Kick Pulse)
      const audioSample = vocalDetectorRef.current.sample(nowPerf, cfg.vocalSensitivity);
      const beatEnergy = clock.isPlaying ? audioSample.bassEnergy : 0;

      // 2. Write global sub-bass beat pulse only when it changes (zero cursor-driven perspective shifting!)
      const stage = stageRef.current;
      const beatEnergyStr = beatEnergy.toFixed(3);
      if (stage && beatEnergyStr !== lastBeatEnergyStrRef.current) {
        lastBeatEnergyStrRef.current = beatEnergyStr;
        stage.style.setProperty('--beat-energy', beatEnergyStr);
      }

      // 3. Liquid Chrome specular sheen sweep only (3D Cursor-Light is baked once at spawn — zero rAF mutations!)
      if (word3dMapRef.current.size > 0) {
        const beatLightBoost = 1 + beatEnergy * 0.45;
        word3dMapRef.current.forEach((handle) => {
          if (handle.preset !== 'liquid-chrome') return;
          const frame = computeCursorLight3d({
            wordX: handle.x,
            wordY: handle.y,
            zDepth: handle.zDepth,
            baseRotZ: handle.rotationDeg,
            cursorX: cursor.x,
            cursorY: cursor.y,
            viewportWidth: vw,
            viewportHeight: vh,
            lightIntensity:
              cfg.cursorLightIntensity * beatLightBoost * (handle.isBacking ? 0.75 : 1),
            glowColor: handle.glowColor,
            autoContrastOutline: cfg.autoContrastOutline,
            textColor: handle.textColor
          });

          handle.el.style.transform = frame.transform;

          // Dynamically sweep metallic specular sheen band across chrome letters as cursor passes
          const relX = (cursor.x - handle.x) / Math.max(260, vw * 0.35);
          const relY = (cursor.y - handle.y) / Math.max(260, vh * 0.35);
          const sweepPct = Math.max(0, Math.min(100, 50 + relX * 48 + relY * 18));
          handle.el.style.backgroundPosition = `${sweepPct.toFixed(1)}% 50%`;
          const glowAlpha = Math.min(0.9, 0.35 + beatEnergy * 0.45);
          handle.el.style.filter = `drop-shadow(0 0 12px ${hexToRgba(
            handle.glowColor,
            glowAlpha
          )}) drop-shadow(0 6px 14px rgba(0,0,0,0.75))`;
        });
      }

      // 4. Auto-dismiss Sync Offset toast inside rAF
      if (toastExpiresAtPerfRef.current > 0 && nowPerf >= toastExpiresAtPerfRef.current) {
        toastExpiresAtPerfRef.current = 0;
        setSyncToast(null);
      }

      let activeWords = activeWordsRef.current;
      let dirtyWords = false;

      if (activeWords.length > 0) {
        const pruned = pruneExpiredWords(activeWords, nowPerf);
        if (pruned.changed) {
          activeWords = pruned.words;
          dirtyWords = true;
        }
      }

      // 5. Report live sync engine status + vocal & sub-bass energy to Settings (~10Hz)
      const engine = resolveActiveEngine(cfg, lyrics, audioSample.active);
      if (nowPerf - lastStatusReportPerfRef.current >= 100) {
        lastStatusReportPerfRef.current = nowPerf;
        window.cursorLyric?.reportSyncEngineStatus({
          engine,
          provider: lyrics.provider,
          fromCache: lyrics.fromCache,
          audioLoopbackActive: audioSample.active,
          vocalEnergy: audioSample.vocalEnergy,
          bassEnergy: beatEnergy
        });
      }

      const pushWord = (word: TimedWord, effectiveClockMs: number) => {
        // Decoupled line handover: NEVER unmount previous-line words immediately;
        // mark still-visible words from earlier lines as `isExiting: true` so they
        // smoothly transition out over ~280–340ms while the new line pops in!
        if (
          word.track === 'main' &&
          lastMainLineIdxRef.current >= 0 &&
          word.lineIndex > lastMainLineIdxRef.current &&
          activeWords.length > 0
        ) {
          const handover = markSupersededLineExiting(activeWords, word.lineIndex, nowPerf);
          if (handover.changed) {
            activeWords = handover.words;
          }
        }

        const instance = buildSpawnedWord(word, nowPerf, effectiveClockMs);

        if (word.track === 'main') {
          lastMainLineIdxRef.current = word.lineIndex;
        }

        activeWords =
          activeWords.length >= MAX_CONCURRENT_WORDS
            ? [...activeWords.slice(activeWords.length - MAX_CONCURRENT_WORDS + 1), instance]
            : [...activeWords, instance];
        dirtyWords = true;
      };

      // 6. Dual-Layer Word Firing Engine (Main Vocal Layer + Independent Backing Vocal Layer)
      if (clock.active && clock.isPlaying && !cfg.overlayPaused && lyrics.allLines.length > 0) {
        const syncOffsetMs = getActiveSyncOffsetMs(cfg, clock.trackKey);
        const effectiveClockMs =
          getCurrentClockMs(clock, nowPerf) + syncOffsetMs + ANIMATION_ATTACK_LOOKAHEAD_MS;

        if (engine === 'live-vocal-lock' && lyrics.mainLines.length > 0) {
          const mainLineIdx = findActiveLineIndex(lyrics.mainLines, effectiveClockMs);

          if (mainLineIdx !== activeVocalMainLineIdxRef.current) {
            if (
              mainLineIdx > activeVocalMainLineIdxRef.current ||
              mainLineIdx < activeVocalMainLineIdxRef.current - 1
            ) {
              activeVocalMainLineIdxRef.current = mainLineIdx;
              vocalQueueRef.current = [];

              if (mainLineIdx >= 0) {
                const line = lyrics.mainLines[mainLineIdx];
                if (line.words.length > 0) {
                  pushWord(line.words[0], effectiveClockMs);
                  lastVocalWordPopPerfRef.current = nowPerf;

                  const remainingWords = line.words.slice(1);
                  const lineWindowEndMs = Math.max(line.timeMs + 400, line.endTimeMs - 140);
                  vocalQueueRef.current = remainingWords.map((w, idx) => {
                    const proportionalFallback =
                      line.timeMs +
                      ((lineWindowEndMs - line.timeMs) * (idx + 1)) / (remainingWords.length + 1);
                    const maxDeadlineMs = Math.min(
                      lineWindowEndMs,
                      Math.max(w.startTimeMs + 140, Math.round(proportionalFallback))
                    );
                    return { word: w, maxDeadlineMs };
                  });
                }
              }
            }
          }

          if (vocalQueueRef.current.length > 0 && activeVocalMainLineIdxRef.current >= 0) {
            const currentLine = lyrics.mainLines[activeVocalMainLineIdxRef.current];
            const nextQueued = vocalQueueRef.current[0];

            if (effectiveClockMs >= currentLine.endTimeMs - 60) {
              vocalQueueRef.current = [];
            } else {
              const minGapMs = Math.round(
                160 - Math.max(0.1, Math.min(1, cfg.vocalSensitivity)) * 65
              );
              const sinceLastPop = nowPerf - lastVocalWordPopPerfRef.current;
              const deadlineReached = effectiveClockMs >= nextQueued.maxDeadlineMs;
              const onsetTriggered = audioSample.onsetDetected && sinceLastPop >= minGapMs;

              if (onsetTriggered || deadlineReached) {
                vocalQueueRef.current.shift();
                pushWord(nextQueued.word, effectiveClockMs);
                lastVocalWordPopPerfRef.current = nowPerf;
              }
            }
          }
        } else if (lyrics.mainWords.length > 0) {
          const mainIdx = findActiveWordIndex(lyrics.mainWords, effectiveClockMs);
          if (mainIdx > lastMainWordIdxRef.current) {
            const startIdx = Math.max(lastMainWordIdxRef.current + 1, mainIdx - 1);
            for (let i = startIdx; i <= mainIdx; i++) {
              pushWord(lyrics.mainWords[i], effectiveClockMs);
            }
            lastMainWordIdxRef.current = mainIdx;
          } else if (mainIdx < lastMainWordIdxRef.current - 2) {
            lastMainWordIdxRef.current = mainIdx;
            lastMainLineIdxRef.current =
              mainIdx >= 0 ? lyrics.mainWords[mainIdx].lineIndex : -1;
            const exiting = markAllMainWordsExiting(activeWords, nowPerf);
            if (exiting.changed) {
              activeWords = exiting.words;
              dirtyWords = true;
            }
          }
        }

        // Independent Backing Vocal Layer `( )`
        if (cfg.backingVocalsMode !== 'hide' && lyrics.backingWords.length > 0) {
          const backIdx = findActiveWordIndex(lyrics.backingWords, effectiveClockMs);
          if (backIdx > lastBackingWordIdxRef.current) {
            const startIdx = Math.max(lastBackingWordIdxRef.current + 1, backIdx - 1);
            for (let i = startIdx; i <= backIdx; i++) {
              pushWord(lyrics.backingWords[i], effectiveClockMs);
            }
            lastBackingWordIdxRef.current = backIdx;
          } else if (backIdx < lastBackingWordIdxRef.current - 2) {
            lastBackingWordIdxRef.current = backIdx;
          }
        }
      }

      if (dirtyWords) {
        commitWords(activeWords);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div ref={stageRef} className="overlay-root overlay-3d-stage">
      {!settings.overlayPaused &&
        activeWordsState.map((word) => (
          <KineticWord
            key={word.wordId}
            word={word}
            settings={settings}
            register3dHandle={register3dHandle}
          />
        ))}

      <AnimatePresence>
        {syncToast && (
          <motion.div
            key={syncToast.timestamp}
            className="sync-toast"
            initial={{ opacity: 0, y: -14, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
          >
            <span className="sync-toast-dot" />
            <span className="sync-toast-label">
              Sync Offset: <strong>{formatOffsetLabel(syncToast.offsetMs)}</strong>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

function getCurrentClockMs(clock: ClockState, nowPerf = performance.now()): number {
  if (!clock.active) return 0;
  if (!clock.isPlaying) return clock.basePositionMs;
  const elapsed = Math.max(0, nowPerf - clock.basePerfTime);
  const pos = clock.basePositionMs + elapsed * clock.playbackRate;
  return clock.durationMs > 0 ? Math.min(pos, clock.durationMs) : pos;
}
