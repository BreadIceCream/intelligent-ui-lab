// 用已完整接收的上游原文重建展示流。只生成离线快照，永不覆盖原始实测事件。
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const [from, to, ...ids] = process.argv.slice(2);
if (!ids.length || ![from, to, ...ids].every(s => /^[a-z0-9_-]{1,50}$/i.test(s ?? '')) || from === to) {
  throw Error('用法 node tests/live/rebuild-view.mjs <原批次> <新批次> <题号...>');
}
const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const { SourceCompiler, compileSource } = (await runnerImport(resolve('packages/compiler/src/index.ts'))).module;
const dir = resolve('test-results', to);
await mkdir(dir, { recursive: true });
for (const id of ids) {
  const original = JSON.parse(await readFile(resolve('test-results', from, id + '.json'), 'utf8'));
  const { protocol, question, expected, end } = original.meta;
  assert.ok(end === 'partial' || end === 'answer.complete', '不能将未完成的生成当作完整回答');
  const start = original.events.at(0).message;
  assert.equal(start.type, 'answer.start');
  const { answerId, schemaVersion } = start;
  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const events = [original.events[0]];
  const deltas = original.events.filter(e => e.message.type === 'model.delta');
  assert.ok(deltas.length);
  let last;
  function publish(ms, result) {
    assert.equal(result.diagnostic, undefined);
    assert.ok(!result.diagnostics?.length && !result.repairs?.length, '此复核只用于无需修复即可严格编译的回答');
    if (!result.snapshot) return;
    last = result.snapshot;
    events.push({ ms, message: { schemaVersion, answerId, type: 'program.snapshot', program: last } });
  }
  for (const event of deltas) {
    events.push(event);
    publish(event.ms, compiler.append(event.message.delta));
  }
  const ms = original.events.at(-1).ms;
  publish(ms, compiler.finish());
  assert.equal(compiler.hasUnresolvedErrors, false);
  assert.deepEqual(last, { ...compileSource(compiler.source, answerId, protocol), version: last.version });
  events.push({ ms, message: { schemaVersion, answerId, type: 'answer.complete' } });
  const meta = { mode: 'offline-recompile', originalBatch: from, originalEnd: end, protocol, id, question, expected };
  await writeFile(resolve(dir, id + '.json'), JSON.stringify({ meta, events }), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ id, deltas: deltas.length, versions: last.version, strict: true }));
}
