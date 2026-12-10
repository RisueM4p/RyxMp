export interface CursorLightInput {
  wordX: number;
  wordY: number;
  zDepth: number;
  baseRotZ: number;
  cursorX: number;
  cursorY: number;
  viewportWidth: number;
  viewportHeight: number;
  lightIntensity: number;
  glowColor: string;
  autoContrastOutline: boolean;
  textColor: string;
}

export interface ExtrusionPalette {
  near: string;
  mid: string;
  far: string;
}

export interface Spawn3dPose {
  initRotateX: number;
  initRotateY: number;
  overshootRotateX: number;
  overshootRotateY: number;
  restRotateX: number;
  restRotateY: number;
  oscRotateX: number;
  oscRotateY: number;
  baseRotZ: number;
  foregroundScale: number;
  zStart: number;
  zPeak: number;
  zRest: number;
  zFloat: number;
  zExit: number;
}

export interface CursorLightFrame {
  transform: string;
  textShadow: string;
  filter: string;
  lightVector: { ux: number; uy: number };
  extrusion: ExtrusionPalette;
  foregroundScale: number;
}

const STUDIO_KEY_UX = 0.62;
const STUDIO_KEY_UY = 0.78;

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'f').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [
    Number.isNaN(r) ? 255 : r,
    Number.isNaN(g) ? 255 : g,
    Number.isNaN(b) ? 255 : b
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.round(clamp(v, 0, 255))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === rn) {
    h = ((gn - bn) / d) % 6;
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h *= 60;
  if (h < 0) h += 360;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (h < 60) {
    rn = c;
    gn = x;
  } else if (h < 120) {
    rn = x;
    gn = c;
  } else if (h < 180) {
    gn = c;
    bn = x;
  } else if (h < 240) {
    gn = x;
    bn = c;
  } else if (h < 300) {
    rn = x;
    bn = c;
  } else {
    rn = c;
    bn = x;
  }
  return rgbToHex((rn + m) * 255, (gn + m) * 255, (bn + m) * 255);
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(2)})`;
}

export function getContrastOutlineColor(hexColor: string): string {
  const [r, g, b] = parseHexRgb(hexColor);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.48 ? 'rgba(15, 23, 42, 0.90)' : 'rgba(245, 250, 255, 0.92)';
}

/**
 * Derives a crisp, high-contrast 3-tone solid extrusion palette from the word's text color.
 * - White / near-white text -> deep slate/charcoal (#1E293B -> #0F172A)
 * - Saturated hues (e.g. red love #FF2A55) -> deep rich darkened shade (~#58081B)
 * - Very dark text -> cool slate bevel (#334155 -> #0F172A)
 */
export function computeExtrusionColors(hexColor: string): ExtrusionPalette {
  const [r, g, b] = parseHexRgb(hexColor);
  const [h, s, l] = rgbToHsl(r, g, b);

  if (l < 0.18) {
    return { near: '#334155', mid: '#1E293B', far: '#0F172A' };
  }

  if (s < 0.14 && l >= 0.72) {
    return { near: '#1E293B', mid: '#162032', far: '#0F172A' };
  }

  if (l > 0.86) {
    return {
      near: hslToHex(h, clamp(s * 0.65, 0.24, 0.56), 0.2),
      mid: hslToHex(h, clamp(s * 0.62, 0.22, 0.52), 0.15),
      far: hslToHex(h, clamp(s * 0.58, 0.2, 0.48), 0.11)
    };
  }

  return {
    near: hslToHex(h, clamp(s * 0.88, 0.35, 0.92), 0.23),
    mid: hslToHex(h, clamp(s * 0.86, 0.32, 0.89), 0.18),
    far: hslToHex(h, clamp(s * 0.82, 0.28, 0.85), 0.13)
  };
}

/**
 * Samples a foreground-biased 3D Z-depth in [-40px, +240px] (at zDepthSpread = 1.0),
 * with ~70% of main words spawning in positive forward Z-space and ~44% popping into
 * the bold foreground band (+120px to +240px).
 */
export function sampleForegroundZDepth(options: {
  isSecondaryBacking: boolean;
  isOverdrive: boolean;
  zDepthSpread: number;
  rng?: () => number;
}): number {
  const rng = options.rng ?? Math.random;
  const spread = clamp(options.zDepthSpread, 0.2, 1.6);

  if (options.isSecondaryBacking) {
    const rawZ = -40 - rng() * 60; // [-100, -40] cleanly behind foreground words
    return Math.round(clamp(rawZ * spread, -140, -20));
  }

  if (options.isOverdrive) {
    const rawZ = 120 + rng() * 120; // [+120, +240] bold hero foreground pop
    return Math.round(clamp(rawZ * spread, 60, 260));
  }

  const u = rng();
  let rawZ: number;
  if (u < 0.3) {
    // 30%: subtle depth [-40px .. 0px]
    rawZ = -40 + (u / 0.3) * 40;
  } else if (u < 0.56) {
    // 26%: mid-front [0px .. +120px]
    rawZ = ((u - 0.3) / 0.26) * 120;
  } else {
    // 44%: bold foreground [+120px .. +240px]
    rawZ = 120 + ((u - 0.56) / 0.44) * 120;
  }

  return Math.round(clamp(rawZ * spread, -80, 260));
}

/**
 * Bold foreground scale boost:
 * - Foreground words (+120px .. +240px) scale boldly from 1.15x up to 1.45x
 * - Mid-front words (0px .. +120px) scale smoothly from 1.00x to 1.15x
 * - Background words (< 0px) stay subtly recessed (0.88x .. 1.00x)
 */
export function computeForegroundScale(zDepth: number): number {
  if (zDepth >= 120) {
    const t = clamp((zDepth - 120) / 120, 0, 1);
    return round3(1.15 + t * 0.3);
  }
  if (zDepth >= 0) {
    return round3(1.0 + (zDepth / 120) * 0.15);
  }
  return round3(clamp(1.0 + (zDepth / 120) * 0.18, 0.88, 1.0));
}

/**
 * Computes crisp once-at-spawn 3D X/Y rotation & Z-pop trajectory for pure GPU CSS keyframes.
 * - Initial entrance tilt: rotateX in [-22deg, +22deg], rotateY in [-26deg, +26deg]
 * - Resting 3D angle: rotateX within ±8deg, rotateY within ±12deg
 * - Gentle 3D X/Y oscillation across the word's lifetime without chasing the mouse
 */
export function computeSpawn3dPose(
  zDepth: number,
  baseRotZ: number,
  rng: () => number = Math.random
): Spawn3dPose {
  const signX = rng() < 0.5 ? -1 : 1;
  const signY = rng() < 0.5 ? -1 : 1;

  const initRotateX = round2(signX * (11 + rng() * 11)); // ±[11..22] deg
  const initRotateY = round2(signY * (13 + rng() * 13)); // ±[13..26] deg

  const restRotateX = round2(-signX * (2.5 + rng() * 5.5)); // ±[2.5..8] deg
  const restRotateY = round2(-signY * (3.5 + rng() * 8.5)); // ±[3.5..12] deg

  const overshootRotateX = round2(clamp(restRotateX - signX * 3.2, -12, 12));
  const overshootRotateY = round2(clamp(restRotateY - signY * 4.2, -16, 16));

  const oscRotateX = round2(signX * (3.5 + rng() * 2.5));
  const oscRotateY = round2(signY * (5.0 + rng() * 3.5));

  const isForeground = zDepth >= 120;
  const foregroundScale = computeForegroundScale(zDepth);

  return {
    initRotateX,
    initRotateY,
    overshootRotateX,
    overshootRotateY,
    restRotateX,
    restRotateY,
    oscRotateX,
    oscRotateY,
    baseRotZ: round2(baseRotZ),
    foregroundScale,
    zStart: Math.round(zDepth - (isForeground ? 120 : 80)),
    zPeak: Math.round(Math.min(280, zDepth + (isForeground ? 32 : 16))),
    zRest: Math.round(zDepth),
    zFloat: Math.round(Math.min(280, zDepth + (isForeground ? 10 : 6))),
    zExit: Math.round(zDepth - 36)
  };
}

/**
 * Computes once-at-spawn 3D studio lighting, 5-step solid block extrusion, grounded ambient
 * cast shadow, and subtle 1px lit rim highlight—with zero blurry cyan halo and zero CSS filter
 * blur so words stay razor-sharp on both pure white and pitch-black screens at locked 60/120fps.
 */
export function computeCursorLight3d(input: CursorLightInput): CursorLightFrame {
  const depthNorm = clamp((input.zDepth + 40) / 280, 0, 1); // 0 = -40px, 1 = +240px
  const foregroundScale = computeForegroundScale(input.zDepth);

  // Snap light vector once from spawn cursor -> word (fallback to fixed studio top-left key light)
  const dx = input.wordX - input.cursorX;
  const dy = input.wordY - input.cursorY;
  const dist = Math.hypot(dx, dy);
  const ux = dist > 4 ? dx / dist : STUDIO_KEY_UX;
  const uy = dist > 4 ? dy / dist : STUDIO_KEY_UY;

  const extrusion = computeExtrusionColors(input.textColor);
  const shadows: string[] = [];

  // 1. Subtle 1px crisp rim highlight on the lit top/front edge (-ux, -uy)
  const rimAlpha = clamp(0.32 + input.lightIntensity * 0.4, 0.2, 0.88);
  shadows.push(
    `${(-ux * 1.0).toFixed(2)}px ${(-uy * 1.0).toFixed(2)}px 0 rgba(255, 255, 255, ${rimAlpha.toFixed(2)})`
  );

  // 2. Crisp 1px contrast edge on non-extruded sides so white text stays sharp on pure white screens
  if (input.autoContrastOutline) {
    const outline = getContrastOutlineColor(input.textColor);
    const px = -uy;
    const py = ux;
    shadows.push(
      `${(-ux * 1.25).toFixed(2)}px ${(-uy * 1.25).toFixed(2)}px 0 ${outline}`,
      `${(px * 1.0).toFixed(2)}px ${(py * 1.0).toFixed(2)}px 0 ${outline}`,
      `${(-px * 1.0).toFixed(2)}px ${(-py * 1.0).toFixed(2)}px 0 ${outline}`
    );
  }

  // 3. 5-Step Solid 3D Block Extrusion (tight 1.05px–1.45px steps along shadow direction, 0px blur)
  const stepPx = 1.05 + depthNorm * 0.4;
  for (let step = 1; step <= 5; step++) {
    const sx = (ux * step * stepPx).toFixed(2);
    const sy = (uy * step * stepPx).toFixed(2);
    const stepColor = step <= 2 ? extrusion.near : step === 3 ? extrusion.mid : extrusion.far;
    shadows.push(`${sx}px ${sy}px 0 ${stepColor}`);
  }

  // 4. Grounded Ambient Cast Shadow (single soft dark directional shadow away from spawn light)
  const castX = ux * (6 + depthNorm * 6);
  const castY = 10 + uy * (4 + depthNorm * 4);
  const castAlpha = clamp(0.45 + input.lightIntensity * 0.1, 0.44, 0.65);
  shadows.push(
    `${castX.toFixed(1)}px ${castY.toFixed(1)}px 24px rgba(0, 0, 0, ${castAlpha.toFixed(2)})`
  );

  // Static preview / snapshot 3D transform (zero cursor parallax offset)
  const rotY = clamp(-ux * (10 + depthNorm * 8), -18, 18);
  const rotX = clamp(uy * (8 + depthNorm * 6), -14, 14);
  const transform =
    `translate3d(0px, 0px, ${input.zDepth.toFixed(1)}px) ` +
    `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) ` +
    `rotateZ(${input.baseRotZ.toFixed(2)}deg) scale(${foregroundScale.toFixed(3)})`;

  return {
    transform,
    textShadow: shadows.join(', '),
    filter: 'none',
    lightVector: { ux, uy },
    extrusion,
    foregroundScale
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
