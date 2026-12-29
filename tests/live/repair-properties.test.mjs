import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { runPropertiesBatch } from './repair-properties.mjs';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);
const files = ['A-legacy.ndjson', 'B-json.ndjson', 'C-cfg.ndjson', 'report.json'];

function batch(t) {
  const name = 'properties-test-' + randomUUID();
  const path = resolve(workspace, 'test-results', 'runs', name);
  t.after(() => {
    if (!existsSync(path)) return;
    for (const file of files) {
      const full = resolve(path, file);
      if (existsSync(full)) unlinkSync(full);
    }
    rmdirSync(path);
  });
  return name;
}

function trace(path) {
  const text = readFileSync(path, 'utf8');
  assert.doesNotMatch(text, /offline-fixture-only|Bearer /u);
  return text.trimEnd().split('\n').map(line => JSON.parse(line));
}

test('三协议经正式 SDK、局部编辑和 QuickJS 复核合成复制内容', async t => {
  const name = batch(t);
  const noNetwork = 'data:text/javascript,globalThis.fetch=()=>{throw%20Error("unexpected-upstream")};';
  const { stdout } = await run(process.execPath,
    ['--import', noNetwork, 'tests/live/repair-properties.mjs', '--offline', name], { cwd: workspace, windowsHide: true });
  const result = JSON.parse(stdout);
  const report = JSON.parse(readFileSync(result.report, 'utf8'));
  assert.deepEqual(readdirSync(dirname(result.report)).sort(), files);
  assert.deepEqual(report.cases, result.cases);
  assert.deepEqual(report.cases.map(caseResult => [caseResult.letter, caseResult.protocol]),
    [['A', 'legacy'], ['B', 'json'], ['C', 'cfg']]);
  for (const caseResult of report.cases) {
    assert.equal(caseResult.pass, true);
    assert.equal(caseResult.mainCalls, 0);
    assert.equal(caseResult.repairCalls, 1);
    assert.deepEqual(caseResult.usage, { input_tokens: 82, output_tokens: 24, total_tokens: 106 });
    const entries = trace(caseResult.trace);
    const position = kind => entries.findIndex(entry => entry.kind === kind);
    const data = kind => entries.find(entry => entry.kind === kind).data;
    assert.ok(position('request') < position('toggle-while-pending'));
    assert.ok(position('toggle-while-pending') < position('tail-while-pending'));
    assert.ok(position('tail-while-pending') < position('response-release'));
    assert.equal(entries.filter(entry => entry.kind === 'request').length, 1);
    const { raw, range } = data('fixture');
    assert.equal(raw.slice(range.start, range.end), caseResult.protocol === 'json' ? '\\u8bb0\\u5fc6,memory' : '记忆,memory');
    assert.deepEqual(data('request').target.context, { before: '实验名', after: '重排' });
    assert.equal(data('output').suggestion.replacement, '记忆:memory');
    assert.deepEqual(data('copy').pendingCopy.json, { 实验名: '合成配置🧪', 记忆: false, 重排: false });
    assert.deepEqual(data('copy').memoryCopy.json, { 实验名: '合成配置🧪', 记忆: true, 重排: false });
    assert.deepEqual(data('copy').rerankCopy.json, { 实验名: '合成配置🧪', 记忆: true, 重排: true });
    assert.deepEqual(data('offline-recompile').first, data('copy').pendingCopy);
    assert.deepEqual(data('offline-recompile').last, data('copy').rerankCopy);
  }
});

test('保留候选建议和拒绝原因，额外别名不交给 QuickJS 提交', async t => {
  const replacement = '记忆:memory,memory';
  const { cases } = await runPropertiesBatch('--offline', batch(t), replacement);
  for (const result of cases) {
    assert.equal(result.repairCalls, 1);
    assert.equal(result.status, 'rejected');
    assert.equal(result.pass, false);
    const entries = trace(result.trace);
    const { line, column } = entries.find(entry => entry.kind === 'fixture').data.range;
    const decision = { reason: 'invalid-edit', line, column };
    assert.ok(result.decisions.some(item => item.reason === decision.reason && item.line === line && item.column === column));
    const emitted = entries.find(entry => entry.kind === 'decision' && entry.data.reason === decision.reason)?.data;
    assert.deepEqual({ reason: emitted?.reason, line: emitted?.line, column: emitted?.column }, decision);
    assert.equal(entries.find(entry => entry.kind === 'output').data.suggestion.replacement, replacement);
    const pending = entries.find(entry => entry.kind === 'tail-while-pending').data;
    assert.deepEqual(pending.state, { memory: false, rerank: false });
    const applied = entries.filter(entry => entry.kind === 'apply');
    assert.equal(applied.at(-1).data.version, pending.version);
    assert.ok(!entries.some(entry => entry.kind === 'compile' && entry.data.candidate));
    assert.ok(!entries.some(entry => ['edit', 'copy', 'offline-recompile'].includes(entry.kind)));
  }
});
