import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { expect, it } from 'vitest';
import { compileSource } from '../../compiler/src/index';
import { RuntimeController } from './controller';
import { createQuickJSEngine } from './quickjs';

function source(script: string, view: string, protocol: ModelProtocol = 'legacy') {
  if (protocol === 'legacy') return ['```js live', script, '```', view].join('\n');
  if (protocol === 'cfg') return ['@@js', script, '@@end', '@@jsx', view, '@@end', ''].join('\n');
  return JSON.stringify({ blocks: [{ js: script }, { jsx: view }] });
}

const daysControl = '<Slider label="天数" min={1} max={7} value={days} onChange={setDays} disabled={disabled} />';

it('在保留输入和程序的提交中规范外观，并在合法重算后清除记录', async () => {
  const script = `
    const [days, setDays] = useState(7);
    const disabled = days === 5 ? "false" : false;
    const value = days === 4 ? Infinity : days;
    const tone = days === 7 ? "accent" : "private-tint";
    const badgeTone = days === 7 ? "success" : "private-badge-tint";
    const size = days === 7 ? "md" : "large";
    const emphasis = days === 7 ? true : "false";
    const icon = days === 3 ? "https://example.invalid/icon.svg" : "copy";
  `;
  const answer = 'appearance';
  const jsx = [daysControl,
    '<Value value={value} tone={tone} size={size} emphasis={emphasis} />',
    '<Badge content="状态" tone={badgeTone} />',
    '<Show when={days === 7}><Value value={days} tone={tone} /></Show>',
    '<CopyButton text="确认" icon={icon} />',
  ].join('\n');
  const program = compileSource(source(script, jsx), answer, 'legacy');
  const extended = { ...compileSource(source(script, jsx + '\n<Text>后续说明</Text>'), answer, 'legacy'), version: 2 };
  const controller = new RuntimeController(answer, await createQuickJSEngine(), { recoverAppearance: true });
  const change = (value: number, version: number) => {
    const { nodeId, eventId } = (version === 1 ? program : extended).bindings[0];
    return controller.dispatch({ type: 'change', nodeId, eventId, value }, version);
  };
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    expect(await change(6, 1)).toEqual({ status: 'committed' });
    const downgraded = controller.getSnapshot();
    const [, value, badge, hidden] = downgraded.tree!.children!;
    expect(value.props).toMatchObject({ value: 6, size: 'lg', emphasis: false });
    expect(value.props).not.toHaveProperty('tone');
    expect(badge.props).toMatchObject({ tone: 'neutral' });
    expect(hidden.children).toEqual([]);
    expect(downgraded).toMatchObject({
      eventCount: 1, state: { days: 6 }, outputs: { tone: 'private-tint', badgeTone: 'private-badge-tint', size: 'large' },
      program, diagnostic: null, visualRecoveryCount: 4,
    });
    expect(downgraded.visualRecoveries).toEqual([
      { nodeId: value.id, component: 'Value', prop: 'tone', code: 'visual.omit' },
      { nodeId: value.id, component: 'Value', prop: 'size', code: 'visual.alias' },
      { nodeId: value.id, component: 'Value', prop: 'emphasis', code: 'visual.literal' },
      { nodeId: badge.id, component: 'Badge', prop: 'tone', code: 'visual.omit' },
    ]);
    expect(Object.isFrozen(downgraded.visualRecoveries)).toBe(true);
    expect(Object.isFrozen(downgraded.visualRecoveries[0])).toBe(true);

    for (const [payload, phase] of [[5, 'tree'], [4, 'output'], [3, 'tree']] as const) {
      expect(await change(payload, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase } });
      const rejected = controller.getSnapshot();
      for (const field of ['tree', 'state', 'outputs', 'program', 'visualRecoveries', 'eventCount', 'lastEvent', 'stateRevision'] as const) {
        expect(rejected[field]).toBe(downgraded[field]);
      }
      expect(rejected.visualRecoveryCount).toBe(4);
    }

    expect(await controller.apply(extended)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({
      version: 2, state: { days: 6 }, eventCount: 1, visualRecoveryCount: 4, diagnostic: null,
    });
    expect(controller.getSnapshot().tree!.children!.at(-1)?.props).toMatchObject({ content: '后续说明' });
    expect(await change(7, 2)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({
      eventCount: 2, state: { days: 7 }, visualRecoveryCount: 0, visualRecoveries: [], diagnostic: null,
    });
    expect(controller.getSnapshot().tree!.children![1].props).toMatchObject({ value: 7, tone: 'accent', size: 'md' });
  } finally { controller.dispose(); }
});

it.each(modelProtocols)('%s 求值嵌套列表的外观、跳过隐藏分支并在告警中隐藏用户键', async protocol => {
  const script = `
    const [days, setDays] = useState(7);
    const [groups, setGroups] = useState([{ name: "private-group", items: ["private-entry"] }]);
    const disabled = false;
    const tone = days === 7 ? "accent" : days === 5 ? ["invalid"] : "private-tint";
  `;
  const jsx = `${daysControl}
<List>{groups.map(group => <Card key={group.name}>
      <List>{group.items.map(key => <Box key={key}>
        <Value value={days} tone={tone} />
        <Show when={days !== 6}><Value value={days} tone={tone} /></Show>
      </Box>)}</List>
</Card>)}</List>`;
  const answer = 'list-appearance';
  const program = compileSource(source(script, jsx, protocol), answer, protocol);
  const controller = new RuntimeController(answer, await createQuickJSEngine(), { recoverAppearance: true });
  const { nodeId, eventId } = program.bindings[0];
  const change = (value: number) => controller.dispatch({ type: 'change', nodeId, eventId, value }, 1);
  const items = () => controller.getSnapshot().tree?.children?.[1].children?.[0].children?.[0].children?.[0].children;
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    const itemId = items()?.[0].id;
    expect(items()?.[0].props).toMatchObject({ tone: 'accent' });
    expect(await change(6)).toEqual({ status: 'committed' });
    expect(items()?.[0]).toMatchObject({ id: itemId, props: { value: 6 } });
    expect(items()?.[0].props).not.toHaveProperty('tone');
    expect(items()?.[1].children).toEqual([]);
    const { visualRecoveryCount, visualRecoveries } = controller.getSnapshot();
    expect(visualRecoveryCount).toBe(1);
    expect(visualRecoveries).toEqual([{
      nodeId: '$.root.children[1].children[0].children[0].children[0].children[0]',
      component: 'Value', prop: 'tone', code: 'visual.omit',
    }]);
    expect(JSON.stringify(visualRecoveries)).not.toContain('private-');
    expect(await change(5)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree' } });
    expect(controller.getSnapshot().state.days).toBe(6);
    expect(controller.getSnapshot().visualRecoveries).toBe(visualRecoveries);
    expect(await change(7)).toEqual({ status: 'committed' });
    expect(items()?.[0]).toMatchObject({ id: itemId, props: { tone: 'accent' } });
    expect(items()?.[1].children?.[0].props).toMatchObject({ tone: 'accent' });
    expect(controller.getSnapshot()).toMatchObject({ visualRecoveryCount: 0, visualRecoveries: [] });
  } finally { controller.dispose(); }
});

it.each([false, true])('外观恢复为 %s 时按入口契约处理同一非法颜色', async recoverAppearance => {
  const script = `
    const [days, setDays] = useState(7);
    const disabled = false;
    const color = days === 7 ? "primary" : "unknown-color";
  `;
  const answer = 'appearance-policy';
  const program = compileSource(source(script, `${daysControl}\n<Text color={color}>状态</Text>`), answer, 'legacy');
  const controller = new RuntimeController(answer, await createQuickJSEngine(), recoverAppearance ? { recoverAppearance } : undefined);
  const { nodeId, eventId } = program.bindings[0];
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    const result = await controller.dispatch({ type: 'change', nodeId, eventId, value: 6 }, 1);
    const snapshot = controller.getSnapshot();
    const text = snapshot.tree!.children![1];
    if (recoverAppearance) {
      expect(result).toEqual({ status: 'committed' });
      expect(snapshot).toMatchObject({
        state: { days: 6 }, visualRecoveryCount: 1,
        visualRecoveries: [{ nodeId: text.id, component: 'Text', prop: 'color', code: 'visual.omit' }],
      });
      expect(text.props).not.toHaveProperty('color');
    } else {
      expect(result).toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree', nodeId: text.id } });
      expect(snapshot).toMatchObject({ state: { days: 7 }, visualRecoveryCount: 0, visualRecoveries: [] });
      expect(text.props).toHaveProperty('color', 'primary');
    }
  } finally { controller.dispose(); }
});

it('告警上限不截断后续恢复和校验，输出超预算仍拒绝', async () => {
  const script = `
    const [days, setDays] = useState(7);
    const disabled = false;
    const tone = days === 7 ? "accent" : days === 4 ? "x".repeat(70_000) : "private-tint";
    const lastValue = days === 5 ? "invalid" : days;
  `;
  const jsx = [daysControl, ...Array(69).fill('<Value value={days} tone={tone} />'),
    '<Value value={lastValue} tone={tone} />'].join('\n');
  const answer = 'appearance-budget';
  const program = compileSource(source(script, jsx), answer, 'legacy');
  const controller = new RuntimeController(answer, await createQuickJSEngine(), { recoverAppearance: true });
  const { nodeId, eventId } = program.bindings[0];
  const change = (value: number) => controller.dispatch({ type: 'change', nodeId, eventId, value }, 1);
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    expect(await change(6)).toEqual({ status: 'committed' });
    const committed = controller.getSnapshot();
    expect(committed.visualRecoveryCount).toBe(70);
    expect(committed.visualRecoveries).toHaveLength(64);
    expect(committed.tree!.children!.at(-1)?.props).toMatchObject({ value: 6 });
    expect(committed.tree!.children!.at(-1)?.props).not.toHaveProperty('tone');
    for (const [payload, phase] of [[5, 'tree'], [4, 'output']] as const) {
      expect(await change(payload)).toMatchObject({ status: 'rejected', diagnostic: { phase } });
      expect(controller.getSnapshot().tree).toBe(committed.tree);
      expect(controller.getSnapshot().visualRecoveries).toBe(committed.visualRecoveries);
      expect(controller.getSnapshot()).toMatchObject({ eventCount: 1, state: { days: 6 }, visualRecoveryCount: 70 });
    }
  } finally { controller.dispose(); }
});
