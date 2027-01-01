import type { ProgramSnapshot } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from './controller';
import type { ExecutionEngine } from './engine';
import { evaluateOutputs } from './materialize';
import { getVerifiedWorkerEvaluator, WorkerEngine, type WorkerTransport } from './worker-engine';
import type { WorkerReply, WorkerRequest } from './worker-messages';

function fixtureEngine(reply: (request: WorkerRequest) => WorkerReply<unknown>) {
  let workers = 0;
  const engine = new WorkerEngine({ workerFactory() {
    workers++;
    const transport: WorkerTransport = {
      onmessage: null, onmessageerror: null, onerror: null,
      postMessage(message) {
        const data = reply(message);
        queueMicrotask(() => transport.onmessage?.(new MessageEvent('message', { data })));
      },
      terminate() {},
    };
    queueMicrotask(() => transport.onmessage?.(new MessageEvent('message', { data: { type: 'ready' } })));
    return transport;
  } });
  return { engine, workers: () => workers };
}

// 通用接口包装保持 Worker 校验，同时走优化前的宿主复核路径。
function reverified(worker: WorkerEngine): ExecutionEngine {
  return { evaluate: worker.evaluate.bind(worker), dispose: worker.dispose.bind(worker) };
}

function values(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: JSON.stringify(['items', [[0, `row-${index}`]]]), type: 'Value',
    props: { value: index === 0 ? -0 : index * count, tone: count === 10 ? 'accent' : 'unknown' },
  }));
}

function snapshot(count: number): ProgramSnapshot {
  return {
    schemaVersion: 2, answerId: 'worker-boundary', version: 1, states: { count }, source: 'return {};', outputs: [], collections: {},
    sites: [
      { id: 'root', type: 'Box', fields: [] },
      { id: 'count', type: 'Slider', fields: ['value'], read: 'count' },
      { id: 'list', type: 'List', fields: [] },
    ],
    bindings: [{ nodeId: 'count', eventId: 'e1', state: 'count' }],
    regions: [{ id: 'items', sites: [{ type: 'Value', fields: ['value', 'tone'] }] }],
  };
}

function tree(count: number, children = values(count)) {
  return { id: 'root', type: 'Box', props: {}, children: [
    { id: 'count', type: 'Slider', props: { label: '数量', value: count, min: 1, max: 100, disabled: false, onChange: 'e1' } },
    { id: 'list', type: 'List', props: { ordered: false }, children },
  ] };
}

function reply(request: WorkerRequest): WorkerReply<unknown> {
  const { id, state } = request;
  expect(request.outputs).toEqual(['$ui']);
  expect(request.collections).toEqual({ $ui: 'ui' });
  const count = state.count as number;
  if (count === 4) return { type: 'packed', id, json: '{"$ui":{"__proto__":true}}' };
  if (count === 6) return { type: 'error', id, code: 'limit' };
  if (count === 7) return { type: 'packed', id, json: JSON.stringify({ $ui: '字'.repeat(200_000) }) };
  const children = values(count);
  if (count === 5) children[1].id = children[0].id;
  return { type: 'result', id, values: { $ui: tree(count, children) } };
}

it('原生 Worker 的一次回包校验与通用复核结果一致，保留键、事务及恢复语义', async () => {
  const fast = fixtureEngine(reply);
  const original = fixtureEngine(reply);
  const program = snapshot(10);
  const controllers = [new RuntimeController(program.answerId, fast.engine, { recoverAppearance: true }),
    new RuntimeController(program.answerId, reverified(original.engine), { recoverAppearance: true })];
  const [first, second] = controllers;
  const change = (value: number) => controllers.map(controller => controller.dispatch({
    type: 'change', nodeId: 'count', eventId: 'e1', value,
  }, 1));
  const children = () => first.getSnapshot().tree?.children?.[1].children;
  try {
    expect(await Promise.all(controllers.map(controller => controller.apply(program)))).toEqual([
      { status: 'committed' }, { status: 'committed' },
    ]);
    expect(first.getSnapshot()).toStrictEqual(second.getSnapshot());
    const stableId = children()?.[0].id;
    expect(children()?.[0].props).toMatchObject({ value: -0, tone: 'accent' });
    for (const count of [100, 10]) {
      expect(await Promise.all(change(count))).toEqual([{ status: 'committed' }, { status: 'committed' }]);
      expect(first.getSnapshot()).toStrictEqual(second.getSnapshot());
      expect(children()).toHaveLength(count);
      expect(children()?.[0].id).toBe(stableId);
    }
    const active = first.getSnapshot();
    for (const [count, phase] of [[4, 'evaluation'], [5, 'tree'], [6, 'output'], [7, 'evaluation']] as const) {
      const [fastResult, originalResult] = await Promise.all(change(count));
      expect(fastResult).toStrictEqual(originalResult);
      expect(fastResult).toMatchObject({ status: 'rejected', diagnostic: { phase } });
      expect(first.getSnapshot()).toStrictEqual(second.getSnapshot());
      expect(first.getSnapshot().tree).toBe(active.tree);
      expect(first.getSnapshot().state).toBe(active.state);
      expect(first.getSnapshot().eventCount).toBe(active.eventCount);
    }
    expect(fast.workers()).toBe(2);
    expect(await Promise.all(change(11))).toEqual([{ status: 'committed' }, { status: 'committed' }]);
    expect(fast.workers()).toBe(3);
    expect(first.getSnapshot()).toStrictEqual(second.getSnapshot());
    expect(first.getSnapshot()).toMatchObject({ state: { count: 11 }, eventCount: 3, visualRecoveryCount: 11, diagnostic: null });
  } finally { controllers.forEach(controller => controller.dispose()); }
});

it('Worker 输出声明在传输层不可篡改，非原生求值继续复核', async () => {
  const tampering: boolean[] = [];
  const checked = fixtureEngine(message => {
    tampering.push(Reflect.set(message.outputs, 0, 'extra'), Reflect.set(message, 'outputs', ['extra']),
      Reflect.set(message.collections!, 'value', 'data'));
    return { type: 'result', id: message.id, values: { value: [{ invalid: true }] } };
  });
  class Substitute extends WorkerEngine {
    override async evaluate() { return { value: Infinity }; }
  }
  const substitute = new Substitute();
  const borrowed = { evaluate: checked.engine.evaluate, dispose() {} };
  try {
    expect(getVerifiedWorkerEvaluator(borrowed, borrowed.evaluate)).toBeUndefined();
    expect(getVerifiedWorkerEvaluator(substitute, substitute.evaluate)).toBeUndefined();
    expect(await evaluateOutputs(checked.engine, '', {}, ['value'], { value: 'number[]' })).toMatchObject({
      ok: false, phase: 'evaluation',
    });
    expect(tampering).toEqual([false, false, false]);
    expect(await evaluateOutputs(substitute, '', {}, ['value'])).toMatchObject({ ok: false, phase: 'output' });
    const native = checked.engine.evaluate;
    checked.engine.evaluate = substitute.evaluate;
    expect(getVerifiedWorkerEvaluator(checked.engine, checked.engine.evaluate)).toBeUndefined();
    expect(await evaluateOutputs(checked.engine, '', {}, ['value'])).toMatchObject({ ok: false, phase: 'output' });
    checked.engine.evaluate = native;
    expect(getVerifiedWorkerEvaluator(checked.engine, native)).toBeDefined();
  } finally {
    checked.engine.dispose();
    substitute.dispose();
  }
});

it('原生结果与迁移中的传输对象没有可变引用共享', async () => {
  const raw = { value: [{ cost: -0 }] };
  const { engine } = fixtureEngine(({ id }) => ({ type: 'result', id, values: raw }));
  try {
    const result = await evaluateOutputs(engine, '', {}, ['value'], { value: 'data' });
    raw.value[0].cost = 100;
    raw.value.push({ cost: 7 });
    expect(result).toMatchObject({ ok: true, outputs: { value: [{ cost: -0 }] } });
  } finally { engine.dispose(); }
});

// $env:IUI_BENCH_WORKER='1'; node_modules/.bin/vitest.cmd run packages/runtime/src/worker-boundary.test.ts
it.runIf(process.env.IUI_BENCH_WORKER === '1')('对照同一 packed 回包的主线程校验成本', async () => {
  for (const length of [10, 100, 240]) {
    const json = JSON.stringify({ $ui: tree(length) });
    const { engine } = fixtureEngine(({ id }) => ({ type: 'packed', id, json }));
    const choices = [reverified(engine), engine];
    async function run(target: ExecutionEngine, count: number): Promise<number> {
      const started = performance.now();
      for (let i = 0; i < count; i++) {
        const result = await evaluateOutputs(target, '', {}, ['$ui'], { $ui: 'ui' });
        if (!result.ok) throw Error('基准回包无效');
      }
      return (performance.now() - started) / count;
    }
    try {
      const expected = await evaluateOutputs(choices[0], '', {}, ['$ui'], { $ui: 'ui' });
      expect(await evaluateOutputs(choices[1], '', {}, ['$ui'], { $ui: 'ui' })).toStrictEqual(expected);
      const repeats = 90;
      const times: number[][] = [[], []];
      for (const target of choices) await run(target, 50);
      for (let round = 0; round < 7; round++) {
        // 交替测量顺序，避免某一路径始终在预热或竞争负载下运行。
        for (const index of round % 2 === 0 ? [0, 1] : [1, 0]) {
          times[index].push(await run(choices[index], repeats));
        }
      }
      const [beforeMs, afterMs] = times.map(time => time.sort((a, b) => a - b)[3]);
      process.stdout.write(`${JSON.stringify({ length, replyBytes: new TextEncoder().encode(json).length, beforeMs, afterMs })}\n`);
    } finally { engine.dispose(); }
  }
}, 60_000);
