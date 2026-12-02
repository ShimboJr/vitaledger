import * as React from 'react';
import ReactDOM from 'react-dom/client';
import '@/i18n';
import '@/styles/globals.css';
import { App } from '@/App';
import { registerServiceWorker } from '@/lib/pwa';

registerServiceWorker();

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

