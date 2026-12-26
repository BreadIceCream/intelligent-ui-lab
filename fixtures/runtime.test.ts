import { describe, expect, test } from 'vitest';
import { validateProgram, type ProgramSnapshot } from '../packages/protocol/src/index';
import { dualAnswerReplay, failureReplay, multiControlReplay, runtimeFailureCases, temperatureReplay } from './runtime';

function readFixture(input: unknown): ProgramSnapshot {
  const copy: unknown = JSON.parse(JSON.stringify(input));
  const result = validateProgram(copy);
  if (!result.ok) throw new Error(`${result.error.path} ${result.error.message}`);
  return result.program;
}

describe('温度回放', () => {
  test('逐版保留滑块标识，先声明派生值再挂载读数', () => {
    const [first, controls, formula, result] = temperatureReplay.map(readFixture);
    expect([first.version, controls.version, formula.version, result.version]).toEqual([1, 2, 3, 4]);
    expect(first.states).toEqual({});
    expect(first.outputs).toEqual([]);
    expect(first.targets).toEqual([]);
    expect(first.bindings).toEqual([]);
    expect(first.root.children?.map((node) => node.type)).toEqual(['Heading', 'Text']);

    expect(controls.states).toEqual({ s1: 20 });
    const slider = controls.root.children?.find((node) => node.id === 'n2');
    expect(slider).toMatchObject({
      type: 'Slider', props: { label: '摄氏温度', min: 0, max: 100, value: 20, onChange: 'event_1' },
    });
    expect(controls.targets).toEqual([{ nodeId: 'n2', prop: 'value', state: 's1' }]);
    expect(controls.bindings).toEqual([{ nodeId: 'n2', eventId: 'event_1', state: 's1' }]);

    expect(formula.states).toEqual({ s1: 5 });
    expect(formula.outputs).toEqual(['fahrenheit']);
    expect(formula.targets).toEqual(controls.targets);
    expect(formula.root.children?.find((node) => node.id === 'temperature-result')?.children).toEqual([]);

    expect(result.targets).toContainEqual({ nodeId: 'fahrenheit-value', prop: 'value', output: 'fahrenheit' });
    expect(result.root.children?.find((node) => node.id === 'temperature-result')?.children).toMatchObject([
      { id: 'fahrenheit-value', type: 'Value', props: { unit: '°F' } },
    ]);
    for (const program of [formula, result]) {
      expect(program.root.id).toBe(controls.root.id);
      expect(program.root.children?.find((node) => node.id === 'n2')).toEqual(slider);
      expect(program.bindings).toEqual(controls.bindings);
    }
  });

  test('两条回答只改变回答标识，状态、节点和事件标识全部重叠', () => {
    const A = dualAnswerReplay.A.map(readFixture);
    const B = dualAnswerReplay.B.map(readFixture);
    expect(A.every((program) => program.answerId === 'temperature-a')).toBe(true);
    expect(B.every((program) => program.answerId === 'temperature-b')).toBe(true);
    expect(A.map((program) => ({ ...program, answerId: 'temperature-b' }))).toEqual(B);
  });
});

describe('多控件回放', () => {
  test('五类操作有各自的绑定，读数和语义属性来自派生输出', () => {
    const program = readFixture(multiControlReplay[0]);
    expect(program.root.children?.filter((node) => program.bindings.some(({ nodeId }) => nodeId === node.id))
      .map(({ type }) => type)).toEqual(['Stepper', 'Input', 'Switch', 'Select', 'Button']);
    expect(program.bindings).toEqual([
      { nodeId: 'order-quantity', eventId: 'update_quantity', state: 'quantity' },
      { nodeId: 'order-note', eventId: 'update_note', state: 'note' },
      { nodeId: 'order-extras', eventId: 'update_extras', state: 'includeExtras' },
      { nodeId: 'order-plan', eventId: 'update_plan', state: 'plan' },
      { nodeId: 'order-reset', eventId: 'reset_quantity', state: 'quantity', value: 2 },
    ]);
    expect(program.targets).toEqual(expect.arrayContaining([
      { nodeId: 'order-total', prop: 'value', output: 'total' },
      { nodeId: 'order-reset', prop: 'disabled', output: 'resetDisabled' },
      { nodeId: 'order-summary', prop: 'content', output: 'noteText' },
      { nodeId: 'order-summary', prop: 'color', output: 'noteColor' },
    ]));
  });

  test('插入输入框前的同级说明，保留原节点并更换计算', () => {
    const [first, second] = multiControlReplay.map(readFixture);
    const children = second.root.children ?? [];
    const inputIndex = children.findIndex(({ id }) => id === 'order-note');
    expect(children[inputIndex - 1]?.id).toBe('order-note-help');
    expect(children.filter(({ id }) => id !== 'order-note-help')).toEqual(first.root.children);
    expect(second.root.id).toBe(first.root.id);
    expect(second.bindings).toEqual(first.bindings);
    expect(second.source).not.toBe(first.source);
  });
});

describe('失败与恢复样本', () => {
  test.each([
    { input: runtimeFailureCases.wrongSchema, path: '$.schemaVersion' },
    { input: runtimeFailureCases.missingState, path: '$.targets[0].state' },
    { input: runtimeFailureCases.externalAsset, path: '$.root.children[1].props.asset' },
  ])('定位契约错误 $path', ({ input, path }) => {
    expect(validateProgram(input)).toMatchObject({ ok: false, error: { path } });
  });

  test('同一候选版本保留全套声明，恢复仅替换计算', () => {
    const initial = readFixture(failureReplay.initial);
    const failed = readFixture(failureReplay.failure);
    const recovered = readFixture(failureReplay.recovered);
    expect(initial.version).toBe(2);
    expect(initial.bindings).toEqual([{ nodeId: 'n2', eventId: 'event_1', state: 's1' }]);
    expect(initial.states).toEqual({ s1: 20 });
    expect(failed.version).toBe(3);
    expect(failed.states).toEqual({ s1: 5, showDetails: false });
    expect(failed.bindings).toContainEqual({ nodeId: 'n2', eventId: 'event_refined', state: 's1' });
    expect(failed.source).not.toBe(recovered.source);
    expect({ ...failed, source: recovered.source }).toEqual(recovered);
  });

  test.each([
    'foreignAnswer', 'throws', 'promise', 'nonFinite', 'missingOutput', 'extraOutput',
    'invalidTree', 'hostAccess', 'executionLimit', 'eventResult',
  ] as const)('%s 留待对应实例或求值阶段处理', (name) => {
    const input = runtimeFailureCases[name];
    expect(readFixture(input).source).toBe(input.source);
  });
});
