import { expect, it } from 'vitest';
import { compileSource } from '../../compiler/src/index';
import { RuntimeController } from './controller';
import { createQuickJSEngine } from './quickjs';

const source = (body: string, view: string) => ['```js live', body, '```', view].join('\n');

it('updates control text without changing identity and validates visible labels on every commit', async () => {
  const program = compileSource(source('const [n, setN] = useState(0);',
    '<Button label={n === 0 ? "完成" : n === 1 ? "撤销" : ""} onClick={() => setN(n + 1)} />'), 'label', 'legacy');
  const runtime = new RuntimeController('label', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const { nodeId, eventId } = program.bindings[0];
    const click = { type: 'click', nodeId, eventId } as const;
    expect(await runtime.dispatch(click, 1)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[0]).toMatchObject({ id: nodeId, props: { label: '撤销', onClick: eventId } });
    expect(await runtime.dispatch(click, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree' } });
    expect(runtime.getSnapshot().state.n).toBe(1);
  } finally { runtime.dispose(); }
});

it('hides a chart with no rows, ignores invisible controls, and validates the branch when shown again', async () => {
  const program = compileSource(source([
    'const [count, setCount] = useState(1);',
    'const labels = count === 1 ? ["x"] : [];',
    'const series = count === 1 ? [2] : [];',
  ].join('\n'), [
    '<Slider label="数量" min={0} max={2} value={count} onChange={setCount} />',
    '<Show when={count > 0}><Show when={true}><BarChart label="数量" labels={labels} values={series} />',
    '<Button label="清空" onClick={() => setCount(0)} /></Show></Show>',
    '<Show when={count === 0}><Text>无匹配</Text></Show>',
  ].join('\n')), 'branch', 'legacy');
  const runtime = new RuntimeController('branch', await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const [slider, button] = program.bindings;
    const change = (value: number) => runtime.dispatch({ type: 'change', nodeId: slider.nodeId, eventId: slider.eventId, value }, 1);
    const click = { type: 'click', nodeId: button.nodeId, eventId: button.eventId } as const;
    expect(await change(0)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children?.[1].children).toEqual([]);
    expect(runtime.getSnapshot().tree?.children?.[2].children?.[0].props).toMatchObject({ content: '无匹配' });
    expect(await runtime.dispatch(click, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(await change(2)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree' } });
    expect(runtime.getSnapshot().state.count).toBe(0);
    expect(await change(1)).toEqual({ status: 'committed' });
    expect(await runtime.dispatch(click, 1)).toEqual({ status: 'committed' });
  } finally { runtime.dispose(); }
});

it('keeps resource addresses and event identities static', () => {
  expect(() => compileSource(source('const url = "https://example.com";',
    '<Link label="查看" href={url} />'), 'link', 'legacy')).toThrow(/不允许动态绑定/);
  expect(() => compileSource(source('const action = "anything";',
    '<Button label="确认" onClick={action} />'), 'action', 'legacy')).toThrow();
});
