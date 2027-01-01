import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { suiteCases, casesFor } from './cases.mjs';

test('真实客户端脱网回放、纯文字与组件业务证据', { timeout: 120000 }, async () => {
  const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
  const { SourceCompiler } = (await runnerImport(resolve('packages/compiler/src/index.ts'))).module;
  const cases = casesFor('test');
  const source = '@@js\nconst [n,setN]=useState(3);\n@@end\n@@jsx\n<Box><NumberInput label="片段编号" value={n} onChange={setN} min={1} max={8}/><Text content="段首时刻"/><Value value={(n-1)*45} unit="秒"/><Text content="段末时刻"/><Value value={n*45} unit="秒"/><BarChart label="比较" labels={["甲","乙"]} values={[2,4]}/><Icon label="标记" d="M1 1L12 20L22 1Z"/></Box>\n@@end\n';
  const choice = '@@js\nconst [site,setSite]=useState("河口");\n@@end\n@@jsx\n<Box><Combobox label="采样地" value={site} options={["河口","石滩","断崖"]} onChange={setSite}/><Text content="采到拓片"/><Value value={site === "河口" ? 2 : site === "石滩" ? 1 : 0} unit="张"/><Text content={site === "河口" ? "蒲纹、壳痕" : site === "石滩" ? "涡纹" : "此处尚无拓片"}/></Box>\n@@end\n';
  const text = '@@md\n这是一段合成的纯文字。\n@@end\n';
  await mkdir('test-results/runs', { recursive: true });
  const dir = await mkdtemp(resolve('test-results/runs/suite-browser-fixture-'));
  const manifest = { kind: 'independent-evaluation', split: 'test', protocol: 'cfg',
    casesHash: createHash('sha256').update(JSON.stringify(suiteCases)).digest('hex'), slots: cases.map(item => item.id) };
  await writeFile(resolve(dir, 'manifest.json'), JSON.stringify(manifest));
  for (const [id, raw] of [['T01', source], ['T03', choice], ['T14', text]]) {
    const answerId = `synthetic-${id}`;
    const compiler = new SourceCompiler(answerId, { protocol: 'cfg', recover: true });
    const result = compiler.append(raw);
    assert.ok(result.snapshot);
    const envelope = { schemaVersion: 1, answerId };
    const batches = id === 'T01' ? [['NumberInput', 'Value'], ['Value', 'BarChart']]
      : id === 'T03' ? [['Combobox']] : [];
    const messages = [{ type: 'answer.start' }, ...batches.flatMap(components => [
      { type: 'model.lookup.start' }, { type: 'model.lookup', components, elapsedMs: 1 },
    ]),
      { type: 'model.delta', delta: raw }, { type: 'program.snapshot', program: result.snapshot }, { type: 'answer.complete' }];
    const record = { meta: { id, protocol: 'cfg', question: cases.find(item => item.id === id).question, end: 'answer.complete' },
      events: messages.map(message => ({ ms: 0, message: { ...envelope, ...message } })) };
    await writeFile(resolve(dir, `${id}.json`), JSON.stringify(record));
  }
  await promisify(execFile)(process.execPath, ['tests/live/generalization/browser.mjs', basename(dir), '--suite'], { timeout: 110000 });
  const output = (await readdir(dir)).find(name => name.startsWith('browser-'));
  const report = JSON.parse(await readFile(resolve(dir, output, 'report.json'), 'utf8'));
  assert.equal(Object.keys(report).length, 15);
  assert.equal(report.T01.rawEqualsDeltas, true);
  assert.equal(report.T01.lookupMatches, true);
  assert.match(report.T01.recordHash, /^[a-f0-9]{64}$/);
  assert.equal(report.T01.suite.pass, true);
  assert.equal(report.T01.suite.steps[0].observation.iconPath, true);
  assert.deepEqual(report.T01.suite.steps[0].observation.charts, [{ labels: ['甲', '乙'], values: [2, 4] }]);
  assert.equal(report.T03.lookupMatches, true);
  assert.equal(report.T03.suite.pass, true);
  assert.equal(report.T14.hasUI, false);
  assert.equal(report.T14.lookupMatches, true);
  assert.equal(report.T02.suite.pass, null);
  for (const result of Object.values(report)) assert.deepEqual(result.blocked, []);
});

test('合成验证集只在终端输出处理进度，缺失证据保留全部槽位', { timeout: 30000 }, async () => {
  await mkdir('test-results/runs', { recursive: true });
  const dir = await mkdtemp(resolve('test-results/runs/suite-browser-validation-fixture-'));
  const cases = casesFor('validation');
  await writeFile(resolve(dir, 'manifest.json'), JSON.stringify({ kind: 'independent-evaluation', split: 'validation', protocol: 'cfg',
    casesHash: createHash('sha256').update(JSON.stringify(suiteCases)).digest('hex'), slots: cases.map(item => item.id) }));
  const { stdout } = await promisify(execFile)(process.execPath, ['tests/live/generalization/browser.mjs', basename(dir), '--suite'], { timeout: 25000 });
  const lines = stdout.trim().split(/\r?\n/u);
  assert.deepEqual(lines, cases.map(item => `${item.id}: 已处理`));
  const output = (await readdir(dir)).find(name => name.startsWith('browser-'));
  const report = JSON.parse(await readFile(resolve(dir, output, 'report.json'), 'utf8'));
  assert.equal(Object.keys(report).length, cases.length);
  for (const result of Object.values(report)) assert.equal(result.suite.pass, null);
});
