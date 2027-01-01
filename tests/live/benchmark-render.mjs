// 同一份编译结果，仅移除 render 字段作为存量程序对照。仅测 Node 内的更新与协调。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { compileSource } = await load('packages/compiler/src/index.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');

async function setup(program) {
  const engine = await createQuickJSEngine();
  let calls = 0;
  const runtime = new RuntimeController(program.answerId, {
    ...engine,
    evaluatePacked(...args) {
      calls++;
      return engine.evaluatePacked(...args);
    },
  });
  assert.equal((await runtime.apply(program)).status, 'committed');
  const times = [];
  return {
    async step(n) {
      calls = 0;
      const start = performance.now();
      const result = await runtime.setState('n', n);
      if (n > 5) times.push(performance.now() - start);
      assert.equal(result.status, 'committed');
      const { state, tree, outputs } = runtime.getSnapshot();
      return { state, tree, outputs };
    },
    report() {
      times.sort((a, b) => a - b);
      return { bytes: Buffer.byteLength(JSON.stringify(program)), calls,
        samples: times.length, medianMs: +times[Math.floor(times.length / 2)].toFixed(3) };
    },
    dispose: () => runtime.dispose(),
  };
}

for (const views of [0, 1, 4]) {
  const list = '{rows.map(x=><Value key={x} value={x*n}/>)}';
  const program = compileSource(`@@js
const [n,setN]=useState(0);
const rows=Array.from({length:10},(_,i)=>i);
@@end
@@jsx
<Box><Slider label="数量" value={n} onChange={setN}/><Value value={n*2}/>${list.repeat(views)}</Box>
@@end
`, 'measure', 'cfg');
  const { render, ...legacy } = program;
  assert.ok(render);
  const before = await setup(legacy);
  const after = await setup(program);
  try {
    for (let n = 1; n <= 36; n++) {
      const [a, b] = n % 2 ? [before, after] : [after, before];
      assert.deepStrictEqual(await a.step(n), await b.step(n));
    }
    assert.equal(before.report().calls, views + 1);
    assert.equal(after.report().calls, 1);
    console.log({ views, legacy: before.report(), render: after.report() });
  } finally {
    before.dispose();
    after.dispose();
  }
}
