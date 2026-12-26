import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAnswerId, parseReplayRequest } from '@iui/protocol';
import { runReplay, type ReplaySession } from './replay';
import { openSse } from './sse';

const maxBodyBytes = 1024;
const bodyTimeoutMs = 5000;
const maxPendingBodies = 32;
const maxActiveReplays = 16;

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function readJson(request: IncomingMessage): Promise<unknown> {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, '请求需要 application/json。');
  }
  if (Number(request.headers['content-length']) > maxBodyBytes) {
    throw new RequestError(413, '请求内容过长。');
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;
    const timer = setTimeout(() => fail(408, '读取请求超时。'), bodyTimeoutMs);

    function cleanup() {
      clearTimeout(timer);
      request.off('data', read);
      request.off('end', finish);
      request.off('close', closed);
      request.off('error', closed);
    }
    function fail(status: number, message: string) {
      request.pause();
      cleanup();
      reject(new RequestError(status, message));
    }
    function read(chunk: Buffer) {
      length += chunk.length;
      if (length > maxBodyBytes) fail(413, '请求内容过长。');
      else chunks.push(chunk);
    }
    function finish() {
      cleanup();
      try {
        resolve(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))));
      } catch {
        reject(new RequestError(400, '请求内容需要有效的 UTF-8 JSON。'));
      }
    }
    function closed() { fail(400, '读取请求时连接已关闭。'); }

    request.on('data', read);
    request.once('end', finish);
    request.once('close', closed);
    request.once('error', closed);
  });
}

function resumeAnswerId(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object' || !('answerId' in input) || Object.keys(input).length !== 1) return;
  if (isAnswerId(input.answerId)) return input.answerId;
}

function sendError(response: ServerResponse, status: number, message: string) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Connection: 'close',
  });
  response.end(JSON.stringify({ message }));
}

export function createReplayMiddleware({ pauseTimeoutMs = 120_000 } = {}) {
  const active = new Map<string, ReplaySession>();
  let pendingBodies = 0;

  async function handle(request: IncomingMessage, response: ServerResponse, replay: boolean) {
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      throw new RequestError(405, '请使用 POST。');
    }
    const scheme = 'encrypted' in request.socket && request.socket.encrypted ? 'https' : 'http';
    if (request.headers.origin !== undefined && request.headers.origin !== `${scheme}://${request.headers.host}`) {
      throw new RequestError(403, '只接受同源请求。');
    }
    if (pendingBodies >= maxPendingBodies) throw new RequestError(503, '请求过多，请稍后重试。');

    let input: unknown;
    pendingBodies++;
    try {
      input = await readJson(request);
    } finally {
      pendingBodies--;
    }
    if (response.destroyed) return;

    if (!replay) {
      const answerId = resumeAnswerId(input);
      if (answerId === undefined) throw new RequestError(400, '继续请求无效。');
      const session = active.get(answerId);
      if (!session) throw new RequestError(404, '回放会话不存在。');
      const resume = session.resume;
      if (!resume) throw new RequestError(409, '回放尚未暂停。');
      delete session.resume;
      resume();
      response.writeHead(204, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    const options = parseReplayRequest(input);
    if (options === null) throw new RequestError(400, '回放请求无效。');
    if (active.has(options.answerId)) throw new RequestError(409, '回答已有活动回放。');
    if (active.size >= maxActiveReplays) throw new RequestError(503, '回放会话过多，请稍后重试。');
    const session: ReplaySession = {};
    active.set(options.answerId, session);
    try {
      const channel = openSse(response, options.mode === 'byte');
      await runReplay(options, session, channel, pauseTimeoutMs);
    } finally {
      active.delete(options.answerId);
    }
  }

  return (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const path = request.url?.split('?', 1)[0];
    if (path !== '/api/replay' && path !== '/api/resume') return next();
    void handle(request, response, path === '/api/replay').catch(error => {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) response.end();
      else if (error instanceof RequestError) sendError(response, error.status, error.message);
      else sendError(response, 500, '回放服务发生错误。');
    });
  };
}
