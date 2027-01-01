import assert from 'node:assert/strict';
import { authorProgram } from '../../harness/author-sample.mjs';
import { test } from 'node:test';
import { createEarlyProbe } from './early.mjs';

const answerId = 'offline-early-temperature';

function plan(version, { replaceState = false, rejectWrite = false } = {}) {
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
    snapshot(version, opts) { probe.push({ answerId, type: 'program.snapshot', program: authorProgram(plan(version, opts)) }); },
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

test('备用程序提交后保留早期输入与原读数，模型候选的改写被拒', async t => {
  const rejected = [];
  const { probe, snapshot, terminal, attempt, advance } = await setup(t, {
    record(kind, data) { if (kind === 'early-program') rejected.push(data); },
  });
  snapshot(1);
  assert.equal((await wait(attempt)).actual, 21);
  advance(20);
  probe.upstreamDone(20);
  probe.push({ answerId, type: 'repair.records', version: 2, repairs: [{ method: 'model' }] });
  const candidate = authorProgram({ ...plan(2), source: 'return { result: state.celsius + 32 };' });
  probe.push({ answerId, type: 'program.snapshot', program: candidate });
  const fallback = plan(3);
  fallback.root.children.push({ id: 'tail', type: 'Text', props: { content: '追加的独立正文' } });
  probe.push({ answerId, type: 'repair.baseline', program: authorProgram(fallback) });
  terminal();
  const result = await probe.finish(20);
  assert.deepEqual(rejected.map(row => [row.version, row.diagnostic, row.preserveVisible]), [[2, 'tree', true]]);
  assert.equal(result.success, true);
  assert.equal(result.finalVersion, 3);
  assert.equal(result.retainedThroughVersion, 3);
  assert.equal(result.terminal, 'complete');
  assert.equal(result.runtimeTerminal, 'partial');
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

const text = id => ({ id, type: 'Text', props: { content: id } });
const options = [{ label: '第一项（25 分钟）', value: 'first' }, { label: '第二项（30 分钟）', value: 'second' }];

function singleControl(version, { type, value, props = {}, children }) {
  return {
    schemaVersion: 1, answerId, version, states: { selected: value }, source: 'return {};', outputs: [],
    root: { id: 'sample', type, props: { label: '操作示例', value, onChange: 'e1', ...props }, ...(children && { children }) },
    targets: [{ nodeId: 'sample', prop: 'value', state: 'selected' }], bindings: [{ nodeId: 'sample', eventId: 'e1', state: 'selected' }],
  };
}

for (const { example, eventType, value } of [
  { example: { type: 'NumberInput', value: 1.5, props: { min: 0, max: 3, step: 0.5 } }, eventType: 'change', value: 2 },
  { example: { type: 'RangeSlider', value: [2, 5], props: { min: 0, max: 10 } }, eventType: 'range', value: [1, 5] },
  { example: { type: 'Combobox', value: 'first', props: { options } }, eventType: 'select', value: 'second' },
  { example: { type: 'MultiSelect', value: ['first'], props: { options } }, eventType: 'multiSelect', value: ['first', 'second'] },
  { example: { type: 'Tabs', value: 'first', props: { options }, children: [text('first-panel'), text('second-panel')] },
    eventType: 'select', value: 'second' },
]) {
  test(`${example.type} 探针使用可提交的值，追加版本后保持结果`, async t => {
    const { probe, terminal, attempt, advance } = await setup(t);
    const push = version => probe.push({ answerId, type: 'program.snapshot', program: authorProgram(singleControl(version, example)) });
    push(1);
    const action = await wait(attempt);
    assert.deepEqual(action.event, { nodeId: 'sample', eventId: 'e1', type: eventType, value });
    assert.deepEqual(action.actual, value);
    assert.equal(action.status, 'committed');
    assert.equal(action.effective, true);
    advance(20);
    probe.upstreamDone(20);
    push(2);
    terminal();
    const result = await probe.finish(20);
    assert.equal(result.success, true);
    assert.equal(result.retainedThroughVersion, 2);
  });
}

function hiddenControls(showActiveInput) {
  const control = id => ({ id, type: 'Slider', props: { label: id, value: 20, onChange: `change-${id}` } });
  const container = (id, type, props, ...children) => ({ id, type, props, children });
  const hidden = ['dialog-input', 'popover-input', 'show-input', 'disclosure-input', 'inactive-input'];
  const numeric = showActiveInput ? [...hidden, 'active-input'] : hidden;
  return {
    schemaVersion: 1, answerId, version: 1, states: { tab: 'second', ...Object.fromEntries(numeric.map(id => [id, 20])) },
    source: 'return {};', outputs: [],
    root: container('root', 'Box', {},
      container('dialog', 'Dialog', { label: '打开对话框', title: '详情' }, control('dialog-input')),
      container('popover', 'Popover', { label: '打开浮层' }, control('popover-input')),
      container('show', 'Show', { when: false }, control('show-input')),
      container('details', 'Disclosure', { label: '折叠内容', defaultOpen: false }, control('disclosure-input')),
      container('tabs', 'Tabs', { label: '视图', options, value: 'second', onChange: 'e-tabs', disabled: true },
        container('first', 'Box', {}, control('inactive-input')),
        container('second', 'Box', {}, showActiveInput ? control('active-input') : text('readout')))),
    targets: [{ nodeId: 'tabs', prop: 'value', state: 'tab' }, ...numeric.map(id => ({ nodeId: id, prop: 'value', state: id }))],
    bindings: [{ nodeId: 'tabs', eventId: 'e-tabs', state: 'tab' }, ...numeric.map(id => ({ nodeId: id, eventId: `change-${id}`, state: id }))],
  };
}

test('早期探针跳过关闭的界面并选中活跃标签页里的控件', async t => {
  const { probe, terminal, attempt, advance } = await setup(t);
  probe.push({ answerId, type: 'program.snapshot', program: authorProgram(hiddenControls(true)) });
  const action = await wait(attempt);
  assert.equal(action.event.nodeId, 'active-input');
  assert.equal(action.status, 'committed');
  advance(20);
  probe.upstreamDone(20);
  terminal();
  assert.equal((await probe.finish(20)).success, true);
});

test('只存在隐藏或禁用的输入时不确认提前交互', async t => {
  const { probe, terminal } = await setup(t);
  probe.push({ answerId, type: 'program.snapshot', program: authorProgram(hiddenControls(false)) });
  probe.upstreamDone(20);
  terminal();
  const result = await probe.finish(20);
  assert.equal(result.reason, 'no-usable-control');
  assert.equal(result.finalVersion, 1);
  assert.equal(result.readyVersion, null);
  assert.equal(result.attemptedVersion, null);
});
