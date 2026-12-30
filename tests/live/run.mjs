// 显式调用的专项评测。仅接受仓库预登记的合成题，不读取浏览器历史或记录请求头。
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { assertBatchName, batchFile, readBatch, writeBatch } from './batch-paths.mjs';
import { EvaluationFailure, hasEvidence, occupiedSlot, publishEvidence, requireCaptureSuccess, reserveEvidence } from './evidence.mjs';
import { runQueue, runSlot } from './queue.mjs';
import { createProgramApplier, evaluatedTerminal } from './program-frames.mjs';
import { captureUsage, createEvaluationMaterialCheck, parseCaptureArguments, publicCaptureConfig, resolveCaptureConfig,
  validateCaptureOverrides, ValidationPreflightFailure } from './capture-config.mjs';
import { createRequestGuard } from './request-guard.mjs';
import { sourceFingerprint } from './suite/identity.mjs';

const argv = process.argv.slice(2);
const validation = argv.some((arg, index) => arg === '--suite' && argv[index + 1] === 'validation');
const slotEnv = 'IUI_EVALUATION_ASSIGNED_SLOT';
const inheritedSlot = process.env[slotEnv];
delete process.env[slotEnv];
const slotMarker = (mode, run, suite, id) => JSON.stringify([mode, run, suite, id]);
const hash = value => createHash('sha256').update(value).digest('hex');
const readCaseFile = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
let validationWorker = false;
let validationCollecting = false;

function reportFailure(error) {
  if (validation) {
    if (!validationWorker) {
      if (validationCollecting) console.error('验证采集未完成。');
      else if (error instanceof ValidationPreflightFailure) console.error(error.message);
      else if (error?.message === captureUsage) console.error('验证参数无效。请核对协议、批次参数和并发数。');
      else console.error('验证预检失败，请检查本机评测环境。');
    }
  } else {
    console.error(error instanceof EvaluationFailure || error?.message === captureUsage
      ? error.message : '评测采集失败，请检查批次证据。');
  }
  process.exitCode = 1;
}

function checkPreflight(check, validationMessage) {
  try { return check(); }
  catch (error) {
    if (!validation) throw error;
    throw new ValidationPreflightFailure(validationMessage);
  }
}

async function prepareCapture() {
  const options = parseCaptureArguments(argv, Math.max(3, availableParallelism()));
  const { mode, run, protocol, baseline, natural, suite, fromTest, assigned, resume, requestedIds, bound, overrides } = options;
  if (suite && assigned) {
    if (inheritedSlot !== slotMarker(mode, run, suite, requestedIds[0])) {
      throw new ValidationPreflightFailure('独立评测只允许全组运行或续跑。');
    }
    validationWorker = validation;
  }
  checkPreflight(() => {
    assertBatchName(run);
    if (fromTest) assertBatchName(fromTest);
  }, '验证批次名格式无效。');
  const registered = suite ? await import('./suite/cases.mjs') : undefined;
  const cases = registered ? registered.casesFor(suite).map((item, i) => ({ ...item, index: i + 1, round: 1 }))
    : baseline ? (await import('./generalization/cases.mjs')).generalizationCases : [
      ...readCaseFile('./cases.json'), ...readCaseFile('./dynamic.json'), ...readCaseFile('./foundations.json'),
      ...(natural ? readCaseFile('./natural.json') : []), readCaseFile('./temperature.json'), readCaseFile('./festival.json'),
    ];
  const caseMap = new Map(cases.map(item => [item.id, item]));
  if (requestedIds.some(id => !caseMap.has(id))) throw Error(captureUsage);
  if (registered && (cases.length !== (suite === 'test' ? 15 : 9) || caseMap.size !== cases.length ||
      registered.suiteCases.length !== 24 || new Set(registered.suiteCases.map(item => item.id)).size !== 24)) {
    throw new EvaluationFailure('独立评测题库和分组大小与预登记不符。');
  }
  const gitOptions = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const head = execFileSync('git', ['rev-parse', ...(baseline || suite ? [] : ['--short']), 'HEAD'], gitOptions).trim();
  const dirty = execFileSync('git', ['status', '--short'], gitOptions).trim() !== '';
  const fingerprint = sourceFingerprint();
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
  checkPreflight(() => validateCaptureOverrides(overrides, isModelId, isReasoningEffort), '模型 ID 或推理档位无效。');
  const allCases = registered?.suiteCases ?? cases;
  const instructions = discovery.buildGenerationInstructions(protocol);
  const version = instructions.split('\n')[0];
  const containsEvaluationMaterial = createEvaluationMaterialCheck(allCases);
  if (baseline || suite) {
    const texts = [instructions, discovery.buildGenerationInstructions(protocol, false)];
    if (suite) {
      // 逐一查看目录，确保每个组件的详情示例都参加核对。
      for (const component of componentTypes) {
        const detail = JSON.parse(discovery.lookupContent([component], protocol));
        texts.push(detail.guide, ...detail.contracts.map(entry => entry.contract), ...detail.examples.map(entry => entry.source));
      }
    }
    if (!/^Intelligent UI 输出指令 v[1-9]\d*$/u.test(version) || texts.some(containsEvaluationMaterial)) {
      throw new ValidationPreflightFailure('正式指令或组件目录含评测材料，或缺少版本标记。');
    }
  }
  const [dir, manifestFile] = checkPreflight(() => {
    const directory = resume ? readBatch(run) : writeBatch(run);
    return [directory, batchFile(directory, 'manifest.json')];
  }, resume ? '续跑批次或清单路径不可用。' : '无法创建独立的验证批次目录。');
  const sdkVersion = bound ? createRequire(resolve('apps/server/package.json'))('openai/version').VERSION : undefined;
  return { ...options, cases, caseMap, head, dirty, fingerprint, readModelConfig, discovery, containsEvaluationMaterial,
    createReplayMiddleware, parseStreamMessage, componentTypes, applyRepairRecords, ComponentLookups, isModelId,
    SourceCompiler, compileSource, validateSourceProtocol, RuntimeController, createQuickJSEngine, sdkVersion, dir, manifestFile, version,
    casesHash: hash(JSON.stringify(allCases)), instructionsHash: hash(instructions), formatHash: hash(JSON.stringify(discovery.generationFormat(protocol))) };
}

const prepared = await prepareCapture().catch(reportFailure);
const { mode, run, protocol, workers, assigned, baseline, resume, natural, withBrowser, requestedIds, live, repairMode,
  bound, overrides, overrideArgs, suite, fromTest, cases, caseMap, head, dirty, fingerprint, dir, manifestFile, version,
  casesHash, instructionsHash, formatHash, sdkVersion, containsEvaluationMaterial, discovery, readModelConfig,
  createReplayMiddleware, parseStreamMessage, componentTypes, applyRepairRecords, ComponentLookups, isModelId,
  SourceCompiler, compileSource, validateSourceProtocol, RuntimeController, createQuickJSEngine } = prepared ?? {};
const streamProbe = baseline || !!suite;
const publicConfig = settings => publicCaptureConfig(settings, overrides.effort);
const resolveSettings = () => resolveCaptureConfig(readModelConfig, overrides, repairMode, isModelId, { repairOptional: !!suite });
let batchConfig;

async function frozenTestFor(conditions) {
  if (!fromTest) return;
  try {
    const { verifyFrozenTest } = await import('./suite/seal.mjs');
    return { batch: fromTest, digest: verifyFrozenTest(fromTest, conditions, run) };
  } catch (error) {
    if (error?.code === 'ENOENT') throw new ValidationPreflightFailure('冻结测试标记或证据缺失。');
    if (error instanceof EvaluationFailure) {
      throw new ValidationPreflightFailure('冻结测试不可用，或与当前指纹、配置和验证批次不符。');
    }
    throw new ValidationPreflightFailure('无法读取冻结测试记录。');
  }
}

async function planBoundBatch() {
  const kind = suite ? 'independent-evaluation' : baseline ? 'generalization-baseline' : 'configured-capture';
  const conditions = { schemaVersion: 2, kind, ...(suite && { split: suite }), mode, repairMode, head, fingerprint, protocol,
    node: process.version, sdkVersion, version, instructionsHash, formatHash, components: componentTypes.length,
    casesHash, model: batchConfig.model, config: batchConfig, overrides };
  const registeredSlots = cases.map(item => item.id);
  if (!resume) {
    const slots = requestedIds.length ? requestedIds : registeredSlots;
    if (readdirSync(dir).length) throw new ValidationPreflightFailure('批次目录已有证据，请显式续跑或使用新批次。');
    const frozenTest = await frozenTestFor(conditions);
    const manifest = { ...conditions, ...(frozenTest && { frozenTest }), slots, started: new Date().toISOString() };
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n',
      { flag: 'wx', mode: 0o600 });
    return slots;
  }

  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); }
  catch { throw new ValidationPreflightFailure('批次缺少可用的 manifest.json。'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new ValidationPreflightFailure('批次清单无效。');
  const { slots, started, frozenTest, ...savedConditions } = manifest;
  if (!isDeepStrictEqual(conditions, savedConditions)) throw new ValidationPreflightFailure('批次指纹或采集配置已变化。');
  if (typeof started !== 'string' || !Number.isFinite(Date.parse(started)) || !Array.isArray(slots) || !slots.length ||
      (suite ? !isDeepStrictEqual(slots, registeredSlots)
        : slots.some(id => !caseMap.has(id)) || new Set(slots).size !== slots.length)) throw new ValidationPreflightFailure('批次清单无效。');
  if (requestedIds.some(id => !slots.includes(id))) throw new EvaluationFailure('只能恢复原清单中的槽位。');
  if (!isDeepStrictEqual(frozenTest, await frozenTestFor(conditions))) throw new ValidationPreflightFailure('批次冻结记录已变化。');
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
  if (suite) Object.assign(meta, { split: suite, index, round, interactive, sdkVersion, casesHash });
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
    if (suite) meta.repair.config = batchConfig.repair;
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
  if (failure && !validation) throw failure;
  printCapture(meta);
  if (failure) throw failure;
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
  if (streamProbe) {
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
      : { answerId, protocol, mode: 'mock', scenario: streamProbe || id === 'TEMP' ? 'temperature' : 'invalid', question };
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
    if (streamProbe) {
      try { meta.early = await probe?.finish(meta.upstreamDoneMs); }
      catch { probeFailed = true; }
      if (probeFailed || !meta.early) meta.early = { success: false, reason: 'probe-error' };
      record('early', meta.early);
    }
  }

  // 保留历次快照复核。固定评测只对完整原文做一次严格编译。
  const compiler = streamProbe ? undefined : new SourceCompiler(answerId, { recover: true, protocol });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine(), suite ? { recoverAppearance: true } : undefined);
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
    if (live && raw && (!streamProbe || completed)) {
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
    if (suite) meta.visualRecoveryCount = last.visualRecoveryCount;
    if (suite || (repairMode && applier.unresolvedRepair)) {
      meta.runtimeEnd = evaluatedTerminal(meta.end, applier.unresolvedRepair, last.tree);
    }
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
  if (validation) console.log(JSON.stringify({ recorded: 1, ...calls, repairCalls: meta.repair.calls }));
  else if (streamProbe) console.log(JSON.stringify({ id, protocol, http: meta.http, usage: meta.usage,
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

function spawnSuiteSlot(file, args, options) {
  const marker = slotMarker(mode, run, suite, args.at(-1));
  return spawn(file, args, { ...options, env: { ...process.env, [slotEnv]: marker } });
}

async function runBatch() {
  if (bound) {
    try {
      batchConfig = live ? publicConfig(await resolveSettings())
        : { model: null, scenario: 'temperature', timeoutMs: 45_000, repair: null };
    } catch (error) {
      if (!validation) throw error;
      throw new ValidationPreflightFailure('真实验证所需的本机模型配置或凭据不可用。');
    }
  } else {
    if (existsSync(manifestFile)) throw new EvaluationFailure('该目录已有泛化基线清单，请使用新的批次名。');
    for (const id of requestedIds) {
      if (hasEvidence(resolve(dir, id))) throw occupiedSlot(id);
    }
  }
  const ids = bound ? await planBoundBatch() : requestedIds;
  if (validation && !assigned) console.log(JSON.stringify({ total: cases.length, pending: ids.length }));
  if (!ids.length) {
    if (!validation) console.log('批次清单没有待采集槽位。');
    return;
  }
  validationCollecting = validation;
  if (workers > 1) {
    const flags = suite ? ['--suite', suite, ...(fromTest ? ['--from-test', fromTest] : [])]
      : baseline ? ['--baseline'] : natural ? ['--natural'] : [];
    if (bound) flags.push('--resume', '--assigned-slot');
    const options = [mode, run, '--protocol', protocol, ...flags, ...overrideArgs];
    await runQueue(ids, workers, id => runSlot(options, id, suite ? spawnSuiteSlot : undefined));
    return;
  }
  if (streamProbe) {
    globalThis.fetch = denyUpstream;
    createEarlyProbe = (await import('./generalization/early.mjs')).createEarlyProbe;
  }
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

if (prepared) await runBatch().catch(reportFailure);
