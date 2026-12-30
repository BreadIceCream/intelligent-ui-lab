import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

// 同一 HEAD 上可能包含多次本地修正，绑定实现、依赖锁文件和评测工具。
export function sourceFingerprint() {
  const source = createHash('sha256');
  const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--',
    'apps/*/src/**', 'packages/*/src/**', 'pnpm-lock.yaml', 'tests/live/**',
    'tests/evaluation/config.mjs', 'tests/harness/**'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  for (const path of paths.split('\0').filter(Boolean).sort()) {
    if (existsSync(path)) source.update(path).update('\0').update(readFileSync(path)).update('\0');
  }
  return source.digest('hex');
}
