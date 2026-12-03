import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

const repoRoot = path.resolve(__dirname, '..');

export default defineConfig(({command}) => {
  // Ensure production builds never inherit a stale development NODE_ENV (which causes
  // React dev-runtime `jsxDEV` bundling and doubled bundle sizes in Web & Capacitor APKs).
  if (command === 'build') {
    process.env.NODE_ENV = 'production';
  }

  // Proxy /api to the local backend on whatever SERVER_PORT backend/.env sets (dev only).
  const backendPort =
    command === 'serve'
      ? loadEnv('development', path.resolve(repoRoot, 'backend'), 'SERVER_PORT').SERVER_PORT || '3002'
      : '3002';

  return {
    root: __dirname,
    // Client-safe VITE_* values live in frontend/.env; server secrets stay in backend/.env.
    envDir: __dirname,
    plugins: [
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: {
        '@': __dirname,
      },
    },
    build: {
      outDir: path.resolve(__dirname, 'dist'),
      emptyOutDir: true,
      target: ['es2019', 'chrome80'],
      cssTarget: 'chrome80',
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            if (!normalized.includes('/node_modules/')) return;
            if (
              normalized.includes('/node_modules/react/') ||
              normalized.includes('/node_modules/react-dom/') ||
              normalized.includes('/node_modules/scheduler/')
            ) {
              return 'react-vendor';
            }
            if (normalized.includes('/node_modules/@tanstack/react-query')) return 'query-vendor';
            if (normalized.includes('/node_modules/lucide-react/')) return 'icons-lucide';
            if (normalized.includes('/node_modules/@fortawesome/')) return 'icons-fa';
            if (normalized.includes('/node_modules/leaflet/')) return 'maps-leaflet';
            if (normalized.includes('/node_modules/better-auth/')) return 'auth-vendor';
            if (normalized.includes('/node_modules/firebase/') || normalized.includes('/node_modules/@firebase/')) {
              return 'firebase-vendor';
            }
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      hmr: process.env.DISABLE_HMR !== 'true',
      port: 5173,
      strictPort: true,
      fs: {
        // Allow importing ../shared from the dev server.
        allow: [repoRoot],
      },
      proxy: {
        '/api': {
          target: `http://localhost:${backendPort}`,
          changeOrigin: true,
        },
      },
    },
  };
});
