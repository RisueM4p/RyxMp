export interface SpawnPoint {
  x: number;
  y: number;
  rotationDeg: number;
}

export interface SpawnBounds {
  cursorX: number;
  cursorY: number;
  viewportWidth: number;
  viewportHeight: number;
  minRadiusPx: number;
  maxRadiusPx: number;
  estimatedWordWidthPx: number;
  estimatedWordHeightPx: number;
  recentPoints: Array<{ x: number; y: number }>;
  rng?: () => number;
}

export interface PreciseSpawnInput {
  cursorX: number;
  cursorY: number;
  viewportWidth: number;
  viewportHeight: number;
  estimatedWordWidthPx: number;
  estimatedWordHeightPx: number;
  rng?: () => number;
}

/**
 * Spawns a word directly at the exact live cursor tip (bypassing radial scatter),
 * anchored cleanly just above the pointer tip so the cursor arrow never obscures the text,
 * while clamping safely inside viewport edges.
 */
export function computePreciseCursorSpawnPoint(input: PreciseSpawnInput): SpawnPoint {
  const rng = input.rng ?? Math.random;
  const halfW = Math.max(44, input.estimatedWordWidthPx / 2);
  const halfH = Math.max(22, input.estimatedWordHeightPx / 2);
  const padX = Math.min(halfW + 14, input.viewportWidth * 0.25);
  const padY = Math.min(halfH + 14, input.viewportHeight * 0.25);

  const minX = padX;
  const maxX = Math.max(minX, input.viewportWidth - padX);
  const minY = padY;
  const maxY = Math.max(minY, input.viewportHeight - padY);

  // Tiny consistent anchor lift above the pointer tip so the arrow never blocks the word
  const tipClearanceY = Math.min(34, halfH + 8);
  const targetX = clamp(input.cursorX, minX, maxX);
  const targetY = clamp(input.cursorY - tipClearanceY, minY, maxY);
  const rotationDeg = Number(((rng() * 8) - 4).toFixed(2));

  return {
    x: Math.round(targetX),
    y: Math.round(targetY),
    rotationDeg
  };
}

/**
 * Computes a randomized radial spawn point around the current cursor position:
 * - Stays strictly outside [minRadiusPx] so words never sit directly on top of the pointer tip
 * - Clamps inside monitor edges using the estimated word size so text never clips off-screen
 * - Maximizes spacing from recently spawned words so consecutive words don't overlap unreadably
 */
export function computeRadialSpawnPoint(input: SpawnBounds): SpawnPoint {
  const rng = input.rng ?? Math.random;
  const minR = Math.max(24, input.minRadiusPx);
  const maxR = Math.max(minR + 16, input.maxRadiusPx);

  const halfW = Math.max(48, input.estimatedWordWidthPx / 2);
  const halfH = Math.max(24, input.estimatedWordHeightPx / 2);
  const padX = Math.min(halfW + 18, input.viewportWidth * 0.25);
  const padY = Math.min(halfH + 18, input.viewportHeight * 0.25);

  const minX = padX;
  const maxX = Math.max(minX, input.viewportWidth - padX);
  const minY = padY;
  const maxY = Math.max(minY, input.viewportHeight - padY);

  let bestX = clamp(input.cursorX + minR, minX, maxX);
  let bestY = clamp(input.cursorY - minR * 0.6, minY, maxY);
  let bestScore = -Infinity;

  const recent = input.recentPoints.slice(-6);

  for (let attempt = 0; attempt < 18; attempt++) {
    const angle = rng() * Math.PI * 2;
    const radius = minR + rng() * (maxR - minR);
    const rawX = input.cursorX + Math.cos(angle) * radius;
    const rawY = input.cursorY + Math.sin(angle) * radius;

    const clampedX = clamp(rawX, minX, maxX);
    const clampedY = clamp(rawY, minY, maxY);

    const distFromCursor = Math.hypot(clampedX - input.cursorX, clampedY - input.cursorY);
    const pointerPenalty = distFromCursor < minR * 0.82 ? -10_000 : 0;

    let minRecentDist = 9999;
    for (const prev of recent) {
      const d = Math.hypot(clampedX - prev.x, clampedY - prev.y);
      if (d < minRecentDist) minRecentDist = d;
    }

    const score = pointerPenalty + Math.min(minRecentDist, 220) + rng() * 12;
    if (score > bestScore) {
      bestScore = score;
      bestX = clampedX;
      bestY = clampedY;
    }
  }

  const rotationDeg = Number(((rng() * 16) - 8).toFixed(2)); // -8deg to +8deg
  return {
    x: Math.round(bestX),
    y: Math.round(bestY),
    rotationDeg
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
