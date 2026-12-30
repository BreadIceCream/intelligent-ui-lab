import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { parseCaptureArguments, createEvaluationMaterialCheck } from '../live/capture-config.mjs';
import { createRequestGuard } from '../live/request-guard.mjs';
import { cases, contextFor, order } from './plan.mjs';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path), { configFile: false })).module;
const discovery = await load('apps/server/src/model/discovery.ts');
const { ComponentLookups, componentTypes } = await load('packages/protocol/src/index.ts');
const sha = value => createHash('sha256').update(value).digest('hex');
const config = { model: 'test-model', reasoningEffort: 'max', repair: null };
const question = cases[0].question;
const clean = createEvaluationMaterialCheck(cases);

test('同题分散顺序，默认八个槽位，第三组显式选择。清单不使用独立验证或留出题', () => {
  const job = order();
  assert.equal(job.length, 8);
  assert.equal(order(true).length, 12);
  assert.equal(job[0].arm, 'full');
  assert.equal(job[2].arm, 'lookup');
  for (const item of cases) {
    assert.equal(item.holdout, false);
    assert.deepEqual(job.filter(row => row.id === item.id).map(row => row.arm).sort(), ['full', 'lookup']);
    assert.deepEqual(order(true).filter(row => row.id === item.id).map(row => row.arm).sort(), ['full', 'index', 'lookup']);
  }
});

test('真实 SDK 和回答处理器能够用相同 CFG 消费三种策略的离线响应', async t => {
  const { runAnswer } = await load('apps/server/src/model/answer.ts');
  const { createMockFetch } = await load('apps/server/src/model/mock.ts');
  const output = [];
  for (const arm of ['full', 'index', 'lookup']) {
    const meta = { calls: 0 };
    const messages = [];
    const treatment = contextFor(arm, discovery, componentTypes);
    const guard = createRequestGuard({ config, meta, protocol: 'cfg', question, discovery, treatment,
      lookups: new ComponentLookups(), containsEvaluationMaterial: clean, record() {}, now: () => 1,
      fetch: createMockFetch('temperature', 'cfg', 0) });
    const transport = t.mock.method(globalThis, 'fetch', guard.fetch);
    try {
      await runAnswer({ answerId: 'harness-synthetic', mode: 'live', model: config.model,
        protocol: 'cfg', reasoningEffort: 'max', question },
        { signal: new AbortController().signal, send: message => messages.push(message), end() {} }, 20_000,
        { resolveModelConfig: async () => ({ enabled: true, model: config.model, apiKey: 'synthetic' }),
          onUsage: (_, usage) => guard.onUsage(usage), onGenerationEnd: () => guard.onGenerationEnd() });
    } finally { transport.mock.restore(); }
    assert.equal(messages.at(-1).type, 'answer.complete');
    assert.ok(messages.some(({ type }) => type === 'program.snapshot'));
    assert.equal(meta.calls, 1);
    assert.equal(meta.generation[0].instructionsHash, sha(treatment.instructions));
    output.push(messages.filter(msg => msg.type === 'model.delta').map(msg => msg.delta).join(''));
  }
  assert.ok(output[0].length && output.every(value => value === output[0]));
});

test('对照采集固定 CFG 和登记的单题。选择不同模型时只覆盖对应开发参数', () => {
  const cli = (...args) => parseCaptureArguments(['--live', 'small-full', '--context', 'full', ...args], 4,
    () => ({ generation: { model: 'example', effort: 'low' }, repair: { model: 'other', effort: 'max' } }));
  const options = cli('G06R1');
  assert.equal(options.protocol, 'cfg');
  assert.equal(options.repairMode, false);
  assert.equal(options.arm, 'full');
  assert.equal(options.bound, true);
  assert.deepEqual(options.overrides, { model: 'example', effort: 'low' });
  for (const extra of [['--natural'], ['--baseline'], ['--workers', '3'], ['--protocol', 'json'],
    ['--suite', 'test'], ['--browser'], ['--repair-model', 'bad'], ['--assigned-slot']]) {
    assert.throws(() => cli(...extra, 'G06R1'));
  }
  assert.throws(() => cli());
  assert.throws(() => cli('G06R1', 'G07R1'));
  assert.throws(() => parseCaptureArguments(['--live', 'test', '--context', 'other', 'G06R1'], 2));
});

function probe(arm) {
  let sent;
  const meta = { calls: 0 };
  const treatment = contextFor(arm, discovery, componentTypes);
  const guard = createRequestGuard({ config, meta, protocol: 'cfg', question, discovery, treatment,
    lookups: new ComponentLookups(), containsEvaluationMaterial: clean, record() {}, now: () => 7,
    fetch: async (_, options) => { sent = JSON.parse(options.body); return new Response('ok'); } });
  const request = { input: question, model: 'test-model', instructions: discovery.buildGenerationInstructions('cfg'),
    store: false, stream: true, reasoning: { effort: 'max' }, ...discovery.generationFormat('cfg') };
  const send = (change = {}) => guard.fetch('https://api.openai.com/v1/responses',
    { method: 'POST', body: JSON.stringify({ ...request, ...change }) });
  return { guard, meta, send, treatment, request, read: () => sent };
}

test('相同模型、题干和 CFG。实发摘要覆盖完整目录、无工具索引和未改写的正式查询', async () => {
  const all = JSON.parse(discovery.lookupContent(componentTypes, 'cfg'));
  assert.deepEqual(all.contracts.map(row => row.component), [...componentTypes]);
  for (const arm of ['full', 'index', 'lookup']) {
    const { guard, meta, send, treatment, request, read } = probe(arm);
    await send();
    const body = read();
    assert.deepEqual(body, { ...request, instructions: treatment.instructions, ...treatment.format });
    assert.equal(clean(body.instructions), false);
    assert.equal(body.tools.some(tool => tool.name === discovery.lookupToolName), arm === 'lookup');
    assert.equal(body.instructions.includes(JSON.stringify(all)), arm === 'full');
    const [actual] = meta.generation;
    assert.equal(actual.instructionsHash, sha(body.instructions));
    assert.equal(actual.formatHash, sha(JSON.stringify(treatment.format)));
    assert.equal(actual.allowLookup, arm === 'lookup');
    if (arm === 'lookup') assert.deepEqual(body, request);
    else {
      assert.throws(() => guard.onLookup({ components: ['Slider'], elapsedMs: 1 }));
      await assert.rejects(send());
    }
    const altered = probe(arm);
    await assert.rejects(altered.send({ input: '另一个问题' }));
    assert.equal(altered.read(), undefined);
    await assert.rejects(probe(arm).send({ instructions: '旁路修改' }));
    await assert.rejects(probe(arm).send({ stream: false }));
  }
});
