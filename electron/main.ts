import path from 'node:path';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  Tray
} from 'electron';
import { LyricsService } from './lyricsService';
import { CursorLyricSettings, EffectPreset, SettingsStore } from './settingsStore';
import { BridgeStatus, MediaBridge, MediaPlaybackUpdate } from './smtcBridge';
import { createTrayIcon } from './trayIcon';

// Prevent Windows 11 DWM / DirectComposition from promoting a transparent overlay to an opaque black fullscreen surface
app.commandLine.appendSwitch('enable-transparent-visuals');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let overlayWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let tray: Tray | null = null;

let settingsStore: SettingsStore;
let lyricsService: LyricsService;
let mediaBridge: MediaBridge;

let lastRealMedia: MediaPlaybackUpdate | null = null;
let lastBroadcastMedia: MediaPlaybackUpdate | null = null;
let lastSyncEngineStatus: Record<string, unknown> = {
  engine: 'idle',
  provider: '',
  fromCache: false,
  audioLoopbackActive: false,
  vocalEnergy: 0
};
let activeDisplayId: number | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
let topMostKeepAliveTimer: NodeJS.Timeout | null = null;
let lastCursorX = -1;
let lastCursorY = -1;
let registeredToggleHotkey: string | null = null;

// Built-in Demo Mode state
let demoRunning = false;
let demoStartedEpochMs = 0;
let demoTimer: NodeJS.Timeout | null = null;
const DEMO_DURATION_MS = 28_000;

function getRendererUrl(hash: 'overlay' | 'settings'): string {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    return `${devUrl}#${hash}`;
  }
  const indexHtml = path.join(__dirname, '..', 'dist', 'index.html');
  return `file://${indexHtml.replace(/\\/g, '/')}#${hash}`;
}

/**
 * Windows DWM / DirectComposition promotes any frameless transparent window whose exact
 * rectangle equals `display.bounds` (width === bounds.width && height === bounds.height)
 * into an opaque fullscreen presentation surface (solid black screen on hybrid/laptop GPUs).
 * Trimming 1px off the bottom edge keeps the overlay floating cleanly above 99.9% of the
 * Windows taskbar while guaranteeing Windows never strips per-pixel alpha transparency.
 */
function getSafeOverlayBounds(displayBounds: Electron.Rectangle): Electron.Rectangle {
  return {
    x: displayBounds.x,
    y: displayBounds.y,
    width: displayBounds.width,
    height: Math.max(100, displayBounds.height - 1)
  };
}

function enforceOverlayTopMost(displayBounds?: Electron.Rectangle): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  if (displayBounds) {
    // Full display bounds minus 1px bottom edge: floats above Windows taskbar without triggering DWM black fullscreen bug
    overlayWindow.setBounds(getSafeOverlayBounds(displayBounds), false);
  }
  overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  overlayWindow.setFocusable(false);
}

function createOverlayWindow(): void {
  const display = screen.getPrimaryDisplay();
  activeDisplayId = display.id;
  const safeBounds = getSafeOverlayBounds(display.bounds);

  overlayWindow = new BrowserWindow({
    x: safeBounds.x,
    y: safeBounds.y,
    width: safeBounds.width,
    height: safeBounds.height,
    transparent: true,
    frame: false,
    thickFrame: false,
    show: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  enforceOverlayTopMost(display.bounds);

  overlayWindow.once('ready-to-show', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    enforceOverlayTopMost(display.bounds);
    if (!settingsStore?.get().overlayPaused) {
      overlayWindow.showInactive();
    }
  });

  void overlayWindow.loadURL(getRendererUrl('overlay'));

  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });

  screen.on('display-metrics-changed', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const d = screen.getDisplayNearestPoint(cursor);
    activeDisplayId = d.id;
    enforceOverlayTopMost(d.bounds);
  });

  // Gently keep overlay above Windows taskbar even after taskbar clicks without stealing focus
  if (topMostKeepAliveTimer) clearInterval(topMostKeepAliveTimer);
  topMostKeepAliveTimer = setInterval(() => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    if (!settingsStore?.get().overlayPaused && overlayWindow.isVisible()) {
      overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    }
  }, 2000);
}

function createSettingsWindow(): void {
  const workArea = screen.getPrimaryDisplay().workArea;
  const width = 432;
  const height = Math.min(740, workArea.height - 32);
  const x = Math.round(workArea.x + workArea.width - width - 18);
  const y = Math.round(workArea.y + workArea.height - height - 18);

  settingsWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 396,
    minHeight: 560,
    frame: false,
    thickFrame: false,
    transparent: true,
    resizable: true,
    skipTaskbar: false,
    show: false,
    alwaysOnTop: true,
    icon: createTrayIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  void settingsWindow.loadURL(getRendererUrl('settings'));

  // Always route any external navigation to the user's default browser rather than inside Electron
  settingsWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  settingsWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      settingsWindow?.hide();
    }
  });
}

let isQuitting = false;

function toggleSettingsWindow(forceShow = false): void {
  if (!settingsWindow) {
    createSettingsWindow();
  }
  if (!settingsWindow) return;

  if (forceShow || !settingsWindow.isVisible()) {
    const cursor = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    const [w, h] = settingsWindow.getSize();
    const x = Math.round(area.x + area.width - w - 18);
    const y = Math.round(area.y + area.height - h - 18);
    settingsWindow.setPosition(x, y);
    settingsWindow.show();
    settingsWindow.focus();
  } else {
    settingsWindow.hide();
  }
}

function setupTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('RyxMp — Cursor-Spawned Kinetic Lyrics');
  tray.on('click', () => toggleSettingsWindow());
  rebuildTrayMenu();
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const settings = settingsStore.get();
  const presets: Array<{ id: EffectPreset; label: string }> = [
    { id: '3d-cursor-light', label: '3D Cursor-Light' },
    { id: 'liquid-chrome', label: 'Liquid Chrome 3D' },
    { id: 'kinetic-ribbon', label: 'Kinetic Ribbon Trail' },
    { id: 'bass-shockwave', label: 'Bass-Shockwave Stamp' },
    { id: 'kinetic-pop', label: 'Kinetic Pop' },
    { id: 'glitch-vhs', label: 'Glitch / VHS' },
    { id: 'float-dissolve', label: 'Float & Dissolve' },
    { id: 'type-impact', label: 'Type-Impact' }
  ];

  const menu = Menu.buildFromTemplate([
    {
      label: `Open Settings (${settings.globalHotkey.replace('CommandOrControl', 'Ctrl')})`,
      click: () => toggleSettingsWindow(true)
    },
    { type: 'separator' },
    {
      label: settings.overlayPaused ? 'Resume Overlay' : 'Pause / Hide Overlay',
      click: () => applySettingsPatch({ overlayPaused: !settings.overlayPaused })
    },
    {
      label: demoRunning ? 'Stop Cursor Demo' : 'Run Cursor Demo',
      click: () => toggleDemoMode()
    },
    { type: 'separator' },
    {
      label: 'Sync Offset -50ms (Ctrl+Shift+Left)',
      click: () => nudgeActiveSyncOffset(-50)
    },
    {
      label: 'Sync Offset +50ms (Ctrl+Shift+Right)',
      click: () => nudgeActiveSyncOffset(50)
    },
    { type: 'separator' },
    {
      label: 'Effect Preset',
      submenu: presets.map((p) => ({
        label: p.label,
        type: 'radio',
        checked: settings.effectPreset === p.id,
        click: () => applySettingsPatch({ effectPreset: p.id })
      }))
    },
    { type: 'separator' },
    {
      label: 'Quit RyxMp',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function registerGlobalHotkeys(toggleAccelerator: string): void {
  if (registeredToggleHotkey) {
    try {
      globalShortcut.unregister(registeredToggleHotkey);
    } catch {
      // ignore
    }
    registeredToggleHotkey = null;
  }

  const trimmed = toggleAccelerator.trim();
  if (trimmed) {
    try {
      const ok = globalShortcut.register(trimmed, () => toggleSettingsWindow());
      if (ok) {
        registeredToggleHotkey = trimmed;
      }
    } catch {
      // Ignore invalid custom hotkey string
    }
  }

  // Always bind live sync offset nudge hotkeys: Ctrl+Shift+Left (-50ms) and Ctrl+Shift+Right (+50ms)
  try {
    if (!globalShortcut.isRegistered('CommandOrControl+Shift+Left')) {
      globalShortcut.register('CommandOrControl+Shift+Left', () => {
        nudgeActiveSyncOffset(-50);
      });
    }
    if (!globalShortcut.isRegistered('CommandOrControl+Shift+Right')) {
      globalShortcut.register('CommandOrControl+Shift+Right', () => {
        nudgeActiveSyncOffset(50);
      });
    }
  } catch {
    // Keep app running cleanly if OS reserves shortcut
  }
}

function setTrackSyncOffset(
  trackKey: string,
  offsetMs: number,
  showToast: boolean
): CursorLyricSettings {
  const next = settingsStore.setOffsetForTrack(trackKey, offsetMs);
  broadcastToWindows('settings:changed', next);

  if (showToast && overlayWindow && !overlayWindow.isDestroyed()) {
    const appliedOffset = settingsStore.getOffsetForTrack(trackKey);
    overlayWindow.webContents.send('sync:toast', {
      offsetMs: appliedOffset,
      trackKey,
      trackTitle: lastBroadcastMedia?.active ? lastBroadcastMedia.title : 'Global Default',
      timestamp: Date.now()
    });
  }
  return next;
}

function nudgeActiveSyncOffset(deltaMs: number): CursorLyricSettings {
  const trackKey = lastBroadcastMedia?.active ? lastBroadcastMedia.trackKey : '';
  const current = settingsStore.getOffsetForTrack(trackKey);
  return setTrackSyncOffset(trackKey, current + deltaMs, true);
}

function startCursorTracking(): void {
  if (cursorTimer) return;
  cursorTimer = setInterval(() => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);

    if (display.id !== activeDisplayId) {
      activeDisplayId = display.id;
      enforceOverlayTopMost(display.bounds);
    }

    const localX = pt.x - display.bounds.x;
    const localY = pt.y - display.bounds.y;
    if (localX !== lastCursorX || localY !== lastCursorY) {
      lastCursorX = localX;
      lastCursorY = localY;
      overlayWindow.webContents.send('cursor:move', {
        x: localX,
        y: localY,
        screenWidth: display.bounds.width,
        screenHeight: Math.max(100, display.bounds.height - 1)
      });
    }
  }, 8);
}

function broadcastToWindows(channel: string, payload: unknown): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send(channel, payload);
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send(channel, payload);
  }
}

function emitMediaUpdate(update: MediaPlaybackUpdate): void {
  lastBroadcastMedia = update;
  broadcastToWindows('media:update', update);
}

function applySettingsPatch(patch: Partial<CursorLyricSettings>): CursorLyricSettings {
  const prev = settingsStore.get();
  const next = settingsStore.update(patch);

  if (next.globalHotkey !== prev.globalHotkey) {
    registerGlobalHotkeys(next.globalHotkey);
  }
  if (next.launchAtStartup !== prev.launchAtStartup) {
    try {
      app.setLoginItemSettings({ openAtLogin: next.launchAtStartup });
    } catch {
      // Ignore in non-packaged/restricted environments
    }
  }
  if (
    next.syncMode !== prev.syncMode ||
    next.spotifyOnly !== prev.spotifyOnly ||
    next.spotifyClientId !== prev.spotifyClientId
  ) {
    mediaBridge.updateConfig({
      mode: next.syncMode,
      spotifyOnly: next.spotifyOnly,
      spotifyClientId: next.spotifyClientId
    });
  }

  if (next.overlayPaused !== prev.overlayPaused && overlayWindow && !overlayWindow.isDestroyed()) {
    if (next.overlayPaused) {
      overlayWindow.hide();
    } else {
      const pt = screen.getCursorScreenPoint();
      const d = screen.getDisplayNearestPoint(pt);
      enforceOverlayTopMost(d.bounds);
      overlayWindow.showInactive();
    }
  }

  broadcastToWindows('settings:changed', next);
  rebuildTrayMenu();
  return next;
}

function toggleDemoMode(): boolean {
  if (demoRunning) {
    stopDemoMode();
  } else {
    startDemoMode();
  }
  return demoRunning;
}

function startDemoMode(): void {
  stopDemoMode();
  demoRunning = true;
  demoStartedEpochMs = Date.now();
  broadcastToWindows('demo:changed', true);
  rebuildTrayMenu();

  const emitDemoTick = (isAnchor: boolean) => {
    const now = Date.now();
    let elapsed = now - demoStartedEpochMs;
    let wrapped = false;
    if (elapsed >= DEMO_DURATION_MS) {
      demoStartedEpochMs = now;
      elapsed = 0;
      wrapped = true;
    }
    emitMediaUpdate({
      active: true,
      anchorChanged: isAnchor || wrapped,
      source: 'demo',
      appId: 'RyxMp Demo',
      trackKey: 'ryxmp_demo_track',
      title: 'Neon Cursor Drift (Demo)',
      artist: 'RyxMp Studio',
      album: 'Live Preview',
      isPlaying: true,
      positionMs: elapsed,
      rawPositionMs: 0,
      lastUpdatedUtcMs: demoStartedEpochMs,
      durationMs: DEMO_DURATION_MS,
      playbackRate: 1,
      syncedAtEpochMs: now
    });
  };

  emitDemoTick(true);
  demoTimer = setInterval(() => emitDemoTick(false), 1500);
}

function stopDemoMode(): void {
  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }
  const wasRunning = demoRunning;
  demoRunning = false;
  if (wasRunning) {
    broadcastToWindows('demo:changed', false);
    rebuildTrayMenu();
    if (lastRealMedia) {
      emitMediaUpdate({ ...lastRealMedia, anchorChanged: true });
    } else {
      const now = Date.now();
      emitMediaUpdate({
        active: false,
        anchorChanged: true,
        source: 'smtc',
        appId: '',
        trackKey: '',
        title: '',
        artist: '',
        album: '',
        isPlaying: false,
        positionMs: 0,
        rawPositionMs: 0,
        lastUpdatedUtcMs: now,
        durationMs: 0,
        playbackRate: 1,
        syncedAtEpochMs: now
      });
    }
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('settings:get', () => settingsStore.get());
  ipcMain.handle('settings:update', (_e, patch: Partial<CursorLyricSettings>) =>
    applySettingsPatch(patch)
  );
  ipcMain.handle(
    'syncOffset:set',
    (_e, payload: { trackKey: string; offsetMs: number; showToast?: boolean }) =>
      setTrackSyncOffset(payload.trackKey, payload.offsetMs, Boolean(payload.showToast))
  );
  ipcMain.handle('syncOffset:nudge', (_e, deltaMs: number) => nudgeActiveSyncOffset(deltaMs));
  ipcMain.handle('media:get', () => lastBroadcastMedia);
  ipcMain.handle('bridge:status', () => mediaBridge.getStatus());
  ipcMain.handle('syncStatus:get', () => lastSyncEngineStatus);
  ipcMain.on('syncStatus:report', (_e, status: Record<string, unknown>) => {
    lastSyncEngineStatus = status;
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('syncStatus:changed', status);
    }
  });
  ipcMain.handle(
    'lyrics:fetch',
    (
      _e,
      params: { trackKey: string; title: string; artist: string; album: string; durationMs: number }
    ) => lyricsService.fetchLyrics(params)
  );
  ipcMain.handle('demo:toggle', () => toggleDemoMode());
  ipcMain.handle('demo:get', () => demoRunning);
  ipcMain.handle('spotify:connect', (_e, clientId: string) =>
    mediaBridge.connectSpotifyWebApi(clientId)
  );
  ipcMain.handle('spotify:disconnect', () => {
    mediaBridge.disconnectSpotifyWebApi();
  });
  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });
  ipcMain.on('settings:hide', () => settingsWindow?.hide());
  ipcMain.on('app:quit', () => {
    isQuitting = true;
    app.quit();
  });
}

app.on('second-instance', () => {
  toggleSettingsWindow(true);
});

app.whenReady().then(() => {
  // Silent Windows WASAPI system loopback audio handler (zero OS permission popups)
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((sources) => {
        const primary = sources[0];
        if (primary) {
          callback({ video: primary, audio: 'loopback' });
        } else {
          callback({});
        }
      })
      .catch(() => callback({}));
  });

  settingsStore = new SettingsStore();
  lyricsService = new LyricsService();
  mediaBridge = new MediaBridge(
    (update) => {
      lastRealMedia = update;
      if (!demoRunning) {
        emitMediaUpdate(update);
      }
    },
    (status: BridgeStatus) => {
      broadcastToWindows('bridge:status', status);
    }
  );

  registerIpcHandlers();
  createOverlayWindow();
  createSettingsWindow();
  setupTray();
  startCursorTracking();

  const initialSettings = settingsStore.get();
  registerGlobalHotkeys(initialSettings.globalHotkey);
  try {
    app.setLoginItemSettings({ openAtLogin: initialSettings.launchAtStartup });
  } catch {
    // Ignore in dev mode
  }
  mediaBridge.start({
    mode: initialSettings.syncMode,
    spotifyOnly: initialSettings.spotifyOnly,
    spotifyClientId: initialSettings.spotifyClientId
  });

  settingsWindow?.once('ready-to-show', () => {
    toggleSettingsWindow(true);
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (cursorTimer) clearInterval(cursorTimer);
  if (topMostKeepAliveTimer) clearInterval(topMostKeepAliveTimer);
  if (demoTimer) clearInterval(demoTimer);
  mediaBridge?.stop();
});

app.on('window-all-closed', () => {
  // Stay resident in System Tray
});
