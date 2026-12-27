import { describe, expect, it } from 'vitest';
import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { RuntimeController } from '../../runtime/src/controller';
import { compileSource, SourceCompiler } from './index';

function blocks(protocol: ModelProtocol, js: string, ...jsx: string[]) {
  if (protocol === 'json') return JSON.stringify({ blocks: [{ js }, ...jsx.map(jsx => ({ jsx }))] });
  if (protocol === 'legacy') return ['```js live', js, '```', ...jsx, ''].join('\n');
  return '@@js\n' + js + '\n@@end\n' + jsx.map(x => '@@jsx\n' + x + '\n@@end\n').join('');
}

describe.each(modelProtocols)('%s 原生数据能力组合', protocol => {
  it('通过词法作用域、标准方法和解构联动到同一个状态', async () => {
    const source = blocks(protocol, [
      'const [n, setN] = useState(1);',
      'const readings = (() => {',
      '  const list = ["4", "-2", "0"].map(Number).filter(Boolean).map(Math.abs);',
      '  list.push(3);',
      '  return list.reverse();',
      '})();',
      'const sorted = readings.toSorted((a, b) => a - b);',
      'const [, middle] = sorted;',
      'const { first: firstReading } = { first: sorted.at(0) };',
      'const choose = (Boolean) => sorted.some(v => v === Boolean);',
      'const selected = sorted.filter(v => v > n).map(String).join("-");',
      'const label = (" group " + selected).trim().toUpperCase();',
      'const note = label.includes("3") && choose(middle) ? label : firstReading.toFixed(2);',
    ].join('\n'), '<Slider label="门槛" value={n} onChange={setN} />', '<Text content={note} />');
    const strict = compileSource(source, 'composition', protocol);
    const actual = new SourceCompiler('composition', { protocol, recover: true }).replace(source, true);
    expect(actual).toEqual({ snapshot: strict });
    const runtime = new RuntimeController('composition', await createQuickJSEngine());
    try {
      expect(await runtime.apply(strict)).toEqual({ status: 'committed' });
      expect(runtime.getSnapshot().outputs).toMatchObject({ note: 'GROUP 2-3-4' });
      const { nodeId, eventId } = strict.bindings[0];
      expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 3 }, 1)).toEqual({ status: 'committed' });
      expect(runtime.getSnapshot().outputs).toMatchObject({ note: '2.00' });
    } finally { runtime.dispose(); }
  });

  it.each(['list.map(fetch)', 'list.map(setN)', 'list.map(Math.random)', 'list.constructor(1)',
    'list.unknown(() => window.location)', 'list.unknown(() => setN(0))', '(n = 2)'])(
    '隔离模式不能掩盖越权调用或直接写入状态 %s', expression => {
      const source = blocks(protocol, 'const [n,setN] = useState(1); const list = [1,2]; const bad = ' + expression + ';',
        '<Text content="仍须校验整个声明" />');
      const result = new SourceCompiler('guard', { protocol, recover: true }).replace(source, true);
      expect(result.diagnostic?.stage).toBe('compile');
      expect(result.snapshot).toBeUndefined();
    },
  );

  it('由 QuickJS 处理未知实例方法调用，并保留上次可交互结果', async () => {
    const source = blocks(protocol, [
      'const [n, setN] = useState(1);',
      'const list = [1, 2];',
      'const value = n > 1 ? list.unknown() : list.at(0);',
    ].join('\n'), '<Slider label="门槛" value={n} onChange={setN} />', '<Value value={value} />');
    const program = compileSource(source, 'unknown-method', protocol);
    const runtime = new RuntimeController(program.answerId, await createQuickJSEngine());
    try {
      await expect(runtime.apply(program)).resolves.toEqual({ status: 'committed' });
      const previous = runtime.getSnapshot();
      const { nodeId, eventId } = program.bindings[0];
      await expect(runtime.dispatch({ type: 'change', nodeId, eventId, value: 2 }, program.version))
        .resolves.toMatchObject({ status: 'rejected', diagnostic: { phase: 'evaluation' } });
      expect(runtime.getSnapshot()).toMatchObject({ state: previous.state, outputs: previous.outputs, tree: previous.tree });
    } finally {
      runtime.dispose();
    }
  });
});
