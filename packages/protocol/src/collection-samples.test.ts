// @vitest-environment node

import { expect, test } from 'vitest';
import { componentMetadata, fillCollectionSamples, validateTree, type UINode } from './index';

type SampleCase = [UINode['type'], Record<string, unknown>, string[]];
const satelliteData = { label: '地点', latitudes: [-90, 4, 90] };
const chart = { label: '系列', labels: ['A', 'B', 'C'] };
const table = { caption: '明细', columns: ['A', 'B'] };
const choice = { label: '选择', value: '已选', onChange: 'change' };
const diagram = { label: '流程' };

function sampleNode(type: UINode['type'], statics: Record<string, unknown>, properties: string[]) {
  const props = { ...statics };
  for (const prop of properties) {
    const field = componentMetadata[type].fields[prop];
    expect(field.target).toBe(field.kind);
    props[prop] = field.sample;
  }
  fillCollectionSamples(type, props, new Set(properties));
  for (const [prop, value] of Object.entries(statics)) expect(props[prop]).toBe(value);
  return { id: 'sample', type, props };
}

test.each<SampleCase>([
  ['BarChart', chart, ['values']],
  ['DonutChart', { label: '比例', values: [0, 0] }, ['labels']],
  ['LineChart', { label: '趋势', compareName: '对照', compareValues: [0, 1] }, ['labels', 'values']],
  ['LineChart', { ...chart, values: [0, 1, 2], compareName: '对照' }, ['compareValues']],
  ['GeoMap', satelliteData, ['labels', 'longitudes']],
  ['Table', table, ['rows', 'columnAligns']],
  ['Table', { caption: '明细', rows: [['1', '2', '3']] }, ['columns', 'columnAligns']],
  ['Table', { caption: '明细', columnAligns: ['center', 'end'] }, ['rows', 'columns']],
  ['Table', { caption: '明细', emphasisColumn: 3 }, ['rows', 'columns', 'columnAligns']],
  ['Select', choice, ['options']],
  ['RadioGroup', choice, ['options']],
  ['SegmentedControl', choice, ['options']],
  ['Diagram', { ...diagram, levels: [['开始']] }, ['edges']],
  ['Diagram', { ...diagram, edges: [['B', 'C'], ['A', 'C'], ['A', 'B'], ['D', 'C']] }, ['levels']],
  ['Diagram', { ...diagram, edges: [] }, ['levels']],
  ['Diagram', diagram, ['levels', 'edges']],
])('%s 的动态集合占位遵循静态约束', (type, statics, dynamic) => {
  expect(validateTree(sampleNode(type, statics, dynamic))).toMatchObject({ ok: true });
});

test.each<SampleCase>([
  ['LineChart', { ...chart, values: [0, 1, 2] }, ['compareValues']],
  ['GeoMap', { ...satelliteData, latitudes: [91] }, ['labels', 'longitudes']],
  ['Table', { caption: '明细', columnAligns: ['invalid'] }, ['columns', 'rows']],
  ['Table', { caption: '明细', rows: [['1', '2'], ['3']] }, ['columns', 'columnAligns']],
  ['Table', { caption: '明细', emphasisColumn: Number.MAX_SAFE_INTEGER }, ['columns', 'rows']],
  ['Select', { ...choice, value: ' ' }, ['options']],
  ['Diagram', { ...diagram, edges: [['A', 'B'], ['B', 'A']] }, ['levels']],
])('%s 的静态错误仍由树校验拒绝', (type, statics, dynamic) => {
  expect(validateTree(sampleNode(type, statics, dynamic))).toMatchObject({ ok: false });
});
