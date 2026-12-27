// 固定原始输入，单独测量修复路径。普通测试和网页均不读取此命令的显式授权。
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const [mode, run] = process.argv.slice(2);
if (!['--offline', '--live'].includes(mode) || !/^[a-z0-9_-]{1,50}$/i.test(run ?? '')) {
  throw Error('用法 node tests/live/repair.mjs --offline|--live <批次名>');
}
const live = mode === '--live';
const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { RepairCoordinator } = await load('apps/server/src/model/repair/coordinator.ts');
const { readModelConfig } = await load('apps/server/src/model/config.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
const { applyRepairRecords } = await load('packages/protocol/src/index.ts');
const settings = live ? await readModelConfig() : { enabled: true, apiKey: 'offline-only', model: 'offline' };
if (!settings.enabled || !settings.apiKey || !settings.model) throw Error('需要启用真实模型并配置模型和凭据');
const config = { ...settings, repair: { model: settings.model, maxTargets: 2, ...settings.repair, maxRequests: 1 } };
const dir = resolve('test-results', run);
mkdirSync(dir, { recursive: true });
const trace = resolve(dir, 'repair.ndjson');
writeFileSync(trace, '', { flag: 'wx', mode: 0o600 });
const start = performance.now();
const record = (kind, data) => appendFileSync(trace,
  JSON.stringify({ ms: Math.round(performance.now() - start), kind, data }) + '\n');
const request = { mode: 'live', protocol: 'cfg', answerId: 'repair-test',
  question: '制作摄氏温度转华氏温度的计算器。另一个滑块调节湿度百分比，请给它加上简洁的中文标签。' };
const prefix = '@@js\nconst [celsius, setCelsius] = useState(20); const [humidity,setHumidity] = useState(50);\n@@end\n' +
  '@@jsx\n<Slider label="摄氏温度" value={celsius} onChange={setCelsius} />\n@@end\n';
const broken = '@@js\nconst fahrenheit = celsius * 1.8 + ;\n@@end\n' +
  '@@jsx\n<Value value={fahrenheit} unit="°F" />\n@@end\n' +
  '@@jsx\n<Slider value={humidity} onChange={setHumidity} />\n@@end\n';
const tail = '@@md\n换算说明\n@@end\n';
const raw = prefix + broken + tail;
record('fixture', { request, raw, mode, config: config.repair,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() });
const network = globalThis.fetch;
let calls = 0;
globalThis.fetch = async (url, init) => {
  assert.equal(++calls, 1);
  assert.equal(String(url), 'https://api.openai.com/v1/responses');
  const body = JSON.parse(init.body);
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  const targets = JSON.parse(body.input).targets;
  record('request', { targets, format: body.text.format, instructions: body.instructions });
  const repairs = targets.map(t => ({ id: t.id, replacement: t.kind === 'label' ? '湿度' : 'celsius * 1.8 + 32' }));
  const res = live ? await network(url, init) : Response.json({
    status: 'completed', output: [{ type: 'message', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: JSON.stringify({ repairs }) }] }],
  });
  record('http', { status: res.status });
  if (res.ok) {
    const response = await res.clone().json();
    record('output', { status: response.status, usage: response.usage,
      messages: response.output.filter(item => item.type === 'message').map(item => item.content) });
  }
  return res;
};
const runtime = new RuntimeController(request.answerId, await createQuickJSEngine());
const abort = new AbortController();
const { defaultLiveTimeoutMs } = await load('apps/server/src/model/answer.ts');
const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(settings.timeoutMs ?? defaultLiveTimeoutMs)]);
let latest;
let effective;
let status;
try {
  const work = new RepairCoordinator(request, config, signal, async event => {
    record('progress', event);
    status = event;
  }, () => latest, async result => {
    record('compile', result);
    assert.ok(!result.diagnostic);
    if (!result.snapshot) return;
    latest = { ...result.snapshot, version: (latest?.version ?? 0) + 1 };
    const applied = await runtime.apply(latest);
    record('apply', { applied, tree: runtime.getSnapshot().tree });
    assert.equal(applied.status, 'committed');
    if (result.repairs?.length) effective = applyRepairRecords(raw, result.repairs);
  });
  await work.enqueue(() => work.compile(prefix));
  await work.enqueue(() => work.compile(prefix + broken));
  const { nodeId, eventId } = latest.bindings[0];
  const slide = async value => {
    const result = await runtime.dispatch({ type: 'change', value, nodeId, eventId }, latest.version);
    record('slide', { value, result, tree: runtime.getSnapshot().tree });
    assert.equal(result.status, 'committed');
  };
  await slide(30);
  await work.enqueue(() => work.compile(raw, true));
  await work.drain();
  assert.equal(calls, 1);
  assert.equal(status?.status, 'candidate');
  const children = () => runtime.getSnapshot().tree.children;
  assert.equal(children()[0].props.value, 30);
  assert.equal(children()[1].props.value, 86);
  if (config.repair.maxTargets >= 2) assert.match(children()[2].props.label, /湿度/);
  assert.equal(children().at(-1).type, 'Markdown');
  await slide(35);
  assert.equal(children()[1].props.value, 95);
  record('passed', { calls, status, effective });
  console.log(JSON.stringify({ mode, calls, status, verified: ['30→86', '35→95'], trace }));
} catch (error) {
  record('failed', { name: error.name, status, calls });
  throw error;
} finally {
  abort.abort();
  globalThis.fetch = network;
  runtime.dispose();
}
