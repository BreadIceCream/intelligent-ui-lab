import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, {
  existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  rmdirSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { batchFile, createBatchOutput, readBatch, writeBatch } from './batch-paths.mjs';
import { hasEvidence, reserveEvidence } from './evidence.mjs';

function workspace(t) {
  const temporary = realpathSync(tmpdir());
  const root = mkdtempSync(join(temporary, 'iui-batch-paths-'));
  t.after(() => {
    const target = realpathSync(root);
    assert.equal(dirname(target), temporary);
    assert.equal(target, root);
    function remove(path) {
      const entry = lstatSync(path);
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        unlinkSync(path);
        return;
      }
      const local = relative(target, realpathSync(path));
      assert(!isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`));
      for (const child of readdirSync(path)) remove(join(path, child));
      rmdirSync(path);
    }
    remove(target);
  });
  return root;
}

function makeDirectory(root, ...parts) {
  const path = join(root, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
}

test('新采集写 runs；同一批次可加空槽但不能覆盖单独留下的 JSON 或 NDJSON', t => {
  const root = workspace(t);
  const batch = writeBatch('offline-1', { workspace: root });
  assert.equal(batch, join(root, 'test-results', 'runs', 'offline-1'));
  assert.equal(readBatch('offline-1', root), batch);
  assert.equal(writeBatch('offline-1', { workspace: root }), batch);
  for (const [id, extension] of [['TEMP', '.json'], ['LAB', '.ndjson']]) {
    const original = Buffer.from('首轮\r\n');
    const file = batchFile(batch, id + extension);
    writeFileSync(file, original);
    assert.equal(hasEvidence(join(batch, id)), true);
    assert.throws(() => reserveEvidence(join(batch, id), id), /已有记录/);
    assert.deepEqual(readFileSync(file), original);
  }
  assert.equal(hasEvidence(join(batch, 'FILTER')), false);
  reserveEvidence(join(batch, 'FILTER'), 'FILTER');
  assert.equal(hasEvidence(join(batch, 'FILTER')), true);
  assert.throws(() => writeBatch('offline-1', { workspace: root, exclusive: true }), /批次已存在/);
});

test('读取未迁移的旧记录，但禁止在同名位置展开新采集；新旧同名时都拒绝', t => {
  const root = workspace(t);
  const old = makeDirectory(root, 'test-results', 'historical');
  const record = batchFile(old, 'LAB.json');
  writeFileSync(record, '{"synthetic":true}\n');
  assert.equal(readBatch('historical', root), old);
  assert.throws(() => writeBatch('historical', { workspace: root }), /旧批次仅供读取/);
  assert.equal(existsSync(join(root, 'test-results', 'runs', 'historical')), false);
  assert.equal(readFileSync(record, 'utf8'), '{"synthetic":true}\n');
  makeDirectory(root, 'test-results', 'runs', 'Historical');
  assert.throws(() => readBatch('historical', root), /同名批次同时位于/);
  assert.throws(() => writeBatch('historical', { workspace: root }), /同名批次同时位于/);
  assert.throws(() => readBatch('missing', root), /找不到批次/);
});

test('拒绝保留的用途目录、路径穿越、设备名和不安全的子路径', t => {
  const root = workspace(t);
  for (const name of ['runs', 'browser', 'checks', 'demos', 'investigations', 'performance', 'maintenance', 'tiktoken-cache', 'stream-ab-1']) {
    makeDirectory(root, 'test-results', name);
    assert.throws(() => readBatch(name.toUpperCase(), root), /批次名已保留/);
    assert.throws(() => writeBatch(name, { workspace: root }), /批次名已保留/);
  }
  for (const name of ['..', '../outside', 'child/name', 'child\\name', '/tmp/foreign', 'C:\\foreign', 'file:stream', 'CON', 'a.', '']) {
    assert.throws(() => readBatch(name, root), /批次名必须/);
    assert.throws(() => writeBatch(name, { workspace: root }), /批次名必须/);
  }
  const batch = writeBatch('safe', { workspace: root });
  for (const name of ['../LAB.json', 'audit/report.json', 'audit\\report.json', 'NUL.json', 'LAB.json.']) {
    assert.throws(() => batchFile(batch, name), /普通单段/);
  }
  assert.throws(() => createBatchOutput(batch, '../browser'), /普通单段/);
});

function checkDirectoryLinks(root, linkDirectory) {
  const linkedRoot = makeDirectory(root, 'linked-root');
  linkDirectory(join(linkedRoot, 'test-results'));
  assert.throws(() => writeBatch('safe', { workspace: linkedRoot }), /普通目录/);

  const linkedRuns = makeDirectory(root, 'linked-runs');
  const results = makeDirectory(linkedRuns, 'test-results');
  linkDirectory(join(results, 'runs'));
  assert.throws(() => readBatch('safe', linkedRuns), /普通目录/);

  const current = writeBatch('current', { workspace: root });
  linkDirectory(join(dirname(current), 'linked'));
  assert.throws(() => readBatch('linked', root), /普通目录/);
  assert.throws(() => writeBatch('linked', { workspace: root }), /普通目录/);
  linkDirectory(join(current, 'audit-link'));
  assert.throws(() => batchFile(current, 'audit-link', 'report.json'), /普通目录/);
  assert.throws(() => createBatchOutput(join(current, 'audit-link'), 'summary'), /普通目录/);
}

test('拒绝结果根、runs、批次和报告目录中的符号链接或 Windows 联接点', t => {
  const root = workspace(t);
  const outside = makeDirectory(root, 'not-results');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  const probe = join(root, 'probe-link');
  try { symlinkSync(outside, probe, type); }
  catch (error) {
    if (!['EACCES', 'EPERM', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
    t.skip(`系统不允许创建链接：${error.code}`);
    return;
  }
  checkDirectoryLinks(root, path => symlinkSync(outside, path, type));
});

test('真实链接不可创建时，仍核对各层均拒绝 lstat 报告的链接', t => {
  const root = workspace(t);
  const links = new Set();
  const original = fs.lstatSync;
  const stat = t.mock.method(fs, 'lstatSync', (path, ...options) => {
    if (links.has(path)) return { isDirectory: () => false, isSymbolicLink: () => true };
    return original(path, ...options);
  });
  syncBuiltinESMExports();
  try {
    checkDirectoryLinks(root, path => {
      mkdirSync(path);
      links.add(path);
    });
  } finally {
    stat.mock.restore();
    syncBuiltinESMExports();
  }
});

test('拒绝批次内存在额外硬链接的结果文件', t => {
  const root = workspace(t);
  const current = writeBatch('current', { workspace: root });
  const linkTarget = join(root, 'outside.json');
  writeFileSync(linkTarget, '{"synthetic":true}');
  try { linkSync(linkTarget, join(current, 'LAB.json')); }
  catch (error) {
    if (!['EACCES', 'EPERM', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
    t.skip(`系统不允许创建硬链接：${error.code}`);
    return;
  }
  assert.throws(() => batchFile(current, 'LAB.json'), /普通文件/);
});

test('多次回放使用独立目录，既有报告和采集记录不变', t => {
  const root = workspace(t);
  const batch = writeBatch('replay-sample', { workspace: root });
  const record = batchFile(batch, 'LAB.json');
  writeFileSync(record, '{"synthetic":true}\n');
  const previous = batchFile(makeDirectory(batch, 'browser-replay'), 'report.json');
  writeFileSync(previous, '{}\n');

  const first = createBatchOutput(readBatch('replay-sample', root), 'browser-replay');
  const second = createBatchOutput(batch, 'browser-replay');
  assert.notEqual(first, second);
  assert.match(basename(first), /^browser-replay-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-/u);
  assert.equal(dirname(first), batch);
  assert.equal(dirname(second), batch);
  assert.equal(readFileSync(previous, 'utf8'), '{}\n');
  assert.equal(readFileSync(record, 'utf8'), '{"synthetic":true}\n');
});

test('compare 用相同批次名读取旧目录和 runs，发现同名冲突即拒绝', t => {
  const root = workspace(t);
  for (const [name, protocol, batch] of [
    ['control-c', 'cfg', writeBatch('control-c', { workspace: root })],
    ['control-a', 'legacy', makeDirectory(root, 'test-results', 'control-a')],
    ['control-b', 'json', writeBatch('control-b', { workspace: root })],
  ]) {
    for (const id of ['TEMP', 'FILTER', 'LAB']) {
      const meta = { id, mode: '--live', protocol, calls: 1, question: id, expected: id, model: 'synthetic' };
      writeFileSync(batchFile(batch, `${id}.json`), JSON.stringify({ meta }));
      const browser = makeDirectory(batch, `${id}-${protocol}`);
      writeFileSync(batchFile(browser, 'report.json'), JSON.stringify({ id, protocol, errors: [] }));
    }
    assert.equal(readBatch(name, root), batch);
  }
  const command = fileURLToPath(new URL('./compare.mjs', import.meta.url));
  const compare = () => spawnSync(process.execPath, [command, 'control-c', 'control-a', 'control-b'], { cwd: root, encoding: 'utf8' });
  const result = compare();
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  for (const protocol of ['cfg', 'legacy', 'json']) assert.match(result.stdout, new RegExp(protocol));

  makeDirectory(root, 'test-results', 'runs', 'control-a');
  const conflict = compare();
  assert.ifError(conflict.error);
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stderr, /同名批次同时位于/);
});
