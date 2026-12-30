import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { execute, parseRun } from './run.mjs';
import { cases, contextIdentity, order } from './plan.mjs';

test('默认只执行离线工程回归，预览计划不接触服务，不接受自由题面', async t => {
  assert.deepEqual(parseRun([]), { mode: 'offline' });
  for (const args of [['--live'], ['--live', '../bad'], ['--plan', 'custom'], ['--resume'],
    ['--live', 'r', 'G06R1'], ['--report', 'r', '--resume'], ['--live', 'r', '--with-index', '--with-index']]) {
    assert.throws(() => parseRun(args));
  }
  const submit = t.mock.fn(() => { throw Error('意外请求'); });
  const output = t.mock.method(console, 'log', () => {});
  for (const extra of [[], ['--with-index']]) {
    assert.equal(await execute(parseRun(['--plan', ...extra]), { submit }), true);
    const plan = JSON.parse(output.mock.calls.at(-1).arguments[0]);
    assert.equal(plan.submissions, extra.length ? 12 : 8);
    assert.equal(plan.modelRepair, false);
    assert.equal(plan.judge, false);
    assert.ok(plan.questions.every(q => !q.expected && !q.steps));
  }
  assert.equal(submit.mock.callCount(), 0);
});

test('首个槽位只写出增量就中断，续跑跳过残留样本并交替完成其余槽位', async t => {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'iui-harness-'));
  t.after(() => temporary.remove());
  t.mock.method(console, 'log', () => {});
  const attempts = [];
  const workspace = temporary.path;
  const submit = (batch, arm, id, resume) => {
    const folder = join(workspace, 'test-results', 'runs', batch);
    const previous = attempts.some(row => row.arm === arm);
    assert.equal(resume, previous);
    attempts.push({ id, arm });
    if (!resume) writeFileSync(join(folder, 'manifest.json'), '{}', { flag: 'wx' });
    writeFileSync(join(folder, id + '.ndjson'), 'incomplete', { flag: 'wx' });
    if (attempts.length === 1) throw Error('合成中断');
  };
  const args = ['--live', 'example'];
  await assert.rejects(execute(parseRun(args), { workspace, submit }), /合成中断/);
  await assert.rejects(execute(parseRun(args), { workspace, submit }), /已存在/);
  // 采集清单不完整，不能被当作合格实测或改写已有文件。
  await assert.rejects(execute(parseRun([...args, '--resume']), { workspace, submit }), /清单/);
  assert.deepEqual(attempts, order());
  await assert.rejects(execute(parseRun(['--report', 'example']), { workspace, submit }), /清单/);
  assert.deepEqual(attempts, order());
});

test('还没有生成任何题时查看报告，不得使空目录失去首次执行资格', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'iui-empty-'));
  t.after(() => temp.remove());
  const root = join(temp.path, 'test-results', 'runs');
  for (const arm of ['full', 'lookup']) mkdirSync(join(root, 'pilot-' + arm), { recursive: true });
  t.mock.method(console, 'log', () => {});
  assert.equal(await execute(parseRun(['--report', 'pilot']), { workspace: temp.path }), false);
  assert.deepEqual(readdirSync(join(root, 'pilot-full')), []);
  assert.deepEqual(readdirSync(join(root, 'pilot-lookup')), []);
});

test('先后登记各组时复用同一实验 ID，续跑时在提交前拦截跨组参数漂移', t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'iui-context-'));
  t.after(() => temp.remove());
  const root = join(temp.path, 'test-results', 'runs');
  for (const arm of ['full', 'lookup']) mkdirSync(join(root, 'trial-' + arm), { recursive: true });
  const settings = { fingerprint: 'source-v1', model: 'example', config: { model: 'example', reasoningEffort: 'max', timeoutMs: null } };
  const meta = arm => ({ ...settings, arm, formatHash: arm + '-format', instructionsHash: arm + '-prompt' });
  const enroll = (arm, changes = {}) => contextIdentity('trial-' + arm, { ...meta(arm), ...changes }, temp.path);
  const save = (arm, experimentId) => writeFileSync(join(root, 'trial-' + arm, 'manifest.json'), JSON.stringify({
    ...meta(arm), started: new Date().toISOString(), slots: cases.map(item => item.id), experimentId,
  }));
  assert.throws(() => enroll('lookup'), /先登记/);
  const experimentId = enroll('full');
  save('full', experimentId);
  assert.equal(enroll('lookup'), experimentId);
  for (const change of [{ model: 'other' }, { fingerprint: 'source-v2' },
    { config: { ...settings.config, timeoutMs: 5000 } }, { config: { ...settings.config, reasoningEffort: 'high' } }]) {
    assert.throws(() => enroll('lookup', change), /未发出请求/);
  }
  save('lookup', experimentId);
  assert.equal(enroll('full'), experimentId);
  save('lookup', 'different-trial');
  assert.throws(() => enroll('full'), /未发出请求/);
});
