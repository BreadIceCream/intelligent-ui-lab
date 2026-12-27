import { applyRepairRecords, modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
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

describe.each(modelProtocols)('%s 修复会话', protocol => {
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
