import React, { useEffect, useMemo, useRef } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import {
  computeCursorLight3d,
  getContrastOutlineColor,
  hexToRgba,
  type Spawn3dPose
} from '../shared/cursorLight3d';
import {
  OVERDRIVE_FONT_VAULT,
  type BackingVoiceStyle
} from '../shared/kineticClassifier';
import type { SemanticVibe } from '../shared/semanticVibe';
import type { CursorLyricSettings, EffectPreset, VocalTrack } from '../shared/types';
import { resolveHandoverExitGroup } from '../shared/wordLifecycle';

export interface SpawnedWordInstance {
  /** Unique persistent pool identifier: `${lineIndex}-${wordIndex}-${spawnTimestamp}` */
  wordId: string;
  uid: string;
  lineIndex: number;
  wordIndex: number;
  spawnTimestamp: number;
  track: VocalTrack;
  text: string;
  /** Exact screen coordinate locked at spawn time — NEVER follows cursor afterward */
  x: number;
  y: number;
  /** Cursor coordinate captured once at spawn time to snap the initial light angle */
  spawnCursorX: number;
  spawnCursorY: number;
  /** Foreground-biased 3D Z-depth layer (-40px back to +240px close in front) */
  zDepth: number;
  /** Baked once-at-spawn 3D X/Y tilt, oscillation & Z-pop trajectory */
  pose3d: Spawn3dPose;
  rotationDeg: number;
  preset: EffectPreset;
  lifetimeMs: number;
  wordDurationMs: number;
  overdrive: boolean;
  overdriveEnergy: number;
  backingStyle: BackingVoiceStyle;
  stereoDir: number;
  /** Automatic Semantic Word-Vibe override (null when off or everyday word) */
  vibe: SemanticVibe | null;
  isLineFinal: boolean;
  /** True when superseded by an incoming line to trigger smooth preset-aware exit */
  isExiting: boolean;
  exitDurationMs: number;
  /** Random ±1 vertical drift direction for impact preset handover exits */
  exitDriftSign: -1 | 1;
  expiresAtPerf: number;
}

export interface Word3dDomHandle {
  el: HTMLDivElement;
  preset: 'liquid-chrome';
  x: number;
  y: number;
  zDepth: number;
  rotationDeg: number;
  isBacking: boolean;
  textColor: string;
  glowColor: string;
}

interface KineticWordProps {
  word: SpawnedWordInstance;
  settings: CursorLyricSettings;
  register3dHandle?: (uid: string, handle: Word3dDomHandle | null) => void;
}

function buildTextStyle(
  settings: CursorLyricSettings,
  isSecondaryBacking: boolean,
  effectiveColor: string,
  effectiveGlow: string,
  vibeKind?: string
): MotionStyle {
  const outlineColor =
    vibeKind === 'cosmic'
      ? 'rgba(10, 5, 25, 0.94)'
      : getContrastOutlineColor(effectiveColor);
  const shadows: string[] = [];

  if (settings.autoContrastOutline || vibeKind === 'cosmic') {
    shadows.push(
      `-1.5px -1.5px 0 ${outlineColor}`,
      `1.5px -1.5px 0 ${outlineColor}`,
      `-1.5px 1.5px 0 ${outlineColor}`,
      `1.5px 1.5px 0 ${outlineColor}`,
      `0px 2px 0 ${outlineColor}`
    );
  }
  if (vibeKind === 'cosmic') {
    shadows.push(
      '0 2px 10px rgba(10, 5, 25, 0.9)',
      '0 0 14px rgba(233, 213, 255, 0.72)',
      '0 0 26px rgba(168, 85, 247, 0.92)'
    );
  } else if (vibeKind === 'fire') {
    shadows.push(
      '0 0 12px rgba(255, 208, 0, 0.85)',
      '0 0 26px rgba(255, 94, 0, 0.92)'
    );
  } else if (vibeKind === 'ice') {
    shadows.push(
      '0 0 12px rgba(224, 242, 254, 0.82)',
      '0 0 24px rgba(56, 189, 248, 0.88)'
    );
  } else if (effectiveGlow) {
    shadows.push(`0 0 18px ${hexToRgba(effectiveGlow, isSecondaryBacking ? 0.35 : 0.62)}`);
  }
  if (settings.dropShadow) {
    shadows.push('0 8px 22px rgba(0, 0, 0, 0.72)', '0 2px 6px rgba(0, 0, 0, 0.85)');
  }

  return {
    fontFamily: settings.fontFamily,
    fontSize: `${Math.round(settings.fontSizePx * (isSecondaryBacking ? 0.78 : 1))}px`,
    fontStyle: isSecondaryBacking ? 'italic' : 'normal',
    fontWeight: isSecondaryBacking ? 500 : 800,
    color: effectiveColor,
    textShadow: shadows.length > 0 ? shadows.join(', ') : undefined
  };
}

function renderWaveOrPlainText(
  displayText: string,
  overdrive: boolean,
  energy: number,
  vibeKind?: string
): React.ReactNode {
  if (!overdrive) {
    if (vibeKind === 'fire') {
      return <span className="vibe-fire-shimmer">{displayText}</span>;
    }
    if (vibeKind === 'cosmic') {
      return <span className="vibe-cosmic-twinkle">{displayText}</span>;
    }
    return displayText;
  }

  const ampPx = (3.4 + energy * 3.6).toFixed(1);
  const rotDeg = (2.2 + energy * 2.6).toFixed(1);
  const chars = Array.from(displayText);
  return (
    <span className="overdrive-tremor-wrap">
      {chars.map((ch, idx) => (
        <span
          key={idx}
          className="overdrive-char"
          style={
            {
              animationDelay: `${idx * 38}ms`,
              '--wave-amp': `${ampPx}px`,
              '--wave-rot': `${rotDeg}deg`
            } as React.CSSProperties
          }
        >
          {ch === ' ' ? '\u00A0' : ch}
        </span>
      ))}
    </span>
  );
}

/**
 * Computes semantic vibe Y-motion trajectory & extra scale curve when a keyword triggers
 * Love heartbeat, Ice gravity sink, Broken glitch stutter, or Action directional verbs.
 */
function resolveVibeMotion(
  vibeKind: string | undefined,
  defaultY: number[],
  defaultScale: number[],
  defaultTimes: number[]
): { y: number[]; scale: number[]; times: number[]; x?: number[] } {
  switch (vibeKind) {
    case 'love':
      // Double-thump heartbeat pulse: 1.0 -> 1.16 -> 1.04 -> 1.12 -> 1.0
      return {
        y: [8, -2, -4, -8, -16],
        scale: [0.5, 1.16, 1.04, 1.12, 0.96],
        times: [0, 0.14, 0.28, 0.44, 1]
      };
    case 'ice':
      // Slow, heavy downward gravity sink (+18px) as it fades
      return {
        y: [-4, 0, 8, 18, 26],
        scale: defaultScale,
        times: defaultTimes
      };
    case 'action-drop':
      // Accelerated downward drop (`fall`, `falling`, `drop`)
      return {
        y: [-8, 0, 14, 34, 54],
        scale: defaultScale,
        times: defaultTimes
      };
    case 'action-rise':
      // Buoyant upward lift (`fly`, `high`, `rise`, `up`, `heaven`)
      return {
        y: [16, -2, -22, -44, -66],
        scale: defaultScale,
        times: defaultTimes
      };
    case 'action-freeze':
      // Zero-drift dead-stop freeze in mid-air (`stop`, `freeze`, `wait`)
      return {
        y: [0, 0, 0, 0, 0],
        scale: [0.85, 1.04, 1.0, 1.0, 1.0],
        times: defaultTimes
      };
    case 'broken':
      // Rapid horizontal slice / shatter stutter
      return {
        y: defaultY,
        scale: [0.9, 1.06, 0.98, 1.02, 0.92],
        x: [0, -9, 7, -4, 5],
        times: [0, 0.1, 0.2, 0.72, 1]
      };
    default:
      return { y: defaultY, scale: defaultScale, times: defaultTimes };
  }
}

function clampDeg(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Builds once-at-spawn CSS custom properties and baked 3D extrusion text-shadow for the
 * GPU-composited 3D Cursor-Light preset. Zero mousemove or rAF mutations after spawn.
 */
function buildBaked3dWordStyle(params: {
  word: SpawnedWordInstance;
  settings: CursorLyricSettings;
  effectiveColor: string;
  effectiveGlow: string;
  durationSec: number;
  isOverdrive: boolean;
  vibeKind?: string;
}): React.CSSProperties {
  const { word, settings, effectiveColor, effectiveGlow, durationSec, isOverdrive, vibeKind } =
    params;
  const pose = word.pose3d;
  const fg = pose.foregroundScale;

  // Snap light angle ONCE at spawn time and bake 5-step solid extrusion + grounded ambient shadow
  const bakedLight = computeCursorLight3d({
    wordX: word.x,
    wordY: word.y,
    zDepth: word.zDepth,
    baseRotZ: word.rotationDeg,
    cursorX: word.spawnCursorX,
    cursorY: word.spawnCursorY,
    viewportWidth: window.innerWidth || 1920,
    viewportHeight: window.innerHeight || 1080,
    lightIntensity: settings.cursorLightIntensity,
    glowColor: effectiveGlow,
    autoContrastOutline: settings.autoContrastOutline,
    textColor: effectiveColor
  });

  // Scale curve (foreground +120..+240px words boldly scale 1.15x..1.45x at rest)
  let scales: [number, number, number, number, number, number];
  switch (vibeKind) {
    case 'love':
      scales = [fg * 0.5, fg * 1.16, fg * 1.03, fg * 1.12, fg * 1.0, fg * 0.92];
      break;
    case 'action-freeze':
      scales = [fg * 0.85, fg * 1.04, fg * 1.0, fg * 1.0, fg * 1.0, fg * 0.98];
      break;
    case 'broken':
      scales = [fg * 0.88, fg * 1.06, fg * 0.98, fg * 1.02, fg * 1.0, fg * 0.91];
      break;
    default:
      scales = isOverdrive
        ? [fg * 0.5, fg * 1.15, fg * 1.04, fg * 1.07, fg * 1.02, fg * 0.92]
        : [fg * 0.52, fg * 1.09, fg * 1.0, fg * 1.015, fg * 0.99, fg * 0.9];
      break;
  }

  // Y & X float trajectories
  let ys: [number, number, number, number, number, number];
  let xs: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  switch (vibeKind) {
    case 'love':
      ys = [8, -2, -4, -7, -11, -18];
      break;
    case 'ice':
      ys = [-4, 0, 6, 13, 20, 28];
      break;
    case 'action-drop':
      ys = [-8, 0, 12, 26, 40, 56];
      break;
    case 'action-rise':
      ys = [16, -2, -18, -34, -50, -68];
      break;
    case 'action-freeze':
      ys = [0, 0, 0, 0, 0, 0];
      break;
    case 'broken':
      ys = [8, -2, -6, -10, -14, -20];
      xs = [0, -9, 7, -4, 3, 5];
      break;
    default:
      ys = [10, -2, -6, -11, -16, -24];
      break;
  }

  // Snappy spring translateZ toward viewer
  const zs: [number, number, number, number, number, number] =
    vibeKind === 'action-freeze'
      ? [pose.zStart, pose.zRest, pose.zRest, pose.zRest, pose.zRest, pose.zRest]
      : [pose.zStart, pose.zPeak, pose.zRest, pose.zFloat, pose.zRest, pose.zExit];

  // Dynamic X & Y 3D tilt: crisp entrance (-22..+22 X, -26..+26 Y) -> spring settle (±8 X, ±12 Y) -> gentle 3D oscillation
  const rxs: [number, number, number, number, number, number] = [
    pose.initRotateX,
    pose.overshootRotateX,
    pose.restRotateX,
    clampDeg(pose.restRotateX + pose.oscRotateX, -14, 14),
    clampDeg(pose.restRotateX - pose.oscRotateX * 0.7, -14, 14),
    clampDeg(pose.restRotateX + pose.oscRotateX * 0.35, -14, 14)
  ];
  const rys: [number, number, number, number, number, number] = [
    pose.initRotateY,
    pose.overshootRotateY,
    pose.restRotateY,
    clampDeg(pose.restRotateY - pose.oscRotateY, -18, 18),
    clampDeg(pose.restRotateY + pose.oscRotateY * 0.7, -18, 18),
    clampDeg(pose.restRotateY - pose.oscRotateY * 0.4, -18, 18)
  ];
  const rzs: [number, number, number, number, number, number] = [
    pose.baseRotZ * 1.25,
    pose.baseRotZ,
    pose.baseRotZ,
    pose.baseRotZ * 0.92,
    pose.baseRotZ * 0.85,
    pose.baseRotZ * 0.7
  ];

  return {
    fontFamily: settings.fontFamily,
    fontSize: `${settings.fontSizePx}px`,
    fontStyle: 'normal',
    fontWeight: 800,
    color: effectiveColor,
    textShadow: bakedLight.textShadow,
    '--word-dur': `${durationSec.toFixed(3)}s`,
    '--tx-0': `${xs[0]}px`,
    '--tx-1': `${xs[1]}px`,
    '--tx-2': `${xs[2]}px`,
    '--tx-3': `${xs[3]}px`,
    '--tx-4': `${xs[4]}px`,
    '--tx-5': `${xs[5]}px`,
    '--ty-0': `${ys[0]}px`,
    '--ty-1': `${ys[1]}px`,
    '--ty-2': `${ys[2]}px`,
    '--ty-3': `${ys[3]}px`,
    '--ty-4': `${ys[4]}px`,
    '--ty-5': `${ys[5]}px`,
    '--tz-0': `${zs[0]}px`,
    '--tz-1': `${zs[1]}px`,
    '--tz-2': `${zs[2]}px`,
    '--tz-3': `${zs[3]}px`,
    '--tz-4': `${zs[4]}px`,
    '--tz-5': `${zs[5]}px`,
    '--rx-0': `${rxs[0].toFixed(2)}deg`,
    '--rx-1': `${rxs[1].toFixed(2)}deg`,
    '--rx-2': `${rxs[2].toFixed(2)}deg`,
    '--rx-3': `${rxs[3].toFixed(2)}deg`,
    '--rx-4': `${rxs[4].toFixed(2)}deg`,
    '--rx-5': `${rxs[5].toFixed(2)}deg`,
    '--ry-0': `${rys[0].toFixed(2)}deg`,
    '--ry-1': `${rys[1].toFixed(2)}deg`,
    '--ry-2': `${rys[2].toFixed(2)}deg`,
    '--ry-3': `${rys[3].toFixed(2)}deg`,
    '--ry-4': `${rys[4].toFixed(2)}deg`,
    '--ry-5': `${rys[5].toFixed(2)}deg`,
    '--rz-0': `${rzs[0].toFixed(2)}deg`,
    '--rz-1': `${rzs[1].toFixed(2)}deg`,
    '--rz-2': `${rzs[2].toFixed(2)}deg`,
    '--rz-3': `${rzs[3].toFixed(2)}deg`,
    '--rz-4': `${rzs[4].toFixed(2)}deg`,
    '--rz-5': `${rzs[5].toFixed(2)}deg`,
    '--sc-0': scales[0].toFixed(3),
    '--sc-1': scales[1].toFixed(3),
    '--sc-2': scales[2].toFixed(3),
    '--sc-3': scales[3].toFixed(3),
    '--sc-4': scales[4].toFixed(3),
    '--sc-5': scales[5].toFixed(3)
  } as React.CSSProperties;
}

export const KineticWord: React.FC<KineticWordProps> = React.memo(
  ({ word, settings, register3dHandle }) => {
    const isSecondaryBacking =
      word.track === 'backing' && settings.backingVocalsMode === 'separate';
    const isOverdrive = !isSecondaryBacking && word.overdrive;
    const vibe = word.vibe;
    const vibeKind = vibe?.kind;

    const effectiveColor = vibe?.textColor ?? settings.textColor;
    const effectiveGlow = vibe?.glowColor ?? settings.glowColor ?? '#00F5FF';

    const displayText = settings.uppercase ? word.text.toUpperCase() : word.text;
    const durationSec = Math.max(0.32, word.lifetimeMs / 1000);
    const attackTime = Math.min(0.11, Math.max(0.03, 0.042 / durationSec));
    const settleTime = Math.min(0.24, attackTime + 0.1);
    const baseStyle = buildTextStyle(
      settings,
      isSecondaryBacking,
      effectiveColor,
      effectiveGlow,
      vibeKind
    );

    const lightTargetRef = useRef<HTMLDivElement | null>(null);
    const morphTargetRef = useRef<HTMLDivElement | null>(null);

    // Only Liquid Chrome sweeps dynamically with cursor; 3D Cursor-Light is baked ONCE at spawn!
    const usesDynamic3dHandle = word.preset === 'liquid-chrome';

    // Bake 3D Cursor-Light extrusion, shadow & pure GPU 3D keyframe variables ONCE on spawn
    // (Depends only on immutable spawn properties so flipping `isExiting` never resets the child animation!)
    const baked3dStyle = useMemo(() => {
      if (word.preset !== '3d-cursor-light' || isSecondaryBacking) return undefined;
      return buildBaked3dWordStyle({
        word,
        settings,
        effectiveColor,
        effectiveGlow,
        durationSec,
        isOverdrive,
        vibeKind
      });
    }, [
      word.wordId,
      word.preset,
      word.x,
      word.y,
      word.spawnCursorX,
      word.spawnCursorY,
      word.zDepth,
      word.rotationDeg,
      word.pose3d,
      isSecondaryBacking,
      settings.fontFamily,
      settings.fontSizePx,
      settings.cursorLightIntensity,
      settings.autoContrastOutline,
      effectiveColor,
      effectiveGlow,
      durationSec,
      isOverdrive,
      vibeKind
    ]);

    // Register Liquid Chrome DOM handle (zero React re-renders; 3D Cursor-Light never registers!)
    useEffect(() => {
      if (!usesDynamic3dHandle || !register3dHandle) return;
      const el = lightTargetRef.current;
      if (!el) return;
      register3dHandle(word.wordId, {
        el,
        preset: 'liquid-chrome',
        x: word.x,
        y: word.y,
        zDepth: word.zDepth,
        rotationDeg: word.rotationDeg,
        isBacking: isSecondaryBacking,
        textColor: effectiveColor,
        glowColor: effectiveGlow
      });
      return () => {
        register3dHandle(word.wordId, null);
      };
    }, [
      usesDynamic3dHandle,
      word.wordId,
      word.x,
      word.y,
      word.zDepth,
      word.rotationDeg,
      isSecondaryBacking,
      effectiveColor,
      effectiveGlow,
      register3dHandle
    ]);

    // Rapid Kinetic Font-Morph (52ms frame cycle across first ~260ms on Held-Note / Long-Word Overdrive)
    useEffect(() => {
      if (!isOverdrive) return;
      const target = morphTargetRef.current ?? lightTargetRef.current;
      if (!target) return;

      const startPerf = performance.now();
      const stepMs = 52;
      const totalMorphMs = OVERDRIVE_FONT_VAULT.length * stepMs;
      let lastIdx = -1;
      let rafId = 0;

      const step = (now: number) => {
        const elapsed = now - startPerf;
        if (elapsed >= totalMorphMs) {
          target.style.fontFamily = settings.fontFamily;
          target.style.fontStyle = 'normal';
          target.style.letterSpacing = '-0.015em';
          return;
        }
        const idx = Math.min(OVERDRIVE_FONT_VAULT.length - 1, Math.floor(elapsed / stepMs));
        if (idx !== lastIdx) {
          lastIdx = idx;
          const frame = OVERDRIVE_FONT_VAULT[idx];
          target.style.fontFamily = frame.fontFamily;
          target.style.fontStyle = frame.fontStyle;
          target.style.letterSpacing = frame.letterSpacing;
        }
        rafId = window.requestAnimationFrame(step);
      };

      rafId = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(rafId);
    }, [isOverdrive, settings.fontFamily]);

    // ==================== DISTINCT SECOND-VOICE BACKING VOCAL SIGNATURES ====================
    if (isSecondaryBacking) {
      const accentHex = effectiveGlow;
      const backingSizePx = Math.round(settings.fontSizePx * 0.78);

      if (word.backingStyle === 'hype') {
        const bouncyTilt = Math.max(-12, Math.min(12, word.rotationDeg * 1.55));
        const hypeContent = (
          <motion.div
            className="kinetic-word-inner backing-hype-word"
            style={{
              fontFamily: settings.fontFamily,
              fontSize: `${Math.round(backingSizePx * 1.04)}px`,
              fontWeight: 900,
              fontStyle: 'normal',
              color: hexToRgba(accentHex, 0.22),
              WebkitTextStroke: `1.75px ${accentHex}`,
              textShadow: `0 0 14px ${hexToRgba(accentHex, 0.72)}, 0 4px 12px rgba(0, 0, 0, 0.65)`
            }}
            initial={{ scale: 0.42, opacity: 0, rotate: bouncyTilt * 1.3, y: 6 }}
            animate={{
              scale: [0.42, 1.24, 1.0, 0.98, 0.58],
              opacity: [0, 0.92, 0.86, 0.8, 0],
              rotate: [bouncyTilt * 1.3, bouncyTilt, bouncyTilt * 0.9, bouncyTilt * 0.85, bouncyTilt * 0.6],
              y: [6, -5, -8, -12, -16]
            }}
            transition={{
              duration: Math.min(durationSec, 1.15),
              times: [0, 0.14, 0.28, 0.72, 1],
              ease: ['easeOut', 'easeOut', 'linear', 'easeIn']
            }}
          >
            {displayText}
          </motion.div>
        );

        return (
          <div
            className="kinetic-word-anchor"
            style={{ left: `${word.x}px`, top: `${word.y}px`, zIndex: 2 }}
          >
            <div className="beat-breath-wrap">
              {usesDynamic3dHandle ? (
                <div ref={lightTargetRef} className="kinetic-word-3d-face">
                  {hypeContent}
                </div>
              ) : (
                hypeContent
              )}
            </div>
          </div>
        );
      }

      const stereoDriftPx = word.stereoDir * 18;
      const echoContent = (
        <motion.div
          className="kinetic-word-inner backing-echo-word"
          style={{
            fontFamily: settings.fontFamily,
            fontSize: `${backingSizePx}px`,
            fontStyle: 'italic',
            fontWeight: 500,
            color: effectiveColor,
            textShadow: `0 0 16px ${hexToRgba(accentHex, 0.42)}, 0 4px 14px rgba(0, 0, 0, 0.6)`
          }}
          initial={{
            opacity: 0,
            x: 0,
            y: 4,
            letterSpacing: '0.02em',
            filter: 'blur(0.6px)'
          }}
          animate={{
            opacity: [0, 0.72, 0.68, 0],
            x: [0, stereoDriftPx * 0.35, stereoDriftPx * 0.75, stereoDriftPx],
            y: [4, -4, -10, -18],
            letterSpacing: ['0.02em', '0.04em', '0.09em', '0.14em'],
            filter: ['blur(0.6px)', 'blur(0px)', 'blur(0.5px)', 'blur(2.2px)']
          }}
          transition={{
            duration: durationSec,
            times: [0, 0.16, 0.68, 1],
            ease: ['easeOut', 'linear', 'easeIn']
          }}
        >
          {displayText}
        </motion.div>
      );

      return (
        <div
          className="kinetic-word-anchor"
          style={{ left: `${word.x}px`, top: `${word.y}px`, zIndex: 1 }}
        >
          <div className="beat-breath-wrap">
            {usesDynamic3dHandle ? (
              <div ref={lightTargetRef} className="kinetic-word-3d-face">
                {echoContent}
              </div>
            ) : (
              echoContent
            )}
          </div>
        </div>
      );
    }

    // ==================== MAIN VOCAL LAYER ====================
    const renderedContent = renderWaveOrPlainText(
      displayText,
      isOverdrive,
      word.overdriveEnergy,
      vibeKind
    );

    const vibeMotion = resolveVibeMotion(
      vibeKind,
      [8, -2, -6, -14, -22],
      isOverdrive ? [0.45, 1.18, 1.05, 1.08, 0.94] : [0.45, 1.12, 1.0, 1.0, 0.93],
      [0, attackTime, settleTime, 0.74, 1]
    );

    // Semantic vibe micro-particles (crimson sparks for Love, nebula starlight for Cosmic)
    const loveEmbers =
      vibeKind === 'love' ? (
        <div className="vibe-particles" aria-hidden="true">
          {[
            { dx: -34, dy: -26, delay: 0 },
            { dx: 38, dy: -32, delay: 0.08 },
            { dx: -16, dy: -42, delay: 0.14 },
            { dx: 22, dy: -20, delay: 0.05 }
          ].map((p, idx) => (
            <motion.span
              key={idx}
              className="love-ember-dot"
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.3 }}
              animate={{
                x: [0, p.dx * 0.6, p.dx],
                y: [0, p.dy * 0.55, p.dy],
                opacity: [0, 0.95, 0],
                scale: [0.3, 1.1, 0.2]
              }}
              transition={{ duration: Math.min(1.1, durationSec * 0.85), delay: p.delay, ease: 'easeOut' }}
            />
          ))}
        </div>
      ) : null;

    const cosmicTwinkles =
      vibeKind === 'cosmic' ? (
        <div className="vibe-particles" aria-hidden="true">
          {[
            { x: -42, y: -18, delay: 0.04 },
            { x: 44, y: -14, delay: 0.16 },
            { x: 6, y: -28, delay: 0.1 }
          ].map((s, idx) => (
            <motion.span
              key={idx}
              className="cosmic-star-dot"
              style={{ left: `${s.x}px`, top: `${s.y}px` }}
              initial={{ opacity: 0, scale: 0.2 }}
              animate={{ opacity: [0, 1, 0.25, 0.95, 0], scale: [0.2, 1.15, 0.6, 1.0, 0.1] }}
              transition={{ duration: Math.min(1.3, durationSec), delay: s.delay }}
            />
          ))}
        </div>
      ) : null;

    // Sustained energy aura for Overdrive OR intense Fire/Love vibes
    const showAura = isOverdrive || vibeKind === 'fire' || vibeKind === 'love';
    const auraStrength = isOverdrive ? word.overdriveEnergy : 0.65;
    const auraRadius = Math.round(28 + auraStrength * 34);
    const auraElement = showAura ? (
      <motion.div
        className="overdrive-aura"
        style={{
          background:
            vibeKind === 'fire'
              ? 'radial-gradient(ellipse at center, rgba(255, 110, 0, 0.58) 0%, rgba(255, 208, 0, 0.24) 48%, transparent 74%)'
              : vibeKind === 'love'
                ? 'radial-gradient(ellipse at center, rgba(255, 42, 85, 0.55) 0%, rgba(255, 120, 165, 0.22) 48%, transparent 74%)'
                : `radial-gradient(ellipse at center, ${hexToRgba(
                    effectiveGlow,
                    0.46
                  )} 0%, rgba(255, 46, 147, 0.22) 48%, transparent 74%)`,
          filter: `blur(${Math.round(12 + auraStrength * 10)}px)`,
          inset: `-${Math.round(auraRadius * 0.45)}px -${auraRadius}px`
        }}
        initial={{ scale: 0.55, opacity: 0 }}
        animate={{
          scale: [0.55, 1.05 + auraStrength * 0.28, 1.15 + auraStrength * 0.3, 0.85],
          opacity: [0, 0.72 + auraStrength * 0.22, 0.65, 0]
        }}
        transition={{ duration: durationSec, times: [0, 0.2, 0.74, 1], ease: 'easeOut' }}
      />
    ) : null;

    // Broken semantic vibe chromatic split overlay (works on top of any preset!)
    const brokenGlitchLayers =
      vibeKind === 'broken' ? (
        <>
          <motion.span
            className="glitch-layer"
            style={{
              fontFamily: settings.fontFamily,
              fontSize: `${settings.fontSizePx}px`,
              fontWeight: 800,
              color: '#00F5FF',
              clipPath: 'inset(0 0 48% 0)'
            }}
            animate={{ x: [-8, 6, -4, 0, -7], opacity: [0.9, 0.8, 0.4, 0.25, 0] }}
            transition={{ duration: durationSec, times: [0, 0.12, 0.28, 0.74, 1] }}
          >
            {displayText}
          </motion.span>
          <motion.span
            className="glitch-layer"
            style={{
              fontFamily: settings.fontFamily,
              fontSize: `${settings.fontSizePx}px`,
              fontWeight: 800,
              color: '#FF1E6E',
              clipPath: 'inset(52% 0 0 0)'
            }}
            animate={{ x: [8, -6, 4, 0, 7], opacity: [0.9, 0.8, 0.4, 0.25, 0] }}
            transition={{ duration: durationSec, times: [0, 0.12, 0.28, 0.74, 1] }}
          >
            {displayText}
          </motion.span>
        </>
      ) : null;

    const exitGroup = resolveHandoverExitGroup(word.preset);
    const handoverExitClass = word.isExiting
      ? `word-handover-exit-wrap handover-exit--${exitGroup}`
      : 'word-handover-exit-wrap';
    const handoverExitStyle = word.isExiting
      ? ({
          '--exit-dur': `${word.exitDurationMs}ms`,
          '--exit-drift-y': `${word.exitDriftSign * 18}px`
        } as React.CSSProperties)
      : undefined;

    return (
      <div
        className="kinetic-word-anchor"
        style={{
          left: `${word.x}px`,
          top: `${word.y}px`,
          zIndex: word.isExiting
            ? Math.max(4, 4 + Math.round((word.zDepth + 200) / 20))
            : 12 + Math.round((word.zDepth + 200) / 10)
        }}
      >
        <div className="beat-breath-wrap">
          <div className={handoverExitClass} style={handoverExitStyle}>
            {auraElement}
            {loveEmbers}
            {cosmicTwinkles}

          {/* PRESET 1: 3D CURSOR-LIGHT (Baked once at spawn, pure GPU 3D keyframes, zero cursor tracking) */}
          {word.preset === '3d-cursor-light' && (
            <div
              ref={morphTargetRef}
              className="kinetic-word-inner kinetic-word-3d-baked"
              style={baked3dStyle}
            >
              {brokenGlitchLayers}
              <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
            </div>
          )}

          {/* PRESET 2: LIQUID CHROME / REFLECTIVE 3D */}
          {word.preset === 'liquid-chrome' && (
            <motion.div
              className="kinetic-word-3d-envelope"
              initial={{ scale: 0.55, opacity: 0, y: vibeMotion.y[0] }}
              animate={{
                scale: vibeMotion.scale,
                opacity: [0, 1, 1, 0.96, 0],
                y: vibeMotion.y,
                x: vibeMotion.x ?? [0, 0, 0, 0, 0]
              }}
              transition={{
                duration: durationSec,
                times: vibeMotion.times,
                ease: ['easeOut', 'easeOut', 'linear', 'easeIn']
              }}
            >
              <div
                ref={(node) => {
                  lightTargetRef.current = node;
                  morphTargetRef.current = node;
                }}
                className={`kinetic-word-inner kinetic-word-3d-face ${
                  !isOverdrive && !vibeKind ? 'liquid-chrome-text' : ''
                }`}
                style={{
                  fontFamily: settings.fontFamily,
                  fontSize: `${settings.fontSizePx}px`,
                  fontWeight: 900,
                  color: effectiveColor,
                  textShadow:
                    isOverdrive || vibeKind ? (baseStyle.textShadow as string | undefined) : undefined,
                  backgroundImage:
                    !isOverdrive && !vibeKind
                      ? 'linear-gradient(115deg, #64748B 0%, #CBD5E1 22%, #FFFFFF 44%, #94A3B8 56%, #F8FAFC 74%, #475569 100%)'
                      : undefined
                }}
              >
                {brokenGlitchLayers}
                <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
              </div>
            </motion.div>
          )}

          {/* PRESET 3: KINETIC RIBBON TRAIL (3 Z-staggered decaying ghost echoes) */}
          {word.preset === 'kinetic-ribbon' && (
            <motion.div
              className="kinetic-word-3d-envelope"
              initial={{ scale: 0.55, opacity: 0, y: vibeMotion.y[0], rotate: word.rotationDeg }}
              animate={{
                scale: vibeMotion.scale,
                opacity: [0, 1, 1, 0.95, 0],
                y: vibeMotion.y,
                x: vibeMotion.x ?? [0, 0, 0, 0, 0]
              }}
              transition={{
                duration: durationSec,
                times: vibeMotion.times,
                ease: ['easeOut', 'easeOut', 'linear', 'easeIn']
              }}
            >
              {/* 3 decaying Z-depth ghost echoes behind the word */}
              {[
                { z: -34, dx: -10, dy: 6, op: 0.24, delay: 0.03 },
                { z: -68, dx: -20, dy: 12, op: 0.15, delay: 0.06 },
                { z: -104, dx: -30, dy: 18, op: 0.08, delay: 0.09 }
              ].map((ghost, idx) => (
                <motion.span
                  key={idx}
                  className="ribbon-ghost-echo"
                  style={{
                    fontFamily: settings.fontFamily,
                    fontSize: `${settings.fontSizePx}px`,
                    fontWeight: 800,
                    color: effectiveGlow,
                    textShadow: `0 0 14px ${hexToRgba(effectiveGlow, 0.5)}`
                  }}
                  initial={{ opacity: 0, x: 0, y: 0, z: 0 }}
                  animate={{
                    opacity: [0, ghost.op, ghost.op * 0.8, 0],
                    x: [0, ghost.dx * 0.7, ghost.dx, ghost.dx * 1.2],
                    y: [0, ghost.dy * 0.7, ghost.dy, ghost.dy * 1.2],
                    z: [0, ghost.z, ghost.z, ghost.z * 1.1]
                  }}
                  transition={{ duration: durationSec, delay: ghost.delay, ease: 'easeOut' }}
                >
                  {displayText}
                </motion.span>
              ))}

              <motion.div ref={morphTargetRef} className="kinetic-word-inner" style={baseStyle}>
                {brokenGlitchLayers}
                <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
              </motion.div>
            </motion.div>
          )}

          {/* PRESET 4: BASS-SHOCKWAVE STAMP (Slam + Radial Shockwave Ring + 3D Recoil) */}
          {word.preset === 'bass-shockwave' && (
            <div className="shockwave-container">
              <motion.div
                className="shockwave-ring"
                style={{
                  borderColor: effectiveGlow,
                  boxShadow: `0 0 18px ${hexToRgba(effectiveGlow, 0.75)}, inset 0 0 12px ${hexToRgba(
                    effectiveGlow,
                    0.45
                  )}`
                }}
                initial={{ scale: 0.25, opacity: 0.9 }}
                animate={{ scale: [0.25, 2.35, 3.1], opacity: [0.9, 0.45, 0] }}
                transition={{ duration: Math.min(0.58, durationSec * 0.65), ease: 'easeOut' }}
              />
              <motion.div
                ref={morphTargetRef}
                className="kinetic-word-inner"
                style={{
                  ...baseStyle,
                  fontWeight: 900,
                  letterSpacing: '-0.025em'
                }}
                initial={{ scale: 1.78, opacity: 0, rotateX: 28, y: -10 }}
                animate={{
                  scale: [1.78, 0.93, 1.03, 1.0, 0.94],
                  opacity: [0, 1, 1, 0.96, 0],
                  rotateX: [28, -10, 4, 0, 0],
                  y: vibeKind ? vibeMotion.y : [-10, 3, 0, -4, -10],
                  x: vibeMotion.x ?? [0, 0, 0, 0, 0]
                }}
                transition={{
                  duration: durationSec,
                  times: [0, attackTime, settleTime, 0.74, 1],
                  ease: ['easeOut', 'easeOut', 'linear', 'easeIn']
                }}
              >
                {brokenGlitchLayers}
                <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
              </motion.div>
            </div>
          )}

          {/* PRESET 5: KINETIC POP */}
          {word.preset === 'kinetic-pop' && (
            <motion.div
              ref={morphTargetRef}
              className="kinetic-word-inner"
              style={baseStyle}
              initial={{
                scale: 0.4,
                opacity: 0,
                y: vibeMotion.y[0],
                rotate: word.rotationDeg * 1.15
              }}
              animate={{
                scale: vibeMotion.scale,
                opacity: [0, 1, 1, 0.96, 0],
                y: vibeMotion.y,
                x: vibeMotion.x ?? [0, 0, 0, 0, 0],
                rotate: [
                  word.rotationDeg * 1.15,
                  word.rotationDeg,
                  word.rotationDeg,
                  word.rotationDeg * 0.85,
                  word.rotationDeg * 0.7
                ]
              }}
              transition={{
                duration: durationSec,
                times: vibeMotion.times,
                ease: ['easeOut', 'easeOut', 'linear', 'easeIn']
              }}
            >
              {brokenGlitchLayers}
              <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
            </motion.div>
          )}

          {/* PRESET 6: GLITCH / VHS */}
          {word.preset === 'glitch-vhs' && (
            <motion.div
              ref={morphTargetRef}
              className="kinetic-word-inner"
              style={baseStyle}
              initial={{ scale: 0.88, opacity: 0, skewX: -12 }}
              animate={{
                scale: [0.88, 1.04, 1.0, 1.0, 1.02],
                opacity: [0, 1, 0.35, 1, 0.88, 1, 0],
                x: [0, -7, 5, -2, 0, 3, -6],
                skewX: [-12, 8, -4, 0, 0, 5, -9]
              }}
              transition={{
                duration: durationSec,
                times: [0, attackTime, attackTime + 0.04, attackTime + 0.09, 0.72, 0.84, 1],
                ease: 'linear'
              }}
            >
              <motion.span
                className="glitch-layer"
                style={{
                  fontFamily: settings.fontFamily,
                  fontSize: `${settings.fontSizePx}px`,
                  fontWeight: 800,
                  color: effectiveGlow,
                  textShadow: `0 0 12px ${hexToRgba(effectiveGlow, 0.85)}`
                }}
                animate={{
                  x: [-9, 5, -3, -1.5, -6],
                  y: [-2, 1, 0, 0, -2],
                  opacity: [0.95, 0.85, 0.45, 0.25, 0]
                }}
                transition={{
                  duration: durationSec,
                  times: [0, attackTime + 0.05, 0.26, 0.75, 1]
                }}
              >
                {displayText}
              </motion.span>

              <motion.span
                className="glitch-layer"
                style={{
                  fontFamily: settings.fontFamily,
                  fontSize: `${settings.fontSizePx}px`,
                  fontWeight: 800,
                  color: '#FF1E6E',
                  textShadow: '0 0 12px rgba(255, 30, 110, 0.85)'
                }}
                animate={{
                  x: [9, -5, 3, 1.5, 7],
                  y: [2, -1, 0, 0, 2],
                  opacity: [0.95, 0.85, 0.45, 0.25, 0]
                }}
                transition={{
                  duration: durationSec,
                  times: [0, attackTime + 0.05, 0.26, 0.75, 1]
                }}
              >
                {displayText}
              </motion.span>

              <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
            </motion.div>
          )}

          {/* PRESET 7: FLOAT & DISSOLVE */}
          {word.preset === 'float-dissolve' && (
            <motion.div
              ref={morphTargetRef}
              className="kinetic-word-inner"
              style={baseStyle}
              initial={{
                opacity: 0,
                y: 10,
                scale: 0.92,
                filter: 'blur(3px)'
              }}
              animate={{
                opacity: [0, 1, 0.95, 0],
                y: vibeKind === 'action-freeze' ? [0, 0, 0, 0] : vibeKind === 'ice' || vibeKind === 'action-drop' ? [-4, 4, 18, 34] : [10, -4, -32, -64],
                scale: [0.92, 1.0, 1.02, 1.06],
                filter: ['blur(3px)', 'blur(0px)', 'blur(0px)', 'blur(11px)']
              }}
              transition={{
                duration: durationSec,
                times: [0, Math.max(0.08, attackTime + 0.03), 0.65, 1],
                ease: ['easeOut', 'linear', 'easeIn']
              }}
            >
              {brokenGlitchLayers}
              <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
            </motion.div>
          )}

          {/* PRESET 8: TYPE-IMPACT */}
          {word.preset === 'type-impact' && (
            <motion.div
              ref={morphTargetRef}
              className="kinetic-word-inner"
              style={{
                ...baseStyle,
                textShadow: [
                  baseStyle.textShadow,
                  `0 0 22px ${hexToRgba(effectiveGlow, 0.75)}`,
                  '0 0 40px rgba(255, 46, 147, 0.35)'
                ]
                  .filter(Boolean)
                  .join(', ')
              }}
              initial={{
                scale: 1.6,
                opacity: 0,
                rotate: word.rotationDeg * 0.4
              }}
              animate={{
                scale: [1.6, 0.96, 1.02, 1.0, 0.92],
                opacity: [0, 1, 1, 0.95, 0],
                y: vibeKind ? vibeMotion.y : [-6, 1, 0, -4, -12],
                x: vibeMotion.x ?? [0, 0, 0, 0, 0],
                filter: [
                  'brightness(1.55)',
                  'brightness(1.18)',
                  'brightness(1)',
                  'brightness(1)',
                  'brightness(0.9)'
                ]
              }}
              transition={{
                duration: durationSec,
                times: [0, attackTime, settleTime, 0.74, 1],
                ease: ['easeOut', 'easeOut', 'linear', 'easeIn']
              }}
            >
              {brokenGlitchLayers}
              <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
            </motion.div>
          )}
          </div>
        </div>
      </div>
    );
  }
);

KineticWord.displayName = 'KineticWord';
