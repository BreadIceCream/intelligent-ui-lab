import { expect, it } from 'vitest';
import { maxTemplateDepth } from '@iui/protocol';
import { outputBudget, uiBudget, uiEntries } from './engine';
import { readCollectionKinds, readOutputValues, readPackedOutputs } from './output-values';
import { createQuickJSEngine } from './quickjs';

const ui = { $ui: 'ui' } as const;

it('界面单独计量，普通状态、事件和命名值不能借用树的预算', () => {
  const content = '界'.repeat(Math.ceil(outputBudget / 3));
  const tree = { id: 's', type: 'Text', props: { content } };
  expect(readCollectionKinds({ ordinary: 'ui' }, ['ordinary'])).toBeUndefined();
  expect(readOutputValues({ $ui: tree }, ['$ui'], ui).ok).toBe(true);
  expect(readOutputValues({ $ui: tree, ordinary: content }, ['$ui', 'ordinary'], ui))
    .toEqual({ ok: false, code: 'limit' });
  expect(readPackedOutputs(JSON.stringify({ $ui: tree }), ['$ui'], { $ui: 'data' }).ok).toBe(false);
  expect(readOutputValues({ $ui: { content: '界'.repeat(Math.ceil(uiBudget / 3)) } }, ['$ui'], ui))
    .toEqual({ ok: false, code: 'limit' });
  expect(readOutputValues({ $ui: Array(uiEntries + 1).fill(0) }, ['$ui'], ui))
    .toEqual({ ok: false, code: 'limit' });
});

it('隔离执行与接收端允许 64 层组件，拒绝超深纯数据和访问器', async () => {
  const engine = await createQuickJSEngine();
  const source = (depth: number) => [
    'let tree={id:"text",type:"Text",props:{content:"读数"}};',
    'for(let i=1;i<' + depth + ';i++)tree={id:String(i),type:"Box",props:{},children:[tree]};',
    'return {$ui:tree};',
  ].join('\n');
  try {
    const result = await engine.evaluate(source(maxTemplateDepth), {}, ['$ui'], ui);
    expect(result.$ui).toMatchObject({ type: 'Box', id: '63' });
    await expect(engine.evaluate(source(maxTemplateDepth + 8), {}, ['$ui'], ui)).rejects.toBeDefined();
    await expect(engine.evaluate('return {$ui:{get children(){ return [] }}}', {}, ['$ui'], ui))
      .rejects.toMatchObject({ code: 'output' });
  } finally { engine.dispose(); }
});
