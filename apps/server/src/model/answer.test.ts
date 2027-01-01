import { maxModelSourceBytes, type ProgramSnapshot, type StreamMessage } from '@iui/protocol';
import { SourceCompiler } from '@iui/compiler';
import { beforeEach, expect, it, vi } from 'vitest';
import { runAnswer, shouldCompile } from './answer';
import { RuntimeController } from '../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../packages/runtime/src/quickjs';
import { renderTestProgram } from '../render-test-program';
import { readModelConfig } from './config';
import { ModelError, streamModel } from './provider';

vi.mock('./config', () => ({ readModelConfig: vi.fn() }));

vi.mock('./provider', async importOriginal => ({
  ...await importOriginal<typeof import('./provider')>(),
  streamModel: vi.fn(),
}));

const request = { mode: 'mock', protocol: 'legacy', scenario: 'prose', answerId: 'local', question: 'private-question' } as const;
const live = { mode: 'live', protocol: 'legacy', answerId: 'live', question: request.question } as const;

beforeEach(() => { vi.resetAllMocks(); });

it.each(['cfg', 'json', 'legacy'] as const)('isolates a closed broken script and keeps %s interactive', async protocol => {
  const blocks = [
    { js: 'const [n, setN] = useState(20);' },
    { jsx: '<Slider label="温度" value={n} onChange={setN} />' },
    { js: 'const secretResult = n * ;' },
    { js: 'const total = secretResult + 2; const independent = n * 1.8 + 32;' },
    { jsx: '<Value value={total} />' },
    { jsx: '<Value value={independent} />' },
    { md: '后续说明' },
  ];
  const parts = blocks.map((block, i) => {
    const [kind, value] = Object.entries(block)[0];
    if (protocol === 'json') return (i ? ',' : '{"blocks":[') + JSON.stringify(block) + (i === blocks.length - 1 ? ']}' : '');
    if (protocol === 'cfg') return '@@' + kind + '\n' + value + '\n@@end\n';
    return kind === 'js' ? '```js live\n' + value + '\n```\n' : value + '\n';
  });
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield* parts; });
  const output = channel();
  await runAnswer({ ...live, protocol }, output);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
  const diagnostics = output.log.filter(event => event.type === 'diagnostic');
  expect(diagnostics.filter(event => event.stage === 'parse')).toMatchObject([{ recoverable: true }]);
  expect(JSON.stringify(diagnostics)).not.toContain('secretResult');
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  try {
    let changed = false;
    for (const event of output.log) {
      if (event.type !== 'program.snapshot') continue;
      const { program } = event;
      expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
      if (!changed && program.bindings.length) {
        const { nodeId, eventId } = program.bindings[0];
        expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 30 }, program.version))
          .toMatchObject({ status: 'committed' });
        changed = true;
      }
    }
    const children = runtime.getSnapshot().tree?.children ?? [];
    expect(children.filter(n => n.type === 'Value')).toMatchObject([{ props: { value: 86 } }]);
    expect(children.at(-1)?.type).toBe('Markdown');
  } finally {
    runtime.dispose();
  }
});

it('reports visual repairs against the untouched live source with no follow-up call', async () => {
  const raw = '<Text content="说明" size="large" />';
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield raw; });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log).toMatchObject([
    { type: 'answer.start' }, { type: 'model.delta', delta: raw },
    { type: 'repair.records', version: 1, repairs: [{ method: 'local', code: 'visual.alias' }] },
    { type: 'program.snapshot', program: { schemaVersion: 2, version: 1 } },
    { type: 'answer.complete' },
  ]);
  const [snapshot] = output.log.filter(event => event.type === 'program.snapshot');
  expect((await renderTestProgram(snapshot.program)).children).toMatchObject([{ props: { size: 'lg' } }]);
  expect(streamModel).toHaveBeenCalledTimes(1);
});

it.each(['cfg', 'json'] as const)('publishes the first complete %s control before the next upstream chunk', async protocol => {
  const script = 'const [n, setN] = useState(20);';
  const slider = '<Slider label="摄氏温度" value={n} onChange={setN} size="lg" tone="accent" unit="℃" />';
  const readout = '<Value value={n * 1.8 + 32} unit="°F" />';
  const prefix = protocol === 'cfg'
    ? `@@js\n${script}\n@@end\n@@jsx\n${slider}\n@@end\n`
    : `{"blocks":[${JSON.stringify({ js: script })},${JSON.stringify({ jsx: slider })}`;
  const tail = protocol === 'cfg' ? `@@jsx\n${readout}\n@@end\n` : `,${JSON.stringify({ jsx: readout })}]}`;
  const output = channel();
  const snapshots = () => output.log.filter(event => event.type === 'program.snapshot');
  let atPause: ProgramSnapshot | undefined;
  vi.mocked(streamModel).mockImplementationOnce(async function* (_req, _signal, _settings, hooks) {
    yield prefix.slice(0, -1);
    yield prefix.slice(-1);
    atPause = snapshots().at(-1)?.program;
    yield tail;
    hooks?.onUsage?.({ input_tokens: 123, output_tokens: 45 });
  });
  const observe = vi.fn();
  await runAnswer({ ...live, protocol }, output, undefined, { onUsage: observe });
  expect((await renderTestProgram(atPause))?.children).toMatchObject([
    { type: 'Slider', props: { size: 'lg', tone: 'accent', unit: '℃' } },
  ]);
  expect((await renderTestProgram(snapshots().at(-1)?.program))?.children?.at(-1)?.type).toBe('Value');
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(prefix + tail);
  expect(output.log.at(-1)?.type).toBe('answer.complete');
  expect(observe).toHaveBeenCalledWith(live.answerId, { input_tokens: 123, output_tokens: 45 });
  expect(JSON.stringify(output.log)).not.toContain('input_tokens');
});

it('查阅按顺序送达且不进入原文、快照和主生成回执，配置只读一次', async () => {
  const output = channel();
  const resolveModelConfig = vi.fn<typeof readModelConfig>(async () => ({ enabled: true, model: 'test', apiKey: 'mock-only' }));
  const onLookup = vi.fn();
  const onGenerationEnd = vi.fn();
  const onUsage = vi.fn();
  const lookup = { components: ['Icon', 'Card'] as const, elapsedMs: 11, usage: { inputTokens: 22, outputTokens: 4 } };
  const extra = { components: ['Value'] as const, elapsedMs: 13 };
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, _signal, settings, hooks) {
    expect(settings).toMatchObject({ enabled: true, model: 'test' });
    const unfiltered = { ...lookup, call_id: 'internal-only' };
    await hooks!.onLookupStart!();
    expect(output.log).toEqual([
      { schemaVersion: 1, answerId: live.answerId, type: 'answer.start' },
      { schemaVersion: 1, answerId: live.answerId, type: 'model.lookup.start' },
    ]);
    expect(onLookup).not.toHaveBeenCalled();
    await hooks!.onLookup!(unfiltered);
    expect(output.log.map(m => m.type)).toEqual(['answer.start', 'model.lookup.start', 'model.lookup']);
    expect(onLookup).toHaveBeenCalledWith(live.answerId, lookup);
    await hooks!.onLookupStart!();
    await hooks!.onLookup!(extra);
    expect(onUsage).not.toHaveBeenCalled();
    expect(onGenerationEnd).not.toHaveBeenCalled();
    yield '回答正文\n';
    hooks?.onUsage?.({ input_tokens: 31, output_tokens: 7 });
  });
  await runAnswer({ ...live, model: 'test' }, output, undefined, { resolveModelConfig, onLookup, onUsage, onGenerationEnd });
  expect(resolveModelConfig.mock.calls).toEqual([['test']]);
  expect(readModelConfig).not.toHaveBeenCalled();
  expect(onGenerationEnd.mock.calls).toEqual([[live.answerId]]);
  expect(onUsage.mock.calls).toEqual([[live.answerId, { input_tokens: 31, output_tokens: 7 }]]);
  expect(onLookup.mock.calls).toEqual([[live.answerId, lookup], [live.answerId, extra]]);
  expect(output.log.filter(m => m.type === 'model.lookup' || m.type === 'model.lookup.start').map(m => m.type))
    .toEqual(['model.lookup.start', 'model.lookup', 'model.lookup.start', 'model.lookup']);
  expect(output.log.filter(m => m.type === 'model.lookup')).toMatchObject([lookup, extra]);
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe('回答正文\n');
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.complete', usage: { inputTokens: 31, outputTokens: 7 } });
  expect(JSON.stringify(output.log)).not.toMatch(/mock-only|internal-only|private-question/u);
});

it('模拟场景隔离本机读取器与查阅、计费回调', async () => {
  const output = channel();
  const observer = vi.fn();
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, _signal, config, hooks) {
    expect([config, hooks?.onUsage, hooks?.onLookup, hooks?.onLookupStart]).toEqual([undefined, undefined, undefined, undefined]);
    yield '模拟正文\n';
  });
  await runAnswer(request, output, undefined, {
    resolveModelConfig: observer, onLookup: observer, onUsage: observer, onGenerationEnd: observer,
  });
  expect(observer).not.toHaveBeenCalled();
  expect(output.log.at(-1)?.type).toBe('answer.complete');
});

function nestedAnswer(protocol: 'cfg' | 'json' | 'legacy') {
  const script = 'const [n, setN] = useState(2);';
  const open = '<Card><Box><Slider label="份数" value={n} onChange={setN}/>';
  const readout = '<Value value={n * 50} unit="克"/>';
  if (protocol === 'json') {
    const encode = (text: string) => JSON.stringify(text).slice(1, -1);
    return ['{"blocks":[' + JSON.stringify({ js: script }) + ',{"jsx":"' + encode(open),
      encode(readout), '</Box></Card>"}]}'];
  }
  return protocol === 'cfg'
    ? ['@@js\n' + script + '\n@@end\n@@jsx\n' + open, readout, '</Box></Card>\n@@end\n']
    : ['```js live\n' + script + '\n```\n' + open, readout, '</Box></Card>\n'];
}

it.each(['cfg', 'json', 'legacy'] as const)('publishes usable %s subtrees before a single card closes', async protocol => {
  const parts = nestedAnswer(protocol);
  const output = channel();
  const frames = () => output.log.filter(event => event.type === 'program.snapshot');
  const checkpoints: number[] = [];
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    for (const part of parts) {
      yield part;
      checkpoints.push(frames().length);
    }
  });
  await runAnswer({ ...live, protocol }, output);
  expect(output.log.at(-1)?.type).toBe('answer.complete');
  expect(output.log.filter(event => event.type === 'model.delta').map(event => event.delta)).toEqual(parts);
  expect(output.log.filter(event => event.type === 'diagnostic' || event.type.startsWith('repair.'))).toEqual([]);
  const first = frames()[checkpoints[0] - 1]?.program;
  const next = frames()[checkpoints[1] - 1]?.program;
  expect(first?.bindings).toHaveLength(1);
  expect(next?.bindings).toEqual(first?.bindings);
  expect(checkpoints[1]).toBeGreaterThan(checkpoints[0]);
  // 封口只验证协议和真正的闭合标签，不产生一份内容相同的快照。
  expect(checkpoints[2]).toBe(checkpoints[1]);
  expect(frames()).toHaveLength(checkpoints[2]);
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  try {
    for (const { program } of frames()) {
      expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
      if (program === first) {
        const { nodeId, eventId } = program.bindings[0];
        expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 5 }, program.version))
          .toMatchObject({ status: 'committed' });
      }
    }
    expect(runtime.getSnapshot().tree?.children).toMatchObject([
      { type: 'Card', children: [{ type: 'Box', children: [
        { type: 'Slider', props: { value: 5 } }, { type: 'Value', props: { value: 250 } },
      ] }] },
    ]);
  } finally { runtime.dispose(); }
});

it.each(['cfg', 'json'] as const)('keeps a published %s subtree if the same block ends with a syntax error', async protocol => {
  const [head] = nestedAnswer(protocol);
  const tail = protocol === 'cfg'
    ? '</Broken>\n@@end\n@@md\n后文仍可阅读\n@@end\n'
    : '</Broken>"},{"md":"后文仍可阅读"}]}';
  const output = channel();
  let paused: StreamMessage[] = [];
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield head;
    yield '</Bro';
    paused = output.log.slice();
    yield tail.slice(5);
  });
  await runAnswer({ ...live, protocol }, output);
  expect(paused.some(event => event.type === 'program.snapshot' && event.program.bindings.length === 1)).toBe(true);
  expect(paused.some(event => event.type === 'diagnostic' || event.type.startsWith('repair.'))).toBe(false);
  const snapshots = output.log.filter(event => event.type === 'program.snapshot');
  const index = snapshots.findIndex(event => event.program.bindings.length === 1);
  expect(snapshots.slice(index).every(event => event.program.bindings.length === 1)).toBe(true);
  expect((await renderTestProgram(snapshots.at(-1)?.program))?.children?.at(-1))
    .toMatchObject({ type: 'Markdown', props: { content: '后文仍可阅读' } });
  expect(output.log.filter(event => event.type === 'diagnostic')).toMatchObject([{ stage: 'parse', recoverable: true }]);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it.each(['cfg', 'json'] as const)('diagnoses a truncated %s envelope without losing earlier text', async protocol => {
  const prefix = protocol === 'cfg' ? '@@md\n保留\n@@end\n' : '{"blocks":[{"md":"保留"}';
  const broken = protocol === 'cfg' ? '@@js\nsecretCode' : ',{"js":"secretCode';
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield prefix; yield broken; });
  const output = channel();
  await runAnswer({ ...live, protocol }, output);
  expect(output.log.some(m => m.type === 'program.snapshot')).toBe(true);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'diagnostic', stage: 'protocol', line: expect.any(Number) },
    { type: 'answer.error', message: '模型输出不符合所选协议。' },
  ]);
  expect(JSON.stringify(output.log.slice(-2))).not.toContain('secretCode');
});

it.each(['cfg', 'json'] as const)('flushes batched %s Markdown while upstream pauses and switches blocks after a snapshot', async protocol => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
  try {
    const prefix = protocol === 'cfg' ? '@@md\n半' : '{"blocks":[{"md":"半';
    const next = protocol === 'cfg' ? '\n@@end\n@@md\n下一' : '"},{"md":"下一';
    const last = protocol === 'cfg' ? '段\n@@end\n@@jsx\n<Divider />\n@@end\n' : '段"},{"jsx":"<Divider />"}]}';
    const output = channel();
    const preview = () => output.log.filter(message => message.type === 'markdown.delta');
    let atPause: ReturnType<typeof preview> = [];
    vi.mocked(streamModel).mockImplementationOnce(async function* () {
      yield prefix;
      yield '句';
      expect(preview()).toMatchObject([{ offset: 0, delta: '半' }]);
      await vi.advanceTimersByTimeAsync(60);
      atPause = preview();
      yield next;
      yield last;
    });
    await runAnswer({ ...live, protocol }, output);
    expect(atPause).toMatchObject([{ offset: 0, delta: '半' }, { offset: 1, delta: '句' }]);
    expect(preview()).toMatchObject([{ offset: 0, delta: '半' }, { offset: 1, delta: '句' }, { offset: 0, delta: '下一' }]);
    const snapshots = output.log.filter(message => message.type === 'program.snapshot');
    const trees = await Promise.all(snapshots.map(({ program }) => renderTestProgram(program)));
    expect(trees.map(tree => tree.children)).toMatchObject([
      [{ type: 'Markdown', props: { content: '半句' } }],
      [{ type: 'Markdown', props: { content: '半句' } }, { type: 'Markdown', props: { content: '下一段' } }, { type: 'Divider' }],
    ]);
    expect(output.log.indexOf(snapshots[0])).toBeLessThan(output.log.indexOf(preview()[2]));
    expect(output.log.filter(message => message.type === 'model.delta').map(({ delta }) => delta).join(''))
      .toBe(prefix + '句' + next + last);
    expect(output.log.at(-1)).toMatchObject({ type: 'answer.complete' });
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
});

it.each([
  ['cfg', '@@md\n \t\n@@end\n'],
  ['json', '{"blocks":[{"md":" \\t"}]}'],
] as const)('rejects a %s envelope containing only blank Markdown', async (protocol, source) => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield source; });
  const output = channel();
  await runAnswer({ ...request, protocol }, output);
  expect(output.log.filter(message => message.type === 'markdown.delta')).toEqual([]);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型未返回可显示的内容。' });
});

it('still completes when a valid dialog has no child nodes', async () => {
  const source = '@@md\n \n@@end\n@@jsx\n<Dialog label="打开说明" title="说明" />\n@@end\n';
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield source; });
  const output = channel();
  await runAnswer({ ...request, protocol: 'cfg' }, output);
  expect(output.log.some(message => message.type === 'program.snapshot')).toBe(true);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.complete' });
});

it.each(['cancel', 'interrupt', 'truncated'] as const)('drops buffered Markdown on %s', async mode => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
  const output = channel();
  try {
    vi.mocked(streamModel).mockImplementationOnce(async function* () {
      yield '@@md\n完整\n@@end\n@@md\n游离';
      yield '仍在缓冲';
      if (mode === 'cancel') output.connection.abort();
      if (mode === 'interrupt') throw new ModelError('interrupted');
    });
    await runAnswer({ ...live, protocol: 'cfg' }, output);
    const count = output.log.length;
    await vi.advanceTimersByTimeAsync(100);
    expect(output.log).toHaveLength(count);
    expect(output.log.filter(message => message.type === 'markdown.delta')).toMatchObject([{ offset: 0, delta: '游离' }]);
    expect(output.log.filter(message => message.type === 'program.snapshot')).toHaveLength(1);
    if (mode !== 'cancel') expect(output.log.at(-1)).toMatchObject({ type: 'answer.error' });
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
});

it('terminates a paused stream when the scheduled compile finds an invalid JSON escape', async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
  const output = channel();
  try {
    let abortedWhilePaused = false;
    vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal) {
      yield '{"blocks":[{"md":"有效前缀';
      yield '\\q';
      await vi.advanceTimersByTimeAsync(60);
      abortedWhilePaused = signal.aborted;
    });
    await runAnswer({ ...live, protocol: 'json' }, output);
    expect(abortedWhilePaused).toBe(true);
    expect(output.log.filter(message => message.type === 'markdown.delta')).toMatchObject([{ offset: 0, delta: '有效前缀' }]);
    expect(output.log.some(message => message.type === 'program.snapshot')).toBe(false);
    expect(output.log.slice(-2)).toMatchObject([
      { type: 'diagnostic', stage: 'protocol' }, { type: 'answer.error', message: '模型输出不符合所选协议。' },
    ]);
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
});

it('batches rapid offline Markdown without publishing program versions for its prefixes', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
  const compile = vi.spyOn(SourceCompiler.prototype, 'replace');
  const output = channel();
  const text = '字'.repeat(2000);
  try {
    vi.mocked(streamModel).mockImplementationOnce(async function* () {
      yield '@@md\n首';
      yield* text;
      yield '\n@@end\n';
    });
    await runAnswer({ ...request, protocol: 'cfg' }, output);
    const previews = output.log.filter(message => message.type === 'markdown.delta');
    let position = 0;
    for (const { offset, delta } of previews) {
      expect(offset).toBe(position);
      position += delta.length;
    }
    expect(('首' + text).startsWith(previews.map(({ delta }) => delta).join(''))).toBe(true);
    expect(previews.length).toBeGreaterThan(1);
    expect(compile.mock.calls.length).toBeLessThan(20);
    expect(output.log.filter(message => message.type === 'model.delta')).toEqual([]);
    const snapshots = output.log.filter(message => message.type === 'program.snapshot');
    expect(snapshots).toMatchObject([{ program: { version: 1 } }]);
    expect((await renderTestProgram(snapshots[0].program)).children)
      .toMatchObject([{ type: 'Markdown', props: { content: '首' + text } }]);
    expect(output.log.at(-1)).toMatchObject({ type: 'answer.complete' });
  } finally {
    compile.mockRestore();
    clock.mockRestore();
  }
});

it('points to the outer example fence once when references fail without running the example', async () => {
  const example = '# 配置\n```\n\n```js live\nconst rate = 77;\n```\n';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield example;
    yield '<Value value={rate} />\n';
    yield '<Value value={rate * 2} />\n<Text>保留</Text>';
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.filter(m => m.type === 'diagnostic')).toMatchObject([
    { line: 2, message: '普通代码围栏内的 js live 不会执行，请检查围栏配对。' },
    { line: 7, column: 8 }, { line: 8, column: 8 },
  ]);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield example; });
  const normal = channel();
  await runAnswer(live, normal);
  expect(normal.log.filter(m => m.type === 'diagnostic')).toEqual([]);
  expect(normal.log.at(-1)?.type).toBe('answer.complete');
});

it('coalesces fine-grained live chunks but preserves text, JSX boundaries and the tail', async () => {
  expect(shouldCompile('x', 128, 0)).toBe(true);
  expect(shouldCompile('x', 1, 50)).toBe(true);
  expect(shouldCompile('x', 1, 49)).toBe(false);
  const chunks = ['开始', '一', '二', '三', '\n', '<Text', ' content="结果"', '/>', '\n', '尾', '文'];
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield* chunks; });
  const output = channel();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
  try { await runAnswer(live, output); } finally { clock.mockRestore(); }
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta)).toEqual(chunks);
  const programs = output.log.filter(m => m.type === 'program.snapshot');
  expect(programs.length).toBeLessThan(chunks.length);
  expect((await renderTestProgram(programs.at(-1)?.program))?.children).toMatchObject([
    { type: 'Markdown' }, { type: 'Text' }, { type: 'Markdown', props: { content: '尾文' } },
  ]);
  expect(output.log.at(-1)?.type).toBe('answer.complete');
});

it.each([undefined, 120_000])('真实模式只在明确设置总时限时中止持续的多轮回答 (%s)', async timeoutMs => {
  vi.useFakeTimers();
  try {
    const settings = { enabled: true, model: 'offline-only', apiKey: 'fake-only', timeoutMs } as const;
    vi.mocked(readModelConfig).mockResolvedValueOnce(settings);
    const aborted: boolean[] = [];
    vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal, _config, hooks) {
      await vi.advanceTimersByTimeAsync(46_000);
      aborted.push(signal.aborted);
      await hooks!.onLookup!({ components: ['Row'], elapsedMs: 46_000 });
      await vi.advanceTimersByTimeAsync(71_000);
      await hooks!.onLookup!({ components: ['Slider'], elapsedMs: 71_000 });
      yield '仍有输出\n';
      await vi.advanceTimersByTimeAsync(3_000);
      aborted.push(signal.aborted);
      if (signal.aborted) return;
      await vi.advanceTimersByTimeAsync(600_000);
      yield '最后一段';
    });
    const output = channel();
    await runAnswer(live, output);
    expect(aborted).toEqual([false, timeoutMs !== undefined]);
    expect(output.log.filter(m => m.type === 'model.lookup')).toHaveLength(2);
    expect(output.log.some(m => m.type === 'program.snapshot')).toBe(true);
    if (timeoutMs === undefined) {
      expect(output.log.filter(m => m.type === 'model.delta').at(-1)?.delta).toBe('最后一段');
      expect(output.log.at(-1)?.type).toBe('answer.complete');
    } else {
      expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型请求超时。' });
    }
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('真实模式无限制时断开连接仍取消续查，保留此前回执', async () => {
  const output = channel();
  let stopped = false;
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal, _config, hooks) {
    await hooks!.onLookupStart!();
    await hooks!.onLookup!({ components: ['Grid'], elapsedMs: 22 });
    await hooks!.onLookupStart!();
    output.connection.abort();
    stopped = signal.aborted;
    yield '迟到内容';
  });
  await runAnswer(live, output);
  expect(stopped).toBe(true);
  expect(output.log.map(m => m.type)).toEqual(['answer.start', 'model.lookup.start', 'model.lookup', 'model.lookup.start']);
  expect(output.end).toHaveBeenCalledOnce();
});

it('连接已取消时不发送排队的查阅开始信号', async () => {
  const output = channel();
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, _signal, _config, hooks) {
    const pending = hooks!.onLookupStart!();
    output.connection.abort();
    await pending;
  });
  await runAnswer(live, output);
  expect(output.log.map(m => m.type)).toEqual(['answer.start']);
  expect(output.end).toHaveBeenCalledOnce();
});

function channel() {
  const connection = new AbortController();
  const log: StreamMessage[] = [];
  const send = async (message: StreamMessage) => { log.push(message); };
  return { connection, log, send, signal: connection.signal, end: vi.fn() };
}

it.each([
  ['```js live\nconst rows = [[1]].map(async ([n]) => n);\n```', 'compile', '只允许同步计算。'],
  ['# 说明\n```js live\nconst [counter, setCounter] = useState(', 'parse', '执行块缺少结束围栏。'],
  ['# 说明\n' + '中'.repeat(22000), 'input', '原文超过 64 KiB 的 UTF-8 大小上限。'],
])('reports a safe cause and location for fatal diagnostics (%#)', async (source, stage, message) => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield source; });
  const output = channel();
  await runAnswer(request, output);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'diagnostic', stage, line: expect.any(Number), message },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
  expect(JSON.stringify(output.log)).not.toMatch(/setCounter|private-question|answer.complete|"partial"/);
  expect(output.log.some(event => event.type === 'model.delta')).toBe(false);
  expect(output.end).toHaveBeenCalledOnce();
});

it.each(['<PrivateIdentifier />\n', '<Card>\n  <PrivateIdentifier />\n</Card>\n', '<Text content=" " />\n<PrivateIdentifier />\n'])(
  'does not report a partial completion when recovery leaves no content (%#)', async source => {
    vi.mocked(streamModel).mockImplementationOnce(async function* () { yield source; });
    const output = channel();
    await runAnswer(request, output);
    expect(output.log.filter(event => event.type === 'diagnostic')).toMatchObject([
      { stage: 'compile', line: expect.any(Number), column: expect.any(Number), recoverable: true, message: '组件名称未注册。' },
    ]);
    expect(output.log.at(-1)).toEqual({
      schemaVersion: 1, answerId: request.answerId, type: 'answer.error', message: '模型未返回可显示的内容。',
    });
    expect(JSON.stringify(output.log)).not.toContain('PrivateIdentifier');
  },
);

it('keeps a visible card heading and only names attributes from the shared catalog', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield '<Card title="保留的卡片">\n<Box title="私密文字" />\n<Box privateOption="另一个值" />\n</Card>\n';
  });
  const output = channel();
  await runAnswer(request, output);
  const diagnostics = output.log.filter(event => event.type === 'diagnostic');
  expect(diagnostics).toMatchObject([
    { line: 2, message: '当前组件不支持 title 属性。' },
    { line: 3, message: '组件使用了不受支持的属性。' },
  ]);
  expect(JSON.stringify(diagnostics)).not.toMatch(/privateOption|私密文字|另一个值/);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it('publishes a fixed protocol diagnostic without exposing the unrecognized source marker', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield '@@privateMarker\nsecret\n@@end\n'; });
  const output = channel();
  await runAnswer({ ...request, protocol: 'cfg' }, output);
  expect(output.log.filter(event => event.type === 'diagnostic')).toEqual([{
    schemaVersion: 1, answerId: request.answerId, type: 'diagnostic', stage: 'protocol', line: 1, column: 3,
    message: 'CFG 内容块必须以 @@md、@@js 或 @@jsx 开始，标记后需要换行。',
  }]);
});

it('relays all live text, publishes multiple safe diagnostics with a snapshot and keeps later content', async () => {
  const chunks = [
    '```js live\nconst [n, setN] = useState(2);\n```\n<Card>\n  <Slider label="数量" value={n} onChange={setN} />\n',
    '  <PrivateIdentifier label="private-value" />\n' +
      '  <Text privateOption="private-value" />\n' +
      '  <BarChart label="private-chart-value" labels={["基准"]} values={[4, 9]} />\n' +
      '  <Text>有效兄弟</Text>\n',
    '  <Text>后来内容</Text>\n</Card>\n',
  ];
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield* chunks; });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.map(event => event.type)).toEqual([
    'answer.start', 'model.delta', 'program.snapshot',
    'model.delta', 'diagnostic', 'diagnostic', 'diagnostic', 'program.snapshot',
    'model.delta', 'program.snapshot', 'answer.error',
  ]);
  expect(output.log.filter(event => event.type === 'model.delta').map(event => event.delta)).toEqual(chunks);
  expect(output.log.filter(event => event.type === 'diagnostic')).toMatchObject([
    { stage: 'compile', line: 6, column: 3, recoverable: true, message: '组件名称未注册。' },
    { stage: 'compile', line: 7, column: expect.any(Number), recoverable: true, message: '组件使用了不受支持的属性。' },
    { stage: 'validate', line: 8, column: expect.any(Number), recoverable: true, message: '数值的数量必须与数据标签一致。' },
  ]);
  const programs = output.log.filter(event => event.type === 'program.snapshot').map(event => event.program);
  const initialSlider = (await renderTestProgram(programs[0])).children?.[0].children?.[0];
  expect((await renderTestProgram(programs.at(-1)))?.children?.[0].children).toMatchObject([
    { id: initialSlider?.id, type: 'Slider' },
    { type: 'Text', props: { content: '有效兄弟' } },
    { type: 'Text', props: { content: '后来内容' } },
  ]);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', message: '部分组件无法显示。', partial: true });
  expect(JSON.stringify(output.log.filter(event => event.type !== 'model.delta')))
    .not.toMatch(/PrivateIdentifier|private-value|private-chart-value|privateOption|private-question/);
  expect(output.end).toHaveBeenCalledOnce();
});

it('does not report an empty response as successful', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () { yield '  '; });
  const output = channel();
  await runAnswer(request, output);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error' });
});

it('publishes the deltas before compiling live source that ends with an unfinished tag', async () => {
  const prefix = '# 有效预览\n';
  const whitespace = ' \t\r\n';
  const unfinished = '<Box';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield prefix;
    yield '';
    yield whitespace;
    yield unfinished;
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.slice(0, 3)).toMatchObject([
    { type: 'answer.start' },
    { type: 'model.delta', delta: prefix },
    { type: 'program.snapshot' },
  ]);
  expect(output.log.filter(event => event.type === 'model.delta').map(event => event.delta)).toEqual([
    prefix, whitespace, unfinished,
  ]);
  expect(output.log.slice(-3)).toMatchObject([
    { type: 'model.delta', delta: unfinished },
    { type: 'diagnostic', stage: 'parse', line: 3, column: expect.any(Number) },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
});

it('ends as a failure when a recoverable problem is followed by an unfinished construct at completion', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield '# 有效预览\n<PrivateIdentifier />\n';
    yield '<Box>\n  <Text>未闭合</Text>\n';
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.filter(event => event.type === 'diagnostic')).toMatchObject([
    { stage: 'compile', recoverable: true }, { stage: 'parse' },
  ]);
  expect(output.log.at(-1)).toEqual({
    schemaVersion: 1, answerId: live.answerId, type: 'answer.error', message: '模型输出未通过编译。',
  });
});

it('观察器只记录生成失败类别，服务提示通过原错误事件显示', async () => {
  const onModelError = vi.fn();
  const output = channel();
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    throw new ModelError('upstream', '服务暂时不可用。');
  });
  await runAnswer(live, output, undefined, { onModelError });
  expect(onModelError.mock.calls).toEqual([[live.answerId, 'upstream']]);
  expect(output.log.at(-1)).toEqual({ schemaVersion: 1, answerId: live.answerId, type: 'answer.error', message: '服务暂时不可用。' });
});

it('keeps the live prefix when the upstream stream fails', async () => {
  const prefix = '# 有效预览\n';
  const partial = '<Box';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield prefix;
    yield partial;
    throw new ModelError('interrupted');
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.map(event => event.type)).toEqual([
    'answer.start', 'model.delta', 'program.snapshot', 'model.delta', 'answer.error',
  ]);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'model.delta', delta: partial },
    { type: 'answer.error', message: '模型流意外断开。' },
  ]);
});

it('relays the exact UTF-8 budget across deltas and rejects the first overflow', async () => {
  const prefix = '# 有效预览\n';
  const beforeEmoji = prefix + '中'.repeat(Math.floor((maxModelSourceBytes - Buffer.byteLength(prefix) - 4) / 3));
  const padding = ' '.repeat(maxModelSourceBytes - Buffer.byteLength(beforeEmoji) - 4);
  const accepted = [beforeEmoji + padding + '\ud83d', '\ude42'];
  const overflow = '多';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield* accepted;
    yield overflow;
    throw new Error('upstream must stop at the limit');
  });
  const output = channel();
  await runAnswer(live, output);
  const relayed = output.log.filter(event => event.type === 'model.delta').map(event => event.delta);
  expect(relayed).toEqual(accepted);
  expect(Buffer.byteLength(relayed.join(''))).toBe(maxModelSourceBytes);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'diagnostic', stage: 'input', message: '原文超过 64 KiB 的 UTF-8 大小上限。' },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
  expect(output.end).toHaveBeenCalledOnce();
});

it('reports the same input diagnostic if the SDK adapter reaches its temporary source limit first', async () => {
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield '<Text content="已有内容"/>\n';
    throw new ModelError('sourceLimit');
  });
  const output = channel();
  await runAnswer(live, output);
  expect(output.log.filter(m => m.type === 'model.delta')).toHaveLength(1);
  expect(output.log.slice(-2)).toMatchObject([
    { type: 'diagnostic', stage: 'input', message: '原文超过 64 KiB 的 UTF-8 大小上限。' },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  ]);
  expect(output.end).toHaveBeenCalledOnce();
});

it('applies the same live configuration to the SDK and the stream deadline', async () => {
  const output = channel();
  const settings = { enabled: true, model: 'test-model', apiKey: 'local-test', timeoutMs: 25 } as const;
  vi.mocked(readModelConfig).mockResolvedValueOnce(settings);
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal, config) {
    expect(config).toBe(settings);
    yield '@@md\n# 标题\n@@end\n';
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  });
  await runAnswer({ mode: 'live', protocol: 'cfg', question: '测试', answerId: 'deadline' }, output);
  expect(readModelConfig).toHaveBeenCalledOnce();
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型请求超时。' });
  expect(output.end).toHaveBeenCalledOnce();
});

it.each(['timeout', 'disconnect'])('cancels the upstream on %s', async reason => {
  const output = channel();
  let aborted = false;
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, signal) {
    yield '# 说明\n';
    const pending = new Promise<void>(resolve => signal.addEventListener('abort', () => {
      aborted = true;
      resolve();
    }, { once: true }));
    if (reason === 'disconnect') output.connection.abort();
    await pending;
    yield '迟到的内容';
  });
  await runAnswer(request, output, 30);
  expect(aborted).toBe(true);
  expect(output.log.map(message => message.type)).toEqual([
    'answer.start', 'program.snapshot', ...(reason === 'timeout' ? ['answer.error'] : []),
  ]);
  expect(output.end).toHaveBeenCalledOnce();
});
