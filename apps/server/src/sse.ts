import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { constants, createGzip } from 'node:zlib';
import type { StreamMessage } from '@iui/protocol';

const deltaWindowMs = 8;
const maxDeltaBatchBytes = 8 * 1024;

function acceptsGzip(header: string | undefined): boolean {
  return header?.split(',').some(entry => {
    const [coding, ...parameters] = entry.trim().toLowerCase().split(';');
    if (coding.trim() !== 'gzip') return false;
    if (!parameters.length) return true;
    if (parameters.length !== 1) return false;
    const quality = /^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/u.exec(parameters[0].trim());
    return !!quality && Number(quality[1]) > 0;
  }) ?? false;
}

export function openSse(response: ServerResponse, splitUtf8 = false, acceptEncoding?: string) {
  const controller = new AbortController();
  const { signal } = controller;
  const gzip = !splitUtf8 && acceptsGzip(acceptEncoding) ? createGzip() : undefined;
  const output = gzip ?? response;
  const pending: string[] = [];
  let pendingBytes = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> | undefined;
  let firstDeltaSent = false;
  let ending = false;

  function clearPending() {
    clearTimeout(timer);
    timer = undefined;
    pending.length = 0;
    pendingBytes = 0;
  }

  function fail(error: unknown) {
    controller.abort(error);
    response.destroy();
  }

  signal.addEventListener('abort', () => {
    clearPending();
    gzip?.destroy();
  }, { once: true });
  response.once('close', () => controller.abort());
  response.once('error', fail);
  if (gzip) pipeline(gzip, response, error => { if (error) fail(error); });
  if (!splitUtf8) response.appendHeader('Vary', 'Accept-Encoding');
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Accel-Buffering': 'no',
    ...(gzip && { 'Content-Encoding': 'gzip' }),
  });
  response.flushHeaders();

  async function write(chunk: string | Uint8Array) {
    signal.throwIfAborted();
    if (!output.write(chunk)) await once(output, 'drain', { signal });
  }

  async function writeBatch(batch: string) {
    if (splitUtf8) {
      const bytes = Buffer.from(batch);
      const lead = bytes.findIndex(byte => byte >= 0xc0);
      const boundary = lead === -1 ? Math.floor(bytes.length / 2) : lead + 1;
      await write(bytes.subarray(0, boundary));
      await setImmediate(undefined, { signal });
      await write(bytes.subarray(boundary));
      return;
    }
    await write(batch);
    if (gzip) {
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        gzip.flush(constants.Z_SYNC_FLUSH, () => {
          signal.removeEventListener('abort', abort);
          resolve();
        });
      });
    }
  }

  function flush(frame?: string) {
    if (frame !== undefined) pending.push(frame);
    if (!pending.length) return;
    const batch = pending.join('');
    clearPending();
    writing = writeBatch(batch).catch(error => {
      fail(error);
      throw error;
    }).finally(() => { writing = undefined; });
    return writing;
  }

  async function finish() {
    while (writing) await writing;
    if (signal.aborted) return;
    await flush();
    if (!signal.aborted) output.end();
  }

  return {
    signal,
    async send(message: StreamMessage) {
      while (writing) await writing;
      signal.throwIfAborted();
      if (ending) throw new Error('SSE 流已结束。');
      const frame = `data: ${JSON.stringify(message)}\n\n`;
      if (!splitUtf8 && message.type === 'model.delta') {
        const bytes = Buffer.byteLength(frame);
        if (firstDeltaSent && pendingBytes + bytes < maxDeltaBatchBytes) {
          // 调用方可以继续读取上游，真正写出时仍须等待传输背压。
          pending.push(frame);
          pendingBytes += bytes;
          timer ??= setTimeout(() => { void flush()?.catch(() => {}); }, deltaWindowMs);
          return;
        }
        firstDeltaSent = true;
      }
      await flush(frame);
    },
    end() {
      if (ending) return;
      ending = true;
      void finish().catch(fail);
    },
  };
}
