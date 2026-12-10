import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Keyboard,
  Layers,
  Minus,
  Play,
  Power,
  RotateCcw,
  Sparkles,
  Square
} from 'lucide-react';
import { computeCursorLight3d, getContrastOutlineColor, hexToRgba } from '../shared/cursorLight3d';
import type {
  BackingVocalsMode,
  BridgeStatus,
  CursorLyricSettings,
  EffectPreset,
  MediaPlaybackUpdate,
  SyncEngineStatus,
  WordSyncMode
} from '../shared/types';

type UiComplexity = 'simple' | 'advanced';

const PRESETS: Array<{ id: EffectPreset; name: string; desc: string; badge?: string }> = [
  { id: '3d-cursor-light', name: '3D Cursor-Light', desc: 'Foreground 3D pop, X/Y tilt & extrusion', badge: '3D' },
  { id: 'liquid-chrome', name: 'Liquid Chrome 3D', desc: 'Metallic sheen sweeps with cursor' },
  { id: 'kinetic-ribbon', name: 'Kinetic Ribbon', desc: 'Z-staggered decaying ghost echoes' },
  { id: 'bass-shockwave', name: 'Bass-Shockwave', desc: 'Editorial slam + radial pulse' },
  { id: 'kinetic-pop', name: 'Kinetic Pop', desc: 'Spring bounce, tilt & clean fade' },
  { id: 'glitch-vhs', name: 'Glitch / VHS', desc: 'RGB chromatic split & flicker' },
  { id: 'float-dissolve', name: 'Float & Dissolve', desc: 'Upward drift with soft blur out' },
  { id: 'type-impact', name: 'Type-Impact', desc: 'Drop-in slam + neon glow pulse' }
];

const CREATOR_LINKS = [
  {
    id: 'tiktok',
    label: 'TikTok',
    handle: '@risu.4p',
    url: 'https://www.tiktok.com/@risu.4p'
  },
  {
    id: 'instagram',
    label: 'Instagram',
    handle: '@risu.4p',
    url: 'https://www.instagram.com/risu.4p/'
  },
  {
    id: 'youtube',
    label: 'YouTube',
    handle: '@risu2846',
    url: 'https://www.youtube.com/@risu2846'
  }
] as const;

const WORD_SYNC_MODES: Array<{ id: WordSyncMode; label: string; desc: string }> = [
  {
    id: 'auto',
    label: 'Auto (Word-LRC + Live Vocal)',
    desc: 'Uses exact karaoke word timestamps when found, otherwise live 300–3400Hz vocal onsets'
  },
  {
    id: 'strict-word-lrc',
    label: 'Strict Word-LRC Only',
    desc: 'Timestamp-driven only (exact Word-LRC or capped syllable timing)'
  },
  {
    id: 'live-vocal-only',
    label: 'Live Vocal Onset Only',
    desc: 'Always lock Word 1..N to live system audio vocal transients'
  }
];

const BACKING_MODES: Array<{ id: BackingVocalsMode; label: string }> = [
  { id: 'separate', label: 'Separate Layer (Default)' },
  { id: 'same', label: 'Same Layer' },
  { id: 'hide', label: 'Hide Backing Vocals' }
];

const FONT_OPTIONS = [
  {
    label: 'Modern Display (Segoe / Grotesk)',
    value: '"Space Grotesk", "Segoe UI Variable Display", "Segoe UI", sans-serif'
  },
  {
    label: 'Impact / Bold Poster',
    value: 'Impact, "Arial Black", "Segoe UI Black", sans-serif'
  },
  {
    label: 'Cyber Mono (Cascadia / Consolas)',
    value: '"Cascadia Code", Consolas, "Courier New", monospace'
  },
  {
    label: 'Editorial Serif (Georgia)',
    value: 'Georgia, "Times New Roman", serif'
  }
];

const TEXT_SWATCHES = ['#FFFFFF', '#00F5FF', '#FF2E93', '#FFE85C', '#7CFF6B', '#B892FF', '#12151F'];
const GLOW_SWATCHES = ['#00F5FF', '#FF2E93', '#FFE85C', '#8B5CF6', '#22C55E', '#FFFFFF'];

export const SettingsApp: React.FC = () => {
  const [uiMode, setUiMode] = useState<UiComplexity>('simple');
  const [settings, setSettings] = useState<CursorLyricSettings | null>(null);
  const [media, setMedia] = useState<MediaPlaybackUpdate | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus | null>(null);
  const [syncEngine, setSyncEngine] = useState<SyncEngineStatus>({
    engine: 'idle',
    provider: '',
    fromCache: false,
    audioLoopbackActive: false,
    vocalEnergy: 0
  });
  const [demoRunning, setDemoRunning] = useState(false);

  // Advanced collapsible card states
  const [openSyncCard, setOpenSyncCard] = useState(true);
  const [openPhysicsCard, setOpenPhysicsCard] = useState(true);
  const [openSystemCard, setOpenSystemCard] = useState(false);
  const [showSpotifyFallback, setShowSpotifyFallback] = useState(false);

  const [spotifyClientDraft, setSpotifyClientDraft] = useState('');
  const [spotifyConnectMsg, setSpotifyConnectMsg] = useState<string | null>(null);
  const [hotkeyDraft, setHotkeyDraft] = useState('CommandOrControl+Shift+L');

  // Interactive mini-preview pointer state
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const [previewCursor, setPreviewCursor] = useState({ x: 260, y: 28, w: 380, h: 72 });

  useEffect(() => {
    const api = window.cursorLyric;
    if (!api) return;

    void api.getSettings().then((s) => {
      setSettings(s);
      setSpotifyClientDraft(s.spotifyClientId);
      setHotkeyDraft(s.globalHotkey);
    });
    void api.getMediaState().then(setMedia);
    void api.getBridgeStatus().then(setBridgeStatus);
    void api.getSyncEngineStatus().then((st) => {
      if (st) setSyncEngine(st);
    });
    void api.getDemoState().then(setDemoRunning);

    const u1 = api.onSettingsChanged((s) => {
      setSettings(s);
      setHotkeyDraft(s.globalHotkey);
    });
    const u2 = api.onMediaUpdate(setMedia);
    const u3 = api.onBridgeStatus(setBridgeStatus);
    const u4 = api.onDemoChanged(setDemoRunning);
    const u5 = api.onSyncEngineStatus(setSyncEngine);

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, []);

  if (!settings) {
    return (
      <div className="settings-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <span className="hint-text">Loading RyxMp...</span>
      </div>
    );
  }

  const patch = (next: Partial<CursorLyricSettings>) => {
    setSettings((prev) => (prev ? { ...prev, ...next } : prev));
    void window.cursorLyric.updateSettings(next);
  };

  const activeTrackKey = media?.active ? media.trackKey : '';
  const activeSyncOffsetMs =
    activeTrackKey && typeof settings.songSyncOffsets?.[activeTrackKey] === 'number'
      ? settings.songSyncOffsets[activeTrackKey]
      : settings.defaultSyncOffsetMs ?? 0;

  const handleSetSyncOffset = (nextOffsetMs: number, showToast = false) => {
    const clamped = Math.max(-2000, Math.min(2000, Math.round(nextOffsetMs)));
    setSettings((prev) => {
      if (!prev) return prev;
      if (!activeTrackKey) return { ...prev, defaultSyncOffsetMs: clamped };
      return {
        ...prev,
        songSyncOffsets: { ...prev.songSyncOffsets, [activeTrackKey]: clamped }
      };
    });
    void window.cursorLyric.setSyncOffset(activeTrackKey, clamped, showToast);
  };

  const handleOpenExternal = (url: string) => {
    if (window.cursorLyric?.openExternal) {
      void window.cursorLyric.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleToggleDemo = async () => {
    const running = await window.cursorLyric.toggleDemo();
    setDemoRunning(running);
  };

  const handleConnectSpotify = async () => {
    setSpotifyConnectMsg('Opening Spotify login in your browser...');
    await window.cursorLyric.updateSettings({ spotifyClientId: spotifyClientDraft });
    const res = await window.cursorLyric.connectSpotify(spotifyClientDraft);
    if (res.ok) {
      setSpotifyConnectMsg('Connected to Spotify Web API!');
      patch({ syncMode: 'spotify-api' });
    } else {
      setSpotifyConnectMsg(res.error ?? 'Failed to connect.');
    }
  };

  const handlePreviewMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = previewBoxRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPreviewCursor({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: rect.width,
      h: rect.height
    });
  };

  const isLiveTrack = Boolean(media?.active && media.title);
  const syncBadgeLabel =
    syncEngine.engine === 'exact-word-lrc'
      ? 'Exact Word-Sync LRC'
      : syncEngine.engine === 'live-vocal-lock'
        ? 'Live Audio Vocal-Lock'
        : syncEngine.engine === 'line-fallback'
          ? 'Line-Sync Fallback'
          : 'Waiting for Track';

  const syncBadgeClass =
    syncEngine.engine === 'exact-word-lrc'
      ? 'sync-badge exact'
      : syncEngine.engine === 'live-vocal-lock'
        ? 'sync-badge vocal'
        : 'sync-badge idle';

  // Compute live mini-preview style (including spawn-baked 3D extrusion & studio key-light!)
  const previewMain3d = computeCursorLight3d({
    wordX: previewCursor.w * 0.44,
    wordY: previewCursor.h * 0.52,
    zDepth: Math.round(115 * settings.zDepthSpread),
    baseRotZ: -2,
    cursorX: previewCursor.x,
    cursorY: previewCursor.y,
    viewportWidth: previewCursor.w,
    viewportHeight: previewCursor.h,
    lightIntensity: settings.cursorLightIntensity,
    glowColor: settings.glowColor,
    autoContrastOutline: settings.autoContrastOutline,
    textColor: settings.textColor
  });

  const previewBack3d = computeCursorLight3d({
    wordX: previewCursor.w * 0.76,
    wordY: previewCursor.h * 0.68,
    zDepth: Math.round(-40 * settings.zDepthSpread),
    baseRotZ: 4,
    cursorX: previewCursor.x,
    cursorY: previewCursor.y,
    viewportWidth: previewCursor.w,
    viewportHeight: previewCursor.h,
    lightIntensity: settings.cursorLightIntensity * 0.75,
    glowColor: settings.glowColor,
    autoContrastOutline: settings.autoContrastOutline,
    textColor: settings.textColor
  });

  const previewWordText = settings.uppercase ? 'RYXMP' : 'RyxMp';
  const previewFontSize = Math.min(34, Math.max(18, Math.round(settings.fontSizePx * 0.78)));
  const outlineCol = getContrastOutlineColor(settings.textColor);
  const flatPreviewShadow = [
    settings.autoContrastOutline
      ? `-1px -1px 0 ${outlineCol}, 1px -1px 0 ${outlineCol}, -1px 1px 0 ${outlineCol}, 1px 1px 0 ${outlineCol}`
      : '',
    `0 0 18px ${hexToRgba(settings.glowColor, 0.65)}`,
    settings.dropShadow ? '0 8px 18px rgba(0,0,0,0.75)' : ''
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="settings-shell">
      {/* Header Bar with Prominent Simple | Advanced Segmented Toggle */}
      <div className="settings-titlebar">
        <div className="titlebar-brand">
          <div className="brand-dot" />
          <span className="brand-title">RyxMp</span>
        </div>

        <div className="mode-segmented" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <button
            className={`mode-seg-btn ${uiMode === 'simple' ? 'active' : ''}`}
            onClick={() => setUiMode('simple')}
          >
            Simple
          </button>
          <button
            className={`mode-seg-btn ${uiMode === 'advanced' ? 'active' : ''}`}
            onClick={() => setUiMode('advanced')}
          >
            Advanced
          </button>
        </div>

        <div className="titlebar-actions">
          <button
            className="icon-btn"
            title="Minimize to System Tray"
            onClick={() => window.cursorLyric.hideSettings()}
          >
            <Minus size={14} />
          </button>
          <button
            className="icon-btn danger"
            title="Quit RyxMp"
            onClick={() => window.cursorLyric.quitApp()}
          >
            <Power size={14} />
          </button>
        </div>
      </div>

      <div className="settings-scroll">
        {/* Live Interactive Mini-Preview Box */}
        <div
          ref={previewBoxRef}
          className="live-preview-box"
          onMouseMove={handlePreviewMouseMove}
          style={{
            background: `radial-gradient(circle 140px at ${previewCursor.x}px ${previewCursor.y}px, ${hexToRgba(
              settings.glowColor,
              0.22
            )}, rgba(7, 10, 18, 0.85) 75%)`
          }}
        >
          <span className="preview-corner-hint">
            {settings.effectPreset === '3d-cursor-light'
              ? 'Preview spawn light angle & 3D extrusion'
              : settings.effectPreset === 'liquid-chrome'
                ? 'Move cursor here to sweep chrome sheen'
                : `Live Preview • ${PRESETS.find((p) => p.id === settings.effectPreset)?.name}`}
          </span>

          <div
            className={`preview-main-word ${settings.effectPreset === 'liquid-chrome' ? 'liquid-chrome-text' : ''}`}
            style={{
              fontFamily: settings.fontFamily,
              fontSize: `${previewFontSize}px`,
              color: settings.textColor,
              backgroundImage:
                settings.effectPreset === 'liquid-chrome'
                  ? 'linear-gradient(115deg, #64748B 0%, #CBD5E1 22%, #FFFFFF 44%, #94A3B8 56%, #F8FAFC 74%, #475569 100%)'
                  : undefined,
              backgroundPosition:
                settings.effectPreset === 'liquid-chrome'
                  ? `${Math.max(0, Math.min(100, (previewCursor.x / Math.max(1, previewCursor.w)) * 100)).toFixed(1)}% 50%`
                  : undefined,
              transform:
                settings.effectPreset === '3d-cursor-light' || settings.effectPreset === 'liquid-chrome'
                  ? previewMain3d.transform
                  : 'none',
              textShadow:
                settings.effectPreset === '3d-cursor-light'
                  ? previewMain3d.textShadow
                  : settings.effectPreset === 'liquid-chrome'
                    ? undefined
                    : settings.effectPreset === 'glitch-vhs'
                      ? `-3px 0 ${settings.glowColor}, 3px 0 #FF1E6E, ${flatPreviewShadow}`
                      : settings.effectPreset === 'kinetic-ribbon'
                        ? `-10px 6px 0 ${hexToRgba(settings.glowColor, 0.24)}, -20px 12px 0 ${hexToRgba(settings.glowColor, 0.12)}, ${flatPreviewShadow}`
                        : flatPreviewShadow,
              filter:
                settings.effectPreset === '3d-cursor-light'
                  ? previewMain3d.filter
                  : settings.effectPreset === 'liquid-chrome'
                    ? `drop-shadow(0 0 12px ${hexToRgba(settings.glowColor, 0.55)})`
                    : settings.effectPreset === 'float-dissolve'
                      ? 'blur(0.4px)'
                      : 'none'
            }}
          >
            {previewWordText}
          </div>

          {settings.backingVocalsMode !== 'hide' && (
            <div
              className="preview-backing-word"
              style={{
                fontFamily: settings.fontFamily,
                fontSize: `${Math.round(
                  previewFontSize * (settings.backingVocalsMode === 'separate' ? 0.72 : 0.88)
                )}px`,
                fontStyle: settings.backingVocalsMode === 'separate' ? 'italic' : 'normal',
                fontWeight: settings.backingVocalsMode === 'separate' ? 500 : 800,
                opacity: settings.backingVocalsMode === 'separate' ? 0.75 : 0.95,
                color: settings.textColor,
                transform:
                  settings.effectPreset === '3d-cursor-light' ? previewBack3d.transform : 'none',
                textShadow:
                  settings.effectPreset === '3d-cursor-light'
                    ? previewBack3d.textShadow
                    : flatPreviewShadow,
                filter:
                  settings.effectPreset === '3d-cursor-light' ? previewBack3d.filter : 'none'
              }}
            >
              {settings.uppercase ? 'ECHO' : 'echo'}
            </div>
          )}
        </div>

        {/* Master Overlay Toggle + Current Playing Song Pill (Visible in BOTH modes) */}
        <div className="card">
          <div className="now-playing-row">
            <div className="track-meta">
              <div className="track-title">
                {isLiveTrack ? media?.title : 'Waiting for Spotify playback...'}
              </div>
              <div className="track-sub">
                {isLiveTrack
                  ? `${media?.artist || 'Unknown Artist'} • ${
                      media?.source === 'demo'
                        ? 'Demo Mode'
                        : media?.source === 'spotify-api'
                          ? 'Spotify Web API'
                          : 'Windows Sync'
                    }`
                  : bridgeStatus?.smtcReady
                    ? 'Press Play in Spotify or launch Preview below'
                    : 'Starting Windows Media bridge...'}
              </div>
            </div>
            <span
              className={`status-pill ${
                settings.overlayPaused
                  ? 'paused'
                  : demoRunning
                    ? 'demo'
                    : media?.isPlaying
                      ? 'live'
                      : 'idle'
              }`}
            >
              {settings.overlayPaused
                ? 'PAUSED'
                : demoRunning
                  ? 'DEMO'
                  : media?.isPlaying
                    ? 'ACTIVE'
                    : 'IDLE'}
            </span>
          </div>

          <div className="action-row">
            <button
              className={`btn overlay-toggle-btn ${settings.overlayPaused ? 'paused' : 'active'}`}
              onClick={() => patch({ overlayPaused: !settings.overlayPaused })}
            >
              <span className={`live-status-dot ${settings.overlayPaused ? 'paused' : 'active'}`} />
              {settings.overlayPaused ? 'Overlay Paused' : 'Overlay Active'}
            </button>

            <button
              className={`btn ${demoRunning ? 'active-warn' : ''}`}
              onClick={() => void handleToggleDemo()}
            >
              {demoRunning ? <Square size={12} /> : <Play size={12} />}
              {demoRunning ? 'Stop Preview' : 'Preview at Cursor'}
            </button>
          </div>
        </div>

        {/* ================= SIMPLE MODE ================= */}
        {uiMode === 'simple' && (
          <>
            {/* 2. Animation Style — Compact Uniform 2x4 Grid */}
            <div className="card">
              <div className="section-label">Animation Style</div>
              <div className="preset-grid">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    className={`preset-card ${
                      settings.effectPreset === preset.id ? 'selected' : ''
                    }`}
                    onClick={() => patch({ effectPreset: preset.id })}
                  >
                    <div className="preset-head">
                      <span className="preset-name">{preset.name}</span>
                      {preset.badge && <span className="featured-pill">{preset.badge}</span>}
                    </div>
                    <div className="preset-desc">{preset.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Font Family & Text Size */}
            <div className="card compact-card">
              <div className="section-label">Font &amp; Size</div>
              <div className="font-size-split">
                <select
                  value={settings.fontFamily}
                  onChange={(e) => patch({ fontFamily: e.target.value })}
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.label} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>

                <div className="control-group">
                  <div className="control-header">
                    <span>Size</span>
                    <span className="control-value">{settings.fontSizePx}px</span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={72}
                    value={settings.fontSizePx}
                    onChange={(e) => patch({ fontSizePx: Number(e.target.value) })}
                  />
                </div>
              </div>
            </div>

            {/* 4. Text Color & Glow / Light Color */}
            <div className="card compact-card">
              <div className="section-label">Colors</div>
              <div className="colors-compact-stack">
                <div className="color-inline-row">
                  <span className="color-inline-label">Text</span>
                  <div className="swatch-row">
                    {TEXT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        className={`swatch ${settings.textColor.toUpperCase() === hex ? 'selected' : ''}`}
                        style={{ background: hex }}
                        onClick={() => patch({ textColor: hex })}
                        title={hex}
                      />
                    ))}
                    <input
                      type="color"
                      className="color-picker"
                      value={settings.textColor}
                      onChange={(e) => patch({ textColor: e.target.value })}
                      title="Custom Text Color"
                    />
                  </div>
                </div>

                <div className="color-inline-row">
                  <span className="color-inline-label">Glow</span>
                  <div className="swatch-row">
                    {GLOW_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        className={`swatch ${settings.glowColor.toUpperCase() === hex ? 'selected' : ''}`}
                        style={{ background: hex }}
                        onClick={() => patch({ glowColor: hex })}
                        title={hex}
                      />
                    ))}
                    <input
                      type="color"
                      className="color-picker"
                      value={settings.glowColor}
                      onChange={(e) => patch({ glowColor: e.target.value })}
                      title="Custom Glow Color"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 5. Smart Word Vibes + Precise Cursor */}
            <div className="card compact-card">
              <div className="toggle-with-sub">
                <ToggleRow
                  label="Smart Word Vibes"
                  checked={settings.smartWordVibes}
                  onChange={(v) => patch({ smartWordVibes: v })}
                />
                <div className="hint-text">
                  Auto-style love, fire, ice, cosmic &amp; night words with luminous vibes.
                </div>
              </div>

              <div className="divider-line" />

              <div className="toggle-with-sub">
                <ToggleRow
                  label="Precise Cursor"
                  checked={settings.preciseCursor}
                  onChange={(v) => patch({ preciseCursor: v })}
                />
                <div className="hint-text">
                  Spawn words right at the cursor tip instead of scattering around it.
                </div>
              </div>
            </div>
          </>
        )}

        {/* ================= ADVANCED MODE ================= */}
        {uiMode === 'advanced' && (
          <>
            {/* Collapsible Card 1: Sync & Audio */}
            <CollapsibleCard
              title="Sync & Audio"
              icon={<Activity size={13} />}
              open={openSyncCard}
              onToggle={() => setOpenSyncCard((v) => !v)}
            >
              {settings.showSyncBadge && (
                <div className="sync-debug-strip">
                  <div className="sync-debug-top">
                    <span className={syncBadgeClass}>
                      <Activity size={11} />
                      {syncBadgeLabel}
                    </span>
                    <span className="sync-provider-tag">
                      {syncEngine.provider || (syncEngine.audioLoopbackActive ? 'WASAPI Ready' : 'Idle')}
                      {syncEngine.fromCache && syncEngine.provider ? ' • Cached' : ''}
                    </span>
                  </div>
                  {syncEngine.audioLoopbackActive && (
                    <div className="vocal-meter-track" title="Live 300Hz–3400Hz vocal band energy">
                      <div
                        className="vocal-meter-fill"
                        style={{ width: `${Math.round(syncEngine.vocalEnergy * 100)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="control-group">
                <div className="control-header">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <Clock size={12} />
                    Sync Offset {activeTrackKey ? '(Per Song)' : '(Default)'}
                  </span>
                  <span className="control-value">
                    {activeSyncOffsetMs > 0 ? `+${activeSyncOffsetMs}ms` : `${activeSyncOffsetMs}ms`}
                  </span>
                </div>
                <input
                  type="range"
                  min={-2000}
                  max={2000}
                  step={25}
                  value={activeSyncOffsetMs}
                  onChange={(e) => handleSetSyncOffset(Number(e.target.value), true)}
                />
                <div className="nudge-row">
                  <button className="btn" onClick={() => handleSetSyncOffset(activeSyncOffsetMs - 50, true)}>
                    -50ms
                  </button>
                  <button className="btn" onClick={() => handleSetSyncOffset(0, true)}>
                    <RotateCcw size={12} />
                    Reset
                  </button>
                  <button className="btn" onClick={() => handleSetSyncOffset(activeSyncOffsetMs + 50, true)}>
                    +50ms
                  </button>
                </div>
              </div>

              <div className="control-group">
                <div className="control-header">
                  <span>Word Sync Mode</span>
                </div>
                <select
                  value={settings.wordSyncMode}
                  onChange={(e) => patch({ wordSyncMode: e.target.value as WordSyncMode })}
                >
                  {WORD_SYNC_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <div className="hint-text">
                  {WORD_SYNC_MODES.find((m) => m.id === settings.wordSyncMode)?.desc}
                </div>
              </div>

              <div className="control-group">
                <div className="control-header">
                  <span>Vocal Sensitivity (Acoustic ↔ Rap)</span>
                  <span className="control-value">{Math.round(settings.vocalSensitivity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  value={settings.vocalSensitivity}
                  onChange={(e) => patch({ vocalSensitivity: Number(e.target.value) })}
                />
              </div>

              <ToggleRow
                label="Show Sync Source Badge"
                checked={settings.showSyncBadge}
                onChange={(v) => patch({ showSyncBadge: v })}
              />

              <button
                className="btn"
                style={{ justifyContent: 'space-between' }}
                onClick={() => setShowSpotifyFallback((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Sparkles size={13} />
                  Optional: Spotify Web API Fallback
                </span>
                {showSpotifyFallback ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>

              {showSpotifyFallback && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div className="hint-text">
                    Instant Windows Sync needs zero keys. Optional Redirect URI:{' '}
                    <code>http://127.0.0.1:43821/callback</code>
                  </div>
                  <input
                    type="text"
                    value={spotifyClientDraft}
                    onChange={(e) => setSpotifyClientDraft(e.target.value)}
                    placeholder="Optional Spotify Client ID"
                  />
                  <div className="action-row">
                    <button className="btn primary" onClick={() => void handleConnectSpotify()}>
                      {bridgeStatus?.spotifyConnected ? 'Reconnect' : 'Connect Web API'}
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        patch({ syncMode: 'smtc' });
                        void window.cursorLyric.disconnectSpotify();
                        setSpotifyConnectMsg('Using Instant Windows Sync.');
                      }}
                    >
                      Use Local Sync
                    </button>
                  </div>
                  {spotifyConnectMsg && <div className="hint-text">{spotifyConnectMsg}</div>}
                </div>
              )}
            </CollapsibleCard>

            {/* Collapsible Card 2: Spatial & 3D Physics */}
            <CollapsibleCard
              title="Spatial & 3D Physics"
              icon={<Layers size={13} />}
              open={openPhysicsCard}
              onToggle={() => setOpenPhysicsCard((v) => !v)}
            >
              <div className="control-group">
                <div className="control-header">
                  <span>Animation Style</span>
                </div>
                <select
                  value={settings.effectPreset}
                  onChange={(e) => patch({ effectPreset: e.target.value as EffectPreset })}
                >
                  {PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.desc}
                    </option>
                  ))}
                </select>
              </div>

              <ToggleRow
                label="Smart Word Colors & Vibes"
                checked={settings.smartWordVibes}
                onChange={(v) => patch({ smartWordVibes: v })}
              />

              <div className="control-group">
                <div className="control-header">
                  <span>Backing Vocals ( ) Behavior</span>
                </div>
                <select
                  value={settings.backingVocalsMode}
                  onChange={(e) => patch({ backingVocalsMode: e.target.value as BackingVocalsMode })}
                >
                  {BACKING_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <div className="hint-text">
                  Parenthetical ad-libs spawn concurrently on an independent layer so they never cut off main lyrics.
                </div>
              </div>

              <div className="control-group">
                <div className="control-header">
                  <span>3D Z-Depth Spread</span>
                  <span className="control-value">{Math.round(settings.zDepthSpread * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.6}
                  step={0.05}
                  value={settings.zDepthSpread}
                  onChange={(e) => patch({ zDepthSpread: Number(e.target.value) })}
                />
              </div>

              <div className="control-group">
                <div className="control-header">
                  <span>Cursor Light Intensity</span>
                  <span className="control-value">
                    {Math.round(settings.cursorLightIntensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.8}
                  step={0.05}
                  value={settings.cursorLightIntensity}
                  onChange={(e) => patch({ cursorLightIntensity: Number(e.target.value) })}
                />
              </div>

              <div className="toggle-with-sub">
                <ToggleRow
                  label="Precise Cursor"
                  checked={settings.preciseCursor}
                  onChange={(v) => patch({ preciseCursor: v })}
                />
                <div className="hint-text">
                  Spawn words right at the cursor tip instead of scattering randomly around it.
                </div>
              </div>

              <div className={`control-group ${settings.preciseCursor ? 'disabled-control' : ''}`}>
                <div className="control-header">
                  <span>Min Pointer Clearance</span>
                  <span className="control-value">
                    {settings.preciseCursor ? 'Bypassed' : `${settings.minSpawnRadiusPx}px`}
                  </span>
                </div>
                <input
                  type="range"
                  min={24}
                  max={150}
                  disabled={settings.preciseCursor}
                  value={settings.minSpawnRadiusPx}
                  onChange={(e) => patch({ minSpawnRadiusPx: Number(e.target.value) })}
                />
              </div>

              <div className={`control-group ${settings.preciseCursor ? 'disabled-control' : ''}`}>
                <div className="control-header">
                  <span>Max Spawn Radius</span>
                  <span className="control-value">
                    {settings.preciseCursor ? 'Bypassed' : `${settings.maxSpawnRadiusPx}px`}
                  </span>
                </div>
                <input
                  type="range"
                  min={Math.max(60, settings.minSpawnRadiusPx + 20)}
                  max={260}
                  disabled={settings.preciseCursor}
                  value={settings.maxSpawnRadiusPx}
                  onChange={(e) => patch({ maxSpawnRadiusPx: Number(e.target.value) })}
                />
              </div>

              <div className="control-group">
                <div className="control-header">
                  <span>Word Lifetime</span>
                  <span className="control-value">{settings.wordLifetimeMs}ms</span>
                </div>
                <input
                  type="range"
                  min={500}
                  max={4000}
                  step={50}
                  value={settings.wordLifetimeMs}
                  onChange={(e) => patch({ wordLifetimeMs: Number(e.target.value) })}
                />
              </div>

              <ToggleRow
                label="Auto-Contrast Outline"
                checked={settings.autoContrastOutline}
                onChange={(v) => patch({ autoContrastOutline: v })}
              />
              <ToggleRow
                label="Drop Shadow"
                checked={settings.dropShadow}
                onChange={(v) => patch({ dropShadow: v })}
              />
              <ToggleRow
                label="ALL CAPS Kinetic Style"
                checked={settings.uppercase}
                onChange={(v) => patch({ uppercase: v })}
              />
            </CollapsibleCard>

            {/* Collapsible Card 3: Hotkeys & System */}
            <CollapsibleCard
              title="Hotkeys & System"
              icon={<Keyboard size={13} />}
              open={openSystemCard}
              onToggle={() => setOpenSystemCard((v) => !v)}
            >
              <div className="control-group">
                <div className="control-header">
                  <span>Global Settings Toggle Shortcut</span>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    value={hotkeyDraft}
                    onChange={(e) => setHotkeyDraft(e.target.value)}
                    placeholder="CommandOrControl+Shift+L"
                  />
                  <button
                    className="btn"
                    onClick={() => patch({ globalHotkey: hotkeyDraft })}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    Apply
                  </button>
                </div>
              </div>

              <div className="hotkey-list">
                <div className="hotkey-row">
                  <span>Nudge Sync Earlier (-50ms)</span>
                  <kbd>Ctrl+Shift+←</kbd>
                </div>
                <div className="hotkey-row">
                  <span>Nudge Sync Later (+50ms)</span>
                  <kbd>Ctrl+Shift+→</kbd>
                </div>
              </div>

              <ToggleRow
                label="Track Spotify Only (ignore browsers)"
                checked={settings.spotifyOnly}
                onChange={(v) => patch({ spotifyOnly: v })}
              />
              <ToggleRow
                label="Launch at Windows Startup"
                checked={settings.launchAtStartup}
                onChange={(v) => patch({ launchAtStartup: v })}
              />
            </CollapsibleCard>
          </>
        )}

        {bridgeStatus?.lastError && <div className="error-text">{bridgeStatus.lastError}</div>}
      </div>

      {/* Pinned Creator Social Links Footer (Visible in Simple & Advanced Modes) */}
      <footer className="creator-footer">
        <span className="creator-credit" title="Made by @risu.4p">
          Created by <strong>Risu</strong>
        </span>
        <div className="creator-pills">
          {CREATOR_LINKS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`social-pill social-${item.id}`}
              title={`${item.label} (${item.handle})`}
              onClick={() => handleOpenExternal(item.url)}
            >
              <SocialIcon platform={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </footer>
    </div>
  );
};

const SocialIcon: React.FC<{ platform: 'tiktok' | 'instagram' | 'youtube' }> = ({ platform }) => {
  if (platform === 'tiktok') {
    return (
      <svg className="social-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M16.6 5.82A4.28 4.28 0 0 1 15.53 3h-3.08v12.4a2.81 2.81 0 1 1-2.81-2.81c.31 0 .6.05.88.15V9.55a6 6 0 0 0-.88-.07 5.92 5.92 0 1 0 5.92 5.92V9.12a7.4 7.4 0 0 0 4.4 1.43V7.45a4.28 4.28 0 0 1-3.36-1.63Z" />
      </svg>
    );
  }
  if (platform === 'instagram') {
    return (
      <svg
        className="social-svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.3" cy="6.7" r="1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg className="social-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M5.8 5h12.4C20.4 5 22 6.6 22 8.8v6.4c0 2.2-1.6 3.8-3.8 3.8H5.8C3.6 19 2 17.4 2 15.2V8.8C2 6.6 3.6 5 5.8 5Zm4 3.8v6.4l6.1-3.2-6.1-3.2Z"
      />
    </svg>
  );
};

const CollapsibleCard: React.FC<{
  title: string;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ title, icon, open, onToggle, children }) => (
  <div className="card">
    <button type="button" className="collapse-header" onClick={onToggle}>
      <span className="section-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
        {icon}
        {title}
      </span>
      {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </button>
    {open && <div className="collapse-body">{children}</div>}
  </div>
);

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <div className="toggle-row">
    <span>{label}</span>
    <button
      type="button"
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
    >
      <div className="switch-knob" />
    </button>
  </div>
);
