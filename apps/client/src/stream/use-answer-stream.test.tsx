// @vitest-environment jsdom

import { componentTypes, maxModelSourceBytes, maxRepairDecisions, type ModelRequest, type RepairRecord, type ReplayRequest, type Scalar } from '@iui/protocol';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { temperatureReplay } from '../../../../fixtures/runtime';
import { ExperimentJournal, serializeReplay, serializeSummary, summarizeExperiment } from '../experiment/journal';
import { parseExperiment, readReplaySource } from '../experiment/replay';
import { useAnswerStream } from './use-answer-stream';

vi.mock('../runtime-engine', async (importOriginal) => ({
  ...await importOriginal<typeof import('../runtime-engine')>(),
  WorkerEngine: class {
    async evaluate(_source: string, state: Readonly<Record<string, Scalar>>, outputs: readonly string[]) {
      return outputs.includes('fahrenheit') ? { fahrenheit: Number(state.s1) * 1.8 + 32 } : {};
    }

    dispose() {}
  },
}));

type Frame = { type: string; [key: string]: unknown };

function transport() {
  const streams: Array<{
    send: (...messages: Frame[]) => void;
    close: () => void;
    signal: AbortSignal;
    snapshot: (version: 2 | 3 | 4) => { type: string; program: typeof temperatureReplay[number] };
  }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { answerId } = JSON.parse(String(init.body));
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streams.push({
          send: (...messages) => messages.forEach(message => controller.enqueue(encoder.encode(
            `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`,
          ))),
          close: () => controller.close(),
          signal: init.signal!,
          snapshot: (version) => ({ type: 'program.snapshot', program: { ...temperatureReplay[version - 1], answerId } }),
        });
      },
    });
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  return streams;
}

const config = { url: '/api/answer', unavailableMessage: '连接失败', interruptedMessage: '连接中断' };
const request = { mode: 'live', question: '温度换算', protocol: 'cfg' } as const;
const begin = { type: 'answer.start' };
const complete = { type: 'answer.complete' };
const text = (delta: string, offset = 0) => ({ type: 'markdown.delta', offset, delta });
const source = (delta: string) => ({ type: 'model.delta', delta });
const lookupStart = { type: 'model.lookup.start' };
const lookup = { type: 'model.lookup', components: ['Slider', 'Value'], elapsedMs: 15, usage: { inputTokens: 2, outputTokens: 0 } };

function retainsDeclarations(message: ReturnType<ReturnType<typeof transport>[number]['snapshot']>) {
  return { ...message, program: { ...message.program, states: temperatureReplay[1].states } };
}

function renderModelStream() {
  return renderHook(() => useAnswerStream<ModelRequest>({
    ...config,
    createJournal: ({ mode, protocol }, answerId) => new ExperimentJournal({ mode, protocol, answerId }),
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('上游错误详情只在页面显示，回放与摘要不记录', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const providerMessage = 'HTTP 400 · Unsupported tool render_ui';
  const message = '模型服务拒绝了所选输出协议。';
  await act(async () => streams[0].send(begin, { type: 'answer.error', message, providerMessage }));
  expect(result.current).toMatchObject({ phase: 'failed', error: providerMessage });
  const data = result.current.journal!.getSnapshot();
  expect(serializeReplay(data)).toContain(message);
  expect(serializeReplay(data)).not.toContain(providerMessage);
  expect(serializeSummary(data)).not.toContain(providerMessage);
});

it('查阅活动在开始与完成时更新，正文期间保留已确认组件的引用', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  const idle = result.current.lookup;
  act(() => { result.current.start(request); });
  const [stream] = streams;
  expect(result.current.lookup).toBe(idle);
  await act(async () => stream.send(begin));
  const initialRecord = result.current.journal!.getSnapshot();
  await act(async () => stream.send(lookupStart));
  expect(result.current.lookup).toEqual({ pending: true, batches: [] });
  expect(result.current.lookup.batches).toBe(idle.batches);
  expect(result.current).toMatchObject({ rawText: '', markdownPreview: null, version: 0, entries: [begin] });
  expect(result.current.journal!.getSnapshot()).toBe(initialRecord);

  await act(async () => stream.send(lookup));
  const first = result.current.lookup;
  expect(first).toEqual({ pending: false, batches: [['Slider', 'Value']] });
  await act(async () => stream.send(lookupStart));
  expect(result.current.lookup).toEqual({ pending: true, batches: [['Slider', 'Value']] });
  expect(result.current.lookup.batches).toBe(first.batches);
  await act(async () => stream.send({ ...lookup, components: ['Box', 'Slider', 'Text'] }));
  // 最后一个已接受回执即使没有新组件，也对应一条独立的摘要。
  await act(async () => stream.send(lookup));
  const confirmed = result.current.lookup;
  expect(confirmed).toEqual({ pending: false, batches: [['Slider', 'Value'], ['Box', 'Slider', 'Text'], ['Slider', 'Value']] });
  expect(confirmed.batches[0]).toBe(first.batches[0]);
  expect(Object.isFrozen(confirmed) && Object.isFrozen(confirmed.batches) && confirmed.batches.every(Object.isFrozen)).toBe(true);

  await act(async () => stream.send(source('回答'), text('回答'), stream.snapshot(2), complete));
  expect(result.current).toMatchObject({ phase: 'complete', version: 2, rawText: '回答' });
  expect(result.current.lookup).toBe(confirmed);
  const saved = serializeReplay(result.current.journal!.getSnapshot());
  expect(saved).not.toContain(lookupStart.type);
  expect(summarizeExperiment(parseExperiment(saved)).lookupBatches.map(batch => batch.components))
    .toEqual(confirmed.batches);
});

it('保留多轮查阅和最终生成的独立回执，只有正文进入修复和首个程序计时', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  const second = { ...lookup, components: ['Value', 'Box'], elapsedMs: 25, usage: { inputTokens: 3, outputTokens: 1 } };
  const third = { ...lookup, components: ['Text'], elapsedMs: 8, usage: { inputTokens: 1, outputTokens: 2 } };
  await act(async () => stream.send(begin, lookup, second, third));
  expect(result.current).toMatchObject({ phase: 'running', rawText: '', markdownPreview: null, version: 0, recovery: null, entries: [begin] });
  const journal = result.current.journal!;
  const before = journal.getSnapshot();
  expect(before.steps).toMatchObject([{ message: begin }, { message: lookup }, { message: second }, { message: third }]);
  expect(summarizeExperiment(before)).toMatchObject({
    firstCommitMs: null, mainUsage: null, lookupBatches: [
      { components: lookup.components, elapsedMs: lookup.elapsedMs, usage: lookup.usage },
      { components: second.components, elapsedMs: second.elapsedMs, usage: second.usage },
      { components: third.components, elapsedMs: third.elapsedMs, usage: third.usage },
    ],
    totalUsage: null,
  });

  const rawText = '摄氏😀';
  const repairs = [{ method: 'local', code: 'visual.omit', start: 0, end: 2, replacement: '温标', line: 1, column: 1 }];
  const mainUsage = { inputTokens: 8, outputTokens: 2 };
  await act(async () => stream.send(
    source(rawText), { type: 'repair.records', version: 2, repairs }, stream.snapshot(2),
    { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 },
    { type: 'repair.status', status: 'failed', count: 1, elapsedMs: 2, inputTokens: 1, outputTokens: 3 },
    { ...complete, usage: mainUsage },
  ));
  const committed = { version: 2, rawText, recovery: { repairs, effectiveText: '温标😀' } };
  expect(result.current).toMatchObject({ phase: 'complete', ...committed });

  const record = journal.getSnapshot();
  const replay = parseExperiment(serializeReplay(record));
  expect(replay.steps).toEqual(record.steps);
  expect(readReplaySource(replay)).toEqual(committed);
  expect(summarizeExperiment(replay)).toMatchObject({
    mainUsage, firstCommitMs: record.steps[6].atMs, totalUsage: { inputTokens: 15, outputTokens: 8 },
  });
  expect(summarizeExperiment(record)).toEqual(summarizeExperiment(replay));
});

it.each([
  { name: '在开始前', frames: [lookup, begin], accepted: 0, error: /流消息顺序无效/ },
  { name: '原文后', frames: [begin, source('原文'), lookup], accepted: 0, error: /查阅顺序无效/ },
  { name: '临时正文后', frames: [begin, text('临时正文'), lookup], accepted: 0, error: /查阅顺序无效/ },
  { name: '诊断后', frames: [begin, { type: 'diagnostic', stage: 'model', line: 1, message: '诊断' }, lookup],
    accepted: 0, error: /查阅顺序无效/ },
  { name: '已查阅后混入正文', frames: [begin, lookup, source('原文'), lookup], accepted: 1, error: /查阅顺序无效/ },
  { name: '重复开始无法重置阶段', frames: [begin, lookup, begin, lookup], accepted: 1, error: /流消息顺序无效/ },
  { name: '查阅无新增后仍继续查询', frames: [begin, lookup, lookup, { ...lookup, components: ['Box'] }],
    accepted: 2, error: /查阅已结束/ },
  { name: '已查完整个目录后继续查询', frames: [begin, { ...lookup, components: componentTypes }, lookup],
    accepted: 1, error: /查阅已结束/ },
  { name: '伪造回执', frames: [begin, { ...lookup, usage: { inputTokens: 2 } }], accepted: 0, error: /无效的流消息/ },
  { name: '开始前查阅', frames: [lookupStart, begin], accepted: 0, error: /流消息顺序无效/ },
  { name: '同时查阅两次', frames: [begin, lookupStart, lookupStart], accepted: 0, error: /查阅在进行中/ },
  { name: '查阅中收到原文', frames: [begin, lookupStart, source('原文')], accepted: 0, error: /查阅尚未结束/ },
  { name: '查阅中收到暂时正文', frames: [begin, lookupStart, text('正文')], accepted: 0, error: /查阅尚未结束/ },
  { name: '查阅中收到成功终态', frames: [begin, lookupStart, complete], accepted: 0, error: /查阅尚未结束/ },
  { name: '原文后开始查阅', frames: [begin, source('原文'), lookupStart], accepted: 0, error: /查阅顺序无效/ },
  { name: '目录关闭后开始查阅', frames: [begin, { ...lookup, components: componentTypes }, lookupStart],
    accepted: 1, error: /查阅已结束/ },
  { name: '开始帧夹带未确认名称', frames: [begin, { ...lookupStart, components: ['Slider'] }],
    accepted: 0, error: /无效的流消息/ },
])('拒绝非法的查阅帧：$name', async ({ frames, accepted, error }) => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(...frames, stream.snapshot(2), complete));
  expect(result.current).toMatchObject({ phase: 'interrupted', diagnosticFailure: true, version: 0, error: expect.stringMatching(error) });
  expect(stream.signal.aborted).toBe(true);
  expect(result.current.lookup.pending).toBe(false);
  expect(result.current.lookup.batches).toHaveLength(accepted);
  const record = result.current.journal!.getSnapshot();
  expect(summarizeExperiment(record).lookupBatches).toHaveLength(accepted);
  expect(parseExperiment(serializeReplay(record)).steps).toEqual(record.steps);
});

it.each([lookup, lookupStart])('在已有快照时拒绝查阅并保留有效预览，离线模式也拒绝查阅（$type）', async frame => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [first] = streams;
  await act(async () => first.send(begin, source('原文'), first.snapshot(2), frame, first.snapshot(3), complete));
  expect(result.current).toMatchObject({ phase: 'interrupted', error: expect.stringMatching(/查阅顺序无效/),
    version: 2, rawText: '原文' });

  act(() => { result.current.start({ ...request, mode: 'mock', scenario: 'temperature' }); });
  await act(async () => streams[1].send(begin, frame, complete));
  expect(result.current).toMatchObject({
    phase: 'interrupted', error: '当前来源不接受组件文档查阅。', version: 0, rawText: '',
  });
  expect(result.current.journal!.getSnapshot().steps).toHaveLength(1);
});

it('查阅期间取消只保留已知回执，下一个回答从零开始', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [first] = streams;
  await act(async () => first.send(begin, lookup, lookupStart));
  const { batches } = result.current.lookup;
  expect(result.current.lookup.pending).toBe(true);
  act(() => result.current.cancel());
  expect(first.signal.aborted).toBe(true);
  expect(result.current.lookup.pending).toBe(false);
  expect(result.current.lookup.batches).toBe(batches);
  const record = result.current.journal!.getSnapshot();
  expect(summarizeExperiment(parseExperiment(serializeReplay(record)))).toMatchObject({
    phase: 'cancelled', lookupBatches: [{ usage: lookup.usage }], mainUsage: null, totalUsage: null,
  });

  act(() => { result.current.start(request); });
  expect(result.current.lookup).toEqual({ pending: false, batches: [] });
  const usage = { inputTokens: 7, outputTokens: 4 };
  await act(async () => streams[1].send(begin, source('回答'), { ...complete, usage }));
  expect(summarizeExperiment(result.current.journal!.getSnapshot())).toMatchObject({
    phase: 'complete', lookupBatches: [], mainUsage: usage, totalUsage: usage,
  });
});

it.each(['interrupted', 'failed'] as const)('查阅中的连接中断或上游错误清除等待状态（%s）', async phase => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, lookupStart));
  expect(result.current.lookup.pending).toBe(true);
  await act(async () => {
    if (phase === 'failed') stream.send({ type: 'answer.error', message: '无法查阅。' });
    else stream.close();
  });
  expect(result.current).toMatchObject({ phase, lookup: { pending: false, batches: [] } });
  const record = parseExperiment(serializeReplay(result.current.journal!.getSnapshot()));
  expect(summarizeExperiment(record)).toMatchObject({ phase, lookupBatches: [], mainUsage: null, totalUsage: null });
});

it('立即发布首段，合并同帧增量，正式内容接替后保留原文与用户输入', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source('开头'), text('读😀')));
  expect(result.current.markdownPreview).toEqual({ text: '读😀', version: 0 });
  expect(result.current.version).toBe(0);
  const beforeBatch = frames.length;
  await act(async () => stream.send(text('到', 3)));
  await act(async () => stream.send(source('结尾\n'), text('这里', 4)));
  expect(frames).toHaveLength(beforeBatch + 1);
  expect(result.current.markdownPreview?.text).toBe('读😀');
  await act(async () => frames.at(-1)!(0));
  expect(result.current.markdownPreview).toEqual({ text: '读😀到这里', version: 0 });

  const runtime = result.current.controller!;
  const apply = runtime.apply.bind(runtime);
  let allowSnapshot!: () => void;
  const pause = new Promise<void>(resolve => { allowSnapshot = resolve; });
  vi.spyOn(runtime, 'apply').mockImplementationOnce(async (program, signal) => {
    await pause;
    return apply(program, signal);
  });
  await act(async () => stream.send(stream.snapshot(2), text('下一段')));
  expect(result.current.markdownPreview).toEqual({ text: '读😀到这里', version: 0 });
  await act(async () => allowSnapshot());
  expect(result.current.markdownPreview).toEqual({ text: '下一段', version: 2 });
  const event = { type: 'change', nodeId: 'n2', eventId: 'event_1', value: 30 } as const;
  expect(await runtime.dispatch(event, 2)).toEqual({ status: 'committed' });
  await act(async () => stream.send(stream.snapshot(2)));
  expect(result.current.markdownPreview).toEqual({ text: '下一段', version: 2 });
  await act(async () => stream.send(stream.snapshot(3), complete));
  expect(result.current).toMatchObject({ phase: 'complete', version: 3, rawText: '开头结尾\n', markdownPreview: null });
  expect(runtime.getSnapshot()).toMatchObject({ state: { s1: 30 }, outputs: { fahrenheit: 86 }, eventCount: 1 });
  expect(result.current.entries.map(({ type }) => type)).not.toContain('markdown.delta');

  const replay = serializeReplay(result.current.journal!.getSnapshot());
  expect(replay).not.toContain('markdown.delta');
  expect(replay).not.toContain('读😀');
  expect(summarizeExperiment(parseExperiment(replay))).toMatchObject({
    version: 3, programs: { committed: 2, ignored: 1 }, inputs: { committed: 1 }, eventCount: 1,
  });
});

it('候选修复更新展示对应的版本，未闭合尾段继续按原偏移接收', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start({ ...request, protocol: 'json' }); });
  const [stream] = streams;
  const repairs = [{ method: 'model', code: 'model.replace', start: 0, end: 1, replacement: '新', line: 1, column: 1 }];
  await act(async () => stream.send(
    begin, source('旧原文'), stream.snapshot(2), text('未结束'),
    { type: 'repair.status', status: 'pending', elapsedMs: 0, count: 1 },
    { type: 'repair.status', status: 'candidate', elapsedMs: 10, count: 1 },
    { type: 'repair.records', version: 3, repairs }, retainsDeclarations(stream.snapshot(3)),
  ));
  expect(result.current).toMatchObject({ version: 3, rawText: '旧原文', recovery: { effectiveText: '新原文', repairs } });
  expect(result.current.markdownPreview).toEqual({ text: '未结束', version: 3 });
  await act(async () => stream.send(text('的文字', 3), { type: 'diagnostic', stage: 'compile', line: 1, message: '局部诊断' }));
  expect(result.current.markdownPreview).toEqual({ text: '未结束的文字', version: 3 });
  await act(async () => stream.send({ type: 'repair.records', version: 4, repairs }, stream.snapshot(4)));
  expect(result.current.markdownPreview).toBeNull();
});

const decision = (reason: string, line = 1, column = 1) => ({ type: 'repair.decision', reason, line, column });
const pendingRepair = { type: 'repair.status', status: 'pending', elapsedMs: 0, count: 2 };
const candidateRepair = { type: 'repair.status', status: 'candidate', elapsedMs: 10, count: 1, inputTokens: 2, outputTokens: 3 };
const modelRecords = { type: 'repair.records', version: 3, repairs: [
  { method: 'model', code: 'model.reference', start: 0, end: 1, replacement: '新', line: 1, column: 1 },
] };
const baselineRepairs = [
  { method: 'local', code: 'visual.literal', start: 2, end: 3, replacement: '保密替换', line: 1, column: 3 },
] as const;
const usage = { inputTokens: 7, outputTokens: 11 };

it.each([
  { mode: 'mock', measured: false, wait: 0, error: /不接受模型用量或修复等待/ },
  { mode: 'live', measured: false, wait: 0, error: /等待时间与请求记录不匹配/ },
  { mode: 'live', measured: true, wait: 6, error: /等待时间与请求记录不匹配/ },
] as const)('拒绝不符合来源或请求的修复等待时间（$mode，$wait ms）', async ({ mode, measured, wait, error }) => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(mode === 'live' ? request : { ...request, mode, scenario: 'temperature' }); });
  const [stream] = streams;
  const batches = measured ? [pendingRepair, { ...pendingRepair, status: 'failed', elapsedMs: 5 }] : [];
  await act(async () => stream.send(begin, stream.snapshot(2), ...batches, { ...complete, repairWaitMs: wait }));
  expect(result.current).toMatchObject({ phase: 'interrupted', error: expect.stringMatching(error), version: 2 });
});

const scopedSource = '@@md\r\n😀场景\r\n@@end\r\n@@jsx\r\n<Slider value={20} />\r\n@@end\r\n';
const scopedOriginal = '<Slider value={20} />';
const scopedStart = scopedSource.indexOf(scopedOriginal);
const scopedSetup = { at: scopedSource.indexOf('@@jsx'), text: '@@js\r\nconst [s1, setS1] = useState(20);\r\n@@end\r\n' };
const scopedRepair: RepairRecord = { method: 'model', code: 'model.jsx', start: scopedStart, end: scopedStart + scopedOriginal.length,
  line: 5, column: 1, replacement: '<Slider value={s1} onChange={setS1} />', setup: scopedSetup };
const scopedEffective = scopedSource.slice(0, scopedSetup.at) + scopedSetup.text +
  scopedSource.slice(scopedSetup.at).replace(scopedOriginal, scopedRepair.replacement);

it.each(['committed', 'rejected'] as const)('首个关联修复快照启用试算保护，只有成功才发布对照（%s）', async status => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  const runtime = result.current.controller!;
  const apply = vi.spyOn(runtime, 'apply');
  const snapshot = stream.snapshot(2);
  const publication = status === 'committed' ? snapshot : { ...snapshot, program: { ...snapshot.program, outputs: ['unknown'] } };
  await act(async () => stream.send(begin, source(scopedSource), { ...pendingRepair, count: 1 }, candidateRepair,
    { type: 'repair.records', version: 2, repairs: [scopedRepair] }));
  expect(result.current.recovery).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  await act(async () => stream.send(publication, { ...complete, usage }));

  expect(apply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    answerId: runtime.answerId, version: 2, outputs: publication.program.outputs,
  }), stream.signal, { preserveVisible: true });
  const applied = status === 'committed';
  const recovery = applied ? { effectiveText: scopedEffective, repairs: [scopedRepair] } : null;
  const phase = applied ? 'complete' : 'failed';
  expect(result.current).toMatchObject({ phase, rawText: scopedSource, recovery,
    modelRepairs: [{ status: applied ? 'applied' : 'rejected', count: 1 }] });
  const record = result.current.journal!.getSnapshot();
  expect(readReplaySource(parseExperiment(serializeReplay(record)))).toMatchObject({ rawText: scopedSource, recovery });
  expect(summarizeExperiment(record)).toMatchObject({ phase, inputs: { committed: 0 },
    repairBatches: [{ status: applied ? 'applied' : 'rejected', count: 1 }], totalUsage: { inputTokens: 9, outputTokens: 14 } });
  const summary = serializeSummary(record);
  for (const secret of ['"setup"', 'setS1', scopedOriginal, scopedRepair.replacement]) expect(summary).not.toContain(secret);
});

it.each([
  { change: '删除附带声明', setup: undefined },
  { change: '移动声明插入点', setup: { ...scopedSetup, at: 0 } },
  { change: '替换声明内容', setup: { ...scopedSetup, text: scopedSetup.text.replace('20', '21') } },
])('累计修复禁止$change，保留已提交的整组结果', async ({ setup }) => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source(scopedSource), pendingRepair, candidateRepair,
    { type: 'repair.records', version: 2, repairs: [scopedRepair] }, stream.snapshot(2)));
  await act(async () => stream.send({ type: 'repair.records', version: 3, repairs: [{ ...scopedRepair, setup }] }, stream.snapshot(3), complete));
  expect(result.current).toMatchObject({ phase: 'interrupted', version: 2, rawText: scopedSource,
    error: '模型修复候选与程序快照不匹配。', recovery: { effectiveText: scopedEffective, repairs: [scopedRepair] } });
});

it('将未调用、拒绝和同批候选按线上顺序写入可回放记录，用量只来自请求回执', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  const rawText = '甲\r\n😀旧\u2028乙\u2029丙\r丁\n戊';
  const repairs = [{ method: 'model', code: 'model.properties', start: 5, end: 6, replacement: '新', line: 2, column: 3 }];
  await act(async () => stream.send(
    begin, source('甲\r'), decision('waiting'), source(rawText.slice(2)), stream.snapshot(2),
    decision('no-safe-edit', 3), decision('no-safe-edit', 4), decision('no-safe-edit', 5),
    pendingRepair, decision('invalid-edit', 6), candidateRepair, { type: 'repair.records', version: 3, repairs },
    retainsDeclarations(stream.snapshot(3)), decision('budget', 1), { ...complete, usage: { inputTokens: 7, outputTokens: 0 } },
  ));
  expect(result.current).toMatchObject({ phase: 'complete', version: 3, rawText, recovery: { effectiveText: rawText.replace('旧', '新'), repairs } });
  const record = result.current.journal!.getSnapshot();
  const replay = parseExperiment(serializeReplay(record));
  expect(replay.steps).toEqual(record.steps);
  for (const reading of [record, replay]) expect(summarizeExperiment(reading)).toMatchObject({
    repairDecisions: { waiting: 1, 'no-safe-edit': 3, 'invalid-edit': 1, budget: 1 },
    repairBatches: [{ status: 'applied', count: 1, inputTokens: 2, outputTokens: 3 }],
    totalUsage: { inputTokens: 9, outputTokens: 3 },
  });
});

it.each([
  { name: '没有原文位置', frames: [decision('disabled', 1, 8)], error: /原文不匹配/ },
  { name: '列拆开代理对', frames: [decision('disabled', 1, 2)], error: /原文不匹配/ },
  { name: '请求尚未发出', frames: [decision('declined')], error: /批次顺序/ },
  { name: '未调用原因出现于在途请求中', frames: [pendingRepair, decision('disabled')], error: /批次顺序/ },
  { name: '分隔候选和记录', frames: [pendingRepair, candidateRepair, decision('declined')], error: /候选缺少对应记录/ },
  { name: '分隔累计记录和快照', frames: [{ type: 'repair.records', version: 3, repairs: [
    { method: 'local', code: 'visual.omit', start: 2, end: 3, replacement: '', line: 1, column: 3 },
  ] }, decision('disabled')], error: /修复记录与程序快照不匹配/ },
  { name: '超出决策数量', frames: [source('字'.repeat(maxRepairDecisions)), ...Array.from(
    { length: maxRepairDecisions + 1 }, (_, index) => decision('disabled', 1, index === 0 ? 1 : index + 2),
  )], error: /超过数量限制/ },
])('中断带无效修复决策的线上回答：$name', async ({ frames, error }) => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source('😀旧'), stream.snapshot(2), ...frames, stream.snapshot(3), complete));
  expect(result.current).toMatchObject({ phase: 'interrupted', error: expect.stringMatching(error), version: 2, recovery: null });
  expect(stream.signal.aborted).toBe(true);
});

it('离线模拟回答不接收修复决策', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start({ ...request, mode: 'mock', scenario: 'temperature' }); });
  const [stream] = streams;
  await act(async () => stream.send(begin, stream.snapshot(2), decision('disabled'), complete));
  expect(result.current).toMatchObject({ phase: 'interrupted', error: '当前来源不接受修复决策。', version: 2 });
  expect(result.current.journal!.getSnapshot().steps).toHaveLength(2);
});

it.each([complete, { type: 'answer.error', message: '生成提前结束。' }])(
  '候选改写原有可见内容时拒绝，在终态试算独立程序并保留输入和原始用量（$type）', async terminal => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source('旧稿'), stream.snapshot(2)));
  const runtime = result.current.controller!;
  const { nodeId, eventId } = runtime.getSnapshot().program!.bindings[0];
  await runtime.dispatch({ type: 'change', nodeId, eventId, value: 30 }, 2);
  const { program } = retainsDeclarations(stream.snapshot(3));
  const changed = { ...program, root: { ...program.root, children: program.root.children.map(node => node.type === 'Heading'
    ? { ...node, props: { content: '擅自改写的标题' } } : node) } };
  await act(async () => stream.send(pendingRepair, candidateRepair, modelRecords, { type: 'program.snapshot', program: changed }, source('尾部')));
  expect(result.current).toMatchObject({ phase: 'running', version: 2, recovery: null, modelRepairs: [{ status: 'rejected' }] });
  const baseline = { ...retainsDeclarations(stream.snapshot(4)), type: 'repair.baseline' };
  await act(async () => stream.send(baseline));
  expect(runtime.getSnapshot().version).toBe(2);
  await act(async () => stream.send({ ...terminal, usage }));

  expect(result.current).toMatchObject({ phase: 'partial', version: 4, recovery: null, rawText: '旧稿尾部', modelRepairs: [{ status: 'rejected' }] });
  expect(runtime.getSnapshot()).toMatchObject({ version: 4, state: { s1: 30 }, outputs: { fahrenheit: 86 } });
  const record = result.current.journal!.getSnapshot();
  expect(record.steps.slice(-2)).toMatchObject([
    { message: baseline, result: { status: 'committed', preserveVisible: true } }, { message: { ...terminal, usage } },
  ]);
  expect(parseExperiment(serializeReplay(record)).phase).toBe('partial');
  expect(summarizeExperiment(record)).toMatchObject({ phase: 'partial', version: 4, mainUsage: usage,
    repairBatches: [{ status: 'rejected' }], totalUsage: { inputTokens: 9, outputTokens: 14 } });
});

it('成功的累计候选忽略紧邻终态的备用帧并保留模型有效源码', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source('旧稿'), stream.snapshot(2), pendingRepair, candidateRepair,
    modelRecords, retainsDeclarations(stream.snapshot(3)), source('尾部'), { ...stream.snapshot(4), type: 'repair.baseline' }, { ...complete, usage }));
  expect(result.current).toMatchObject({ phase: 'complete', version: 3, recovery: { effectiveText: '新稿尾部' }, modelRepairs: [{ status: 'applied' }] });
  const record = result.current.journal!.getSnapshot();
  expect(record.steps.filter(step => step.kind === 'stream' && step.message.type === 'repair.baseline')).toEqual([]);
  expect(parseExperiment(serializeReplay(record)).phase).toBe('complete');
});

it.each(['committed', 'rejected'] as const)('独立程序的本地修改只在提交后进入有效源码（%s）', async status => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  const initialRepairs = [{ method: 'local', code: 'visual.alias', start: 0, end: 1, replacement: '原', line: 1, column: 1 }];
  const { program } = retainsDeclarations(stream.snapshot(4));
  const baseline = { type: 'repair.baseline', repairs: baselineRepairs, program: status === 'committed' ? program
    : { ...program, outputs: ['fahrenheit', 'unknown'] } };
  await act(async () => stream.send(begin, source('旧稿'), { type: 'repair.records', version: 2, repairs: initialRepairs },
    stream.snapshot(2), pendingRepair, candidateRepair, modelRecords,
    { type: 'program.snapshot', program: { ...retainsDeclarations(stream.snapshot(3)).program, outputs: ['unknown'] } },
    source('尾部'), baseline, { ...complete, usage }));
  const rawText = '旧稿尾部';
  const liveRecovery = status === 'committed' ? { effectiveText: '旧稿保密替换部', repairs: baselineRepairs }
    : { effectiveText: '原稿', repairs: initialRepairs };
  expect(result.current).toMatchObject({ phase: 'partial', rawText, recovery: liveRecovery, modelRepairs: [{ status: 'rejected' }] });
  const record = result.current.journal!.getSnapshot();
  const replay = parseExperiment(serializeReplay(record));
  expect(replay.steps.at(-2)).toMatchObject({ message: baseline, result: { status } });
  expect(readReplaySource(replay)).toMatchObject({ rawText, recovery: status === 'committed' ? liveRecovery
    : { effectiveText: '原稿尾部', repairs: initialRepairs } });
  const invalid = JSON.parse(serializeReplay(record));
  invalid.steps.at(-2).message.repairs[0].column++;
  expect(() => parseExperiment(JSON.stringify(invalid))).toThrow(/独立程序修复区间与模型原文不匹配/);
  const summary = serializeSummary(record);
  for (const privateValue of [rawText, '"repairs"', '保密替换', '"column"']) expect(summary).not.toContain(privateValue);
});

it('已有模型修改生效时保留其源码，后续候选被拒时仍按部分完成记录', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  const additional = { ...modelRecords.repairs[0], start: 1, end: 2, column: 2, replacement: '文' };
  await act(async () => stream.send(begin, source('旧稿'), stream.snapshot(2), pendingRepair, candidateRepair,
    modelRecords, retainsDeclarations(stream.snapshot(3)), pendingRepair, candidateRepair,
    { ...modelRecords, version: 4, repairs: [...modelRecords.repairs, additional] },
    { type: 'program.snapshot', program: { ...retainsDeclarations(stream.snapshot(4)).program, outputs: ['fahrenheit', 'unknown'] } },
    { type: 'repair.baseline', program: { ...retainsDeclarations(stream.snapshot(4)).program, version: 5 } }, { ...complete, usage }));
  expect(result.current).toMatchObject({ phase: 'partial', version: 3, recovery: { effectiveText: '新稿' },
    modelRepairs: [{ status: 'applied' }, { status: 'rejected' }] });
  const record = result.current.journal!.getSnapshot();
  expect(record.steps.some(step => step.kind === 'stream' && step.message.type === 'repair.baseline')).toBe(false);
  expect(parseExperiment(serializeReplay(record)).phase).toBe('partial');
});

it('被拒模型候选没有可显示的原程序时按失败记录成功终态回执', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source('旧稿'), pendingRepair, candidateRepair, modelRecords, {
    type: 'program.snapshot', program: { ...(stream.snapshot(3).program as object), outputs: ['unknown'] },
  }, { ...complete, usage }));
  expect(result.current).toMatchObject({ phase: 'failed', version: 0, recovery: null });
  const record = result.current.journal!.getSnapshot();
  expect(parseExperiment(serializeReplay(record)).phase).toBe('failed');
  expect(summarizeExperiment(record)).toMatchObject({ phase: 'failed', mainUsage: usage, repairBatches: [{ status: 'rejected' }] });
});

it.each(['缺少候选', '版本跳跃', '非终态紧邻', '候选未结批', '原文区间无效', '带模型修复'] as const)('拒绝非法备用程序（%s）', async invalid => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, source('旧稿'), stream.snapshot(2)));
  if (invalid !== '缺少候选') await act(async () => stream.send(pendingRepair, candidateRepair, modelRecords, {
    type: 'program.snapshot', program: { ...(stream.snapshot(3).program as object), outputs: ['unknown'] },
  }));
  if (invalid === '候选未结批') await act(async () => stream.send(pendingRepair));
  const baseline = stream.snapshot(invalid === '版本跳跃' || invalid === '缺少候选' ? 3 : 4);
  const invalidRepairs = invalid === '原文区间无效' ? baselineRepairs : invalid === '带模型修复' ? modelRecords.repairs : undefined;
  const error = invalid === '原文区间无效' ? /原文区间/ : invalid === '带模型修复' ? /无效的流消息/ : /独立程序/;
  await act(async () => stream.send({ ...baseline, type: 'repair.baseline', repairs: invalidRepairs },
    ...(invalid === '非终态紧邻' ? [source('夹在备用程序和终态之间')] : []), complete));
  expect(result.current).toMatchObject({ phase: 'interrupted', version: 2, recovery: null, error: expect.stringMatching(error) });
  const record = result.current.journal!.getSnapshot();
  expect(record.steps.some(step => step.kind === 'stream' && step.message.type === 'repair.baseline')).toBe(false);
});

it.each(['取消', '断流', '偏移不连贯', '修复候选间插入', '修复记录后插入'] as const)('清除%s后的未交接尾段', async (ending) => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start(request); });
  const [stream] = streams;
  await act(async () => stream.send(begin, stream.snapshot(2), text('临时')));
  expect(result.current.markdownPreview?.text).toBe('临时');
  const runtime = result.current.controller!;
  await runtime.setState('s1', 30);
  if (ending === '取消') act(() => result.current.cancel());
  if (ending === '断流') await act(async () => stream.close());
  if (ending === '偏移不连贯') await act(async () => stream.send(text('丢帧', 3)));
  if (ending === '修复候选间插入') await act(async () => stream.send(
    { type: 'repair.status', status: 'pending', elapsedMs: 0, count: 1 },
    { type: 'repair.status', status: 'candidate', elapsedMs: 10, count: 1 }, text('插入', 2),
  ));
  if (ending === '修复记录后插入') await act(async () => stream.send(
    source('旧'), { type: 'repair.records', version: 3, repairs: [
      { method: 'local', code: 'visual.omit', start: 0, end: 1, replacement: '', line: 1, column: 1 },
    ] }, text('插入', 2),
  ));
  expect(stream.signal.aborted).toBe(true);
  expect(result.current).toMatchObject({ phase: ending === '取消' ? 'cancelled' : 'interrupted', version: 2, markdownPreview: null });
  expect(runtime.getSnapshot().state.s1).toBe(30);
  act(() => { result.current.start(request); });
  expect(result.current.markdownPreview).toBeNull();
  await act(async () => streams[1].send(begin, text('新回答')));
  expect(result.current.markdownPreview).toEqual({ text: '新回答', version: 0 });
});

it('在整个回答内累计 UTF-8 大小，正式快照与新偏移不重置预算', async () => {
  const streams = transport();
  const { result } = renderModelStream();
  act(() => { result.current.start({ ...request, mode: 'mock', scenario: 'temperature' }); });
  const [stream] = streams;
  const limit = '😀'.repeat(maxModelSourceBytes / 4);
  await act(async () => stream.send(begin, text(limit), stream.snapshot(2)));
  expect(result.current).toMatchObject({ phase: 'running', version: 2, markdownPreview: null });
  await act(async () => stream.send(text('界')));
  expect(result.current).toMatchObject({ phase: 'interrupted', markdownPreview: null, error: expect.stringMatching(/大小限制/) });
});

it('拒绝 Legacy 与传输回放的正文增量', async () => {
  const streams = transport();
  const model = renderModelStream();
  const replay = renderHook(() => useAnswerStream<ReplayRequest>({ ...config, url: '/api/replay', resumeUrl: '/api/resume' }));
  act(() => {
    model.result.current.start({ ...request, protocol: 'legacy' });
    replay.result.current.start({ mode: 'unit', scenario: 'temperature' });
  });
  for (const stream of streams) await act(async () => stream.send(begin, text('不允许的正文')));
  for (const { result } of [model, replay]) {
    expect(result.current).toMatchObject({ phase: 'interrupted', markdownPreview: null, error: expect.stringMatching(/不接受/) });
  }
});

it('取消和卸载释放排队帧，过期回调不能发布到下一次会话', async () => {
  const frames: FrameRequestCallback[] = [];
  const cancelFrame = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', cancelFrame);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const streams = transport();
  const { result, unmount } = renderModelStream();
  act(() => { result.current.start(request); });
  await act(async () => streams[0].send(begin, text('旧'), text('尾段', 1)));
  expect(frames).toHaveLength(1);
  act(() => result.current.cancel());
  expect(cancelFrame).toHaveBeenCalledWith(1);
  act(() => { result.current.start(request); });
  await act(async () => streams[1].send(begin, text('新'), text('尾段', 1)));
  expect(frames).toHaveLength(2);
  await act(async () => {
    streams[0].send(text('过期', 3));
    frames[0](0);
  });
  expect(result.current.markdownPreview?.text).toBe('新');
  unmount();
  expect(streams[1].signal.aborted).toBe(true);
  expect(cancelFrame).toHaveBeenCalledWith(2);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['complete', 'cancelled', 'partial', 'rejected'] as const)(
  '只在确认最后版本成功结束时把未另发快照的原文尾部纳入有效源码（%s）', async ending => {
    const streams = transport();
    const { result } = renderModelStream();
    act(() => { result.current.start({ ...request, protocol: 'json' }); });
    const [stream] = streams;
    const raw = JSON.stringify({ blocks: [{ md: '原稿 👋' }] });
    const start = raw.indexOf('原稿');
    const repairs = [{ method: 'local', code: 'visual.alias', start, end: start + 2,
      replacement: '已确认', line: 1, column: start + 1 }];
    const effective = raw.replace('原稿', '已确认');
    await act(async () => stream.send(
      begin, source(raw.slice(0, -2)), { type: 'repair.records', version: 2, repairs }, stream.snapshot(2),
    ));
    const runtime = result.current.controller!;
    expect(await runtime.setState('s1', 30)).toMatchObject({ status: 'committed' });
    await act(async () => stream.send(source(']'), source('}')));
    expect(result.current.recovery?.effectiveText).toBe(effective.slice(0, -2));
    if (ending === 'cancelled') act(() => result.current.cancel());
    else if (ending === 'partial') await act(async () =>
      stream.send({ type: 'answer.error', message: '剩余内容未通过验证。', partial: true }));
    else if (ending === 'rejected') {
      const rejected = stream.snapshot(3);
      vi.spyOn(runtime, 'apply').mockResolvedValueOnce({
        status: 'rejected', diagnostic: { phase: 'program', answerId: runtime.answerId, version: 3, path: '$', message: '程序不合法' },
      });
      await act(async () => stream.send({ type: 'repair.records', version: 3, repairs }, rejected, complete));
    } else await act(async () => stream.send(complete));

    expect(result.current.rawText).toBe(raw);
    expect(result.current.recovery).toEqual({ effectiveText: ending === 'complete' ? effective : effective.slice(0, -2), repairs });
    expect(runtime.getSnapshot()).toMatchObject({ state: { s1: 30 }, version: 2 });
  },
);
