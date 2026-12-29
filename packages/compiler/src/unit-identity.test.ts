import { parseSource } from '@iui/parser';
import { expect, it } from 'vitest';
import { createIdentityPlan } from './identity';

it.each([
  ['<Tooltip label="x" content="q"><Icon name="info"/></Tooltip>', '<Tooltip label="x" content="q"/>', 2, 0],
  ['<Input label="X"/>', '<Row><Input label="X"/><Text content="x"/></Row>', 1, 1],
] as const)('结构性修复保留后文的节点和事件编号 %s', (before, replacement, nodes, events) => {
  const start = '<Card>'.length;
  const source = (target: string) => '<Card>' + target + '<Input label="后文"/></Card>\n结尾\n';
  const original = createIdentityPlan(parseSource(source(before), true));
  const changed = createIdentityPlan(parseSource(source(replacement), true), [
    { start, end: start + replacement.length, originalStart: 17, reserved: { nodes, events } },
  ]);
  expect(changed.elements.get(start)?.nodeId).toBe('ru17_0');
  expect(changed.elements.get(start + replacement.length)).toEqual(original.elements.get(start + before.length));
  expect([...changed.markdown.values()]).toEqual([...original.markdown.values()]);
});
