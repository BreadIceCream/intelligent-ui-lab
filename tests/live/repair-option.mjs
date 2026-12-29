import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName, batchFile, writeBatch } from './batch-paths.mjs';
import { EvaluationFailure } from './evidence.mjs';
import { visibleChildren } from './generalization/audit-checks.mjs';
import { createProgramApplier } from './program-frames.mjs';

const labels = ['解决率对比', '费用占比', '任务分流'];
const alias = 'rate';
const panels = ['合成面板一', '合成面板二', '合成面板三'];
const options = JSON.stringify(labels);
const protocol = 'legacy';
const question = '做一个实验指标面板，能比较实验的解决率、费用分布和任务去向。分析页可以切换、恢复默认，样本数量可独立调整。';
const prefix = "```js live\nconst [sample, setSample] = useState(20);\nconst [tab, setTab] = useState('rate');\n```\n" +
  '<Slider label="样本数" min={1} max={100} value={sample} onChange={setSample} />\n';
const raw = prefix + `<Tabs label="分析" options={${options}} value={tab} onChange={setTab}>\n` +
  panels.map(content => `<Text content="${content}" />\n`).join('') + '</Tabs>\n' +
  '<Button label="重置分析" onClick={() => setTab(\'rate\')} />\n';
const start = raw.indexOf(options);
const end = start + options.length;
const lines = raw.slice(0, start).split('\n');
const range = { start, end, line: lines.length, column: lines.at(-1).length + 1 };
const targetId = `option-${start}-${end}`;
const credential = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/iu;
const usage = { input_tokens: 57, output_tokens: 13, total_tokens: 70 };
const usageMessage = '用法：node tests/live/repair-option.mjs --offline|--live <独立批次名>';

function check(condition, message) {
  if (!condition) throw new EvaluationFailure(message);
}

function checkRequest(url, init, config, problem) {
  const body = JSON.parse(init.body);
  const payload = JSON.parse(body.input);
  const [target] = payload.targets ?? [];
  const fields = ['model', 'input', 'instructions', 'text', 'store', 'stream', 'max_output_tokens'];
  check(String(url) === 'https://api.openai.com/v1/responses' && init.method === 'POST' && init.redirect === 'error' &&
    isDeepStrictEqual([...new Headers(init.headers).keys()], ['authorization', 'content-type']) &&
    Object.keys(body).every(key => fields.includes(key)) && body.stream === false && body.store === false &&
    body.model === config.repair.model && body.max_output_tokens === config.repair.maxOutputTokens, '修复请求超出允许端点或参数。');
  check(Object.keys(payload).length === 2 && payload.question === question && payload.targets?.length === 1 && target &&
    isDeepStrictEqual(target, { id: targetId, kind: 'option', source: alias, available: labels, required: [], problem }),
  '单选修复投影超出授权范围。');
  const privateParts = [config.apiKey, 'useState(', 'setSample', 'setTab', '<Tabs', '<Slider', 'options={', '样本数', '重置分析', ...panels];
  check(typeof body.instructions === 'string' && !labels.some(label => body.instructions.includes(label) || target.problem.includes(label)) &&
    !body.instructions.includes(alias) && !target.problem.includes(alias) &&
    !privateParts.some(value => body.instructions.includes(value) || JSON.stringify(target).includes(value)),
  '修复请求含额外的界面源码、状态或示例答案。');
  const format = { type: 'json_schema', name: 'ui_repairs', strict: true, schema: {
    type: 'object', additionalProperties: false, required: ['repairs'], properties: {
      repairs: { type: 'array', minItems: 1, maxItems: 1, items: {
        type: 'object', additionalProperties: false, required: ['id', 'replacement'], properties: {
          id: { type: 'string', enum: [targetId] }, replacement: { type: ['string', 'null'], enum: [...labels, null] },
        },
      } },
    },
  } };
  check(isDeepStrictEqual(body.text, { format }), '修复响应结构应只允许现有标签或放弃。');
  return { target, format, instructionsHash: createHash('sha256').update(body.instructions).digest('hex') };
}

function receipt(response) {
  const statuses = ['completed', 'incomplete', 'failed', 'cancelled', 'queued', 'in_progress'];
  const tokens = Object.fromEntries(Object.keys(usage).flatMap(key => {
    const value = response?.usage?.[key];
    return Number.isSafeInteger(value) && value >= 0 ? [[key, value]] : [];
  }));
  const messages = Array.isArray(response?.output) ? response.output.filter(item => item?.type === 'message') : [];
  const content = messages.length === 1 ? messages[0].content : undefined;
  const part = Array.isArray(content) && content.length === 1 ? content[0] : undefined;
  const output = { status: statuses.includes(response?.status) ? response.status : 'unknown',
    usage: Object.keys(tokens).length ? tokens : null, content: ['output_text', 'refusal'].includes(part?.type) ? part.type : null };
  if (part?.type === 'output_text' && typeof part.text === 'string' && Buffer.byteLength(part.text) <= 24 * 1024) {
    try {
      const { repairs } = JSON.parse(part.text);
      if (Array.isArray(repairs) && repairs.length === 1 && repairs[0]?.id === targetId) {
        const { replacement } = repairs[0];
        output.suggestion = replacement === null || labels.includes(replacement) ? { replacement } : { outsideEnum: true };
      }
    } catch { /* 只留可验证的投影。SDK 仍处理原回执。 */ }
  }
  return output;
}

function fixtureResponse(replacement) {
  return Response.json({ status: 'completed', usage,
    output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text',
      text: JSON.stringify({ repairs: [{ id: targetId, replacement }] }) }] }],
  });
}

function component(runtime, type) {
  return runtime.getSnapshot().tree?.children.find(node => node.type === type);
}

async function interact(runtime, type, kind, value) {
  const node = component(runtime, type);
  check(node, '缺少预期可交互控件。');
  const { version } = runtime.getSnapshot();
  const event = { type: kind, nodeId: node.id, eventId: node.props.onChange ?? node.props.onClick,
    ...(kind !== 'click' && { value }) };
  const result = await runtime.dispatch(event, version);
  check(result.status === 'committed', '预期控件操作未通过 QuickJS。');
  return { version, event };
}

function sampleIs(runtime, value) {
  return component(runtime, 'Slider')?.props.value === value && runtime.getSnapshot().state.sample === value;
}

async function verifyTabs(runtime) {
  const expected = labels.map((label, index) => ({ label, value: index === 0 ? alias : label }));
  check(isDeepStrictEqual(component(runtime, 'Tabs')?.props.options, expected), '原标识未映射到解决率，或其它选项和显示顺序已改变。');
  const observed = [];
  const verify = index => {
    const tabs = component(runtime, 'Tabs');
    const panel = visibleChildren(tabs)[0]?.props.content;
    const value = expected[index].value;
    check(tabs.props.value === value && runtime.getSnapshot().state.tab === value && panel === panels[index] && sampleIs(runtime, 42),
      '选中的标签、可见面板或样本状态不正确。');
    observed.push({ value, panel, sample: 42 });
  };
  verify(0);
  for (const index of [1, 2]) {
    await interact(runtime, 'Tabs', 'select', labels[index]);
    verify(index);
  }
  await interact(runtime, 'Button', 'click');
  verify(0);
  return observed;
}

export async function runOptionBatch(mode, batch, offlineReplacement = labels[0]) {
  check(['--offline', '--live'].includes(mode) && batch, usageMessage);
  assertBatchName(batch);
  const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
  const load = async path => (await runnerImport(resolve(path))).module;
  const [{ RepairCoordinator }, { CompileError, compileSource }, { RuntimeController }, { createQuickJSEngine },
    { applyRepairRecords, isModelId, optionRepairProblem, parseStreamMessage }, { defaultLiveTimeoutMs }] = await Promise.all([
    'apps/server/src/model/repair/coordinator.ts', 'packages/compiler/src/index.ts', 'packages/runtime/src/controller.ts',
    'packages/runtime/src/quickjs.ts', 'packages/protocol/src/index.ts', 'apps/server/src/model/answer.ts',
  ].map(load));
  const settings = mode === '--live' ? await (await load('apps/server/src/model/config.ts')).readModelConfig() : {
    enabled: true, apiKey: 'option-fixture-only', model: 'offline', repair: { model: 'offline' },
  };
  check(settings.enabled && settings.apiKey && settings.model && settings.repair && isModelId(settings.repair.model) &&
    !settings.repair.model.includes(settings.apiKey) && !credential.test(settings.repair.model), '真实受控修复需要在本机配置模型、密钥和自动修复。');
  const repair = { ...settings.repair, maxTargets: 1, maxRequests: 1 };
  const config = { ...settings, repair };
  const timeoutMs = settings.timeoutMs ?? defaultLiveTimeoutMs;
  const directory = writeBatch(batch, { exclusive: true });
  const trace = batchFile(directory, 'A-legacy.ndjson');
  const report = batchFile(directory, 'report.json');
  writeFileSync(trace, '', { flag: 'wx', mode: 0o600 });
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const record = (kind, data) => appendFileSync(trace, JSON.stringify({ ms: elapsed(), kind, data }) + '\n');
  const request = { mode: 'live', protocol, answerId: 'repair-option-A', question };
  const metadata = { mode, protocol, trace, head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim() !== '', node: process.version,
    sdk: createRequire(resolve('apps/server/package.json'))('openai/version').VERSION,
    config: { repair: { model: repair.model, timeoutMs: repair.timeoutMs, maxOutputTokens: repair.maxOutputTokens,
      maxTargets: 1, maxRequests: 1 }, timeoutMs } };
  record('fixture', { request, raw, range, prefixLength: prefix.length });
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs)]);
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  signal.addEventListener('abort', () => requested.resolve(false), { once: true });
  const originalFetch = globalThis.fetch;
  const runtime = new RuntimeController(request.answerId, await createQuickJSEngine());
  const applier = createProgramApplier(runtime);
  const envelope = { schemaVersion: 1, answerId: request.answerId };
  let coordinator;
  let finalizing = false;
  let attempts = 0;
  let calls = 0;
  let http = null;
  let output;
  let status;
  let repairs;
  let version = 0;
  const decisions = [];
  const summary = pass => ({ ...metadata, pass, mainCalls: 0, repairCalls: calls, http, usage: output?.usage ?? null,
    status: status?.status ?? null, repairMs: status?.elapsedMs ?? null, elapsedMs: elapsed(), decisions });
  let result;
  try {
    let issue;
    try { compileSource(raw, request.answerId, protocol); }
    catch (error) { if (!(error instanceof CompileError)) throw error; issue = error; }
    check(issue?.stage === 'validate' && issue.line === range.line && issue.message.includes('选项'), '合成原文应触发预期的选项验证错误。');
    record('original-error', { stage: issue.stage, line: issue.line, column: issue.column, message: issue.message });

    globalThis.fetch = async (url, init) => {
      try {
        check(++attempts === 1 && finalizing, '局部修复在收尾前触发或超过一次上限。');
        record('request', checkRequest(url, init, config, optionRepairProblem));
      } catch (error) {
        record('request-blocked', { reason: error instanceof EvaluationFailure ? error.message : '局部请求无法解析。' });
        throw error;
      }
      calls++;
      const pending = mode === '--live' ? originalFetch(url, init) : Promise.resolve(fixtureResponse(offlineReplacement));
      requested.resolve(true);
      const response = await pending;
      http = response.status;
      record('http', { status: http });
      await release.promise;
      signal.throwIfAborted();
      record('response-release', { status: http });
      if (response.ok) {
        output = await response.clone().json().then(receipt, () => ({ status: 'unreadable', usage: null }));
        record('output', output);
      }
      return response;
    };

    const frame = message => {
      const parsed = parseStreamMessage({ ...envelope, ...message }, request.answerId);
      check(parsed, '服务端程序或修复消息未通过 Shared 校验。');
      return parsed;
    };
    coordinator = new RepairCoordinator(request, config, signal, async message => {
      const event = frame(message);
      record(event.type === 'repair.decision' ? 'decision' : 'progress', event);
      if (event.type === 'repair.decision') decisions.push({ reason: event.reason, line: event.line, column: event.column });
      if (event.type === 'repair.status') {
        status = event;
        if (event.status !== 'pending') requested.resolve(false);
      }
    }, () => runtime.getSnapshot().program ?? undefined, async (compiled, candidate) => {
      record('compile', { ...compiled, candidate: candidate === true });
      check(!compiled.diagnostic, '增量编译未能保留原程序。');
      if (!compiled.snapshot) return;
      const program = { ...compiled.snapshot, version: ++version };
      if (compiled.repairs?.length) await applier.apply(frame({ type: 'repair.records', version, repairs: compiled.repairs }));
      const applied = await applier.apply(frame({ type: 'program.snapshot', program }));
      record('apply', { version, candidate: candidate === true, preserveVisible: applied.preserveVisible,
        result: applied.result, state: runtime.getSnapshot().state });
      check(applied.result.status === 'committed' && (!candidate || applied.preserveVisible), 'QuickJS 拒绝提交程序或候选保护缺失。');
      if (candidate) repairs = applied.repairs;
    });

    await coordinator.enqueue(() => coordinator.compile(prefix));
    check(sampleIs(runtime, 20) && !component(runtime, 'Tabs'), '独立样本控件没有先行发布。');
    record('before-final', await interact(runtime, 'Slider', 'change', 35));
    await coordinator.enqueue(() => coordinator.compile(raw));
    check(calls === 0 && attempts === 0 && !status && sampleIs(runtime, 35) && !component(runtime, 'Tabs'), '收尾前修复已触发或独立状态丢失。');
    const originalBindings = runtime.getSnapshot().program.bindings;
    check(originalBindings.some(binding => binding.action?.writes.includes('tab')), '缺少原来的重置绑定。');
    record('final-boundary', { repairCalls: calls, state: runtime.getSnapshot().state });
    finalizing = true;
    await coordinator.enqueue(() => coordinator.compile(raw, true));
    check(status?.status === 'pending' && await requested.promise, '收尾没有发出合规的单选修复请求。');
    record('while-pending', await interact(runtime, 'Slider', 'change', 42));
    check(sampleIs(runtime, 42), '等待修复时样本值未应用。');
    release.resolve();
    await coordinator.drain();

    check(calls === 1 && attempts === 1 && status?.status === 'candidate', '局部修复未产生可提交建议。');
    const [edit] = repairs ?? [];
    check(repairs?.length === 1 && edit.method === 'model' && edit.code === 'model.option' &&
      Object.keys(range).every(key => edit[key] === range[key]), '修复记录超出原选项数组。');
    const effective = applyRepairRecords(raw, repairs);
    check(effective === raw.slice(0, start) + edit.replacement + raw.slice(end), '有效原文修改了选项以外的内容。');
    record('edit', { repairs, effective });
    const current = runtime.getSnapshot().program;
    check(originalBindings.every(binding => current.bindings.some(next => isDeepStrictEqual(next, binding))) &&
      current.bindings.some(binding => binding.nodeId === component(runtime, 'Tabs')?.id && binding.state === 'tab'),
    '修复改变了原有输入、重置或页签状态绑定。');
    const observed = await verifyTabs(runtime);
    record('tabs', observed);

    const whole = compileSource(effective, request.answerId, protocol);
    const replay = new RuntimeController(request.answerId, await createQuickJSEngine());
    try {
      check((await replay.apply(whole)).status === 'committed', 'QuickJS 拒绝严格重编程序。');
      await interact(replay, 'Slider', 'change', 42);
      const replayed = await verifyTabs(replay);
      check(isDeepStrictEqual(observed, replayed), '严格重编的切换与重置结果不同。');
      record('offline-recompile', replayed);
    } finally { replay.dispose(); }
    result = summary(true);
  } catch (error) {
    result = { ...summary(false), reason: error instanceof EvaluationFailure ? error.message : '脚本执行失败。' };
  } finally {
    abort.abort();
    release.resolve();
    await coordinator?.close();
    await coordinator?.drain().catch(() => {});
    globalThis.fetch = originalFetch;
    runtime.dispose();
  }
  record(result.pass ? 'passed' : 'failed', result);
  writeFileSync(report, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { ...result, report };
}

if (import.meta.main) {
  try {
    const [mode, batch, ...extra] = process.argv.slice(2);
    check(!extra.length, usageMessage);
    const result = await runOptionBatch(mode, batch);
    console.log(JSON.stringify(result));
    if (!result.pass) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof EvaluationFailure ? error.message : '无法启动受控修复，请检查本机环境与批次证据。');
    process.exitCode = 1;
  }
}
