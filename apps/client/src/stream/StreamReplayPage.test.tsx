// @vitest-environment jsdom

import type { ReplayRequest, Scalar } from '@iui/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { temperatureReplay } from '../../../../fixtures/runtime';
import { StreamReplayPage } from './StreamReplayPage';

const dispose = vi.hoisted(() => vi.fn());

vi.mock('../runtime-engine', async (importOriginal) => ({
  ...await importOriginal<typeof import('../runtime-engine')>(),
  WorkerEngine: class {
    async evaluate(_source: string, state: Readonly<Record<string, Scalar>>, outputs: readonly string[]) {
      return Object.fromEntries(outputs.map((name) => [name, Number(state.s1) * 1.8 + 32]));
    }

    dispose = dispose;
  },
}));

type Sendable = { type: string; [key: string]: unknown };

function connect(answerId: string) {
  const encoder = new TextEncoder();
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { writer = controller; },
  }), { headers: { 'Content-Type': 'text/event-stream' } });

  return {
    answerId,
    response,
    send(...messages: Sendable[]) {
      for (const message of messages) {
        writer.enqueue(encoder.encode(`data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`));
      }
    },
    snapshot(version: number) {
      return { type: 'program.snapshot', program: { ...temperatureReplay[version - 1], answerId } };
    },
    end(tail = '') {
      if (tail) writer.enqueue(encoder.encode(tail));
      writer.close();
    },
  };
}

function mockTransport() {
  const connections: ReturnType<typeof connect>[] = [];
  const fetch = vi.fn(async (url: string, request: RequestInit) => {
    if (url === '/api/resume') return new Response(null, { status: 204 });
    const { answerId } = JSON.parse(String(request.body)) as ReplayRequest;
    const connection = connect(answerId);
    connections.push(connection);
    return connection.response;
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, connections };
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function status(text: string) {
  return waitFor(() => expect(screen.getByTestId('stream-status').textContent).toBe(text));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  dispose.mockClear();
});

describe('StreamReplayPage', () => {
  it('retains the last slider, filters old snapshots and keeps inputs local after completion', async () => {
    const { fetch, connections } = mockTransport();
    render(<StreamReplayPage />);
    click('开始回放');
    const [stream] = connections;
    stream.send({ type: 'answer.start' }, stream.snapshot(1), stream.snapshot(2), { type: 'answer.paused' });
    await status('已暂停');
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: '摄氏温度' });
    fireEvent.change(slider, { target: { value: '30' } });
    click('继续');
    expect(JSON.parse(String(fetch.mock.calls[1][1].body))).toEqual({ answerId: stream.answerId });
    stream.send(stream.snapshot(2), stream.snapshot(1), stream.snapshot(3), stream.snapshot(4), { type: 'answer.complete' });
    await status('已完成');
    expect(screen.getByTestId('stream-version').textContent).toBe('V4');
    expect(screen.getByRole('slider')).toBe(slider);
    expect(screen.getByTestId('stream-preview').textContent).toContain('86 °F');
    expect(document.querySelectorAll('[data-result="ignored"]')).toHaveLength(2);
    fireEvent.change(slider, { target: { value: '100' } });
    await waitFor(() => expect(screen.getByTestId('stream-preview').textContent).toContain('212 °F'));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retains the current answer on cancellation and ignores a late stream after restart', async () => {
    const { fetch, connections } = mockTransport();
    render(<StreamReplayPage />);
    click('开始回放');
    const [previous] = connections;
    previous.send({ type: 'answer.start' }, previous.snapshot(2), { type: 'answer.paused' });
    await status('已暂停');
    const slider = screen.getByRole('slider');
    click('取消');
    await status('已取消');
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(screen.getByRole('slider')).toBe(slider);
    fireEvent.change(slider, { target: { value: '35' } });
    await waitFor(() => expect(screen.getByTestId('stream-preview').textContent).toContain('35'));

    click('重新开始');
    const current = connections[1];
    expect(current.answerId).not.toBe(previous.answerId);
    expect(dispose).toHaveBeenCalledTimes(1);
    await act(async () => {
      previous.send(previous.snapshot(4), { type: 'answer.complete' });
      current.send({ type: 'answer.start' }, current.snapshot(1), { type: 'answer.paused' });
    });
    await status('已暂停');
    expect(screen.getByTestId('stream-version').textContent).toBe('V1');
    expect(screen.queryByRole('slider')).toBeNull();
    expect(document.querySelector('[data-message-type="answer.complete"]')).toBeNull();
    await act(async () => { current.end(); });
    await status('已中断');
  });

  it('does not apply the last partial frame and retains the slider on unexpected EOF', async () => {
    const { connections } = mockTransport();
    render(<StreamReplayPage />);
    click('开始回放');
    const [stream] = connections;
    stream.send({ type: 'answer.start' }, stream.snapshot(2));
    stream.end('data: {"type":"program.snapshot"');

    await status('已中断');
    expect(screen.getByTestId('stream-version').textContent).toBe('V2');
    expect(screen.getByRole('alert').textContent).toContain('一条消息结束前');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '35' } });
    await waitFor(() => expect(screen.getByTestId('stream-preview').textContent).toContain('35'));
  });
});
