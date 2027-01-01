import { compileSource } from '@iui/compiler';
import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { RuntimeController } from '../../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../../packages/runtime/src/quickjs';
import { renderTestProgram } from '../../render-test-program';
import { RepairSession } from './session';

type Block = readonly [kind: 'js' | 'jsx', body: string];

function source(protocol: ModelProtocol, blocks: readonly Block[], final = false): string {
  switch (protocol) {
    case 'cfg': return blocks.map(([kind, body]) => `@@${kind}\n${body}\n@@end\n`).join('');
    case 'legacy': return blocks.map(([kind, body]) => kind === 'js' ? `\`\`\`js live\n${body}\n\`\`\`\n` : `${body}\n`).join('');
    case 'json': return '{"blocks":[' + blocks.map(([kind, body]) => JSON.stringify({ [kind]: body })).join(',') + (final ? ']}' : '');
  }
}

const baseline = [
  ['js', 'const [celsius, setCelsius] = useState(20);'],
  ['jsx', '<Slider label="原有温度" value={celsius} onChange={setCelsius} />'],
  ['js', 'const first = celsius + ;'],
  ['jsx', '<Value value={first} />'],
  ['js', 'const denied = celsius * ;'],
  ['jsx', '<Value value={denied} />'],
  ['jsx', '<Text content="🧪 后续" size="large" />'],
] as const satisfies readonly Block[];

const missingLabel = ['jsx', '<Slider value={celsius} onChange={setCelsius} />'] as const;

it('允许原文分支在同一 Markdown 节点续写，保留原文、旧节点和版本顺序', async () => {
  const session = new RepairSession({ mode: 'live', protocol: 'legacy', answerId: 'continued', question: '显示读数' });
  const raw = source('legacy', [
    ['js', 'const [rate,setRate]=useState(20);'],
    ['jsx', '<Slider label="温度" value={rate} onChange={setRate}/>'],
    ['js', 'const amount=rate ** ;'],
    ['jsx', '<Value value={amount}/>'],
  ]) + '原有文字\n';
  const first = session.compile(raw).snapshot!;
  const [target] = session.targets(1);
  const proposal = session.accept([target], [{ id: target.input.id, replacement: 'rate ** 10000' }], first);
  expect(proposal).toBeDefined();
  const next = session.compile(raw + '续写文字\n', true).snapshot!;
  const backup = session.terminalBaseline(next.version);
  expect(backup?.program.version).toBe(next.version + 1);
  expect((await renderTestProgram(backup?.program))?.children?.at(-1)).toMatchObject({
    id: (await renderTestProgram(first)).children!.at(-1)!.id, type: 'Markdown', props: { content: '原有文字\n续写文字\n' },
  });
});

describe.each(modelProtocols)('%s 修复会话', protocol => {
  it('定位跨块重复声明并锁定已提交的界面，严格编译仍拒绝', async () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'hold', question: '调整温度' });
    const blocks: Block[] = [...baseline.slice(0, 2),
      ['js', 'const hint = "温度";\nconst [celsius, change] = useState(70);'],
    ];
    const initial = session.compile(source(protocol, blocks.slice(0, 2))).snapshot!;
    expect((await renderTestProgram(initial)).children?.[0].type).toBe('Slider');
    const raw = source(protocol, blocks);
    const offset = raw.indexOf('const [celsius, change]');
    const lines = raw.slice(0, offset).split('\n');
    const at = { line: lines.length, column: lines.at(-1)!.length + 1 };
    const held = session.compile(raw);
    expect(held.diagnostic).toBeUndefined();
    expect(held.diagnostics).toEqual([expect.objectContaining({ ...at, stage: 'compile', message: '同一作用域不能重复声明变量' })]);
    expect(held.snapshot).toBeUndefined();
    expect(session.incomplete).toBe(true);
    expect(session.targets(1)).toEqual([]);
    expect(session.takeDecisions()).toEqual([{ ...at, reason: 'no-safe-edit', blocker: 'boundary' }]);

    const remainder = source(protocol, [...blocks, ...baseline.slice(2)], true);
    expect(session.compile(remainder, true)).toEqual({});
    expect(session.length).toBe(remainder.length);
    expect(session.markdownDelta()).toBeUndefined();
    expect(session.terminalBaseline(initial.version)).toBeUndefined();
    expect(session.targets(1)).toEqual([]);
    expect(session.takeDecisions()).toEqual([]);
    expect(() => compileSource(source(protocol, blocks, true), 'hold', protocol)).toThrow('同一作用域不能重复声明变量');
  });

  it('先前已修复的源码区间不会改变后续冲突的原文位置', () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'earlier', question: '调整温度' });
    const blocks: Block[] = [...baseline.slice(0, 4), ['js', 'const setCelsius = 10;']];
    const initial = session.compile(source(protocol, blocks.slice(0, 4))).snapshot!;
    const [target] = session.targets(1);
    const accepted = session.accept([target], [{ id: target.input.id, replacement: 'celsius + 32' }], initial);
    expect(accepted?.count).toBe(1);
    const raw = source(protocol, blocks, true);
    const lines = raw.slice(0, raw.indexOf('const setCelsius')).split('\n');
    const at = { line: lines.length, column: lines.at(-1)!.length + 1 };
    expect(session.compile(raw, true).diagnostics).toMatchObject([at]);
    expect(session.targets(2)).toEqual([]);
    expect(session.takeDecisions()).toEqual([{ ...at, reason: 'no-safe-edit', blocker: 'boundary' }]);
    expect(session.terminalBaseline(accepted!.result.snapshot!.version)).toBeUndefined();
  });

  const interactive: Block[] = [
    ['js', 'const [count,setCount]=useState(0); const [fast,setFast]=useState(true);'],
    ['js', 'const rules={step:1}; const update=item=>{rules.step=item.flag ? 10 : 20; return "完成";};'],
    ['jsx', '<Button label="增加" onClick={()=>setCount(count+rules.step)}/>'],
    ['jsx', '<Value value={count}/>'],
  ];

  it('阻止激活改变按钮后续操作的写入，不消耗独立安全组的额度', async () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'click', question: '增加计数并导出' });
    const raw = source(protocol, [...interactive,
      ['js', 'const changed = update({flag:missing}); const text=JSON.stringify({数字});'],
      ['jsx', '<CopyButton label="导出" text={text}/>'],
    ], true);
    const first = session.compile(raw, true).snapshot!;
    const [target] = session.targets(1);
    expect(target.input.source).toBe('数字');
    expect(session.takeDecisions()).toMatchObject([{ reason: 'no-safe-edit', blocker: 'effects' }]);
    const result = session.accept([target], [{ id: target.input.id, replacement: 'count' }], first);
    expect(result?.count).toBe(1);
    const safe = { ...result!.result.snapshot!, version: first.version + 1 };
    const unsafe = compileSource(raw.replace('missing', 'fast').replace('数字}', '数字:count}'), 'click', protocol);
    for (const [program, expected] of [[unsafe, 10], [safe, 1]] as const) {
      const runtime = new RuntimeController('click', await createQuickJSEngine());
      try {
        expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
        expect(runtime.getSnapshot().state.count).toBe(0);
        const { nodeId, eventId } = program.bindings[0];
        expect(await runtime.dispatch({ type: 'click', nodeId, eventId }, program.version)).toMatchObject({ status: 'committed' });
        expect(runtime.getSnapshot().state.count).toBe(expected);
      } finally { runtime.dispose(); }
    }
  });

  it('请求在途时追加的下游外部写入也必须通过最新前缀复核', () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'late-write', question: '增加计数' });
    const blocks: Block[] = [...interactive, ['js', 'const record = {flag:missing};']];
    const first = session.compile(source(protocol, blocks)).snapshot!;
    const [target] = session.targets(1);
    expect(target.input.kind).toBe('reference');
    session.compile(source(protocol, [...blocks, ['js', 'const changed = update(record);']], true), true);
    expect(session.accept([target], [{ id: target.input.id, replacement: 'fast' }], first)).toBeUndefined();
    expect(session.takeDecisions()).toMatchObject([{ reason: 'validation' }]);
  });

  it('收尾时独立动态视图能就绪，静态根相同仍保留可提交的程序', async () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'dynamic', question: '核对明细' });
    const blocks: Block[] = [
      ['js', 'const [rate,setRate]=useState(20);'],
      ['jsx', '<Box><Text content="原有内容"/>{rows.map(row=><Text key={row} content={row}/>)}</Box>'],
      ['js', 'const amount=rate ** ;'],
      ['jsx', '<Value value={amount}/>'],
    ];
    const before = session.compile(source(protocol, blocks)).snapshot!;
    const batch = session.targets(1);
    const repaired = session.accept(batch, [{ id: batch[0].input.id, replacement: 'rate ** 10000' }], before)!;
    const candidate = { ...repaired.result.snapshot!, version: before.version + 1 };
    const latest = session.compile(source(protocol, [...blocks, ['js', 'const rows=["后到的独立明细"];']], true), true);
    const cumulative = { ...latest.snapshot!, version: candidate.version + 1 };
    const fallback = session.terminalBaseline(cumulative.version);
    expect(fallback?.program.sites).toEqual(before.sites);
    expect(fallback?.program.regions).toHaveLength(1);
    const controller = new RuntimeController('dynamic', await createQuickJSEngine());
    try {
      await expect(controller.apply(before)).resolves.toMatchObject({ status: 'committed' });
      for (const program of [candidate, cumulative]) {
        await expect(controller.apply(program, undefined, { preserveVisible: true })).resolves.toMatchObject({ status: 'rejected' });
      }
      await expect(controller.apply(fallback!.program, undefined, { preserveVisible: true })).resolves.toMatchObject({ status: 'committed' });
      const children = controller.getSnapshot().tree?.children?.[0]?.children;
      expect(children).toMatchObject([{ props: { content: '原有内容' } }, { props: { content: '后到的独立明细' } }]);
    } finally { controller.dispose(); }
  });

  it('收尾仅附加脚本注释且原文程序相同时不另发独立程序', () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'same', question: '显示温度' });
    const blocks = baseline.slice(0, 4);
    const first = session.compile(source(protocol, blocks)).snapshot!;
    const batch = session.targets(1);
    expect(session.accept(batch, [{ id: batch[0].input.id, replacement: 'celsius + 32' }], first)).toBeDefined();
    session.compile(source(protocol, [...blocks, ['js', '/* 尾注 */']], true), true);
    expect(session.terminalBaseline(first.version + 1)).toBeUndefined();
  });

  it('在三批内保留已接受内容，坐标变化后仍跳过已拒绝目标', () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'batch', question: '显示温度' });
    const firstSource = source(protocol, baseline);
    const baselineProgram = session.compile(firstSource).snapshot;
    const firstBatch = session.targets(2);
    expect(firstBatch.map(target => target.input.kind)).toEqual(['expression', 'expression']);
    const first = session.accept(firstBatch, [
      { id: firstBatch[0].input.id, replacement: 'celsius + 321' },
      { id: firstBatch[1].input.id, replacement: null },
    ], baselineProgram)!;
    expect(first.count).toBe(1);
    expect(first.result.repairs?.map(repair => repair.method)).toEqual(['model', 'local']);
    expect(session.incomplete).toBe(true);
    expect(session.targets(2)).toEqual([]);

    const secondBlocks = [...baseline, missingLabel, missingLabel];
    const secondSource = source(protocol, secondBlocks);
    const secondBaseline = session.compile(secondSource).snapshot ?? first.result.snapshot;
    const secondBatch = session.targets(3);
    expect(secondBatch.map(target => target.input.kind)).toEqual(['label', 'label']);
    const second = session.accept(secondBatch, secondBatch.map((target, index) => ({
      id: target.input.id, replacement: ['第二个温度滑块', '另一个滑块'][index],
    })), secondBaseline)!;
    expect(second.count).toBe(2);
    expect(second.result.repairs?.map(repair => repair.method)).toEqual(['model', 'local', 'model', 'model']);

    const thirdSource = source(protocol, [...secondBlocks, missingLabel], true);
    const thirdBaseline = session.compile(thirdSource, true).snapshot ?? second.result.snapshot;
    const thirdBatch = session.targets(3);
    expect(thirdBatch.map(target => target.input.kind)).toEqual(['label']);
    const third = session.accept(thirdBatch, [{ id: thirdBatch[0].input.id, replacement: '最后一个滑块' }], thirdBaseline)!;
    expect(third.count).toBe(1);
    expect(third.result.snapshot?.bindings).toHaveLength(4);
    expect(third.result.snapshot?.bindings[0]).toEqual(baselineProgram?.bindings[0]);
    expect(third.result.repairs?.map(repair => thirdSource.slice(repair.start, repair.end))).toEqual([
      'celsius +', protocol === 'json' ? '\\"large\\"' : '"large"', 'Slider', 'Slider', 'Slider',
    ]);
    const effective = applyRepairRecords(thirdSource, third.result.repairs!);
    expect(effective).toContain('celsius + 321');
    expect(effective).toContain('const denied = celsius * ;');
    expect(effective).toContain('第二个温度滑块');
    expect(effective).toContain('另一个滑块');
    expect(effective).toContain('最后一个滑块');
    expect(session.targets(3)).toEqual([]);
    expect(session.incomplete).toBe(true);
  });

  it('原子处理不连续的局部字段，保留中间字段与既有绑定', () => {
    const blocks: Block[] = [
      ['js', 'const [memory,setMemory]=useState(true);const [rank,setRank]=useState(false);'],
      ['jsx', '<Checkbox label="记忆" checked={memory} onChange={setMemory}/>'],
      ['js', 'const data=JSON.stringify({记忆,说明:"private-gap",重排});'],
      ['jsx', '<CopyButton label="配置" text={data}/>'],
    ];
    const raw = source(protocol, blocks, true);
    for (const [second, expected] of [['重排:rank', true], ['重排:memory', false], [null, false]] as const) {
      const session = new RepairSession({ mode: 'live', protocol, answerId: 'fields', question: '复制配置' });
      const initial = session.compile(raw, true).snapshot;
      expect(session.targets(1)).toHaveLength(0);
      const batch = session.targets(2);
      expect(batch.map(target => target.input.source)).toEqual(['记忆', '重排']);
      expect(JSON.stringify(batch.map(target => target.input))).not.toContain('private-gap');
      const result = session.accept(batch, [
        { id: batch[0].input.id, replacement: '记忆:memory' },
        { id: batch[1].input.id, replacement: second },
      ], initial);
      if (expected) {
        expect(result?.count).toBe(2);
        expect(applyRepairRecords(raw, result!.result.repairs!)).toBe(raw.replace('记忆,说明', '记忆: memory,说明')
          .replace(',重排}', ',重排: rank}'));
        expect(result!.result.snapshot!.bindings).toEqual(initial!.bindings);
        expect(session.incomplete).toBe(false);
      } else {
        expect(result).toBeUndefined();
        expect(session.incomplete).toBe(true);
      }
    }
  });

  it('位置不变但相邻字段上下文发生变化时拒绝迟到提议', () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'stale', question: '导出模式' });
    const raw = source(protocol, [
      ['js', 'const [mode,setMode]=useState(true); const data={a:true,模式,mode};'],
      ['jsx', '<Text>记录</Text>'],
    ], true);
    session.compile(raw);
    const batch = session.targets(1);
    expect(batch[0].input.context?.before).toBe('a');
    const changed = session.compile(raw.replace('a:true', 'b:true'), true);
    expect(session.accept(batch, [{ id: batch[0].input.id, replacement: '模式:mode' }], changed.snapshot)).toBeUndefined();
    expect(session.takeDecisions()).toMatchObject([{ reason: 'stale' }]);
    expect(session.incomplete).toBe(true);
  });

  it('整批失败后仍可调度独立目标，且不会重试已领取的目标', () => {
    const session = new RepairSession({ mode: 'live', protocol, answerId: 'failed', question: '显示温度' });
    const initial = session.compile(source(protocol, baseline)).snapshot;
    const first = session.targets(1);
    expect(first).toHaveLength(1);
    expect(session.accept(first, [{ id: first[0].input.id, replacement: 'false' }], initial)).toBeUndefined();
    const second = session.targets(1);
    expect(second).toHaveLength(1);
    expect(second[0].input.id).not.toBe(first[0].input.id);
    expect(session.targets(1)).toEqual([]);
  });
});
