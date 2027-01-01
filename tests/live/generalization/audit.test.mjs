import assert from 'node:assert/strict';
import { authorProgram } from '../../harness/author-sample.mjs';
import { test } from 'node:test';
import { auditRecord, loadRuntime } from './audit.mjs';
import { generalizationCases } from './cases.mjs';
import { changingNumbers, changingReadouts, locateControl, numericCheck, textChecks, visibleView } from './audit-checks.mjs';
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
      program: authorProgram({ ...envelope, states: {}, source: 'return {};', outputs: [], targets: [], bindings: [], ...program, version: offset + 1 }) })),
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

test('拒绝改写已有读数的模型候选，终态备用保留读数和独立正文', async () => {
  const testCase = testcase(1);
  const original = temperature(node('f', 'Value', { source: 'c', scale: 1.8, offset: 32, unit: '°F' }));
  const changed = temperature(node('f', 'Value', { source: 'c', scale: 2, offset: 32, unit: '°F' }));
  const fallback = { ...original, root: box(...original.root.children, node('tail', 'Text', { content: '后续独立说明。' })) };
  const frame = (type, version, program) => ({ ...envelope, type,
    program: authorProgram({ ...envelope, version, source: 'return {};', outputs: [], ...program }) });
  const messages = [
    { ...envelope, type: 'answer.start' }, { ...envelope, type: 'model.delta', delta: '离线合成记录' },
    frame('program.snapshot', 1, original),
    { ...envelope, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 },
    { ...envelope, type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 10 },
    { ...envelope, type: 'repair.records', version: 2,
      repairs: [{ method: 'model', code: 'model.properties', start: 0, end: 1, line: 1, column: 1, replacement: '合成' }] },
    frame('program.snapshot', 2, changed),
    { ...envelope, type: 'model.delta', delta: '后续独立说明x' },
    { ...frame('repair.baseline', 3, fallback),
      repairs: [{ method: 'local', code: 'jsx.enum', start: 12, end: 13, line: 1, column: 13, replacement: '。' }] },
    { ...envelope, type: 'answer.complete' },
  ];
  const audit = () => auditRecord({ meta: { id: testCase.id, question: testCase.question },
    events: messages.map((message, ms) => ({ ms, message })) }, testCase, tools);
  const result = await audit();
  assert.deepEqual(result.versions.map(({ version, status }) => [version, status]), [[1, 'committed'], [2, 'rejected'], [3, 'committed']]);
  assert.equal(result.versions[1].diagnostic.phase, 'tree');
  assert.equal(result.repairBaseline.status, 'committed');
  assert.equal(result.terminal, 'answer.complete');
  assert.equal(result.runtimeTerminal, 'partial');
  assert.equal(result.pass, null);
  assert.equal(result.prefixChecksPassed, true);
  assert.deepEqual(result.checks.map(check => check.observed.value), [86, 212]);
  assert.equal(result.initialTree.children.at(-1).props.content, '后续独立说明。');
  messages.at(-2).repairs[0].column--;
  const invalid = await audit();
  assert.equal(invalid.attribution, 'automation');
  assert.match(invalid.reason, /原文/u);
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

test('真实单选审计从带单位标签定位 Combobox 并提交记录里的值', async () => {
  const result = await fixture(16, [{
    states: { session: 'original' }, source: 'return {pace: state.session === "first" ? 5 : state.session === "second" ? 6 : 0};',
    outputs: ['pace'],
    root: box(node('session', 'Combobox', { label: '选择跑步记录', value: 'original', onChange: 'session', options: [
      { label: '请选择', value: 'original' }, { label: '25 分钟', value: 'first' }, { label: '30 分钟', value: 'second' },
    ] }), node('pace', 'Value', { value: 0, unit: '分钟/公里' })),
    targets: [target('session', 'value', 'session'), { nodeId: 'pace', prop: 'value', output: 'pace' }],
    bindings: [binding('session', 'session', 'session')],
  }]);
  assert.equal(result.pass, true, JSON.stringify(result.checks));
  assert.deepEqual(result.actions.map(step => step.event?.value), ['first', 'second']);
});

test('可见视图只提供已激活面板的控件，不将浮层、折叠区和多选当作单选', () => {
  const field = (id, label = id) => node(id, 'NumberInput', { label, value: 2, min: 0, max: 10, onChange: `e-${id}` });
  const container = (id, type, props, ...children) => ({ id, type, props, children });
  const tree = box(
    container('dialog', 'Dialog', { label: '查看说明', title: '隐藏标题' }, field('hidden-dialog')),
    container('popover', 'Popover', { label: '打开选项' }, field('hidden-popover')),
    container('disclosure', 'Disclosure', { label: '展开', defaultOpen: false }, field('hidden-disclosure')),
    container('show', 'Show', { when: false }, field('hidden-show')),
    container('tabs', 'Tabs', { label: '面板', value: 'current', onChange: 'e-tabs',
      options: [{ label: '其他', value: 'other' }, { label: '当前', value: 'current' }] },
    container('inactive', 'Box', {}, field('hidden-tab'), node('hidden-text', 'Text', { content: '不应审计' })),
    container('active', 'Box', {}, field('shown'), node('multi', 'MultiSelect', { label: '标签', value: ['one'],
      options: [{ label: '标签一', value: 'one' }, { label: '标签二', value: 'two' }], onChange: 'e-multi' }),
    node('range', 'RangeSlider', { label: '区间', value: [1, 5], min: 0, max: 10, onChange: 'e-range' }))),
  );
  const result = visibleView(tree, tools.formatNumber);
  assert.deepEqual(result.controls.map(control => control.id), ['tabs', 'shown', 'multi', 'range']);
  assert.deepEqual(result.readouts, []);
  assert.deepEqual(locateControl(result, { kind: 'choice', label: /标签二/u }), []);
  assert.deepEqual(locateControl(result, { kind: 'choice', label: /其他/u }).map(entry => entry.value), ['other']);
  assert.deepEqual(locateControl(result, { kind: 'multiSelect', label: /标签/u, value: ['标签二', 'one'] }).map(entry => entry.value), [['two', 'one']]);
  assert.deepEqual(locateControl(result, { kind: 'range', label: /区间/u, value: [2, 7] }).map(entry => entry.value), [[2, 7]]);
  assert.deepEqual(locateControl(result, { kind: 'number', label: /不存在/u, value: 3, fallback: true }).map(entry => entry.control.id), ['shown']);
});
