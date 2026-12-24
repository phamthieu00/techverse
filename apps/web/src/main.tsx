import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource-variable/space-grotesk/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import '@techverse/ui/theme.css';
import './styles.css';
import '@techverse/world-map/world.css';
import { startSync } from '@techverse/learning-engine';
import { App } from './App';
import { watchForMissingFiles } from './stale';

watchForMissingFiles();

// Sync with the API only when one is configured; without it the app is fully usable offline.
// An empty value means "same origin" (the Vite dev server proxies /api to the API).
const apiUrl = import.meta.env.VITE_API_URL;
const sync = typeof apiUrl === 'string' ? startSync({ baseUrl: apiUrl }) : null;

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App sync={sync} />
  </StrictMode>,
);
