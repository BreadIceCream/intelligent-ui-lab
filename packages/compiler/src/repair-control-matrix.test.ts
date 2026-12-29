import { applyRepairRecords, componentMetadata, componentTypes } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { SourceCompiler, compileSource } from './index';
import { makeUnitRepair } from './repair-targets';

// 从 Shared 取字段、初值和选项，新增受控组件时自动参加同一组顺序与权限对照。
for (const type of componentTypes) {
  const { control, jsxFields, requiresCompleteChildren } = componentMetadata[type];
  if (!control) continue;
  const change = control.event === 'onChange';
  const value = change ? jsxFields[control.prop].sample : 1;
  const options = jsxFields.options?.sample;
  const script = 'const [input,setInput]=useState(' + JSON.stringify(value) + ');' +
    'const shown=input; const [other,setOther]=useState(1);';
  const correct = change ? 'setInput' : '()=>setInput(input+1)';
  const invalid = change ? '(v, second)=>setInput(v)' : 'arg=>setInput(input+1)';
  const end = requiresCompleteChildren ? '><Text content="示例"/></' + type + '>' : '/>';
  const props = ['label="示例"', ...(change ? [control.prop + '={shown}'] : []),
    ...(options ? ['options={' + JSON.stringify(options) + '}'] : [])];
  const fixed = [...(change ? [control.prop] : []), ...(options ? ['options'] : [])];

  describe(type + ' 的受控契约', () => {
    it.each([false, true])('原绑定错误不影响授权，额外属性的位置不改变审核 dynamic=%s', dynamic => {
      const element = (event: string, where?: 'before' | 'after') => {
        const fields = [...props, control.event + '={' + event + '}'];
        if (where === 'before') fields.unshift('unregisteredStyle');
        if (where === 'after') fields.push('unregisteredStyle');
        return '<' + type + (dynamic ? ' key={row}' : '') + ' ' + fields.join(' ') + end;
      };
      function answer(child: string) {
        const jsx = dynamic ? '<Box>{[1].map(row=>' + child + ')}</Box>' : child;
        return ['@@js', script, '@@end', '@@jsx', jsx, '@@end', ''].join('\n');
      }

      const valid = element(correct);
      const expected = compileSource(answer(valid), 'matrix', 'cfg');
      for (const order of [undefined, 'before', 'after'] as const) {
        const broken = element(invalid, order);
        const raw = answer(broken);
        const compiler = new SourceCompiler('matrix', { protocol: 'cfg', recover: true });
        expect(compiler.replace(raw, true).diagnostics).toHaveLength(1);
        const plan = compiler.repairPlan(true);
        expect(plan.skipped).toEqual([]);
        expect(plan.targets).toHaveLength(1);
        const [target] = plan.targets;
        if (target.kind !== 'unit') throw new Error('需要局部目标');
        expect(target.input.source).toBe(broken);
        expect(target.input.scope?.states.map(entry => entry.name)).toEqual(['input']);
        expect(target.input.scope?.fixedProps).toEqual(fixed.length ? [{ type, props: fixed }] : undefined);
        expect(makeUnitRepair(target, valid.replace('setInput', 'setOther'), null, 'cfg')).toBeUndefined();
        const result = makeUnitRepair(target, valid, null, 'cfg');
        expect(result).toBeDefined();
        expect(compileSource(applyRepairRecords(raw, [result!.record]), 'matrix', 'cfg')).toEqual(expected);
      }
    });
  });
}
