import { compileSource } from '@iui/compiler';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../../packages/runtime/src/quickjs';
import { RepairSession } from './session';

type Block = readonly [kind: 'js' | 'jsx', body: string];

function source(protocol: ModelProtocol, blocks: readonly Block[], final = false): string {
  switch (protocol) {
    case 'cfg': return blocks.map(([kind, body]) => `@@${kind}\n${body}\n@@end\n`).join('');
    case 'legacy': return blocks.map(([kind, body]) => kind === 'js' ? `\`\`\`js live\n${body}\n\`\`\`\n` : `${body}\n`).join('');
    case 'json': return '{"blocks":[' + blocks.map(([kind, body]) => JSON.stringify({ [kind]: body })).join(',') + (final ? ']}' : '');
  }
}

const prompt = '能编辑负责人，确认提示仍能查看，保留备注和最新读数。';
const intro = ['js', 'const [group, setGroup] = useState("读者"); const [note, setNote] = useState("🧪");'] as const;
const owner = '<Input label="负责人" value="林" onChange={()=>setGroup(group)}/>';
const ownerFix = { setup: 'const [owner,setOwner] = useState("林");', replacement: '<Input label="负责人" value={owner} onChange={setOwner}/>' };
const note = '<Input label="备注" value={note} onChange={setNote}/>';
const tooltip = '<Tooltip label="说明" content="计算依据"><Icon name="info" /></Tooltip>';
const tooltipFix = '<Tooltip label="说明" content="计算依据"/>';
const after = ['jsx', '<Value value={42} />'] as const;
function create(protocol: ModelProtocol) {
  return new RepairSession({ mode: 'live', protocol, answerId: 'scope', question: prompt });
}

describe.each(modelProtocols)('%s 结构性修复', protocol => {
  it('按正确的原文边界插入声明并保留用户已填的备注、其他状态和后文', async () => {
    const session = create(protocol);
    const partial = [intro, ['jsx', '<Card>' + owner + note + '</Card>']] as const;
    const raw = source(protocol, [...partial, after], true);
    const first = session.compile(source(protocol, partial)).snapshot!;
    expect(first.states).toEqual({ group: '读者', note: '🧪' });
    const [target] = session.targets(1);
    expect(target?.input).toMatchObject({ kind: 'unit', source: owner, scope: { canDeclare: true, language: 'jsx' } });
    const current = session.compile(raw, true).snapshot!;
    const runtime = new RuntimeController('scope', await createQuickJSEngine());
    try {
      expect((await runtime.apply(current)).status).toBe('committed');
      const { eventId, nodeId } = current.bindings.find(b => b.state === 'note')!;
      expect((await runtime.dispatch({ type: 'input', eventId, nodeId, value: '进行中' }, current.version)).status).toBe('committed');
      const accepted = session.accept([target], [{ id: target.input.id, ...ownerFix }], current);
      expect(accepted?.count).toBe(1);
      const { repairs, snapshot } = accepted!.result;
      expect(repairs).toHaveLength(1);
      expect(repairs![0].setup!.at).toBe(source(protocol, [intro]).length + Number(protocol === 'json'));
      const effective = applyRepairRecords(raw, repairs!);
      expect(compileSource(effective, 'scope', protocol).states).toEqual({ group: '读者', note: '🧪', owner: '林' });
      expect(snapshot!.bindings.find(b => b.state === 'note')).toMatchObject({ eventId, nodeId });
      const next = { ...snapshot!, version: current.version + 1 };
      expect((await runtime.apply(next, undefined, { preserveVisible: true })).status).toBe('committed');
      expect(runtime.getSnapshot().state).toEqual({ group: '读者', note: '进行中', owner: '林' });
      const field = next.bindings.find(b => b.state === 'owner')!;
      expect(field.nodeId).toMatch(/^ru\d+_0$/);
      expect((await runtime.dispatch({ type: 'input', eventId: field.eventId, nodeId: field.nodeId, value: '周' }, next.version)).status).toBe('committed');
      expect(runtime.getSnapshot().state).toEqual({ group: '读者', note: '进行中', owner: '周' });
      expect(session.incomplete).toBe(false);
    } finally { runtime.dispose(); }
  });

  it('已授权原文不能被同位置不同内容替换，仍可继续追加有效后文', () => {
    const session = create(protocol);
    const blocks = [intro, ['jsx', '<Card>' + owner + note + '</Card>']] as const;
    const raw = source(protocol, blocks);
    const initial = session.compile(raw).snapshot!;
    const batch = session.targets(1);
    expect(session.accept(batch, [{ id: batch[0].input.id, ...ownerFix }], initial)?.count).toBe(1);
    const changed = session.compile(raw.replace('负责人', '联系人'));
    expect(changed.diagnostic?.stage).toBe('input');
    expect(changed.snapshot).toBeUndefined();
    const final = source(protocol, [...blocks, after], true);
    const next = session.compile(final, true);
    expect(next.snapshot?.states.owner).toBe('林');
    expect(next.repairs).toHaveLength(1);
    expect(compileSource(applyRepairRecords(final, next.repairs!), 'scope', protocol).states).toEqual(next.snapshot?.states);
  });

  it('删减错误组件子树、恢复另一个控件与确定性修复共存，不重排无关标识', () => {
    const session = create(protocol);
    const block = '<Card>' + tooltip + owner + note + '<Text size="unknown" content="后文" /></Card>';
    const raw = source(protocol, [intro, ['jsx', block]], true);
    const first = session.compile(raw, true).snapshot!;
    const one = session.targets(3);
    expect(one.map(t => t.input.source)).toEqual([tooltip]);
    const repaired = session.accept(one, [{ id: one[0].input.id, replacement: tooltipFix, setup: null }], first);
    expect(repaired?.count).toBe(1);
    const two = session.targets(3);
    expect(two.map(t => t.input.source)).toEqual([owner]);
    const second = session.accept(two, [{ id: two[0].input.id, ...ownerFix }], repaired?.result.snapshot);
    expect(second?.count).toBe(1);
    const { repairs, snapshot } = second!.result;
    expect(repairs!.map(x => x.method)).toEqual(['model', 'model', 'local']);
    expect(compileSource(applyRepairRecords(raw, repairs!), 'scope', protocol).states.owner).toBe('林');
    expect(snapshot!.bindings.find(b => b.state === 'note')!.eventId).toEqual(first.bindings[0].eventId);
    expect(session.incomplete).toBe(false);
  });

  it.each([
    ['jsx', '<Text content={owner}/>'],
    ['jsx', '<Input label="另一处" value="其他" onChange={setOwner}/>'],
    ['js', 'const description = owner + "!";'],
  ] as const)('新增状态不能捕获修复期间到达的其他自由引用 %s %s', (kind, body) => {
    const session = create(protocol);
    const partial = [intro, ['jsx', '<Card>' + owner + note + '</Card>']] as const;
    const initial = session.compile(source(protocol, partial)).snapshot;
    const targets = session.targets(1);
    const current = session.compile(source(protocol, [...partial, [kind, body]], true), true).snapshot ?? initial;
    expect(session.accept(targets, [{ id: targets[0].input.id, ...ownerFix }], current)).toBeUndefined();
    expect(session.incomplete).toBe(true);
  });

  it('同名的局部形参、非计算属性和文本不占用全局状态名', () => {
    const session = create(protocol);
    const raw = source(protocol, [intro, ['jsx', '<Card>' + owner + note + '</Card>'],
      ['js', 'const display = [{owner:"owner"}].map(owner => owner.owner).join(",");'],
      ['jsx', '<Text content={["owner"].map(owner => owner).join(",") + display}/>']], true);
    const initial = session.compile(raw, true).snapshot;
    const targets = session.targets(1);
    const result = session.accept(targets, [{ id: targets[0].input.id, ...ownerFix }], initial);
    expect(result?.result.snapshot?.states.owner).toBe('林');
    expect(session.incomplete).toBe(false);
  });

  it('没有授权声明时不接受额外声明或移除功能，过期重名不覆盖后文', () => {
    for (const [original, fix, suffix] of [
      [tooltip, { replacement: tooltipFix, setup: ownerFix.setup }, after],
      [owner, { replacement: '<Text content="负责人"/>', setup: null }, after],
      [owner, ownerFix, ['js', 'const [owner,setOwner]=useState("后文");']],
    ] as const) {
      const session = create(protocol);
      const partial = [intro, ['jsx', '<Card>' + original + note + '</Card>']] as const;
      session.compile(source(protocol, partial));
      const targets = session.targets(1);
      expect(targets).toHaveLength(1);
      const current = session.compile(source(protocol, [...partial, suffix], true), true).snapshot;
      expect(session.accept(targets, [{ id: targets[0].input.id, ...fix }], current)).toBeUndefined();
      expect(session.incomplete).toBe(true);
    }
  });
});

it.each(modelProtocols)('先修另一处并在本块前插入声明后，%s 纠错仍绑定同一原文范围', protocol => {
  const session = create(protocol);
  const raw = source(protocol, [intro, ['jsx', '<Card>' + tooltip + owner + note + '</Card>']], true);
  const before = session.compile(raw, true).snapshot;
  const [one] = session.targets(1);
  expect(one.input.source).toBe(tooltip);
  expect(session.accept([one], [{ id: one.input.id, replacement: '<Tooltip', setup: null }], before)).toBeUndefined();
  const [two] = session.targets(1);
  expect(two.input.source).toBe(owner);
  const second = session.accept([two], [{ id: two.input.id, ...ownerFix }], before);
  expect(second?.count).toBe(1);
  const correction = session.targets(1);
  expect(correction).toHaveLength(1);
  expect(correction[0].input.scope?.feedback).toMatch(/JSX/);
  expect(correction[0].input.source).toBe(tooltip);
  const result = session.accept(correction, [{ id: correction[0].input.id, replacement: tooltipFix, setup: null }],
    second!.result.snapshot);
  expect(result?.count).toBe(1);
  expect(result!.result.repairs![0].start).toBe(raw.indexOf('<Tooltip'));
  expect(compileSource(applyRepairRecords(raw, result!.result.repairs!), 'scope', protocol).states.owner).toBe('林');
  expect(session.incomplete).toBe(false);
});
