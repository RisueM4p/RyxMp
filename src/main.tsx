import React from 'react';
import ReactDOM from 'react-dom/client';
import { OverlayApp } from './overlay/OverlayApp';
import { SettingsApp } from './settings/SettingsApp';
import './styles/global.css';

const mode = window.location.hash.replace('#', '') || 'overlay';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {mode === 'settings' ? <SettingsApp /> : <OverlayApp />}
  </React.StrictMode>
);
