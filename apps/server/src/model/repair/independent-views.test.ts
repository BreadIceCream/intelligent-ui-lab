import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../../packages/runtime/src/quickjs';
import { RepairSession } from './session';

function source(protocol: ModelProtocol, scripts: string | string[], jsx: string) {
  const declarations = typeof scripts === 'string' ? [scripts] : scripts;
  switch (protocol) {
    case 'json': return JSON.stringify({ blocks: [...declarations.map(js => ({ js })), { jsx }] });
    case 'legacy': return [...declarations.flatMap(js => ['```js live', js, '```']), jsx, ''].join('\n');
    case 'cfg': return [...declarations.flatMap(js => ['@@js', js, '@@end']), '@@jsx', jsx, '@@end', ''].join('\n');
  }
}

const js = 'const rows = ["甲"]; const [note, setNote] = useState("初值");';
const firstFault = '<Text wrong content={item}/>';
const secondFault = '<Text typo content={item}/>';
const dynamic = '<Box><Input label="备注" value={note} onChange={setNote}/>' +
  '{rows.map(item => <Box key={item}>' + firstFault + secondFault + '</Box>)}</Box>';

function create(protocol: ModelProtocol) {
  return new RepairSession({ mode: 'live', protocol, answerId: 'independent', question: '保留备注和活动列表。' });
}

describe.each(modelProtocols)('%s 动态槽内的独立故障', protocol => {
  it('第一个故障修复后能继续修复同槽的原有兄弟节点，并保留用户输入', async () => {
    const session = create(protocol);
    const initial = session.compile(source(protocol, js, dynamic), true).snapshot!;
    const runtime = new RuntimeController(initial.answerId, await createQuickJSEngine());
    try {
      expect(await runtime.apply(initial)).toEqual({ status: 'committed' });
      const { nodeId, eventId } = initial.bindings.find(binding => binding.state === 'note')!;
      expect(await runtime.dispatch({ type: 'input', nodeId, eventId, value: '用户输入' }, initial.version))
        .toEqual({ status: 'committed' });

      const [first] = session.targets(1);
      expect(first.input.source).toBe(firstFault);
      const firstResult = session.accept([first], [{ id: first.input.id, replacement: '<Text content={item}/>' }], initial);
      expect(session.takeDecisions()).toEqual([]);

      const [second] = session.targets(1);
      expect(second?.input.source).toBe(secondFault);
      const secondResult = session.accept([second], [{ id: second.input.id, replacement: '<Text content={item}/>' }],
        firstResult?.result.snapshot ?? initial);
      const program = secondResult?.result.snapshot;
      expect(program?.regions).toHaveLength(1);
      expect(program?.bindings).toContainEqual(expect.objectContaining({ state: 'note', nodeId, eventId }));
      expect(await runtime.apply({ ...program!, version: initial.version + 1 }, undefined, { preserveVisible: true }))
        .toEqual({ status: 'committed' });
      expect(runtime.getSnapshot().state.note).toBe('用户输入');
      expect(runtime.getSnapshot().tree?.children?.[0].children).toMatchObject([
        { type: 'Input', props: { value: '用户输入' } },
        { type: 'Box', children: [
          { type: 'Text', props: { content: '甲' } },
          { type: 'Text', props: { content: '甲' } },
        ] },
      ]);
      expect(session.incomplete).toBe(false);
    } finally {
      runtime.dispose();
    }
  });

  it('已有兄弟故障不会使新增的无效属性通过候选审核', () => {
    const session = create(protocol);
    const initial = session.compile(source(protocol, js, dynamic), true).snapshot!;
    const [target] = session.targets(1);
    expect(target.input.source).toBe(firstFault);
    const replacement = '<Text introducedFault content={item}/>';
    expect(session.accept([target], [{ id: target.input.id, replacement }], initial)).toBeUndefined();
    expect(session.takeDecisions()).toMatchObject([{ reason: 'validation' }]);
    expect(session.incomplete).toBe(true);
  });

  it('隔离的语法单元仍然拥有原有声明，不能单独删除下游读依赖', () => {
    const declarations = 'const label = "项目";';
    const broken = 'const detail = 2 + ;';
    const original = '<Text wrong content={label + detail}/>';
    const view = '<Box>' + original + '<Text content="独立说明"/></Box>';
    const raw = source(protocol, [declarations, broken], view);
    const session = create(protocol);
    const initial = session.compile(raw, true);
    const [root] = session.targets(1);
    // A 组代码块包含闭合围栏之前的原始换行，B/C 保留块内容本身。
    expect(root.input.source).toBe(protocol === 'legacy' ? broken + '\n' : broken);
    expect(session.targets(1)).toHaveLength(0);
    const restored = session.accept([root], [{ id: root.input.id, replacement: 'const detail = 2 + 3;' }], initial.snapshot);
    expect(restored?.count).toBe(1);
    expect(session.targets(1)[0]?.input).toMatchObject({ source: original, required: ['label', 'detail'] });
  });

  it.each(['content={label + detail} wrong', 'wrong content={label + detail}'])(
    '先处理被隔离的真实依赖，属性顺序不改变修复权限 %s', attributes => {
      const calculations = 'const label = "项目"; const detail = 2 * missing;';
      const view = `<Box><Text ${attributes}/><Text content="独立说明"/></Box>`;
      const session = create(protocol);
      const initial = session.compile(source(protocol, calculations, view), true).snapshot!;
      const [root] = session.targets(1);
      expect(root.input).toMatchObject({ kind: 'reference', source: 'missing', allowLiteral: true });
      expect(session.targets(1).map(target => target.input.source)).toEqual([]);

      const restored = session.accept([root], [{ id: root.input.id, replacement: '3' }], initial);
      expect(restored?.count).toBe(1);
      const [target] = session.targets(1);
      expect(target?.input).toMatchObject({ source: `<Text ${attributes}/>`, required: ['label', 'detail'] });
      const repaired = session.accept([target], [{ id: target.input.id, replacement: '<Text content={label + detail}/>' }],
        restored?.result.snapshot);
      expect(repaired?.count).toBe(1);
      expect(session.incomplete).toBe(false);
    },
  );
});
