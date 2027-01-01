import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorProgram } from './author-sample.mjs';
import { test } from 'node:test';
import { cases } from './plan.mjs';
import { buildReport } from './report.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
function write(path, value) {
  writeFileSync(path, JSON.stringify(value));
  if (!value.events) return;
  const journal = [...value.events.map(({ message }) => ({ kind: 'event', data: message })),
    { kind: 'audit', data: { meta: value.meta } }];
  writeFileSync(path.replace(/\.json$/u, '.ndjson'), journal.map(entry => JSON.stringify(entry)).join('\n') + '\n');
}
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const privateText = 'synthetic-record-canary';
const receipt = (input_tokens, output_tokens) => ({ input_tokens, output_tokens });
const component = (id, type, props) => ({ id, type, props });

function snapshot(item, arm) {
  const tree = (...children) => ({ id: 'root', type: 'Box', props: {}, children });
  if (item.index === 6) return {
    states: { cups: 2 },
    source: 'return {};',
    root: tree(component('cups', 'Slider', { label: '杯数', value: 2, min: 1, max: 5, onChange: 'set-cups' }),
      component('beans', 'Value', { source: 'cups', prefix: '咖啡豆 ', scale: 15, unit: '克' }),
      component('water', 'Value', { source: 'cups', prefix: '水 ', scale: 240, unit: '毫升' })),
    targets: [{ nodeId: 'cups', prop: 'value', state: 'cups' }],
    bindings: [{ nodeId: 'cups', eventId: 'set-cups', state: 'cups' }],
  };
  if (item.index === 18) return { root: tree(component('chart', 'BarChart', {
    label: '用时', labels: ['甲', '乙'], values: [40, 46],
  })) };
  if (item.index === 28) return { root: tree(component('text', 'Markdown', { content: '质数是大于 1 并且只有两个正因数的整数。' }),
    ...(arm === 'lookup' ? [component('badge', 'Badge', { content: privateText })] : [])) };
  return { root: tree(component('text', 'Text', { content: privateText })) };
}

function sample(item, manifest) {
  const { arm, instructionsHash, formatHash, model } = manifest;
  const disconnected = arm === 'lookup' && item.index === 18;
  const lookup = arm === 'lookup' && item.index === 6;
  const missingReceipt = arm === 'lookup' && item.index === 28;
  const answerId = `synthetic-${item.id}-${arm}`;
  const envelope = { answerId, schemaVersion: 1 };
  const state = disconnected ? { network: 'ETIMEDOUT' } : { http: 200 };
  const usage = disconnected || missingReceipt ? null : lookup ? receipt(110, 45) : receipt(200, 40);
  const generation = lookup ? [
    { round: 1, allowLookup: true, instructionsHash, formatHash, phase: 'lookup', usage: receipt(30, 5), http: 200 },
    { round: 2, allowLookup: false, instructionsHash: hash('continued'), formatHash: hash('no-lookup'), phase: 'answer', usage, http: 200 },
  ] : [{ round: 1, allowLookup: arm === 'lookup', instructionsHash, formatHash, phase: disconnected ? 'unknown' : 'answer', usage, ...state }];
  const end = disconnected ? 'answer.error' : 'answer.complete';
  const messages = [{ type: 'answer.start' }, ...(disconnected ? [] : [
    ...(lookup ? [{ type: 'model.lookup', components: ['Slider'], elapsedMs: 4, usage: { inputTokens: 30, outputTokens: 5 } }] : []),
    { type: 'model.delta', delta: privateText },
    { type: 'program.snapshot', program: authorProgram({ ...envelope, version: 1, states: {}, source: 'return {};', outputs: [],
      targets: [], bindings: [], ...snapshot(item, arm) }) },
  ]), { type: end, ...(disconnected && { message: '模型请求超时。' }) }];
  return { meta: { ...manifest, ...state, id: item.id, question: item.question, index: item.index, round: item.round,
    interactive: item.interactive, model, end, runtimeEnd: end,
    elapsed: lookup ? 120 : 100, calls: generation.length, submissions: 1, generation, usage,
    versions: disconnected ? 0 : 1, protocolValid: disconnected ? null : true, strictCompiled: disconnected ? null : true,
    committedRepairs: [], visualRecoveryCount: 0, exact: !disconnected, types: [privateText],
    ...(item.index === 6 && { upstreamDoneMs: 90, early: { success: true, atMs: 40, actionMs: 35, completedMs: 40,
      retainedThroughVersion: 1, finalVersion: 1, retentionLostVersion: null } }),
  }, events: messages.map((message, i) => ({ ms: i * 10, message: { ...envelope, ...message } })) };
}

function fixture(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'iui-harness-'));
  t.after(() => temp.remove());
  const workspace = temp.path;
  const name = 'report-smoke';
  const path = (arm, filename) => join(workspace, 'test-results', 'runs', `${name}-${arm}`, filename);
  const model = 'fixture-model-private';
  for (const arm of ['full', 'lookup', 'index']) {
    const manifest = { schemaVersion: 2, kind: 'harness-context', arm, experimentId: 'synthetic-experiment', mode: '--live', repairMode: false,
      head: hash('head'), fingerprint: hash('source'), protocol: 'cfg', node: process.version, sdkVersion: 'fixture-sdk',
      version: 'Intelligent UI 输出指令 v42', components: 56, model, config: { model, repair: null, reasoningEffort: 'max' },
      overrides: {}, slots: cases.map(item => item.id), casesHash: hash(JSON.stringify(cases)), started: '2026-01-01T00:00:00.000Z',
      instructionsHash: hash(arm), formatHash: hash(arm === 'lookup' ? 'lookup' : 'no-lookup'),
    };
    mkdirSync(path(arm, ''), { recursive: true });
    write(path(arm, 'manifest.json'), manifest);
    for (const item of cases) write(path(arm, `${item.id}.json`), sample(item, manifest));
  }
  return { path, report: options => buildReport(name, { workspace, ...options }) };
}

test('同题并排审计实际操作、早期保留及完整请求账本，输出脱敏差值', async t => {
  const deny = () => { throw new Error('上下文报告不得访问网络。'); };
  const fetch = t.mock.method(globalThis, 'fetch', deny);
  const connect = t.mock.method(Socket.prototype, 'connect', deny);
  const { report } = fixture(t);
  const result = await report({ includeIndex: true });
  assert.equal(result.complete, true);
  assert.deepEqual(Object.keys(result.arms), ['full', 'lookup', 'index']);
  assert.deepEqual(result.rows.map(row => row.id), cases.map(item => item.id));
  const [coffee, checklist, chart, prose] = result.rows;
  assert.equal(result.arms.full.metrics.interactiveBusiness.total, 3);
  assert.equal(result.arms.full.metrics.interactiveFirstPass.total, 3);
  assert.equal(coffee.arms.full.business, true);
  assert.equal(coffee.arms.full.firstPass, true);
  assert.equal(coffee.arms.full.controls, 1);
  assert.equal(coffee.arms.full.earlyMs, 40);
  assert.equal(coffee.arms.lookup.usage.totalInput, 140);
  assert.equal(coffee.arms.lookup.usage.lookupMs, null);
  assert.equal(coffee.arms.lookup.usage.answerMs, null);
  assert.equal(coffee.arms.full.usage.lookupMs, 0);
  assert.deepEqual(coffee.deltas.lookup, { firstInput: -170, input: -60, output: 10, calls: 1, lookups: 1, elapsedMs: 20, earlyMs: 0 });
  assert.equal(coffee.deltas.index.calls, 0);
  assert.equal(checklist.arms.full.execution, true);
  assert.equal(checklist.arms.full.business, null);
  assert.equal(checklist.deltas.lookup, null);
  assert.equal(chart.arms.full.charts, 1);
  assert.equal(chart.arms.lookup.transport, 'timeout');
  assert.equal(chart.deltas.lookup, null);
  assert.equal(prose.arms.full.unnecessaryUI, false);
  assert.equal(prose.arms.lookup.unnecessaryUI, true);
  assert.equal(prose.arms.lookup.usage.totalInput, null);
  assert.equal(prose.deltas.lookup, null);
  assert.deepEqual(result.pairs.lookup, { planned: 4, comparable: 1 });
  assert.equal(result.arms.lookup.completeReceipts, 2);
  assert.equal(result.arms.lookup.lookups, 1);
  assert.equal(result.arms.full.totalInput, 800);
  assert.equal(result.arms.lookup.totalInput, null);
  assert.deepEqual(result.arms.lookup.elapsedMs, { n: 3, p50: 100 });
  assert.deepEqual(result.arms.full.metrics.early, { total: 3, yes: 1, unknown: 2 });
  assert.deepEqual(result.arms.full.metrics.charts, { total: 1, yes: 1, unknown: 0 });
  const serialized = JSON.stringify(result);
  assert(!serialized.includes(privateText));
  assert(!serialized.includes('fixture-model-private'));
  assert(!serialized.includes(cases[0].question));
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('可比用量只汇总相同的已核实题目，缺少有效配对时不报零用量', async t => {
  const { path, report } = fixture(t);
  const result = await report({ includeIndex: true });
  assert.deepEqual(result.matchedUsage.lookup, {
    ids: ['G06R1'],
    full: { input: 200, output: 40, calls: 1 },
    lookup: { input: 140, output: 50, calls: 2 },
  });
  assert.deepEqual(result.matchedUsage.index.ids, result.rows.filter(row => row.deltas.index).map(row => row.id));
  assert.equal(result.arms.full.totalInput, 800);
  unlinkSync(path('lookup', 'G06R1.json'));
  assert.deepEqual((await report()).matchedUsage, { lookup: null });
});

test('一次查阅和最终回答分别计时，不能把整题时间都算作工具开销', async t => {
  const { path, report } = fixture(t);
  const capture = path('lookup', 'G06R1.json');
  const data = read(capture);
  data.meta.generation[0].elapsedMs = 4;
  data.meta.generation[1].elapsedMs = 112;
  write(capture, data);
  const results = await report();
  const sample = results.rows[0].arms.lookup;
  assert.equal(sample.usage.lookupMs, 4);
  assert.equal(sample.usage.answerMs, 112);
  assert.equal(sample.elapsedMs, 120);
});

test('缺失槽位保持分母，假称提前操作、坏回执与错误结果不会被升级', async t => {
  const { path, report } = fixture(t);
  unlinkSync(path('lookup', 'G18R1.json'));
  const coffeePath = path('lookup', 'G06R1.json');
  const coffee = read(coffeePath);
  coffee.meta.early.completedMs = coffee.meta.upstreamDoneMs;
  coffee.meta.early.atMs = coffee.meta.upstreamDoneMs;
  coffee.meta.generation[0].usage.input_tokens = privateText;
  const changed = coffee.events.find(({ message }) => message.type === 'program.snapshot').message.program;
  const previous = changed.source;
  changed.source = changed.source.replace('["scale"]:15', '["scale"]:16');
  assert.notEqual(changed.source, previous);
  write(coffeePath, coffee);
  const result = await report();
  assert.equal(result.complete, false);
  assert.deepEqual(Object.keys(result.arms), ['full', 'lookup']);
  assert.equal(result.arms.lookup.planned, 4);
  assert.equal(result.arms.lookup.missing, 1);
  assert.equal(result.rows[2].arms.lookup, null);
  const audit = result.rows[0].arms.lookup;
  assert.equal(audit.protocol, true);
  assert.equal(audit.execution, true);
  assert.equal(audit.business, false);
  assert.equal(audit.firstPass, false);
  assert.equal(audit.early, null);
  assert.equal(audit.usage.firstInput, null);
  assert.equal(audit.usage.totalInput, null);
  assert.equal(result.rows[0].deltas.lookup, null);
  assert(!JSON.stringify(result).includes(privateText));
});

test('拒绝跨配置、跨题与实发指令错配', async t => {
  const { path, report } = fixture(t);
  const manifestPath = path('lookup', 'manifest.json');
  const manifest = read(manifestPath);
  write(manifestPath, { ...manifest, config: { ...manifest.config, reasoningEffort: 'low' } });
  await assert.rejects(report(), /各组.*不匹配/u);
  write(manifestPath, manifest);
  const recordPath = path('full', 'G06R1.json');
  const record = read(recordPath);
  write(recordPath, { ...record, meta: { ...record.meta, question: cases[1].question } });
  await assert.rejects(report(), /采集记录.*不符/u);
  record.meta.generation[0].instructionsHash = hash('different-prompt');
  write(recordPath, record);
  await assert.rejects(report(), /首轮实际请求.*不符/u);
});

test('中断时未启动的空臂仍计四项缺失，无清单的非空臂被拒绝', async t => {
  const { path, report } = fixture(t);
  const original = read(path('lookup', 'G06R1.json'));
  unlinkSync(path('lookup', 'manifest.json'));
  for (const { id } of cases) {
    unlinkSync(path('lookup', `${id}.json`));
    unlinkSync(path('lookup', `${id}.ndjson`));
  }
  const result = await report();
  assert.equal(result.complete, false);
  assert.equal(result.arms.full.captured, 4);
  assert.equal(result.arms.lookup.missing, 4);
  assert.equal(result.arms.lookup.calls, null);
  assert.equal(result.arms.lookup.totalInput, null);
  assert.deepEqual(result.pairs.lookup, { planned: 4, comparable: 0 });
  write(path('lookup', 'G06R1.json'), original);
  await assert.rejects(report(), /批次清单.*不符/u);
});

test('确定性恢复和中间拒绝分别保留成功的业务结果，但不算首轮无恢复', async t => {
  const { path, report } = fixture(t);
  const fullFile = path('full', 'G06R1.json');
  const full = read(fullFile);
  full.meta.committedRepairs = [{ method: 'local' }];
  write(fullFile, full);

  const lookupFile = path('lookup', 'G06R1.json');
  const lookup = read(lookupFile);
  const programIndex = lookup.events.findIndex(({ message }) => message.type === 'program.snapshot');
  const rejected = structuredClone(lookup.events[programIndex]);
  rejected.message.program.source = 'throw new Error("合成快照异常");';
  lookup.events[programIndex].message.program.version = 2;
  lookup.events.splice(programIndex, 0, rejected);
  lookup.events.forEach((event, i) => { event.ms = i * 10; });
  write(lookupFile, lookup);

  const { rows } = await report();
  const [coffee] = rows;
  assert.equal(coffee.arms.full.business, true);
  assert.equal(coffee.arms.full.firstPass, false);
  assert.equal(coffee.arms.lookup.business, true);
  assert.equal(coffee.arms.lookup.rejected, 1);
  assert.equal(coffee.arms.lookup.firstPass, false);
});

test('同题同配置不同批次，或者流日志与结果不符，都不能配对', async t => {
  const { path, report } = fixture(t);
  const a = path('lookup', 'G06R1.json');
  const record = read(a);
  write(a, { ...record, meta: { ...record.meta, experimentId: 'other-experiment' } });
  await assert.rejects(report(), /采集记录.*不符/);
  write(a, record);
  record.events[1].message.components = ['Text'];
  writeFileSync(a, JSON.stringify(record));
  await assert.rejects(report(), /日志/);
});

test('回执齐全但一边业务结果错误时，保留失败且不计算等效任务成本差', async t => {
  const { path, report } = fixture(t);
  const target = path('lookup', 'G06R1.json');
  const capture = read(target);
  const changed = capture.events.find(({ message }) => message.type === 'program.snapshot').message.program;
  const previous = changed.source;
  changed.source = changed.source.replace('["scale"]:15', '["scale"]:16');
  assert.notEqual(changed.source, previous);
  write(target, capture);
  const result = await report();
  assert.equal(result.rows[0].arms.lookup.business, false);
  assert.equal(result.rows[0].arms.lookup.usage.totalInput, 140);
  assert.equal(result.rows[0].deltas.lookup, null);
});
