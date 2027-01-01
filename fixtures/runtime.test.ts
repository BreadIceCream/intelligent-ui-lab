import { describe, expect, test } from 'vitest';
import { validateProgram, type ProgramSnapshot } from '../packages/protocol/src/index';
import { RuntimeController } from '../packages/runtime/src';
import { createQuickJSEngine } from '../packages/runtime/src/quickjs';
import { dualAnswerReplay, failureReplay, multiControlReplay, temperatureReplay } from './runtime';
import { authoredRuntimeReplay, runtimeFailureCases } from './runtime-authoring';

test('保持 Runtime 回放快照与手写样本一致', async () => {
  await expect(JSON.stringify(authoredRuntimeReplay)).toMatchFileSnapshot('./runtime.json');
});

function readFixture(input: unknown): ProgramSnapshot {
  const copy: unknown = JSON.parse(JSON.stringify(input));
  const result = validateProgram(copy);
  if (!result.ok) throw new Error(`${result.error.path} ${result.error.message}`);
  return result.program;
}

async function renderFixture(program: ProgramSnapshot) {
  const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    return runtime.getSnapshot().tree!;
  } finally {
    runtime.dispose();
  }
}

describe('温度回放', () => {
  test('逐版保留滑块标识，先声明派生值再挂载读数', async () => {
    const [first, controls, formula, result] = temperatureReplay.map(readFixture);
    const [firstTree, controlsTree, formulaTree, resultTree] = await Promise.all([first, controls, formula, result].map(renderFixture));
    expect([first.version, controls.version, formula.version, result.version]).toEqual([1, 2, 3, 4]);
    expect([first, controls, formula, result].map(({ schemaVersion }) => schemaVersion)).toEqual([2, 2, 2, 2]);
    expect(first.states).toEqual({});
    expect(first.outputs).toEqual([]);
    expect(first.sites.map(({ fields }) => fields)).toEqual([[], [], []]);
    expect(first.bindings).toEqual([]);
    expect(firstTree.children?.map((node) => node.type)).toEqual(['Heading', 'Text']);

    expect(controls.states).toEqual({ s1: 20 });
    const slider = controlsTree.children?.find((node) => node.id === 'n2');
    expect(slider).toMatchObject({
      type: 'Slider', props: { label: '摄氏温度', min: 0, max: 100, value: 20, onChange: 'event_1' },
    });
    const sliderGrant = { id: 'n2', type: 'Slider', fields: ['value'], read: 's1' };
    expect(controls.sites).toContainEqual(sliderGrant);
    expect(controls.bindings).toEqual([{ nodeId: 'n2', eventId: 'event_1', state: 's1' }]);

    expect(formula.states).toEqual({ s1: 5 });
    expect(formula.outputs).toEqual(['fahrenheit']);
    expect(formula.sites).toContainEqual(sliderGrant);
    expect(formulaTree.children?.find((node) => node.id === 'temperature-result')?.children).toEqual([]);

    expect(result.sites).toContainEqual({ id: 'fahrenheit-value', type: 'Value', fields: ['value'] });
    expect(resultTree.children?.find((node) => node.id === 'temperature-result')?.children).toMatchObject([
      { id: 'fahrenheit-value', type: 'Value', props: { unit: '°F', value: 41 } },
    ]);
    for (const tree of [formulaTree, resultTree]) {
      expect(tree.id).toBe(controlsTree.id);
      expect(tree.children?.find((node) => node.id === 'n2')).toEqual({ ...slider, props: { ...slider?.props, value: 5 } });
    }
    expect(formula.bindings).toEqual(controls.bindings);
    expect(result.bindings).toEqual(controls.bindings);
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
  test('五类操作有各自的绑定，读数和语义属性来自派生输出', async () => {
    const program = readFixture(multiControlReplay[0]);
    const tree = await renderFixture(program);
    expect(tree.children?.filter((node) => program.bindings.some(({ nodeId }) => nodeId === node.id))
      .map(({ type }) => type)).toEqual(['Stepper', 'Input', 'Switch', 'Select', 'Button']);
    expect(program.bindings).toEqual([
      { nodeId: 'order-quantity', eventId: 'update_quantity', state: 'quantity' },
      { nodeId: 'order-note', eventId: 'update_note', state: 'note' },
      { nodeId: 'order-extras', eventId: 'update_extras', state: 'includeExtras' },
      { nodeId: 'order-plan', eventId: 'update_plan', state: 'plan' },
      { nodeId: 'order-reset', eventId: 'reset_quantity', state: 'quantity', value: 2 },
    ]);
    expect(program.outputs).toEqual(['total', 'noteText', 'noteColor', 'resetDisabled']);
    expect(program.sites).toEqual(expect.arrayContaining([
      { id: 'order-total', type: 'Value', fields: ['value'] },
      { id: 'order-reset', type: 'Button', fields: ['disabled'] },
      { id: 'order-summary', type: 'Text', fields: ['content', 'color'] },
    ]));
  });

  test('插入输入框前的同级说明，保留原节点并更换计算', async () => {
    const [first, second] = multiControlReplay.map(readFixture);
    const [firstTree, secondTree] = await Promise.all([first, second].map(renderFixture));
    const children = secondTree.children ?? [];
    const inputIndex = children.findIndex(({ id }) => id === 'order-note');
    expect(children[inputIndex - 1]?.id).toBe('order-note-help');
    expect(children.filter(({ id }) => id !== 'order-note-help')).toEqual(firstTree.children);
    expect(secondTree.id).toBe(firstTree.id);
    expect(second.bindings).toEqual(first.bindings);
    expect(second.source).not.toBe(first.source);
  });
});

describe('失败与恢复样本', () => {
  test.each([
    { input: runtimeFailureCases.wrongSchema, path: '$.schemaVersion' },
    { input: runtimeFailureCases.missingState, path: '$.sites[3].read' },
  ])('定位契约错误 $path', ({ input, path }) => {
    expect(validateProgram(input)).toMatchObject({ ok: false, error: { path } });
  });

  test('外部资源声明通过程序校验，隔离执行后的树校验拒绝它', async () => {
    const program = readFixture(runtimeFailureCases.externalAsset);
    const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
    try {
      expect(await runtime.apply(program)).toMatchObject({ status: 'rejected', diagnostic: {
        phase: 'tree', path: expect.stringMatching(/\.children\[1\]\.props\.asset$/),
      } });
    } finally {
      runtime.dispose();
    }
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
