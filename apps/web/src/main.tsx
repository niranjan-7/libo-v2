import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
// Inter is bundled with the app (no request to Google Fonts before text can render).
import '@fontsource-variable/inter';
import './styles/tokens.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
