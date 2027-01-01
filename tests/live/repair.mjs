// 固定原始输入，单独测量修复路径。普通测试和网页均不读取此命令的显式授权。
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
import { assertBatchName, batchFile, writeBatch } from './batch-paths.mjs';
import { repairSignal } from './repair-signal.mjs';

const [mode, run, fixture, ...extra] = process.argv.slice(2);
if (!['--offline', '--live'].includes(mode) || !run ||
    (fixture !== undefined && fixture !== '--reference') || extra.length) {
  throw Error('用法 node tests/live/repair.mjs --offline|--live <批次名> [--reference]');
}
const live = mode === '--live';
const reference = fixture === '--reference';
assertBatchName(run);
const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { RepairCoordinator } = await load('apps/server/src/model/repair/coordinator.ts');
const { readModelConfig } = await load('apps/server/src/model/config.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
const { applyRepairRecords, defaultBaseURL } = await load('packages/protocol/src/index.ts');
const settings = live ? await readModelConfig() : { enabled: true, apiKey: 'offline-only', model: 'offline' };
if (!settings.enabled || !settings.apiKey || !settings.model) throw Error('请在本机设置中配置模型和 API 密钥');
if (live && settings.baseURL && settings.baseURL !== defaultBaseURL) throw Error('修复专项仅允许 OpenAI 官方端点。');
if (live && reference && !settings.repair) throw Error('真实引用修复专项需要在设置中开启模型修复并配置有效参数');
const config = { ...settings, repair: { model: settings.model, maxTargets: 2, ...settings.repair,
  ...(reference && { maxTargets: 1 }), maxRequests: 1 } };
if (reference && config.repair.model.includes(settings.apiKey)) throw Error('修复模型配置不合规');
const trace = batchFile(writeBatch(run, { exclusive: reference }), 'repair.ndjson');
writeFileSync(trace, '', { flag: 'wx', mode: 0o600 });
const start = performance.now();
const record = (kind, data) => appendFileSync(trace,
  JSON.stringify({ ms: Math.round(performance.now() - start), kind, data }) + '\n');
const request = { mode: 'live', protocol: 'cfg', answerId: reference ? 'repair-reference-test' : 'repair-test',
  question: reference ? '请提供包含数量和备注的最新配置摘要。'
    : '制作摄氏温度转华氏温度的计算器。另一个滑块调节湿度百分比，请给它加上简洁的中文标签。' };
const initialNote = '合成初始备注';
const pendingNote = '合成生成中输入';
const finalNote = '合成修复后输入';
const prefix = reference
  ? `@@js\nconst [n,setN]=useState(20); const [notes,setNotes]=useState("${initialNote}");\n@@end\n` +
    '@@jsx\n<Slider label="数量" min={0} max={100} value={n} onChange={setN} />\n' +
    '<Textarea label="备注" value={notes} onChange={setNotes} />\n@@end\n'
  : '@@js\nconst [celsius, setCelsius] = useState(20); const [humidity,setHumidity] = useState(50);\n@@end\n' +
    '@@jsx\n<Slider label="摄氏温度" value={celsius} onChange={setCelsius} />\n@@end\n';
const broken = reference ? '@@js\nconst data={数量:n,备注}; const text=JSON.stringify(data);\n@@end\n'
  : '@@js\nconst fahrenheit = celsius * 1.8 + ;\n@@end\n' +
    '@@jsx\n<Value value={fahrenheit} unit="°F" />\n@@end\n' +
    '@@jsx\n<Slider value={humidity} onChange={setHumidity} />\n@@end\n';
const tail = reference ? '@@jsx\n<CopyButton label="复制最新配置" text={text} />\n@@end\n@@md\n摘要随数量和备注更新。\n@@end\n'
  : '@@md\n换算说明\n@@end\n';
const raw = prefix + broken + tail;
const referenceStart = prefix.length + broken.indexOf('备注');
const referenceTarget = { id: `reference-${referenceStart}-${referenceStart + 2}`, kind: 'reference', source: '备注',
  available: ['n', 'notes'], required: [], problem: '值引用了未声明的名称。只返回一个可读的前置状态名，或放弃。' };
const gates = reference ? { requested: Promise.withResolvers(), proceed: Promise.withResolvers() } : null;
record('fixture', { request, raw, mode, ...(reference && { fixture: 'reference' }), config: config.repair,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() });

function verifyReferenceRequest(body, context, init) {
  assert.ok(isDeepStrictEqual(context, { question: request.question, targets: [referenceTarget] }), '引用修复请求包含非预期内容');
  const allowed = ['model', 'input', 'instructions', 'text', 'store', 'stream', 'max_output_tokens'];
  assert.ok(Object.keys(body).every(key => allowed.includes(key)), '引用修复请求包含未登记字段');
  assert.ok(body.stream === false && body.model === config.repair.model && body.max_output_tokens === config.repair.maxOutputTokens);
  assert.ok(typeof body.instructions === 'string' && !['useState(', 'JSON.stringify(', '<Slider', '<Textarea',
    initialNote, pendingNote, finalNote, settings.apiKey].some(text => body.instructions.includes(text)), '修复指令包含原始源码或状态数据');
  const schema = { type: 'object', additionalProperties: false, required: ['repairs'], properties: {
    repairs: { type: 'array', minItems: 1, maxItems: 1, items: {
      type: 'object', additionalProperties: false, required: ['id', 'replacement'], properties: {
        id: { type: 'string', enum: [referenceTarget.id] },
        replacement: { type: ['string', 'null'], enum: [...referenceTarget.available, null] },
      },
    } },
  } };
  assert.ok(isDeepStrictEqual(body.text, { format: { type: 'json_schema', name: 'ui_repairs', strict: true, schema } }),
    '引用修复响应结构越界');
  assert.deepEqual(Array.from(new Headers(init.headers).keys()), ['authorization', 'content-type']);
  assert.equal(init.redirect, 'error');
}

function referenceReceipt(response) {
  const status = ['completed', 'incomplete', 'failed', 'cancelled', 'queued', 'in_progress'].includes(response?.status)
    ? response.status : 'unknown';
  const usage = {};
  for (const key of ['input_tokens', 'output_tokens', 'total_tokens']) {
    const value = response?.usage?.[key];
    if (Number.isSafeInteger(value) && value >= 0) usage[key] = value;
  }
  const output = Array.isArray(response?.output) ? response.output : [];
  const messages = output.filter(item => item?.type === 'message');
  const [message] = messages;
  const content = Array.isArray(message?.content) ? message.content : [];
  const [part] = content;
  let candidate;
  if (messages.length === 1 && content.length === 1 && part?.type === 'output_text' &&
      typeof part.text === 'string' && part.text.length <= 24 * 1024) {
    try {
      const { repairs } = JSON.parse(part.text);
      const [entry] = Array.isArray(repairs) ? repairs : [];
      if (repairs?.length === 1 && entry?.id === referenceTarget.id &&
          (entry.replacement === null || referenceTarget.available.includes(entry.replacement))) {
        candidate = { id: entry.id, replacement: entry.replacement };
      }
    } catch { /* 上游文本始终交给正式 SDK 和修复校验器处理，不写入日志。 */ }
  }
  return { origin: live ? 'upstream' : 'fixture', status, usage: Object.keys(usage).length ? usage : null,
    messages: messages.length, content: ['output_text', 'refusal'].includes(part?.type) ? part.type : null, candidate: candidate ?? null };
}

const network = globalThis.fetch;
let calls = 0;
globalThis.fetch = async (url, init) => {
  assert.equal(++calls, 1);
  assert.equal(String(url), 'https://api.openai.com/v1/responses');
  const body = JSON.parse(init.body);
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  const context = JSON.parse(body.input);
  const { targets } = context;
  if (reference) verifyReferenceRequest(body, context, init);
  record('request', { targets, format: body.text.format, ...(!reference && { instructions: body.instructions }) });
  const repairs = targets.map(t => ({ id: t.id, replacement: reference ? 'notes' : t.kind === 'label' ? '湿度' : 'celsius * 1.8 + 32' }));
  const pending = live ? network(url, init) : Response.json({
    status: 'completed', output: [{ type: 'message', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: JSON.stringify({ repairs }) }] }],
    ...(reference && { usage: { input_tokens: 29, output_tokens: 8, total_tokens: 37 } }),
  });
  gates?.requested.resolve(true);
  const res = live ? await pending : pending;
  record('http', { status: res.status });
  if (gates) {
    await gates.proceed.promise;
    record('response-release', { status: res.status });
  }
  if (res.ok) {
    if (reference) {
      const receipt = await res.clone().json().then(referenceReceipt, () => ({ status: 'unreadable', usage: null }));
      record('output', receipt);
    } else {
      const response = await res.clone().json();
      record('output', { status: response.status, usage: response.usage,
        messages: response.output.filter(item => item.type === 'message').map(item => item.content) });
    }
  }
  return res;
};
const runtime = new RuntimeController(request.answerId, await createQuickJSEngine());
const abort = new AbortController();
const signal = repairSignal(abort.signal, settings.timeoutMs);
if (gates) signal.addEventListener('abort', () => gates.requested.resolve(false), { once: true });
let latest;
let effective;
let status;
let accepted;
try {
  const work = new RepairCoordinator(request, config, signal, async event => {
    if (event.type === 'repair.decision') {
      record('decision', event);
      return;
    }
    record('progress', event);
    status = event;
    if (gates && event.status !== 'pending' && event.status !== 'candidate') gates.requested.resolve(false);
  }, () => latest, async (result, candidate) => {
    record('compile', result);
    assert.ok(!result.diagnostic);
    if (!result.snapshot) return;
    latest = { ...result.snapshot, version: (latest?.version ?? 0) + 1 };
    const applied = candidate ? await runtime.apply(latest, signal, { preserveVisible: true }) : await runtime.apply(latest);
    record('apply', { applied, tree: runtime.getSnapshot().tree });
    assert.equal(applied.status, 'committed');
    if (result.repairs?.length) {
      accepted = result.repairs;
      effective = applyRepairRecords(raw, accepted);
    }
  });
  await work.enqueue(() => work.compile(prefix));
  const initial = latest;
  await work.enqueue(() => work.compile(prefix + broken));
  const { nodeId, eventId } = latest.bindings[0];
  const slide = async value => {
    const result = await runtime.dispatch({ type: 'change', value, nodeId, eventId }, latest.version);
    record('slide', { value, result, tree: runtime.getSnapshot().tree });
    assert.equal(result.status, 'committed');
  };
  const note = async value => {
    const binding = initial.bindings.find(item => item.state === 'notes');
    const result = await runtime.dispatch({ type: 'input', value, nodeId: binding.nodeId, eventId: binding.eventId }, latest.version);
    record('note', { value, result, tree: runtime.getSnapshot().tree });
    assert.equal(result.status, 'committed');
  };
  if (gates) {
    assert.equal(status?.status, 'pending');
    assert.equal(await gates.requested.promise, true, '未发出合规的引用修复请求');
    assert.equal(latest, initial);
    assert.equal(runtime.getSnapshot().state.n, 20);
    assert.equal(runtime.getSnapshot().state.notes, initialNote);
  }
  await slide(30);
  if (reference) await note(pendingNote);
  await work.enqueue(() => work.compile(raw, true));
  if (gates) {
    assert.equal(status?.status, 'pending');
    assert.equal(work.session.length, raw.length);
    assert.equal(latest, initial);
    assert.equal(runtime.getSnapshot().state.n, 30);
    assert.equal(runtime.getSnapshot().state.notes, pendingNote);
    record('tail-while-pending', { version: latest.version, state: runtime.getSnapshot().state, rawLength: work.session.length });
    // 上游已启动。前缀操作与后文校验完成后，才让 SDK 处理修复响应。
    gates.proceed.resolve();
  }
  await work.drain();
  assert.equal(calls, 1);
  assert.equal(status?.status, 'candidate');
  const children = () => runtime.getSnapshot().tree.children;
  assert.equal(children()[0].props.value, 30);
  let verified;
  if (reference) {
    assert.deepEqual(latest.bindings, initial.bindings);
    assert.equal(children()[0].id, nodeId);
    assert.equal(children()[1].props.value, pendingNote);
    assert.equal(children().at(-1).type, 'Markdown');
    assert.equal(children().at(-1).props.content.trim(), '摘要随数量和备注更新。');
    const summary = () => children().find(node => node.type === 'CopyButton').props.text;
    assert.equal(summary(), JSON.stringify({ 数量: 30, 备注: pendingNote }));
    assert.equal(accepted?.length, 1);
    assert.equal(accepted?.[0].code, 'model.reference');
    assert.equal(accepted?.[0].method, 'model');
    assert.equal(accepted?.[0].start, referenceStart);
    assert.equal(accepted?.[0].end, referenceStart + 2);
    assert.equal(raw.slice(accepted[0].start, accepted[0].end), '备注');
    assert.equal(effective, raw.slice(0, referenceStart) + '备注: notes' + raw.slice(referenceStart + 2));
    await slide(35);
    assert.equal(summary(), JSON.stringify({ 数量: 35, 备注: pendingNote }));
    await note(finalNote);
    assert.equal(summary(), JSON.stringify({ 数量: 35, 备注: finalNote }));
    verified = ['请求范围与一次上限', '修复中更新数量与备注', '后文并入同一轮', '原键与绑定保留', '修复后再次修改摘要'];
    record('passed', { calls, status, effective, repairs: accepted, verified });
  } else {
    assert.equal(children()[1].props.value, 86);
    if (config.repair.maxTargets >= 2) assert.match(children()[2].props.label, /湿度/);
    assert.equal(children().at(-1).type, 'Markdown');
    await slide(35);
    assert.equal(children()[1].props.value, 95);
    verified = ['30→86', '35→95'];
    record('passed', { calls, status, effective });
  }
  console.log(JSON.stringify({ mode, ...(reference && { fixture: 'reference' }), calls, status, verified, trace }));
} catch (error) {
  record('failed', { name: error.name, status, calls });
  throw error;
} finally {
  abort.abort();
  gates?.proceed.resolve();
  globalThis.fetch = network;
  runtime.dispose();
}
