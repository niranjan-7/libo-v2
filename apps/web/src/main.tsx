import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
// Inter is bundled with the app (no request to Google Fonts before text can render).
import '@fontsource-variable/inter';
import './styles/tokens.css';
import { installErrorReporter } from './lib/errorReporter';

// Browser crashes go to error monitoring (see the Organization Hub).
installErrorReporter();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Lets the app be installed and open without signal. Off in development, where it would hide changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
