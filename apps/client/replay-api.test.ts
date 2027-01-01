import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createServer, normalizePath, type ViteDevServer } from 'vite';
import { expect, it } from 'vitest';
import { replayApi } from './replay-api';

it('开发服务更新入口和跨目录依赖，保留在途处理并在修正后恢复', async () => {
  // Vite 忽略 test-results，系统临时目录在 Windows 沙箱中也可能带 URL 片段符号。
  const temp = join(import.meta.dirname, '../../.vite');
  await mkdir(temp, { recursive: true });
  const workspace = await mkdtemp(join(temp, 'iui-dev-'));
  const root = join(workspace, 'client');
  const entry = join(workspace, 'server', 'entry.ts');
  const dependency = join(workspace, 'shared', 'version.ts');
  let server: ViteDevServer | undefined;
  const source = (prefix: string) => `
    import { version } from '../shared/version';
    export const createReplayState = () => ({ pending: null });
    export const createReplayMiddleware = (_, state) => (req, res) => {
      const text = '${prefix}' + version;
      if (req.url === '/api/pause') {
        state.pending = () => res.end(text);
        res.write('paused:');
      } else {
        if (req.url === '/api/resume') state.pending();
        res.end(text);
      }
    };
  `;
  try {
    for (const folder of ['client', 'server', 'shared']) await mkdir(join(workspace, folder));
    await writeFile(dependency, 'export const version = 1;');
    await writeFile(entry, source('first-'));
    server = await createServer({
      configFile: false, root, appType: 'custom', plugins: [replayApi(entry)], logLevel: 'silent',
      optimizeDeps: { noDiscovery: true },
      server: { host: '127.0.0.1', port: 0, fs: { allow: [workspace], deny: ['**/server/**'] } },
    });
    await server.listen();
    const origin = 'http://127.0.0.1:' + (server.httpServer!.address() as AddressInfo).port;
    const get = (path = '/api/version') => fetch(origin + path, { signal: AbortSignal.timeout(10000) });
    const current = async () => (await get()).text();
    expect(await current()).toBe('first-1');
    expect((await get('/@fs/' + normalizePath(entry))).status).toBe(403);
    const pending = await get('/api/pause');
    await writeFile(dependency, 'export const version = 2;');
    await expect.poll(current).toBe('first-2');
    await writeFile(entry, source('next-'));
    await expect.poll(current).toBe('next-2');
    expect(await (await get('/api/resume')).text()).toBe('next-2');
    expect(await pending.text()).toBe('paused:first-1');
    // 分开连续保存，避免文件监听器将同一路径的两次写入合并成一次事件。
    await new Promise(resolve => setTimeout(resolve, 150));
    await writeFile(dependency, 'throw Error("secret-debug-value");export const version = 3;');
    await expect.poll(async () => (await get()).status).toBe(503);
    const error = await current();
    expect(error).toContain('开发服务加载失败');
    expect(error).not.toContain('secret-debug-value');
    await new Promise(resolve => setTimeout(resolve, 150));
    await writeFile(dependency, 'export const version = 4;');
    await expect.poll(current).toBe('next-4');
  } finally {
    await server?.close();
    await rm(workspace, { recursive: true, force: true });
  }
}, 20000);
