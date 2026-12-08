import { contextBridge, ipcRenderer } from 'electron';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('cursorLyric', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:update', patch),
  setSyncOffset: (trackKey: string, offsetMs: number, showToast = false) =>
    ipcRenderer.invoke('syncOffset:set', { trackKey, offsetMs, showToast }),
  nudgeSyncOffset: (deltaMs: number) => ipcRenderer.invoke('syncOffset:nudge', deltaMs),
  getMediaState: () => ipcRenderer.invoke('media:get'),
  getBridgeStatus: () => ipcRenderer.invoke('bridge:status'),
  getSyncEngineStatus: () => ipcRenderer.invoke('syncStatus:get'),
  reportSyncEngineStatus: (status: Record<string, unknown>) =>
    ipcRenderer.send('syncStatus:report', status),
  fetchLyrics: (params: Record<string, unknown>) => ipcRenderer.invoke('lyrics:fetch', params),
  toggleDemo: () => ipcRenderer.invoke('demo:toggle'),
  getDemoState: () => ipcRenderer.invoke('demo:get'),
  connectSpotify: (clientId: string) => ipcRenderer.invoke('spotify:connect', clientId),
  disconnectSpotify: () => ipcRenderer.invoke('spotify:disconnect'),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  hideSettings: () => ipcRenderer.send('settings:hide'),
  quitApp: () => ipcRenderer.send('app:quit'),

  onSettingsChanged: (cb: (settings: unknown) => void) => subscribe('settings:changed', cb),
  onMediaUpdate: (cb: (update: unknown) => void) => subscribe('media:update', cb),
  onBridgeStatus: (cb: (status: unknown) => void) => subscribe('bridge:status', cb),
  onSyncEngineStatus: (cb: (status: unknown) => void) => subscribe('syncStatus:changed', cb),
  onCursorMove: (cb: (point: unknown) => void) => subscribe('cursor:move', cb),
  onDemoChanged: (cb: (running: boolean) => void) => subscribe('demo:changed', cb),
  onSyncToast: (cb: (event: unknown) => void) => subscribe('sync:toast', cb)
});
