import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type Connect, type Plugin } from 'vite';

function replayApi(): Plugin {
  async function mount(middlewares: Connect.Server) {
    const entry = fileURLToPath(new URL('../server/src/middleware.ts', import.meta.url));
    // 由服务端模块运行器解析工作区内的 TypeScript 依赖。
    const { module } = await runnerImport<typeof import('../server/src/middleware')>(entry);
    middlewares.use(module.createReplayMiddleware());
  }

  return {
    name: 'replay-api',
    configureServer: server => mount(server.middlewares),
    configurePreviewServer: server => mount(server.middlewares),
  };
}

export default defineConfig({
  plugins: [react(), replayApi()],
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/apps/server/**'] } },
  // Worker 在首次回放时才加载，避免此时优化新依赖触发页面重载。
  optimizeDeps: {
    exclude: ['quickjs-emscripten-core', '@jitl/quickjs-singlefile-browser-release-sync'],
  },
  worker: { format: 'es' },
});
