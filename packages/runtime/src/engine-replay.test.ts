import { expect, it } from 'vitest';
import { failureReplay, multiControlReplay, runtimeFailureCases, temperatureReplay } from '../../../fixtures/runtime';
import { RuntimeController } from './controller';
import { createQuickJSEngine } from './quickjs';

it('用真实 QuickJS 执行变更和点击动作，保留标量绑定兼容性', async () => {
  const original = temperatureReplay[3];
  const program = {
    ...original,
    states: { s1: 20, count: 0 },
    root: { ...original.root, children: [
      ...original.root.children,
      { id: 'reset', type: 'Button', props: { label: '重置', onClick: 'reset_temperature' } },
    ] },
    bindings: [
      {
        nodeId: 'n2', eventId: 'event_1', state: 's1', action: {
          source: 'return { s1: state.$event === 40 ? 101 : state.$event + state.count, count: state.count + 1 };',
          writes: ['s1', 'count'],
        },
      },
      {
        nodeId: 'reset', eventId: 'reset_temperature', state: 's1', action: {
          source: 'return { s1: Object.hasOwn(state, "$event") ? 99 : 20, count: 0 };', writes: ['s1', 'count'],
        },
      },
    ],
  };
  const controller = new RuntimeController(original.answerId, await createQuickJSEngine());
  const change = (value: number, version = original.version) => controller.dispatch({
    type: 'change', nodeId: 'n2', eventId: 'event_1', value,
  }, version);
  try {
    expect(await controller.apply(program)).toEqual({ status: 'committed' });
    const publications: number[] = [];
    controller.subscribe(() => publications.push(controller.getSnapshot().eventCount));
    expect(await change(30)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { s1: 30, count: 1 }, outputs: { fahrenheit: 86 } });
    expect(publications).toEqual([1]);

    const before = controller.getSnapshot();
    expect(await change(40)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'tree' } });
    expect(controller.getSnapshot().tree).toBe(before.tree);
    expect(controller.getSnapshot().state).toBe(before.state);
    expect(await change(35)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { s1: 36, count: 2 }, eventCount: 2, diagnostic: null });

    expect(await controller.dispatch({ type: 'click', nodeId: 'reset', eventId: 'reset_temperature' }, 4)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { s1: 20, count: 0 }, outputs: { fahrenheit: 68 }, eventCount: 3 });
    expect(controller.getSnapshot().state).not.toHaveProperty('$event');

    expect(await controller.apply({ ...original, version: 5 })).toEqual({ status: 'committed' });
    expect(await change(25, 5)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({ state: { s1: 25 }, outputs: { fahrenheit: 77 }, eventCount: 4 });
  } finally {
    controller.dispose();
  }
});

it('真实事件使结果非法时回滚数值，后续输入仍可提交', async () => {
  const program = runtimeFailureCases.eventResult;
  const controller = new RuntimeController(program.answerId, await createQuickJSEngine());
  const change = (value: number) => controller.dispatch({
    type: 'change', nodeId: 'n2', eventId: 'event_1', value,
  }, program.version);
  try {
    await controller.apply(program);
    expect((await change(30)).status).toBe('committed');
    const previous = controller.getSnapshot();
    expect((await change(40)).status).toBe('rejected');
    const failed = controller.getSnapshot();
    expect(failed.tree).toBe(previous.tree);
    expect(failed).toMatchObject({
      state: { s1: 30 }, outputs: { fahrenheit: 86 }, eventCount: 1, lastEvent: { value: 30 },
      diagnostic: { phase: 'output', nodeId: 'n2', stateId: 's1' },
    });
    await change(35);
    expect(controller.getSnapshot()).toMatchObject({
      state: { s1: 35 }, outputs: { fahrenheit: 95 }, eventCount: 2, diagnostic: null,
    });
  } finally {
    controller.dispose();
  }
});

it('用真实的 JavaScript 函数、数组和条件切换计算规则，保留用户输入', async () => {
  const [original, discounted] = multiControlReplay;
  const controller = new RuntimeController(original.answerId, await createQuickJSEngine());
  try {
    expect((await controller.apply(original)).status).toBe('committed');
    expect(controller.getSnapshot().outputs).toMatchObject({ total: 96, resetDisabled: true });
    await controller.setState('quantity', 3);
    await controller.setState('note', '星期五');
    await controller.setState('includeExtras', true);
    await controller.setState('plan', '冷萃套装');
    expect(controller.getSnapshot().outputs).toMatchObject({ total: 198, resetDisabled: false });
    await controller.apply(discounted);
    expect(controller.getSnapshot().outputs).toMatchObject({ total: 189, noteColor: 'primary', noteText: '备注：星期五' });
  } finally {
    controller.dispose();
  }
});

it('将引擎故障限制在候选内并保留最后一次有效状态', async () => {
  const { initial, recovered } = failureReplay;
  const controller = new RuntimeController(initial.answerId, await createQuickJSEngine());
  try {
    await controller.apply(initial);
    await controller.setState('s1', 30);
    const previous = controller.getSnapshot();
    for (const key of ['throws', 'promise', 'nonFinite', 'missingOutput', 'extraOutput',
      'invalidTree', 'hostAccess', 'executionLimit'] as const) {
      const result = await controller.apply(runtimeFailureCases[key]);
      expect(result.status, key).toBe('rejected');
      const current = controller.getSnapshot();
      expect(current.program).toBe(previous.program);
      expect(current.tree).toBe(previous.tree);
      expect(current.state).toBe(previous.state);
      expect(current.diagnostic).toMatchObject({ answerId: initial.answerId, version: 3 });
      expect(current.diagnostic?.message).not.toContain('示例计算失败');
    }
    expect(controller.getSnapshot().diagnostic?.message).toContain('超时');
    await controller.setState('s1', 35);
    await controller.apply(recovered);
    expect(controller.getSnapshot()).toMatchObject({
      version: 3, diagnostic: null, state: { s1: 35, showDetails: false }, outputs: { fahrenheit: 95 },
    });
  } finally {
    controller.dispose();
  }
});
