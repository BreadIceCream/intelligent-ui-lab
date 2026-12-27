import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditRecord, loadRuntime } from './audit.mjs';
import { generalizationCases } from './cases.mjs';
import { changingNumbers, changingReadouts, numericCheck, textChecks, visibleView } from './audit-checks.mjs';
import { plans } from './audit-plans.mjs';

const tools = await loadRuntime();
const answerId = 'audit-fixed';
const envelope = { schemaVersion: 1, answerId };
const testcase = index => generalizationCases.find(row => row.round === 1 && row.index === index);
const box = (...children) => ({ id: 'root', type: 'Box', props: {}, children });
const node = (id, type, props) => ({ id, type, props });
const slider = (id, label, value, min, max, onChange) => node(id, 'Slider', { label, value, min, max, onChange });
const target = (nodeId, prop, state) => ({ nodeId, prop, state });
const binding = (nodeId, eventId, state, value) => ({ nodeId, eventId, state, ...(value === undefined ? {} : { value }) });

function fixture(index, snapshots) {
  const testCase = testcase(index);
  const messages = [
    { ...envelope, type: 'answer.start' },
    { ...envelope, type: 'model.delta', delta: '离线合成记录' },
    ...snapshots.map((program, offset) => ({ ...envelope, type: 'program.snapshot',
      program: { ...envelope, states: {}, source: 'return {};', outputs: [], targets: [], bindings: [], ...program, version: offset + 1 } })),
    { ...envelope, type: 'answer.complete' },
  ];
  return auditRecord({ meta: { id: testCase.id, question: testCase.question },
    events: messages.map((message, ms) => ({ ms, message })) }, testCase, tools);
}

function temperature(readout, extra = {}) {
  return {
    states: { c: 20 }, root: box(slider('c', '摄氏度', 20, 0, 100, 'e1'), ...(readout ? [readout] : [])),
    targets: [target('c', 'value', 'c')], bindings: [binding('c', 'e1', 'c')], ...extra,
  };
}

test('逐版本运行并以源控件换算后的可见读数判定，而非直接读取控件', async () => {
  const result = await fixture(1, [temperature(), temperature(node('f', 'Value', { source: 'c', scale: 1.8, offset: 32, unit: '°F' }))]);
  assert.equal(result.pass, true, JSON.stringify(result.checks));
  assert.deepEqual(result.versions.map(row => [row.version, row.status]), [[1, 'committed'], [2, 'committed']]);
  assert.deepEqual(result.actions.map(({ event }) => event.value), [30, 100]);
  assert.deepEqual(result.checks.map(check => check.observed.value), [86, 212]);
  assert.equal(result.final.eventCount, 2);
});

test('已确认的业务读数错误与自动化定位失败分开', async () => {
  const wrong = await fixture(1, [temperature(node('f', 'Value', { source: 'c', scale: 1, offset: 32, unit: '°F' }))]);
  assert.equal(wrong.pass, false);
  assert.equal(wrong.attribution, 'model');
  assert.deepEqual(wrong.checks.map(check => check.observed.value), [62, 132]);
  const noControl = await fixture(1, [{ root: box(node('f', 'Text', { content: '30→86°F、100→212°F' })) }]);
  assert.equal(noControl.pass, null);
  assert.equal(noControl.attribution, 'automation');
});

test('动态段落也不能借固定示例的数字通过', async () => {
  const program = temperature(node('f', 'Text', { content: '当前读数' }), {
    source: 'return {sample: "摄氏度当前为 " + state.c + "°C。示例：30°C 为 86°F，100°C 为 212°F。"};',
    outputs: ['sample'], targets: [target('c', 'value', 'c'), { nodeId: 'f', prop: 'content', output: 'sample' }],
  });
  const result = await fixture(1, [program]);
  assert.equal(result.pass, null);
  assert(result.checks.every(check => check.pass !== true));
  assert.deepEqual(result.changedReadouts, ['f']);
});

test('实际按钮事件验证答错、答对和重新选择', async () => {
  const options = ['54', '56', '64'];
  const result = await fixture(13, [{
    states: { selected: '' }, source: 'return {answer: state.selected === "" ? "请选择" : state.selected === "56" ? "答对了" : "答错了"};',
    outputs: ['answer'],
    root: box(...options.map(value => node(`b${value}`, 'Button', { label: value, onClick: `e${value}` })),
      node('feedback', 'Badge', { content: '请选择', tone: 'neutral' })),
    targets: [{ nodeId: 'feedback', prop: 'content', output: 'answer' }],
    bindings: options.map(value => binding(`b${value}`, `e${value}`, 'selected', value)),
  }]);
  assert.equal(result.pass, true, JSON.stringify(result.checks));
  assert.deepEqual(result.actions.map(({ event }) => [event.type, event.nodeId]),
    [['click', 'b54'], ['click', 'b56'], ['click', 'b64'], ['click', 'b56']]);
  assert.deepEqual(result.checks.map(item => item.observed), [false, true, false, true]);
});

test('留出题分别改变两个输入，并验证每个检查点的派生收入', async () => {
  const result = await fixture(21, [{
    states: { sheets: 7, price: 3 }, source: 'return { revenue: state.sheets * 4 * state.price };', outputs: ['revenue'],
    root: box(slider('sheets', '纸张数量', 7, 1, 20, 'e1'), slider('price', '每枚贴纸售价', 3, 1, 10, 'e2'),
      node('revenue', 'Value', { value: 0, unit: '元' })),
    targets: [target('sheets', 'value', 'sheets'), target('price', 'value', 'price'), { nodeId: 'revenue', prop: 'value', output: 'revenue' }],
    bindings: [binding('sheets', 'e1', 'sheets'), binding('price', 'e2', 'price')],
  }]);
  assert.equal(result.pass, true, JSON.stringify(result.checks));
  assert(result.holdout);
  assert.deepEqual(result.checks.map(item => item.observed.value), [60, 84, 56, 84]);
  assert.equal(result.actions.filter(item => item.status === 'committed').length, 4);
});

test('纯文字题核对字面代码并分别报告多余的界面', async () => {
  const result = await fixture(30, [{ root: box(node('code', 'Markdown', { content: '```js\nconsole.log("Hello");\n```' }),
    node('badge', 'Badge', { content: 'JavaScript', tone: 'info' })) }]);
  assert.equal(result.pass, true);
  assert.equal(result.unnecessaryUI, true);
  assert.deepEqual(result.unnecessary.map(node => node.type), ['Badge']);
  assert.equal(result.actions.length, 0);
});

test('对显示值和配料标签逐一核对，面粉与水对调不会通过', () => {
  const view = visibleView(box(node('recipe', 'Text', { content: '面粉 300 克，水 500 毫升' })), tools.formatNumber);
  const prior = visibleView(box(node('recipe', 'Text', { content: '面粉 180 克，水 300 毫升' })), tools.formatNumber);
  const all = [prior, view];
  const changed = changingReadouts(all);
  const quantities = changingNumbers(all, changed);
  for (const metric of plans[4][1].metrics) assert.equal(numericCheck(view, changed, metric, quantities).pass, false);
});

test('登记的全部题号都有离线规则，文字题处理多种可见文本内容', () => {
  assert.deepEqual(Object.keys(plans).map(Number), Array.from({ length: 24 }, (_, i) => i + 1));
  const text = [
    '阳光进入雨滴时折射。光在雨滴中发生反射并色散。',
    '提交、创建分支和合并。',
    '地球公转一圈比历年的365天多出约0.24天，于是增加一天校正误差。',
    '质数是大于 1 并且只有两个正因数的整数。',
    'Good morning! 早上好！',
  ];
  for (const [offset, content] of text.entries()) {
    const { checks, unnecessary } = textChecks(offset + 25, visibleView(box(node('text', 'Markdown', { content })), tools.formatNumber));
    assert(checks.every(item => item.pass === true), content);
    assert.deepEqual(unnecessary, []);
  }
});
