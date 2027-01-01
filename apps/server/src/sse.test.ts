import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { Writable, type WritableOptions } from 'node:stream';
import { createGunzip, gunzipSync } from 'node:zlib';
import type { StreamMessage } from '@iui/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { openSse } from './sse';

const envelope = { schemaVersion: 1, answerId: 'sample' } as const;
const start = { ...envelope, type: 'answer.start' } as const;
const complete = { ...envelope, type: 'answer.complete' } as const;
const delta = (text: string): StreamMessage => ({ ...envelope, type: 'model.delta', delta: text });
const frame = (message: StreamMessage) => `data: ${JSON.stringify(message)}\n\n`;

class Response extends Writable {
  readonly headers: Record<string, string> = {};
  readonly chunks: Buffer[] = [];
  hold = false;
  release?: () => void;
  onChunk?: (chunk: Buffer) => void;

  appendHeader(name: string, value: string) { this.headers[name] = value; }
  writeHead(_status: number, headers: Record<string, string>) { Object.assign(this.headers, headers); }
  flushHeaders() {}

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void) {
    this.chunks.push(chunk);
    this.onChunk?.(chunk);
    if (this.hold) this.release = callback;
    else callback();
  }
}

function open(options?: { encoding?: string; splitUtf8?: boolean; writable?: WritableOptions }) {
  const response = new Response(options?.writable);
  const channel = openSse(response as unknown as ServerResponse, options?.splitUtf8, options?.encoding);
  return { response, channel };
}

afterEach(() => vi.useRealTimers());

it.each([
  [undefined, false], ['br, *', false], ['gzip;q=0, *;q=1', false], ['gzip;q=2', false],
  ['gzip;q=0.0000', false], ['br, GZip; Q=0.5', true], ['gzip;q=1.000', true], ['gzip', true],
] as const)('negotiates gzip for %s without changing the original frames', async (encoding, compressed) => {
  const { response, channel } = open({ encoding });
  const messages = [start, delta('第一段 🙂'), delta('\r\n'), delta('下一段'), complete];
  for (const message of messages) await channel.send(message);
  const finished = once(response, 'finish');
  channel.end();
  await finished;
  const body = Buffer.concat(response.chunks);
  expect(response.headers.Vary).toBe('Accept-Encoding');
  expect(response.headers['Content-Encoding']).toBe(compressed ? 'gzip' : undefined);
  expect((compressed ? gunzipSync(body) : body).toString()).toBe(messages.map(frame).join(''));
});

it('flushes the first text and critical events immediately, with timed and bounded delta writes', async () => {
  vi.useFakeTimers();
  const { response, channel } = open();
  const first = delta('第一条');
  const second = delta('第二条 🙂');
  const third = delta('第三条');
  await channel.send(first);
  await channel.send(second);
  await channel.send(third);
  expect(response.chunks.map(chunk => chunk.toString())).toEqual([frame(first)]);
  await vi.runOnlyPendingTimersAsync();
  expect(response.chunks.map(chunk => chunk.toString())).toEqual([frame(first), frame(second) + frame(third)]);

  const diagnostic = { ...envelope, type: 'diagnostic', line: 1, stage: 'compile', message: '示例' } as const;
  await channel.send(second);
  await channel.send(diagnostic);
  expect(response.chunks.at(-1)?.toString()).toBe(frame(second) + frame(diagnostic));
  const large = delta('界'.repeat(3000));
  await channel.send(large);
  expect(response.chunks.at(-1)?.toString()).toBe(frame(large));

  await channel.send(third);
  const finished = once(response, 'finish');
  channel.end();
  await finished;
  expect(response.chunks.at(-1)?.toString()).toBe(frame(third));
  expect(vi.getTimerCount()).toBe(0);
});

it('delivers compressed text and a program before the stream ends', async () => {
  const { response, channel } = open({ encoding: 'gzip' });
  const gunzip = createGunzip();
  const chunks: Buffer[] = [];
  response.onChunk = chunk => { gunzip.write(chunk); };
  gunzip.on('data', chunk => chunks.push(chunk));
  response.once('finish', () => gunzip.end());
  const first = delta('第一条');
  const pending = delta('后续');
  const program: StreamMessage = { ...envelope, type: 'program.snapshot', program: {
    ...envelope, schemaVersion: 2, version: 1,
    source: 'return { $ui: { id: "root", type: "Box", props: {}, children: [] } };',
    bindings: [], states: {}, outputs: [], collections: {}, regions: [], sites: [{ id: 'root', type: 'Box', fields: [] }],
  } };
  try {
    await channel.send(first);
    await vi.waitFor(() => expect(Buffer.concat(chunks).toString()).toBe(frame(first)));
    await channel.send(pending);
    await channel.send(program);
    await vi.waitFor(() => expect(Buffer.concat(chunks).toString()).toBe([first, pending, program].map(frame).join('')));
    expect(response.writableEnded).toBe(false);
  } finally {
    const decompressed = once(gunzip, 'end');
    channel.end();
    await decompressed;
  }
});

it('keeps the byte replay split even if gzip is accepted', async () => {
  const { response, channel } = open({ encoding: 'gzip', splitUtf8: true });
  const message = delta('🙂 帧');
  await channel.send(message);
  const [first, second] = response.chunks;
  expect(response.headers['Content-Encoding']).toBeUndefined();
  expect(response.chunks).toHaveLength(2);
  expect(first.at(-1)).toBe(0xf0);
  expect(second.at(0)).toBe(0x9f);
  expect(Buffer.concat(response.chunks).toString()).toBe(frame(message));
  channel.end();
});

it('does not write past backpressure and aborts outstanding sends on disconnect', async () => {
  const { response, channel } = open({ writable: { highWaterMark: 1 } });
  response.hold = true;
  const first = channel.send(start);
  const second = channel.send(delta('缓冲'));
  const third = channel.send(complete);
  const settled = Promise.allSettled([first, second, third]);
  expect(response.chunks.map(chunk => chunk.toString())).toEqual([frame(start)]);
  response.release?.();
  await first;
  expect(response.chunks).toHaveLength(2);
  expect(response.listenerCount('drain')).toBe(1);
  response.destroy();
  expect((await settled).map(result => result.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
  expect(channel.signal.aborted).toBe(true);
  expect(response.listenerCount('drain')).toBe(0);
  expect(response.chunks).toHaveLength(2);
  channel.end();
});

it.each([undefined, 'gzip'])('clears the delta timer and drops pending data after disconnect (%s)', async encoding => {
  vi.useFakeTimers();
  const { response, channel } = open({ encoding });
  await channel.send(delta('可见'));
  const written = response.chunks.length;
  await channel.send(delta('待发送'));
  expect(vi.getTimerCount()).toBe(1);
  const closed = once(response, 'close');
  response.destroy();
  await closed;
  expect(vi.getTimerCount()).toBe(0);
  expect(response.chunks).toHaveLength(written);
});

it('propagates response errors and closes the compressed stream', async () => {
  const { channel, response } = open({ encoding: 'gzip' });
  await channel.send(start);
  const failed = once(channel.signal, 'abort');
  const error = new Error('连接写入失败');
  response.destroy(error);
  await failed;
  expect(response.destroyed).toBe(true);
  await expect(channel.send(complete)).rejects.toBe(error);
  channel.end();
});
