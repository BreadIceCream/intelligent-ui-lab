import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { runOptionBatch } from './repair-option.mjs';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);

function createBatch(t) {
  const name = `option-test-${randomUUID()}`;
  const directory = resolve(workspace, 'test-results', 'runs', name);
  t.after(() => {
    for (const name of ['A-legacy.ndjson', 'report.json']) {
      const file = resolve(directory, name);
      if (existsSync(file)) unlinkSync(file);
    }
    if (existsSync(directory)) rmdirSync(directory);
  });
  return name;
}

function records(result) {
  const raw = readFileSync(result.trace, 'utf8');
  assert.doesNotMatch(raw, /option-fixture-only|Bearer /u);
  return raw.trim().split('\n').map(line => JSON.parse(line));
}

test('A 类单选修复仅在收尾请求，保留独立输入并复核页签和重置', async t => {
  const deny = 'data:text/javascript,globalThis.fetch=()=>{throw%20Error("unexpected-upstream")};';
  const { stdout } = await run(process.execPath,
    ['--import', deny, 'tests/live/repair-option.mjs', '--offline', createBatch(t)], { cwd: workspace, windowsHide: true });
  const result = JSON.parse(stdout);
  assert.equal(result.pass, true);
  assert.equal(result.mainCalls, 0);
  assert.equal(result.repairCalls, 1);
  assert.equal(result.usage.total_tokens, 70);
  assert.deepEqual(JSON.parse(readFileSync(result.report, 'utf8')), Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'report')));
  const trace = records(result);
  const at = kind => trace.findIndex(entry => entry.kind === kind);
  const data = kind => trace[at(kind)].data;
  assert.equal(data('final-boundary').repairCalls, 0);
  assert.equal(data('final-boundary').state.sample, 35);
  assert.ok(at('before-final') < at('final-boundary') && at('final-boundary') < at('request') &&
    at('request') < at('while-pending') && at('while-pending') < at('response-release'));
  const { target, format } = data('request');
  assert.equal(target.source, 'rate');
  assert.deepEqual(target.available, ['解决率对比', '费用占比', '任务分流']);
  assert.deepEqual(format.schema.properties.repairs.items.properties.replacement.enum, [...target.available, null]);
  const { raw, range } = data('fixture');
  assert.equal(raw.slice(range.start, range.end), '["解决率对比","费用占比","任务分流"]');
  assert.equal(data('edit').repairs[0].code, 'model.option');
  assert.deepEqual(data('tabs').map(row => [row.value, row.sample]), [['rate', 42], ['费用占比', 42], ['任务分流', 42], ['rate', 42]]);
  assert.deepEqual(data('offline-recompile'), data('tabs'));
});

test('放弃和越界标签留有决策记录，旧状态不受影响', async t => {
  for (const [replacement, reason, suggestion] of [
    [null, 'declined', { replacement: null }],
    ['未知标签', 'invalid-edit', { outsideEnum: true }],
  ]) {
    const result = await runOptionBatch('--offline', createBatch(t), replacement);
    assert.equal(result.pass, false);
    assert.equal(result.status, 'rejected');
    assert.equal(result.repairCalls, 1);
    const trace = records(result);
    const { line, column } = trace.find(entry => entry.kind === 'fixture').data.range;
    assert.ok(result.decisions.some(entry => entry.reason === reason && entry.line === line && entry.column === column));
    assert.deepEqual(trace.find(entry => entry.kind === 'output').data.suggestion, suggestion);
    assert.equal(trace.find(entry => entry.kind === 'while-pending').data.event.value, 42);
    assert.ok(!trace.some(entry => entry.kind === 'edit' || (entry.kind === 'apply' && entry.data.candidate)));
  }
});
