import { readFileSync } from 'node:fs';
import { compileSource } from '../packages/compiler/src';
import type { UINode } from '../packages/protocol/src';
import { RuntimeController } from '../packages/runtime/src';
import { createQuickJSEngine } from '../packages/runtime/src/quickjs';
import { expect, it } from 'vitest';
import fixture from './coffee-festival.json';

it('保持咖啡节预编译快照与独立 CFG 源一致', async () => {
  const source = readFileSync(new URL('./coffee-festival.cfg', import.meta.url), 'utf8').replaceAll('\r', '');
  const program = compileSource(source, 'coffee-festival', 'cfg');
  await expect(JSON.stringify(program)).toMatchFileSnapshot('./coffee-festival.json');
});

function flatten(node: UINode): UINode[] {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

it('活动模式、重点场次、值班排期、进度和复制内容使用同一份当前设置', async () => {
  const runtime = new RuntimeController(fixture.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(fixture)).toEqual({ status: 'committed' });
    const nodes = () => flatten(runtime.getSnapshot().tree!);
    const copies = () => nodes().filter(node => node.type === 'CopyButton').map(node => node.props.text);
    async function choose(label: string, value: string) {
      const input = nodes().find(n => (n.type === 'SegmentedControl' || n.type === 'Tabs' || n.type === 'Select') && n.props.label === label);
      if (!input || !('onChange' in input.props) || !input.props.onChange) throw new Error(`缺少选项控件 ${label}`);
      expect(await runtime.dispatch({ type: 'select', nodeId: input.id, eventId: input.props.onChange, value },
        runtime.getSnapshot().version)).toEqual({ status: 'committed' });
    }

    await choose('活动模式', '工作坊');
    expect(runtime.getSnapshot().state.hours).toEqual([11, 17]);
    expect(copies()[0]).toContain('重点场次：手冲入门');
    await choose('重点场次', '次场');
    await runtime.setState('hours', [12, 18]);
    await runtime.setState('supplies', true);
    expect(copies()[0]).toContain('重点场次：风味品鉴');
    expect(copies()[1]).toContain('开放：12:00–18:00');
    expect(nodes().some(n => n.type === 'Text' && n.props.content === '15:00 风味品鉴')).toBe(true);
    expect(nodes().some(n => n.type === 'Progress' && n.props.label === '筹备进度 2/3' && n.props.value === 67)).toBe(true);
    await choose('运营工作区', '音乐夜');
    expect(runtime.getSnapshot().state).toMatchObject({ mode: '音乐夜', hours: [18, 22], supplies: true });
    expect(copies()[0]).toContain('重点场次：星空合奏');
    expect(copies()[1]).toContain('开放：18:00–22:00');
  } finally {
    runtime.dispose();
  }
});

it('在隔离运行时核对报名、票价、图表、日期和复制内容', async () => {
  const runtime = new RuntimeController(fixture.answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(fixture)).toEqual({ status: 'committed' });
    const { state, outputs } = runtime.getSnapshot();
    expect(state).toMatchObject({ attendance: 68, ticket: '体验票', budget: 3200, date: '2026-06-21', mode: '市集' });
    expect(outputs).toMatchObject({ expectedSales: 2584, budgetRatio: 81 });

    async function click(label: string) {
      const { version, tree } = runtime.getSnapshot();
      const button = tree && flatten(tree).find(node => node.type === 'Button' && node.props.label === label);
      if (button?.type !== 'Button' || !button.props.onClick) throw new Error(`未找到可操作的按钮 ${label}`);
      expect(await runtime.dispatch({ type: 'click', nodeId: button.id, eventId: button.props.onClick }, version))
        .toEqual({ status: 'committed' });
    }

    await click('增加 5 位报名');
    expect(runtime.getSnapshot().state.attendance).toBe(73);
    expect(runtime.getSnapshot().outputs).toMatchObject({ expectedSales: 2774, budgetRatio: 87, trendValues: [42, 68, 73, 61] });
    expect(await runtime.setState('attendance', 98)).toEqual({ status: 'committed' });
    await click('增加 5 位报名');
    expect(runtime.getSnapshot().state.attendance).toBe(100);

    for (const [key, value] of [
      ['ticket', '深度票'], ['date', '2026-06-22'], ['mode', '工作坊'], ['budget', 4000], ['supplies', true], ['preview', false],
    ] as const) expect(await runtime.setState(key, value)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().outputs).toMatchObject({ expectedSales: 6800, budgetRatio: 170, budgetProgress: 100 });

    await click('重置报名');
    const reset = runtime.getSnapshot();
    expect(reset.state).toMatchObject({ attendance: 68, ticket: '深度票', date: '2026-06-22', mode: '工作坊', budget: 4000, supplies: true, preview: false });
    expect(reset.outputs).toMatchObject({ expectedSales: 4624, budgetRatio: 116 });
    const copies = flatten(reset.tree!).filter(node => node.type === 'CopyButton');
    expect(copies).toMatchObject([
      { props: { label: '复制活动摘要', text: expect.stringContaining('日期：2026-06-22｜活动方式：工作坊｜报名：68/100 人｜票种：深度票（68 元/人）｜预计收入：4624 元') } },
      { props: { label: '复制筹备清单', text: expect.stringContaining('物资（完成）：磨豆机、手冲壶、滤杯') } },
    ]);
    expect(await runtime.setState('ticket', '亲子票')).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().outputs.expectedSales).toBe(3264);
  } finally {
    runtime.dispose();
  }
});
