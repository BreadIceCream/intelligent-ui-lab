// 用已完整接收的上游原文重建展示流。只生成离线快照，永不覆盖原始实测事件。
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { batchFile, readBatch, writeBatch } from './batch-paths.mjs';

const [from, to, ...ids] = process.argv.slice(2);
if (!from || !to || from.toLowerCase() === to.toLowerCase() || !ids.length ||
    ids.some(id => !/^[a-z0-9_-]{1,50}$/i.test(id)) || new Set(ids.map(id => id.toLowerCase())).size !== ids.length) {
  throw Error('用法 node tests/live/rebuild-view.mjs <原批次> <新批次> <题号...>');
}
const source = readBatch(from);
const inputs = ids.map(id => [id, batchFile(source, `${id}.json`)]);
const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const { SourceCompiler, compileSource } = (await runnerImport(resolve('packages/compiler/src/index.ts'))).module;
const dir = writeBatch(to, { exclusive: true });
for (const [id, input] of inputs) {
  const original = JSON.parse(await readFile(input, 'utf8'));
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
  await writeFile(batchFile(dir, `${id}.json`), JSON.stringify({ meta, events }), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ id, deltas: deltas.length, versions: last.version, strict: true }));
}
