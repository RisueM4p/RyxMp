import type { EffectPreset, VocalTrack } from './types';

export type HandoverExitGroup = '3d' | 'impact' | 'glitch' | 'float';

export interface LifecycleWordBase {
  wordId: string;
  lineIndex: number;
  track: VocalTrack;
  preset: EffectPreset;
  isExiting: boolean;
  exitDurationMs: number;
  expiresAtPerf: number;
}

/**
 * Resolves the preset-aware Line-Handover exit animation group.
 */
export function resolveHandoverExitGroup(preset: EffectPreset): HandoverExitGroup {
  switch (preset) {
    case '3d-cursor-light':
      return '3d';
    case 'kinetic-pop':
    case 'bass-shockwave':
    case 'type-impact':
      return 'impact';
    case 'glitch-vhs':
      return 'glitch';
    case 'float-dissolve':
    case 'liquid-chrome':
    case 'kinetic-ribbon':
      return 'float';
  }
}

/**
 * Returns the cohesive Line-Handover exit animation duration (280ms–350ms) per preset.
 */
export function resolveHandoverExitDurationMs(preset: EffectPreset): number {
  switch (resolveHandoverExitGroup(preset)) {
    case '3d':
      return 340;
    case 'impact':
      return 310;
    case 'glitch':
      return 280;
    case 'float':
      return 340;
  }
}

/**
 * Builds a unique, line-independent word identifier: `${lineIndex}-${wordIndex}-${spawnTimestamp}`.
 */
export function buildWordId(
  lineIndex: number,
  wordIndex: number,
  spawnTimestampMs: number,
  seq?: number
): string {
  const ts = Math.max(0, Math.round(spawnTimestampMs));
  return seq !== undefined ? `${lineIndex}-${wordIndex}-${ts}-${seq}` : `${lineIndex}-${wordIndex}-${ts}`;
}

/**
 * Gracefully hands over words from finished/superseded lines when an incoming line begins.
 * Never deletes or unmounts previous-line words immediately; instead marks them `isExiting: true`
 * and schedules removal strictly after their preset-aware exit animation finishes.
 */
export function markSupersededLineExiting<T extends LifecycleWordBase>(
  activeWords: T[],
  incomingLineIndex: number,
  nowPerf: number
): { words: T[]; changed: boolean } {
  let changed = false;
  const next = activeWords.map((word) => {
    if (word.track !== 'main' || word.lineIndex >= incomingLineIndex || word.isExiting) {
      return word;
    }
    changed = true;
    const exitDurationMs = resolveHandoverExitDurationMs(word.preset);
    return {
      ...word,
      isExiting: true,
      exitDurationMs,
      expiresAtPerf: nowPerf + exitDurationMs + 35
    };
  });
  return { words: changed ? next : activeWords, changed };
}

/**
 * Marks all active main-track words as gracefully exiting (e.g. on timeline seek back).
 */
export function markAllMainWordsExiting<T extends LifecycleWordBase>(
  activeWords: T[],
  nowPerf: number
): { words: T[]; changed: boolean } {
  let changed = false;
  const next = activeWords.map((word) => {
    if (word.track !== 'main' || word.isExiting) {
      return word;
    }
    changed = true;
    const exitDurationMs = resolveHandoverExitDurationMs(word.preset);
    return {
      ...word,
      isExiting: true,
      exitDurationMs,
      expiresAtPerf: nowPerf + exitDurationMs + 35
    };
  });
  return { words: changed ? next : activeWords, changed };
}

/**
 * Removes words from the persistent active pool strictly after their lifetime or exit
 * animation has completed.
 */
export function pruneExpiredWords<T extends LifecycleWordBase>(
  activeWords: T[],
  nowPerf: number
): { words: T[]; changed: boolean } {
  const remaining = activeWords.filter((w) => nowPerf < w.expiresAtPerf);
  return {
    words: remaining.length === activeWords.length ? activeWords : remaining,
    changed: remaining.length !== activeWords.length
  };
}
