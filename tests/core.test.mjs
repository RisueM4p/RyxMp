import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countSyllables,
  parseLrc,
  flattenTimedWords,
  findActiveWordIndex,
  findActiveLineIndex,
  tokenizeWithBackingTracks
} from '../src/shared/lrcParser.ts';
import {
  parseNetEaseYrc,
  parseLyricsPlusWordLines
} from '../src/shared/wordLyricsParser.ts';
import { computeCursorLight3d } from '../src/shared/cursorLight3d.ts';
import {
  computePreciseCursorSpawnPoint,
  computeRadialSpawnPoint
} from '../src/shared/spawnMath.ts';
import {
  classifyBackingVoice,
  evaluateWordOverdrive
} from '../src/shared/kineticClassifier.ts';
import { getWordSemanticVibe } from '../src/shared/semanticVibe.ts';

test('parseLrc parses Enhanced LRC word-level timestamps natively', () => {
  const enhanced = '[00:02.00]<00:02.00>Cursor <00:02.45>locked <00:03.10>lyrics';
  const lines = parseLrc(enhanced, 10_000);

  assert.equal(lines.length, 1);
  assert.equal(lines[0].words.length, 3);
  assert.equal(lines[0].words[0].text, 'Cursor');
  assert.equal(lines[0].words[0].startTimeMs, 2_000);
  assert.equal(lines[0].words[1].text, 'locked');
  assert.equal(lines[0].words[1].startTimeMs, 2_450);
  assert.equal(lines[0].words[2].text, 'lyrics');
  assert.equal(lines[0].words[2].startTimeMs, 3_100);
});

test('parseLrc caps vocal singing window during long instrumental breaks and weights syllables + final word', () => {
  // 12-second instrumental gap after a short 4-word line
  const standard = `
[ar:Demo]
[00:01.00]I feel electricity, fade
[00:13.00]Next line starts here
  `.trim();

  const lines = parseLrc(standard, 20_000);
  assert.equal(lines.length, 2);

  const words = lines[0].words;
  assert.equal(words.length, 4);
  assert.equal(words[0].startTimeMs, 1_000);

  // Total syllables: I(1) + feel(1) + electricity(5) + fade(1) = 8 -> estimatedVocalMs = 8*240 = 1920ms
  // Must NOT stretch across the 12,000ms instrumental break!
  const lastWordEnd = words[words.length - 1].endTimeMs;
  const vocalSpan = lastWordEnd - words[0].startTimeMs;
  assert.ok(
    vocalSpan <= 2_200,
    `Expected vocal span capped near ~1920ms instead of stretching across 12s gap, got ${vocalSpan}ms`
  );
  assert.ok(lastWordEnd < 13_000, 'All words in Line 0 must finish strictly before Line 1 begins');

  // Syllable weighting: "electricity" has more syllables than "I"
  assert.ok(countSyllables('electricity') >= 4);
  const durI = words[0].endTimeMs - words[0].startTimeMs;
  const durElectricity = words[2].endTimeMs - words[2].startTimeMs;
  assert.ok(durElectricity > durI, `Expected electricity (${durElectricity}ms) > I (${durI}ms)`);

  // Final word ("fade", 1 syllable) gets sustained hold weight compared to "feel" (1 syllable)
  const durFeel = words[1].endTimeMs - words[1].startTimeMs;
  const durFade = words[3].endTimeMs - words[3].startTimeMs;
  assert.ok(durFade > durFeel, `Expected held final word fade (${durFade}ms) > feel (${durFeel}ms)`);

  const flat = flattenTimedWords(lines);
  assert.equal(findActiveWordIndex(flat, 999), -1);
  assert.equal(findActiveWordIndex(flat, 1_000), 0);
  assert.equal(findActiveWordIndex(flat, 13_000), 4);
});

test('parseLrc strictly caps words before closely spaced next lines', () => {
  const tight = `
[00:05.00]Fast short line
[00:06.00]Immediate next line
  `.trim();

  const lines = parseLrc(tight, 10_000);
  const line0Words = lines[0].words;
  const lastWord = line0Words[line0Words.length - 1];
  assert.ok(
    lastWord.endTimeMs <= 5_940,
    `Expected Line 0 to finish before Line 1 (6000ms), got ${lastWord.endTimeMs}ms`
  );
});

test('computeRadialSpawnPoint stays outside pointer clearance and inside screen bounds', () => {
  const cursorX = 960;
  const cursorY = 540;
  const pt = computeRadialSpawnPoint({
    cursorX,
    cursorY,
    viewportWidth: 1920,
    viewportHeight: 1080,
    minRadiusPx: 50,
    maxRadiusPx: 140,
    estimatedWordWidthPx: 120,
    estimatedWordHeightPx: 42,
    recentPoints: []
  });

  const dist = Math.hypot(pt.x - cursorX, pt.y - cursorY);
  assert.ok(dist >= 44 && dist <= 145, `Expected radial distance inside ring, got ${dist}`);
  assert.ok(pt.rotationDeg >= -8 && pt.rotationDeg <= 8);

  const cornerPt = computeRadialSpawnPoint({
    cursorX: 5,
    cursorY: 5,
    viewportWidth: 1920,
    viewportHeight: 1080,
    minRadiusPx: 50,
    maxRadiusPx: 140,
    estimatedWordWidthPx: 140,
    estimatedWordHeightPx: 44,
    recentPoints: []
  });

  assert.ok(cornerPt.x >= 70, `Expected x clamped inside viewport left edge, got ${cornerPt.x}`);
  assert.ok(cornerPt.y >= 30, `Expected y clamped inside viewport top edge, got ${cornerPt.y}`);
});

test('parseNetEaseYrc parses real word-level karaoke timestamps and merges punctuation', () => {
  const sampleYrc = `
{"t":0,"c":[{"tx":"Credit"}]}
[27360,1290](27360,240,0)I've (27600,90,0)been (27690,360,0)tryna (28050,600,0)call
[32820,4800](34740,900,0)love(35640,30,0), (35670,1950,0)maybe
  `.trim();

  const lines = parseNetEaseYrc(sampleYrc);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].words.length, 4);
  assert.equal(lines[0].words[0].text, "I've");
  assert.equal(lines[0].words[0].startTimeMs, 27360);
  assert.equal(lines[0].words[3].text, 'call');
  assert.equal(lines[0].words[3].startTimeMs, 28050);

  // Comma token attaches cleanly to "love"
  assert.equal(lines[1].words.length, 2);
  assert.equal(lines[1].words[0].text, 'love,');
  assert.equal(lines[1].words[0].startTimeMs, 34740);
  assert.equal(lines[1].words[1].text, 'maybe');
  assert.equal(lines[1].words[1].startTimeMs, 35670);
  assert.equal(findActiveLineIndex(lines, 33000), 1);
});

test('parseLyricsPlusWordLines parses Apple/QQ syllabus word timestamps accurately', () => {
  const lines = parseLyricsPlusWordLines([
    {
      time: 1621,
      duration: 6360,
      syllabus: [
        { time: 1587, duration: 266, text: 'Your ' },
        { time: 1853, duration: 661, text: 'words ' },
        { time: 2514, duration: 235, text: 'are ' },
        { time: 2749, duration: 830, text: 'paper ' },
        { time: 3579, duration: 638, text: 'thin, ' }
      ]
    }
  ]);

  assert.equal(lines.length, 1);
  assert.equal(lines[0].words.length, 5);
  assert.equal(lines[0].words[0].text, 'Your');
  assert.equal(lines[0].words[0].startTimeMs, 1587);
  assert.equal(lines[0].words[4].text, 'thin,');
  assert.equal(lines[0].words[4].startTimeMs, 3579);
});

test('splits parenthetical backing vocals cleanly without cutting off main lyrics', () => {
  const tokens = tokenizeWithBackingTracks("I'm falling down (falling down) （yeah）");
  assert.deepEqual(
    tokens.map((t) => `${t.track}:${t.text}`),
    [
      "main:I'm",
      'main:falling',
      'main:down',
      'backing:falling',
      'backing:down',
      'backing:yeah'
    ]
  );

  // Standalone backing ad-lib line right after a main line must NOT truncate the main line's endTimeMs
  const lrc = `
[00:10.00]I'm falling down
[00:10.60](falling down)
[00:14.00]Right now
  `.trim();
  const lines = parseLrc(lrc, 20_000);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].isBackingOnly, false);
  assert.equal(lines[0].endTimeMs, 14_000, 'Main line must extend to next MAIN line (14000ms), not ad-lib (10600ms)');
  assert.equal(lines[1].isBackingOnly, true);
  assert.ok(lines[1].words.every((w) => w.track === 'backing'));
});

test('computeCursorLight3d computes depth blur, 3D transform, and directional cast shadow', () => {
  const front = computeCursorLight3d({
    wordX: 800,
    wordY: 500,
    zDepth: 120,
    baseRotZ: -3,
    cursorX: 600,
    cursorY: 400,
    viewportWidth: 1920,
    viewportHeight: 1080,
    lightIntensity: 1.0,
    glowColor: '#00F5FF',
    autoContrastOutline: true,
    textColor: '#FFFFFF'
  });

  const back = computeCursorLight3d({
    wordX: 800,
    wordY: 500,
    zDepth: -160,
    baseRotZ: 2,
    cursorX: 600,
    cursorY: 400,
    viewportWidth: 1920,
    viewportHeight: 1080,
    lightIntensity: 1.0,
    glowColor: '#00F5FF',
    autoContrastOutline: true,
    textColor: '#FFFFFF'
  });

  assert.ok(front.transform.includes('translate3d(') && front.transform.includes('120.0px'));
  assert.ok(!front.filter.includes('blur('), 'Front positive-Z word should stay razor sharp');
  assert.ok(back.filter.includes('blur('), 'Back negative-Z word should have atmospheric depth blur');
  assert.ok(front.textShadow.includes('rgba(0, 245, 255,'), 'Should include directional glow color rim');
});

test('computePreciseCursorSpawnPoint anchors right at cursor tip without radial scatter', () => {
  const pt = computePreciseCursorSpawnPoint({
    cursorX: 740,
    cursorY: 420,
    viewportWidth: 1920,
    viewportHeight: 1080,
    estimatedWordWidthPx: 140,
    estimatedWordHeightPx: 40
  });
  assert.equal(pt.x, 740);
  assert.ok(pt.y < 420 && pt.y >= 386, `Expected consistent tip lift just above cursor, got ${pt.y}`);

  // Edge clamp at far-left / top
  const clamped = computePreciseCursorSpawnPoint({
    cursorX: 4,
    cursorY: 6,
    viewportWidth: 1920,
    viewportHeight: 1080,
    estimatedWordWidthPx: 140,
    estimatedWordHeightPx: 40
  });
  assert.ok(clamped.x >= 70, `Expected clamped x inside left edge, got ${clamped.x}`);
  assert.ok(clamped.y >= 24, `Expected clamped y inside top edge, got ${clamped.y}`);
});

test('automatic overdrive and backing voice classifiers detect long/held words and hype vs echo ad-libs', () => {
  const normal = evaluateWordOverdrive('tonight', 320);
  assert.equal(normal.active, false);

  const longWord = evaluateWordOverdrive('unconditionally', 480);
  assert.equal(longWord.active, true);
  assert.equal(longWord.reason, 'long-word');
  assert.ok(longWord.energy >= 0.45);

  const heldNote = evaluateWordOverdrive('stay', 1_450);
  assert.equal(heldNote.active, true);
  assert.equal(heldNote.reason, 'held-note');

  const both = evaluateWordOverdrive('extraordinary', 1_200);
  assert.equal(both.active, true);
  assert.equal(both.reason, 'both');

  assert.equal(classifyBackingVoice('yeah'), 'hype');
  assert.equal(classifyBackingVoice('oh!'), 'hype');
  assert.equal(classifyBackingVoice('uh'), 'hype');
  assert.equal(classifyBackingVoice("let's"), 'hype');
  assert.equal(classifyBackingVoice('falling'), 'echo');
  assert.equal(classifyBackingVoice('anywhere'), 'echo');
});

test('getWordSemanticVibe classifies all semantic themes and leaves neutral words null', () => {
  assert.equal(getWordSemanticVibe('Love!')?.kind, 'love');
  assert.equal(getWordSemanticVibe('Love!')?.textColor, '#FF2A55');
  assert.equal(getWordSemanticVibe('heartbeat,')?.kind, 'love');

  assert.equal(getWordSemanticVibe('burning')?.kind, 'fire');
  assert.equal(getWordSemanticVibe('flame')?.glowColor, '#FF5E00');

  assert.equal(getWordSemanticVibe('frozen.')?.kind, 'ice');
  assert.equal(getWordSemanticVibe('tears')?.kind, 'ice');

  assert.equal(getWordSemanticVibe('midnight')?.kind, 'cosmic');
  assert.equal(getWordSemanticVibe('midnight')?.textColor, '#F3E8FF');
  assert.equal(getWordSemanticVibe('galaxy')?.glowColor, '#A855F7');

  assert.equal(getWordSemanticVibe('broken,')?.kind, 'broken');
  assert.equal(getWordSemanticVibe('shatter')?.kind, 'broken');

  assert.equal(getWordSemanticVibe('falling')?.kind, 'action-drop');
  assert.equal(getWordSemanticVibe('heaven')?.kind, 'action-rise');
  assert.equal(getWordSemanticVibe('freeze!')?.kind, 'action-freeze');

  // Neutral everyday words remain null (use user's chosen theme color)
  assert.equal(getWordSemanticVibe('walking'), null);
  assert.equal(getWordSemanticVibe('around'), null);
});
