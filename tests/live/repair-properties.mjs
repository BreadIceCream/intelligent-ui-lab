// 固定的合成原文。此命令从不把本机评测附件或回放交给模型。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName, batchFile, writeBatch } from './batch-paths.mjs';
import { EvaluationFailure } from './evidence.mjs';

const protocols = { A: 'legacy', B: 'json', C: 'cfg' };
const question = '做一个实验配置面板，能开关记忆和重排。复制最新配置时仅输出实验名、记忆、重排三项，记忆和重排使用开关当前值。';
const title = '合成配置🧪';
const targetSource = '记忆,memory';
const expectedReplacement = '记忆:memory';
const tail = '复制内容随开关更新。';
const blocks = [
  { js: 'const [memory, setMemory] = useState(true); const [rerank, setRerank] = useState(false);' },
  { jsx: '<Switch label="记忆" checked={memory} onChange={setMemory} />' },
  { jsx: '<Switch label="重排" checked={rerank} onChange={setRerank} />' },
  { js: `const text = JSON.stringify({实验名:${JSON.stringify(title)},${targetSource},重排:rerank});` },
  { jsx: '<CopyButton label="复制配置" text={text} />' },
  { md: tail },
];

function encode(protocol, count, final = false) {
  const selected = blocks.slice(0, count);
  if (protocol === 'json') {
    const body = selected.map(block => JSON.stringify(block).replace(`,${targetSource},`, ',\\u8bb0\\u5fc6,memory,'));
    return '{"blocks":[' + body.join(',') + (final ? ']}' : '');
  }
  return selected.map(block => {
    const [[kind, value]] = Object.entries(block);
    if (protocol === 'cfg') return `@@${kind}\n${value}\n@@end\n`;
    return kind === 'js' ? '```js live\r\n' + value + '\r\n```\r\n' : `${value}\r\n`;
  }).join('');
}

function check(condition, message) {
  if (!condition) throw new EvaluationFailure(message);
}

function checkRequest(url, init, config, targetId) {
  check(String(url) === 'https://api.openai.com/v1/responses' && init.method === 'POST' && init.redirect === 'error', '上游端点或请求方法超出范围。');
  check(isDeepStrictEqual([...new Headers(init.headers).keys()], ['authorization', 'content-type']), '上游请求含额外请求头。');
  const body = JSON.parse(init.body);
  const fields = ['model', 'input', 'instructions', 'text', 'store', 'stream', 'max_output_tokens'];
  check(Object.keys(body).every(key => fields.includes(key)) && body.stream === false && body.store === false &&
    body.model === config.repair.model && body.max_output_tokens === config.repair.maxOutputTokens, '局部修复请求选项超出范围。');
  const payload = JSON.parse(body.input);
  const [target] = payload.targets ?? [];
  const targetFields = ['id', 'kind', 'source', 'available', 'required', 'problem', 'context'];
  check(Object.keys(payload).length === 2 && payload.question === question && payload.targets?.length === 1 && target &&
    Object.keys(target).every(key => targetFields.includes(key)) && target.kind === 'properties' && target.id === targetId &&
    /^记忆,\s*memory$/u.test(target.source) && isDeepStrictEqual(target.available, ['memory', 'rerank']) &&
    isDeepStrictEqual(target.required, ['memory']) && isDeepStrictEqual(target.context, { before: '实验名', after: '重排' }) &&
    typeof target.problem === 'string' && target.problem.length > 0 && target.problem.length <= 200, '修复目标超出授权片段。');
  check(typeof body.instructions === 'string' && !/记忆\s*:\s*memory/u.test(body.instructions) &&
    ![title, 'JSON.stringify(', 'useState(', '<Switch', '<CopyButton', 'setMemory', 'setRerank', tail, config.apiKey]
      .some(value => body.input.includes(value) || body.instructions.includes(value)), '局部修复泄露合成题答案、原文、界面状态或凭据。');
  const format = { type: 'json_schema', name: 'ui_repairs', strict: true, schema: {
    type: 'object', additionalProperties: false, required: ['repairs'], properties: {
      repairs: { type: 'array', minItems: 1, maxItems: 1, items: {
        type: 'object', additionalProperties: false, required: ['id', 'replacement'], properties: {
          id: { type: 'string', enum: [targetId] }, replacement: { type: ['string', 'null'], minLength: 1, maxLength: 1000 },
        },
      } },
    },
  } };
  check(isDeepStrictEqual(body.text, { format }), '局部修复响应的约束范围变化。');
  const instructionsHash = createHash('sha256').update(body.instructions).digest('hex');
  return { target, format, instructionsHash };
}

const credential = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/iu;
const responses = ['completed', 'incomplete', 'failed', 'cancelled', 'queued', 'in_progress'];
const plainProperties = /^[\p{ID_Continue}$:, \t\r\n]+$/u;

function receipt(response, targetId, key) {
  const status = responses.includes(response?.status) ? response.status : 'unknown';
  const usage = {};
  for (const name of ['input_tokens', 'output_tokens', 'total_tokens']) {
    const value = response?.usage?.[name];
    if (Number.isSafeInteger(value) && value >= 0) usage[name] = value;
  }
  const messages = Array.isArray(response?.output) ? response.output.filter(item => item?.type === 'message') : [];
  const parts = Array.isArray(messages[0]?.content) ? messages[0].content : [];
  const [part] = parts;
  const content = ['output_text', 'refusal'].includes(part?.type) ? part.type : null;
  let suggestion;
  if (messages.length === 1 && parts.length === 1 && content === 'output_text' && typeof part.text === 'string' &&
      Buffer.byteLength(part.text) <= 24 * 1024) {
    try {
      const { repairs } = JSON.parse(part.text);
      if (Array.isArray(repairs) && repairs.length === 1 && repairs[0]?.id === targetId) {
        const { replacement } = repairs[0];
        if (replacement === null) suggestion = { replacement };
        if (typeof replacement === 'string') {
          const hidden = replacement.length > 1000 || !plainProperties.test(replacement) ||
            replacement.includes(key) || credential.test(replacement);
          suggestion = hidden ? { hidden: true } : { replacement };
        }
      }
    } catch { /* 原响应始终交给正式 SDK 和校验器处理。 */ }
  }
  return { status, usage: Object.keys(usage).length ? usage : null, messages: messages.length, content,
    suggestion: suggestion ?? null };
}

function offlineResponse(id, replacement) {
  return Response.json({ status: 'completed', usage: { input_tokens: 82, output_tokens: 24, total_tokens: 106 },
    output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text',
      text: JSON.stringify({ repairs: [{ id, replacement }] }) }] }],
  });
}

function verifyCopy(runtime, memory, rerank) {
  const copy = runtime.getSnapshot().tree.children.find(node => node.type === 'CopyButton');
  const expected = { 实验名: title, 记忆: memory, 重排: rerank };
  check(copy?.props.text === JSON.stringify(expected), '复制文本与预期 JSON 不符，可能存在额外别名或字段值错误。');
  return { text: copy.props.text, json: JSON.parse(copy.props.text) };
}

async function toggle(runtime, program, state, value) {
  const binding = program.bindings.find(item => item.state === state);
  check(binding, '缺少测试状态的原有控件绑定。');
  const { nodeId, eventId } = binding;
  const result = await runtime.dispatch({ type: 'check', value, nodeId, eventId }, program.version);
  const snapshot = runtime.getSnapshot();
  check(result.status === 'committed' && snapshot.state[state] === value &&
    snapshot.tree.children.find(node => node.id === nodeId)?.props.checked === value, '已有开关的状态与界面未同步。');
  return { state, value, nodeId, eventId, version: program.version };
}

async function capture(letter, protocol, settings, dir, tools) {
  const { RepairCoordinator, CompileError, compileSource, validateSourceProtocol, RuntimeController, createQuickJSEngine,
    parseStreamMessage, applyRepairRecords } = tools;
  const { mode, config, timeoutMs, offlineReplacement } = settings;
  const request = { mode: 'live', protocol, answerId: `repair-properties-${letter}`, question };
  const prefix = encode(protocol, 3);
  const broken = encode(protocol, 4);
  const raw = encode(protocol, blocks.length, true);
  const fragment = protocol === 'json' ? '\\u8bb0\\u5fc6,memory' : targetSource;
  const start = raw.indexOf(fragment);
  const end = start + fragment.length;
  const preceding = raw.slice(0, start).split(/\r\n|\n/u);
  const range = { start, end, line: preceding.length, column: preceding.at(-1).length + 1 };
  const targetId = `properties-${start}-${end}`;
  const trace = batchFile(dir, `${letter}-${protocol}.ndjson`);
  writeFileSync(trace, '', { flag: 'wx', mode: 0o600 });
  const began = performance.now();
  const elapsed = () => Math.round(performance.now() - began);
  const record = (kind, data) => appendFileSync(trace, JSON.stringify({ ms: elapsed(), kind, data }) + '\n');
  record('fixture', { request, raw, prefixLength: prefix.length, brokenLength: broken.length, range });

  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs)]);
  const requested = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  signal.addEventListener('abort', () => requested.resolve(false), { once: true });
  const network = globalThis.fetch;
  let calls = 0;
  let latest;
  let runtime;
  let coordinator;
  let repairs;
  let status;
  let http = null;
  let output = null;
  const decisions = [];
  let phase = 'fixture';
  const summary = pass => ({ letter, protocol, pass, mainCalls: 0, repairCalls: calls, http, usage: output?.usage ?? null,
    status: status?.status ?? null, repairMs: status?.elapsedMs ?? null, elapsedMs: elapsed(), decisions, trace });
  try {
    validateSourceProtocol(raw, protocol);
    let originalError;
    try { compileSource(raw, request.answerId, protocol); }
    catch (error) { if (error instanceof CompileError) originalError = error; else throw error; }
    check(start > 0 && originalError?.stage === 'compile' && originalError.line === range.line &&
      originalError.column === range.column, '合成原文应在预期位置报告编译错误。');
    record('original-error', { stage: originalError.stage, line: originalError.line, column: originalError.column,
      message: originalError.message });

    phase = 'request';
    // 只有通过固定端点、预算和最小投影校验的非流式修复请求才可透传。
    globalThis.fetch = async (url, init) => {
      try {
        check(calls === 0, '局部请求超过一次上限。');
        const projection = checkRequest(url, init, config, targetId);
        calls++;
        record('request', projection);
      } catch (error) {
        record('request-blocked', { reason: error instanceof EvaluationFailure ? error.message : '局部请求无法解析。' });
        throw error;
      }
      const pending = mode === '--live' ? network(url, init) : Promise.resolve(offlineResponse(targetId, offlineReplacement));
      requested.resolve(true);
      const response = await pending;
      http = response.status;
      record('http', { status: http });
      await proceed.promise;
      signal.throwIfAborted();
      record('response-release', { status: http });
      if (response.ok) {
        output = await response.clone().json().then(data => receipt(data, targetId, config.apiKey),
          () => ({ status: 'unreadable', usage: null }));
        record('output', output);
      }
      return response;
    };

    runtime = new RuntimeController(request.answerId, await createQuickJSEngine());
    coordinator = new RepairCoordinator(request, config, signal, async message => {
      const event = parseStreamMessage(message, request.answerId);
      check(event, '局部修复发出无效事件。');
      if (event.type === 'repair.decision') {
        decisions.push({ reason: event.reason, line: event.line, column: event.column });
        record('decision', event);
      }
      if (event.type === 'repair.status') {
        status = event;
        record('progress', event);
        if (event.status !== 'pending') requested.resolve(false);
      }
    }, () => latest, async (result, candidate) => {
      record('compile', { candidate: candidate === true, ...result });
      check(!result.diagnostic, '增量编译产生阻断诊断。');
      if (!result.snapshot) return;
      const snapshot = { ...result.snapshot, version: (latest?.version ?? 0) + 1 };
      const applied = candidate ? await runtime.apply(snapshot, signal, { preserveVisible: true }) : await runtime.apply(snapshot);
      record('apply', { version: snapshot.version, applied, state: runtime.getSnapshot().state });
      check(applied.status === 'committed', 'QuickJS 拒绝提交增量快照。');
      latest = snapshot;
      if (candidate) repairs = result.repairs;
    });

    await coordinator.enqueue(() => coordinator.compile(prefix));
    const initial = latest;
    const children = () => runtime.getSnapshot().tree.children;
    check(initial && isDeepStrictEqual({ ...runtime.getSnapshot().state }, { memory: true, rerank: false }) &&
      children().filter(node => node.type === 'Switch').length === 2, '局部修复前未发布两个可用开关。');
    await coordinator.enqueue(() => coordinator.compile(broken));
    check(status?.status === 'pending' && await requested.promise, '闭合错误块没有发出局部修复请求。');

    phase = 'pending-interaction';
    check(latest === initial, '等待修复时原程序受到替换。');
    const pendingToggle = await toggle(runtime, initial, 'memory', false);
    record('toggle-while-pending', pendingToggle);
    await coordinator.enqueue(() => coordinator.compile(raw, true));
    const pendingState = runtime.getSnapshot().state;
    const tailVisible = children().some(node => node.type === 'Markdown' && node.props.content.trim() === tail);
    check(status.status === 'pending' && coordinator.session.length === raw.length &&
      isDeepStrictEqual(latest.bindings, initial.bindings) && isDeepStrictEqual({ ...pendingState }, { memory: false, rerank: false }) &&
      children().find(node => node.id === pendingToggle.nodeId)?.props.checked === false &&
      !children().some(node => node.type === 'CopyButton') && (latest === initial || tailVisible),
    '等待修复时状态、绑定或后续原文没有正确保留。');
    record('tail-while-pending', { version: latest.version, initialVersion: initial.version, tailVisible,
      state: pendingState, rawLength: raw.length });
    proceed.resolve();
    await coordinator.drain();

    phase = 'repair-result';
    const errors = { failed: '局部修复请求失败。', timeout: '局部修复请求超时。', rejected: '局部修复未产生可提交的建议。' };
    check(status?.status === 'candidate', errors[status?.status] ?? '局部修复缺少终态。');
    check(calls === 1, '局部修复请求计数不符。');
    phase = 'verification';
    const [edit] = repairs ?? [];
    check(repairs?.length === 1 && edit.code === 'model.properties' && edit.method === 'model' && edit.start === start &&
      edit.end === end && edit.line === range.line && edit.column === range.column && /^记忆\s*:\s*memory$/u.test(edit.replacement),
    '实际修复编辑超出授权或语义错误。');
    const effective = applyRepairRecords(raw, repairs);
    check(effective === raw.slice(0, start) + edit.replacement + raw.slice(end), '有效原文包含其它变动。');
    record('edit', { repairs, effective });
    check(isDeepStrictEqual(latest.bindings, initial.bindings) && children().at(-1)?.type === 'Markdown' &&
      children().at(-1).props.content.trim() === tail, '修复未保留前置绑定或追加正文。');
    const pendingCopy = verifyCopy(runtime, false, false);
    const memory = await toggle(runtime, latest, 'memory', true);
    const memoryCopy = verifyCopy(runtime, true, false);
    const rerank = await toggle(runtime, latest, 'rerank', true);
    const rerankCopy = verifyCopy(runtime, true, true);
    record('copy', { pendingCopy, memory, memoryCopy, rerank, rerankCopy });

    phase = 'offline-recompile';
    validateSourceProtocol(effective, protocol);
    const whole = { ...compileSource(effective, request.answerId, protocol), version: 1 };
    const replay = new RuntimeController(request.answerId, await createQuickJSEngine());
    try {
      check((await replay.apply(whole)).status === 'committed', 'QuickJS 拒绝严格重编快照。');
      await toggle(replay, whole, 'memory', false);
      const first = verifyCopy(replay, false, false);
      await toggle(replay, whole, 'memory', true);
      await toggle(replay, whole, 'rerank', true);
      const last = verifyCopy(replay, true, true);
      record('offline-recompile', { first, last, repairCalls: calls });
    } finally {
      replay.dispose();
    }
    const result = summary(true);
    record('passed', result);
    return result;
  } catch (error) {
    const result = { ...summary(false), phase, reason: error instanceof EvaluationFailure ? error.message : '脚本执行失败。' };
    record('failed', result);
    return result;
  } finally {
    abort.abort();
    proceed.resolve();
    await coordinator?.close();
    await coordinator?.drain().catch(() => {});
    globalThis.fetch = network;
    runtime?.dispose();
  }
}

export async function runPropertiesBatch(mode, batch, offlineReplacement = expectedReplacement) {
  check(['--offline', '--live'].includes(mode) && batch, '用法：node tests/live/repair-properties.mjs --offline|--live <独立批次名>');
  assertBatchName(batch);
  const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
  const load = async path => (await runnerImport(resolve(path))).module;
  const { RepairCoordinator } = await load('apps/server/src/model/repair/coordinator.ts');
  const { CompileError, compileSource, validateSourceProtocol } = await load('packages/compiler/src/index.ts');
  const { RuntimeController } = await load('packages/runtime/src/controller.ts');
  const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
  const { applyRepairRecords, isModelId, parseStreamMessage } = await load('packages/protocol/src/index.ts');
  const { defaultLiveTimeoutMs } = await load('apps/server/src/model/answer.ts');
  const settings = mode === '--live' ? await (await load('apps/server/src/model/config.ts')).readModelConfig() : {
    enabled: true, model: 'offline', apiKey: 'offline-fixture-only', repair: { model: 'offline' },
  };
  check(settings.enabled && settings.apiKey && settings.model && settings.repair && isModelId(settings.repair.model) &&
    !settings.repair.model.includes(settings.apiKey) && !credential.test(settings.repair.model),
  '真实受控修复需要有效的模型和密钥，并启用自动修复。');
  const repair = { model: settings.repair.model, timeoutMs: settings.repair.timeoutMs,
    maxOutputTokens: settings.repair.maxOutputTokens, maxTargets: 1, maxRequests: 1 };
  const config = { ...settings, repair };
  const timeoutMs = settings.timeoutMs ?? defaultLiveTimeoutMs;
  const dir = writeBatch(batch, { exclusive: true });
  const report = { schemaVersion: 1, mode, started: new Date().toISOString(),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim() !== '',
    node: process.version, sdk: createRequire(resolve('apps/server/package.json'))('openai/version').VERSION,
    config: { repair, timeoutMs }, cases: [] };
  for (const [letter, protocol] of Object.entries(protocols)) {
    report.cases.push(await capture(letter, protocol, { mode, config, timeoutMs, offlineReplacement }, dir, { RepairCoordinator, CompileError,
      compileSource, validateSourceProtocol, RuntimeController, createQuickJSEngine, applyRepairRecords, parseStreamMessage }));
  }
  const path = batchFile(dir, 'report.json');
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { mode, report: path, cases: report.cases };
}

if (import.meta.main) {
  try {
    const [mode, batch, ...extra] = process.argv.slice(2);
    check(!extra.length, '用法：node tests/live/repair-properties.mjs --offline|--live <独立批次名>');
    const result = await runPropertiesBatch(mode, batch);
    console.log(JSON.stringify(result));
    if (result.cases.some(item => !item.pass)) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof EvaluationFailure ? error.message : '无法启动受控修复，请检查本机环境与批次证据。');
    process.exitCode = 1;
  }
}
