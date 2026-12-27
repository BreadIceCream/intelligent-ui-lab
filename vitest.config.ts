import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    css: true,
    environment: 'node',
    include: ['**/*.test.{ts,tsx}'],
    // 性能对照可能保存旧提交的完整源码。旧测试只在对应的独立工作区运行。
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**', 'test-results/**'],
  },
});
