import { observedWrites } from './observe-test-action';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { compileSource, SourceCompiler } from './index';
import { makeUnitRepair } from './repair-targets';

function encode(protocol: ModelProtocol, js: string, jsx: string): string {
  if (protocol === 'json') return JSON.stringify({ blocks: [{ js }, { jsx }] });
  if (protocol === 'legacy') return ['\x60\x60\x60js live', js, '\x60\x60\x60', jsx, ''].join('\n');
  return ['@@js', js, '@@end', '@@jsx', jsx, '@@end', ''].join('\n');
}

function unit(protocol: ModelProtocol, js: string, jsx: string, original: string) {
  const raw = encode(protocol, js, jsx);
  const compiler = new SourceCompiler('binding-order', { recover: true, protocol });
  const observed = compiler.replace(raw, true);
  expect(observed.diagnostics, original).toHaveLength(1);
  const { targets, skipped } = compiler.repairPlan(true);
  expect(skipped, original).toEqual([]);
  expect(targets, original).toHaveLength(1);
  const [target] = targets;
  if (target.kind !== 'unit') throw new Error('需要完整局部授权');
  expect(target.input.source).toBe(original);
  return { target, raw };
}

function authorization(input: ReturnType<typeof unit>['target']['input']) {
  return { available: [...input.available].sort(), required: [...input.required].sort(), scope: input.scope };
}

const rangeScript = 'const [stored,setStored]=useState("20:40"); const [other,setOther]=useState("10:90");';
const projection = '[Number(stored.split(":")[0]), Number(stored.split(":")[1])]';
const setter = 'pair => setStored(pair.join(":"))';
const rangeBase = 'label="订货区间" min={0} max={100}';

function range(value: string, onChange: string, unregistered?: 'first' | 'last') {
  const attrs = [rangeBase, `value={${value}}`, `onChange={${onChange}}`];
  if (unregistered === 'first') attrs.unshift('compactMode');
  if (unregistered === 'last') attrs.push('compactMode');
  return `<RangeSlider ${attrs.join(' ')} />`;
}

describe.each(modelProtocols)('%s 绑定授权与诊断顺序独立', protocol => {
  it.each([
    ['直接读取不兼容状态', 'stored', undefined],
    ['保留已有的数组投影', projection, [{ type: 'RangeSlider', props: ['value'] }]],
  ] as const)('%s 时数组载荷可转换回原状态', async (_, read, fixedProps) => {
    const valid = range(projection, setter);
    const expected = compileSource(encode(protocol, rangeScript, valid), 'binding-order', protocol);
    expect(await observedWrites(expected, [15, 35])).toEqual({ stored: '15:35' });

    const permutations = ([undefined, 'first', 'last'] as const).map(order => {
      const original = range(read, 'setStored', order);
      return unit(protocol, rangeScript, original, original);
    });
    const grants = permutations.map(({ target }) => authorization(target.input));
    expect(grants[1]).toEqual(grants[0]);
    expect(grants[2]).toEqual(grants[0]);
    expect(grants[0]).toMatchObject({
      available: ['stored'], required: ['stored'],
      scope: { canDeclare: false, states: [{ name: 'stored', setter: 'setStored', type: 'string' }] },
    });
    expect(grants[0].scope?.fixedProps).toEqual(fixedProps);

    for (const { target, raw } of permutations) {
      const repair = makeUnitRepair(target, valid, null, protocol);
      expect(repair, target.input.source).toBeDefined();
      const actual = compileSource(applyRepairRecords(raw, [repair!.record]), 'binding-order', protocol);
      expect(actual).toEqual(expected);
      expect(makeUnitRepair(target, range(projection, 'pair => { setStored(pair.join(":")); setOther(pair.join(":")); }'),
        null, protocol)).toBeUndefined();
    }

    if (fixedProps) {
      const shifted = range(projection.replace('Number(stored.split(":")[1])', 'Number(stored.split(":")[1]) + 1'), setter);
      expect(await observedWrites(compileSource(encode(protocol, rangeScript, shifted), 'binding-order', protocol), [18, 44]))
        .toEqual({ stored: '18:44' });
      for (const { target } of permutations) expect(makeUnitRepair(target, shifted, null, protocol)).toBeUndefined();
    }
  });

  it('动态日期控件保留外层别名、业务键和原有直接 setter', async () => {
    const js = 'const [day,setDay]=useState("2030-05-06"); const [other,setOther]=useState("2030-05-08");';
    const wrap = (child: string) => `<Box>{[1].map(rowId => {
      const display = day.trim();
      return ${child};
    })}</Box>`;
    const valid = '<DatePicker key={rowId} label="交付日期" value={display} onChange={setDay} />';
    const expected = compileSource(encode(protocol, js, wrap(valid)), 'binding-order', protocol);
    expect(expected.regions[0].sites[0].writes).toEqual(['day']);
    const malformed = valid.replace('label="交付日期"', 'label={true}');
    const parts = [malformed, malformed.replace('<DatePicker', '<DatePicker outsideContract'),
      malformed.replace('/>', 'outsideContract />')];
    const permutations = parts.map(part => unit(protocol, js, wrap(part), part));
    const grants = permutations.map(({ target }) => authorization(target.input));
    expect(grants[1]).toEqual(grants[0]);
    expect(grants[2]).toEqual(grants[0]);
    expect(grants[0]).toMatchObject({
      available: ['display', 'rowId'], required: ['display', 'rowId'],
      scope: {
        canDeclare: false,
        states: [{ name: 'day', setter: 'setDay', type: 'string' }],
        fixedProps: [{ type: 'DatePicker', props: ['value', 'onChange'] }],
      },
    });

    for (const { target, raw } of permutations) {
      const repair = makeUnitRepair(target, valid, null, protocol);
      expect(repair, target.input.source).toBeDefined();
      const actual = compileSource(applyRepairRecords(raw, [repair!.record]), 'binding-order', protocol);
      expect(actual).toEqual(expected);
      for (const changed of [
        valid.replace('value={display}', 'value={display + ""}'),
        valid.replace('onChange={setDay}', 'onChange={date => setDay(date.trim())}'),
        valid.replace('key={rowId}', 'key={rowId + 1}'),
      ]) {
        expect(await observedWrites(compileSource(encode(protocol, js, wrap(changed)), 'binding-order', protocol), '2030-01-02'))
          .toEqual({ day: '2030-01-02' });
        expect(makeUnitRepair(target, changed, null, protocol), changed).toBeUndefined();
      }
      expect(makeUnitRepair(target, valid.replace('onChange={setDay}', 'onChange={setOther}'), null, protocol)).toBeUndefined();
    }
  });
});
