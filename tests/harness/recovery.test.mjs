import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { runRecovery } from './recovery.mjs';

test('离线恢复分别核实健康对照、本地修复和六次模拟提议', async t => {
  const batch = `harness-recovery-test-${randomUUID()}`;
  const path = resolve('test-results', 'runs', batch);
  const network = globalThis.fetch;
  let external = 0;
  globalThis.fetch = () => { external++; throw new Error('unexpected-upstream'); };
  t.after(() => {
    globalThis.fetch = network;
    if (!existsSync(path)) return;
    for (const file of readdirSync(path)) {
      assert.match(file, /^(?:report\.json|C-(?:TOOLTIP|OWNER|PACKING|SCALE|SWITCH_INVERSE|SELECT_DERIVED)\.ndjson)$/u);
      unlinkSync(resolve(path, file));
    }
    rmdirSync(path);
  });

  const result = await runRecovery(batch);
  assert.equal(result.pass, true, JSON.stringify(result, null, 2));
  assert.equal(result.mode, 'offline');
  assert.equal(result.externalRequests, 0);
  assert.equal(external, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  const { healthy, deterministic, simulated } = result;
  assert.deepEqual([healthy.total, healthy.passed, healthy.originalFailures, healthy.falseRepairs, healthy.repairRequests, healthy.protected], [3, 3, 0, 0, 0, 3]);
  assert.deepEqual([deterministic.total, deterministic.passed, deterministic.originalFailures, deterministic.repairRequests, deterministic.protected], [3, 3, 3, 0, 3]);
  assert.deepEqual(deterministic.cases.flatMap(item => item.repairs), [
    { method: 'local', code: 'visual.alias' }, { method: 'local', code: 'visual.literal' }, { method: 'local', code: 'visual.omit' },
  ]);
  assert(deterministic.cases.every(item => item.equivalent && item.protectedState));
  for (const item of [...healthy.cases, ...deterministic.cases]) {
    assert.deepEqual(item.runtime, { committedVersions: 2, dispatches: 4, committedActions: 4, finalValue: 0 });
  }
  assert.equal(simulated.source, 'fixture');
  assert.equal(simulated.report, resolve(path, 'report.json'));
  assert.deepEqual([simulated.total, simulated.passed, simulated.originalFailures, simulated.repairRequests, simulated.protected], [6, 6, 6, 6, 6]);
  for (const group of [healthy, deterministic, simulated]) {
    assert(group.dispatches > 0);
    assert.equal(group.committedActions, group.dispatches);
  }
  assert(simulated.cases.every(item => item.original.kind === 'compile' || (item.id === 'OWNER' && item.original.kind === 'behavior')));
  assert(simulated.cases.every(item => item.replayEquivalent && item.protectedState && item.runtime.candidate === 'committed' &&
    item.runtime.committedActions > 0 && item.runtime.committedActions === item.runtime.dispatches));
});

test('无效批次在启动恢复前报告错误并以非零返回', () => {
  const result = spawnSync(process.execPath, ['tests/harness/recovery.mjs', '../invalid'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /批次名必须是单段/u);
  assert.equal(result.stdout, '');
});
