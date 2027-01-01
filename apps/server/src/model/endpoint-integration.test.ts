import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createModelConfigStore } from './config';
import { handleSettings } from './settings-api';
import { streamModel } from './provider';
import { requestRepair } from './repair/provider';
import { createMockFetch } from './mock';
import { proseSource } from '../../../../fixtures/source';

function lookupStream() {
  const item = { type: 'function_call', name: 'get_component_docs', id: 'fc_1',
    call_id: 'call_1', arguments: '{"targets":["Text"]}', status: 'completed' };
  const address = { output_index: 0, item_id: item.id };
  return [
    { type: 'response.output_item.added', output_index: 0, item: { ...item, arguments: '', status: 'in_progress' } },
    { type: 'response.function_call_arguments.delta', ...address, delta: item.arguments },
    { type: 'response.function_call_arguments.done', ...address, arguments: item.arguments },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { status: 'completed', output: [item] } },
  ].map(frame => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join('');
}

it('同一兼容服务处理模型查询、文档查阅、续轮回答和独立修复', async () => {
  const apiKey = 'synthetic-loopback-only';
  const model = 'vendor/chat';
  const repairModel = 'vendor/editor';
  const question = '说明温度换算';
  const edit = { id: 'expression-10-18', replacement: 'c * 1.8 + 32' };
  const calls: unknown[] = [];
  const upstream = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    calls.push([req.method, req.url, body.model, req.headers.authorization === `Bearer ${apiKey}`]);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ object: 'model', id: model }));
    if (!body.stream) {
      const text = JSON.stringify({ repairs: [edit] });
      return res.end(JSON.stringify({ object: 'response', status: 'completed', output: [{
        id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }],
      }] }));
    }
    res.setHeader('Content-Type', 'text/event-stream');
    if (body.input === question) return res.end(lookupStream());
    if (!body.input.some((entry: { call_id?: string }) => entry.call_id === 'call_1')) return res.writeHead(400).end();
    const reply = await createMockFetch('prose', 'legacy', 1)('http://localhost/');
    res.end(await reply.text());
  });
  const directory = await mkdtemp(join(tmpdir(), 'iui-endpoint-'));
  try {
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    const address = upstream.address();
    if (!address || typeof address === 'string') throw Error('missing port');
    const origin = `http://127.0.0.1:${address.port}`;
    const baseURL = origin + '/gateway/v1/';
    const localFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (new URL(url).origin !== origin) throw Error('external network disabled');
      return localFetch(url, init);
    });
    const store = createModelConfigStore({
      directory: join(directory, 'settings'), legacyFile: join(directory, 'missing'),
      protect: { seal: async key => key, unseal: async secret => secret },
    });
    const signal = new AbortController().signal;
    expect(await handleSettings({ action: 'test', apiKey, model, baseURL }, signal)).toMatchObject({ status: 200 });
    await store.saveSettings({ apiKey, baseURL, models: [model, repairModel], repairEnabled: true, repairModel });
    const config = await store.readModelConfig(model);
    if (!config.enabled || !config.repair) throw Error('missing settings');
    const request = { mode: 'live', protocol: 'legacy', answerId: 'endpoint-test', model, question } as const;
    let text = '';
    for await (const part of streamModel(request, signal, config)) text += part;
    expect(text).toBe(proseSource);
    const result = await requestRepair(config.repair, config.apiKey, question, [{
      id: edit.id, kind: 'expression', source: 'c * +', available: ['c'], required: ['c'], problem: '表达式语法错误',
    }], signal);
    expect(result.repairs).toEqual([edit]);
    expect(calls).toEqual([
      ['GET', '/gateway/v1/models/vendor%2Fchat', undefined, true],
      ['POST', '/gateway/v1/responses', model, true],
      ['POST', '/gateway/v1/responses', model, true],
      ['POST', '/gateway/v1/responses', repairModel, true],
    ]);
  } finally {
    vi.unstubAllGlobals();
    upstream.close();
    upstream.closeAllConnections();
    await rm(directory, { recursive: true, force: true });
  }
});
