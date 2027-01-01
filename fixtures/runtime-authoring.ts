import type { ProgramPlan } from '../packages/protocol/src/index';
import { authorProgram, type SampleNode } from './author-program';

type SnapshotInput = Omit<ProgramPlan, 'root'> & {
  root: SampleNode & { type: 'Box'; children: SampleNode[] };
};

const temperatureSlider = {
  id: 'n2',
  type: 'Slider',
  props: { label: '摄氏温度', value: 20, onChange: 'event_1' },
} satisfies SampleNode;

const temperatureResult: SampleNode = {
  id: 'temperature-result',
  type: 'Box',
  props: {},
  children: [],
};

const temperatureValue: SampleNode = {
  id: 'fahrenheit-value',
  type: 'Value',
  props: { value: 68, unit: '°F' },
};

const temperatureResultWithValue = { ...temperatureResult, children: [temperatureValue] };

const fahrenheitSource = 'return { fahrenheit: state.s1 * 1.8 + 32 };';

const temperatureV1: SnapshotInput = {
  schemaVersion: 1,
  answerId: 'temperature',
  version: 1,
  states: {},
  source: 'return {};',
  outputs: [],
  root: {
    id: 'temperature-runtime',
    type: 'Box',
    props: {},
    children: [
      { id: 'temperature-title', type: 'Heading', props: { content: '温度换算' } },
      { id: 'temperature-intro', type: 'Text', props: { content: '调整摄氏温度，查看对应的华氏温度。' } },
    ],
  },
  targets: [],
  bindings: [],
};

const temperatureV2: SnapshotInput = {
  ...temperatureV1,
  version: 2,
  states: { s1: 20 },
  root: { ...temperatureV1.root, children: [...temperatureV1.root.children, temperatureSlider] },
  targets: [{ nodeId: 'n2', prop: 'value', state: 's1' }],
  bindings: [{ nodeId: 'n2', eventId: 'event_1', state: 's1' }],
};

const temperatureV3: SnapshotInput = {
  ...temperatureV2,
  version: 3,
  states: { s1: 5 },
  source: fahrenheitSource,
  outputs: ['fahrenheit'],
  root: { ...temperatureV2.root, children: [...temperatureV2.root.children, temperatureResult] },
};

const temperatureV4: SnapshotInput = {
  ...temperatureV3,
  version: 4,
  root: {
    ...temperatureV3.root,
    children: [...temperatureV2.root.children, temperatureResultWithValue],
  },
  targets: [...temperatureV3.targets, { nodeId: 'fahrenheit-value', prop: 'value', output: 'fahrenheit' }],
};

export const temperatureReplayPlans = [temperatureV1, temperatureV2, temperatureV3, temperatureV4] as const;
const temperatureReplay = temperatureReplayPlans.map(authorProgram);

function orderSource(discountPerSet: number): string {
  return `
const prices = [
  { plan: '手冲套装', price: 48, accessory: false },
  { plan: '手冲套装', price: 12, accessory: true },
  { plan: '冷萃套装', price: 58, accessory: false },
  { plan: '冷萃套装', price: 8, accessory: true },
];

function orderCost(item) {
  return item.price * state.quantity;
}

const subtotal = prices
  .filter((item) => item.plan === state.plan && (!item.accessory || state.includeExtras))
  .map(orderCost)
  .reduce((sum, amount) => sum + amount, 0);
const discount = state.quantity >= 3 ? state.quantity * ${discountPerSet} : 0;

return {
  total: subtotal - discount,
  noteText: state.note ? '备注：' + state.note : '尚未填写备注。',
  noteColor: state.note ? 'primary' : 'secondary',
  resetDisabled: state.quantity === 2,
};`;
}

const multiControlV1: SnapshotInput = {
  schemaVersion: 1,
  answerId: 'coffee-order',
  version: 1,
  states: { quantity: 2, note: '', includeExtras: false, plan: '手冲套装' },
  source: orderSource(0),
  outputs: ['total', 'noteText', 'noteColor', 'resetDisabled'],
  root: {
    id: 'coffee-order-runtime',
    type: 'Box',
    props: { gap: 'sm' },
    children: [
      { id: 'order-title', type: 'Heading', props: { content: '咖啡套装采购单' } },
      {
        id: 'order-quantity',
        type: 'Stepper',
        props: { label: '采购份数', value: 2, min: 1, max: 8, onChange: 'update_quantity' },
      },
      { id: 'order-note', type: 'Input', props: { label: '采购备注', value: '', placeholder: '例如：周五收货', onChange: 'update_note' } },
      { id: 'order-extras', type: 'Switch', props: { label: '加购配件', checked: false, onChange: 'update_extras' } },
      {
        id: 'order-plan',
        type: 'Select',
        props: { label: '套装类型', value: '手冲套装', options: ['手冲套装', '冷萃套装'], onChange: 'update_plan' },
      },
      { id: 'order-reset', type: 'Button', props: { label: '重置份数', disabled: true, onClick: 'reset_quantity' } },
      { id: 'order-summary', type: 'Text', props: { content: '尚未填写备注。', color: 'secondary' } },
      {
        id: 'order-cost',
        type: 'Row',
        props: {},
        children: [
          { id: 'order-total-label', type: 'Text', props: { content: '预计金额' } },
          { id: 'order-total', type: 'Value', props: { value: 96, unit: '元' } },
        ],
      },
    ],
  },
  targets: [
    { nodeId: 'order-quantity', prop: 'value', state: 'quantity' },
    { nodeId: 'order-note', prop: 'value', state: 'note' },
    { nodeId: 'order-extras', prop: 'checked', state: 'includeExtras' },
    { nodeId: 'order-plan', prop: 'value', state: 'plan' },
    { nodeId: 'order-reset', prop: 'disabled', output: 'resetDisabled' },
    { nodeId: 'order-summary', prop: 'content', output: 'noteText' },
    { nodeId: 'order-summary', prop: 'color', output: 'noteColor' },
    { nodeId: 'order-total', prop: 'value', output: 'total' },
  ],
  bindings: [
    { nodeId: 'order-quantity', eventId: 'update_quantity', state: 'quantity' },
    { nodeId: 'order-note', eventId: 'update_note', state: 'note' },
    { nodeId: 'order-extras', eventId: 'update_extras', state: 'includeExtras' },
    { nodeId: 'order-plan', eventId: 'update_plan', state: 'plan' },
    { nodeId: 'order-reset', eventId: 'reset_quantity', state: 'quantity', value: 2 },
  ],
};

const noteHelp: SampleNode = {
  id: 'order-note-help',
  type: 'Text',
  props: { content: '采购三份或更多时，每份减 3 元。可在备注中填写配送时间。', color: 'secondary' },
};

const multiControlV2: SnapshotInput = {
  ...multiControlV1,
  version: 2,
  source: orderSource(3),
  root: {
    ...multiControlV1.root,
    children: multiControlV1.root.children.flatMap((node) => node.id === 'order-note' ? [noteHelp, node] : [node]),
  },
};

const multiControlReplay = [multiControlV1, multiControlV2].map(authorProgram);

const recoveryCandidate: SnapshotInput = {
  ...temperatureV4,
  version: 3,
  states: { s1: 5, showDetails: false },
  source: `return {
  fahrenheit: state.s1 * 1.8 + 32,
  explanation: state.showDetails ? '华氏温度等于摄氏温度乘 1.8 再加 32。' : '',
};`,
  outputs: ['fahrenheit', 'explanation'],
  root: {
    ...temperatureV4.root,
    children: [
      ...temperatureV1.root.children,
      { ...temperatureSlider, props: { ...temperatureSlider.props, onChange: 'event_refined' } },
      temperatureResultWithValue,
      { id: 'temperature-details', type: 'Switch', props: { label: '显示换算说明', checked: false, onChange: 'toggle_details' } },
      { id: 'temperature-explanation', type: 'Text', props: { content: '', color: 'secondary' } },
    ],
  },
  targets: [
    ...temperatureV4.targets,
    { nodeId: 'temperature-details', prop: 'checked', state: 'showDetails' },
    { nodeId: 'temperature-explanation', prop: 'content', output: 'explanation' },
  ],
  bindings: [
    { nodeId: 'n2', eventId: 'event_refined', state: 's1' },
    { nodeId: 'temperature-details', eventId: 'toggle_details', state: 'showDetails' },
  ],
};

const failureReplay = {
  initial: temperatureReplay[1],
  failure: authorProgram({ ...recoveryCandidate, source: "return { fahrenheit: 1 / 0, explanation: '' };" }),
  recovered: authorProgram(recoveryCandidate),
};

export const authoredRuntimeReplay = { temperatureReplay, multiControlReplay, failureReplay };

const temperatureCandidatePlan: SnapshotInput = { ...temperatureV4, version: 3 };
const temperatureCandidate = authorProgram(temperatureCandidatePlan);

export const runtimeFailureCases = {
  wrongSchema: temperatureV1,
  foreignAnswer: { ...temperatureReplay[0], answerId: 'foreign-temperature' },
  missingState: authorProgram({ ...temperatureV2, targets: [{ nodeId: 'n2', prop: 'value', state: 'undeclared' }] }),
  externalAsset: authorProgram({
    ...temperatureCandidatePlan,
    root: {
      ...temperatureCandidatePlan.root,
      children: [
        temperatureV1.root.children[0],
        { id: 'temperature-image', type: 'Image', props: { asset: 'https://example.invalid/temperature.svg', alt: '温度图示' } },
        temperatureSlider,
        temperatureResultWithValue,
      ],
    },
  }),
  throws: { ...temperatureCandidate, source: "throw new Error('示例计算失败');" },
  promise: { ...temperatureCandidate, source: 'return Promise.resolve({ fahrenheit: state.s1 * 1.8 + 32 });' },
  nonFinite: failureReplay.failure,
  missingOutput: { ...temperatureCandidate, source: 'return {};' },
  extraOutput: authorProgram({ ...temperatureCandidatePlan, source: 'return { fahrenheit: state.s1 * 1.8 + 32, unknown: true };' }),
  invalidTree: authorProgram({ ...temperatureCandidatePlan, source: "return { fahrenheit: '无法显示' };" }),
  hostAccess: { ...temperatureCandidate, source: 'return { fahrenheit: document.childElementCount };' },
  executionLimit: { ...temperatureCandidate, source: `while (true) {}\n${fahrenheitSource}` },
  eventResult: authorProgram({ ...temperatureCandidatePlan, source: 'return { fahrenheit: state.s1 === 40 ? 1 / 0 : state.s1 * 1.8 + 32 };' }),
};
