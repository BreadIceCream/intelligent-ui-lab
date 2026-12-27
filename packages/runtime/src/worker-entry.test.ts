import { expect, it, vi } from 'vitest';
import { WorkerEngine, type WorkerTransport } from './worker-engine';

it('通过真实 Worker 入口和 QuickJS 往返集合与结构化数据，并在拒绝非法结果后继续执行', async () => {
  const workerScope = globalThis as unknown as Pick<WorkerTransport, 'onmessage'>;
  const transport: WorkerTransport = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message) {
      workerScope.onmessage?.(new MessageEvent('message', { data: structuredClone(message) }));
    },
    terminate: vi.fn(),
  };
  vi.stubGlobal('onmessage', null);
  vi.stubGlobal('onmessageerror', null);
  vi.stubGlobal('postMessage', (reply: unknown) => {
    const data = structuredClone(reply);
    queueMicrotask(() => transport.onmessage?.(new MessageEvent('message', { data })));
  });
  const engine = new WorkerEngine({ workerFactory: () => transport });
  try {
    const initial = engine.evaluate(`
      const labels = ['一', '二'];
      const values = [state.count, state.count * 2];
      return { labels, values, rows: labels.map((label, index) => [label, String(values[index])]) };
    `, { count: 4 }, ['labels', 'values', 'rows'], { labels: 'string[]', values: 'number[]', rows: 'string[][]' });
    await import('./worker-entry');
    await expect(initial).resolves.toEqual({ labels: ['一', '二'], values: [4, 8], rows: [['一', '4'], ['二', '8']] });
    await expect(engine.evaluate(
      'return { x: state.rows.map(row => ({ ...row, total: row.count * 2 })) };',
      { rows: [{ name: '第一行', count: -0 }] }, ['x'], { x: 'data' },
    )).resolves.toEqual({ x: [{ name: '第一行', count: -0, total: -0 }] });
    const target = JSON.stringify(['dynamic-view', 'member-1']);
    await expect(engine.evaluate(
      'return { x: JSON.parse(state.$target)[1] + ":" + state.$event };',
      { $target: target, $event: '新名称' }, ['x'],
    )).resolves.toEqual({ x: 'member-1:新名称' });
    await expect(engine.evaluate('return { x: [3] };', {}, ['x'])).rejects.toMatchObject({ code: 'output' });
    await expect(engine.evaluate('return { x: [["汉".repeat(21850)]] };', {}, ['x'], { x: 'string[][]' }))
      .rejects.toMatchObject({ code: 'limit' });
    await expect(engine.evaluate('return { x: 3 };', {}, ['x'])).resolves.toEqual({ x: 3 });
    expect(transport.terminate).not.toHaveBeenCalled();
  } finally {
    engine.dispose();
    vi.unstubAllGlobals();
  }
});
