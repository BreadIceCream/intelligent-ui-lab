// 从本机固定帧测量 HTTP 实体字节与首个快照到达时间，不访问模型。
// node tests/live/benchmark-stream.mjs [--history [--paced]] [--journal-only]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createGunzip } from 'node:zlib';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { batchFile, readBatch } from './batch-paths.mjs';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const load = async path => (await runnerImport(resolve(path), { configFile: false })).module;
const { openSse } = await load('apps/server/src/sse.ts');
const { ExperimentJournal } = await load('apps/client/src/experiment/journal.ts');
const { compileSource } = await load('packages/compiler/src/index.ts');
const meta = { answerId: 'stream-measurement', mode: 'live', protocol: 'cfg' };
const envelope = { schemaVersion: 1, answerId: meta.answerId };
const history = process.argv.includes('--history');
const paced = process.argv.includes('--paced');
assert(!paced || history, '--paced 需要使用带时间戳的 --history');
const deliveryTimes = new WeakMap();
const groups = [];
if (history) {
  for (const protocol of 'abc') {
    const batch = readBatch(`dynamic-view-${protocol}10`);
    for (const task of ['DYNORDER', 'DYNFILTER', 'DYNTASK']) {
      const file = batchFile(batch, `${task}.json`);
      const events = JSON.parse(await readFile(file, 'utf8')).events;
      const firstDelta = events.find(event => event.message.type === 'model.delta').ms;
      groups.push(events.map(({ message, ms }) => {
        deliveryTimes.set(message, Math.max(0, ms - firstDelta));
        return message;
      }));
    }
  }
} else {
  const start = '@@js\nconst [n,setN] = useState(7);\n@@end\n@@jsx\n<Stepper label="天数" value={n} onChange={setN}/>\n@@end\n';
  const parts = Array.from({ length: 12 }, (_, i) =>
    `@@jsx\n<Text content="对照测试 ${i + 1} · ${'原文增量🍎'.repeat(34)}"/>\n@@end\n`);
  const frames = [{ ...envelope, type: 'answer.start' }];
  let prefix = '';
  for (const [i, part] of [start, ...parts].entries()) {
    for (const delta of part) frames.push({ ...envelope, type: 'model.delta', delta });
    prefix += part;
    frames.push({ ...envelope, type: 'program.snapshot',
      program: { ...compileSource(prefix, meta.answerId, 'cfg'), version: i + 1 } });
  }
  groups.push([...frames, { ...envelope, type: 'answer.complete' }]);
}

const deltas = groups.flat().filter(frame => frame.type === 'model.delta');
const journalTimes = [];
for (let i = 0; i < 12; i++) {
  const journal = new ExperimentJournal(meta);
  const start = performance.now();
  for (const { delta } of deltas) journal.stream({ ...envelope, type: 'model.delta', delta });
  const duration = performance.now() - start;
  assert.equal(journal.getSnapshot().steps.length, deltas.length);
  if (i > 1) journalTimes.push(duration);
}
const median = times => times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
console.log(JSON.stringify({ history, deltas: deltas.length, journalMedianMs: median(journalTimes) }));

// 服务端在第一份程序后暂停，客户端看到完整事件才放行。统计不包括 TCP、HTTP 响应头和分块标记。
async function transfer(messages, encoding) {
  const expected = messages.map(m => 'data: ' + JSON.stringify(m) + '\n\n');
  const first = messages.findIndex(m => m.type === 'program.snapshot');
  assert(first >= 0);
  const prefixBytes = Buffer.byteLength(expected.slice(0, first + 1).join(''));
  let unlock;
  const gate = new Promise(resolveGate => { unlock = resolveGate; });
  let bytes = 0;
  let decoded = 0;
  let firstMs;
  let firstSend;
  let firstDeliveryMs;
  let sent;
  const server = createServer((req, res) => {
    sent = (async () => {
      const stream = openSse(res, false, req.headers['accept-encoding']);
      const origin = performance.now();
      for (const [index, message] of messages.entries()) {
        if (paced) {
          const wait = origin + deliveryTimes.get(message) - performance.now();
          if (wait >= 1) await delay(wait);
        }
        if (index === first) firstSend = performance.now();
        await stream.send(message);
        if (index === first) await gate;
      }
      await stream.end();
    })();
    sent.catch(error => res.destroy(error));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const started = performance.now();
    const request = get({ host: '127.0.0.1', port: server.address().port, agent: false,
      headers: { 'accept-encoding': encoding }, signal: AbortSignal.timeout(paced ? 120000 : 10000) });
    const [response] = await once(request, 'response');
    const gzip = response.headers['content-encoding'] === 'gzip';
    assert.equal(gzip, encoding === 'gzip');
    const data = gzip ? response.pipe(createGunzip()) : response;
    response.on('data', chunk => { bytes += chunk.length; });
    const chunks = [];
    for await (const chunk of data) {
      chunks.push(chunk);
      decoded += chunk.length;
      if (firstMs === undefined && decoded >= prefixBytes) {
        firstMs = performance.now() - started;
        firstDeliveryMs = performance.now() - firstSend;
        unlock();
      }
    }
    await sent;
    assert(Buffer.concat(chunks).equals(Buffer.from(expected.join(''))), '传输后原始帧不一致');
    return { bytes, firstMs, firstDeliveryMs };
  } finally {
    unlock();
    server.closeAllConnections();
    server.close();
  }
}

if (!process.argv.includes('--journal-only')) {
  for (const encoding of ['identity', 'gzip']) {
    const times = [];
    const delivery = [];
    let bytes = 0;
    for (let i = 0; i < (paced ? 1 : 4); i++) {
      let round = 0;
      for (const messages of groups) {
        const arrival = await transfer(messages, encoding);
        round += arrival.bytes;
        if (paced || i > 0) {
          times.push(arrival.firstMs);
          delivery.push(arrival.firstDeliveryMs);
        }
      }
      bytes = round;
    }
    console.log(JSON.stringify({ paced, encoding, bytes, firstProgramMedianMs: median(times),
      firstDeliveryMedianMs: median(delivery), samples: times.length }));
  }
}
