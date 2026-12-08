import React, { useEffect, useRef } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import { getContrastOutlineColor, hexToRgba } from '../shared/cursorLight3d';
import {
  OVERDRIVE_FONT_VAULT,
  type BackingVoiceStyle
} from '../shared/kineticClassifier';
import type { SemanticVibe } from '../shared/semanticVibe';
import type { CursorLyricSettings, EffectPreset, VocalTrack } from '../shared/types';

export interface SpawnedWordInstance {
  uid: string;
  lineIndex: number;
  track: VocalTrack;
  text: string;
  /** Exact screen coordinate locked at spawn time — NEVER follows cursor afterward */
  x: number;
  y: number;
  /** Randomized 3D Z-depth layer (-180px pushed back to +140px close in front) */
  zDepth: number;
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
  expiresAtPerf: number;
}

export interface Word3dDomHandle {
  el: HTMLDivElement;
  preset: '3d-cursor-light' | 'liquid-chrome';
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

    const usesDynamic3dHandle =
      word.preset === '3d-cursor-light' || word.preset === 'liquid-chrome';

    // Register 3D Cursor-Light / Liquid Chrome DOM handle (zero React re-renders on mouse move!)
    useEffect(() => {
      if (!usesDynamic3dHandle || !register3dHandle) return;
      const el = lightTargetRef.current;
      if (!el) return;
      register3dHandle(word.uid, {
        el,
        preset: word.preset === 'liquid-chrome' ? 'liquid-chrome' : '3d-cursor-light',
        x: word.x,
        y: word.y,
        zDepth: word.zDepth,
        rotationDeg: word.rotationDeg,
        isBacking: isSecondaryBacking,
        textColor: effectiveColor,
        glowColor: effectiveGlow
      });
      return () => {
        register3dHandle(word.uid, null);
      };
    }, [
      usesDynamic3dHandle,
      word.preset,
      word.uid,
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

    return (
      <div
        className="kinetic-word-anchor"
        style={{
          left: `${word.x}px`,
          top: `${word.y}px`,
          zIndex: 12 + Math.round((word.zDepth + 200) / 10)
        }}
      >
        <div className="beat-breath-wrap">
          {auraElement}
          {loveEmbers}
          {cosmicTwinkles}

          {/* PRESET 1: 3D CURSOR-LIGHT */}
          {word.preset === '3d-cursor-light' && (
            <motion.div
              className="kinetic-word-3d-envelope"
              initial={{ scale: vibeMotion.scale[0], opacity: 0, y: vibeMotion.y[0] }}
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
              <div
                ref={(node) => {
                  lightTargetRef.current = node;
                  morphTargetRef.current = node;
                }}
                className="kinetic-word-inner kinetic-word-3d-face"
                style={{
                  fontFamily: settings.fontFamily,
                  fontSize: `${settings.fontSizePx}px`,
                  fontStyle: 'normal',
                  fontWeight: 800,
                  color: effectiveColor
                }}
              >
                {brokenGlitchLayers}
                <span style={{ position: 'relative', zIndex: 1 }}>{renderedContent}</span>
              </div>
            </motion.div>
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
    );
  }
);

KineticWord.displayName = 'KineticWord';
