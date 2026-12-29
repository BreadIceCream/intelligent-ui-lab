import { parseStreamMessage, type StreamMessage } from '@iui/protocol';

const maxFrameLength = 1024 * 1024;

export class StreamReadError extends Error {
  constructor(message: string, readonly kind: 'protocol' | 'connection' = 'protocol') {
    super(message);
  }
}

async function* readEventData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const reader = body.getReader();
  let pending = '';
  let previousCarriageReturn = false;
  let frameLength = 0;
  let data: string[] = [];

  try {
    while (true) {
      const chunk = await reader.read();
      let text = decoder.decode(chunk.value, { stream: !chunk.done });
      if (text.length > 0) {
        if (previousCarriageReturn && text.startsWith('\n')) text = text.slice(1);
        previousCarriageReturn = text.endsWith('\r');

        let offset = 0;
        for (const match of text.matchAll(/\r\n?|\n/g)) {
          const line = pending + text.slice(offset, match.index);
          pending = '';
          offset = match.index + match[0].length;

          if (line === '') {
            if (data.length > 0) yield data.join('\n');
            data = [];
            frameLength = 0;
            continue;
          }

          frameLength += line.length + 1;
          if (frameLength > maxFrameLength) throw new StreamReadError('流消息超过大小限制。');
          if (line === 'data') data.push('');
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }

        pending += text.slice(offset);
        if (frameLength + pending.length > maxFrameLength) throw new StreamReadError('流消息超过大小限制。');
      }

      if (chunk.done) {
        if (pending || data.length > 0) throw new StreamReadError('连接在一条消息结束前中断。', 'connection');
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function* readStreamMessages(
  response: Response,
  answerId: string,
  unavailableMessage = '服务器未能开始回放。',
): AsyncGenerator<StreamMessage> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (!response.ok || contentType !== 'text/event-stream' || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new StreamReadError(unavailableMessage, 'connection');
  }

  for await (const data of readEventData(response.body)) {
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      throw new StreamReadError('收到无法读取的流消息。');
    }

    const message = parseStreamMessage(value, answerId);
    if (!message) throw new StreamReadError('收到无效的流消息。');
    yield message;
  }
}
