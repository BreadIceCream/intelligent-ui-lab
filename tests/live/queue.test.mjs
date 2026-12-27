import test from 'node:test';
import assert from 'node:assert/strict';
import { runQueue } from './queue.mjs';

test('三个并发槽位只运行登记的每题一次，按完成顺序继续取题', async () => {
  const order = [];
  let active = 0, peak = 0;
  const ids = ['a', 'b', 'c', 'd', 'e'];
  await runQueue(ids, 3, async id => {
    order.push(id);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
  });
  assert.deepEqual(order, ids);
  assert.equal(peak, 3);
  assert.equal(active, 0);
});

test('一题失败后等待在途任务，不重发或分配剩余题', async () => {
  const started = [], done = [];
  await assert.rejects(runQueue(['a', 'b', 'c', 'd'], 2, async id => {
    started.push(id);
    if (id === 'a') throw Error('interrupted');
    await new Promise(resolve => setImmediate(resolve));
    done.push(id);
  }), /interrupted/);
  assert.deepEqual(started, ['a', 'b']);
  assert.deepEqual(done, ['b']);
});

test('无效并发数、重复和空计划均不会启动请求', async () => {
  let calls = 0;
  const run = async () => { calls++; };
  for (const n of [0, 0.5, Infinity, -1, NaN]) await assert.rejects(runQueue(['a'], n, run));
  await assert.rejects(runQueue(['a', 'a'], 2, run));
  await runQueue([], 3, run);
  assert.equal(calls, 0);
});
