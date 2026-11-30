import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Build marker — bumping it changes the hashed bundle, which is what the kiosk self-update
// (index.html) watches for. Bump to push an index.html-only change to the wall tablet.
(window as unknown as { __GLASSHAUS_BUILD__?: string }).__GLASSHAUS_BUILD__ = '2026-11-02b';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
