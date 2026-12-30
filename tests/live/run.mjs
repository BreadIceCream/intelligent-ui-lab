// 显式调用的专项评测。仅接受仓库预登记的合成题，不读取浏览器历史或记录请求头。
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { batchFile, readBatch, writeBatch } from './batch-paths.mjs';
import { EvaluationFailure, hasEvidence, occupiedSlot, publishEvidence, requireCaptureSuccess, reserveEvidence } from './evidence.mjs';
import { runQueue, runSlot } from './queue.mjs';
import { createProgramApplier, evaluatedTerminal } from './program-frames.mjs';
import { captureUsage, parseCaptureArguments, publicCaptureConfig, resolveCaptureConfig, validateCaptureOverrides } from './capture-config.mjs';
import { createRequestGuard } from './request-guard.mjs';

const { mode, run, protocol, workers, assigned, baseline, resume, natural, withBrowser, requestedIds, live, repairMode,
  bound, overrides, overrideArgs } = parseCaptureArguments(process.argv.slice(2), Math.max(3, availableParallelism()));
const readCaseFile = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const cases = baseline ? (await import('./generalization/cases.mjs')).generalizationCases : [
  ...readCaseFile('./cases.json'), ...readCaseFile('./dynamic.json'), ...readCaseFile('./foundations.json'),
  ...(natural ? readCaseFile('./natural.json') : []), readCaseFile('./temperature.json'), readCaseFile('./festival.json'),
];
const caseMap = new Map(cases.map(item => [item.id, item]));
if (requestedIds.some(id => !caseMap.has(id))) throw Error(captureUsage);
const head = execFileSync('git', ['rev-parse', ...(baseline ? [] : ['--short']), 'HEAD'], { encoding: 'utf8' }).trim();
const dirty = execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim() !== '';
// 同一 HEAD 上可能包含多次本地修正，只对实现、锁文件和测试题库计算指纹。
const source = createHash('sha256');
const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--',
  'apps/*/src/**', 'packages/*/src/**', 'pnpm-lock.yaml', 'tests/live/**'], { encoding: 'utf8' });
for (const path of paths.split('\0').filter(Boolean).sort()) {
  if (existsSync(path)) source.update(path).update('\0').update(readFileSync(path)).update('\0');
}
const fingerprint = source.digest('hex');
const fromClient = createRequire(resolve('apps/client/package.json'));
const { runnerImport } = fromClient('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { createReplayMiddleware } = await load('apps/server/src/middleware.ts');
const { parseStreamMessage, componentTypes, applyRepairRecords, ComponentLookups, isModelId, isReasoningEffort } =
  await load('packages/protocol/src/index.ts');
const { SourceCompiler, compileSource, validateSourceProtocol } = await load('packages/compiler/src/index.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
const discovery = await load('apps/server/src/model/discovery.ts');
const { readModelConfig } = await load('apps/server/src/model/config.ts');
validateCaptureOverrides(overrides, isModelId, isReasoningEffort);
const dir = resume ? readBatch(run) : writeBatch(run);
const manifestFile = batchFile(dir, 'manifest.json');
const instructions = discovery.buildGenerationInstructions(protocol);
const version = instructions.split('\n')[0];
const containsEvaluationMaterial = text => cases.some(({ question, expected }) =>
  [question, expected].some(value => typeof value === 'string' && value.length > 0 && text.includes(value)));
if (baseline && (!/^Intelligent UI 输出指令 v[1-9]\d*$/u.test(version) || containsEvaluationMaterial(instructions) ||
    containsEvaluationMaterial(discovery.buildGenerationInstructions(protocol, false)))) {
  throw Error('基线必须使用带版本标记且不含题干与验收答案的正式指令。');
}
const format = discovery.generationFormat(protocol);
const hash = value => createHash('sha256').update(value).digest('hex');
const sdkVersion = bound ? createRequire(resolve('apps/server/package.json'))('openai/version').VERSION : undefined;
const instructionsHash = hash(instructions);
const formatHash = hash(JSON.stringify(format));
const publicConfig = settings => publicCaptureConfig(settings, overrides.effort);
const resolveSettings = () => resolveCaptureConfig(readModelConfig, overrides, repairMode, isModelId);
let batchConfig;

function planBoundBatch() {
  const conditions = { schemaVersion: 2, kind: baseline ? 'generalization-baseline' : 'configured-capture', mode, repairMode, head, fingerprint, protocol,
    node: process.version, sdkVersion, version, instructionsHash, formatHash, components: componentTypes.length,
    casesHash: hash(JSON.stringify(cases)), model: batchConfig.model, config: batchConfig, overrides };
  if (!resume) {
    const slots = requestedIds.length ? requestedIds : cases.map(item => item.id);
    if (readdirSync(dir).length) throw new EvaluationFailure('基线目录已有证据，请使用新的批次名，或显式使用 --resume。');
    writeFileSync(manifestFile, JSON.stringify({ ...conditions, slots, started: new Date().toISOString() }, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 });
    return slots;
  }

  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); }
  catch { throw new EvaluationFailure('基线目录缺少可用的 manifest.json。'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new EvaluationFailure('基线批次清单无效。');
  const { slots, started, ...savedConditions } = manifest;
  if (!isDeepStrictEqual(conditions, savedConditions)) throw new EvaluationFailure('基线指纹或采集配置已变化，请使用新的批次名。');
  if (typeof started !== 'string' || !Number.isFinite(Date.parse(started)) || !Array.isArray(slots) || !slots.length ||
      slots.some(id => !caseMap.has(id)) || new Set(slots).size !== slots.length) throw new EvaluationFailure('基线批次清单无效。');
  if (requestedIds.some(id => !slots.includes(id))) throw new EvaluationFailure('只能恢复原清单中的槽位。');
  const selected = requestedIds.length ? requestedIds : slots;
  const pending = selected.filter(id => !hasEvidence(resolve(dir, id)));
  if (assigned && !pending.length) throw occupiedSlot(selected[0]);
  return pending;
}

let createEarlyProbe;
let browser;
let collectUsage;
let collectLookup;
let collectGenerationEnd;
let collectOutputBoundary;
let activeSettings;
const middleware = createReplayMiddleware({
  async resolveModelConfig(model) {
    if (!activeSettings || (model !== undefined && model !== activeSettings.model)) return { enabled: false };
    return activeSettings;
  },
  onUsage(id, usage) { collectUsage?.(id, usage); },
  onLookup(id, lookup) { collectLookup?.(id, lookup); },
  onGenerationEnd(id) { collectGenerationEnd?.(id); },
  onOutputBoundary(id, boundary) { collectOutputBoundary?.(id, boundary); },
});
const server = createServer((req, res) => middleware(req, res, () => res.end()));
const local = globalThis.fetch;
const denyUpstream = async () => { throw Error('unexpected upstream'); };

async function capture({ id, question, expected, index, round, interactive, holdout }, url) {
  const file = resolve(dir, id);
  const answerId = 'eval-' + id;
  const meta = { id, mode, head, dirty, fingerprint, node: process.version, version, protocol,
    formatHash, instructionsHash, usage: null,
    components: componentTypes.length, expected,
    question, started: new Date().toISOString(), submissions: 0, calls: 0, versions: 0, chars: 0, upstreamDoneMs: null };
  const events = [];
  if (baseline) Object.assign(meta, { baseline: true, index, round, interactive, holdout, sdkVersion });
  if (repairMode) meta.repair = { calls: 0, progress: [], decisions: [], requests: [] };
  let settings;
  if (live) {
    settings = await resolveSettings();
    meta.config = publicConfig(settings);
    if (bound && !isDeepStrictEqual(batchConfig, meta.config)) {
      throw new EvaluationFailure(`${id} 批次采集中模型配置变化，停止后续请求。`);
    }
    if (repairMode) meta.repair.config = meta.config.repair;
    meta.timeoutMs = meta.config.timeoutMs;
  } else if (bound) {
    meta.config = batchConfig;
  }
  // 在提交前独占槽位。即使进程在 HTTP 响应前退出，也不会重发。
  reserveEvidence(file, id);
  let failure;
  try {
    activeSettings = settings;
    await collect({ id, question, interactive, url, answerId, meta, events, file });
  } catch (error) {
    failure = error instanceof EvaluationFailure ? error
      : new EvaluationFailure(`${id} 本机采集或复核失败，请检查本地证据。`);
  } finally { activeSettings = undefined; }
  try { publishEvidence(file, meta, events); }
  catch {
    const message = `${id} 无法发布采集结果，请检查本地逐条日志。`;
    throw new EvaluationFailure(failure ? `${failure.message} ${message}` : message);
  }
  if (failure) throw failure;
  printCapture(meta);
  requireCaptureSuccess(meta);
}

async function collect({ id, question, interactive, url, answerId, meta, events, file }) {
  let submitted = false;
  let start = performance.now();
  const now = () => Math.round(performance.now() - start);
  const record = (kind, data) => appendFileSync(file + '.ndjson',
    JSON.stringify({ ms: now(), kind, data }) + '\n', { mode: 0o600 });
  let probe;
  let probeFailed = false;
  if (baseline) {
    try { probe = await createEarlyProbe({ answerId, now, interactive, record }); }
    catch { probeFailed = true; }
  }
  const guard = live && createRequestGuard({ config: meta.config, meta, protocol, question, discovery,
    lookups: new ComponentLookups(), containsEvaluationMaterial, fetch: local, record, now, apiKey: activeSettings.apiKey });
  collectUsage = (key, usage) => { if (guard && key === answerId) guard.onUsage(usage); };
  collectLookup = (key, lookup) => { if (guard && key === answerId) guard.onLookup(lookup); };
  collectGenerationEnd = key => {
    if (!guard || key !== answerId) return;
    guard.onGenerationEnd();
    meta.upstreamDoneMs = now();
    record('generation-end', { rounds: meta.calls });
    try { probe?.upstreamDone(meta.upstreamDoneMs); }
    catch { probeFailed = true; }
  };
  collectOutputBoundary = (key, boundary) => {
    if (!submitted || key !== answerId || !boundary) return;
    const { event, index, kind, phase } = boundary;
    if (!['added', 'done'].includes(event) || !Number.isSafeInteger(index) || index < 0 ||
        !['message', 'custom_tool_call', 'function_call', 'reasoning', 'other'].includes(kind) ||
        !['commentary', 'final_answer', 'unspecified'].includes(phase)) return;
    try { record('output-boundary', { round: Math.max(1, meta.calls), event, index, kind, phase }); }
    catch { /* 辅助取证不影响回答。 */ }
  };

  // 正式 SDK 仍处理鉴权和流式事件。仅记录请求形状及响应状态，不读取头或保存请求体。
  globalThis.fetch = (input, options) => submitted && guard ? guard.fetch(input, options) : denyUpstream();

  let raw = '';
  let browserRun;
  try {
    const body = live ? { answerId, protocol, mode: 'live', question, model: meta.config.model,
      ...(overrides.effort && { reasoningEffort: overrides.effort }) }
      : { answerId, protocol, mode: 'mock', scenario: baseline || id === 'TEMP' ? 'temperature' : 'invalid', question };
    const submitOnce = async () => {
      if (submitted) throw Error('禁止重复提交');
      submitted = true;
      meta.submissions++;
      start = performance.now();
      meta.started = new Date().toISOString();
      record('start', meta);
      return local(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        ...(!live && { signal: AbortSignal.timeout(75_000) }) });
    };
    // 浏览器与本机采集器读取同一次流，禁止通过第二次付费请求测量交互。
    const captured = Promise.withResolvers();
    if (browser) {
      browserRun = browser.start({ id, protocol, question, url, body, submit: async () => {
        const stream = await submitOnce();
        captured.resolve(stream.clone());
        return stream;
      } });
    }
    const response = browserRun ? await Promise.race([captured.promise, browserRun.then(() => {
      throw Error('浏览器没有提交请求');
    })]) : await submitOnce();
    if (!response.ok) throw Error('local HTTP ' + response.status);
    let pending = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))) {
      const frames = (pending + chunk).split('\n\n');
      pending = frames.pop();
      for (const frame of frames) {
        if (!frame.startsWith('data: ')) throw Error('unexpected SSE format');
        const message = JSON.parse(frame.slice(6));
        const ms = now();
        record('event', message);
        const verified = parseStreamMessage(message, answerId);
        if (!verified) throw Error('invalid SSE');
        if (probe && !probeFailed) {
          try { probe.push(verified); }
          catch { probeFailed = true; }
        }
        events.push({ ms, message });
        if (repairMode && message.type === 'repair.status') meta.repair.progress.push({ ms, ...message });
        if (repairMode && verified.type === 'repair.decision') meta.repair.decisions.push({ ms, ...verified });
        if (message.type === 'model.delta') {
          raw += message.delta;
          meta.firstText ??= ms;
        }
        if (message.type === 'program.snapshot') {
          meta.firstProgram ??= ms;
          const views = message.program.views ?? [];
          if (message.program.bindings.length || views.some(view => view.templates.some(t => t.writes?.length))) {
            meta.firstBinding ??= ms;
          }
          if (message.program.targets.length || views.length) meta.firstComputed ??= ms;
          if (views.length) meta.firstView ??= ms;
          meta.versions++;
        }
      }
    }
    if (pending) throw Error('truncated SSE');
    const last = events.at(-1)?.message;
    meta.end = last?.partial ? 'partial' : last?.type;
    meta.error = last?.message;
    if (live && meta.end === 'answer.complete') {
      const lookupReports = events.flatMap(({ message }) => message.type !== 'model.lookup' ? [] : [{
        components: message.components, elapsedMs: message.elapsedMs, usage: message.usage
          ? { input_tokens: message.usage.inputTokens, output_tokens: message.usage.outputTokens } : null,
      }]);
      const receipts = meta.generation.filter(turn => turn.phase === 'lookup')
        .map(({ components, elapsedMs, usage }) => ({ components, elapsedMs, usage }));
      if (!isDeepStrictEqual(lookupReports, receipts)) throw Error('lookup receipt mismatch');
    }
    meta.elapsed = now();
    meta.chars = raw.length;
    meta.diagnostics = events.filter(e => e.message.type === 'diagnostic').map(e => e.message);
    meta.protocolValid = meta.diagnostics.some(d => d.stage === 'protocol') ? false : null;
    record('terminal', meta);
    if (browserRun) {
      const result = await browserRun;
      meta.firstInteractionMs = result.firstInteractionMs ?? null;
      meta.businessTarget = result.businessTarget ?? null;
      meta.interaction = result.interaction ? { initial: result.interaction.initial,
        target: result.interaction.target, actual: result.interaction.actual } : null;
      meta.rawMatches = live ? result.raw === raw : null;
      record('browser', { firstInteractionMs: meta.firstInteractionMs, rawMatches: meta.rawMatches,
        status: result.status, errors: result.errors?.length });
    }
  } catch {
    meta.elapsed = now();
    meta.chars = raw.length;
    const stage = meta.end ? 'browser' : 'local-stream';
    record('capture-failed', { stage, frames: events.length, chars: raw.length, pendingVersion: meta.versions });
    const message = stage === 'browser' ? '浏览器采集失败' : '本机回答流采集失败';
    throw new EvaluationFailure(`${id} ${message}，请检查本地逐条日志。`);
  } finally {
    globalThis.fetch = denyUpstream;
    collectUsage = undefined;
    collectLookup = undefined;
    collectGenerationEnd = undefined;
    collectOutputBoundary = undefined;
    if (baseline) {
      try { meta.early = await probe?.finish(meta.upstreamDoneMs); }
      catch { probeFailed = true; }
      if (probeFailed || !meta.early) meta.early = { success: false, reason: 'probe-error' };
      record('early', meta.early);
    }
  }

  // 保留历次快照复核。基线只对完整原文做一次严格编译。
  const compiler = baseline ? undefined : new SourceCompiler(answerId, { recover: true, protocol });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  const applier = createProgramApplier(runtime, repairs => applyRepairRecords(raw, repairs));
  const types = new Set();
  function visit(node) { types.add(node.type); node.children?.forEach(visit); }
  const diagnostics = [];
  function inspect(result) {
    if (result.diagnostic) diagnostics.push(result.diagnostic);
    diagnostics.push(...(result.diagnostics ?? []));
  }
  const rejected = [];
  try {
    for (const { message } of events) {
      if (compiler && message.type === 'model.delta') inspect(compiler.append(message.delta));
      const outcome = await applier.apply(message);
      if (!outcome) continue;
      const { frame, repairs, preserveVisible, attempted, result, reason } = outcome;
      const { program: { version, views } } = frame;
      if (repairMode && result.status === 'committed') {
        meta.committedVersion = version;
        meta.committedRepairs = repairs;
      }
      if (repairMode && frame.type === 'repair.baseline') {
        meta.repair.baseline = { version, attempted, status: result.status, reason };
      }
      if (attempted && result.status !== 'committed') rejected.push({ version, result });
      const viewSummary = views?.map(({ id, parentId, templates }) => ({
        id, parentId, templates: templates.map(t => t.type), controls: templates.filter(t => t.writes?.length).length,
      }));
      record('runtime', { frame: frame.type, version, attempted, preserveVisible, reason, views: viewSummary, result });
    }
    const completed = meta.end === 'answer.complete' || meta.end === 'partial';
    if (live && raw && (!baseline || completed)) {
      // 上游截断时，强制收尾会产生第二个误导性的“未闭合”诊断。
      if (compiler && completed) inspect(compiler.finish());
      try {
        if (completed && protocol !== 'legacy') meta.protocolValid = false;
        validateSourceProtocol(raw, protocol);
        if (completed && protocol !== 'legacy') meta.protocolValid = true;
        const whole = compileSource(raw, answerId, protocol);
        meta.strictCompiled = true;
        const final = runtime.getSnapshot().program;
        meta.exact = !!final && isDeepStrictEqual({ ...whole, version: final.version }, final);
      } catch (error) {
        meta.strictCompiled = false;
        meta.strictError = { prefixOnly: meta.end === 'answer.error',
          stage: error.stage, line: error.line, column: error.column, message: error.message };
      }
    }
    const last = runtime.getSnapshot();
    if (repairMode && applier.unresolvedRepair) meta.runtimeEnd = evaluatedTerminal(meta.end, true, last.tree);
    if (last.tree) visit(last.tree);
    meta.types = [...types];
    if (live && last.tree && id === 'TEMP') {
      function findSlider(node) {
        if (node.type === 'Slider') return node.props;
        for (const child of node.children ?? []) {
          const slider = findSlider(child);
          if (slider) return slider;
        }
      }
      const slider = findSlider(last.tree);
      meta.style = { large: slider?.size === 'lg', accent: slider?.tone === 'accent', celsius: slider?.unit?.trim() === '℃' };
    }
    meta.rejected = rejected.length;
    record('audit', { diagnostics, rejected, meta, finalTree: last.tree });
  } finally {
    runtime.dispose();
  }
}

function printCapture(meta) {
  const { id } = meta;
  const calls = { submissions: meta.submissions, calls: meta.calls,
    lookupCalls: meta.generation?.filter(turn => turn.phase === 'lookup').length ?? 0 };
  if (baseline) console.log(JSON.stringify({ id, protocol, http: meta.http, usage: meta.usage,
    ...calls, repairCalls: meta.repair.calls, end: meta.end, strict: meta.strictCompiled,
    early: meta.early.success, versions: meta.versions, rejected: meta.rejected, elapsed: meta.elapsed }));
  else console.log(JSON.stringify({ id, http: meta.http, error: meta.error, network: meta.network,
    protocol, usage: meta.usage, ...calls, protocolValid: meta.protocolValid, rawMatches: meta.rawMatches, firstInteractionMs: meta.firstInteractionMs,
    strict: meta.strictCompiled, repairCalls: meta.repair?.calls, changes: meta.committedRepairs?.map(r => r.code),
    repairBaseline: meta.repair?.baseline, runtimeEnd: meta.runtimeEnd,
    style: meta.style, businessTarget: meta.businessTarget, interaction: meta.interaction,
    end: meta.end, versions: meta.versions, rejected: meta.rejected, exact: meta.exact, elapsed: meta.elapsed,
    diagnostics: meta.diagnostics.map(d => [d.stage, d.line, d.column, d.message]), types: meta.types }));
}

async function runBatch() {
  if (bound) batchConfig = live ? publicConfig(await resolveSettings())
    : { model: null, scenario: 'temperature', timeoutMs: 45_000, repair: null };
  else {
    if (existsSync(manifestFile)) throw new EvaluationFailure('该目录已有泛化基线清单，请使用新的批次名。');
    for (const id of requestedIds) {
      if (hasEvidence(resolve(dir, id))) throw occupiedSlot(id);
    }
  }
  const ids = bound ? planBoundBatch() : requestedIds;
  if (!ids.length) {
    console.log('基线清单没有待采集槽位。');
    return;
  }
  if (workers > 1) {
    const flags = baseline ? ['--baseline'] : natural ? ['--natural'] : [];
    if (bound) flags.push('--resume', '--assigned-slot');
    const options = [mode, run, '--protocol', protocol, ...flags, ...overrideArgs];
    await runQueue(ids, workers, id => runSlot(options, id));
    return;
  }
  if (baseline) {
    globalThis.fetch = denyUpstream;
    createEarlyProbe = (await import('./generalization/early.mjs')).createEarlyProbe;
  }
  try {
    if (withBrowser) browser = await (await import('./protocol-browser.mjs')).createProtocolBrowser(dir);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    for (const id of ids) {
      await capture(caseMap.get(id), 'http://127.0.0.1:' + server.address().port + '/api/answer');
    }
  } finally {
    try {
      if (server.listening) await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    } finally {
      await browser?.close();
    }
  }
}

try { await runBatch(); }
catch (error) {
  console.error(error instanceof EvaluationFailure ? error.message : '评测采集失败，请检查批次证据。');
  process.exitCode = 1;
}
