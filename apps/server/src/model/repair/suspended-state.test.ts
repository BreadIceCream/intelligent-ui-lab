import { compileSource, inspectPlan, SourceCompiler } from '@iui/compiler';
import { modelProtocols } from '@iui/protocol';
import { expect, it } from 'vitest';
import { encodeExample, type OutputBlock } from '../formats';
import { preservesPlan } from './overlay';

it.each(modelProtocols)('%s compares nested state through the same validation path before and after a hold', protocol => {
  const id = 'record-continuity';
  const steps: OutputBlock[] = [
    { kind: 'js', body: [
      'const [notes,setNotes]=useState("草稿");',
      'const [rows,setRows]=useState([{name:"甲", nested:{id:"a", done:false}}]);',
    ].join('\n') },
    { kind: 'jsx', body: '<Input label="输入" value={notes} onChange={setNotes}/>' },
  ];
  const ready = inspectPlan(compileSource(encodeExample(protocol, steps), id, protocol));
  const full = encodeExample(protocol, [
    ...steps,
    { kind: 'js', body: 'const data={rows,备注}; const text=JSON.stringify(data);' },
    { kind: 'jsx', body: '<Text content={text}/>' },
  ]);
  const compiler = new SourceCompiler(id, { recover: true, protocol });
  const hold = compiler.replace(full, true);
  expect(hold.suspended).toBe(true);
  expect(hold.snapshot).toBeUndefined();
  const states = compiler.suspendedStates!;
  expect(states).toStrictEqual(ready.states);
  const candidate = inspectPlan(compileSource(full.replace('备注}', '备注: notes}'), id, protocol));
  expect(preservesPlan(ready, candidate, states)).toBe(true);

  const changed = structuredClone(candidate);
  changed.states.rows = [{ name: '甲', nested: { id: 'a', done: true } }];
  expect(preservesPlan(ready, changed, states)).toBe(false);
  expect(preservesPlan(ready, changed, changed.states)).toBe(false);
  const injected = structuredClone(candidate);
  injected.states.extra = '未经声明';
  expect(preservesPlan(ready, injected, states)).toBe(false);
  expect(preservesPlan(undefined, injected, states)).toBe(false);
});
