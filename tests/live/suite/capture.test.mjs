import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { casesFor, suiteCases } from './cases.mjs';

const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const run = promisify(execFile);
const execute = (args, env = process.env) => run(process.execPath, ['tests/live/run.mjs', ...args], {
  cwd: workspace, env, windowsHide: true,
});
const capture = (...args) => execute(args);
const captureAssigned = (batch, id) => execute(['--offline', batch, '--suite', 'validation', '--resume', '--assigned-slot', id], {
  ...process.env, IUI_EVALUATION_ASSIGNED_SLOT: JSON.stringify(['--offline', batch, 'validation', id]),
});
const records = output => output.trim().split(/\r?\n/u).map(line => JSON.parse(line));

test('离线验证按封闭清单采集全量首轮，匿名打印进度和请求数', { timeout: 120_000 }, async t => {
  const batch = `suite-offline-${randomUUID()}`;
  const directory = join(workspace, 'test-results', 'runs', batch);
  const pendingBatch = `${batch}-pending`;
  const pendingDirectory = join(workspace, 'test-results', 'runs', pendingBatch);
  const cli = ['--offline', batch, '--suite', 'validation'];
  const manifestFile = join(directory, 'manifest.json');
  t.after(() => {
    for (const dir of [directory, pendingDirectory]) {
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir)) unlinkSync(join(dir, file));
      rmdirSync(dir);
    }
  });

  const { stdout, stderr } = await capture(...cli);
  const cases = casesFor('validation');
  const ids = cases.map(item => item.id);
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  assert.equal(manifest.kind, 'independent-evaluation');
  assert.equal(manifest.split, 'validation');
  assert.equal(manifest.mode, '--offline');
  assert.equal(manifest.protocol, 'cfg');
  assert.match(manifest.head, /^[a-f0-9]{40,64}$/u);
  assert.equal(manifest.casesHash, createHash('sha256').update(JSON.stringify(suiteCases)).digest('hex'));
  assert.equal(manifest.config.scenario, 'temperature');
  assert.equal(manifest.frozenTest, undefined);
  assert.deepEqual(manifest.slots, ids);
  assert.equal(stderr, '');
  assert.deepEqual(records(stdout), [{ total: ids.length, pending: ids.length },
    ...ids.map(() => ({ recorded: 1, submissions: 1, calls: 0, lookupCalls: 0, repairCalls: 0 }))]);

  const firstRound = new Map();
  for (const [index, item] of cases.entries()) {
    const evidenceFile = join(directory, item.id + '.json');
    const logFile = join(directory, item.id + '.ndjson');
    const evidence = readFileSync(evidenceFile, 'utf8');
    const journal = readFileSync(logFile, 'utf8');
    firstRound.set(evidenceFile, evidence);
    firstRound.set(logFile, journal);
    const { meta, events } = JSON.parse(evidence);
    assert.equal(meta.split, manifest.split);
    assert.equal(meta.casesHash, manifest.casesHash);
    assert.equal(meta.sdkVersion, manifest.sdkVersion);
    assert.equal(meta.index, index + 1);
    assert.equal(meta.round, 1);
    assert.equal(meta.question, item.question);
    assert.equal(meta.interactive, item.interactive);
    assert.equal(meta.usage, null);
    assert.ok(meta.versions > 0);
    assert.equal(meta.visualRecoveryCount, 0);
    assert.equal(meta.end, 'answer.complete');
    assert.equal(meta.runtimeEnd, 'answer.complete');
    assert.equal(meta.strictCompiled, undefined);
    assert.equal(meta.early.success, false);
    assert.equal(meta.upstreamDoneMs, null);
    assert.ok(events.some(({ message }) => message.type === 'program.snapshot'));
    assert.deepEqual(records(journal).filter(({ kind }) => kind === 'event').map(({ data }) => data),
      events.map(({ message }) => message));
  }

  const resumed = await capture(...cli, '--resume');
  assert.deepEqual(records(resumed.stdout), [{ total: ids.length, pending: 0 }]);
  await assert.rejects(captureAssigned(batch, ids[0]), { code: 1, stdout: '', stderr: '' });
  await assert.rejects(captureAssigned(batch, casesFor('test')[0].id), { code: 1, stdout: '', stderr: '' });
  mkdirSync(pendingDirectory);
  writeFileSync(join(pendingDirectory, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(capture('--offline', pendingBatch, '--suite', 'validation', '--resume', '--assigned-slot', ids[0]),
    { code: 1, stdout: '', stderr: '独立评测只允许全组运行或续跑。\n' });
  assert.deepEqual(readdirSync(pendingDirectory), ['manifest.json']);
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, fingerprint: '0'.repeat(64) }));
  await assert.rejects(capture(...cli, '--resume'), { code: 1, stdout: '', stderr: '批次指纹或采集配置已变化。\n' });
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, slots: ids.slice(0, -1) }));
  await assert.rejects(capture(...cli, '--resume'), { code: 1, stdout: '', stderr: '批次清单无效。\n' });
  for (const [path, evidence] of firstRound) assert.equal(readFileSync(path, 'utf8'), evidence);
});

test('缺少冻结引用时真实验证在建目录和加载设置之前停止', async () => {
  const batch = `suite-unsealed-${randomUUID()}`;
  await assert.rejects(capture('--live', batch, '--suite', 'validation'), {
    code: 1, stdout: '', stderr: '真实验证须用 --from-test 指定已冻结的测试批次。\n',
  });
  assert.equal(existsSync(join(workspace, 'test-results', 'runs', batch)), false);
});

test('验证参数误用仅输出无题号和批次路径的预检提示', async () => {
  const batch = `suite-invalid-${randomUUID()}`;
  await assert.rejects(capture('--offline', batch, '--suite', 'validation', '--resume', 'V01'), {
    code: 1, stdout: '', stderr: '验证参数无效。请核对协议、批次参数和并发数。\n',
  });
  await assert.rejects(capture('--offline', 'secret-path/invalid', '--suite', 'validation'), {
    code: 1, stdout: '', stderr: '验证批次名格式无效。\n',
  });
  assert.equal(existsSync(join(workspace, 'test-results', 'runs', batch)), false);
});
