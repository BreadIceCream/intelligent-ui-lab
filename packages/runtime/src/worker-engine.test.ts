import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectionKind } from '@iui/protocol';
import { EngineError } from './engine';
import { WorkerEngine, type WorkerTransport } from './worker-engine';
import type { WorkerRequest } from './worker-messages';

class FakeWorker implements WorkerTransport {
  onmessage: WorkerTransport['onmessage'] = null;
  onerror: WorkerTransport['onerror'] = null;
  onmessageerror: WorkerTransport['onmessageerror'] = null;
  postMessage = vi.fn<(message: WorkerRequest) => void>();
  terminate = vi.fn();

  receive(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  result(id: number, cost: number): void {
    this.receive({ type: 'result', id, values: { cost } });
  }
}

function createHarness() {
  const workers: FakeWorker[] = [];
  const factory = vi.fn(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  const engine = new WorkerEngine({ workerFactory: factory, startupTimeoutMs: 100, requestTimeoutMs: 20 });
  return { engine, workers, factory };
}

const source = 'return { cost: state.count };';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('WorkerEngine', () => {
  it('starts on demand, excludes cold-start and queue time from each call, and sends state snapshots', async () => {
    const { engine, workers, factory } = createHarness();
    const state = { count: 3 };
    const outputs = ['cost'];
    expect(factory).not.toHaveBeenCalled();

    const first = engine.evaluate(source, state, outputs);
    const second = engine.evaluate(source, { count: 4 }, ['cost']);
    state.count = 999;
    outputs.push('unexpected');
    expect(factory).toHaveBeenCalledTimes(1);
    const [worker] = workers;
    await vi.advanceTimersByTimeAsync(90);
    expect(worker.postMessage).not.toHaveBeenCalled();

    worker.receive({ type: 'ready' });
    expect(worker.postMessage.mock.calls).toEqual([[{
      type: 'evaluate', id: 1, source, state: { count: 3 }, outputs: ['cost'],
    }]]);
    await vi.advanceTimersByTimeAsync(19);
    worker.result(1, 3);
    expect(await first).toEqual({ cost: 3 });
    expect(worker.postMessage.mock.calls[1][0]).toMatchObject({ id: 2, state: { count: 4 }, outputs: ['cost'] });
    await vi.advanceTimersByTimeAsync(19);
    worker.result(2, 4);
    expect(await second).toEqual({ cost: 4 });
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    engine.dispose();
  });

  it('rejects all waiting work on cold-start expiry and ignores stale ready messages during recreation', async () => {
    const { engine, workers } = createHarness();
    const first = expect(engine.evaluate(source, { count: 1 }, ['cost'])).rejects.toMatchObject({ code: 'startup' });
    const waiting = expect(engine.evaluate(source, { count: 2 }, ['cost'])).rejects.toMatchObject({ code: 'startup' });
    const stale = workers[0].onmessage;
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([first, waiting]);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
    expect(workers[0].postMessage).not.toHaveBeenCalled();

    const resumed = engine.evaluate(source, { count: 3 }, ['cost']);
    const nextWorker = workers[1];
    stale?.(new MessageEvent('message', { data: { type: 'ready' } }));
    expect(nextWorker.postMessage).not.toHaveBeenCalled();
    nextWorker.receive({ type: 'ready' });
    nextWorker.result(3, 3);
    expect(await resumed).toEqual({ cost: 3 });
    engine.dispose();
  });

  it('recreates after construction and initialization failures without leaking details', async () => {
    const worker = new FakeWorker();
    const replacement = new FakeWorker();
    const factory = vi.fn<() => WorkerTransport>();
    factory.mockImplementationOnce(() => { throw new Error('private constructor detail'); });
    factory.mockReturnValueOnce(worker).mockReturnValueOnce(replacement);
    const engine = new WorkerEngine({ workerFactory: factory });
    await expect(engine.evaluate(source, {}, ['cost'])).rejects.toEqual(new EngineError('startup'));

    const failed = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'startup' });
    worker.receive({ type: 'fault', code: 'startup' });
    await failed;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).not.toHaveBeenCalled();

    const pending = engine.evaluate(source, {}, ['cost']);
    replacement.receive({ type: 'ready' });
    replacement.result(3, 0);
    expect(await pending).toEqual({ cost: 0 });
    engine.dispose();
  });

  it('terminates on a call timeout and rejects queued work before recovering with a fresh generation', async () => {
    const { engine, workers, factory } = createHarness();
    const active = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'timeout' });
    const queued = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'timeout' });
    const oldWorker = workers[0];
    const stale = oldWorker.onmessage;
    oldWorker.receive({ type: 'ready' });
    await vi.advanceTimersByTimeAsync(20);
    await Promise.all([active, queued]);
    expect(oldWorker.postMessage).toHaveBeenCalledTimes(1);
    expect(oldWorker.terminate).toHaveBeenCalledTimes(1);
    expect(oldWorker.onmessage).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const resumed = engine.evaluate(source, {}, ['cost']);
    const newWorker = workers[1];
    expect(factory).toHaveBeenCalledTimes(2);
    newWorker.receive({ type: 'ready' });
    stale?.(new MessageEvent('message', { data: { type: 'result', id: 3, values: { cost: -1 } } }));
    newWorker.result(3, 9);
    expect(await resumed).toEqual({ cost: 9 });
    engine.dispose();
  });

  it('does not consume the same request twice when a duplicate arrives from the current worker', async () => {
    const { engine, workers } = createHarness();
    const first = engine.evaluate(source, {}, ['cost']);
    const second = engine.evaluate(source, {}, ['cost']);
    const worker = workers[0];
    worker.receive({ type: 'ready' });
    worker.result(1, 4);
    worker.result(1, 99);
    worker.result(2, 5);
    expect(await Promise.all([first, second])).toEqual([{ cost: 4 }, { cost: 5 }]);
    expect(worker.terminate).not.toHaveBeenCalled();
    engine.dispose();
  });

  it.each(['execution', 'memory', 'stack', 'output', 'limit'] as const)(
    'restores a sanitized %s error and continues serving queued requests', async (code) => {
      const { engine, workers, factory } = createHarness();
      const first = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code });
      const second = engine.evaluate(source, {}, ['cost']);
      const worker = workers[0];
      worker.receive({ type: 'ready' });
      worker.receive({ type: 'error', id: 1, code });
      await first;
      worker.result(2, 8);
      expect(await second).toEqual({ cost: 8 });
      expect(factory).toHaveBeenCalledTimes(1);
      expect(worker.terminate).not.toHaveBeenCalled();
      engine.dispose();
    },
  );

  it('retires the worker when the inner VM deadline arrives before the transport deadline', async () => {
    const { engine, workers } = createHarness();
    const pending = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'timeout' });
    const worker = workers[0];
    worker.receive({ type: 'ready' });
    worker.receive({ type: 'error', id: 1, code: 'timeout' });
    await pending;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    engine.dispose();
  });

  it.each([
    { type: 'result', id: 2, values: { cost: 3 } },
    { type: 'result', id: 1, values: { cost: Infinity } },
    { type: 'result', id: 1, values: { cost: 3, injected: true } },
    { type: 'error', id: 1, code: 'unrecognized' },
    { type: 'error', id: 1, code: 'execution', message: 'private error' },
    { type: 'ready' },
  ])('rejects unexpected messages ($type) and disconnects the affected worker', async (message) => {
    const { engine, workers } = createHarness();
    const active = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'worker' });
    workers[0].receive({ type: 'ready' });
    workers[0].receive(message);
    await active;
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    engine.dispose();
  });

  it('does not run accessor properties while validating a reply', async () => {
    const { engine, workers } = createHarness();
    const active = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'worker' });
    const readValue = vi.fn(() => 3);
    const values = Object.defineProperty({}, 'cost', { get: readValue, enumerable: true });
    workers[0].receive({ type: 'ready' });
    workers[0].receive({ type: 'result', id: 1, values });
    await active;
    expect(readValue).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('settles transport write and decode failures without forwarding their raw messages', async () => {
    const { engine, workers } = createHarness();
    const brokenWrite = expect(engine.evaluate(source, {}, ['cost'])).rejects.toEqual(new EngineError('worker'));
    workers[0].postMessage.mockImplementationOnce(() => { throw new Error('private write detail'); });
    workers[0].receive({ type: 'ready' });
    await brokenWrite;
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);

    const brokenDecode = expect(engine.evaluate(source, {}, ['cost'])).rejects.toEqual(new EngineError('worker'));
    workers[1].receive({ type: 'ready' });
    workers[1].onmessageerror?.(new MessageEvent('messageerror'));
    await brokenDecode;
    expect(workers[1].terminate).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it.each([false, true])('classifies a worker error without surfacing browser details (ready: %s)', async (ready) => {
    const { engine, workers } = createHarness();
    const pending = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({
      code: ready ? 'worker' : 'startup',
    });
    if (ready) workers[0].receive({ type: 'ready' });
    const error = new Event('error', { cancelable: true });
    workers[0].onerror?.(error as ErrorEvent);
    await pending;
    expect(error.defaultPrevented).toBe(true);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('validates outgoing data before creating a worker or reading accessors', async () => {
    const { engine, factory } = createHarness();
    const getter = vi.fn(() => 1);
    const state = Object.defineProperty({}, 'count', { get: getter, enumerable: true });
    await expect(engine.evaluate(source, state, ['cost'])).rejects.toMatchObject({ code: 'worker' });
    await expect(engine.evaluate(source, { count: Infinity }, ['cost'])).rejects.toMatchObject({ code: 'worker' });
    await expect(engine.evaluate(source, {}, ['cost', 'cost'])).rejects.toMatchObject({ code: 'worker' });
    const kinds = Object.defineProperty({}, 'cost', { get: getter, enumerable: true });
    await expect(engine.evaluate(source, {}, ['cost'], kinds)).rejects.toMatchObject({ code: 'worker' });
    await expect(engine.evaluate(source, {}, ['cost'], { other: 'number[]' })).rejects.toMatchObject({ code: 'worker' });
    await expect(engine.evaluate(source, {}, ['cost'], { cost: 'object' as CollectionKind })).rejects.toMatchObject({ code: 'worker' });
    expect(getter).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('captures collection permissions for each queued request and rechecks cloned values', async () => {
    const { engine, workers } = createHarness();
    const collections: Record<string, CollectionKind> = { cost: 'number[]', rows: 'string[][]' };
    const pending = engine.evaluate(source, {}, ['cost', 'rows'], collections);
    const [worker] = workers;
    collections.cost = 'string[]';
    delete collections.rows;
    worker.receive({ type: 'ready' });
    expect(worker.postMessage.mock.calls[0][0].collections).toEqual({ cost: 'number[]', rows: 'string[][]' });

    const raw = { cost: [5, -0], rows: [['细项']] };
    worker.receive({ type: 'result', id: 1, values: raw });
    raw.rows[0][0] = 'changed';
    expect(await pending).toEqual({ cost: [5, -0], rows: [['细项']] });
    expect(worker.terminate).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('发送结构化输入快照并复制授权结果中的嵌套值', async () => {
    const { engine, workers } = createHarness();
    const state = { rows: [{ cost: -0 }] };
    const pending = engine.evaluate(source, state, ['cost'], { cost: 'data' });
    const [worker] = workers;
    state.rows[0].cost = 77;
    worker.receive({ type: 'ready' });
    expect(worker.postMessage.mock.calls[0][0].state).toEqual({ rows: [{ cost: -0 }] });

    const reply = { cost: [{ total: -0 }] };
    worker.receive({ type: 'result', id: 1, values: reply });
    reply.cost[0].total = 77;
    expect(await pending).toEqual({ cost: [{ total: -0 }] });
    expect(worker.terminate).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('拒绝伪造回复中的嵌套属性访问器或保留字段', async () => {
    const { engine, workers } = createHarness();
    const getter = vi.fn(() => 1);
    const pending = expect(engine.evaluate(source, {}, ['cost'], { cost: 'data' })).rejects.toMatchObject({ code: 'worker' });
    const [worker] = workers;
    worker.receive({ type: 'ready' });
    worker.receive({
      type: 'result', id: 1, values: { cost: [Object.defineProperty({}, 'value', { get: getter, enumerable: true })] },
    });
    await pending;
    expect(getter).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    const next = expect(engine.evaluate(source, {}, ['cost'], { cost: 'data' })).rejects.toMatchObject({ code: 'worker' });
    workers[1].receive({ type: 'ready' });
    workers[1].receive({ type: 'result', id: 2, values: { cost: { ['__proto__']: true } } });
    await next;
    expect(workers[1].terminate).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it.each([
    { collections: undefined, cost: [1] },
    { collections: { cost: 'number[]' }, cost: [Infinity] },
    { collections: { cost: 'string[]' }, cost: [1] },
    { collections: { cost: 'string[]' }, cost: ['汉'.repeat(21850)] },
    { collections: { cost: 'string[][]' }, cost: [['one'], , ['three']] },
  ] as const)('rejects malformed or unauthorized collection replies (%#)', async ({ collections, cost }) => {
    const { engine, workers } = createHarness();
    const pending = expect(engine.evaluate(source, {}, ['cost'], collections)).rejects.toMatchObject({ code: 'worker' });
    const [worker] = workers;
    worker.receive({ type: 'ready' });
    worker.receive({ type: 'result', id: 1, values: { cost } });
    await pending;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it.each([false, true])('settles all waiting requests on disposal (ready: %s)', async (ready) => {
    const { engine, workers, factory } = createHarness();
    const active = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'disposed' });
    const queued = expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'disposed' });
    if (ready) workers[0].receive({ type: 'ready' });
    engine.dispose();
    engine.dispose();
    await Promise.all([active, queued]);
    expect(workers[0].terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await expect(engine.evaluate(source, {}, ['cost'])).rejects.toMatchObject({ code: 'disposed' });
    expect(factory).toHaveBeenCalledTimes(1);
  });
});
