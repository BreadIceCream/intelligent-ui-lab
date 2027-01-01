import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { casesFor, suiteCases } from './cases.mjs';
import { sourceFingerprint } from './identity.mjs';
import { evaluateBatch, verifyFrozenTest } from './seal.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const save = (path, value) => writeFileSync(path, JSON.stringify(value));

// 构造合成的本机文件，不发模型请求。业务结果特意未知，检查是否会把有证据误当成已达标。
function fixture(t, { split = 'test', offline = false } = {}) {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'iui-score-'));
  const workspace = temporary.path;
  t.after(() => temporary.remove());
  const dir = join(workspace, 'test-results', 'runs', 'trial');
  const browser = 'browser-stub';
  const conditions = {
    schemaVersion: 2, kind: 'independent-evaluation', split, protocol: 'cfg', repairMode: true,
    casesHash: hash(JSON.stringify(suiteCases)), fingerprint: sourceFingerprint(), head: 'sample',
    mode: offline ? '--offline' : '--live', node: process.version, sdkVersion: 'sample',
    version: 'test-version', formatHash: 'format', instructionsHash: 'instructions', components: 56,
    model: offline ? null : 'example-model', config: { reasoningEffort: 'max', repair: null }, overrides: {},
  };
  const items = casesFor(split);
  mkdirSync(join(dir, browser), { recursive: true });
  save(join(dir, 'manifest.json'), { ...conditions, started: new Date().toISOString(), slots: items.map(({ id }) => id) });
  const pages = {};
  for (const { id, question, interactive } of items) {
    const meta = { ...conditions, id, interactive, question, calls: offline ? 0 : 1, submissions: 1, versions: 0,
      repair: { calls: 0, requests: [], config: null }, end: 'answer.error', http: 200,
      ...(!offline && { generation: [{ round: 1, phase: 'answer', http: 200, usage: null }] }) };
    const events = ['answer.start', 'answer.error'].map((type, ms) => ({
      ms, message: { answerId: 'eval-' + id, schemaVersion: 1, type },
    }));
    const bytes = JSON.stringify({ meta, events });
    writeFileSync(join(dir, id + '.json'), bytes);
    writeFileSync(join(dir, id + '.ndjson'), [...events.map(e => ({ kind: 'event', data: e.message })),
      { kind: 'audit', data: { meta } }].map(row => JSON.stringify(row)).join('\n') + '\n');
    mkdirSync(join(dir, browser, id));
    writeFileSync(join(dir, browser, id, 'trace.zip'), 'trace-fixture');
    pages[id] = { id, terminal: '生成失败', observations: { answerRequests: 1 }, recordHash: hash(bytes),
      suite: { pass: null, steps: [] } };
  }
  save(join(dir, browser, 'report.json'), pages);
  return { workspace, dir, browser, pages, conditions,
    report: freeze => evaluateBatch('trial', browser, { workspace, freeze }),
    verify: (patch = {}, run = 'holdout') => verifyFrozenTest('trial', {
      ...conditions, split: 'validation', ...patch,
    }, run, workspace) };
}

test('固定首次证据而非选择高分，绑定验证目录、主修复配置和代码', t => {
  const { report, verify, dir } = fixture(t);
  assert.throws(() => verify());
  const scored = report('holdout');
  assert.equal(scored.complete, true);
  assert.equal(scored.metrics.functional.pass, 0);
  assert.equal(scored.planned, 15);
  assert.match(verify(), /^[a-f0-9]{64}$/);
  assert.throws(() => verify({}, 'second-attempt'));
  assert.throws(() => report('new-name'));
  for (const patch of [{ kind: 'other' }, { split: 'test' }, { mode: '--offline' }, { model: 'other-model' },
    { config: { reasoningEffort: 'low', repair: null } }, { config: { reasoningEffort: 'max', repair: { maxRequests: 4 } } },
    { casesHash: 'changed' }, { fingerprint: 'changed' }, { formatHash: 'changed' }, { instructionsHash: 'changed' }]) {
    assert.throws(() => verify(patch));
  }
  const manifest = join(dir, 'manifest.json');
  const saved = JSON.parse(readFileSync(manifest));
  save(manifest, { ...saved, slots: saved.slots.slice(1) });
  assert.throws(() => verify(), /顺序/);
});

test('题目 JSON、事件、浏览器及轨迹任一变化都不能沿用测试记录', t => {
  const { report, verify, dir, browser } = fixture(t);
  report('holdout');
  for (const parts of [['T01.json'], ['T02.ndjson'], [browser, 'report.json'], [browser, 'T03', 'trace.zip']]) {
    const path = join(dir, ...parts);
    const backup = readFileSync(path);
    writeFileSync(path, 'different');
    assert.throws(() => verify(), /证据/);
    writeFileSync(path, backup);
  }
  assert.ok(verify());
});

test('离线、缺题和缺回放均不能开启真实验证，未采集仍计入分母', t => {
  const dry = fixture(t, { offline: true });
  assert.equal(dry.report().mode, '--offline');
  assert.throws(() => dry.report('holdout'));
  assert.throws(() => dry.verify());
  const missing = fixture(t);
  rmSync(join(missing.dir, 'T03.json'));
  const score = missing.report();
  assert.equal(score.complete, false);
  assert.deepEqual([score.collected, score.metrics.functional.total], [14, 15]);
  assert.throws(() => missing.report('holdout'), /不完整/);
  const incomplete = fixture(t);
  delete incomplete.pages.T01;
  save(join(incomplete.dir, incomplete.browser, 'report.json'), incomplete.pages);
  assert.throws(() => incomplete.report('holdout'), /不完整/);
});

test('评分拒绝混批、手工替换回放及没有测试凭据的真实验证', t => {
  const { pages, browser, dir, report } = fixture(t);
  pages.T01.recordHash = pages.T02.recordHash;
  save(join(dir, browser, 'report.json'), pages);
  assert.throws(() => report(), /首次采集/);
  const changed = fixture(t);
  const path = join(changed.dir, 'T04.ndjson');
  writeFileSync(path, readFileSync(path, 'utf8').replace('answer.start', 'answer.complete'));
  assert.throws(() => changed.report(), /事件日志/);
  const validation = fixture(t, { split: 'validation' });
  assert.throws(() => validation.report(), /测试版本/);
});

test('残缺 JSON 和截断日志占用首轮，不丢失其余题的统计，也不允许冻结', t => {
  const { dir, report } = fixture(t);
  writeFileSync(join(dir, 'T02.json'), '{');
  writeFileSync(join(dir, 'T03.ndjson'), '{"kind":');
  const tally = report();
  assert.equal(tally.complete, false);
  assert.equal(tally.metrics.functional.total, 15);
  assert.equal(tally.metrics.functional.unknown, 2);
  assert.equal(tally.collected, 13);
  assert.throws(() => report('holdout'));
});

test('采集器只有空的浏览器错误占位时不能冻结', t => {
  const { dir, report, pages, browser } = fixture(t);
  const id = 'T01';
  const file = join(dir, id + '.json');
  const record = JSON.parse(readFileSync(file));
  record.meta.end = record.meta.runtimeEnd = 'answer.complete';
  record.events.at(-1).message.type = 'answer.complete';
  save(file, record);
  const entries = [...record.events.map(e => ({ kind: 'event', data: e.message })),
    { kind: 'audit', data: { meta: record.meta } }];
  writeFileSync(join(dir, id + '.ndjson'), entries.map(e => JSON.stringify(e)).join('\n') + '\n');
  pages[id].recordHash = hash(readFileSync(file));
  pages[id].terminal = '已完成';
  pages[id].suite.reason = 'evidence-unavailable';
  save(join(dir, browser, 'report.json'), pages);
  assert.equal(report().complete, false);
  assert.throws(() => report('holdout'));
});

test('回放证据齐备但业务未确认时允许封存，仍占原分母', t => {
  const { dir, report, pages, browser } = fixture(t);
  const item = casesFor('test')[0];
  const { id } = item;
  const file = join(dir, id + '.json');
  const record = JSON.parse(readFileSync(file));
  Object.assign(record.meta, { end: 'answer.complete', runtimeEnd: 'answer.complete', versions: 1, committedVersion: 1 });
  record.events.at(-1).message.type = 'answer.complete';
  save(file, record);
  const entries = [...record.events.map(e => ({ kind: 'event', data: e.message })),
    { kind: 'audit', data: { meta: record.meta } }];
  writeFileSync(join(dir, id + '.ndjson'), entries.map(e => JSON.stringify(e)).join('\n') + '\n');
  Object.assign(pages[id], {
    recordHash: hash(readFileSync(file)), terminal: '已完成', rawEqualsDeltas: true,
    lookupMatches: true, hasUI: true, errors: [], blocked: [],
    suite: { pass: null, steps: item.steps.map(({ action }, index) => ({
      index, acted: !!action, pass: null, observation: { text: '有两处对应的时间读数。' },
    })) },
  });
  pages[id].suite.reason = 'step-' + (item.steps.length - 1) + '-unobserved';
  save(join(dir, browser, 'report.json'), pages);
  assert.equal(report().complete, false);
  delete pages[id].suite.reason;
  save(join(dir, browser, 'report.json'), pages);
  const scored = report('holdout');
  assert.equal(scored.complete, true);
  assert.deepEqual(scored.metrics.functional, { pass: 0, total: 15, unknown: 1 });
  assert.equal(scored.rows[0].functional, null);
});
