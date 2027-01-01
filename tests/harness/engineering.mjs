import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { batchFile, writeBatch } from '../live/batch-paths.mjs';

// 保留能在同一个进程中快速执行的核心回归；完整 pnpm test 和端到端验收仍单独运行。
const suites = [
  'packages/protocol/src/component-field-consistency.test.ts',
  'packages/protocol/src/visual-recovery.test.ts',
  'apps/server/src/model/discovery.test.ts',
  'packages/compiler/src/streamed-structure.test.ts',
  'packages/compiler/src/data-composition.test.ts',
  'packages/compiler/src/script-views.test.ts',
  'packages/runtime/src/render-program.test.ts',
  'packages/runtime/src/ui-budget.test.ts',
  'packages/runtime/src/reuse-tree.test.ts',
  'packages/compiler/src/repair-policy.test.ts',
  'packages/runtime/src/quickjs-isolation.test.ts',
  'packages/runtime/src/control-events.test.ts',
  'packages/runtime/src/repair-commit.test.ts',
  'packages/renderer-react/src/tree-renderer.test.tsx',
];

function contracts(dir) {
  const target = batchFile(dir, 'contracts.json');
  const job = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...suites, '--maxWorkers=2',
    '--reporter=json', '--outputFile=' + target], { stdio: 'inherit' });
  if (job.error) throw job.error;
  const report = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {};
  const failed = suites.filter(suite => !report.testResults?.some(result =>
    result.name.replaceAll('\\', '/').endsWith('/' + suite) && result.status === 'passed' &&
    result.assertionResults.some(test => test.status === 'passed')));
  const pass = job.status === 0 && report.success === true && !failed.length &&
    report.numTotalTests === report.numPassedTests;
  return { pass, failed, passed: report.numPassedTests, total: report.numTotalTests };
}

export async function runEngineering() {
  const name = 'engineering-' + Date.now() + '-' + randomBytes(3).toString('hex');
  const dir = writeBatch(name, { exclusive: true });
  const out = { name };
  const checks = {
    contracts: () => contracts(dir),
    recovery: async () => (await import('./recovery.mjs')).runRecovery(name + '-recovery'),
    stream: async () => (await import('../live/benchmark-subtrees.mjs')).runStream(),
  };
  for (const [key, run] of Object.entries(checks)) {
    try { out[key] = await run(); }
    catch (error) { out[key] = { pass: false, reason: error.message }; }
  }
  out.pass = Object.keys(checks).every(key => out[key].pass === true);
  writeFileSync(batchFile(dir, 'report.json'), JSON.stringify(out, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const { healthy, deterministic, simulated } = out.recovery;
  const summary = { pass: out.pass, batch: name, contracts: out.contracts,
    recovery: out.recovery.pass ? {
      healthy: healthy.passed + '/' + healthy.total, falseRepairs: healthy.falseRepairs,
      deterministic: deterministic.passed + '/' + deterministic.total,
      simulated: simulated.passed + '/' + simulated.total, externalRequests: out.recovery.externalRequests,
    } : out.recovery,
    stream: out.stream.pass ? out.stream.comparisons.map(row => ({
      protocol: row.protocol, firstInputChunk: row.streamed.firstInputChunk,
      bufferedInputChunk: row.complete.firstInputChunk, terminalMatch: row.terminalMatch,
    })) : out.stream };
  console.log(JSON.stringify(summary, null, 2));
  return out.pass;
}
