// 同一回答分别渲染 0、1、4 组列表。用独立公式核对每次更新后的整树与状态。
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
  assert.equal(program.schemaVersion, 2);
  for (const key of ['root', 'views', 'targets', 'render']) assert.ok(!Object.hasOwn(program, key));
  const runtime = await setup(JSON.parse(JSON.stringify(program)));
  try {
    for (let n = 1; n <= 36; n++) {
      const { state, tree, outputs } = await runtime.step(n);
      assert.equal(state.n, n);
      const [slider, total, ...rows] = tree.children[0].children;
      assert.equal(slider.props.value, n);
      assert.equal(total.props.value, n * 2);
      assert.ok(Object.values(outputs).includes(n * 2));
      assert.deepEqual(rows.map(item => item.props.value), Array.from({length: views * 10}, (_, i) => (i % 10) * n));
    }
    const stats = runtime.report();
    assert.equal(stats.calls, 1);
    console.log({ views, ...stats });
  } finally {
    runtime.dispose();
  }
}
