import { closeSync, lstatSync, openSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export class EvaluationFailure extends Error {}

const transportCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'AbortError', 'TimeoutError', 'TypeError', 'SyntaxError']);

export function transportCode(error) {
  const code = error?.cause?.code ?? error?.code ?? error?.name;
  return transportCodes.has(code) ? code : 'unknown';
}

function exists(file) {
  return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

export function hasEvidence(file) {
  return exists(file + '.ndjson') || exists(file + '.json');
}

export function occupiedSlot(id) {
  return new EvaluationFailure(`${id} 已有记录；请使用新的批次名。`);
}

export function reserveEvidence(file, id) {
  if (hasEvidence(file)) throw occupiedSlot(id);
  const log = file + '.ndjson';
  try { writeFileSync(log, '', { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw occupiedSlot(id);
    throw error;
  }
  if (exists(file + '.json')) {
    unlinkSync(log);
    throw occupiedSlot(id);
  }
}

export function publishEvidence(file, meta, events) {
  const staging = `${file}.${randomUUID()}.tmp`;
  const stagedFd = openSync(staging, 'wx', 0o600);
  try {
    try { writeFileSync(stagedFd, JSON.stringify({ meta, events })); }
    finally { closeSync(stagedFd); }
    const target = file + '.json';
    // 只替换自己独占创建的空占位。任意已有结果都会在 openSync 处阻止发布。
    const targetFd = openSync(target, 'wx', 0o600);
    try {
      closeSync(targetFd);
      renameSync(staging, target);
    } catch (error) {
      unlinkSync(target);
      throw error;
    }
  } finally {
    rmSync(staging, { force: true });
  }
}

const terminalEnds = new Set(['answer.complete', 'answer.error', 'partial']);
const upstreamErrors = new Set(['模型流意外断开。', '模型请求失败。', '模型请求超时。', '模型请求已取消。']);

export function requireCaptureSuccess({ id, mode, calls, http, end, error, repair }) {
  if (mode === '--live' && http !== 200) {
    const stage = !calls ? '未提交符合评测约束的上游请求'
      : Number.isInteger(http) ? `上游 HTTP ${http}` : '未收到上游 HTTP 响应';
    throw new EvaluationFailure(`${id} ${stage}，停止后续请求。`);
  }
  if (!terminalEnds.has(end)) throw new EvaluationFailure(`${id} 本机回答流缺少有效终态，停止后续请求。`);
  if (mode === '--live' && end === 'answer.error' && upstreamErrors.has(error)) {
    throw new EvaluationFailure(`${id} 上游流失败（HTTP 200）：${error}停止后续请求。`);
  }
  if (repair?.requests.some(attempt => attempt.http !== 200 || attempt.network)) {
    throw new EvaluationFailure(`${id} 修复请求异常，停止后续请求。`);
  }
}
