import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hasEvidence, publishEvidence, requireCaptureSuccess, reserveEvidence } from './evidence.mjs';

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
