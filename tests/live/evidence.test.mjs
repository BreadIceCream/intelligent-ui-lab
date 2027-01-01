import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs, { mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureProgress, hasEvidence, publishEvidence, requireCaptureSuccess, reserveEvidence, transportCode } from './evidence.mjs';

test('流中计时不依赖模型修复，输出摘要也不能泄露独立验证内容', () => {
  const meta = { id: 'sample', question: 'private-test-detail', protocol: 'cfg', early: { success: true },
    submissions: 1, calls: 2, end: 'answer.complete', generation: [{ phase: 'lookup' }, { phase: 'answer' }] };
  const progress = captureProgress(meta, { streamProbe: true });
  assert.equal(progress.repairCalls, 0);
  assert.equal(progress.lookupCalls, 1);
  assert.equal(progress.early, true);
  assert.equal(progress.end, meta.end);
  assert.doesNotMatch(JSON.stringify(progress), /private-test-detail/);
  assert.deepEqual(captureProgress({ ...meta, repair: { calls: 2 } }, { validation: true, streamProbe: true }),
    { recorded: 1, submissions: 1, calls: 2, lookupCalls: 1, repairCalls: 2 });
});

test('从 SDK 嵌套的传输异常中提取底层白名单短码，有环或未知代码时不回显输入', () => {
  const wrap = code => ({ name: 'Error', cause: { name: 'TypeError', cause: { code } } });
  assert.equal(transportCode(wrap('UND_ERR_CONNECT_TIMEOUT')), 'UND_ERR_CONNECT_TIMEOUT');
  assert.equal(transportCode(wrap('ECONNRESET')), 'ECONNRESET');
  assert.equal(transportCode(wrap('sensitive-field')), 'unknown');
  const circular = { code: 'EPIPE' };
  circular.cause = circular;
  assert.equal(transportCode(circular), 'EPIPE');
});

function slot(t) {
  const dir = mkdtempSync(join(tmpdir(), 'iui-evidence-'));
  t.after(() => {
    for (const filename of readdirSync(dir)) unlinkSync(join(dir, filename));
    rmdirSync(dir);
  });
  return join(dir, 'TEMP');
}

for (const suffix of ['.json', '.ndjson']) {
  test(`只有 ${suffix} 时拒绝占位并保留原字节`, t => {
    const file = slot(t);
    const original = Buffer.from('first attempt\r\n');
    assert.equal(hasEvidence(file), false);
    writeFileSync(file + suffix, original);
    assert.equal(hasEvidence(file), true);
    assert.throws(() => reserveEvidence(file, 'TEMP'), /TEMP 已有记录/);
    assert.deepEqual(readdirSync(join(file, '..')), ['TEMP' + suffix]);
    assert.deepEqual(readFileSync(file + suffix), original);
  });
}

test('两个进程竞争同一槽位时只有一个独占成功', async t => {
  const file = slot(t);
  const helper = new URL('./evidence.mjs', import.meta.url).href;
  const script = `
    import { appendFileSync } from 'node:fs';
    import { EvaluationFailure, reserveEvidence } from ${JSON.stringify(helper)};
    const [file, mark] = process.argv.slice(1);
    try {
      reserveEvidence(file, 'TEMP');
      appendFileSync(file + '.ndjson', mark);
    } catch (error) {
      if (!(error instanceof EvaluationFailure)) throw error;
      process.exitCode = 1;
    }
  `;
  const attempts = ['first', 'second'].map(mark => once(spawn(process.execPath,
    ['--input-type=module', '--eval', script, file, mark], { stdio: 'inherit', windowsHide: true }), 'close'));
  const statuses = (await Promise.all(attempts)).map(([status]) => status).sort();
  assert.deepEqual(statuses, [0, 1]);
  assert.match(readFileSync(file + '.ndjson', 'utf8'), /^(first|second)$/u);
});

test('发布部分事件时生成完整 JSON，拒绝重写并保留逐条日志', t => {
  const file = slot(t);
  const event = { type: 'answer.start' };
  reserveEvidence(file, 'TEMP');
  writeFileSync(file + '.ndjson', JSON.stringify(event) + '\n');
  const meta = { id: 'TEMP', calls: 1, usage: null };
  const events = [{ ms: 4, message: event }];
  const circular = [];
  circular.push(circular);
  assert.throws(() => publishEvidence(file, meta, circular), TypeError);
  assert.deepEqual(readdirSync(join(file, '..')), ['TEMP.ndjson']);
  publishEvidence(file, meta, events);
  const original = readFileSync(file + '.json');
  assert.deepEqual(JSON.parse(original), { meta, events });
  assert.throws(() => publishEvidence(file, { id: 'TEMP', calls: 2 }, []), { code: 'EEXIST' });
  assert.deepEqual(readFileSync(file + '.json'), original);
  assert.equal(readFileSync(file + '.ndjson', 'utf8'), JSON.stringify(event) + '\n');
  assert.deepEqual(readdirSync(join(file, '..')).sort(), ['TEMP.json', 'TEMP.ndjson']);
});

test('无法重命名时移除本次空占位和临时文件，保留逐条日志', t => {
  const file = slot(t);
  reserveEvidence(file, 'TEMP');
  writeFileSync(file + '.ndjson', '{"kind":"event"}\n');
  const move = t.mock.method(fs, 'renameSync', (_source, target) => {
    assert.equal(target, file + '.json');
    assert.equal(readFileSync(target).length, 0);
    throw Error('rename failed');
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => publishEvidence(file, { id: 'TEMP' }, []), /rename failed/);
  } finally {
    move.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(readdirSync(join(file, '..')), ['TEMP.ndjson']);
  assert.equal(readFileSync(file + '.ndjson', 'utf8'), '{"kind":"event"}\n');
});

test('生成失败按观察器类别停测，不依赖服务提示文案', () => {
  const result = { id: 'TEMP', mode: '--live', http: 200, end: 'answer.error', error: '服务暂时不可用。' };
  for (const modelErrorKind of ['failed', 'upstream', 'rejectedFormat', 'rejectedLookup', 'rejectedEffort']) {
    assert.throws(() => requireCaptureSuccess({ ...result, modelErrorKind }), /上游流失败/);
  }
  assert.doesNotThrow(() => requireCaptureSuccess({ ...result, modelErrorKind: 'refusal' }));
});

test('普通、自然与基线共用上游故障判断，保留模型内容终态', () => {
  for (const config of [{}, { repair: { requests: [] } }, { baseline: true, repair: { requests: [] } }]) {
    const captured = { ...config, id: 'TEMP', mode: '--live', calls: 1, end: 'answer.error' };
    assert.throws(() => requireCaptureSuccess(captured), /TEMP 未收到上游 HTTP 响应/);
    assert.throws(() => requireCaptureSuccess({ ...captured, http: 429 }), /TEMP 上游 HTTP 429/);
    for (const error of ['模型流意外断开。', '模型请求超时。', '模型请求失败。']) {
      assert.throws(() => requireCaptureSuccess({ ...captured, http: 200, error }), /TEMP 上游流失败（HTTP 200）/);
    }
    for (const error of ['模型拒绝回答。', '模型未完成回答。', '模型输出与所选协议不符。',
      '模型输出未通过编译。', '模型输出不符合所选协议。']) {
      assert.doesNotThrow(() => requireCaptureSuccess({ ...captured, http: 200, error }));
    }
    assert.doesNotThrow(() => requireCaptureSuccess({ ...captured, http: 200, end: 'partial', error: '部分组件无法显示。' }));
    assert.throws(() => requireCaptureSuccess({ ...captured, http: 200, end: 'model.delta' }), /本机回答流缺少有效终态/);
    assert.throws(() => requireCaptureSuccess({ ...captured, http: 200, repair: {
      requests: [{ http: 200, network: 'ECONNRESET' }],
    } }), /TEMP 修复请求异常/);
  }
});

test('对照表区分首轮、最终生成和含查阅与修复的整题用量，缺失时不虚报总量', async () => {
  const { comparisonUsage } = await import('./evidence.mjs');
  const usage = (input_tokens, output_tokens) => ({ input_tokens, output_tokens });
  const lookup = { round: 1, phase: 'lookup', usage: usage(50, 10) };
  const final = { round: 2, phase: 'answer', usage: usage(100, 80) };
  const meta = { submissions: 1, calls: 2, end: 'answer.complete', generation: [lookup, final],
    usage: final.usage, repair: { calls: 1, requests: [{ usage: usage(20, 7) }] } };
  assert.deepEqual(comparisonUsage(meta), {
    generationCalls: 2, lookupCalls: 1, repairCalls: 1, receipts: '3/3', firstInput: 50,
    answerInput: 100, answerOutput: 80, totalInput: 170, totalOutput: 97,
  });
  const partial = comparisonUsage({ ...meta, generation: [{ ...lookup, usage: null }, final] });
  assert.equal(partial.totalInput, null);
  assert.equal(partial.totalOutput, null);
  assert.equal(partial.firstInput, null);
  assert.equal(partial.answerOutput, 80);
  assert.equal(partial.receipts, '2/3');
  assert.equal(comparisonUsage({ calls: 1, usage: usage(0, 0) }).totalInput, 0);
  assert.throws(() => comparisonUsage({ ...meta, repair: { calls: 1, requests: [] } }), /修复请求/);
});

test('传输错误优先读取上游原因，只接受白名单短码', () => {
  assert.equal(transportCode({ cause: { code: 'ECONNRESET' }, code: 'EPIPE', name: 'TypeError' }), 'ECONNRESET');
  assert.equal(transportCode({ code: 'EPIPE', name: 'TypeError' }), 'EPIPE');
  assert.equal(transportCode({ name: 'AbortError' }), 'AbortError');
  assert.equal(transportCode({ code: 'arbitrary-error-content', name: 'TypeError' }), 'unknown');
});

test('单元修复未收到 HTTP 响应时只记录短码并保留失败状态', async t => {
  const { runUnitsBatch } = await import('./repair-units.mjs');
  const batch = `evidence-transport-${randomUUID()}`;
  const directory = join(process.cwd(), 'test-results', 'runs', batch);
  const trace = join(directory, 'C-OWNER.ndjson');
  const report = join(directory, 'report.json');
  t.after(() => {
    for (const file of [trace, report]) {
      if (fs.existsSync(file)) unlinkSync(file);
    }
    if (fs.existsSync(directory)) rmdirSync(directory);
  });
  const privateFields = ['synthetic-error-message', 'https://fake.invalid/private-path', 'synthetic-private-header'];
  const error = new TypeError(privateFields.join(' '), { cause: { code: 'ECONNRESET' } });
  const fixtureResponse = t.mock.method(Response, 'json', () => Promise.reject(error));
  const upstream = t.mock.method(globalThis, 'fetch', () => { throw Error('离线测试不能调用上游'); });
  await runUnitsBatch('--offline', batch, { letters: ['C'], cases: ['OWNER'] });

  const traceText = readFileSync(trace, 'utf8');
  const reportText = readFileSync(report, 'utf8');
  const events = traceText.trimEnd().split('\n').map(line => JSON.parse(line));
  const [result] = JSON.parse(reportText).cases;
  assert.deepEqual(events.filter(event => event.kind === 'repair-transport').map(event => event.data), [
    { batch: 1, code: 'ECONNRESET' },
  ]);
  assert.equal(events.some(event => event.kind === 'http' || event.kind === 'output'), false);
  assert.deepEqual(events.find(event => event.kind === 'result').data, result);
  assert.equal(result.network, 'ECONNRESET');
  assert.equal(result.http, null);
  assert.equal(result.pass, false);
  assert.equal(result.repairCalls, 1);
  assert.equal(fixtureResponse.mock.callCount(), 1);
  assert.equal(upstream.mock.callCount(), 0);
  for (const value of privateFields) assert.equal((traceText + reportText).includes(value), false);
});
