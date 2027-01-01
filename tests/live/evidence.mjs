import { closeSync, lstatSync, openSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export class EvaluationFailure extends Error {}

const transportCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'AbortError', 'TimeoutError', 'TypeError', 'SyntaxError']);

export function transportCode(error) {
  // SDK 的 APIConnectionError 可同时包装 fetch 和底层传输异常。
  // 以最内层明确的 code 为准，禁止把未知原文写入证据。
  const seen = new Set();
  let code = error?.name;
  for (let current = error; current && !seen.has(current); current = current.cause) {
    seen.add(current);
    if (current.code != null) code = current.code;
  }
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

export function generationRounds(meta) {
  if (meta.generation === undefined) {
    if (meta.calls !== 1) throw new Error('旧采集记录的主请求计数不符。');
    return [{ round: 1, phase: 'answer', usage: meta.usage, http: meta.http }];
  }
  const rounds = meta.generation;
  if (!Array.isArray(rounds) || rounds.length !== meta.calls || meta.submissions !== 1 ||
      rounds.some((round, index) => round?.round !== index + 1 ||
        (index < rounds.length - 1 ? round.phase !== 'lookup' : !['lookup', 'answer', 'unknown'].includes(round.phase))) ||
      (meta.end === 'answer.complete' && rounds.at(-1)?.phase !== 'answer')) {
    throw new Error('采集记录的提交次数或生成轮次不符。');
  }
  return rounds;
}

export function tokenSum(reports) {
  const known = reports.filter(r => Number.isSafeInteger(r?.input_tokens) && r.input_tokens >= 0 &&
    Number.isSafeInteger(r?.output_tokens) && r.output_tokens >= 0);
  return {
    receipts: known.length, requests: reports.length,
    input: known.reduce((sum,r) => sum + r.input_tokens, 0),
    output: known.reduce((sum,r) => sum + r.output_tokens, 0),
  };
}

// 单题只统计真实请求。meta.usage 是最终生成回执的便捷引用，不能再加一次。
export function comparisonUsage(meta) {
  const turns = generationRounds(meta);
  const repairs = meta.repair?.requests ?? [];
  if (!Array.isArray(repairs) || repairs.length !== (meta.repair?.calls ?? 0)) {
    throw new Error('采集记录的修复请求计数不符。');
  }
  const sum = tokenSum([...turns, ...repairs].map(call => call.usage));
  const complete = sum.receipts === sum.requests && sum.requests > 0;
  const answer = turns.find(turn => turn.phase === 'answer');
  return {
    generationCalls: turns.length, lookupCalls: turns.filter(turn => turn.phase === 'lookup').length,
    repairCalls: repairs.length, receipts: sum.receipts + '/' + sum.requests,
    firstInput: turns[0]?.usage?.input_tokens ?? null,
    answerInput: answer?.usage?.input_tokens ?? null, answerOutput: answer?.usage?.output_tokens ?? null,
    totalInput: complete && Number.isSafeInteger(sum.input) ? sum.input : null,
    totalOutput: complete && Number.isSafeInteger(sum.output) ? sum.output : null,
  };
}

// 旧记录只有提示文案。新记录按本机分类判断，避免可操作的错误提示影响停测。
const upstreamKinds = new Set(['interrupted', 'cancelled', 'upstream', 'failed', 'rejectedLookup', 'rejectedFormat', 'rejectedEffort']);
function upstreamStreamFailed(meta) {
  return meta.end === 'answer.error' && (meta.modelErrorKind
    ? upstreamKinds.has(meta.modelErrorKind) : upstreamErrors.has(meta.error));
}

// 分类与并发队列的停止条件分开。完整的拒答或协议诊断不当作网络故障。
export function hasUpstreamFailure(meta) {
  return meta.mode !== '--offline' && (meta.http !== 200 || !!meta.network ||
    upstreamStreamFailed(meta) ||
    !!meta.generation?.some(turn => turn.http !== 200 || turn.network) ||
    !!meta.repair?.requests?.some(request => request.http !== 200 || request.network));
}

// 采集层可以只启用流中探针。是否收集模型修复和是否跟踪提前操作互相独立。
export function captureProgress(meta, { validation = false, streamProbe = false } = {}) {
  const calls = { submissions: meta.submissions, calls: meta.calls,
    lookupCalls: meta.generation?.filter(turn => turn.phase === 'lookup').length ?? 0,
    repairCalls: meta.repair?.calls ?? 0 };
  if (validation) return { recorded: 1, ...calls };
  const summary = { id: meta.id, protocol: meta.protocol, http: meta.http, usage: meta.usage, ...calls,
    end: meta.end, strict: meta.strictCompiled, versions: meta.versions, rejected: meta.rejected, elapsed: meta.elapsed };
  if (streamProbe) return { ...summary, early: meta.early?.success ?? null };
  return { ...summary, error: meta.error, network: meta.network, protocolValid: meta.protocolValid,
    rawMatches: meta.rawMatches, firstInteractionMs: meta.firstInteractionMs,
    changes: meta.committedRepairs?.map(r => r.code), repairBaseline: meta.repair?.baseline, runtimeEnd: meta.runtimeEnd,
    style: meta.style, businessTarget: meta.businessTarget, interaction: meta.interaction, exact: meta.exact,
    diagnostics: meta.diagnostics.map(d => [d.stage, d.line, d.column, d.message]), types: meta.types };
}

export function requireCaptureSuccess(meta) {
  const { id, mode, calls, http, end, error, repair } = meta;
  if (meta.requestRejected) throw new EvaluationFailure(`${id} 上游请求或回执不符合评测约束，停止后续请求。`);
  if (mode === '--live' && http !== 200) {
    const stage = !calls ? '未提交符合评测约束的上游请求'
      : Number.isInteger(http) ? `上游 HTTP ${http}` : '未收到上游 HTTP 响应';
    throw new EvaluationFailure(`${id} ${stage}，停止后续请求。`);
  }
  if (!terminalEnds.has(end)) throw new EvaluationFailure(`${id} 本机回答流缺少有效终态，停止后续请求。`);
  if (mode === '--live' && meta.generation !== undefined) {
    const rounds = generationRounds(meta);
    if (rounds.some(round => round.http !== 200 || round.network) ||
        (end === 'answer.complete' && !Number.isFinite(meta.upstreamDoneMs))) {
      throw new EvaluationFailure(`${id} 生成轮次缺少有效 HTTP 回执或完成边界，停止后续请求。`);
    }
  }
  if (mode === '--live' && upstreamStreamFailed(meta)) {
    throw new EvaluationFailure(`${id} 上游流失败（HTTP 200）：${error}停止后续请求。`);
  }
  if (repair?.requests.some(attempt => attempt.http !== 200 || attempt.network)) {
    throw new EvaluationFailure(`${id} 修复请求异常，停止后续请求。`);
  }
}
