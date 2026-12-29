import { handleSettings } from './model/settings-api';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAnswerId, parseModelRequest, parseReplayRequest } from '@iui/protocol';
import { runAnswer } from './model/answer';
import type { ModelOutputBoundary, ModelUsage } from './model/provider';
import { runReplay, type ReplaySession } from './replay';
import { openSse } from './sse';

const maxBodyBytes = 1024;
const bodyTimeoutMs = 5000;
const maxPendingBodies = 32;
const maxActiveReplays = 16;

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function readJson(request: IncomingMessage, limit: number): Promise<unknown> {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, '请求需要 application/json。');
  }
  if (Number(request.headers['content-length']) > limit) {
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
      if (length > limit) fail(413, '请求内容过长。');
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

type ReplayOptions = {
  pauseTimeoutMs?: number;
  /** 仅用于本机专项评测，浏览器无法通过请求参数启用。 */
  onUsage?: (answerId: string, usage: ModelUsage) => void;
  onOutputBoundary?: (answerId: string, boundary: ModelOutputBoundary) => void;
};

export function createReplayMiddleware({ pauseTimeoutMs = 120_000, onUsage, onOutputBoundary }: ReplayOptions = {}) {
  const active = new Map<string, ReplaySession>();
  let pendingBodies = 0;
  let activeTests = 0;

  async function handle(request: IncomingMessage, response: ServerResponse, path: string) {
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      throw new RequestError(405, '请使用 POST。');
    }
    const scheme = 'encrypted' in request.socket && request.socket.encrypted ? 'https' : 'http';
    if (request.headers.origin !== undefined && request.headers.origin !== `${scheme}://${request.headers.host}`) {
      throw new RequestError(403, '只接受同源请求。');
    }
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') &&
      /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(request.headers.host ?? '');
    if (path === '/api/settings' && (!local || !request.headers.origin ||
        (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin'))) {
      throw new RequestError(403, '设置仅供本机同源页面使用。');
    }
    if (pendingBodies >= maxPendingBodies) throw new RequestError(503, '请求过多，请稍后重试。');

    let input: unknown;
    pendingBodies++;
    try {
      input = await readJson(request, path === '/api/settings' ? 16384 : path === '/api/answer' ? 4096 : maxBodyBytes);
    } finally {
      pendingBodies--;
    }
    if (response.destroyed) return;

    if (path === '/api/settings') {
      const testing = !!input && typeof input === 'object' && 'action' in input && input.action === 'test';
      if (testing && activeTests >= 3) throw new RequestError(429, '已有测试正在进行。');
      if (testing) activeTests++;
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once('close', abort);
      try {
        const reply = await handleSettings(input, controller.signal);
        if (response.destroyed) return;
        response.writeHead(reply.status, { 'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(JSON.stringify(reply.body));
      } finally {
        if (testing) activeTests--;
        response.off('close', abort);
      }
      return;
    }

    if (path === '/api/resume') {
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

    const options = path === '/api/answer' ? parseModelRequest(input) : parseReplayRequest(input);
    if (options === null) throw new RequestError(400, '回答请求无效。');
    if (options.mode === 'live' && !local) {
      throw new RequestError(403, '真实模式仅限本机。');
    }
    if (active.has(options.answerId)) throw new RequestError(409, '回答标识正在使用。');
    if (active.size >= maxActiveReplays) throw new RequestError(503, '活动回答过多，请稍后重试。');
    const session: ReplaySession = {};
    active.set(options.answerId, session);
    try {
      const channel = openSse(response, options.mode === 'byte', request.headers['accept-encoding']);
      if ('question' in options) {
        await runAnswer(options, channel, undefined,
          onUsage && (usage => onUsage(options.answerId, usage)),
          onOutputBoundary && (boundary => onOutputBoundary(options.answerId, boundary)));
      }
      else await runReplay(options, session, channel, pauseTimeoutMs);
    } finally {
      active.delete(options.answerId);
    }
  }

  return (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const path = request.url?.split('?', 1)[0];
    if (path !== '/api/settings' && path !== '/api/replay' && path !== '/api/resume' && path !== '/api/answer') return next();
    void handle(request, response, path).catch(error => {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) response.end();
      else if (error instanceof RequestError) sendError(response, error.status, error.message);
      else sendError(response, 500, '回放服务发生错误。');
    });
  };
}
