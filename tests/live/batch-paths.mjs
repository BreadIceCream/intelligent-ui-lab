import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { EvaluationFailure } from './evidence.mjs';

const reserved = new Set(['runs', 'browser', 'checks', 'demos', 'investigations', 'performance', 'maintenance', 'tiktoken-cache', 'stream-ab-1']);
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function directory(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && (entry.isSymbolicLink() || !entry.isDirectory())) throw new EvaluationFailure(`结果目录必须是普通目录：${path}`);
  return !!entry;
}

function batchDirectory(parent, batch) {
  const matches = readdirSync(parent).filter(name => name.toLowerCase() === batch.toLowerCase());
  if (matches.length > 1) throw new EvaluationFailure(`批次名存在大小写冲突：${batch}`);
  const path = join(parent, matches[0] ?? batch);
  return directory(path) ? path : undefined;
}

export function assertBatchName(batch) {
  if (typeof batch !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(batch) || device.test(batch)) {
    throw new EvaluationFailure('批次名必须是单段字母、数字、下划线或连字符，并以字母或数字开头。');
  }
  if (reserved.has(batch.toLowerCase())) throw new EvaluationFailure(`批次名已保留：${batch}`);
}

function locate(batch, workspace) {
  assertBatchName(batch);
  const results = join(realpathSync(workspace), 'test-results');
  const runs = join(results, 'runs');
  const old = directory(results) ? batchDirectory(results, batch) : undefined;
  const current = directory(runs) ? batchDirectory(runs, batch) : undefined;
  if (old && current) throw new EvaluationFailure(`同名批次同时位于 test-results 和 test-results/runs：${batch}`);
  return { results, runs, old, current };
}

export function readBatch(batch, workspace = process.cwd()) {
  const { old, current } = locate(batch, workspace);
  if (!old && !current) throw new EvaluationFailure(`找不到批次：${batch}`);
  return current ?? old;
}

export function writeBatch(batch, { workspace = process.cwd(), exclusive = false } = {}) {
  const { results, runs, old, current } = locate(batch, workspace);
  if (old) throw new EvaluationFailure(`旧批次仅供读取；请使用新批次名：${batch}`);
  if (current && exclusive) throw new EvaluationFailure(`批次已存在；请使用新批次名：${batch}`);
  if (current) return current;

  for (const parent of [results, runs]) {
    try { mkdirSync(parent, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    directory(parent);
  }
  const path = join(runs, batch);
  try { mkdirSync(path, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (exclusive) throw new EvaluationFailure(`批次已存在；请使用新批次名：${batch}`);
    return readBatch(batch, workspace);
  }
  return path;
}

function checkComponent(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_.-]*$/i.test(name) || name.endsWith('.') || device.test(name)) {
    throw new EvaluationFailure('批次内的路径必须由普通单段名称组成。');
  }
}

export function batchFile(batch, ...parts) {
  let path = batch;
  if (!parts.length || !directory(path)) throw new EvaluationFailure(`找不到结果目录：${path}`);
  for (const [index, part] of parts.entries()) {
    checkComponent(part);
    path = join(path, part);
    if (index < parts.length - 1 && !directory(path)) throw new EvaluationFailure(`找不到结果目录：${path}`);
  }
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || entry.isSymbolicLink() || entry.nlink > 1)) {
    throw new EvaluationFailure(`结果文件必须是普通文件：${path}`);
  }
  return path;
}

export function createBatchOutput(batch, prefix) {
  checkComponent(prefix);
  if (!directory(batch)) throw new EvaluationFailure(`找不到结果目录：${batch}`);
  const time = new Date().toISOString().replace(/[:.]/g, '-');
  return mkdtempSync(join(batch, `${prefix}-${time}-`));
}
