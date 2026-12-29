import { expect, it } from 'vitest';
import { validateProgram } from './validate-program';
import { validateTree } from './validate-tree';

function program(type: string, props: Record<string, unknown>, prop = 'value', initial: unknown = '旧值') {
  return {
    schemaVersion: 1, answerId: 'projection', version: 1,
    root: { id: 'projection', type, props: { label: '控件', onChange: 'event', ...props } },
    states: { original: initial, other: '另一个状态' },
    source: 'return {shown: state.original};',
    outputs: ['shown'],
    targets: [{ nodeId: 'projection', prop, output: 'shown' }],
    bindings: [{
      nodeId: 'projection', eventId: 'event', state: 'original',
      action: { source: 'return {original: state.$event};', writes: ['original'] },
    }],
  };
}

it.each([
  ['Select', { value: '示例', options: ['甲', '乙'] }],
  ['Stepper', { value: 1, min: 20, max: 50 }],
  ['Slider', { value: 3, min: 0, max: 10, step: 2 }],
  ['RangeSlider', { value: [0, 1], min: 20, max: 50 }],
  ['DatePicker', { value: '2025-01-01', min: '2029-04-01', max: '2029-04-30' }],
] as const)('只在程序模板中延迟 %s 的派生值约束', (type, props) => {
  const input = program(type, props);
  expect(validateTree(input.root).ok).toBe(false);
  expect(validateProgram(input)).toMatchObject({ ok: true });
});

it('允许派生布尔值通过显式动作写入声明过的数值状态', () => {
  const input = program('Switch', { checked: true }, 'checked', 3);
  expect(validateProgram(input)).toMatchObject({ ok: true });
});

it('保留直接绑定、结构、静态边界和写入集合限制', () => {
  const input = program('Select', { value: '甲', options: ['甲', '乙'] });
  const bare = { ...input, bindings: [{ nodeId: 'projection', eventId: 'event', state: 'original' }] };
  expect(validateProgram(bare)).toMatchObject({ ok: false });
  expect(validateProgram({ ...input, outputs: [] })).toMatchObject({ ok: false });
  const unknown = { ...input.bindings[0], action: { source: 'return {};', writes: ['missing'] } };
  expect(validateProgram({ ...input, bindings: [unknown] })).toMatchObject({ ok: false });
  expect(validateProgram({ ...input, targets: [{ nodeId: 'projection', prop: 'value', state: 'other' }] }))
    .toMatchObject({ ok: false });
  for (const options of [['甲', '甲'], [], 42]) {
    expect(validateProgram(program('Select', { value: '示例', options }))).toMatchObject({ ok: false });
  }
  expect(validateProgram(program('Stepper', { value: 1, min: 50, max: 20 }))).toMatchObject({ ok: false });
  expect(validateProgram(program('Slider', { value: 3, min: 0, max: 11, step: 2 }))).toMatchObject({ ok: false });
  expect(validateProgram(program('DatePicker', { value: '2025-01-01', min: '2029-04-30', max: '2029-04-01' })))
    .toMatchObject({ ok: false });
  expect(validateProgram(program('Select', { value: 7, options: ['甲', '乙'] }))).toMatchObject({ ok: false });
});
