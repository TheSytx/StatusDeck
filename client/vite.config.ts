import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const rootDir = path.resolve(__dirname, '..');
  const env = loadEnv(mode, rootDir, '');
  const apiHost = env.HOST && env.HOST !== '0.0.0.0' ? env.HOST : '127.0.0.1';
  const apiPort = env.PORT || '3000';
  const apiTarget = `http://${apiHost}:${apiPort}`;

  return {
    envDir: rootDir,
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      host: env.HOST || '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
        '^/s/[^/]+/rss\\.xml$': {
          target: apiTarget,
          changeOrigin: true,
        },
        '^/s/[^/]+/status\\.json$': {
          target: apiTarget,
          changeOrigin: true,
        },
        '^/s/[^/]+/embed/': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/metrics': {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
  };
});
