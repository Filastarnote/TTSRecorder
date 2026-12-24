import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export default defineConfig(({ mode }) => {
  // .env лежит в корне репозитория, а dev-сервер запускается из frontend/.
  // API_TOKEN подставляется в прокси на стороне сервера, как это делает nginx
  // в проде, и не попадает в JS-бандл браузера. BACKEND_URL из .env не берём:
  // это адрес для MCP внутри docker-сети (http://backend:8000).
  const env = loadEnv(mode, repoRoot, '');
  const backendUrl = process.env.DEV_BACKEND_URL ?? env.DEV_BACKEND_URL ?? 'http://127.0.0.1:8000';
  const apiToken = process.env.API_TOKEN ?? env.API_TOKEN ?? '';

  return {
    plugins: [react()],
    server: {
      host: true,
      port: 5173,
      proxy: {
        '/api': {
          target: backendUrl,
          changeOrigin: true,
          ws: true, // WebSocket: live-стрим PCM
          headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : undefined,
        },
      },
    },
    preview: {
      port: 4173,
    },
    build: {
      sourcemap: false,
      chunkSizeWarningLimit: 900,
    },
  };
});
