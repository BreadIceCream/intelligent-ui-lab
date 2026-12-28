// @vitest-environment jsdom

import { maxModelSourceBytes, type ModelRequest, type ReplayRequest, type Scalar } from '@iui/protocol';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { temperatureReplay } from '../../../../fixtures/runtime';
import { ExperimentJournal, serializeReplay, summarizeExperiment } from '../experiment/journal';
import { parseExperiment } from '../experiment/replay';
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
    snapshot: (version: 2 | 3 | 4) => Frame;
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
    { type: 'repair.records', version: 3, repairs }, stream.snapshot(3),
  ));
  expect(result.current).toMatchObject({ version: 3, rawText: '旧原文', recovery: { effectiveText: '新原文', repairs } });
  expect(result.current.markdownPreview).toEqual({ text: '未结束', version: 3 });
  await act(async () => stream.send(text('的文字', 3), { type: 'diagnostic', stage: 'compile', line: 1, message: '局部诊断' }));
  expect(result.current.markdownPreview).toEqual({ text: '未结束的文字', version: 3 });
  await act(async () => stream.send({ type: 'repair.records', version: 4, repairs }, stream.snapshot(4)));
  expect(result.current.markdownPreview).toBeNull();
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
