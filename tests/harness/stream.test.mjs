import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runStream } from '../live/benchmark-subtrees.mjs';

test('三协议在固定前缀实际提交输入，并与等全量后提交的终态和回放一致', async () => {
  const report = await runStream();
  assert.equal(report.pass, true, JSON.stringify(report));
  assert.equal(report.children, 40);
  assert.deepEqual(report.comparisons.map(row => row.protocol), ['legacy', 'json', 'cfg']);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
  for (const { sourceChunks, streamed, complete, terminalMatch, inputAdvanceChunks } of report.comparisons) {
    assert.equal(sourceChunks, 44);
    assert.equal(terminalMatch, true);
    assert(streamed.firstInputChunk >= streamed.firstDisplayChunk);
    assert(streamed.firstInputChunk > 1 && streamed.firstInputChunk < sourceChunks);
    assert.equal(complete.firstDisplayChunk, sourceChunks);
    assert.equal(complete.firstInputChunk, sourceChunks);
    assert.equal(inputAdvanceChunks, sourceChunks - streamed.firstInputChunk);
    for (const mode of [streamed, complete]) {
      assert.equal(mode.tailValue, 111);
      assert.equal(mode.strictMatch, true);
      assert.equal(mode.replayMatch, true);
      assert(Number.isFinite(mode.localElapsedMs) && mode.localElapsedMs >= 0);
    }
  }
});

test('原大容器命令按原先的中途操作输出三份基准记录', async () => {
  const script = fileURLToPath(new URL('../live/benchmark-subtrees.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [script, '--children', '8']);
  const report = stdout.trim().split(/\r?\n/u).map(line => JSON.parse(line));
  assert.deepEqual(report.map(row => row.protocol), ['legacy', 'json', 'cfg']);
  for (const row of report) {
    assert.equal(row.children, 8);
    assert.equal(row.firstDisplay.beforeClose, true);
    assert(row.interaction.sourceBytes > row.firstDisplay.sourceBytes);
    assert.equal(row.interaction.value, 37);
    assert.equal(row.tailValue, 111);
    assert.equal(row.replay.mismatches, 0);
    assert.deepEqual(row.failures, []);
  }
});
