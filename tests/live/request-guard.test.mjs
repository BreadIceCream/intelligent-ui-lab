import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequestGuard } from './request-guard.mjs';
import { generationRounds, requireCaptureSuccess } from './evidence.mjs';

const OpenAI = createRequire(new URL('../../apps/server/package.json', import.meta.url))('openai');
const endpoint = 'https://api.openai.com/v1/responses';
const question = '合成测试问题';
const marker = 'synthetic-private-marker';
const catalog = ['Text', 'Box', 'Slider', 'Progress', 'Button'];
const discovery = {
  lookupToolName: 'get_component_docs',
  parseLookup: input => JSON.parse(input).targets,
  lookupContent: (names, protocol, known) => JSON.stringify({ protocol, newNames: names.filter(name => !known.has(name)) }),
  generationFormat: (_protocol, open) => open ? { tools: [{ type: 'function', name: 'get_component_docs' }], parallel_tool_calls: false } : {},
  buildGenerationInstructions: (_protocol, open) => open ? '合成索引' : '继续生成',
};

class MockLookups {
  known = new Set();
  available = true;

  add(components) {
    if (!this.available || !components.length || new Set(components).size !== components.length ||
        components.some(name => !catalog.includes(name))) return false;
    const hasNew = components.some(name => !this.known.has(name));
    components.forEach(name => this.known.add(name));
    this.available = hasNew && this.known.size < catalog.length;
    return true;
  }
}

function fixture(repairOptions = {}, repairOutput = () => [{ type: 'message', content: [{ type: 'output_text', text: marker }] }]) {
  const config = { model: 'gpt-6-luna', reasoningEffort: 'max', maxOutputTokens: 6000,
    repair: { model: 'repair', reasoningEffort: 'low', maxOutputTokens: null, maxRequests: 1, maxTargets: 3, ...repairOptions } };
  const meta = { calls: 0, mode: '--live', submissions: 1, usage: null, repair: { calls: 0, requests: [] } };
  const log = [];
  const inputs = [];
  let clock = 0;
  const guard = createRequestGuard({ config, meta, protocol: 'legacy', question, discovery,
    lookups: new MockLookups(), containsEvaluationMaterial: value => value.includes(question), now: () => clock += 10, apiKey: marker,
    record: (kind, data) => log.push({ kind, data }), fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      inputs.push(body);
      if (!body.stream) return Response.json({ status: 'completed', usage: { input_tokens: 7, output_tokens: 3,
        extra: marker }, output: repairOutput() });
      return new Response('data: {"type":"response.completed"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
    } });
  const sdk = new OpenAI({ apiKey: marker, fetch: guard.fetch, maxRetries: 0 });
  const request = (open = true, input = question) => ({ model: config.model, stream: true, input,
    instructions: discovery.buildGenerationInstructions('legacy', open), store: false,
    ...discovery.generationFormat('legacy', open), reasoning: { effort: 'max' }, max_output_tokens: 6000 });
  const forward = value => guard.fetch(endpoint, { method: 'POST', body: JSON.stringify(value) });
  async function send(value) {
    const stream = await sdk.responses.create(value);
    for await (const event of stream) assert.equal(event.type, 'response.completed');
  }
  const repair = () => ({ model: 'repair', stream: false, input: JSON.stringify({ question, targets: [{ id: 'private-target', source: marker }] }),
    instructions: '合成局部修复', store: false, text: { format: { name: 'ui_repairs', type: 'json_schema', strict: true, schema: {} } },
    reasoning: { effort: 'low' } });
  return { guard, log, inputs, meta, request, forward, send, repair };
}

function lookupItems(components, prior, index) {
  const call = { type: 'function_call', id: `${marker}-function-${index}`, call_id: `${marker}-call-${index}`,
    name: discovery.lookupToolName, arguments: JSON.stringify({ targets: components }) };
  // SDK 允许推理项和函数调用按真实输出位置排列。
  return [call, { type: 'reasoning', id: `${marker}-reasoning-${index}`, encrypted_content: marker, summary: [] },
    { type: 'function_call_output', call_id: call.call_id, output: discovery.lookupContent(components, 'legacy', prior) }];
}

test('假的 SDK 传输模拟多轮同题查阅、重复收束、缺失用量和独立局部修复', async () => {
  const { guard, log, inputs, meta, request, forward, send, repair } = fixture();
  const names = [['Text'], ['Box'], ['Slider'], ['Progress'], ['Text']];
  const known = new Set();
  const transcript = [{ role: 'user', content: question }];
  for (const [index, components] of names.entries()) {
    await send(request(true, index ? transcript : question));
    guard.onLookup({ components, elapsedMs: 5, ...(index !== 1 && { usage: { inputTokens: 12, outputTokens: 3 } }) });
    transcript.push(...lookupItems(components, known, index));
    components.forEach(name => known.add(name));
  }
  await send(request(false, transcript));
  guard.onGenerationEnd();
  await forward(repair());
  Object.assign(meta, { end: 'answer.complete', upstreamDoneMs: 80 });
  assert.doesNotThrow(() => requireCaptureSuccess(meta));
  assert.deepEqual(generationRounds(meta).map(({ phase }) => phase), ['lookup', 'lookup', 'lookup', 'lookup', 'lookup', 'answer']);
  assert.equal(meta.generation[1].usage, null);
  assert.equal(meta.usage, null);
  assert.deepEqual(meta.repair.requests[0].usage, { input_tokens: 7, output_tokens: 3 });
  assert.ok(meta.repair.requests[0].elapsedMs > 0);
  assert.equal(inputs.length, 7);
  assert.ok(inputs.slice(0, 6).every(input => input.model === 'gpt-6-luna' && input.reasoning.effort === 'max'));
  assert.doesNotMatch(JSON.stringify({ log, meta }), new RegExp(marker + '|private-target'));
  await assert.rejects(forward(repair()));
  assert.equal(inputs.length, 7);
});

test('主生成护栏拒绝更换模型、错误工具结果、篡改续传配置和取消后的发送', async () => {
  for (const reject of [
    ({ forward, request }) => forward({ ...request(), model: 'other' }),
    ({ forward, request }) => forward({ ...request(), previous_response_id: marker }),
    ({ guard, request }) => guard.fetch(endpoint, { method: 'POST', body: JSON.stringify(request()), signal: AbortSignal.abort() }),
  ]) {
    const fresh = fixture();
    await assert.rejects(reject(fresh));
    await assert.rejects(fresh.forward(fresh.request()));
    assert.equal(fresh.inputs.length, 0);
  }
  const transcript = [{ role: 'user', content: question }, ...lookupItems(['Text'], new Set(), 0)];
  const valid = fixture().request(true, transcript);
  for (const invalid of [
    { ...valid, input: transcript.slice(1) },
    { ...valid, input: [...transcript.slice(0, -1), { ...transcript.at(-1), output: marker }] },
    fixture().request(false, transcript),
    { ...valid, reasoning: { effort: 'low' } },
  ]) {
    const { guard, inputs, request, forward, meta } = fixture();
    await forward(request());
    guard.onLookup({ components: ['Text'], elapsedMs: 10 });
    await assert.rejects(forward(invalid));
    assert.equal(inputs.length, 1);
    assert.equal(meta.requestRejected, true);
  }
});

test('没有配置修复请求上限时兜底一次，设定上限仍允许独立修复批次', async () => {
  const { request, repair, forward, meta } = fixture({ maxRequests: undefined });
  await forward(request());
  await forward(repair());
  await assert.rejects(forward(repair()));
  assert.equal(meta.repair.calls, 1);
  const configured = fixture({ maxRequests: 3 });
  await configured.forward(configured.request());
  for (let batch = 0; batch < 3; batch++) await configured.forward(configured.repair());
  await assert.rejects(configured.forward(configured.repair()));
  assert.equal(configured.meta.repair.calls, 3);
});

test('只保留已投影的修复目标和候选文本，省略凭据、私有元数据和意外内容', async () => {
  const id = 'expression-11-18';
  const candidates = [
    JSON.stringify({ repairs: [{ id, replacement: 'count + 1' }] }),
    JSON.stringify({ repairs: [{ id, replacement: `Bearer ABCDEFGHIJKLMNOPQRST` }] }),
    JSON.stringify({ repairs: [{ id, replacement: 'count + 2', unexpected: marker }] }),
    JSON.stringify({ repairs: [{ id, replacement: 'count + 2', unexpected: true }] }),
  ];
  const { forward, request, repair, log } = fixture({ maxRequests: 4 }, () => [
    { type: 'reasoning', id: marker, encrypted_content: marker },
    { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: marker }] },
    { type: 'message', id: marker, role: 'assistant', content: [{ type: 'output_text', text: candidates.shift(), annotations: [marker] }] },
  ]);
  await forward(request());
  const target = { id, kind: 'expression', source: 'count +', problem: '缺少运算项。', available: ['count'], required: ['count'], extra: marker };
  for (const source of ['count +', marker, 'count +', 'count +']) {
    await forward({ ...repair(), input: JSON.stringify({ question, targets: [{ ...target, source }] }) });
  }
  const targets = log.filter(entry => entry.kind === 'repair-request').map(entry => entry.data.targets[0]);
  assert.deepEqual(targets[0], { id, kind: 'expression', source: 'count +', problem: '缺少运算项。', available: ['count'], required: ['count'] });
  assert.deepEqual(targets[1].omittedFields, ['source']);
  const output = log.filter(entry => entry.kind === 'repair-response').flatMap(entry => entry.data.candidates);
  assert.equal(output[0].text, JSON.stringify({ repairs: [{ id, replacement: 'count + 1' }] }));
  assert.equal(output[1].omitted, 'sensitive');
  assert.equal(output[2].omitted, 'sensitive');
  assert.equal(output[3].omitted, 'shape');
  assert.doesNotMatch(JSON.stringify(log), new RegExp(`${marker}|ABCDEFGHIJKLMNOPQRST|${question}|encrypted_content|annotations|unexpected`));
});

test('真实回答流程将合成 SDK 查阅续轮接入采集，最终无用量也会关闭计时', async t => {
  const { runnerImport } = createRequire(new URL('../../apps/client/package.json', import.meta.url))('vite');
  const load = async path => (await runnerImport(fileURLToPath(new URL(`../../${path}`, import.meta.url)))).module;
  const discovery = await load('apps/server/src/model/discovery.ts');
  const { ComponentLookups } = await load('packages/protocol/src/index.ts');
  const { runAnswer } = await load('apps/server/src/model/answer.ts');
  const makeEvent = (type, payload) => ({ type, ...payload });
  const complete = (output, usage) => makeEvent('response.completed', { response: { status: 'completed', output, usage } });

  const selections = [['数值输入', 'Slider'], ['Text'], ['Button'], ['Slider']];
  const responses = selections.map((targets, index) => {
    const args = JSON.stringify({ targets });
    const call = { type: 'function_call', status: 'completed', id: `${marker}-function-${index}`,
      call_id: `${marker}-call-${index}`, name: discovery.lookupToolName, arguments: args };
    const address = { output_index: 1, item_id: call.id };
    const reasoning = { type: 'reasoning', id: `${marker}-reasoning-${index}`, encrypted_content: marker, summary: [] };
    return [
      makeEvent('response.output_item.added', { output_index: 0, item: reasoning }),
      makeEvent('response.output_item.done', { output_index: 0, item: reasoning }),
      makeEvent('response.output_item.added', { output_index: 1, item: { ...call, arguments: '', status: 'in_progress' } }),
      makeEvent('response.function_call_arguments.delta', { ...address, delta: args }),
      makeEvent('response.function_call_arguments.done', { ...address, arguments: args }),
      makeEvent('response.output_item.done', { output_index: 1, item: call }),
      complete([reasoning, call], index === 1 ? undefined : { input_tokens: 20, output_tokens: 3 }),
    ];
  });
  const text = '离线生成的最终正文。';
  const item = { type: 'message', id: `${marker}-answer`, role: 'assistant', phase: 'final_answer' };
  const address = { output_index: 0, item_id: item.id, content_index: 0 };
  const part = { type: 'output_text', text };
  const finished = { ...item, status: 'completed', content: [part] };
  responses.push([
    makeEvent('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } }),
    makeEvent('response.content_part.added', { ...address, part: { ...part, text: '' } }),
    makeEvent('response.output_text.delta', { ...address, delta: text }),
    makeEvent('response.output_text.done', { ...address, text }),
    makeEvent('response.content_part.done', { ...address, part }),
    makeEvent('response.output_item.done', { output_index: 0, item: finished }),
    complete([finished]),
  ]);

  const meta = { mode: '--live', calls: 0, submissions: 1, usage: null };
  const config = { model: 'gpt-6-luna', reasoningEffort: 'max' };
  const transport = t.mock.fn(async () => {
    const frames = responses.shift();
    assert.ok(frames, '不应超过准备好的 SDK 响应');
    return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join(''),
      { headers: { 'content-type': 'text/event-stream' } });
  });
  const log = [];
  const messages = [];
  const boundaries = [];
  const guard = createRequestGuard({ config, meta, protocol: 'legacy', question, discovery,
    lookups: new ComponentLookups(), containsEvaluationMaterial: () => false, fetch: transport,
    now: () => Math.round(performance.now()), record: (kind, data) => log.push({ kind, data }) });
  t.mock.method(globalThis, 'fetch', guard.fetch);
  await runAnswer({ answerId: 'eval-adapter-test', mode: 'live', model: config.model, protocol: 'legacy',
    reasoningEffort: 'max', question }, { signal: new AbortController().signal, send: message => messages.push(message), end() {} },
  30_000, {
    resolveModelConfig: async () => ({ enabled: true, model: config.model, apiKey: marker }),
    onLookup: (_id, lookup) => guard.onLookup(lookup),
    onUsage: (_id, usage) => guard.onUsage(usage),
    onOutputBoundary: (_id, boundary) => boundaries.push({ round: meta.calls, ...boundary }),
    onGenerationEnd: () => { guard.onGenerationEnd(); meta.upstreamDoneMs = Math.round(performance.now()); },
  });

  meta.end = messages.at(-1)?.type;
  assert.doesNotThrow(() => requireCaptureSuccess(meta));
  assert.equal(meta.end, 'answer.complete');
  assert.equal(responses.length, 0);
  assert.equal(transport.mock.callCount(), 5);
  assert.deepEqual(meta.generation.map(round => round.allowLookup), [true, true, true, true, false]);
  assert.deepEqual(meta.generation.map(round => round.phase), ['lookup', 'lookup', 'lookup', 'lookup', 'answer']);
  assert.deepEqual(messages.filter(message => message.type === 'model.lookup').map(message => message.components),
    [['Slider', 'RangeSlider', 'Stepper', 'NumberInput'], ['Text'], ['Button'], ['Slider']]);
  assert.deepEqual(meta.generation.slice(0, -1).map(round => round.targets), selections);
  assert.deepEqual(log.filter(entry => entry.kind === 'lookup-targets').map(entry => entry.data.targets), selections);
  assert.deepEqual(boundaries.filter(boundary => boundary.kind === 'function_call' && boundary.event === 'done')
    .map(boundary => [boundary.round, boundary.index]), [[1, 1], [2, 1], [3, 1], [4, 1]]);
  assert.deepEqual(messages.filter(message => message.type === 'model.delta').map(message => message.delta), [text]);
  assert.ok(messages.some(message => message.type === 'program.snapshot'));
  assert.equal(meta.generation[1].usage, null);
  assert.equal(meta.usage, null);
  assert.doesNotMatch(JSON.stringify({ log, messages, meta, boundaries }), new RegExp(marker));
});
