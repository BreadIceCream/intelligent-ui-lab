import type { UIEvent, UINode } from '@iui/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { authorProgram } from '../../../fixtures/author-program';
import { multiControlReplay, temperatureReplay } from '../../../fixtures/runtime';
import { runtimeFailureCases, temperatureReplayPlans } from '../../../fixtures/runtime-authoring';
import { RuntimeController } from './controller';
import type { ExecutionEngine } from './engine';
import { createQuickJSEngine } from './quickjs';

const [order] = multiControlReplay;
const [v1, v2, v3, v4] = temperatureReplay;
const [, v2Plan, v3Plan] = temperatureReplayPlans;

const quantity = (value: number): UIEvent => ({ type: 'change', nodeId: 'order-quantity', eventId: 'update_quantity', value });
const note = (value: string): UIEvent => ({ type: 'input', nodeId: 'order-note', eventId: 'update_note', value });
const temp = (value: number): UIEvent => ({ type: 'change', nodeId: 'n2', eventId: 'event_1', value });
const reset: UIEvent = { type: 'click', nodeId: 'order-reset', eventId: 'reset_quantity' };

let quickjs: ExecutionEngine;
beforeAll(async () => { quickjs = await createQuickJSEngine(); });
afterAll(() => quickjs.dispose());

const evaluateProgram: ExecutionEngine['evaluate'] = (...args) => quickjs.evaluate(...args);

function withEngine(answerId: string, evaluate: ExecutionEngine['evaluate']) {
  const engine = { evaluate: vi.fn(evaluate), dispose: vi.fn() };
  return { controller: new RuntimeController(answerId, engine), engine };
}

function findNode(tree: UINode | null, nodeId: string): UINode | undefined {
  if (tree?.id === nodeId) return tree;
  for (const child of tree?.children ?? []) {
    const found = findNode(child, nodeId);
    if (found !== undefined) return found;
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('RuntimeController dispatch', () => {
  it('observes queued commits and refusals before the next write, even if the observer fails', async () => {
    const observed: unknown[] = [];
    const controller = new RuntimeController(v2.answerId, {
      evaluate: evaluateProgram, dispose() {},
    }, {
      onInteraction(event, version, result, snapshot, durationMs) {
        observed.push([event, version, result.status, snapshot.state.s1, snapshot.eventCount, durationMs >= 0]);
        if (observed.length === 1) throw new Error('日志不可用');
      },
    });
    try {
      await controller.apply(v2);
      const first = temp(30);
      const operations = [
        controller.dispatch(first, v2.version), controller.dispatch(temp(999), v2.version),
        controller.dispatch(temp(35), v2.version), controller.dispatch(temp(10), v1.version),
      ];
      if (first.type === 'change') first.value = 55;
      expect((await Promise.all(operations)).map(r => r.status)).toEqual(['committed', 'rejected', 'committed', 'ignored']);
      expect(observed).toEqual([
        [temp(30), v2.version, 'committed', 30, 1, true],
        [temp(999), v2.version, 'rejected', 30, 1, true],
        [temp(35), v2.version, 'committed', 35, 2, true],
      ]);
    } finally { controller.dispose(); }
  });

  it('applies all five event kinds in order and publishes derived values, style and event counters together', async () => {
    const { controller } = withEngine(order.answerId, evaluateProgram);
    await controller.apply(order);
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 0, lastEvent: null });

    const events: UIEvent[] = [
      quantity(3),
      note('周五收货'),
      { type: 'check', nodeId: 'order-extras', eventId: 'update_extras', value: true },
      { type: 'select', nodeId: 'order-plan', eventId: 'update_plan', value: '冷萃套装' },
      reset,
    ];
    const published: unknown[] = [];
    controller.subscribe(() => {
      const { version, stateRevision, eventCount, state, outputs, lastEvent, tree } = controller.getSnapshot();
      published.push([version, stateRevision, eventCount, state.quantity, outputs.total, lastEvent,
        findNode(tree, 'order-summary')?.props, findNode(tree, 'order-reset')?.props]);
    });
    expect((await Promise.all(events.map((event) => controller.dispatch(event, 1)))).map(({ status }) => status))
      .toEqual(['committed', 'committed', 'committed', 'committed', 'committed']);
    expect(published).toEqual([
      [1, 1, 1, 3, 144, events[0], expect.objectContaining({ color: 'secondary' }), expect.objectContaining({ disabled: false })],
      [1, 2, 2, 3, 144, events[1], expect.objectContaining({ content: '备注：周五收货', color: 'primary' }), expect.any(Object)],
      [1, 3, 3, 3, 180, events[2], expect.any(Object), expect.any(Object)],
      [1, 4, 4, 3, 198, events[3], expect.any(Object), expect.any(Object)],
      [1, 5, 5, 2, 132, reset, expect.any(Object), expect.objectContaining({ disabled: true })],
    ]);
    await controller.apply(multiControlReplay[1]);
    expect(controller.getSnapshot()).toMatchObject({
      version: 2, eventCount: 5, lastEvent: reset,
      state: { quantity: 2, note: '周五收货', includeExtras: true, plan: '冷萃套装' },
    });
  });

  it.each([
    { label: '缺少节点', input: { ...quantity(3), nodeId: 'gone' }, path: '$.event.nodeId' },
    { label: '事件标识不匹配', input: { ...quantity(3), eventId: 'other' }, path: '$.event.eventId' },
    { label: '错误种类', input: { ...note('备注'), type: 'select' }, path: '$.event.type' },
    { label: '错误载荷', input: { ...note('备注'), value: false }, path: '$.event.value' },
    { label: '非有限数字', input: quantity(Infinity), path: '$.event.value' },
    { label: '越界步进值', input: quantity(0), path: '$.event.value' },
    { label: '非整数步进值', input: quantity(2.5), path: '$.event.value' },
    {
      label: '未声明选项',
      input: { type: 'select', nodeId: 'order-plan', eventId: 'update_plan', value: '其他套装' },
      path: '$.event.value',
    },
    { label: '按钮带载荷', input: { ...reset, value: 9 }, path: '$.event.value' },
    { label: '按钮禁用', input: reset, path: '$.event.nodeId' },
  ])('rejects $label without starting a computation', async ({ input, path }) => {
    const { controller, engine } = withEngine(order.answerId, evaluateProgram);
    await controller.apply(order);
    const active = controller.getSnapshot();
    expect(await controller.dispatch(input as UIEvent, 1)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event', path } });
    expect(engine.evaluate).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().tree).toBe(active.tree);
    expect(controller.getSnapshot().state).toBe(active.state);
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 0, lastEvent: null, stateRevision: 0 });
  });

  it('rejects events with accessor-backed payloads before reading them or evaluating', async () => {
    const { controller, engine } = withEngine(order.answerId, evaluateProgram);
    await controller.apply(order);
    const getter = vi.fn(() => 3);
    const invalid = Object.defineProperty(quantity(3), 'value', { get: getter });

    expect(await controller.dispatch(invalid, 1)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'event', path: '$.event' },
    });
    expect(getter).not.toHaveBeenCalled();
    expect(engine.evaluate).toHaveBeenCalledTimes(1);
  });

  it('checks enabled state at execution time after earlier events in the queue', async () => {
    const { controller, engine } = withEngine(order.answerId, evaluateProgram);
    await controller.apply(order);
    await controller.dispatch(quantity(3), 1);
    const decrease = controller.dispatch(quantity(2), 1);
    const click = controller.dispatch(reset, 1);
    expect(await decrease).toEqual({ status: 'committed' });
    expect(await click).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event', nodeId: 'order-reset' } });
    expect(controller.getSnapshot()).toMatchObject({ state: { quantity: 2 }, eventCount: 2, lastEvent: quantity(2) });
    expect(engine.evaluate).toHaveBeenCalledTimes(3);
  });

  it('checks the explicit fractional slider step and the native default integer step', async () => {
    const defaultSlider = withEngine(v2.answerId, evaluateProgram).controller;
    await defaultSlider.apply(v2);
    expect(await defaultSlider.dispatch(temp(20.5), 2)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(await defaultSlider.dispatch(temp(21), 2)).toEqual({ status: 'committed' });

    const explicitSlider = withEngine(v2.answerId, evaluateProgram).controller;
    const stepProgram = authorProgram({
      ...v2Plan,
      root: {
        ...v2Plan.root,
        children: v2Plan.root.children.map((node) => node.id === 'n2' ? { ...node, props: { ...node.props, step: 0.1 } } : node),
      },
    });
    expect(await explicitSlider.apply(stepProgram)).toEqual({ status: 'committed' });
    expect(await explicitSlider.dispatch(temp(0.25), 2)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'event' } });
    expect(await explicitSlider.dispatch(temp(0.1 + 0.2), 2)).toEqual({ status: 'committed' });
  });

  it('ignores old bindings and snapshots and rejects a removed node even if given the current version', async () => {
    const { controller, engine } = withEngine(v2.answerId, evaluateProgram);
    await controller.apply(v2);
    await controller.dispatch(temp(30), 2);
    await controller.apply(v3);
    const active = controller.getSnapshot();

    expect(await controller.dispatch(temp(31), 2)).toEqual({ status: 'ignored' });
    expect(await controller.apply(v2)).toEqual({ status: 'ignored' });
    expect(await controller.apply(v3)).toEqual({ status: 'ignored' });
    expect(controller.getSnapshot()).toBe(active);
    expect(engine.evaluate).toHaveBeenCalledTimes(3);

    const rebound = authorProgram({
      ...v3Plan, version: 4,
      root: {
        ...v3Plan.root,
        children: v3Plan.root.children.map((node) => node.id === 'n2'
          ? { ...node, props: { ...node.props, onChange: 'replacement' } }
          : node),
      },
      bindings: [{ nodeId: 'n2', eventId: 'replacement', state: 's1' }],
    });
    await controller.apply(rebound);
    expect(await controller.dispatch(temp(35), 4)).toMatchObject({ status: 'rejected', diagnostic: { path: '$.event.eventId' } });
    expect(await controller.dispatch({ ...temp(35), eventId: 'replacement' }, 4)).toEqual({ status: 'committed' });
    await controller.apply({ ...v1, version: 5 });
    expect(await controller.dispatch(temp(40), 4)).toEqual({ status: 'ignored' });
    expect(await controller.dispatch(temp(40), 5)).toMatchObject({ status: 'rejected', diagnostic: { path: '$.event.nodeId' } });
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 2, lastEvent: { ...temp(35), eventId: 'replacement' } });
    controller.dispose();
    expect(await controller.dispatch(temp(31), 5)).toEqual({ status: 'ignored' });
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 0, lastEvent: null });
  });

  it('keeps rapid events in order and rebases an in-flight version on their latest values', async () => {
    const calculating = deferred();
    const release = deferred();
    const { controller } = withEngine(v2.answerId, async (source, state, outputs, collections) => {
      if (source === v4.source && state.s1 === 20) {
        calculating.resolve();
        await release.promise;
      }
      return evaluateProgram(source, state, outputs, collections);
    });
    await controller.apply(v2);
    const seen: unknown[] = [];
    controller.subscribe(() => {
      const { eventCount, state, version, outputs } = controller.getSnapshot();
      seen.push([version, eventCount, state.s1, outputs.fahrenheit]);
    });
    const candidate = controller.apply(v4);
    await calculating.promise;
    const transient = { type: 'change' as const, nodeId: 'n2', eventId: 'event_1', value: 30 };
    const writes = [controller.dispatch(transient, 2), controller.dispatch(temp(35), 2)];
    transient.value = 12;
    release.resolve();
    expect(await Promise.all([...writes, candidate])).toEqual(Array.from({ length: 3 }, () => ({ status: 'committed' })));
    expect(seen).toEqual([[2, 1, 30, undefined], [2, 2, 35, undefined], [4, 2, 35, 95]]);
    expect(controller.getSnapshot().lastEvent).toEqual(temp(35));
    expect(Object.isFrozen(controller.getSnapshot().lastEvent)).toBe(true);
  });

  it('rolls back a valid event that causes an illegal result and records only successful events', async () => {
    const { controller } = withEngine(v2.answerId, evaluateProgram);
    await controller.apply(runtimeFailureCases.eventResult);
    await controller.dispatch(temp(35), 3);
    const before = controller.getSnapshot();
    expect(await controller.dispatch(temp(40), 3)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'output', version: 3, nodeId: 'n2', stateId: 's1' },
    });
    expect(controller.getSnapshot().tree).toBe(before.tree);
    expect(controller.getSnapshot()).toMatchObject({ eventCount: 1, stateRevision: 1, state: { s1: 35 }, lastEvent: temp(35) });

    expect(await controller.dispatch(temp(30), 3)).toEqual({ status: 'committed' });
    expect(await controller.setState('s1', 25)).toEqual({ status: 'committed' });
    expect(controller.getSnapshot()).toMatchObject({
      eventCount: 2, stateRevision: 3, state: { s1: 25 }, lastEvent: temp(30), outputs: { fahrenheit: 77 }, diagnostic: null,
    });
  });

  it('rolls back a valid input when its computed semantic property fails tree validation', async () => {
    const { controller } = withEngine(order.answerId, async (...args) => {
      const values = await evaluateProgram(...args);
      if (args[1].note === '内部示例') {
        const summary = findNode(values.$ui as UINode, 'order-summary');
        if (summary?.type !== 'Text') throw Error('缺少订单摘要');
        Object.assign(summary.props, { color: 'unknown-color' });
      }
      return values;
    });
    await controller.apply(order);
    await controller.dispatch(note('周五'), 1);
    const active = controller.getSnapshot();
    expect(await controller.dispatch(note('内部示例'), 1)).toMatchObject({
      status: 'rejected', diagnostic: { phase: 'tree', nodeId: 'order-summary', stateId: 'note' },
    });
    expect(controller.getSnapshot().tree).toBe(active.tree);
    expect(controller.getSnapshot()).toMatchObject({ state: { note: '周五' }, eventCount: 1, lastEvent: note('周五') });
  });
});
