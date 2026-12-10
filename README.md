# RyxMp — GPU-Accelerated Windows Kinetic Lyrics Overlay

**RyxMp** is a lightweight, transparent, click-through Windows desktop overlay built with **Electron + Vite + React + TypeScript + Framer Motion**. As songs play on Spotify (or any Windows media player), individual words spawn around your live cursor, lock to their exact screen coordinate, and animate at up to 120fps above all windows and the Windows taskbar.

## Live Demonstration

<p align="center">
  <a href="https://github.com/RisueM4p/RyxMp/blob/main/assets/demonstration.mp4" title="Watch Full 60fps Demonstration Video (with Audio)">
    <img src="./assets/demonstration-preview.gif" alt="RyxMp Live Demonstration Preview" width="760" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/RisueM4p/RyxMp/blob/main/assets/demonstration.mp4"><strong>▶ Watch Full 60fps Demonstration Video (assets/demonstration.mp4)</strong></a>
  &nbsp;•&nbsp;
  <a href="https://raw.githubusercontent.com/RisueM4p/RyxMp/main/assets/demonstration.mp4">Direct MP4 Download</a>
</p>

---

## Quick Start (Zero API Keys Required)

### Option A: Run from Standalone `.exe`
1. Download or launch **`RyxMp 1.5.2.exe`** (portable) or install via **`RyxMp Setup 1.5.2.exe`**.
2. Open **Spotify Desktop** and press **Play** — RyxMp automatically reads playback through Windows' native Media Session (`GlobalSystemMediaTransportControls`) with zero login required.
3. Want to test without music? Click **Preview at Cursor** in the Settings popover and move your mouse around the screen.

### Option B: Run from Source (Development)
**Prerequisites:** Windows 10 / 11 and Node.js 20+.

```powershell
cd RyxMp
npm install
npm run dev
```

### Build Standalone Windows `.exe`
```powershell
cd RyxMp
npm run typecheck
npm test
npm run build
```
Built installers and portable binaries are generated in `release/`:
- `RyxMp 1.5.2.exe` — Portable single-file executable
- `RyxMp Setup 1.5.2.exe` — NSIS Windows Installer

---

## How to Use Each Feature

### 1. Settings Window Modes (`Simple` vs. `Advanced`)
Open or hide the Settings popover anytime with **`Ctrl+Shift+L`** or by clicking the **RyxMp** icon in the Windows System Tray. Use the **`Simple | Advanced`** switch in the top header:
- **Simple Mode:** Clean everyday view with:
  - **Live Interactive Mini-Preview Box:** Hover and move your cursor inside the top preview box to test 3D Cursor-Light shading, Liquid Chrome reflections, fonts, colors, and backing vocals live.
  - **Overlay Active / Paused** toggle & **Preview at Cursor** demo button.
  - **Animation Style** preset cards.
  - **Font & Size** selector + **Text Color & Glow / Light Color** swatches.
  - **Smart Word Colors & Vibes** toggle & **Precise Cursor** toggle.
- **Advanced Mode:** Unlocks three collapsible precision panels:
  - **Sync & Audio** (Sync Offset slider, Word Sync Mode, Vocal Sensitivity, Sync Source Badge, Optional Spotify Web API Fallback).
  - **Spatial & 3D Physics** (Animation Style, Smart Word Vibes, Backing Vocals behavior, 3D Z-Depth Spread, Cursor Light Intensity, Precise Cursor, Spawn Radius, Word Lifetime, Contrast/Shadow/ALL CAPS).
  - **Hotkeys & System** (Custom global hotkey, Sync nudge shortcuts, Spotify-only filter, Launch at Windows Startup).

---

### 2. Animation Style Presets (How Each One Works)
| Preset | Visual Behavior |
|---|---|
| **3D Cursor-Light** *(Default)* | Words pop forward in 3D space (`-40px` to `+240px`, scaling `1.15x–1.45x` in foreground) with true GPU-composited X/Y 3D rotation, once-at-spawn studio lighting, razor-sharp 5-step solid 3D extrusion + grounded ambient shadow, and smooth 3D recede handover exits when the next line starts. |
| **Liquid Chrome 3D** | Metallic silver-glass typography with a bright reflective light band that sweeps across the letters dynamically as your cursor moves past them. |
| **Kinetic Ribbon Trail** | Leaves 3 decaying ghost echoes staggered backward in Z-depth (`opacity: 0.24 → 0.15 → 0.08`) trailing behind each spawned word. |
| **Bass-Shockwave** | Heavy editorial typography that slams onto screen (`1.78 → 0.93 → 1.0`) with subtle 3D recoil and an expanding radial shockwave ring behind the word. |
| **Kinetic Pop** | Snappy spring bounce (`0.4 → 1.15 → 1.0`) with subtle random rotation (`-8°` to `+8°`), gentle upward drift, and crisp fade-out. |
| **Glitch / VHS** | RGB cyan/magenta chromatic aberration split on spawn with horizontal jitter and VHS opacity flicker. |
| **Float & Dissolve** | Smooth upward buoyancy drift with progressive Gaussian blur-out as words fade. |
| **Type-Impact** | Punchy drop-in scale (`1.6 → 1.0`) with a brief luminous glow burst. |

---

### 3. Cursor Placement (`Precise Cursor` vs. Radial Scatter)
- **Radial Scatter (`Precise Cursor: OFF`, default):** Words spawn randomly in a ring around your pointer between **Min Pointer Clearance** and **Max Spawn Radius**, never covering the exact pointer tip and never clipping off-screen.
- **Precise Cursor (`Precise Cursor: ON`):** Bypasses radial scatter and spawns every lead word directly above your exact cursor tip. In Advanced mode, the Spawn Radius sliders automatically dim while Precise Cursor is active.
- **World-Locked Rule:** Regardless of mode, once a word spawns at `(spawnX, spawnY)`, it **stays locked** to that exact screen position and never chases your mouse afterward.

---

### 4. Automatic Semantic Word-Vibe Engine (`Smart Word Colors & Vibes`)
Enabled by default in Simple Mode (turn off anytime for pure monochrome theme colors). RyxMp automatically detects iconic lyrical keywords and applies bespoke colors, glows, and physics:
- **Love & Passion** (`love`, `heart`, `heartbeat`, `kiss`, `darling`, `red`, `roses`, …): Crimson/Rose Red (`#FF2A55`), double-thump heartbeat pulse, and floating crimson micro-embers.
- **Fire & Heat** (`fire`, `burn`, `flame`, `hot`, `heat`, `sun`, `wild`, `rage`, …): Luminous Gold/Amber with fiery `#FF5E00` glow and upward heat-shimmer distortion.
- **Ice & Cold** (`cold`, `ice`, `frozen`, `snow`, `winter`, `tears`, `cry`, `rain`, `ocean`, `blue`, `lonely`): Glacial Ice-Blue (`#E0F2FE`) with cyan glow and heavy downward gravity sink.
- **Night, Space & Cosmic** (`night`, `midnight`, `dark`, `shadow`, `moon`, `stars`, `sky`, `dream`, `galaxy`, `void`): High-contrast Luminous Lavender (`#F3E8FF`) core, Electric Violet (`#A855F7`) glow, crisp dark drop-shadow outline, and starlight twinkles.
- **Broken & Glitch** (`broken`, `shatter`, `tear`, `hurt`, `pain`, `lies`, `fake`, `crash`, `fade`): Horizontal chromatic slice jitter and stutter frame.
- **Action / Directional Verbs:** `fall` / `drop` → accelerated downward drop; `fly` / `high` / `rise` / `heaven` → buoyant upward lift; `stop` / `freeze` / `wait` → zero-drift dead-stop freeze in mid-air.

---

### 5. Automatic Built-In Kinetic Upgrades
- **Held-Note / Long-Word Overdrive:** Any lead word with `≥ 9` characters (e.g., *unconditionally*, *extraordinary*) or sustained for `≥ 950ms` automatically activates per-character sine-wave vibrato, rapid 52ms kinetic font-morphing across 5 high-contrast typefaces before snapping to your chosen font, micro-tremor, and an expanding energy aura.
- **Second Voices / Backing Vocals `( )`:** Parenthetical ad-libs (`(...)` / `（...）`) run on an independent layer so they never cut off lead lyrics:
  - **Whispered / Echoed Harmonies** *(e.g. `(falling down)`)*: Float deeper in Z-space with italic styling, `±18px` stereo drift, trailing blur, and expanding reverb-tail letter-spacing.
  - **Short Hype Ad-Libs** *(e.g. `(yeah)`, `(oh!)`, `(uh)`, `(let's go)`)*: Punchy hollow neon-outlined pop-in (`-webkit-text-stroke`) with bouncy tilt.
  - Configure in **Advanced → Spatial & 3D Physics → Backing Vocals**: *Separate Layer (Default)*, *Same Layer*, or *Hide Backing Vocals*.
- **Live Sub-Bass Beat Pulse:** Silently taps Windows WASAPI loopback audio (`20 Hz – 140 Hz`, zero echo) so active words subtly breathe in scale (`+0%..+8%`) and pulse their 3D Cursor-Light glow on kick hits.

---

### 6. Dual-Tier Word-by-Word Sync & Live Millisecond Offset
- **Multi-Source Word-Level Resolver:** Queries **Lyrics+ (Apple Music / QQ)**, **NetEase YRC**, and **LRCLIB** in parallel (filtered to ±2s of track duration) to get true human-timed word karaoke timestamps whenever available, cached locally per track.
- **Real-Time Vocal-Onset Aligner:** For tracks with only line-level `.lrc` timestamps, locks Word 0 to the exact line start and pops Word 1..N on live `300 Hz – 3,400 Hz` vocal energy transients (with automatic max-deadline fallback so soft vocals are never skipped).
- **Word Sync Modes (Advanced → Sync & Audio):**
  - *Auto (Word-LRC + Live Vocal)* *(default)*
  - *Strict Word-LRC Only*
  - *Live Vocal Onset Only*
- **Vocal Sensitivity Slider:** Slide left for slow/acoustic tracks, right for rapid rap vocals.
- **Live Sync Offset Hotkeys (Saved Per Song):**
  - **`Ctrl+Shift+Left`**: Shift lyrics **`-50ms`** earlier (shows temporary HUD toast).
  - **`Ctrl+Shift+Right`**: Shift lyrics **`+50ms`** later.
  - Or fine-tune in `25ms` steps (`-2000ms` to `+2000ms`) in **Advanced → Sync & Audio**.

---

### Keyboard Shortcuts Summary
| Shortcut | Action |
|---|---|
| **`Ctrl+Shift+L`** *(customizable)* | Show / Hide the RyxMp Settings popover |
| **`Ctrl+Shift+Left`** | Shift current song sync offset `-50ms` (earlier) |
| **`Ctrl+Shift+Right`** | Shift current song sync offset `+50ms` (later) |
| **System Tray Left-Click** | Toggle Settings popover |
| **System Tray Right-Click** | Quick preset switcher, Pause/Resume, Demo Mode, Sync nudge, Quit |
