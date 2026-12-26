import { describe, expect, it } from 'vitest';
import { readStreamMessages } from './read-stream';

const answerId = '8a391270-d660-42dc-864b-903929a6572f';
const base = { schemaVersion: 1, answerId };

function response(text: string, bytewise = false) {
  const encoded = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      if (bytewise) {
        for (const byte of encoded) controller.enqueue(Uint8Array.of(byte));
      } else {
        controller.enqueue(encoded);
      }
      controller.close();
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

async function collect(text: string, bytewise = false) {
  const messages = [];
  for await (const message of readStreamMessages(response(text, bytewise), answerId)) messages.push(message);
  return messages;
}

describe('readStreamMessages', () => {
  it('decodes UTF-8 bytewise, joins data lines and handles split CRLF and multiple frames', async () => {
    const start = { ...base, type: 'answer.start' };
    const error = { ...base, type: 'answer.error', message: '温度换算暂停 🌡️' };
    const { message, ...envelope } = error;
    const data = JSON.stringify(envelope).slice(0, -1);
    const text = `\uFEFF: heartbeat\r\ndata: ${JSON.stringify(start)}\r\n\r\ndata: ${data},\rdata: "message": ${JSON.stringify(message)}}\n\n`;

    expect(await collect(text, true)).toEqual([start, error]);
    expect(await collect(text)).toEqual([start, error]);
  });

  it('does not emit an otherwise valid message without its closing empty line', async () => {
    const partial = `data: ${JSON.stringify({ ...base, type: 'answer.complete' })}\n`;
    await expect(collect(partial, true)).rejects.toThrow('连接在一条消息结束前中断');
  });

  it('rejects a foreign message and bounds an unterminated line', async () => {
    const foreign = { ...base, type: 'answer.complete', answerId: '2df91415-530a-4491-ab2c-a3d75cd3d1c3' };
    await expect(collect(`data: ${JSON.stringify(foreign)}\n\n`)).rejects.toThrow('无效的流消息');
    await expect(collect(`data: ${'a'.repeat(1024 * 1024)}`)).rejects.toThrow('超过大小限制');
  });
});
