import type { LyricLine, TimedWord, VocalTrack } from './types';

const YRC_LINE_REGEX = /^\[(\d+),(\d+)\](.*)$/;
const YRC_TOKEN_REGEX = /\((\d+),(\d+)(?:,\d+)?\)([^(]*)/g;

export interface LyricsPlusSyllabus {
  time?: number;
  duration?: number;
  text?: string;
}

export interface LyricsPlusLine {
  time?: number;
  duration?: number;
  text?: string;
  syllabus?: LyricsPlusSyllabus[];
  element?: {
    isBackground?: boolean;
    singer?: string;
  };
}

interface RawWordToken {
  text: string;
  startTimeMs: number;
  endTimeMs: number;
  endsWithSpace: boolean;
}

function mergeSyllableTokensToWords(
  tokens: RawWordToken[],
  lineIndex: number,
  lineEndTimeMs: number,
  startWordId: number,
  forceBacking = false
): TimedWord[] {
  if (tokens.length === 0) return [];

  const rawWords: Array<{ text: string; startTimeMs: number; endTimeMs: number }> = [];
  let currentText = '';
  let currentStart = 0;
  let currentEnd = 0;

  const flush = () => {
    const trimmed = currentText.trim();
    if (!trimmed) return;
    rawWords.push({
      text: trimmed,
      startTimeMs: Math.max(0, Math.round(currentStart)),
      endTimeMs: Math.max(Math.round(currentStart) + 60, Math.round(currentEnd))
    });
    currentText = '';
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const cleaned = tok.text.replace(/\u00A0/g, ' ');
    const trimmed = cleaned.trim();
    const startsWithSpace = /^\s/.test(cleaned);
    const isStandalonePunctuation = /^[,.;:!?…'’")\]-]+$/.test(trimmed);

    if (!trimmed) {
      if (currentText) flush();
      continue;
    }

    if (!currentText) {
      currentText = trimmed;
      currentStart = tok.startTimeMs;
      currentEnd = tok.endTimeMs;
    } else if (isStandalonePunctuation || (!startsWithSpace && !tokens[i - 1].endsWithSpace)) {
      currentText += trimmed;
      currentEnd = Math.max(currentEnd, tok.endTimeMs);
    } else {
      flush();
      currentText = trimmed;
      currentStart = tok.startTimeMs;
      currentEnd = tok.endTimeMs;
    }

    if (tok.endsWithSpace) {
      const nextTrimmed = tokens[i + 1]?.text.replace(/\u00A0/g, ' ').trim() ?? '';
      if (!/^[,.;:!?…]+$/.test(nextTrimmed)) {
        flush();
      }
    }
  }
  flush();

  // Tag parenthetical backing vocals `(...)` / `（...）` independently
  let parenDepth = forceBacking ? 1 : 0;
  const timedWords: TimedWord[] = [];

  for (const w of rawWords) {
    const openCount = (w.text.match(/[(\uFF08]/g) ?? []).length;
    const closeCount = (w.text.match(/[)\uFF09]/g) ?? []).length;
    const isBacking: boolean = forceBacking || parenDepth > 0 || /^[(\uFF08]/.test(w.text);
    if (!forceBacking) {
      parenDepth = Math.max(0, parenDepth + openCount - closeCount);
    }

    const display = w.text.replace(/[(\uFF08)\uFF09]/g, '').trim();
    if (!display) continue;

    const track: VocalTrack = isBacking ? 'backing' : 'main';
    timedWords.push({
      id: startWordId + timedWords.length,
      lineIndex,
      wordIndex: timedWords.length,
      text: display,
      startTimeMs: w.startTimeMs,
      endTimeMs: w.endTimeMs,
      lineEndTimeMs: Math.round(lineEndTimeMs),
      track
    });
  }

  return timedWords;
}

export function parseNetEaseYrc(yrcContent: string): LyricLine[] {
  if (!yrcContent || !yrcContent.trim()) return [];

  const parsedLines: Array<{
    startMs: number;
    endMs: number;
    rawTokens: RawWordToken[];
    isBackingOnly: boolean;
  }> = [];

  for (const rawLine of yrcContent.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('{')) continue;

    const lineMatch = YRC_LINE_REGEX.exec(trimmed);
    if (!lineMatch) continue;

    const lineStart = parseInt(lineMatch[1], 10);
    const lineDur = parseInt(lineMatch[2], 10);
    const body = lineMatch[3];
    if (Number.isNaN(lineStart)) continue;

    const rawTokens: RawWordToken[] = [];
    for (const m of body.matchAll(YRC_TOKEN_REGEX)) {
      const wStart = parseInt(m[1], 10);
      const wDur = parseInt(m[2], 10);
      const wText = m[3] ?? '';
      if (Number.isNaN(wStart) || !wText) continue;
      rawTokens.push({
        text: wText,
        startTimeMs: wStart,
        endTimeMs: wStart + Math.max(50, Number.isNaN(wDur) ? 150 : wDur),
        endsWithSpace: /\s$/.test(wText)
      });
    }

    if (rawTokens.length > 0) {
      const joined = rawTokens.map((t) => t.text).join('').trim();
      parsedLines.push({
        startMs: lineStart,
        endMs: lineStart + Math.max(300, Number.isNaN(lineDur) ? 2500 : lineDur),
        rawTokens,
        isBackingOnly: /^\s*[(\uFF08].*[)\uFF09]\s*$/.test(joined)
      });
    }
  }

  parsedLines.sort((a, b) => a.startMs - b.startMs);

  const lines: LyricLine[] = [];
  let nextWordId = 1;

  for (let i = 0; i < parsedLines.length; i++) {
    const curr = parsedLines[i];
    let nextSameStart: number | undefined;
    for (let j = i + 1; j < parsedLines.length; j++) {
      if (parsedLines[j].startMs > curr.startMs && parsedLines[j].isBackingOnly === curr.isBackingOnly) {
        nextSameStart = parsedLines[j].startMs;
        break;
      }
    }
    const lineEndMs = nextSameStart ?? curr.endMs;

    const words = mergeSyllableTokensToWords(
      curr.rawTokens,
      lines.length,
      lineEndMs,
      nextWordId,
      curr.isBackingOnly
    );
    if (words.length === 0) continue;

    nextWordId += words.length;
    lines.push({
      index: lines.length,
      timeMs: curr.startMs,
      endTimeMs: lineEndMs,
      text: words.map((w) => w.text).join(' '),
      isBackingOnly: words.every((w) => w.track === 'backing'),
      words
    });
  }

  return lines;
}

export function parseLyricsPlusWordLines(rawLines: LyricsPlusLine[]): LyricLine[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) return [];

  const sorted = rawLines
    .filter((l) => typeof l.time === 'number' && Array.isArray(l.syllabus) && l.syllabus.length > 0)
    .map((l) => {
      const joined = (l.text ?? l.syllabus?.map((s) => s.text ?? '').join('') ?? '').trim();
      const isBackingOnly =
        Boolean(l.element?.isBackground) || /^\s*[(\uFF08].*[)\uFF09]\s*$/.test(joined);
      return { raw: l, isBackingOnly };
    })
    .sort((a, b) => (a.raw.time ?? 0) - (b.raw.time ?? 0));

  const lines: LyricLine[] = [];
  let nextWordId = 1;

  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    const lineStart = curr.raw.time ?? 0;

    let nextSameStart: number | undefined;
    for (let j = i + 1; j < sorted.length; j++) {
      const candidateTime = sorted[j].raw.time ?? 0;
      if (candidateTime > lineStart && sorted[j].isBackingOnly === curr.isBackingOnly) {
        nextSameStart = candidateTime;
        break;
      }
    }

    const fallbackEnd = lineStart + Math.max(300, curr.raw.duration ?? 3000);
    const lineEndMs = nextSameStart ?? fallbackEnd;

    const rawTokens: RawWordToken[] = [];
    for (const s of curr.raw.syllabus ?? []) {
      if (typeof s.time !== 'number' || !s.text) continue;
      rawTokens.push({
        text: s.text,
        startTimeMs: s.time,
        endTimeMs: s.time + Math.max(50, s.duration ?? 150),
        endsWithSpace: /\s$/.test(s.text)
      });
    }

    const words = mergeSyllableTokensToWords(
      rawTokens,
      lines.length,
      lineEndMs,
      nextWordId,
      curr.isBackingOnly
    );
    if (words.length === 0) continue;

    nextWordId += words.length;
    lines.push({
      index: lines.length,
      timeMs: lineStart,
      endTimeMs: lineEndMs,
      text: words.map((w) => w.text).join(' '),
      isBackingOnly: words.every((w) => w.track === 'backing'),
      words
    });
  }

  return lines;
}
