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

export interface CursorLightFrame {
  transform: string;
  textShadow: string;
  filter: string;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'f').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 245;
  const b = parseInt(full.slice(4, 6), 16) || 255;
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(2)})`;
}

export function getContrastOutlineColor(hexColor: string): string {
  const clean = hexColor.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'f').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 255;
  const g = parseInt(full.slice(2, 4), 16) || 255;
  const b = parseInt(full.slice(4, 6), 16) || 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.48 ? 'rgba(8, 10, 18, 0.94)' : 'rgba(245, 250, 255, 0.92)';
}

/**
 * Computes real-time 60/120fps 3D camera parallax, inverse tilt, directional specular rim glow,
 * stacked 3D letter extrusion, atmospheric depth blur, and rotating cast shadows relative to
 * the live cursor acting as both 3D perspective camera and point light source.
 */
export function computeCursorLight3d(input: CursorLightInput): CursorLightFrame {
  const vw = Math.max(1, input.viewportWidth);
  const vh = Math.max(1, input.viewportHeight);
  const depthNorm = clamp((input.zDepth + 180) / 320, 0, 1); // 0 = deep back, 1 = close front

  // 1. Cursor-as-Camera Parallax & Inverse 3D Tilt (closer words shift more than distant words)
  const nx = (input.cursorX / vw - 0.5) * 2;
  const ny = (input.cursorY / vh - 0.5) * 2;
  const parallaxX = -nx * (input.zDepth * 0.15);
  const parallaxY = -ny * (input.zDepth * 0.15);

  const tiltScale = 0.42 + depthNorm * 0.58;
  const rotY = clamp((input.cursorX - input.wordX) / 26, -22, 22) * tiltScale;
  const rotX = clamp(-(input.cursorY - input.wordY) / 26, -18, 18) * tiltScale;

  const transform =
    `translate3d(${parallaxX.toFixed(1)}px, ${parallaxY.toFixed(1)}px, ${input.zDepth.toFixed(1)}px) ` +
    `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(${input.baseRotZ.toFixed(2)}deg)`;

  // 2. Cursor-as-Light Vector & Distance Attenuation
  const dx = input.wordX - input.cursorX;
  const dy = input.wordY - input.cursorY;
  const dist = Math.hypot(dx, dy);
  const ux = dist > 0.5 ? dx / dist : 0.707;
  const uy = dist > 0.5 ? dy / dist : 0.707;

  const falloff = 1 / (1 + Math.pow(dist / 420, 1.35));
  const effLight = clamp(input.lightIntensity * (0.24 + 0.96 * falloff), 0.1, 2.0);

  const shadows: string[] = [];

  // 2a. Directional Specular Rim Highlight on the side facing the cursor (-ux, -uy)
  shadows.push(
    `${(-ux * 2.1).toFixed(1)}px ${(-uy * 2.1).toFixed(1)}px ${(4 + effLight * 6).toFixed(1)}px ` +
      `rgba(255, 255, 255, ${clamp(0.24 + effLight * 0.52, 0.14, 0.94).toFixed(2)})`
  );
  shadows.push(
    `${(-ux * 3.4).toFixed(1)}px ${(-uy * 3.4).toFixed(1)}px ${(11 + effLight * 15).toFixed(1)}px ` +
      hexToRgba(input.glowColor, clamp(0.24 + effLight * 0.56, 0.14, 0.92))
  );

  // 2b. Optional crisp auto-contrast edge
  if (input.autoContrastOutline) {
    const outline = getContrastOutlineColor(input.textColor);
    shadows.push(`-1px -1px 0 ${outline}`, `1px -1px 0 ${outline}`, `-1px 1px 0 ${outline}`);
  }

  // 2c. Stacked 3D Extrusion Thickness (5 crisp layers opposite the cursor light vector)
  const extrusionScale = 0.85 + depthNorm * 0.55;
  for (let step = 1; step <= 5; step++) {
    const sx = (ux * step * 1.15 * extrusionScale).toFixed(1);
    const sy = (uy * step * 1.15 * extrusionScale).toFixed(1);
    const alpha = (0.92 - step * 0.07).toFixed(2);
    shadows.push(`${sx}px ${sy}px 0 rgba(10, 13, 26, ${alpha})`);
  }

  // 2d. Dynamic Rotating Cast Shadow (lengthens and rotates away from cursor in real time)
  const shadowFactor = 0.045 + depthNorm * 0.055;
  const shadowX = clamp(dx * shadowFactor, -48, 48);
  const shadowY = clamp(dy * shadowFactor, -48, 48);
  const shadowBlur = 11 + Math.min(28, dist * 0.038);
  const shadowAlpha = clamp(0.68 - depthNorm * 0.12, 0.35, 0.72);
  shadows.push(
    `${shadowX.toFixed(1)}px ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`
  );

  // 3. Atmospheric Depth Blur (words pushed into negative Z softly blur up to 1.5px) + Proximity Brightness
  const depthBlurPx = input.zDepth < 0 ? Math.min(1.5, (-input.zDepth / 180) * 1.5) : 0;
  const brightness = clamp(0.84 + depthNorm * 0.16 + effLight * 0.22, 0.75, 1.38);
  const filter =
    depthBlurPx > 0.04
      ? `blur(${depthBlurPx.toFixed(2)}px) brightness(${brightness.toFixed(3)})`
      : `brightness(${brightness.toFixed(3)})`;

  return {
    transform,
    textShadow: shadows.join(', '),
    filter
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
