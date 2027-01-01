import { readFileSync } from 'node:fs';
import { compileSource, SourceCompiler } from '../packages/compiler/src';
import { modelProtocols, type ModelProtocol, type UINode } from '../packages/protocol/src';
import { RuntimeController } from '../packages/runtime/src';
import { expect, it } from 'vitest';
import { buildInstructions } from '../apps/server/src/model/prompt';
import { createQuickJSEngine } from '../packages/runtime/src/quickjs';
import { splitSource } from './source';

async function exercise(protocol: ModelProtocol, example: string, check: (controller: RuntimeController) => Promise<void>) {
  const id = 'prompt-execution';
  const program = compileSource(example, id, protocol);
  const controller = new RuntimeController(id, await createQuickJSEngine());
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    await check(controller);
  } finally { controller.dispose(); }
}

function locate<T extends UINode['type']>(controller: RuntimeController, type: T) {
  function find(node: UINode): UINode | undefined {
    if (node.type === type) return node;
    for (const child of node.children ?? []) {
      const match = find(child);
      if (match) return match;
    }
  }
  const result = find(controller.getSnapshot().tree!);
  if (!result) throw new Error(`示例未渲染 ${type}`);
  return result as Extract<UINode, { type: T }>;
}

const tasks = [...readFileSync('docs/model-evaluation.md', 'utf8').matchAll(/^\| (\d\d) \| ([^|]+) \|/gmu)];

it.each(modelProtocols)('%s 真实传入指令的四个示例在 QuickJS 上可交互，未混入评测题', async protocol => {
  const prompt = buildInstructions(protocol);
  expect(tasks).toHaveLength(30);
  for (const [, , question] of tasks) expect(prompt).not.toContain(question.trim());
  const [, simple, chart, list, selection] = prompt.split(/\n\n(?:通用交互示例|集合派生示例|动态视图示例|选择与区间示例)\n/u);

  await exercise(protocol, simple, async controller => {
    const box = locate(controller, 'Checkbox');
    const toggle = () => locate(controller, 'Box').children?.[2]?.children?.[1]?.props;
    expect(toggle()).toMatchObject({ content: '已关闭' });
    await controller.dispatch({ type: 'check', value: true, nodeId: box.id, eventId: box.props.onChange }, 1);
    expect(toggle()).toMatchObject({ content: '已开启' });
    const reset = locate(controller, 'Button');
    await controller.dispatch({ type: 'click', nodeId: reset.id, eventId: reset.props.onClick }, 1);
    expect(toggle()).toMatchObject({ content: '已关闭' });
    expect(controller.getSnapshot().eventCount).toBe(2);
  });

  await exercise(protocol, chart, async controller => {
    const slider = locate(controller, 'Slider');
    await controller.dispatch({ type: 'change', value: 6, nodeId: slider.id, eventId: slider.props.onChange }, 1);
    expect(locate(controller, 'BarChart').props.values).toEqual([4, 6]);
    expect(locate(controller, 'Table').props.rows).toEqual([['基准', '4'], ['当前', '6']]);
  });

  await exercise(protocol, list, async controller => {
    const item = locate(controller, 'Input');
    await controller.dispatch({ type: 'input', value: '本地预览', nodeId: item.id, eventId: item.props.onChange }, 1);
    const preview = locate(controller, 'Checkbox');
    await controller.dispatch({ type: 'check', value: true, nodeId: preview.id, eventId: preview.props.onChange }, 1);
    expect(locate(controller, 'Text').props.content).toBe('本地预览');
    expect(locate(controller, 'Input').id).toBe(item.id);
    expect(controller.getSnapshot().eventCount).toBe(2);
  });

  await exercise(protocol, selection, async controller => {
    const marks = locate(controller, 'MultiSelect');
    const range = locate(controller, 'RangeSlider');
    const result = () => locate(controller, 'Value').props.value;
    expect(result()).toBe(4);
    expect(await controller.dispatch({
      type: 'multiSelect', value: ['a', 'b'], nodeId: marks.id, eventId: marks.props.onChange,
    }, 1)).toEqual({ status: 'committed' });
    expect(result()).toBe(8);
    expect(await controller.dispatch({
      type: 'range', value: [1, 9], nodeId: range.id, eventId: range.props.onChange,
    }, 1)).toEqual({ status: 'committed' });
    expect(result()).toBe(16);
    expect(controller.getSnapshot().eventCount).toBe(2);
  });
});

it.each(modelProtocols)('%s 集合派生示例可先操作滑块，后续分析沿用用户输入', async protocol => {
  const [, example] = /\n\n集合派生示例\n([\s\S]+?)\n\n动态视图示例\n/u.exec(buildInstructions(protocol)) ?? [];
  if (!example) throw new Error('未找到实际指令中的集合派生示例');

  const answerId = 'prompt-progressive-collection';
  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const controller = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    for (const chunk of splitSource(example, 'character')) {
      const { snapshot, diagnostic, diagnostics } = compiler.append(chunk);
      expect(diagnostic).toBeUndefined();
      expect(diagnostics).toBeUndefined();
      if (!snapshot) continue;
      expect(await controller.apply(snapshot)).toEqual({ status: 'committed' });
      if (controller.getSnapshot().tree?.children?.length) break;
    }

    const paused = controller.getSnapshot();
    const remaining = example.slice(compiler.source.length);
    expect(remaining.length).toBeGreaterThan(0);
    expect(paused.tree?.children?.map(node => node.type)).toEqual(['Slider']);
    expect(paused.state).toEqual({ n: 2 });
    const slider = locate(controller, 'Slider');
    expect(await controller.dispatch({ type: 'change', nodeId: slider.id, eventId: slider.props.onChange, value: 7 }, paused.version))
      .toEqual({ status: 'committed' });
    const edited = locate(controller, 'Slider');
    expect(edited).toMatchObject({ id: slider.id, props: { value: 7, onChange: slider.props.onChange } });

    const { snapshot: next, diagnostic, diagnostics } = compiler.append(remaining);
    expect(diagnostic).toBeUndefined();
    expect(diagnostics).toBeUndefined();
    expect(next).toBeDefined();
    expect(compiler.finish()).toEqual({});
    expect(await controller.apply(next)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { n: 7 }, eventCount: 1 });
    expect(locate(controller, 'Slider')).toBe(edited);
    expect(locate(controller, 'BarChart').props).toMatchObject({ labels: ['基准', '当前'], values: [4, 7] });
    expect(locate(controller, 'Table').props).toMatchObject({ columns: ['项目', '数量'], rows: [['基准', '4'], ['当前', '7']] });
  } finally { controller.dispose(); }
});
