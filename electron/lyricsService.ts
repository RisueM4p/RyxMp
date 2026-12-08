import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface ResolvedWord {
  id: number;
  lineIndex: number;
  wordIndex: number;
  text: string;
  startTimeMs: number;
  endTimeMs: number;
  lineEndTimeMs: number;
  track: 'main' | 'backing';
}

export interface ResolvedLyricLine {
  index: number;
  timeMs: number;
  endTimeMs: number;
  text: string;
  isBackingOnly?: boolean;
  words: ResolvedWord[];
}

export type LyricSourceProvider =
  | 'Lyrics+ (Apple/QQ Word-Sync)'
  | 'NetEase YRC Word-Sync'
  | 'LRCLIB Enhanced Word-Sync'
  | 'LRCLIB Line-Sync'
  | 'LRCLIB Plain'
  | 'Demo';

export interface LyricsLookupResponse {
  status: 'found' | 'instrumental' | 'not-found';
  fromCache: boolean;
  hasWordTimestamps: boolean;
  provider?: LyricSourceProvider;
  /** Pre-parsed exact word-level lines (from Lyrics+ / NetEase YRC) when available */
  wordSyncedLines?: ResolvedLyricLine[] | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  reason?: string;
}

interface CachedTrackLyricsFile {
  cacheVersion: number;
  trackKey: string;
  trackName: string;
  artistName: string;
  durationSec: number;
  status: 'found' | 'instrumental';
  hasWordTimestamps: boolean;
  provider: LyricSourceProvider;
  wordSyncedLines: ResolvedLyricLine[] | null;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  cachedAt: number;
}

interface LrclibApiRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

interface LyricsPlusApiResponse {
  type?: string;
  metadata?: { source?: string };
  lyrics?: Array<{
    time?: number;
    duration?: number;
    text?: string;
    element?: { isBackground?: boolean };
    syllabus?: Array<{
      time?: number;
      duration?: number;
      text?: string;
    }>;
  }>;
}

interface NetEaseSearchResponse {
  result?: {
    songs?: Array<{
      id: number;
      name: string;
      duration: number;
      artists?: Array<{ name: string }>;
    }>;
  };
}

interface NetEaseLyricResponse {
  yrc?: { lyric?: string };
  lrc?: { lyric?: string };
}

interface RawToken {
  text: string;
  startTimeMs: number;
  endTimeMs: number;
  endsWithSpace: boolean;
}

const CACHE_VERSION = 4;
const DURATION_TOLERANCE_SEC = 2.0;
const ENHANCED_INLINE_WORD_REGEX = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/;
const YRC_LINE_REGEX = /^\[(\d+),(\d+)\](.*)$/;
const YRC_TOKEN_REGEX = /\((\d+),(\d+)(?:,\d+)?\)([^(]*)/g;

export class LyricsService {
  private readonly cacheDir: string;

  constructor() {
    this.cacheDir = path.join(app.getPath('userData'), 'word-lyrics-cache');
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    } catch {
      // ignore
    }
  }

  async fetchLyrics(params: {
    trackKey: string;
    title: string;
    artist: string;
    album: string;
    durationMs: number;
  }): Promise<LyricsLookupResponse> {
    const { trackKey, title, artist, album, durationMs } = params;
    const durationSec = durationMs > 0 ? durationMs / 1000 : 0;

    // 1. Instant per-track local JSON cache lookup
    const cached = this.readTrackCache(trackKey);
    if (cached && cached.cacheVersion === CACHE_VERSION) {
      return {
        status: cached.status,
        fromCache: true,
        hasWordTimestamps: cached.hasWordTimestamps,
        provider: cached.provider,
        wordSyncedLines: cached.wordSyncedLines,
        syncedLyrics: cached.syncedLyrics,
        plainLyrics: cached.plainLyrics
      };
    }

    const cleanTitle = this.normalizeTitle(title);
    const primaryArtist = artist.split(/[,;&]/)[0]?.trim() || artist.trim();

    // 2. Query ALL word-level & line-level sources in parallel:
    //    - LyricsPlus v2 (Apple Music / QQ Music word-synced karaoke)
    //    - NetEase Cloud Music YRC (word-by-word karaoke)
    //    - LRCLIB /api/get & /api/search (Enhanced LRC or line-level .lrc)
    const [lyricsPlusResult, netEaseYrcResult, lrclibResult] = await Promise.all([
      this.fetchLyricsPlusWordSync(cleanTitle, primaryArtist, album.trim(), Math.round(durationSec)),
      this.fetchNetEaseYrcWordSync(cleanTitle, primaryArtist, durationSec),
      this.fetchLrclibBest(cleanTitle, primaryArtist, album.trim(), durationSec)
    ]);

    // Priority 1: LRCLIB Enhanced LRC (if inline `<mm:ss.xx>` tags exist within ±2s)
    if (
      lrclibResult &&
      lrclibResult.syncedLyrics &&
      ENHANCED_INLINE_WORD_REGEX.test(lrclibResult.syncedLyrics)
    ) {
      return this.persistAndReturn(trackKey, title, artist, durationSec, {
        status: 'found',
        hasWordTimestamps: true,
        provider: 'LRCLIB Enhanced Word-Sync',
        wordSyncedLines: null,
        syncedLyrics: lrclibResult.syncedLyrics,
        plainLyrics: lrclibResult.plainLyrics ?? null
      });
    }

    // Priority 2: LyricsPlus Word-Synced (Apple Music / QQ Music real word timestamps)
    if (lyricsPlusResult && lyricsPlusResult.length > 0) {
      return this.persistAndReturn(trackKey, title, artist, durationSec, {
        status: 'found',
        hasWordTimestamps: true,
        provider: 'Lyrics+ (Apple/QQ Word-Sync)',
        wordSyncedLines: lyricsPlusResult,
        syncedLyrics: lrclibResult?.syncedLyrics ?? null,
        plainLyrics: lrclibResult?.plainLyrics ?? null
      });
    }

    // Priority 3: NetEase Cloud Music YRC Word-Synced
    if (netEaseYrcResult && netEaseYrcResult.length > 0) {
      return this.persistAndReturn(trackKey, title, artist, durationSec, {
        status: 'found',
        hasWordTimestamps: true,
        provider: 'NetEase YRC Word-Sync',
        wordSyncedLines: netEaseYrcResult,
        syncedLyrics: lrclibResult?.syncedLyrics ?? null,
        plainLyrics: lrclibResult?.plainLyrics ?? null
      });
    }

    // Priority 4: LRCLIB Line-Synced (will pair with Live Audio Vocal-Onset Aligner!)
    if (lrclibResult) {
      if (lrclibResult.instrumental) {
        return this.persistAndReturn(trackKey, title, artist, durationSec, {
          status: 'instrumental',
          hasWordTimestamps: false,
          provider: 'LRCLIB Line-Sync',
          wordSyncedLines: null,
          syncedLyrics: null,
          plainLyrics: null
        });
      }

      if (lrclibResult.syncedLyrics || lrclibResult.plainLyrics) {
        return this.persistAndReturn(trackKey, title, artist, durationSec, {
          status: 'found',
          hasWordTimestamps: false,
          provider: lrclibResult.syncedLyrics ? 'LRCLIB Line-Sync' : 'LRCLIB Plain',
          wordSyncedLines: null,
          syncedLyrics: lrclibResult.syncedLyrics ?? null,
          plainLyrics: lrclibResult.plainLyrics ?? null
        });
      }
    }

    return {
      status: 'not-found',
      fromCache: false,
      hasWordTimestamps: false,
      wordSyncedLines: null,
      syncedLyrics: null,
      plainLyrics: null,
      reason: `No lyrics found across Word-Sync or LRCLIB for "${cleanTitle}"`
    };
  }

  private async fetchLyricsPlusWordSync(
    title: string,
    artist: string,
    album: string,
    durationSec: number
  ): Promise<ResolvedLyricLine[] | null> {
    try {
      const url = new URL('https://lyricsplus.prjktla.my.id/v2/lyrics/get');
      url.searchParams.set('title', title);
      if (artist) url.searchParams.set('artist', artist);
      if (album) url.searchParams.set('album', album);
      if (durationSec > 0) url.searchParams.set('duration', String(durationSec));

      const res = await this.fetchWithTimeout(url.toString(), {
        headers: { 'User-Agent': 'RyxMp/1.4.0 (Windows Desktop)' }
      });
      if (!res.ok) return null;

      const data = (await res.json()) as LyricsPlusApiResponse;
      if (!Array.isArray(data.lyrics) || data.lyrics.length === 0) return null;

      const wordBearingLines = data.lyrics.filter(
        (l) => typeof l.time === 'number' && Array.isArray(l.syllabus) && l.syllabus.length > 0
      );
      // Require actual multi-word syllable/word timestamps (not just single-token lines)
      const totalTokens = wordBearingLines.reduce((acc, l) => acc + (l.syllabus?.length ?? 0), 0);
      if (wordBearingLines.length < 2 || totalTokens < wordBearingLines.length * 1.6) {
        return null;
      }

      return this.parseLyricsPlusLines(wordBearingLines);
    } catch {
      return null;
    }
  }

  private async fetchNetEaseYrcWordSync(
    title: string,
    artist: string,
    durationSec: number
  ): Promise<ResolvedLyricLine[] | null> {
    try {
      const query = artist ? `${title} ${artist}` : title;
      const searchUrl = new URL('https://music.163.com/api/search/get');
      searchUrl.searchParams.set('s', query);
      searchUrl.searchParams.set('type', '1');
      searchUrl.searchParams.set('limit', '5');

      const searchRes = await this.fetchWithTimeout(searchUrl.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          Referer: 'https://music.163.com/'
        }
      });
      if (!searchRes.ok) return null;

      const searchJson = (await searchRes.json()) as NetEaseSearchResponse;
      const songs = searchJson.result?.songs ?? [];
      if (songs.length === 0) return null;

      // Filter to NetEase songs within ±2s of Spotify track duration when duration is known
      const candidates =
        durationSec > 0
          ? songs
              .filter((s) => Math.abs(s.duration / 1000 - durationSec) <= DURATION_TOLERANCE_SEC)
              .sort(
                (a, b) =>
                  Math.abs(a.duration / 1000 - durationSec) -
                  Math.abs(b.duration / 1000 - durationSec)
              )
          : songs.slice(0, 2);

      for (const song of candidates.slice(0, 2)) {
        const lyricUrl = `https://music.163.com/api/song/lyric/v1?id=${song.id}&lv=1&yv=1&tv=-1`;
        const lyricRes = await this.fetchWithTimeout(lyricUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            Referer: 'https://music.163.com/'
          }
        });
        if (!lyricRes.ok) continue;

        const lyricJson = (await lyricRes.json()) as NetEaseLyricResponse;
        const yrc = lyricJson.yrc?.lyric;
        if (yrc && yrc.includes('(') && yrc.includes('[')) {
          const parsed = this.parseNetEaseYrc(yrc);
          if (parsed.length >= 2) {
            return parsed;
          }
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  private async fetchLrclibBest(
    cleanTitle: string,
    primaryArtist: string,
    album: string,
    durationSec: number
  ): Promise<LrclibApiRecord | null> {
    const [exactCandidate, searchCandidates] = await Promise.all([
      this.queryLrclibExact(cleanTitle, primaryArtist, album, Math.round(durationSec)),
      this.queryLrclibSearch(cleanTitle, primaryArtist)
    ]);

    const allCandidates: LrclibApiRecord[] = [];
    if (exactCandidate) allCandidates.push(exactCandidate);
    for (const item of searchCandidates) {
      if (
        !allCandidates.some(
          (existing) =>
            (existing.id && item.id && existing.id === item.id) ||
            (existing.syncedLyrics && existing.syncedLyrics === item.syncedLyrics)
        )
      ) {
        allCandidates.push(item);
      }
    }

    const usable = allCandidates.filter(
      (c) => Boolean(c.syncedLyrics?.trim()) || Boolean(c.plainLyrics?.trim()) || Boolean(c.instrumental)
    );
    if (usable.length === 0) return null;

    const withinDuration =
      durationSec > 0
        ? usable.filter(
            (c) =>
              typeof c.duration === 'number' &&
              Math.abs(c.duration - durationSec) <= DURATION_TOLERANCE_SEC
          )
        : usable;

    const pool = withinDuration.length > 0 ? withinDuration : usable;
    const byProximity = (a: LrclibApiRecord, b: LrclibApiRecord) => {
      if (durationSec <= 0) return 0;
      const dA = typeof a.duration === 'number' ? Math.abs(a.duration - durationSec) : 9999;
      const dB = typeof b.duration === 'number' ? Math.abs(b.duration - durationSec) : 9999;
      return dA - dB;
    };

    const enhanced = pool
      .filter((c) => Boolean(c.syncedLyrics && ENHANCED_INLINE_WORD_REGEX.test(c.syncedLyrics)))
      .sort(byProximity);
    if (enhanced.length > 0) return enhanced[0];

    const synced = pool.filter((c) => Boolean(c.syncedLyrics?.trim())).sort(byProximity);
    if (synced.length > 0) return synced[0];

    return [...pool].sort(byProximity)[0] ?? null;
  }

  private async queryLrclibExact(
    trackName: string,
    artistName: string,
    albumName: string,
    durationSec: number
  ): Promise<LrclibApiRecord | null> {
    try {
      const exactUrl = new URL('https://lrclib.net/api/get');
      exactUrl.searchParams.set('track_name', trackName);
      if (artistName) exactUrl.searchParams.set('artist_name', artistName);
      if (albumName) exactUrl.searchParams.set('album_name', albumName);
      if (durationSec > 0) exactUrl.searchParams.set('duration', String(durationSec));

      const res = await this.fetchWithTimeout(exactUrl.toString(), {
        headers: { 'User-Agent': 'RyxMp/1.4.0 (Windows Desktop)' }
      });
      if (!res.ok) return null;
      return (await res.json()) as LrclibApiRecord;
    } catch {
      return null;
    }
  }

  private async queryLrclibSearch(trackName: string, artistName: string): Promise<LrclibApiRecord[]> {
    try {
      const searchUrl = new URL('https://lrclib.net/api/search');
      searchUrl.searchParams.set('track_name', trackName);
      if (artistName) searchUrl.searchParams.set('artist_name', artistName);

      const res = await this.fetchWithTimeout(searchUrl.toString(), {
        headers: { 'User-Agent': 'RyxMp/1.4.0 (Windows Desktop)' }
      });
      if (!res.ok) return [];
      const list = (await res.json()) as LrclibApiRecord[];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  private parseLyricsPlusLines(
    rawLines: NonNullable<LyricsPlusApiResponse['lyrics']>
  ): ResolvedLyricLine[] {
    const sorted = [...rawLines]
      .map((l) => {
        const joined = (l.text ?? l.syllabus?.map((s) => s.text ?? '').join('') ?? '').trim();
        const isBackingOnly =
          Boolean(l.element?.isBackground) || /^\s*[(\uFF08].*[)\uFF09]\s*$/.test(joined);
        return { raw: l, isBackingOnly };
      })
      .sort((a, b) => (a.raw.time ?? 0) - (b.raw.time ?? 0));

    const lines: ResolvedLyricLine[] = [];
    let nextWordId = 1;

    for (let i = 0; i < sorted.length; i++) {
      const curr = sorted[i];
      const lineStart = curr.raw.time ?? 0;

      let nextSameStart: number | undefined;
      for (let j = i + 1; j < sorted.length; j++) {
        const t = sorted[j].raw.time ?? 0;
        if (t > lineStart && sorted[j].isBackingOnly === curr.isBackingOnly) {
          nextSameStart = t;
          break;
        }
      }

      const fallbackEnd = lineStart + Math.max(300, curr.raw.duration ?? 3000);
      const lineEndMs = nextSameStart ?? fallbackEnd;

      const rawTokens: RawToken[] = [];
      for (const s of curr.raw.syllabus ?? []) {
        if (typeof s.time !== 'number' || !s.text) continue;
        rawTokens.push({
          text: s.text,
          startTimeMs: s.time,
          endTimeMs: s.time + Math.max(50, s.duration ?? 150),
          endsWithSpace: /\s$/.test(s.text)
        });
      }

      const words = this.mergeTokens(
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

  private parseNetEaseYrc(yrcContent: string): ResolvedLyricLine[] {
    const rawLines: Array<{
      startMs: number;
      endMs: number;
      tokens: RawToken[];
      isBackingOnly: boolean;
    }> = [];

    for (const rawLine of yrcContent.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('{')) continue;
      const m = YRC_LINE_REGEX.exec(trimmed);
      if (!m) continue;

      const lineStart = parseInt(m[1], 10);
      const lineDur = parseInt(m[2], 10);
      const body = m[3];
      if (Number.isNaN(lineStart)) continue;

      const tokens: RawToken[] = [];
      for (const tm of body.matchAll(YRC_TOKEN_REGEX)) {
        const wStart = parseInt(tm[1], 10);
        const wDur = parseInt(tm[2], 10);
        const wText = tm[3] ?? '';
        if (Number.isNaN(wStart) || !wText) continue;
        tokens.push({
          text: wText,
          startTimeMs: wStart,
          endTimeMs: wStart + Math.max(50, Number.isNaN(wDur) ? 150 : wDur),
          endsWithSpace: /\s$/.test(wText)
        });
      }
      if (tokens.length > 0) {
        const joined = tokens.map((t) => t.text).join('').trim();
        rawLines.push({
          startMs: lineStart,
          endMs: lineStart + Math.max(300, Number.isNaN(lineDur) ? 2500 : lineDur),
          tokens,
          isBackingOnly: /^\s*[(\uFF08].*[)\uFF09]\s*$/.test(joined)
        });
      }
    }

    rawLines.sort((a, b) => a.startMs - b.startMs);
    const lines: ResolvedLyricLine[] = [];
    let nextWordId = 1;

    for (let i = 0; i < rawLines.length; i++) {
      const curr = rawLines[i];
      let nextSameStart: number | undefined;
      for (let j = i + 1; j < rawLines.length; j++) {
        if (rawLines[j].startMs > curr.startMs && rawLines[j].isBackingOnly === curr.isBackingOnly) {
          nextSameStart = rawLines[j].startMs;
          break;
        }
      }
      const lineEndMs = nextSameStart ?? curr.endMs;
      const words = this.mergeTokens(
        curr.tokens,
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

  private mergeTokens(
    tokens: RawToken[],
    lineIndex: number,
    lineEndTimeMs: number,
    startWordId: number,
    forceBacking = false
  ): ResolvedWord[] {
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
      const isPunct = /^[,.;:!?…'’")\]-]+$/.test(trimmed);

      if (!trimmed) {
        if (currentText) flush();
        continue;
      }

      if (!currentText) {
        currentText = trimmed;
        currentStart = tok.startTimeMs;
        currentEnd = tok.endTimeMs;
      } else if (isPunct || (!startsWithSpace && !tokens[i - 1].endsWithSpace)) {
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

    let parenDepth = forceBacking ? 1 : 0;
    const merged: ResolvedWord[] = [];
    for (const w of rawWords) {
      const openCount = (w.text.match(/[(\uFF08]/g) ?? []).length;
      const closeCount = (w.text.match(/[)\uFF09]/g) ?? []).length;
      const isBacking = forceBacking || parenDepth > 0 || /^[(\uFF08]/.test(w.text);
      if (!forceBacking) {
        parenDepth = Math.max(0, parenDepth + openCount - closeCount);
      }
      const display = w.text.replace(/[(\uFF08)\uFF09]/g, '').trim();
      if (!display) continue;
      merged.push({
        id: startWordId + merged.length,
        lineIndex,
        wordIndex: merged.length,
        text: display,
        startTimeMs: w.startTimeMs,
        endTimeMs: w.endTimeMs,
        lineEndTimeMs: Math.round(lineEndTimeMs),
        track: isBacking ? 'backing' : 'main'
      });
    }
    return merged;
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 5500): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeTitle(raw: string): string {
    return raw
      .replace(/\s*\(feat\.[^)]*\)/gi, '')
      .replace(/\s*\[feat\.[^\]]*\]/gi, '')
      .replace(/\s*\(ft\.[^)]*\)/gi, '')
      .replace(/\s*-\s*Remastered.*$/gi, '')
      .replace(/\s*-\s*Radio Edit.*$/gi, '')
      .trim();
  }

  private trackCacheFilePath(trackKey: string): string {
    const hash = crypto.createHash('sha1').update(trackKey).digest('hex');
    return path.join(this.cacheDir, `${hash}.json`);
  }

  private readTrackCache(trackKey: string): CachedTrackLyricsFile | null {
    try {
      const file = this.trackCacheFilePath(trackKey);
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as CachedTrackLyricsFile;
    } catch {
      return null;
    }
  }

  private persistAndReturn(
    trackKey: string,
    title: string,
    artist: string,
    durationSec: number,
    payload: {
      status: 'found' | 'instrumental';
      hasWordTimestamps: boolean;
      provider: LyricSourceProvider;
      wordSyncedLines: ResolvedLyricLine[] | null;
      syncedLyrics: string | null;
      plainLyrics: string | null;
    }
  ): LyricsLookupResponse {
    const record: CachedTrackLyricsFile = {
      cacheVersion: CACHE_VERSION,
      trackKey,
      trackName: title,
      artistName: artist,
      durationSec: Math.round(durationSec),
      ...payload,
      cachedAt: Date.now()
    };
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      fs.writeFileSync(this.trackCacheFilePath(trackKey), JSON.stringify(record), 'utf-8');
    } catch {
      // Ignore cache write errors
    }

    return {
      status: payload.status,
      fromCache: false,
      hasWordTimestamps: payload.hasWordTimestamps,
      provider: payload.provider,
      wordSyncedLines: payload.wordSyncedLines,
      syncedLyrics: payload.syncedLyrics,
      plainLyrics: payload.plainLyrics
    };
  }
}
