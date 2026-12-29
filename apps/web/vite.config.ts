import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.VITE_API_PROXY ?? 'http://localhost:8088';

export default defineConfig(({ mode }) => ({
  // A static deployment has no API. `.env.local` is read by every build, so sync is switched off here.
  define: mode === 'static' ? { 'import.meta.env.VITE_API_URL': 'undefined' } : {},
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    port: 5173,
    // The app talks to the API on its own origin; in development Vite forwards it.
    proxy: {
      '/api': { target: api, ws: true },
    },
  },
  build: {
    target: 'es2023',
    rolldownOptions: {
      output: {
        // Libraries change far less often than the app, so they get their own long-cached chunks.
        // A group chunk is loaded only by the chunks that import it: React Flow stays out of the map.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler|react-router|zustand|use-sync-external-store)[\\/]/, priority: 3 },
            { name: 'motion', test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/, priority: 2 },
            { name: 'flow', test: /node_modules[\\/](@xyflow|d3-[a-z-]+|classcat)[\\/]/, priority: 1 },
            { name: 'yaml', test: /node_modules[\\/]yaml[\\/]/, priority: 1 },
            // The names and summaries of every unit. The map needs them, and they grow with the content, not with the app.
            { name: 'catalog', test: /domains[\\/][a-z-]+[\\/]src[\\/](manifest\.ts|buildings[\\/][a-z-]+[\\/]meta\.ts)$/, priority: 1 },
          ],
        },
      },
    },
  },
}));
