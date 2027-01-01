import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { replayApi } from './replay-api';

export default defineConfig({
  plugins: [react(), replayApi()],
  build: {
    rollupOptions: {
      output: {
        // React 可跨页面和业务更新复用缓存，其他依赖跟随实际使用处按需加载。
        manualChunks(id) {
          if (/\/node_modules\/(?:react|react-dom|scheduler)\//u.test(id)) return 'react';
        },
      },
    },
  },
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/apps/server/**'] } },
  optimizeDeps: {
    // 明确扫描懒加载入口，防止首次打开地图或公式时临时预构建导致整页重载。
    entries: ['index.html', '../../packages/components/src/world.ts', '../../packages/components/src/Formula.tsx'],
    exclude: ['quickjs-emscripten-core', '@jitl/quickjs-singlefile-browser-release-sync'],
  },
  worker: { format: 'es' },
});
