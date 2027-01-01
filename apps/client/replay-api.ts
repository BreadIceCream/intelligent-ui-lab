import { fileURLToPath } from 'node:url';
import { normalizePath, runnerImport, type Plugin } from 'vite';

type ApiModule = typeof import('../server/src/middleware');

export function replayApi(entry = fileURLToPath(new URL('../server/src/middleware.ts', import.meta.url))): Plugin {
  return {
    name: 'replay-api',
    configureServer(server) {
      const id = '/@fs/' + normalizePath(entry);
      let state: ReturnType<ApiModule['createReplayState']> | undefined;
      let factory: ApiModule['createReplayMiddleware'] | undefined;
      let handle: ReturnType<ApiModule['createReplayMiddleware']>;
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/api/')) return next();

        // 开发时由同一服务的 SSR 模块图追踪本地依赖，未改动时直接命中缓存。
        void server.ssrLoadModule(id).then(exports => {
          if (request.destroyed || response.destroyed) return;
          const api = exports as ApiModule;
          if (!factory || factory !== api.createReplayMiddleware) {
            state ??= api.createReplayState();
            handle = api.createReplayMiddleware({ showProviderErrors: true }, state);
            factory = api.createReplayMiddleware;
          }
          handle(request, response, next);
        }).catch(() => {
          if (response.destroyed || response.writableEnded) return;
          if (response.headersSent) return response.end();
          const message = '开发服务加载失败，请检查终端报错，修正代码后重试。';
          response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify({ field: 'request', error: message, message }));
        });
      });
    },
    async configurePreviewServer(server) {
      const { module } = await runnerImport<ApiModule>(entry);
      server.middlewares.use(module.createReplayMiddleware({ showProviderErrors: true }));
    },
  };
}
