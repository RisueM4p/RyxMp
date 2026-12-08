export type SemanticVibeKind =
  | 'love'
  | 'fire'
  | 'ice'
  | 'cosmic'
  | 'broken'
  | 'action-drop'
  | 'action-rise'
  | 'action-freeze';

export interface SemanticVibe {
  kind: SemanticVibeKind;
  /** Override text color (null for action-only physics that keep user's theme color) */
  textColor: string | null;
  /** Optional CSS linear-gradient text fill */
  gradient: string | null;
  /** Override glow / highlight accent color */
  glowColor: string | null;
}

const LOVE_WORDS = new Set([
  'love',
  'loved',
  'loving',
  'lover',
  'lovers',
  'heart',
  'hearts',
  'heartbeat',
  'heartbreak',
  'kiss',
  'kissed',
  'kissing',
  'kisses',
  'darling',
  'desire',
  'desires',
  'red',
  'blood',
  'rose',
  'roses',
  'passion',
  'romance',
  'romantic',
  'crimson',
  'adore'
]);

const FIRE_WORDS = new Set([
  'fire',
  'fires',
  'burn',
  'burned',
  'burning',
  'burns',
  'burnt',
  'flame',
  'flames',
  'hot',
  'heat',
  'sun',
  'sunlight',
  'wild',
  'rage',
  'blaze',
  'blazing',
  'inferno',
  'spark',
  'sparks',
  'ignite',
  'fiery',
  'ember',
  'embers'
]);

const ICE_WORDS = new Set([
  'cold',
  'colder',
  'coldest',
  'ice',
  'icy',
  'frozen',
  'snow',
  'snowing',
  'winter',
  'tears',
  'cry',
  'crying',
  'cried',
  'cries',
  'rain',
  'raining',
  'ocean',
  'blue',
  'lonely',
  'frost',
  'glacial',
  'chill',
  'chills',
  'shiver'
]);

const COSMIC_WORDS = new Set([
  'night',
  'nights',
  'midnight',
  'dark',
  'darkness',
  'shadow',
  'shadows',
  'moon',
  'moonlight',
  'star',
  'stars',
  'starlight',
  'sky',
  'skies',
  'dream',
  'dreams',
  'dreaming',
  'galaxy',
  'galaxies',
  'void',
  'space',
  'cosmos',
  'cosmic',
  'nebula',
  'universe',
  'eclipse'
]);

const BROKEN_WORDS = new Set([
  'broken',
  'break',
  'breaking',
  'broke',
  'shatter',
  'shattered',
  'shattering',
  'tear',
  'tearing',
  'torn',
  'hurt',
  'hurts',
  'hurting',
  'pain',
  'painful',
  'lie',
  'lies',
  'lied',
  'lying',
  'fake',
  'crash',
  'crashed',
  'crashing',
  'fade',
  'faded',
  'fading',
  'scar',
  'scars',
  'bleed',
  'bleeding',
  'glitch'
]);

const ACTION_DROP_WORDS = new Set([
  'fall',
  'falling',
  'falls',
  'fell',
  'drop',
  'dropping',
  'dropped',
  'drops',
  'sink',
  'sinking',
  'sank',
  'down',
  'dive',
  'diving',
  'plunge',
  'tumble'
]);

const ACTION_RISE_WORDS = new Set([
  'fly',
  'flying',
  'flew',
  'flies',
  'high',
  'higher',
  'highest',
  'rise',
  'rising',
  'rose',
  'up',
  'heaven',
  'heavens',
  'soar',
  'soaring',
  'float',
  'floating',
  'lift',
  'ascend',
  'levitate'
]);

const ACTION_FREEZE_WORDS = new Set([
  'stop',
  'stopped',
  'stopping',
  'freeze',
  'freezing',
  'wait',
  'waiting',
  'waited',
  'still',
  'pause',
  'paused',
  'halt',
  'hold'
]);

/**
 * Fast, lightweight O(1) keyword & stem classifier that detects iconic lyrical themes
 * and returns bespoke color, gradient, glow, and motion overrides.
 * Returns `null` for everyday words so they retain the user's chosen theme color.
 */
export function getWordSemanticVibe(rawWord: string): SemanticVibe | null {
  const clean = rawWord
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
    .replace(/['’](s|m|re|ve|ll|d|t)$/g, '');

  if (!clean) return null;

  if (LOVE_WORDS.has(clean)) {
    return {
      kind: 'love',
      textColor: '#FF2A55',
      gradient: null,
      glowColor: '#FF2A55'
    };
  }

  if (FIRE_WORDS.has(clean)) {
    return {
      kind: 'fire',
      textColor: '#FFD000',
      gradient: null,
      glowColor: '#FF5E00'
    };
  }

  if (ICE_WORDS.has(clean)) {
    return {
      kind: 'ice',
      textColor: '#E0F2FE',
      gradient: null,
      glowColor: '#38BDF8'
    };
  }

  if (COSMIC_WORDS.has(clean)) {
    return {
      kind: 'cosmic',
      textColor: '#F3E8FF',
      gradient: null,
      glowColor: '#A855F7'
    };
  }

  if (BROKEN_WORDS.has(clean)) {
    return {
      kind: 'broken',
      textColor: '#F43F5E',
      gradient: null,
      glowColor: '#FF1E6E'
    };
  }

  if (ACTION_DROP_WORDS.has(clean)) {
    return {
      kind: 'action-drop',
      textColor: null,
      gradient: null,
      glowColor: null
    };
  }

  if (ACTION_RISE_WORDS.has(clean)) {
    return {
      kind: 'action-rise',
      textColor: null,
      gradient: null,
      glowColor: null
    };
  }

  if (ACTION_FREEZE_WORDS.has(clean)) {
    return {
      kind: 'action-freeze',
      textColor: null,
      gradient: null,
      glowColor: '#93C5FD'
    };
  }

  return null;
}
