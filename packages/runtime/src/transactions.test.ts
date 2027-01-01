import { expect, it } from 'vitest';
import { evaluateActionWrite } from './event-writes';
import { createQuickJSEngine } from './quickjs';

const event = { type: 'click', eventId: 'a', nodeId: 'b' } as const;
const state = { n: 2, rows: [1, 2], other: false };
async function run(record: string) {
  const source = 'return { $changes: ' + record + ' };';
  return evaluateActionWrite(await createQuickJSEngine(), state, { transaction: true, source, writes: ['n', 'rows'] }, 'n', event);
}
it('只接收本次实际写入，保持未触及的状态', async () => {
  expect(await run('{}')).toEqual({ ok: true, nextState: state });
  expect(await run('{rows:[3]}')).toEqual({ ok: true, nextState: { ...state, rows: [3] } });
  expect(await run('{n:4,rows:[3]}')).toEqual({ ok: true, nextState: { ...state, n: 4, rows: [3] } });
});
it.each(['[]','{n:4,other:true}', '{n:4,unknown:1}', '{n:4,rows:true}', '{n:4,$event:0}', '{n:4,rows:[Infinity]}'])('拒绝整份非法草案 %s', async draft => {
  expect((await run(draft)).ok).toBe(false);
  expect(state).toEqual({ n: 2, rows: [1, 2], other: false });
});

it('历史动作按自身的明确输出范围执行，不得把事务格式用作替代输出', async () => {
  const engine = await createQuickJSEngine();
  const saved = { source: 'return {n:state.n+1}', writes: ['n'] };
  expect(await evaluateActionWrite(engine, state, saved, 'n', event))
    .toEqual({ ok: true, nextState: { ...state, n: 3 } });
  for (const source of ['return {n:3,other:true}', 'return {$changes:{n:3}}']) {
    expect((await evaluateActionWrite(engine, state, { ...saved, source }, 'n', event)).ok).toBe(false);
  }
});
