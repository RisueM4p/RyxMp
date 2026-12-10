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
import {
  computeCursorLight3d,
  computeExtrusionColors,
  computeForegroundScale,
  computeSpawn3dPose,
  sampleForegroundZDepth
} from '../src/shared/cursorLight3d.ts';
import {
  computePreciseCursorSpawnPoint,
  computeRadialSpawnPoint
} from '../src/shared/spawnMath.ts';
import {
  classifyBackingVoice,
  evaluateWordOverdrive
} from '../src/shared/kineticClassifier.ts';
import { getWordSemanticVibe } from '../src/shared/semanticVibe.ts';
import {
  buildWordId,
  markSupersededLineExiting,
  pruneExpiredWords,
  resolveHandoverExitDurationMs,
  resolveHandoverExitGroup
} from '../src/shared/wordLifecycle.ts';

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

test('computeCursorLight3d renders crisp 5-step solid 3D extrusion, grounded cast shadow, and zero blur filter', () => {
  const whiteFront = computeCursorLight3d({
    wordX: 800,
    wordY: 500,
    zDepth: 200,
    baseRotZ: -3,
    cursorX: 600,
    cursorY: 400,
    viewportWidth: 1920,
    viewportHeight: 1080,
    lightIntensity: 1.0,
    glowColor: '#00F5FF',
    autoContrastOutline: false,
    textColor: '#FFFFFF'
  });

  const loveWord = computeCursorLight3d({
    wordX: 800,
    wordY: 500,
    zDepth: 160,
    baseRotZ: 2,
    cursorX: 600,
    cursorY: 400,
    viewportWidth: 1920,
    viewportHeight: 1080,
    lightIntensity: 1.0,
    glowColor: '#FF2A55',
    autoContrastOutline: true,
    textColor: '#FF2A55'
  });

  // Zero cursor parallax translation & zero filter blur
  assert.ok(whiteFront.transform.includes('translate3d(0px, 0px, 200.0px)'));
  assert.equal(whiteFront.filter, 'none');
  assert.equal(loveWord.filter, 'none');

  // No blurry washed-out cyan halo
  assert.ok(!whiteFront.textShadow.includes('rgba(0, 245, 255,'), 'Must not emit blurry cyan halo');

  // White text uses deep slate/charcoal extrusion (#1E293B -> #0F172A)
  assert.equal(whiteFront.extrusion.near, '#1E293B');
  assert.equal(whiteFront.extrusion.far, '#0F172A');
  assert.ok(whiteFront.textShadow.includes('#1E293B'));
  assert.ok(whiteFront.textShadow.includes('#0F172A'));

  // 1 crisp rim + 5 solid extrusion steps + 1 grounded ambient shadow = 7 layers when outline is off
  const shadowLayers = whiteFront.textShadow.split(/,\s*(?=-?\d+(?:\.\d+)?px)/);
  assert.equal(shadowLayers.length, 7, `Expected 7 shadow layers (rim + 5 extrusion + ambient), got ${shadowLayers.length}`);
  assert.ok(whiteFront.textShadow.includes('24px rgba(0, 0, 0, 0.55)'));

  // Red love words extrude in deep crimson
  const lovePalette = computeExtrusionColors('#FF2A55');
  assert.ok(loveWord.textShadow.includes(lovePalette.near));
  assert.ok(loveWord.textShadow.includes(lovePalette.far));
  assert.notEqual(lovePalette.near, '#1E293B');
});

test('sampleForegroundZDepth, computeForegroundScale, and computeSpawn3dPose enforce foreground bias and 3D X/Y rotation ranges', () => {
  // Deterministic sweep across [0, 1) to verify exact distribution
  const samples = [];
  for (let i = 0; i < 100; i++) {
    const u = (i + 0.5) / 100;
    samples.push(
      sampleForegroundZDepth({
        isSecondaryBacking: false,
        isOverdrive: false,
        zDepthSpread: 1.0,
        rng: () => u
      })
    );
  }
  const minZ = Math.min(...samples);
  const maxZ = Math.max(...samples);
  const positiveCount = samples.filter((z) => z > 0).length;
  const foregroundCount = samples.filter((z) => z >= 120).length;

  assert.ok(minZ >= -40 && maxZ <= 240, `Expected Z range [-40, +240], got [${minZ}, ${maxZ}]`);
  assert.ok(positiveCount >= 68 && positiveCount <= 72, `Expected ~70% positive Z, got ${positiveCount}%`);
  assert.ok(foregroundCount >= 40, `Expected substantial foreground pop (+120..+240), got ${foregroundCount}%`);

  // Foreground scale (+120px -> 1.15x, +240px -> 1.45x)
  assert.equal(computeForegroundScale(120), 1.15);
  assert.equal(computeForegroundScale(240), 1.45);
  assert.ok(computeForegroundScale(180) > 1.29 && computeForegroundScale(180) < 1.31);

  // Dynamic X & Y 3D tilt bounds
  for (let k = 0; k < 25; k++) {
    const pose = computeSpawn3dPose(180, -3);
    assert.ok(Math.abs(pose.initRotateX) >= 11 && Math.abs(pose.initRotateX) <= 22);
    assert.ok(Math.abs(pose.initRotateY) >= 13 && Math.abs(pose.initRotateY) <= 26);
    assert.ok(Math.abs(pose.restRotateX) <= 8);
    assert.ok(Math.abs(pose.restRotateY) <= 12);
    assert.ok(pose.zPeak > pose.zRest && pose.zStart < pose.zRest);
  }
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

test('wordLifecycle decouples previous-line words from instant unmount and runs smooth preset-aware exit windows', () => {
  const id0 = buildWordId(1, 0, 1200);
  const id1 = buildWordId(1, 1, 1450);
  const backingId = buildWordId(1, 2, 1500);
  assert.equal(id0, '1-0-1200');
  assert.equal(id1, '1-1-1450');

  const pool = [
    {
      wordId: id0,
      lineIndex: 1,
      track: 'main',
      preset: '3d-cursor-light',
      isExiting: false,
      exitDurationMs: 340,
      expiresAtPerf: 3000
    },
    {
      wordId: id1,
      lineIndex: 1,
      track: 'main',
      preset: 'glitch-vhs',
      isExiting: false,
      exitDurationMs: 280,
      expiresAtPerf: 3100
    },
    {
      wordId: backingId,
      lineIndex: 1,
      track: 'backing',
      preset: '3d-cursor-light',
      isExiting: false,
      exitDurationMs: 340,
      expiresAtPerf: 3200
    }
  ];

  // Line 2 begins at t = 2000ms: Line 1 main words stay mounted with isExiting = true (NOT deleted!)
  const handover = markSupersededLineExiting(pool, 2, 2000);
  assert.equal(handover.changed, true);
  assert.equal(handover.words.length, 3, 'Must keep all previous-line words mounted during handover exit');
  assert.equal(handover.words[0].isExiting, true);
  assert.equal(handover.words[1].isExiting, true);
  assert.equal(handover.words[2].isExiting, false, 'Independent backing track stays unaffected');
  assert.ok(handover.words[0].expiresAtPerf >= 2340 && handover.words[0].expiresAtPerf <= 2400);
  assert.ok(handover.words[1].expiresAtPerf >= 2280 && handover.words[1].expiresAtPerf <= 2340);

  // Mid-exit (t = 2200ms): all words are still mounted and animating out
  const midPrune = pruneExpiredWords(handover.words, 2200);
  assert.equal(midPrune.words.length, 3);

  // After glitch exit completes (t = 2320ms): glitch word unmounts, 3D word still finishing
  const afterGlitch = pruneExpiredWords(handover.words, 2320);
  assert.equal(afterGlitch.words.length, 2);
  assert.equal(afterGlitch.words[0].wordId, id0);

  // After 3D exit completes (t = 2390ms): both Line 1 main words unmounted, backing still alive
  const afterAll = pruneExpiredWords(handover.words, 2390);
  assert.equal(afterAll.words.length, 1);
  assert.equal(afterAll.words[0].wordId, backingId);

  // Preset exit groups & durations (280ms–350ms)
  assert.equal(resolveHandoverExitGroup('3d-cursor-light'), '3d');
  assert.equal(resolveHandoverExitGroup('kinetic-pop'), 'impact');
  assert.equal(resolveHandoverExitGroup('bass-shockwave'), 'impact');
  assert.equal(resolveHandoverExitGroup('type-impact'), 'impact');
  assert.equal(resolveHandoverExitGroup('glitch-vhs'), 'glitch');
  assert.equal(resolveHandoverExitGroup('float-dissolve'), 'float');
  assert.equal(resolveHandoverExitGroup('liquid-chrome'), 'float');
  assert.equal(resolveHandoverExitGroup('kinetic-ribbon'), 'float');
  for (const preset of [
    '3d-cursor-light',
    'kinetic-pop',
    'bass-shockwave',
    'type-impact',
    'glitch-vhs',
    'float-dissolve',
    'liquid-chrome',
    'kinetic-ribbon'
  ]) {
    const dur = resolveHandoverExitDurationMs(preset);
    assert.ok(dur >= 280 && dur <= 350, `Expected exit duration 280..350ms for ${preset}, got ${dur}`);
  }
});
