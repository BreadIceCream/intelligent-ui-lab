// 仅供 Node 离线测试编写合成程序。真实回放只读第二版程序。
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
export const { authorProgram } = (await runnerImport(resolve('fixtures/author-program.ts'))).module;
