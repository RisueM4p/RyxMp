import type { LyricLine, TimedWord, VocalTrack } from './types';

const LINE_TS_REGEX = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TS_REGEX = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const META_TAG_REGEX = /^\[[a-zA-Z]+:.*\]$/;
const PURE_BACKING_LINE_REGEX = /^\s*[(\uFF08].*[)\uFF09]\s*$/;

interface RawLine {
  timeMs: number;
  rawText: string;
  cleanText: string;
  isBackingOnly: boolean;
}

interface TaggedToken {
  text: string;
  track: VocalTrack;
}

function parseTsMs(minStr: string, secStr: string, fracStr?: string): number {
  const min = parseInt(minStr, 10) || 0;
  const sec = parseInt(secStr, 10) || 0;
  const frac = fracStr ?? '';
  let ms = 0;
  if (frac.length === 1) ms = (parseInt(frac, 10) || 0) * 100;
  else if (frac.length === 2) ms = (parseInt(frac, 10) || 0) * 10;
  else if (frac.length >= 3) ms = parseInt(frac.slice(0, 3), 10) || 0;
  return min * 60_000 + sec * 1_000 + ms;
}

/**
 * Splits a text string into main vs. parenthetical backing-vocal tokens (`(...)` / `（...）`)
 * while stripping outer parentheses cleanly so backing vocals render on their own secondary layer.
 */
export function tokenizeWithBackingTracks(text: string): TaggedToken[] {
  const rawTokens = text.split(/\s+/).filter(Boolean);
  const result: TaggedToken[] = [];
  let parenDepth = 0;

  for (const raw of rawTokens) {
    // Handle inline glued parens like `down(falling` or `yeah)now` by splitting at paren boundaries
    const pieces = raw.split(/([(\uFF08)\uFF09])/).filter(Boolean);
    let currentPiece = '';
    let currentTrack: VocalTrack = parenDepth > 0 ? 'backing' : 'main';

    const pushCurrent = () => {
      const trimmed = currentPiece.trim();
      if (trimmed) {
        result.push({ text: trimmed, track: currentTrack });
      }
      currentPiece = '';
    };

    for (const part of pieces) {
      if (part === '(' || part === '\uFF08') {
        pushCurrent();
        parenDepth += 1;
        currentTrack = 'backing';
      } else if (part === ')' || part === '\uFF09') {
        pushCurrent();
        parenDepth = Math.max(0, parenDepth - 1);
        currentTrack = parenDepth > 0 ? 'backing' : 'main';
      } else {
        currentPiece += part;
      }
    }
    pushCurrent();
  }

  return result;
}

/**
 * Estimates syllable count via vowel clusters (+ CJK characters) so word timing reflects
 * actual sung cadence instead of equal character division.
 */
export function countSyllables(word: string): number {
  const cleaned = word
    .toLowerCase()
    .replace(/[^a-z\u00C0-\u024F\u3040-\u30FF\u4E00-\u9FFF]/g, '');
  if (!cleaned) return 1;

  const cjkCount = (cleaned.match(/[\u3040-\u30FF\u4E00-\u9FFF]/g) ?? []).length;
  const latinPart = cleaned.replace(/[\u3040-\u30FF\u4E00-\u9FFF]/g, '');

  let latinSyllables = 0;
  if (latinPart.length > 0) {
    const normalized = latinPart.length > 3 ? latinPart.replace(/e$/, '') : latinPart;
    const clusters = normalized.match(/[aeiouy\u00C0-\u024F]+/g);
    latinSyllables = Math.max(1, clusters ? clusters.length : 1);
  }

  return Math.max(1, cjkCount + latinSyllables);
}

function punctuationPauseWeight(word: string): number {
  if (/[.!?…]$/.test(word)) return 0.65;
  if (/[,;:—–-]$/.test(word)) return 0.38;
  return 0.06;
}

function interpolateWeightedWords(
  cleanText: string,
  lineIndex: number,
  lineStartMs: number,
  nextSameTrackLineStartMs: number,
  startId: number
): TimedWord[] {
  const tagged = tokenizeWithBackingTracks(cleanText);
  if (tagged.length === 0) return [];

  const syllableCounts = tagged.map((t) => countSyllables(t.text));
  const totalSyllables = syllableCounts.reduce((acc, s) => acc + s, 0);

  const hardCeilingMs = Math.max(lineStartMs + 220, nextSameTrackLineStartMs - 60);
  const availableBeforeNext = nextSameTrackLineStartMs - lineStartMs - 150;
  const targetVocalMs = Math.max(800, totalSyllables * 240);
  const estimatedVocalMs =
    availableBeforeNext > 220
      ? Math.min(availableBeforeNext, targetVocalMs)
      : Math.max(200, hardCeilingMs - lineStartMs);

  const weights = syllableCounts.map((syl, idx) => {
    const isFinalWord = idx === tagged.length - 1;
    return isFinalWord ? syl * 1.35 : syl;
  });
  const pauses = tagged.map((t, idx) =>
    idx < tagged.length - 1 ? punctuationPauseWeight(t.text) : 0
  );
  const totalWeight =
    weights.reduce((acc, v) => acc + v, 0) + pauses.reduce((acc, v) => acc + v, 0);

  let cursor = lineStartMs;
  return tagged.map((item, wordIndex) => {
    const wordDur = Math.max(70, (estimatedVocalMs * weights[wordIndex]) / totalWeight);
    const pauseDur = (estimatedVocalMs * pauses[wordIndex]) / totalWeight;
    const start = Math.min(Math.round(cursor), hardCeilingMs - 50);
    const end = Math.min(Math.max(start + 70, Math.round(cursor + wordDur)), hardCeilingMs);
    cursor += wordDur + pauseDur;

    return {
      id: startId + wordIndex,
      lineIndex,
      wordIndex,
      text: item.text,
      startTimeMs: start,
      endTimeMs: end,
      lineEndTimeMs: nextSameTrackLineStartMs,
      track: item.track
    };
  });
}

function parseEnhancedWords(
  rawText: string,
  cleanText: string,
  lineIndex: number,
  lineStartMs: number,
  nextSameTrackLineStartMs: number,
  startId: number
): TimedWord[] {
  const matches = Array.from(rawText.matchAll(WORD_TS_REGEX));
  if (matches.length === 0) {
    return interpolateWeightedWords(
      cleanText,
      lineIndex,
      lineStartMs,
      nextSameTrackLineStartMs,
      startId
    );
  }

  const hardCeilingMs = Math.max(lineStartMs + 200, nextSameTrackLineStartMs - 30);
  const words: TimedWord[] = [];
  let parenDepth = 0;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const ts = parseTsMs(m[1], m[2], m[3]);
    const contentStart = (m.index ?? 0) + m[0].length;
    const contentEnd =
      i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
    const rawSegment = rawText.slice(contentStart, contentEnd).trim();
    if (!rawSegment) continue;

    const nextTs =
      i + 1 < matches.length
        ? parseTsMs(matches[i + 1][1], matches[i + 1][2], matches[i + 1][3])
        : hardCeilingMs;

    const openCount = (rawSegment.match(/[(\uFF08]/g) ?? []).length;
    const closeCount = (rawSegment.match(/[)\uFF09]/g) ?? []).length;
    const startsInParen = parenDepth > 0 || /^[(\uFF08]/.test(rawSegment);
    parenDepth = Math.max(0, parenDepth + openCount - closeCount);

    const cleanedToken = rawSegment.replace(/[(\uFF08)\uFF09]/g, '').trim();
    if (!cleanedToken) continue;

    words.push({
      id: startId + words.length,
      lineIndex,
      wordIndex: words.length,
      text: cleanedToken,
      startTimeMs: ts,
      endTimeMs: Math.min(hardCeilingMs, Math.max(ts + 75, nextTs)),
      lineEndTimeMs: nextSameTrackLineStartMs,
      track: startsInParen ? 'backing' : 'main'
    });
  }

  return words.length > 0
    ? words
    : interpolateWeightedWords(
        cleanText,
        lineIndex,
        lineStartMs,
        nextSameTrackLineStartMs,
        startId
      );
}

/**
 * Parses standard `.lrc` (`[mm:ss.xx]`), multi-timestamp lines, and Enhanced LRC (`<mm:ss.xx>`)
 * into sorted [LyricLine] objects, separating parenthetical backing vocals `(...)` / `（...）`
 * onto an independent `backing` track so ad-libs never cut off main lyrics.
 */
export function parseLrc(lrcContent: string, trackDurationMs = 0): LyricLine[] {
  if (!lrcContent || !lrcContent.trim()) return [];

  const rawEntries: RawLine[] = [];
  for (const rawLine of lrcContent.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const matches = Array.from(trimmed.matchAll(LINE_TS_REGEX));
    if (matches.length === 0) {
      if (META_TAG_REGEX.test(trimmed)) continue;
      continue;
    }

    const lastMatch = matches[matches.length - 1];
    const payload = trimmed.slice((lastMatch.index ?? 0) + lastMatch[0].length).trim();
    const cleanText = payload.replace(WORD_TS_REGEX, '').trim();
    if (!cleanText) continue;

    const isBackingOnly = PURE_BACKING_LINE_REGEX.test(cleanText);

    for (const m of matches) {
      rawEntries.push({
        timeMs: parseTsMs(m[1], m[2], m[3]),
        rawText: payload,
        cleanText,
        isBackingOnly
      });
    }
  }

  if (rawEntries.length === 0) return [];
  rawEntries.sort((a, b) => a.timeMs - b.timeMs);

  const lines: LyricLine[] = [];
  let nextWordId = 1;

  for (let i = 0; i < rawEntries.length; i++) {
    const current = rawEntries[i];

    // Crucial backing-vocal fix: when computing endTimeMs for a MAIN line, skip standalone
    // backing-only ad-lib lines `(yeah, yeah)` so ad-libs never cut short the main lyric line!
    let nextSameTrackStart: number | undefined;
    for (let j = i + 1; j < rawEntries.length; j++) {
      if (rawEntries[j].timeMs <= current.timeMs) continue;
      if (current.isBackingOnly === rawEntries[j].isBackingOnly) {
        nextSameTrackStart = rawEntries[j].timeMs;
        break;
      }
    }

    const defaultDuration = current.isBackingOnly ? 2_800 : 4_200;
    const defaultEnd = current.timeMs + defaultDuration;
    const nextLineStartMs =
      nextSameTrackStart !== undefined
        ? nextSameTrackStart
        : trackDurationMs > current.timeMs
          ? Math.min(trackDurationMs, defaultEnd)
          : defaultEnd;

    const lineIndex = lines.length;
    const words = parseEnhancedWords(
      current.rawText,
      current.cleanText,
      lineIndex,
      current.timeMs,
      nextLineStartMs,
      nextWordId
    );
    if (words.length === 0) continue;
    nextWordId += words.length;

    lines.push({
      index: lineIndex,
      timeMs: current.timeMs,
      endTimeMs: nextLineStartMs,
      text: current.cleanText,
      isBackingOnly: current.isBackingOnly,
      words
    });
  }

  return lines;
}

export function parsePlainLyricsFallback(plainLyrics: string, trackDurationMs: number): LyricLine[] {
  const rows = plainLyrics
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (rows.length === 0) return [];

  const totalMs = trackDurationMs > 10_000 ? trackDurationMs : rows.length * 3_200;
  const stepMs = Math.max(1_400, Math.min(5_000, Math.round(totalMs / rows.length)));

  let nextWordId = 1;
  return rows.map((text, idx) => {
    const start = idx * stepMs;
    const end = start + stepMs;
    const words = interpolateWeightedWords(text, idx, start, end, nextWordId);
    nextWordId += words.length;
    return {
      index: idx,
      timeMs: start,
      endTimeMs: end,
      text,
      isBackingOnly: PURE_BACKING_LINE_REGEX.test(text),
      words
    };
  });
}

export function flattenTimedWords(lines: LyricLine[], trackFilter?: VocalTrack): TimedWord[] {
  const flat: TimedWord[] = [];
  for (const line of lines) {
    for (const w of line.words) {
      if (!trackFilter || w.track === trackFilter) {
        flat.push(w);
      }
    }
  }
  flat.sort((a, b) => a.startTimeMs - b.startTimeMs || a.id - b.id);
  return flat;
}

export function findActiveWordIndex(words: TimedWord[], positionMs: number): number {
  if (words.length === 0 || positionMs < words[0].startTimeMs) return -1;
  let low = 0;
  let high = words.length - 1;
  let ans = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (words[mid].startTimeMs <= positionMs) {
      ans = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return ans;
}

export function findActiveLineIndex(lines: LyricLine[], positionMs: number): number {
  if (lines.length === 0 || positionMs < lines[0].timeMs) return -1;
  let low = 0;
  let high = lines.length - 1;
  let ans = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (lines[mid].timeMs <= positionMs) {
      ans = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return ans;
}

export const DEMO_TRACK_DURATION_MS = 28_000;
export const DEMO_TRACK_LRC = `
[00:00.20]Feel the love burning (yeah, oh!) through the midnight sky
[00:03.30]Ice cold rain falling (falling down) unconditionally
[00:06.60]Stop and freeze in the stars (floating in depth)
[00:09.80]My heart is broken, watch the flames rise high
[00:13.20]Extraordinary fire glowing through the dark
[00:16.50]Fly up to heaven (let's go!) across your screen
[00:19.80]Hallucinating dreams right above the bar
[00:23.00]Zero setup Windows sync (echoes) wherever you are
[00:25.60]RyxMp live in true 3D depth
`.trim();
