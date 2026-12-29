import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { SourceCompiler, compileSource, reviewUnitRepair } from './index';

function source(protocol: ModelProtocol, js: string, jsx: string) {
  switch (protocol) {
    case 'json': return JSON.stringify({ blocks: [{ js }, { jsx }] });
    case 'legacy': return ['```js live', js, '```', jsx, ''].join('\n');
    case 'cfg': return ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n');
  }
}

function plan(protocol: ModelProtocol, js: string, jsx: string) {
  const compiler = new SourceCompiler('ownership', { recover: true, protocol });
  compiler.replace(source(protocol, js, jsx), true);
  return compiler.repairPlan(true);
}

describe.each(modelProtocols)('%s 修复的词法和选项归属', protocol => {
  it.each(['const title = "项目";', 'let title = "项目";', 'const { title } = { title: "项目" };'])(
    '读取脚本的词法绑定不依赖声明写法 %s', js => {
      const original = '<Text wrong content={title}/>';
      const fixed = '<Text content={title}/>';
      expect(compileSource(source(protocol, js, fixed), 'ownership', protocol).outputs).toContain('title');
      const { targets, skipped } = plan(protocol, js, original);
      expect(skipped).toEqual([]);
      const [target] = targets;
      if (target?.kind !== 'unit') throw new Error('应提供独立 JSX 单元');
      expect(target.input).toMatchObject({ source: original, required: ['title'], available: ['title'] });
      expect(reviewUnitRepair(target, fixed, null, protocol)).toHaveProperty('repair');
    },
  );

  it('可保留辅助函数名的读取，不能据此新增对辅助函数的调用', () => {
    const js = 'function format() { return "项目"; }';
    const fixed = '<Text content={typeof format === "function" ? "项目" : "其它"}/>';
    const callsHelper = fixed.replace('? "项目"', '? format()');
    expect(compileSource(source(protocol, js, callsHelper), 'ownership', protocol).outputs).toHaveLength(1);
    const [target] = plan(protocol, js, fixed.replace('<Text', '<Text wrong')).targets;
    if (target?.kind !== 'unit') throw new Error('应提供独立 JSX 单元');
    expect(target.input).toMatchObject({ required: ['format'], available: ['format'] });
    expect(reviewUnitRepair(target, fixed, null, protocol)).toHaveProperty('repair');
    expect(reviewUnitRepair(target, callsHelper, null, protocol)).not.toHaveProperty('repair');
  });

  it('共享选项的映射权限不随无关属性的诊断改变', () => {
    const js = 'const [mode, setMode] = useState("北");';
    const wrap = (control: string) => `<Box>${control}<Text content={mode}/></Box>`;
    const control = '<Select label="区域" value={mode} onChange={setMode} options={["南"]}/>';
    const invalidMapping = '<Select label="区域" value={mode} onChange={setMode} options={[{value:"北",label:"南"}]}/>';
    const withWrongAttribute = control.replace('<Select', '<Select wrong');
    expect(compileSource(source(protocol, js, wrap(invalidMapping)), 'ownership', protocol).bindings).toHaveLength(1);
    expect(plan(protocol, js, wrap(control)).targets).toEqual([]);
    const { targets } = plan(protocol, js, wrap(withWrongAttribute));
    expect(targets.filter(target => target.kind === 'unit').some(target =>
      'repair' in reviewUnitRepair(target, invalidMapping, null, protocol))).toBe(false);
  });

  it('共享选项映射保持原样时仍可修复独立的展示属性', () => {
    const js = 'const [mode, setMode] = useState("北");';
    const fixed = '<Select label="区域" value={mode} onChange={setMode} options={["北","南"]}/>';
    const original = `<Box>${fixed.replace('<Select', '<Select wrong')}<Text content={mode}/></Box>`;
    const [target] = plan(protocol, js, original).targets;
    if (target?.kind !== 'unit') throw new Error('应允许修复无关展示属性');
    expect(reviewUnitRepair(target, fixed, null, protocol)).toHaveProperty('repair');
  });
});
