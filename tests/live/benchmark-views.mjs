// 本地 Node 回放基准。固定版本、状态和操作，不调用真实模型，不代表浏览器绘制时间。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path))).module;
const { compileSource } = await load('packages/compiler/src/index.ts');
const { RuntimeController } = await load('packages/runtime/src/controller.ts');
const { createQuickJSEngine } = await load('packages/runtime/src/quickjs.ts');
const program = compileSource(`@@js
const [rows, setRows] = useState([]);
@@end
@@jsx
<Box>{rows.map(row=><Row key={row.id}>
  <Text content={row.title}/>
  <Checkbox label="完成" checked={row.done}
    onChange={v=>setRows(prev=>prev.map(x=>x.id===row.id?{...x,done:v}:x))}/>
</Row>)}</Box>
@@end
`, 'bench', 'cfg');

const controller = new RuntimeController('bench', await createQuickJSEngine());
try {
  assert.equal((await controller.apply(program)).status, 'committed');
  for (const length of [10, 50, 100]) {
    const rows = Array.from({ length }, (_, id) => ({ id, title: '任务 ' + id, done: false }));
    assert.equal((await controller.setState('rows', rows)).status, 'committed');
    const first = controller.getSnapshot().tree.children[0].children[0].children[1];
    const times = [];
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      const value = i % 2 === 0;
      const result = await controller.dispatch({
        type: 'check', value, eventId: first.props.onChange, nodeId: first.id,
      }, 1);
      times.push(performance.now() - start);
      assert.equal(result.status, 'committed');
      assert.equal(controller.getSnapshot().state.rows[0].done, value);
    }
    times.sort((a, b) => a - b);
    console.log({ length, count: times.length, p50ms: times[Math.floor(times.length / 2)], maxMs: times.at(-1) });
  }
} finally {
  controller.dispose();
}
