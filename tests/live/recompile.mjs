// 不访问模型。按原始记录的增量和到达时间重放，保留首次结果和独立的复核报告。
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { batchFile, readBatch } from './batch-paths.mjs';
import { isProgramFrame } from './program-frames.mjs';

const [batch, ...ids] = process.argv.slice(2);
const cases = JSON.parse(await readFile(new URL('./cases.json', import.meta.url), 'utf8'));
cases.push(JSON.parse(await readFile(new URL('./temperature.json', import.meta.url), 'utf8')));
cases.push(JSON.parse(await readFile(new URL('./festival.json', import.meta.url), 'utf8')));
if (!batch || !ids.length ||
    ids.some(id => !cases.some(item => item.id === id))) {
  throw Error('用法：node tests/live/recompile.mjs <批次名> <题号...>');
}
const dir = readBatch(batch);
const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { SourceCompiler } = await load('packages/compiler/src/index.ts');
const { shouldCompile } = await load('apps/server/src/model/answer.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');

for (const id of ids) {
  const data = await readFile(batchFile(dir, `${id}.ndjson`), 'utf8');
  // 突然中断的末行可能只有半个 JSON，前面的完整事件仍然有效。
  const entries = data.split('\n').slice(0, -1).map(line => JSON.parse(line));
  const events = entries.filter(row => row.kind === 'event');
  const answerId = events[0]?.data.answerId;
  if (!answerId || entries[0]?.data.mode !== '--live') throw Error(id + ' 没有真实流事件');
  const protocol = entries[0].data.protocol;
  if (!['cfg', 'json', 'legacy'].includes(protocol)) throw Error('该记录没有有效的协议标识');
  const compiler = new SourceCompiler(answerId, { recover: true, protocol });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  const report = { id, deltas: 0, compiles: 0, versions: 0, diagnostics: [], rejected: [] };
  let source = '';
  let previous = -Infinity;
  let original;
  async function check(result) {
    report.compiles++;
    report.diagnostics.push(...(result.diagnostics ?? []));
    if (result.diagnostic) report.fatal = result.diagnostic;
    if (!result.snapshot) return;
    report.versions++;
    const applied = await runtime.apply(result.snapshot);
    if (applied.status !== 'committed') report.rejected.push({ version: report.versions, applied });
  }
  try {
    for (const { ms, data: event } of events) {
      if (event.type === 'program.snapshot') original = event.program;
      if (event.type === 'model.delta') {
        report.deltas++;
        source += event.delta;
        if (!report.fatal && ((protocol === 'json' && event.delta.includes('}')) ||
            shouldCompile(event.delta, source.length - compiler.source.length, ms - previous))) {
          previous = ms;
          await check(compiler.replace(source));
        }
      }
    }
    const last = events.at(-1).data;
    report.prefixOnly = !(last.type === 'answer.complete' || last.partial);
    if (!report.prefixOnly && !report.fatal) await check(compiler.replace(source, true));
    const current = runtime.getSnapshot();
    const fallback = events.findLast(({ data }) => data.type === 'repair.baseline')?.data;
    const operations = entries.filter(entry => entry.kind === 'runtime' && isProgramFrame({ type: entry.data.frame }))
      .map(entry => entry.data);
    if (fallback) {
      const outcome = operations.find(operation => operation.frame === 'repair.baseline' && operation.version === fallback.program.version);
      report.repairBaseline = { version: fallback.program.version, attempted: outcome?.attempted ?? null,
        status: outcome?.result.status ?? null };
    }
    const observedRuntime = operations.length > 0 || fallback !== undefined;
    if (observedRuntime) {
      const committed = operations.findLast(operation => operation.result.status === 'committed');
      original = committed && events.findLast(({ data }) => data.type === committed.frame && data.program.version === committed.version)?.data.program;
    }
    report.sameProgram = observedRuntime && !original ? null
      : !!original && isDeepStrictEqual({ ...original, version: current.program?.version }, current.program);
    console.log(JSON.stringify(report));
    await writeFile(batchFile(dir, `${id}.recheck-${Date.now()}.json`),
      JSON.stringify({ ...report, tree: current.tree, program: current.program }), { flag: 'wx', mode: 0o600 });
    if (report.fatal || report.rejected.length || (!report.prefixOnly && report.sameProgram !== true)) process.exitCode = 1;
  } finally { runtime.dispose(); }
}
