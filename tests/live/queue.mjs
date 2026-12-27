import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// SDK 采集器按请求观察进程内的 fetch 和用量回调，不同题目必须隔离进程。
const entry = fileURLToPath(new URL('./run.mjs', import.meta.url));
export function runSlot(args, id) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args, id], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => {
      if (code === 0) resolve();
      else reject(new Error(`${id} 采集未完成，检查该槽位的本地记录。`));
    });
  });
}

// 一旦观察到错误就停止分配，已开始的请求仍要把首轮证据写完。
export async function runQueue(ids, workers, execute) {
  if (!Number.isSafeInteger(workers) || workers < 1 || new Set(ids).size !== ids.length) {
    throw new Error('并发数须为正整数，题目不能重复。');
  }
  let cursor = 0, failure;
  async function consume() {
    while (!failure && cursor < ids.length) {
      const id = ids[cursor++];
      try { await execute(id); }
      catch (error) { failure ??= error instanceof Error ? error : new Error('采集失败'); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(workers, ids.length) }, consume));
  if (failure) throw failure;
}
