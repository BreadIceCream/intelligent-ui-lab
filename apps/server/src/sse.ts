import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import { setImmediate } from 'node:timers/promises';
import type { StreamMessage } from '@iui/protocol';

export function openSse(response: ServerResponse, splitUtf8 = false) {
  const controller = new AbortController();
  const { signal } = controller;
  response.once('close', () => controller.abort());
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();

  async function write(chunk: string | Uint8Array) {
    signal.throwIfAborted();
    if (!response.write(chunk)) await once(response, 'drain', { signal });
  }

  return {
    signal,
    async send(message: StreamMessage) {
      const frame = `data: ${JSON.stringify(message)}\n\n`;
      if (splitUtf8) {
        const bytes = Buffer.from(frame);
        const lead = bytes.findIndex(byte => byte >= 0xc0);
        const boundary = lead === -1 ? Math.floor(bytes.length / 2) : lead + 1;
        await write(bytes.subarray(0, boundary));
        await setImmediate(undefined, { signal });
        await write(bytes.subarray(boundary));
      } else {
        await write(frame);
      }
    },
    end() { response.end(); },
  };
}
