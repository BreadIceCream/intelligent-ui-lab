import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEarlyProbe } from './early.mjs';

const answerId = 'offline-early-temperature';

function program(version, { replaceState = false, rejectWrite = false } = {}) {
  const name = replaceState ? 'latest' : 'celsius';
  return {
    schemaVersion: 1, answerId, version, states: { [name]: 20 },
    source: rejectWrite ? `return { result: state.${name} === 20 ? 68 : 1 / 0 };`
      : `return { result: state.${name} * 1.8 + 32 };`,
    outputs: ['result'],
    root: {
      id: 'display', type: 'Box', props: {}, children: [
        { id: 'slider', type: 'Slider', props: { label: '摄氏度', value: 20, onChange: 'temperature' } },
        { id: 'readout', type: 'Value', props: { value: 68, unit: '°F' } },
      ],
    },
    targets: [{ nodeId: 'slider', prop: 'value', state: name }, { nodeId: 'readout', prop: 'value', output: 'result' }],
    bindings: [{ nodeId: 'slider', eventId: 'temperature', state: name }],
  };
}

async function setup(t, options = {}) {
  let time = 10;
  let notifyAttempt;
  const attempt = new Promise(resolve => { notifyAttempt = resolve; });
  const probe = await createEarlyProbe({
    answerId, now: () => time, interactive: true, ...options,
    record(kind, data) {
      if (kind === 'early-attempt') notifyAttempt(data);
      options.record?.(kind, data);
    },
  });
  t.after(() => probe.finish(null));
  return {
    probe, attempt, advance(ms) { time = ms; },
    snapshot(version, opts) { probe.push({ answerId, type: 'program.snapshot', program: program(version, opts) }); },
    terminal() { probe.push({ answerId, type: 'answer.complete' }); },
  };
}

function wait(promise) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('未收到探针操作结果')), 8000);
    promise.then(value => { clearTimeout(timer); resolve(value); });
  });
}

test('真实 QuickJS 操作早于回执，追加版本保留滑块值', async t => {
  const { probe, snapshot, terminal, attempt, advance } = await setup(t);
  snapshot(1);
  const action = await wait(attempt);
  assert.equal(action.status, 'committed');
  assert.equal(action.event.value, 21);
  assert.equal(action.actual, 21);
  assert.equal(action.changedStates, 1);
  advance(20);
  probe.upstreamDone(20);
  snapshot(2);
  terminal();
  const result = await probe.finish(20);
  assert.equal(result.success, true);
  assert.equal(result.reason, 'success');
  assert.equal(result.atMs, 10);
  assert.equal(result.finalVersion, 2);
  assert.equal(result.retainedThroughVersion, 2);
});

test('上游回执先于末版控件时标记只在最终版本可用', async t => {
  const { probe, snapshot, terminal, advance } = await setup(t);
  probe.upstreamDone(12);
  advance(14);
  snapshot(1);
  terminal();
  const result = await probe.finish(12);
  assert.equal(result.success, false);
  assert.equal(result.reason, 'final-version-only');
  assert.equal(result.readyVersion, 1);
  assert.equal(result.actionMs, null);
  assert.equal(result.atMs, null);
});

test('就绪留证时收到回执会阻止派发，即使该控件还有后续版本', async t => {
  let notifyReady;
  const ready = new Promise(resolve => { notifyReady = resolve; });
  const capture = await setup(t, {
    record(kind) {
      if (kind !== 'early-ready') return;
      capture.advance(20);
      capture.probe.upstreamDone(20);
      notifyReady();
    },
  });
  capture.snapshot(1);
  await wait(ready);
  capture.snapshot(2);
  capture.terminal();
  const result = await capture.probe.finish(20);
  assert.equal(result.reason, 'ready-after-upstream');
  assert.equal(result.readyMs, 10);
  assert.equal(result.actionMs, null);
  assert.equal(result.attemptedVersion, null);
  assert.equal(result.finalVersion, 2);
});

test('没有上游完成回执时，即使状态确有变化也不能确认提前', async t => {
  const { probe, snapshot, terminal, attempt } = await setup(t);
  snapshot(1);
  assert.equal((await wait(attempt)).effective, true);
  terminal();
  const result = await probe.finish(null);
  assert.equal(result.success, false);
  assert.equal(result.reason, 'upstream-unverified');
});

test('求值拒绝和后续版本丢值使用各自原因', async t => {
  const rejected = await setup(t);
  rejected.snapshot(1, { rejectWrite: true });
  assert.equal((await wait(rejected.attempt)).status, 'rejected');
  rejected.terminal();
  assert.equal((await rejected.probe.finish(20)).reason, 'operation-rejected');

  const lost = await setup(t);
  lost.snapshot(1);
  assert.equal((await wait(lost.attempt)).actual, 21);
  lost.advance(20);
  lost.probe.upstreamDone(20);
  lost.snapshot(2, { replaceState: true });
  lost.terminal();
  const result = await lost.probe.finish(20);
  assert.equal(result.success, false);
  assert.equal(result.reason, 'retention-lost');
  assert.equal(result.retentionLostVersion, 2);
});

test('纯文字和错误结束均可安全收尾', async t => {
  const prose = await createEarlyProbe({ answerId, interactive: false });
  assert.equal((await prose.finish(null)).reason, 'not-applicable');

  const failed = await setup(t, { record() { throw Error('测试记录错误'); } });
  failed.snapshot(1);
  assert.equal((await wait(failed.attempt)).effective, true);
  const result = await failed.probe.finish(20);
  assert.equal(result.reason, 'terminal-unverified');
});
