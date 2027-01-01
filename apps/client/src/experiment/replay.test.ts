import { componentTypes, maxRepairDecisions, type ProgramSnapshot, type RepairReason, type RepairRecord, type UIEvent } from '@iui/protocol';
import { RuntimeController } from '@iui/runtime';
import { expect, it, vi } from 'vitest';
import { runtimeFailureCases } from '../../../../fixtures/runtime-authoring';
import { compileSource } from '../../../../packages/compiler/src/index';
import { createQuickJSEngine } from '../../../../packages/runtime/src/quickjs';
import { ExperimentJournal, serializeReplay, serializeSummary, summarizeExperiment } from './journal';
import { parseExperiment, readReplaySource, replayExperiment } from './replay';
import { experimentFormat, maxExperimentBytes, maxExperimentSteps, type ExperimentStep, type OperationResult, type RecordedStreamMessage } from './types';

const answerId = 'test-replay';
const envelope = { schemaVersion: 1, answerId } as const;
const meta = { answerId, mode: 'live', protocol: 'legacy' } as const;

function source(script: string, view: string) {
  return ['```js live', script, '```', view].join('\n');
}

const sliderSource = source(
  'const [days, setDays] = useState(7); const result = days === 5 ? Infinity : days;',
  '<Slider label="天数" value={days} onChange={setDays} />\n<Value value={result} tone={days === 6 ? "unknown" : "accent"} />',
);

async function controller() {
  return new RuntimeController(answerId, await createQuickJSEngine(), { recoverAppearance: true });
}

async function publish(journal: ExperimentJournal, runtime: RuntimeController, program: ProgramSnapshot) {
  const result = await runtime.apply(program);
  expect(result.status).toBe('committed');
  journal.stream({ ...envelope, type: 'program.snapshot', program }, {
    result, snapshot: runtime.getSnapshot(), durationMs: 0,
  });
}

async function interact(journal: ExperimentJournal, runtime: RuntimeController, version: number, event: UIEvent) {
  const result = await runtime.dispatch(event, version);
  journal.input(event, version, { result, snapshot: runtime.getSnapshot(), durationMs: 0 });
  return result;
}

function stream(message: RecordedStreamMessage): ExperimentStep {
  return { kind: 'stream', atMs: 0, message };
}

it('replays interleaved versions and terminal interactions with no progress callback', async () => {
  const original = await controller();
  const replay = await controller();
  const journal = new ExperimentJournal(meta);
  const initial = compileSource(sliderSource, answerId, 'legacy');
  const extended = { ...compileSource(sliderSource + '\n<Text>继续输入</Text>', answerId, 'legacy'), version: 2 };
  const change = (program: ProgramSnapshot, value: number) => {
    const { nodeId, eventId } = program.bindings[0];
    return interact(journal, original, program.version, { type: 'change', nodeId, eventId, value });
  };
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    journal.stream({ ...envelope, type: 'answer.start' });
    journal.stream({ ...envelope, type: 'model.delta', delta: sliderSource });
    await publish(journal, original, initial);
    await change(initial, 6);
    const recoveries = original.getSnapshot().visualRecoveries;
    expect(recoveries).toHaveLength(1);
    await publish(journal, original, extended);
    journal.stream({ ...envelope, type: 'answer.complete', usage: { inputTokens: 0, outputTokens: 62 } });
    journal.finish('complete');
    expect(await change(extended, 5)).toMatchObject({ status: 'rejected', diagnostic: { phase: 'output' } });
    expect(original.getSnapshot().state.days).toBe(6);
    expect(original.getSnapshot().visualRecoveries).toEqual(recoveries);
    await change(extended, 7);

    const record = parseExperiment(serializeReplay(journal.getSnapshot()));
    expect(await replayExperiment(record, replay, new AbortController().signal)).toEqual({ operations: 5, mismatches: 0 });
    expect(replay.getSnapshot()).toMatchObject({
      version: 2, state: { days: 7 }, stateRevision: 2, eventCount: 2, diagnostic: null, visualRecoveryCount: 0,
    });
    expect(replay.getSnapshot().tree).toEqual(original.getSnapshot().tree);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    original.dispose();
    replay.dispose();
  }
});

it('locates the current binding for a stable dynamic node even when the remembered counter differs', async () => {
  const original = await controller();
  const replay = await controller();
  const journal = new ExperimentJournal(meta);
  const program = compileSource(source(
    'const [rows, setRows] = useState([{ id: 1, name: "甲" }]);',
    '<List>{rows.map(row => <Button key={row.id} label={row.name} onClick={() => setRows([])} />)}</List>',
  ), answerId, 'legacy');
  try {
    journal.stream({ ...envelope, type: 'answer.start' });
    await publish(journal, original, program);
    const button = original.getSnapshot().tree?.children?.[0].children?.[0];
    if (button?.type !== 'Button') throw new Error('缺少动态按钮');
    journal.finish('cancelled');
    expect(await interact(journal, original, program.version, {
      type: 'click', nodeId: button.id, eventId: button.props.onClick,
    })).toEqual({ status: 'committed' });
    const serialized = serializeReplay(journal.getSnapshot()).replace(button.props.onClick, 'dynamic_400');
    const record = parseExperiment(serialized);
    const [region, path] = JSON.parse(button.id) as [string, [number, string | null][]];
    for (const patch of [
      { nodeId: JSON.stringify(['foreign-region', path]) },
      { nodeId: JSON.stringify([region, [[program.regions[0].sites.length, path[0][1]]]]) },
      { type: 'input', value: 'unauthorized' },
    ]) {
      const file = JSON.parse(serialized);
      const input = file.steps.find((step: ExperimentStep) => step.kind === 'input');
      Object.assign(input.event, patch);
      expect(() => parseExperiment(JSON.stringify(file))).toThrow(/控件绑定不匹配/);
    }
    const progress = vi.fn();
    expect(await replayExperiment(record, replay, new AbortController().signal, progress)).toEqual({ operations: 2, mismatches: 0 });
    expect(progress.mock.calls).toEqual([[1], [2]]);
    expect(replay.getSnapshot().state.rows).toEqual([]);
  } finally {
    original.dispose();
    replay.dispose();
  }
});

it('replays a labelled choice, a numeric interval, a string selection and a panel change without accepting forged payloads', async () => {
  const original = await controller();
  const replay = await controller();
  const journal = new ExperimentJournal(meta);
  const program = compileSource(source(
    ['const [duration, setDuration] = useState("25");', 'const [span, setSpan] = useState([1, 5]);',
      'const [colors, setColors] = useState([]);', 'const [panel, setPanel] = useState("概况");'].join('\n'),
    [
      '<Combobox label="运行时长" options={[{label:"25 分钟",value:"25"},{label:"30 分钟",value:"30"}]} value={duration} onChange={setDuration}/>',
      '<RangeSlider label="区间" min={0} max={10} value={span} onChange={setSpan}/>',
      '<MultiSelect label="颜色" options={["红","蓝"]} value={colors} onChange={setColors}/>',
      '<Tabs label="详情" options={["概况","明细"]} value={panel} onChange={setPanel}><Text>概况</Text><Text>明细</Text></Tabs>',
      '<Value value={Number(duration) + (span[1] - span[0]) * colors.length}/>',
    ].join('\n'),
  ), answerId, 'legacy');
  try {
    journal.stream({ ...envelope, type: 'answer.start' });
    await publish(journal, original, program);
    journal.stream({ ...envelope, type: 'answer.complete' });
    journal.finish('complete');
    function target(state: string) {
      const { nodeId, eventId } = program.bindings.find(item => item.state === state)!;
      return { nodeId, eventId };
    }
    const colors = ['红', '蓝'];
    for (const event of [
      { type: 'select', ...target('duration'), value: '30' },
      { type: 'range', ...target('span'), value: [2, 9] },
      { type: 'multiSelect', ...target('colors'), value: colors },
      { type: 'select', ...target('panel'), value: '明细' },
    ] satisfies UIEvent[]) {
      expect(await interact(journal, original, 1, event)).toEqual({ status: 'committed' });
    }
    colors.length = 0;
    const text = serializeReplay(journal.getSnapshot());
    const record = parseExperiment(text);
    expect(await replayExperiment(record, replay, new AbortController().signal)).toEqual({ operations: 5, mismatches: 0 });
    expect(replay.getSnapshot().state).toEqual({ duration: '30', span: [2, 9], colors: ['红', '蓝'], panel: '明细' });
    expect(replay.getSnapshot().tree?.children?.at(-1)?.props).toMatchObject({ value: 44 });
    expect(replay.getSnapshot().tree).toEqual(original.getSnapshot().tree);
    for (const patch of [{ type: 'multiSelect', value: ['2', '9'] }, { value: [2] }, { value: ['2', '9'] }, { extra: true }]) {
      const file = JSON.parse(text);
      const input = file.steps.find((step: ExperimentStep) => step.kind === 'input' && step.event.type === 'range');
      Object.assign(input.event, patch);
      expect(() => parseExperiment(JSON.stringify(file))).toThrow(/事件|输入/);
    }
  } finally {
    original.dispose();
    replay.dispose();
  }
});

function completeRecord(steps: readonly ExperimentStep[] = []) {
  return {
    ...meta, format: experimentFormat, phase: 'complete', elapsedMs: 0, truncated: false,
    steps: [stream({ ...envelope, type: 'answer.start' }), ...steps, stream({ ...envelope, type: 'answer.complete' })],
  };
}

it('拒绝内含第一版程序的实验回放文件', () => {
  const initial = initialStep();
  const file = completeRecord();
  const old = {
    ...initial,
    message: { ...initial.message, program: { ...runtimeFailureCases.wrongSchema, answerId } },
  };
  expect(() => parseExperiment(JSON.stringify({ ...file, steps: [file.steps[0], old, file.steps[1]] })))
    .toThrow('回放文件包含第一版程序');
});

const decision = (reason: RepairReason, line = 1, column = 1) => ({ ...envelope, type: 'repair.decision', reason, line, column } as const);
const lookup = { ...envelope, type: 'model.lookup', components: ['Slider'], elapsedMs: 24 } as const;

it('脱机运行有查阅和旧版无查阅记录，缺失的查阅回执保持未知', async () => {
  const initial = initialStep();
  const delta = stream({ ...envelope, type: 'model.delta', delta: sliderSource });
  const mainUsage = { inputTokens: 2, outputTokens: 3 };
  const knownUsage = { inputTokens: 7, outputTokens: 1 };
  const lookupSteps = [
    stream({ ...lookup, usage: knownUsage }), stream({ ...lookup, components: ['Value'] }), stream({ ...lookup, usage: knownUsage }),
  ];
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    for (const lookups of [[], lookupSteps]) {
      const file = completeRecord([...lookups, delta, initial]);
      file.steps[file.steps.length - 1] = stream({ ...envelope, type: 'answer.complete', usage: mainUsage });
      const record = parseExperiment(JSON.stringify(file));
      expect(record.format).toBe(experimentFormat);
      expect(record.steps).toEqual(file.steps);
      expect(readReplaySource(record)).toEqual({ rawText: sliderSource, recovery: null, version: initial.message.program.version });
      expect(summarizeExperiment(record)).toMatchObject({
        mainUsage, totalUsage: lookups.length ? null : mainUsage,
        lookupBatches: lookups.length ? [
          { components: ['Slider'], elapsedMs: 24, usage: knownUsage },
          { components: ['Value'], elapsedMs: 24 },
          { components: ['Slider'], elapsedMs: 24, usage: knownUsage },
        ] : [],
      });
      const replay = await controller();
      try {
        expect(await replayExperiment(record, replay, new AbortController().signal)).toEqual({ operations: 1, mismatches: 0 });
        expect(replay.getSnapshot().state).toEqual({ days: 7 });
      } finally {
        replay.dispose();
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('拒绝伪造、混排或离线来源的查阅帧', () => {
  const frame = stream(lookup);
  const file = completeRecord();
  const diagnostic = stream({ ...envelope, type: 'diagnostic', stage: 'model', line: 1, message: '诊断' });
  const delta = stream({ ...envelope, type: 'model.delta', delta: sliderSource });
  const [start, complete] = file.steps;
  for (const steps of [
    [frame, start, complete],
    [start, diagnostic, frame, complete],
    [start, delta, frame, complete],
    [start, initialStep(), frame, complete],
    [start, complete, frame],
  ]) {
    expect(() => parseExperiment(JSON.stringify({ ...file, steps }))).toThrow(/流消息顺序|查阅顺序/);
  }
  expect(() => parseExperiment(JSON.stringify({ ...completeRecord([frame]), mode: 'mock' }))).toThrow(/不接受组件文档查阅/);
  expect(() => parseExperiment(JSON.stringify(completeRecord([frame, frame, frame])))).toThrow(/查阅已结束/);
  expect(() => parseExperiment(JSON.stringify(completeRecord([
    stream({ ...lookup, components: componentTypes }), frame,
  ])))).toThrow(/查阅已结束/);

  for (const patch of [
    { answerId: 'foreign-answer' }, { components: ['Slider', 'Slider'] }, { elapsedMs: -1 },
    { usage: { inputTokens: 2 } }, { reasoning: '伪造的隐藏内容' },
  ]) {
    const forged = { ...frame, message: { ...lookup, ...patch } } as ExperimentStep;
    expect(() => parseExperiment(JSON.stringify(completeRecord([forged])))).toThrow(/无效的流消息/);
  }
});

it('回放保留新决策的位置和顺序，旧记录仍可运行且两者均无需访问模型', async () => {
  const initial = initialStep();
  const delta = stream({ ...envelope, type: 'model.delta', delta: '😀对象\r\n第二行' });
  const record = completeRecord([
    delta, stream(decision('no-safe-edit', 1, 3)), initial,
    stream({ ...envelope, type: 'repair.status', status: 'pending', count: 2, elapsedMs: 0 }),
    stream(decision('declined', 2, 1)), stream(decision('validation', 2, 2)),
    stream({ ...envelope, type: 'repair.status', status: 'rejected', count: 2, elapsedMs: 1 }),
  ]);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    for (const file of [completeRecord([initial]), record]) {
      const replay = await controller();
      try {
        const parsed = parseExperiment(JSON.stringify(file));
        expect(parsed.steps).toEqual(file.steps);
        expect(await replayExperiment(parsed, replay, new AbortController().signal)).toEqual({ operations: 1, mismatches: 0 });
        expect(replay.getSnapshot().state).toEqual({ days: 7 });
      } finally {
        replay.dispose();
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('导入前拒绝修复决策的伪造归属、内容、时序、原文位置和超量记录', () => {
  const raw = '😀坏\r\n第二行' + '字'.repeat(maxRepairDecisions);
  const delta = stream({ ...envelope, type: 'model.delta', delta: raw });
  const valid = stream(decision('disabled'));
  const pending = stream({ ...envelope, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 });
  const candidate = stream({ ...envelope, type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 1 });
  const repairs = stream({ ...envelope, type: 'repair.records', version: 1, repairs: [
    { method: 'model', code: 'model.reference', start: 2, end: 3, replacement: '可用', line: 1, column: 3 },
  ] });
  for (const patch of [{ reason: 'unknown' }, { source: '伪造附加信息' }, { answerId: 'another-answer' }, { line: 0 }, { column: 1.5 }]) {
    const message = { ...decision('disabled'), ...patch } as RecordedStreamMessage;
    expect(() => parseExperiment(JSON.stringify(completeRecord([delta, stream(message)])))).toThrow(/无效的流消息/);
  }
  const invalid = [
    { record: { ...completeRecord([valid]), mode: 'mock' }, error: /不接受修复决策/ },
    { record: completeRecord([valid, delta]), error: /原文不匹配/ },
    { record: completeRecord([delta, stream(decision('waiting', 1, 2))]), error: /原文不匹配/ },
    { record: completeRecord([delta, stream(decision('waiting', 1, 4))]), error: /原文不匹配/ },
    { record: completeRecord([delta, stream(decision('waiting', 3))]), error: /原文不匹配/ },
    { record: completeRecord([delta, stream(decision('invalid-edit'))]), error: /批次顺序/ },
    { record: completeRecord([delta, pending, valid]), error: /批次顺序/ },
    { record: completeRecord([delta, pending, candidate, stream(decision('stale'))]), error: /流消息顺序/ },
    { record: completeRecord([delta, pending, candidate, repairs, stream(decision('validation'))]), error: /流消息顺序/ },
    { record: completeRecord([delta, ...Array.from({ length: maxRepairDecisions + 1 }, (_, index) =>
      stream(decision('no-safe-edit', 2, index + 1)))]), error: /超过数量限制/ },
  ];
  for (const { record, error } of invalid) expect(() => parseExperiment(JSON.stringify(record))).toThrow(error);
});

it('明确拒绝夹带临时正文的实验记录', () => {
  const good = completeRecord();
  const frame = { ...envelope, type: 'markdown.delta', offset: 0, delta: '临时正文' };
  const file = {
    ...good, protocol: 'cfg',
    steps: [good.steps[0], { kind: 'stream', atMs: 0, message: frame }, good.steps[1]],
  };
  expect(() => parseExperiment(JSON.stringify(file))).toThrow(/临时正文/);
});

it('回放拒绝伪造的临时查阅开始帧，即使有对应回执', () => {
  const file = completeRecord([stream(lookup)]);
  const pending = { kind: 'stream', atMs: 0, message: { ...envelope, type: 'model.lookup.start' } };
  expect(() => parseExperiment(JSON.stringify({ ...file, steps: [file.steps[0], pending, ...file.steps.slice(1)] })))
    .toThrow(/临时组件查阅/);
});

function initialStep(): Extract<ExperimentStep, { kind: 'stream' }> & {
  message: Extract<RecordedStreamMessage, { type: 'program.snapshot' }>;
  result: OperationResult;
} {
  const program = compileSource(sliderSource, answerId, 'legacy');
  return {
    kind: 'stream', atMs: 0, message: { ...envelope, type: 'program.snapshot', program },
    result: {
      status: 'committed', durationMs: 0, stateRevision: 0, eventCount: 0, changes: { days: 7 }, removed: [],
      visualRecoveries: [], visualRecoveryCount: 0,
    },
  };
}

it('拒绝为离线模拟伪造的主请求用量', () => {
  const frame = completeRecord();
  const file = {
    ...frame, mode: 'mock',
    steps: [frame.steps[0], stream({ ...envelope, type: 'answer.complete', usage: { inputTokens: 1, outputTokens: 2 } })],
  };
  expect(() => parseExperiment(JSON.stringify(file))).toThrow(/用量/);
});

it('校验回放的额外等待与已知修复批次，保留实测零和缺失字段', () => {
  const pending = stream({ ...envelope, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0, model: 'private-replay-model' });
  const failed = stream({ ...envelope, type: 'repair.status', status: 'failed', count: 1, elapsedMs: 7, outputTokens: 0 });
  const file = (steps: ExperimentStep[], repairWaitMs: number, mode: 'live' | 'mock' = 'live') => {
    const record = completeRecord(steps);
    return { ...record, mode, steps: [...record.steps.slice(0, -1), stream({ ...envelope, type: 'answer.complete', repairWaitMs })] };
  };
  expect(() => parseExperiment(JSON.stringify(file([], 0, 'mock')))).toThrow(/离线模拟.*修复等待/);
  expect(() => parseExperiment(JSON.stringify(file([], 0)))).toThrow(/等待时间与请求记录不匹配/);
  expect(() => parseExperiment(JSON.stringify(file([pending, failed], 8)))).toThrow(/等待时间与请求记录不匹配/);
  expect(parseExperiment(JSON.stringify(file([pending, failed], 0))).steps.at(-1)).toMatchObject({ message: { repairWaitMs: 0 } });
  expect(parseExperiment(JSON.stringify(file([pending], 9))).steps.at(-1)).toMatchObject({ message: { repairWaitMs: 9 } });
  expect(parseExperiment(JSON.stringify(completeRecord([pending, failed]))).steps.at(-1)?.kind).toBe('stream');
});

it('rejects unsupported, incomplete, oversized, reordered and mixed records before execution', () => {
  const good = completeRecord();
  const invalid = [
    { ...good, format: 'iui-experiment-summary-v1' },
    { ...good, truncated: true },
    { ...good, phase: 'running' },
    { ...good, steps: Array(maxExperimentSteps + 1).fill(null) },
    { ...good, steps: [...good.steps].reverse() },
    { ...good, steps: [...good.steps, stream({ ...envelope, type: 'diagnostic', line: 1, stage: 'input', message: '晚到' })] },
    completeRecord([stream({ ...envelope, answerId: 'another', type: 'model.delta', delta: '错误回答' })]),
    completeRecord([stream({ ...envelope, type: 'repair.records', version: 1, repairs: [
      { method: 'local', code: 'visual.omit', start: 1, end: 2, replacement: '', line: 1, column: 2 },
    ] })]),
  ];
  for (const record of invalid) expect(() => parseExperiment(JSON.stringify(record))).toThrow();
  expect(() => parseExperiment('乱'.repeat(maxExperimentBytes / 2))).toThrow(/大小限制/);
  expect(parseExperiment(JSON.stringify({ ...good, phase: 'interrupted', steps: [] })).steps).toEqual([]);
});

it('validates repair locations and requires the cumulative model repair in appended snapshots', () => {
  const initial = initialStep();
  if (initial.message.type !== 'program.snapshot') throw new Error('缺少初始程序');
  const repairs = [{ method: 'model', code: 'model.replace', start: 2, end: 3, replacement: '新', line: 1, column: 3 }] as const;
  const repairFrame = (version: number) => stream({
    ...envelope, type: 'repair.records', version, repairs: [...repairs],
  });
  const firstSteps = [
    stream({ ...envelope, type: 'model.delta', delta: '😀' }),
    stream({ ...envelope, type: 'model.delta', delta: '旧' }),
    stream({ ...envelope, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 }),
    stream({ ...envelope, type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 1 }),
    repairFrame(1), initial,
  ];
  const next: ExperimentStep = {
    ...initial, message: { ...initial.message, program: { ...initial.message.program, version: 2 } },
    result: { ...initial.result, changes: {} },
  };
  expect(parseExperiment(JSON.stringify(completeRecord([...firstSteps, repairFrame(2), next]))).steps).toHaveLength(10);
  expect(() => parseExperiment(JSON.stringify(completeRecord([...firstSteps, next])))).toThrow(/缺少累计修复/);
});

it.each([
  { status: 'committed', callback: 'setLead' },
  { status: 'committed', callback: 'next => setLead(previous => next.startsWith("实际") ? next : previous)' },
  { status: 'rejected', callback: 'next => setLead(42)' },
] as const)('复算关联修复的真实输入、提交结果和保护标记（$status）', async ({ status, callback }) => {
  const original = await controller();
  const replay = await controller();
  const journal = new ExperimentJournal({ ...meta, protocol: 'cfg' });
  const view = '<Input label="负责人" value="原始固定值" />';
  const rawText = `@@md\n😀场景\n@@end\n@@jsx\n${view}\n@@end\n`;
  const start = rawText.indexOf(view);
  const setup = { at: rawText.indexOf('@@jsx'), text: '@@js\nconst [lead, setLead] = useState("私有初值");\n@@end\n' };
  const replacement = `<Input label="负责人" value={lead} onChange={${callback}} />`;
  const repair: RepairRecord = { method: 'model', code: 'model.jsx', start, end: start + view.length, line: 5, column: 1, replacement, setup };
  const effectiveText = rawText.slice(0, setup.at) + setup.text + rawText.slice(setup.at).replace(view, replacement);
  const compiled = compileSource(effectiveText, answerId, 'cfg');
  const binding = compiled.bindings[0];
  const nodeId = `ru${start}_0`;
  const program: ProgramSnapshot = {
    ...compiled,
    source: compiled.source.replaceAll(JSON.stringify(binding.nodeId), JSON.stringify(nodeId)),
    sites: compiled.sites.map(site => site.id === binding.nodeId ? { ...site, id: nodeId } : site),
    bindings: [{ ...binding, nodeId }],
  };
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    const records = (version: number) => journal.stream({ ...envelope, type: 'repair.records', version, repairs: [repair] });
    journal.stream({ ...envelope, type: 'answer.start' });
    journal.stream({ ...envelope, type: 'model.delta', delta: rawText });
    journal.stream({ ...envelope, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 });
    journal.stream({ ...envelope, type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 1, inputTokens: 3, outputTokens: 2 });
    records(program.version);
    const result = await original.apply(program, undefined, { preserveVisible: true });
    expect(result.status).toBe(status);
    journal.stream({ ...envelope, type: 'program.snapshot', program }, {
      result, snapshot: original.getSnapshot(), durationMs: 0, preserveVisible: true,
    });
    if (status === 'rejected') {
      expect(result).toMatchObject({ diagnostic: { phase: 'evaluation', nodeId } });
      journal.stream({ ...envelope, type: 'answer.complete', usage: { inputTokens: 5, outputTokens: 4 } });
      journal.finish('failed');
      const record = parseExperiment(serializeReplay(journal.getSnapshot()));
      expect(readReplaySource(record)).toEqual({ rawText, recovery: null, version: 0 });
      expect(await replayExperiment(record, replay, new AbortController().signal)).toEqual({ operations: 1, mismatches: 0 });
      expect(replay.getSnapshot()).toMatchObject({ tree: null, state: {}, stateRevision: 0, eventCount: 0 });
      expect(JSON.parse(serializeSummary(record))).toMatchObject({ phase: 'failed', repairBatches: [{ status: 'rejected', count: 1 }],
        totalUsage: { inputTokens: 8, outputTokens: 6 } });
      expect(fetch).not.toHaveBeenCalled();
      return;
    }
    expect(original.getSnapshot()).toMatchObject({ state: { lead: '私有初值' }, stateRevision: 0, eventCount: 0 });
    expect(await interact(journal, original, program.version, { type: 'input', nodeId, eventId: binding.eventId, value: '实际用户输入' }))
      .toEqual({ status: 'committed' });
    const next = { ...program, version: program.version + 1 };
    records(next.version);
    await publish(journal, original, next);
    journal.stream({ ...envelope, type: 'answer.complete', usage: { inputTokens: 5, outputTokens: 4 } });
    journal.finish('complete');

    const saved = serializeReplay(journal.getSnapshot());
    const record = parseExperiment(saved);
    expect(readReplaySource(record)).toEqual({ rawText, version: next.version, recovery: { effectiveText, repairs: [repair] } });
    expect(await replayExperiment(record, replay, new AbortController().signal)).toEqual({ operations: 3, mismatches: 0 });
    expect(replay.getSnapshot()).toMatchObject({ version: next.version, state: { lead: '实际用户输入' }, stateRevision: 1, eventCount: 1 });
    expect(fetch).not.toHaveBeenCalled();
    const summary = serializeSummary(record);
    expect(JSON.parse(summary)).toMatchObject({ inputs: { committed: 1 }, repairBatches: [{ status: 'applied', count: 1 }],
      totalUsage: { inputTokens: 8, outputTokens: 6 } });
    for (const secret of ['"setup"', '原始固定值', '私有初值', '实际用户输入', 'setLead']) expect(summary).not.toContain(secret);

    const invalidPosition = JSON.parse(saved);
    invalidPosition.steps[4].message.repairs[0].setup.at = rawText.indexOf('😀') + 1;
    expect(() => parseExperiment(JSON.stringify(invalidPosition))).toThrow(/修复区间与模型原文不匹配/);
    const missingProtection = JSON.parse(saved);
    delete missingProtection.steps[5].result.preserveVisible;
    expect(() => parseExperiment(JSON.stringify(missingProtection))).toThrow(/局部程序修复缺少提交保护/);
    const changedSetup = JSON.parse(saved);
    changedSetup.steps[7].message.repairs[0].setup.text += '\n';
    expect(() => parseExperiment(JSON.stringify(changedSetup))).toThrow(/修复候选与历史修复不匹配/);
  } finally {
    vi.unstubAllGlobals();
    original.dispose();
    replay.dispose();
  }
});

it('复算受保护候选和终态独立程序，保留用户输入及旧版回放行为', async () => {
  const original = await controller();
  const replay = await controller();
  const legacy = await controller();
  const journal = new ExperimentJournal(meta);
  const initial = compileSource(sliderSource, answerId, 'legacy');
  const changed = { ...compileSource(sliderSource.replace('天数', '已修改'), answerId, 'legacy'), version: 2 };
  const appended = { ...compileSource(sliderSource + '\n<Text>独立后文</Text>', answerId, 'legacy'), version: 3 };
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    journal.stream({ ...envelope, type: 'answer.start' });
    journal.stream({ ...envelope, type: 'model.delta', delta: sliderSource });
    await publish(journal, original, initial);
    const { nodeId, eventId } = initial.bindings[0];
    await interact(journal, original, initial.version, { type: 'change', nodeId, eventId, value: 8 });
    journal.stream({ ...envelope, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 });
    journal.stream({ ...envelope, type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 1 });
    journal.stream({ ...envelope, type: 'repair.records', version: 2, repairs: [
      { method: 'model', code: 'model.reference', start: 0, end: 1, replacement: '新', line: 1, column: 1 },
    ] });
    const rejected = await original.apply(changed, undefined, { preserveVisible: true });
    expect(rejected.status).toBe('rejected');
    journal.stream({ ...envelope, type: 'program.snapshot', program: changed }, {
      result: rejected, snapshot: original.getSnapshot(), durationMs: 0, preserveVisible: true,
    });
    const baseline = await original.apply(appended, undefined, { preserveVisible: true });
    expect(baseline.status).toBe('committed');
    journal.stream({ ...envelope, type: 'repair.baseline', program: appended }, {
      result: baseline, snapshot: original.getSnapshot(), durationMs: 0, preserveVisible: true,
    });
    journal.stream({ ...envelope, type: 'answer.complete', usage: { inputTokens: 7, outputTokens: 11 } });
    journal.finish('partial');

    const raw = serializeReplay(journal.getSnapshot());
    const record = parseExperiment(raw);
    expect(await replayExperiment(record, replay, new AbortController().signal)).toEqual({ operations: 4, mismatches: 0 });
    expect(replay.getSnapshot()).toMatchObject({ version: 3, state: { days: 8 }, stateRevision: 1 });
    expect(replay.getSnapshot().tree).toEqual(original.getSnapshot().tree);
    expect(JSON.stringify(replay.getSnapshot().tree)).toContain('独立后文');
    expect(JSON.stringify(replay.getSnapshot().tree)).not.toContain('已修改');
    expect(fetch).not.toHaveBeenCalled();

    const falseTerminal = parseExperiment(JSON.stringify({ ...record, phase: 'failed' }));
    const comparison = await controller();
    try {
      await expect(replayExperiment(falseTerminal, comparison, new AbortController().signal)).rejects.toThrow(/无法完成实验回放/);
    } finally {
      comparison.dispose();
    }

    const earlier = structuredClone(record);
    const oldCandidate = earlier.steps.at(-3)!;
    if (!oldCandidate.result) throw new Error('缺少候选结果');
    const { diagnostic, preserveVisible, ...result } = oldCandidate.result;
    const oldRecord = parseExperiment(JSON.stringify({ ...earlier, phase: 'complete', steps: [
      ...earlier.steps.slice(0, -3), { ...oldCandidate, result: { ...result, status: 'committed' } }, earlier.steps.at(-1),
    ] }));
    expect(await replayExperiment(oldRecord, legacy, new AbortController().signal)).toEqual({ operations: 3, mismatches: 0 });
    expect(JSON.stringify(legacy.getSnapshot().tree)).toContain('已修改');

    for (const [change, error] of [
      [(file: any) => { file.phase = 'complete'; }, /修复结果与生成终态/],
      [(file: any) => { file.steps.at(-2).message.program.version++; }, /独立程序与修复状态或版本/],
      [(file: any) => { delete file.steps.at(-2).result; }, /回放步骤格式/],
      [(file: any) => { delete file.steps.at(-2).result.preserveVisible; }, /独立程序与修复状态或版本/],
      [(file: any) => { file.steps.splice(-1, 0, structuredClone(file.steps.at(-2))); }, /独立程序后应紧接/],
    ] as const) {
      const modified = JSON.parse(raw);
      change(modified);
      expect(() => parseExperiment(JSON.stringify(modified))).toThrow(error);
    }
  } finally {
    vi.unstubAllGlobals();
    original.dispose();
    replay.dispose();
    legacy.dispose();
  }
});

it('rejects an unbound event or a state record with an unexpected payload', () => {
  const initial = initialStep();
  const record = completeRecord([initial, {
    kind: 'input', atMs: 0, version: 1, event: { type: 'click', nodeId: 'missing', eventId: 'unknown' },
    result: {
      status: 'rejected', diagnostic: 'event', durationMs: 0, eventCount: 0, stateRevision: 0, changes: {}, removed: [],
      visualRecoveryCount: 0, visualRecoveries: [],
    },
  }]);
  expect(() => parseExperiment(JSON.stringify(record))).toThrow(/绑定不匹配/);
  const tampered = { ...initial, result: { ...initial.result, changes: { days: 8 } } };
  expect(() => parseExperiment(JSON.stringify(completeRecord([tampered])))).toThrow(/程序声明不一致/);
});

it('recalculates rather than applying recorded state, and reports the difference', async () => {
  const runtime = await controller();
  const initial = initialStep();
  if (initial.message.type !== 'program.snapshot') throw new Error('缺少初始程序');
  const { nodeId, eventId } = initial.message.program.bindings[0];
  const record = parseExperiment(JSON.stringify(completeRecord([initial, {
    kind: 'input', atMs: 0, version: 1, event: { type: 'change', nodeId, eventId, value: 8 },
    result: {
      status: 'committed', durationMs: 0, eventCount: 1, stateRevision: 1, changes: { days: 9 }, removed: [],
      visualRecoveryCount: 0, visualRecoveries: [],
    },
  }])));
  try {
    expect(await replayExperiment(record, runtime, new AbortController().signal)).toEqual({ operations: 2, mismatches: 1 });
    expect(runtime.getSnapshot().state.days).toBe(8);
  } finally {
    runtime.dispose();
  }
});

it('cancels in-flight evaluation and disposes the independent session', async () => {
  let enter = () => {};
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const engine = {
    evaluate: vi.fn(() => {
      enter();
      return new Promise<never>(() => {});
    }),
    dispose: vi.fn(),
  };
  const runtime = new RuntimeController(answerId, engine);
  const stop = new AbortController();
  const record = parseExperiment(JSON.stringify(completeRecord([initialStep()])));
  const running = replayExperiment(record, runtime, stop.signal);
  await entered;
  stop.abort();
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(runtime.getSnapshot().version).toBe(0);
  expect(engine.dispose).toHaveBeenCalledTimes(1);
});
