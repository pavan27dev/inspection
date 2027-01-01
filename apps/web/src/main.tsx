import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import './styles/index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app';
import { APP_NAME } from './lib/utils';

document.title = APP_NAME;

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The service worker keeps the app itself available without a connection. It is used only in
// the built app: in development it would serve stale files while you edit.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });

  // Files loaded before the worker took control (the first visit) are handed to it to save,
  // now and again a little later for the screens opened in the meantime.
  const report = () =>
    void navigator.serviceWorker.ready.then((registration) => {
      const urls = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((url) => url.startsWith(window.location.origin) && !url.includes('/api/'));
      registration.active?.postMessage({ type: 'SAVE_URLS', urls });
    });
  window.addEventListener('load', () => {
    report();
    setTimeout(report, 8000);
  });
}
