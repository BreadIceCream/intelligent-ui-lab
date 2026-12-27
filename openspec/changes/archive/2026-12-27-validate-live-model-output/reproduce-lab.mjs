// 从仓库根目录运行。只编译缩减后的合成输入，不发请求，不求值模型代码。
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const { module: { SourceCompiler } } = await runnerImport(resolve('packages/compiler/src/index.ts'));
const setup = ['```js live', 'const rate = 77;', '```', ''].join('\n');
const chart = '<BarChart label="基线与当前方案解决率" labels={["基线", "当前方案"]} values={[64, rate]} unit="%" tone="accent" showGrid={true} />';

const live = new SourceCompiler('array-reference', { protocol: 'legacy' });
live.append(setup);
const { diagnostic, snapshot } = live.append(chart);
if (diagnostic) {
  assert.equal(diagnostic.stage, 'compile');
  assert.equal(diagnostic.line, 4);
  assert.match(diagnostic.message, /数组属性仅支持字面量/u);
  assert.deepEqual(live.finish().diagnostic, diagnostic);
  console.log('复现动态数组错误', diagnostic);
} else {
  assert.equal(snapshot?.root.children[0].type, 'BarChart');
  assert.equal(snapshot.targets[0].prop, 'values');
  assert.equal(live.finish().diagnostic, undefined);
  console.log('原错误已修复，图表含计算绑定');
}

// 对照组只替换一个标识符，排除日期、布局、流式未闭合标签等干扰。
const fixed = new SourceCompiler('array-literal', { protocol: 'legacy' });
fixed.append(setup);
const result = fixed.append(chart.replace('[64, rate]', '[64, 77]'));
assert.equal(result.snapshot?.root.children[0].type, 'BarChart');
assert.equal(fixed.finish().diagnostic, undefined);
console.log('字面量数组对照通过');
