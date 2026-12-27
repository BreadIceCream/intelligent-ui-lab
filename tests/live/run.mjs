// 显式调用的专项评测。仅接受仓库预登记的合成题，不读取浏览器历史或记录请求头。
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const [mode, run, ...args] = process.argv.slice(2);
const protocol = args[0] === '--protocol' ? args.splice(0, 2)[1] : undefined;
const withBrowser = args[0] === '--browser';
const ids = withBrowser ? args.slice(1) : args;
const live = mode === '--live';
const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
cases.push(JSON.parse(readFileSync(new URL('./temperature.json', import.meta.url), 'utf8')));
if ((!live && mode !== '--offline') || !/^[a-z0-9][a-z0-9_-]{0,50}$/i.test(run ?? '') ||
    !['cfg', 'legacy', 'json'].includes(protocol) ||
    (withBrowser && ids.some(id => !['TEMP', 'FILTER', 'LAB'].includes(id))) ||
    !ids.length || new Set(ids).size !== ids.length || ids.some(id => !cases.some(item => item.id === id))) {
  throw Error('用法：node tests/live/run.mjs --offline|--live <批次名> --protocol cfg|legacy|json [--browser] <题号...>。--live 按题提交真实请求。');
}
const dir = resolve('test-results', run);
mkdirSync(dir, { recursive: true });
for (const id of ids) {
  if (existsSync(resolve(dir, id + '.ndjson'))) throw Error(id + ' 已有记录；请使用新的批次名。');
}
const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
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
const { parseStreamMessage, componentTypes } = await load('packages/protocol/src/index.ts');
const { SourceCompiler, compileSource, validateSourceProtocol } = await load('packages/compiler/src/index.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
const { buildInstructions } = await load('apps/server/src/model/prompt.ts');
const { defaultLiveTimeoutMs } = await load('apps/server/src/model/answer.ts');
const { readModelConfig } = await load('apps/server/src/model/config.ts');
const instructions = buildInstructions(protocol);
const version = instructions.split('\n')[0];
const { requestFormat } = await load('apps/server/src/model/formats.ts');
const format = requestFormat(protocol);
const hash = value => createHash('sha256').update(value).digest('hex');
const browser = withBrowser ? await (await import('./protocol-browser.mjs')).createProtocolBrowser(dir) : null;
let collectUsage;
const middleware = createReplayMiddleware({ onUsage(id, usage) { collectUsage?.(id, usage); } });
const server = createServer((req, res) => middleware(req, res, () => res.end()));
const local = globalThis.fetch;

async function capture({ id, question, expected }, url) {
  const file = resolve(dir, id);
  const answerId = 'eval-' + id;
  const meta = { id, mode, head, dirty, fingerprint, node: process.version, version, protocol,
    formatHash: hash(JSON.stringify(format)), instructionsHash: hash(instructions), usage: null,
    components: componentTypes.length, expected,
    question, started: new Date().toISOString(), calls: 0, versions: 0, chars: 0 };
  const events = [];
  if (live) {
    const settings = await readModelConfig();
    if (settings.repair) throw Error('首次生成对照要求关闭 IUI_ENABLE_MODEL_REPAIR。修复专项使用 tests/live/repair.mjs。');
    meta.timeoutMs = settings.timeoutMs ?? defaultLiveTimeoutMs;
  }
  let submitted = false;
  let start = performance.now();
  const now = () => Math.round(performance.now() - start);
  const record = (kind, data) => appendFileSync(file + '.ndjson',
    JSON.stringify({ ms: now(), kind, data }) + '\n', { mode: 0o600 });
  writeFileSync(file + '.ndjson', '', { flag: 'wx', mode: 0o600 });
  collectUsage = (key, usage) => {
    if (live && key === answerId) {
      meta.usage = usage;
      record('usage', usage);
    }
  };

  // 正式 SDK 仍处理鉴权和流式事件。仅记录请求形状及响应状态，不读取头或保存请求体。
  globalThis.fetch = async (input, options) => {
    const endpoint = typeof input === 'string' ? input : input.url ?? input.href;
    if (!submitted || !live || endpoint !== 'https://api.openai.com/v1/responses' || ++meta.calls !== 1) {
      throw Error('unexpected upstream');
    }
    const request = JSON.parse(options.body);
    if (request.input !== question || !request.stream || request.store !== false ||
        request.instructions !== instructions ||
        !['tools', 'text', 'tool_choice', 'parallel_tool_calls'].every(k => isDeepStrictEqual(request[k], format[k]))) {
      throw Error('unexpected body');
    }
    meta.model = request.model;
    record('request', { model: request.model, stream: request.stream, store: request.store,
      instructionsHash: createHash('sha256').update(request.instructions).digest('hex'),
      maxOutputTokens: request.max_output_tokens ?? null });
    try {
      const response = await local(input, options);
      meta.http = response.status;
      record('http', { status: response.status });
      if (!response.ok) {
        // HTTP 错误仅记录短枚举，避免保存错误体、请求头或凭据。
        const error = (await response.clone().json().catch(() => null))?.error;
        const safe = v => typeof v === 'string' && /^[\w.\[\]-]{1,80}$/.test(v) && !v.startsWith('sk-') ? v : null;
        record('upstream-error', { type: safe(error?.type), code: safe(error?.code), param: safe(error?.param) });
      }
      return response;
    } catch (error) {
      meta.network = error.cause?.code ?? error.name;
      record('transport', { code: meta.network });
      throw error;
    }
  };

  let raw = '';
  let browserRun;
  try {
    const body = live ? { answerId, protocol, mode: 'live', question }
      : { answerId, protocol, mode: 'mock', scenario: id === 'TEMP' ? 'temperature' : 'invalid', question };
    const submitOnce = async () => {
      if (submitted) throw Error('禁止重复提交');
      submitted = true;
      start = performance.now();
      meta.started = new Date().toISOString();
      record('start', meta);
      return local(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(Math.min(2147483647, (meta.timeoutMs ?? 45000) + 30000)) });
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
        if (!parseStreamMessage(message, answerId)) throw Error('invalid SSE');
        events.push({ ms, message });
        if (message.type === 'model.delta') {
          raw += message.delta;
          meta.firstText ??= ms;
        }
        if (message.type === 'program.snapshot') {
          meta.firstProgram ??= ms;
          if (message.program.bindings.length) meta.firstBinding ??= ms;
          if (message.program.targets.length) meta.firstComputed ??= ms;
          meta.versions++;
        }
      }
    }
    if (pending) throw Error('truncated SSE');
    const last = events.at(-1)?.message;
    meta.end = last?.partial ? 'partial' : last?.type;
    meta.error = last?.message;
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
  } catch (error) {
    record('capture-failed', { name: error.name, frames: events.length, chars: raw.length, pendingVersion: meta.versions });
    throw error;
  } finally {
    globalThis.fetch = local;
    collectUsage = undefined;
    writeFileSync(file + '.json', JSON.stringify({ meta, events }), { mode: 0o600 });
  }

  // 捕获完成后在本地逐块审计，不让额外分析阻塞真实上游读取。
  const compiler = new SourceCompiler(answerId, { recover: true, protocol });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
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
      if (message.type === 'model.delta') inspect(compiler.append(message.delta));
      if (message.type === 'program.snapshot') {
        const result = await runtime.apply(message.program);
        if (result.status !== 'committed') rejected.push({ version: message.program.version, result });
        record('runtime', { version: message.program.version, result });
      }
    }
    if (live && raw) {
      // 上游截断时，强制收尾会产生第二个误导性的“未闭合”诊断。
      if (meta.end === 'answer.complete' || meta.end === 'partial') inspect(compiler.finish());
      try {
        const completed = meta.end === 'answer.complete' || meta.end === 'partial';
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
    writeFileSync(file + '.json', JSON.stringify({ meta, events }), { mode: 0o600 });
    console.log(JSON.stringify({ id, http: meta.http, error: meta.error, network: meta.network,
      protocol, usage: meta.usage, protocolValid: meta.protocolValid, rawMatches: meta.rawMatches, firstInteractionMs: meta.firstInteractionMs,
      style: meta.style, businessTarget: meta.businessTarget, interaction: meta.interaction,
      end: meta.end, versions: meta.versions, rejected: meta.rejected, exact: meta.exact, elapsed: meta.elapsed,
      diagnostics: meta.diagnostics.map(d => [d.stage, d.line, d.column, d.message]), types: meta.types }));
    if (live && meta.http !== 200) throw Error('未取得正常上游响应，停止后续请求');
  } finally {
    runtime.dispose();
  }
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  for (const id of ids) {
    await capture(cases.find(item => item.id === id), 'http://127.0.0.1:' + server.address().port + '/api/answer');
  }
} finally {
  server.close();
  server.closeAllConnections();
  await browser?.close();
}
