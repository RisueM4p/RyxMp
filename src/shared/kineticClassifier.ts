export type BackingVoiceStyle = 'echo' | 'hype';

export interface OverdriveProfile {
  active: boolean;
  reason: 'none' | 'long-word' | 'held-note' | 'both';
  /** Normalized 0..1 intensity proportional to hold duration / structural length */
  energy: number;
  wordDurationMs: number;
}

export interface FontMorphFrame {
  fontFamily: string;
  fontStyle: 'normal' | 'italic';
  letterSpacing: string;
}

/**
 * Curated high-contrast typeface vault for rapid 50ms frame-cycled entrance morphs
 * on long/held overdrive words before snapping cleanly to the user's chosen font.
 */
export const OVERDRIVE_FONT_VAULT: FontMorphFrame[] = [
  {
    fontFamily: '"Arial Black", "Segoe UI Black", sans-serif',
    fontStyle: 'normal',
    letterSpacing: '-0.03em'
  },
  {
    fontFamily: 'Georgia, "Times New Roman", serif',
    fontStyle: 'italic',
    letterSpacing: '0.02em'
  },
  {
    fontFamily: 'Impact, "Arial Narrow", sans-serif',
    fontStyle: 'normal',
    letterSpacing: '0.04em'
  },
  {
    fontFamily: '"Cascadia Code", Consolas, monospace',
    fontStyle: 'normal',
    letterSpacing: '0.08em'
  },
  {
    fontFamily: '"Courier New", "Lucida Console", monospace',
    fontStyle: 'italic',
    letterSpacing: '0.05em'
  }
];

const HYPE_ADLIB_TOKENS = new Set([
  'yeah',
  'yea',
  'yuh',
  'yah',
  'aye',
  'ayy',
  'ay',
  'oh',
  'ooh',
  'oooh',
  'uh',
  'uhh',
  'huh',
  'woo',
  'wooo',
  'whoa',
  'woah',
  'hey',
  'yo',
  'go',
  'lets',
  "let's",
  'skrrt',
  'skrt',
  'ha',
  'haha',
  'nah',
  'what',
  'buh',
  'brr',
  'grr',
  'alright',
  'cmon',
  "c'mon",
  'check',
  'boom',
  'bang',
  'wait',
  'ok',
  'okay'
]);

/**
 * Automatically detects structurally long words (`>= 9` letters) or vocally held/sustained
 * notes (`>= 950ms`) to activate the Held-Note / Long-Word Overdrive engine.
 */
export function evaluateWordOverdrive(text: string, wordDurationMs: number): OverdriveProfile {
  const cleaned = text.replace(/[^a-zA-Z0-9\u00C0-\u024F\u3040-\u30FF\u4E00-\u9FFF]/g, '');
  const isLong = cleaned.length >= 9;
  const isHeld = wordDurationMs >= 950;

  if (!isLong && !isHeld) {
    return { active: false, reason: 'none', energy: 0, wordDurationMs };
  }

  const lengthEnergy = isLong ? Math.min(1, 0.45 + (cleaned.length - 9) * 0.1) : 0;
  const holdEnergy = isHeld ? Math.min(1, 0.45 + (wordDurationMs - 950) / 1450) : 0;
  const energy = Math.max(0.42, Math.min(1, Math.max(lengthEnergy, holdEnergy)));

  return {
    active: true,
    reason: isLong && isHeld ? 'both' : isHeld ? 'held-note' : 'long-word',
    energy,
    wordDurationMs
  };
}

/**
 * Automatically distinguishes short hype ad-libs (e.g. `(yeah)`, `(oh)`, `(uh)`, `(let's go)`)
 * from whispered / echoed harmonies (e.g. `(falling down)`, `(anywhere)`).
 */
export function classifyBackingVoice(wordText: string): BackingVoiceStyle {
  const normalized = wordText
    .toLowerCase()
    .replace(/[.,;:?…"'()（）]/g, '')
    .trim();

  if (!normalized) return 'echo';
  if (HYPE_ADLIB_TOKENS.has(normalized)) return 'hype';
  if (normalized.endsWith('!') && normalized.length <= 6) return 'hype';
  // Detect elongated hype interjections like "yeahhh", "ooohhh", "ayyyy", "wooo"
  if (/^(yea+h+|oo+h+|ay+e*|wo+o+|uh+h*|ha+h*a*)$/.test(normalized)) return 'hype';

  return 'echo';
}
