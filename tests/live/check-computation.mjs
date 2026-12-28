// 仅用于复核 natural-cfg-01 的首轮前缀。保留原文，额外探针只是测试读数，不等同于生成尾部。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { batchFile, readBatch } from './batch-paths.mjs';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { SourceCompiler, compileSource } = await load('packages/compiler/src/index.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
const probes = [
  {
    id: 'LAB', state: 'prepData', event: 'check', input: true, outputs: ['completedPrep', 'progressPercent'],
    before: [0, 0], after: [1, 25], control: '<Checkbox label="检查" checked={prepData} onChange={setPrepData} />',
  },
  {
    id: 'OPS', state: 'targetDays', event: 'change', input: 7, outputs: ['totalReplenish'],
    before: [30], after: [52], control: '<Slider label="天数" min={1} max={14} value={targetDays} onChange={setTargetDays} />',
  },
  {
    id: 'PLAN', state: 'venueDays', event: 'change', input: 8, outputs: ['totalDays', 'doneCount'],
    before: [6, 0], after: [9, 0],
  },
];
const batch = readBatch('natural-cfg-01');
for (const { id, state, event, input, outputs, before, after, control } of probes) {
  const { meta, events } = JSON.parse(await readFile(batchFile(batch, `${id}.json`), 'utf8'));
  assert.equal(meta.mode, '--live');
  assert.equal(meta.protocol, 'cfg');
  assert.equal(meta.end, 'answer.error');
  const raw = events.filter(e => e.message.type === 'model.delta').map(e => e.message.delta).join('');
  const strict = compileSource(raw, id, 'cfg');
  const compiler = new SourceCompiler(id, { protocol: 'cfg', recover: true });
  const first = compiler.replace(raw);
  assert.equal(first.diagnostic, undefined);
  assert.equal(compiler.hasUnresolvedErrors, false);
  assert.deepEqual(first.snapshot, strict);
  const jsx = [control, ...outputs.map(key => '<Value value={' + key + '} />')].filter(Boolean);
  const added = jsx.map(element => '@@jsx\n' + element + '\n@@end\n').join('');
  const program = compiler.replace(raw + added, true).snapshot;
  const runtime = new RuntimeController(id, await createQuickJSEngine());
  try {
    for (const version of [first.snapshot, program]) {
      const result = await runtime.apply(version);
      assert.equal(result.status, 'committed', JSON.stringify(result));
    }
    const { nodeId, eventId } = program.bindings.find(binding => binding.state === state);
    const observed = () => outputs.map(name => runtime.getSnapshot().outputs[name]);
    assert.deepEqual(observed(), before);
    const result = await runtime.dispatch({ type: event, value: input, nodeId, eventId }, program.version);
    assert.equal(result.status, 'committed', JSON.stringify(result));
    assert.deepEqual(observed(), after);
    console.log(JSON.stringify({ id, prefixOnly: true, before, after: observed() }));
  } finally {
    runtime.dispose();
  }
}
