import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { runQueue, runSlot } from './queue.mjs';

test('三个并发槽位只运行登记的每题一次，按完成顺序继续取题', async () => {
  const order = [];
  let active = 0, peak = 0;
  const ids = ['a', 'b', 'c', 'd', 'e'];
  await runQueue(ids, 3, async id => {
    order.push(id);
    peak = Math.max(peak, ++active);
    await setImmediate();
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
    await setImmediate();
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

test('等待失败及在途子进程关闭后退出，不启动下一槽位', async () => {
  const children = new Map();
  const startChild = (_exe, args) => {
    const child = new EventEmitter();
    children.set(args.at(-1), child);
    return child;
  };
  let finished = false;
  const batch = runQueue(['a', 'b', 'c'], 2, id => runSlot([], id, startChild));
  const checked = assert.rejects(batch, /a 采集未完成（退出码 1）/).then(() => { finished = true; });
  children.get('a').emit('exit', 1, null);
  await setImmediate();
  assert.equal(finished, false);
  children.get('a').emit('close', 1, null);
  children.get('b').emit('exit', 0, null);
  await setImmediate();
  assert.equal(finished, false);
  children.get('b').emit('close', 0, null);
  await checked;
  assert.deepEqual([...children.keys()], ['a', 'b']);
});

test('启动错误只报告槽位和阶段，信号退出保留信号', async () => {
  const child = new EventEmitter();
  const missing = assert.rejects(runSlot([], 'a', () => child), { message: 'a 无法启动采集进程。' });
  child.emit('error', new Error('fake-sensitive-argument'));
  child.emit('close', -1, null);
  await missing;

  const signalled = new EventEmitter();
  const stopped = assert.rejects(runSlot([], 'b', () => signalled), /b 采集未完成（信号 SIGTERM）/);
  signalled.emit('close', null, 'SIGTERM');
  await stopped;
});
