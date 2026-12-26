import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Worker 在首次回放时才加载，避免此时优化新依赖触发页面重载。
  optimizeDeps: {
    exclude: ['quickjs-emscripten-core', '@jitl/quickjs-singlefile-browser-release-sync'],
  },
  worker: { format: 'es' },
});
