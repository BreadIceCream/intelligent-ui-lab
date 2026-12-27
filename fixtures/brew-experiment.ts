import type { ProgramSnapshot } from '../packages/protocol/src/index';

const origins = [
  { label: '云南保山', value: 'baoshan' },
  { label: '耶加雪菲', value: 'yirgacheffe' },
  { label: '哥伦比亚蕙兰', value: 'huila' },
];

const brewRecords = [
  { name: '保山 A', origin: 'baoshan', temperature: 88, seconds: 135, cost: 3.6, score: 81 },
  { name: '保山 B', origin: 'baoshan', temperature: 92, seconds: 153, cost: 3.9, score: 84 },
  { name: '保山 C', origin: 'baoshan', temperature: 94, seconds: 166, cost: 4.2, score: 83 },
  { name: '耶加 A', origin: 'yirgacheffe', temperature: 90, seconds: 145, cost: 6.2, score: 85 },
  { name: '耶加 B', origin: 'yirgacheffe', temperature: 93, seconds: 164, cost: 6.6, score: 87 },
  { name: '蕙兰 A', origin: 'huila', temperature: 91, seconds: 150, cost: 4.6, score: 84 },
  { name: '蕙兰 B', origin: 'huila', temperature: 96, seconds: 177, cost: 5.2, score: 86 },
];

const states = {
  temperature: [90, 96],
  origins: origins.map(({ value }) => value),
  timeLimit: '180',
  budget: 7,
};

const source = `
const records = ${JSON.stringify(brewRecords)};
const [low, high] = state.temperature;
const seconds = Number(state.timeLimit);
const matches = records.filter((record) =>
  record.temperature >= low && record.temperature <= high && state.origins.includes(record.origin) &&
  record.seconds <= seconds && record.cost <= state.budget
);
const count = matches.length;
const hasMatches = count > 0;
return {
  count,
  hasMatches,
  noMatches: !hasMatches,
  average: hasMatches ? matches.reduce((sum, record) => sum + record.score, 0) / count : 0,
  labels: hasMatches ? matches.map((record) => record.name) : ['无配方'],
  temperatures: hasMatches ? matches.map((record) => record.temperature) : [0],
  scores: hasMatches ? matches.map((record) => record.score) : [0],
  rows: matches.map((record) => [
    record.name, String(record.temperature), String(record.seconds), record.cost.toFixed(2), String(record.score)
  ]),
};`;

const selectors = [
  { nodeId: 'brew-temperature', eventId: 'update_brew_temperature', state: 'temperature' },
  { nodeId: 'brew-origins', eventId: 'update_brew_origins', state: 'origins' },
  { nodeId: 'brew-time', eventId: 'update_brew_time', state: 'timeLimit' },
  { nodeId: 'brew-budget', eventId: 'update_brew_budget', state: 'budget' },
] as const;

const results = [
  { nodeId: 'brew-count', prop: 'value', output: 'count' },
  { nodeId: 'brew-average-card', prop: 'when', output: 'hasMatches' },
  { nodeId: 'brew-average', prop: 'value', output: 'average' },
  { nodeId: 'brew-matches', prop: 'when', output: 'hasMatches' },
  { nodeId: 'brew-empty', prop: 'when', output: 'noMatches' },
  { nodeId: 'brew-scatter', prop: 'labels', output: 'labels' },
  { nodeId: 'brew-scatter', prop: 'xValues', output: 'temperatures' },
  { nodeId: 'brew-scatter', prop: 'yValues', output: 'scores' },
  { nodeId: 'brew-table', prop: 'rows', output: 'rows' },
];

export const brewExperiment = {
  schemaVersion: 1,
  answerId: 'brew-experiment',
  version: 1,
  states,
  source,
  outputs: [...new Set(results.map(({ output }) => output))],
  root: {
    id: 'brew-experiment',
    type: 'Stack',
    props: { direction: 'column', gap: 'lg' },
    children: [
      { id: 'brew-heading', type: 'Heading', props: { content: '手冲实验筛选' } },
      {
        id: 'brew-intro', type: 'Text',
        props: { content: '比较 7 组杯测演示记录。只统计同时满足水温、产区、冲煮用时和单杯成本的配方。', color: 'secondary' },
      },
      {
        id: 'brew-filters', type: 'Grid', props: { columns: 2, gap: 'md' }, children: [
          {
            id: 'brew-temperature', type: 'RangeSlider', props: {
              label: '冲煮水温', min: 85, max: 98, step: 1, value: states.temperature, unit: '°C',
              tone: 'accent', disabled: false, onChange: 'update_brew_temperature',
            },
          },
          {
            id: 'brew-origins', type: 'MultiSelect', props: {
              label: '咖啡豆产区', options: origins, value: states.origins, placeholder: '请选择产区',
              disabled: false, onChange: 'update_brew_origins',
            },
          },
          {
            id: 'brew-time', type: 'Select', props: {
              label: '用时上限', value: states.timeLimit, disabled: false, onChange: 'update_brew_time',
              options: [
                { label: '2 分 30 秒', value: '150' }, { label: '2 分 45 秒', value: '165' },
                { label: '3 分钟', value: '180' },
              ],
            },
          },
          {
            id: 'brew-budget', type: 'NumberInput', props: {
              label: '单杯预算上限', min: 3, max: 10, step: 0.5, value: states.budget, unit: '元',
              disabled: false, onChange: 'update_brew_budget',
            },
          },
        ],
      },
      {
        id: 'brew-reset', type: 'Button', props: {
          label: '重置筛选', onClick: 'reset_brew_filters', disabled: false, variant: 'secondary', icon: 'reset',
        },
      },
      { id: 'brew-divider', type: 'Divider', props: {} },
      {
        id: 'brew-metrics', type: 'Grid', props: { columns: 2, gap: 'md' }, children: [
          {
            id: 'brew-count-card', type: 'Card', props: { gap: 'sm', padding: 'md', surface: 'subtle' }, children: [
              { id: 'brew-count-label', type: 'Text', props: { content: '符合条件', color: 'secondary' } },
              { id: 'brew-count', type: 'Value', props: { value: 0, scale: 1, offset: 0, unit: '组', tone: 'accent', emphasis: true } },
            ],
          },
          {
            id: 'brew-average-card', type: 'Show', props: { when: false }, children: [
              {
                id: 'brew-score-card', type: 'Card', props: { gap: 'sm', padding: 'md', surface: 'subtle' }, children: [
                  { id: 'brew-score-label', type: 'Text', props: { content: '平均杯测评分', color: 'secondary' } },
                  { id: 'brew-average', type: 'Value', props: { value: 0, scale: 1, offset: 0, unit: '分', precision: 1, emphasis: true } },
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'brew-matches', type: 'Show', props: { when: false }, children: [{
          id: 'brew-results', type: 'Stack', props: { direction: 'column', gap: 'md' }, children: [
            {
              id: 'brew-scatter', type: 'ScatterChart', props: {
                label: '命中配方 · 水温与评分', labels: ['无配方'], xValues: [0], yValues: [0],
                xLabel: '水温（°C）', yLabel: '杯测评分',
              },
            },
            {
              id: 'brew-table', type: 'Table', props: {
                caption: '符合条件的配方明细', columns: ['配方', '水温（°C）', '用时（秒）', '成本（元）', '评分'],
                rows: [], columnAligns: ['start', 'end', 'end', 'end', 'end'], sortable: true, density: 'compact',
              },
            },
          ],
        }],
      },
      {
        id: 'brew-empty', type: 'Show', props: { when: true }, children: [
          {
            id: 'brew-empty-notice', type: 'Alert', props: {
              tone: 'info', title: '没有匹配的配方', content: '扩大水温区间，或多选一个产区再试。',
            },
          },
        ],
      },
    ],
  },
  targets: [...selectors.map(({ nodeId, state }) => ({ nodeId, prop: 'value', state })), ...results],
  bindings: [...selectors, {
    nodeId: 'brew-reset', eventId: 'reset_brew_filters', state: 'temperature',
    action: { source: `return ${JSON.stringify(states)};`, writes: Object.keys(states) },
  }],
} satisfies ProgramSnapshot;
