import assert from 'node:assert/strict';
import test from 'node:test';
import { score, scoreCase } from './score.mjs';

const item = {
  id: 'Z01', interactive: true,
  steps: [
    { expect: { metrics: [{ label: '净长', value: 17, unit: '厘米' }] } },
    { action: { kind: 'click', label: '裁剪' }, expect: { metrics: [{ label: '净长', value: 12, unit: '厘米' }] } },
  ],
};

const usage = { input_tokens: 9, output_tokens: 13 };
const meta = {
  end: 'answer.complete', runtimeEnd: 'answer.complete', http: 200, submissions: 1, calls: 2, protocolValid: true, strictCompiled: true,
  versions: 3, committedVersion: 3, exact: true, rejected: 0, visualRecoveryCount: 0, elapsed: 500,
  repair: { calls: 0, requests: [] }, upstreamDoneMs: 490,
  early: { success: true, actionMs: 170, completedMs: 190, atMs: 190, retentionLostVersion: null },
  generation: [{ round: 1, phase: 'lookup', usage, http: 200, elapsedMs: 85 },
    { round: 2, phase: 'answer', usage, http: 200, elapsedMs: 400 }],
};
const browser = {
  rawEqualsDeltas: true, lookupMatches: true, terminal: '已完成', errors: [], blocked: [],
  observations: { answerRequests: 1 }, hasUI: true,
  suite: { pass: true, steps: [17, 12].map((n, index) => ({
    index, acted: index > 0, pass: true, issues: [],
    observation: { text: '净长 ' + n + ' 厘米', iconPath: false, charts: [] },
  })) },
};

test('从操作和可见结果复算，不信任自报通过，缺失动作不能计分', () => {
  const row = scoreCase(item, meta, browser);
  assert.equal(row.functional, true);
  assert.equal(row.firstPass, true);
  assert.equal(row.early, true);
  for (const text of ['净长 17 厘米', '12 厘米', '净长 12 公斤', '净长 12 厘米\n净长 17 厘米']) {
    const changed = structuredClone(browser);
    changed.suite.steps[1].observation.text = text;
    assert.notEqual(scoreCase(item, meta, changed).functional, true);
  }
  const unobserved = structuredClone(browser);
  unobserved.suite.steps[1].acted = false;
  assert.equal(scoreCase(item, meta, unobserved).functional, null);
  for (const patch of [{ lookupMatches: false }, { rawEqualsDeltas: false }, { errors: ['bad'] }, { blocked: ['bad'] }]) {
    assert.notEqual(scoreCase(item, meta, { ...browser, ...patch }).functional, true);
  }
});

test('未确认的读数保留分母，其他步骤的确定反例仍然计为失败', () => {
  const unconfirmed = structuredClone(browser);
  unconfirmed.suite.steps[0].observation.text = '裁剪前的长度是 17 厘米';
  const row = scoreCase(item, meta, unconfirmed);
  assert.equal(row.functional, null);
  assert.equal(row.firstPass, null);
  const report = score([item], { Z01: meta }, { Z01: unconfirmed }, 'test');
  assert.deepEqual(report.metrics.functional, { pass: 0, total: 1, unknown: 1 });
  assert.deepEqual(report.metrics.firstPass, { pass: 0, total: 1, unknown: 1 });

  unconfirmed.suite.steps[1].observation.text = '净长 17 厘米';
  const wrong = scoreCase(item, meta, unconfirmed);
  assert.equal(wrong.functional, false);
  assert.equal(wrong.firstPass, false);
  const failed = score([item], { Z01: meta }, { Z01: unconfirmed }, 'test');
  assert.deepEqual(failed.metrics.functional, { pass: 0, total: 1, unknown: 0 });
});

test('首次、修复后及流中生效分开记录，缺失回执单列', () => {
  for (const patch of [{ committedRepairs: [{ method: 'local' }] }, { visualRecoveryCount: 1 }, { exact: false }]) {
    const changed = scoreCase(item, { ...meta, ...patch }, browser);
    assert.equal(changed.functional, true);
    assert.equal(changed.firstPass, false);
  }
  const repaired = { ...meta, strictCompiled: false, committedRepairs: [{ method: 'model' }],
    repair: { calls: 1, requests: [{ http: 200, usage: null, elapsedMs: 22 }] } };
  const report = score([item], { Z01: repaired }, { Z01: browser }, 'test');
  assert.equal(report.metrics.firstPass.pass, 0);
  assert.equal(report.metrics.functional.pass, 1);
  assert.equal(report.calls.first.input, 9);
  assert.equal(report.calls.lookup.input, 9);
  assert.equal(report.calls.answer.input, 9);
  assert.equal(report.calls.total.input, null);
  assert.equal(report.calls.total.knownInput, 18);
  assert.equal(report.calls.total.requests, 3);
  assert.equal(report.calls.total.receipts, 2);
  for (const early of [{ completedMs: 491 }, { retentionLostVersion: 3 }, { atMs: null }, { success: false }]) {
    assert.notEqual(scoreCase(item, { ...meta, early: { ...meta.early, ...early } }, browser).early, true);
  }
  assert.notEqual(scoreCase(item, { ...meta, upstreamDoneMs: null }, browser).early, true);
});

test('每个登记槽位进总分母；纯文本检查内容与多余界面；验证只交付汇总', () => {
  const prose = { id: 'Z02', interactive: false, steps: [{ expect: { has: ['云层'] } }] };
  const plain = structuredClone(browser);
  plain.hasUI = false;
  plain.suite.steps = plain.suite.steps.slice(0, 1);
  plain.suite.steps[0].observation.text = '云层';
  assert.equal(scoreCase(prose, meta, plain).functional, true);
  assert.equal(scoreCase(prose, meta, { ...plain, hasUI: true }).functional, false);
  const report = score([item, prose], { Z02: meta }, { Z02: plain }, 'validation');
  assert.deepEqual(report.metrics.functional, { pass: 1, total: 2, unknown: 1 });
  assert.equal(report.metrics.unnecessaryUI.total, 1);
  assert.equal(report.metrics.early.total, 1);
  assert.equal(report.calls.total.input, null);
  assert.equal(report.calls.total.knownInput, 18);
  assert.doesNotMatch(JSON.stringify(report), /Z01|Z02|净长|云层|"(?:rows|reason|classification)"\s*:/u);
});

test('真实上游失败、程序拒绝和未观察到业务证据都不能记作已通过', () => {
  assert.equal(scoreCase(item, { ...meta, end: 'partial' }, browser).functional, false);
  assert.equal(scoreCase(item, { ...meta, runtimeEnd: 'partial' }, browser).functional, false);
  assert.equal(scoreCase(item, { ...meta, rejected: 1 }, browser).firstPass, false);
  assert.equal(scoreCase(item, { ...meta, network: 'ECONNRESET', http: undefined, end: 'answer.error' }, browser).category, 'upstream');
  assert.equal(scoreCase(item, meta).functional, null);
  assert.equal(scoreCase(item, meta, { ...browser, suite: { pass: null, steps: [] } }).category, 'automation');
});

test('早期被拒后到达并保留了有效的最终快照，不能算首次通过', () => {
  const recovered = scoreCase(item, { ...meta, rejected: 1 }, browser);
  assert.equal(recovered.firstPass, false);
  assert.equal(recovered.functional, true);
  const stale = scoreCase(item, { ...meta, committedVersion: 2, rejected: 1 }, browser);
  assert.equal(stale.functional, false);
  assert.equal(scoreCase(item, { ...meta, end: 'answer.error', error: '模型流意外断开。' }, browser).category, 'upstream');
});

test('禁用只用于明确登记的边界检查，探针故障与未知调用阶段单列', () => {
  const boundary = structuredClone(item);
  const disabled = structuredClone(browser);
  disabled.suite.steps[1] = { ...disabled.suite.steps[0], index: 1, blocked: true };
  boundary.steps[1].expect = boundary.steps[0].expect;
  assert.equal(scoreCase(boundary, meta, disabled).functional, null);
  boundary.steps[1].action.allowDisabled = true;
  assert.equal(scoreCase(boundary, meta, disabled).functional, true);
  const probe = { ...meta, early: { success: false, reason: 'probe-timeout' } };
  assert.equal(scoreCase(item, probe, browser).early, null);
  const interrupted = { ...meta, end: 'answer.error', error: '模型流意外断开。',
    generation: [meta.generation[0], { round: 2, phase: 'unknown', usage: null }] };
  const summary = score([item], { Z01: interrupted }, {}, 'validation');
  assert.equal(summary.calls.unknown.requests, 1);
  assert.equal(summary.calls.total.input, null);
  assert.equal(summary.outcomes.upstream, 1);
  assert.equal(summary.outcomes.pass, 0);
});
