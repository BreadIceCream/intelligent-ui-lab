import test from 'node:test';
import assert from 'node:assert/strict';
import { generalizationCases } from './cases.mjs';
import { summarize } from './summary.mjs';

const fixture = () => Object.fromEntries(generalizationCases.map(({ id, question }) => [id, {
  meta: { id, question, mode: '--live', protocol: 'cfg', head: 'fake', fingerprint: 'abc', calls: 1,
    http: 200, end: 'answer.complete', usage: { input_tokens: 500, output_tokens: 10 }, instructionsHash: 'secret',
    protocolValid: true, strictCompiled: true, exact: true, versions: 1, rejected: 0, model: 'private-model',
    repair: { calls: 0, requests: [] }, early: { success: false, atMs: null } },
  events: [{ message: { type: 'model.delta', delta: 'private text' } }],
}]));

test('区分原始输出和恢复成绩，脱敏、迟到、失败与未知分母独立', () => {
  const records = fixture();
  const audit = Object.fromEntries(generalizationCases.map(({ id }) => [id, { pass: true, unnecessaryUI: false }]));
  const first = records.G01R1.meta;
  first.strictCompiled = false;
  first.committedRepairs = [{ method: 'model' }];
  first.repair = { calls: 1, requests: [{ usage: { input_tokens: 22, output_tokens: 0 } }] };
  const third = records.G03R1.meta;
  third.early = { success: true, atMs: 41 };
  records.G04R1.meta.end = 'partial';
  records.G05R1.meta.usage = null;
  audit.G25R1.unnecessaryUI = true;
  delete audit.G02R1;
  const result = summarize(records, audit);
  assert.deepEqual(result.groups.all.firstPass, { pass: 87, total: 90, unknown: 0 });
  assert.deepEqual(result.groups.all.functional, { pass: 88, total: 90, unknown: 1 });
  assert.deepEqual(result.groups.all.earlyInteraction, { pass: 1, total: 72, unknown: 0 });
  assert.deepEqual(result.groups.all.unnecessaryUI, { pass: 1, total: 18, unknown: 0 });
  assert.equal(result.groups.holdout.functional.total, 12);
  assert.equal(result.calls.main.receipts, 89);
  assert.deepEqual(result.calls.repair, { receipts: 1, requests: 1, input: 22, output: 0 });
  assert.doesNotMatch(JSON.stringify(result), /private|secret|摄氏度/);
});

test('发生未采纳的修复调用或交互中恢复外观时，最终业务达标不代表一次通过', () => {
  const records = fixture();
  records.G01R1.meta.repair = { calls: 1, requests: [{ usage: null }] };
  const result = summarize(records, {
    G01R1: { pass: true }, G02R1: { pass: true, actions: [{ after: { visualRecoveryCount: 1 } }] },
  });
  assert.equal(result.groups.all.functional.pass, 2);
  assert.equal(result.groups.all.firstPass.pass, 0);
  assert.equal(result.calls.repair.receipts, 0);
  assert.equal(result.calls.repair.requests, 1);
});

test('上游中断未取得完整原文时，严格编译和协议合法率明确列出缺失项', () => {
  const records = fixture();
  Object.assign(records.G01R1.meta, { end: 'answer.error', http: 503, protocolValid: null, strictCompiled: undefined });
  const result = summarize(records);
  assert.deepEqual(result.groups.all.protocol, { pass: 89, total: 90, unknown: 1 });
  assert.deepEqual(result.groups.all.strictCompile, { pass: 89, total: 90, unknown: 1 });
  assert.equal(result.classifications.upstream, 1);
});

test('多轮目录查阅计算独立的请求数和实际回执，正常查阅保留一次通过', () => {
  const records = fixture();
  const usage = (input_tokens, output_tokens) => ({ input_tokens, output_tokens });
  Object.assign(records.G01R1.meta, { submissions: 1, calls: 4, usage: null, upstreamDoneMs: 90, generation: [
    { round: 1, phase: 'lookup', http: 200, usage: usage(100, 5) },
    { round: 2, phase: 'lookup', http: 200, usage: null },
    { round: 3, phase: 'lookup', http: 200, usage: usage(150, 10) },
    { round: 4, phase: 'answer', http: 200, usage: null },
  ] });
  const result = summarize(records, { G01R1: { pass: true } });
  assert.equal(result.groups.all.firstPass.pass, 1);
  assert.deepEqual(result.calls.lookup, { receipts: 2, requests: 3, input: 250, output: 15 });
  assert.deepEqual(result.calls.generation, { receipts: 91, requests: 93, input: 44750, output: 905 });
  assert.deepEqual(result.calls.first, { receipts: 90, requests: 90, input: 44600, output: 895 });
  assert.equal(result.rows[0].generationCalls, 4);
  assert.equal(result.rows[0].lookupCalls, 3);
});

test('拒绝多次主生成、批次漂移和混合模式，人工结论必须可核验', () => {
  for (const patch of [{ calls: 2 }, { fingerprint: 'other' }, { question: 'unexpected' }, { mode: '--offline' }]) {
    const records = fixture();
    Object.assign(records.G02R2.meta, patch);
    assert.throws(() => summarize(records));
  }
  assert.throws(() => summarize(fixture(), {}, {}, { G01R1: { pass: true, category: 'pass' } }));
  assert.equal(summarize(fixture(), {}, {}, { G01R1: { pass: true, category: 'pass', evidence: 'checked' } })
    .groups.all.functional.pass, 1);
});
