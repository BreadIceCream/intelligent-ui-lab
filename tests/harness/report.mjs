import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName, batchFile, readBatch } from '../live/batch-paths.mjs';
import { comparisonUsage, EvaluationFailure, hasUpstreamFailure } from '../live/evidence.mjs';
import { auditRecord, loadRuntime } from '../live/generalization/audit.mjs';
import { cases, commonConditions } from './plan.mjs';

const slots = cases.map(item => item.id);
const casesHash = createHash('sha256').update(JSON.stringify(cases)).digest('hex');
const hashes = ['instructionsHash', 'formatHash'];
const sameFields = ['arm', 'experimentId', 'mode', 'protocol', 'head', 'fingerprint', 'node', 'sdkVersion', 'casesHash', 'version', 'components', 'config', ...hashes];
const attributions = ['pass', 'upstream', 'project', 'model', 'automation', 'unverified'];
const terminalStates = new Map([['answer.complete', 'complete'], ['answer.error', 'error'], ['partial', 'partial'], ['failed', 'error']]);
const bool = value => typeof value === 'boolean' ? value : null;
const ms = value => Number.isFinite(value) && value >= 0 ? value : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const arraySize = value => Array.isArray(value) ? value.length : null;

function requireMatch(condition, message) {
  if (!condition) throw new EvaluationFailure(message);
}

async function readJSON(dir, filename) {
  try { return JSON.parse(await readFile(batchFile(dir, filename), 'utf8')); }
  catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw new EvaluationFailure('无法读取上下文实验的本地证据。');
  }
}

async function loadArm(name, arm, workspace) {
  const dir = readBatch(`${name}-${arm}`, workspace);
  const manifest = await readJSON(dir, 'manifest.json');
  if (manifest === undefined && (await readdir(dir)).length === 0) return null;
  requireMatch(manifest?.schemaVersion === 2 && manifest.kind === 'harness-context' && manifest.arm === arm &&
    manifest.mode === '--live' && manifest.protocol === 'cfg' && manifest.repairMode === false &&
    manifest.config?.repair === null && typeof manifest.model === 'string' && manifest.model === manifest.config.model &&
    isDeepStrictEqual(manifest.slots, slots) && manifest.casesHash === casesHash && Number.isFinite(Date.parse(manifest.started)) &&
    ['head', 'fingerprint', 'node', 'sdkVersion', 'version', ...hashes].every(key => typeof manifest[key] === 'string' && manifest[key]),
  '批次清单与预登记的上下文实验不符。');
  const { instructionsHash, formatHash, experimentId } = manifest;
  return { dir, manifest, experimentId, common: commonConditions(manifest), instructionsHash, formatHash };
}

// 同时核对增量日志与采集 JSON。缺少任何一份时不能用别次采集的结果补题。
async function checkJournal(dir, item, record) {
  try {
    const lines = await readFile(batchFile(dir, item.id + '.ndjson'), 'utf8');
    let index = 0, audit = false;
    for (const line of lines.trimEnd().split('\n')) {
      const entry = JSON.parse(line);
      if (entry.kind === 'event' && !isDeepStrictEqual(entry.data, record.events[index++]?.message)) throw new Error();
      if (entry.kind === 'audit') audit = isDeepStrictEqual(entry.data?.meta, record.meta);
    }
    if (audit && index === record.events.length) return;
  } catch { /* 同一类错误不回显原文或路径。 */ }
  throw new EvaluationFailure('采集结果与事件日志不匹配或不完整。');
}

function checkedUsage(record, item, manifest) {
  const { meta, events } = record ?? {};
  requireMatch(meta?.id === item.id && meta.question === item.question && meta.index === item.index &&
    meta.round === item.round && meta.interactive === item.interactive && Array.isArray(events) &&
    sameFields.every(key => isDeepStrictEqual(meta[key], manifest[key])) &&
    (meta.model === undefined || meta.model === manifest.model) && (meta.repair?.calls ?? 0) === 0 &&
    !meta.committedRepairs?.some(repair => repair.method === 'model') && !events.some(({ message }) =>
      message?.type === 'repair.records' && message.repairs?.some(repair => repair.method === 'model')),
  '采集记录与登记的题目、批次或配置不符。');

  const turns = meta.generation;
  const observedLookups = events.filter(({ message }) => message?.type === 'model.lookup').length;
  requireMatch(Array.isArray(turns) && (turns.length === 0 ||
    (turns[0]?.instructionsHash === manifest.instructionsHash && turns[0]?.formatHash === manifest.formatHash &&
      turns[0]?.allowLookup === (manifest.arm === 'lookup') && meta.model === manifest.model)) &&
    (manifest.arm === 'lookup' || (turns.length <= 1 && observedLookups === 0)) &&
    (meta.end !== 'answer.complete' || turns.filter(turn => turn?.phase === 'lookup').length === observedLookups),
  '首轮实际请求与登记的指令、格式或查阅策略不符。');
  try {
    const usage = comparisonUsage(meta);
    for (const key of ['firstInput', 'answerInput', 'answerOutput']) usage[key] = count(usage[key]);
    const lookup = turns.filter(turn => turn.phase === 'lookup');
    usage.lookupMs = lookup.every(turn => ms(turn.elapsedMs) !== null)
      ? lookup.reduce((sum, turn) => sum + turn.elapsedMs, 0) : null;
    usage.answerMs = ms(turns.find(turn => turn.phase === 'answer')?.elapsedMs);
    return usage;
  }
  catch { throw new EvaluationFailure('请求与回执记录不完整或不一致。'); }
}

function transfer(meta) {
  const codes = [meta.network, ...meta.generation.map(turn => turn.network)];
  if (codes.some(code => ['TimeoutError', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) ||
      (meta.end === 'answer.error' && meta.error === '模型请求超时。')) return 'timeout';
  if (meta.requestRejected || (meta.generation.length === 0 && !meta.network)) return 'unknown';
  return hasUpstreamFailure(meta) ? 'failed' : 'ok';
}

function earlyOperation(meta, item) {
  const { early, upstreamDoneMs } = meta;
  if (!item.interactive || !early || ms(upstreamDoneMs) === null) return null;
  if (early.success === false && !['probe-error', 'probe-limit', 'probe-timeout', 'upstream-unverified', 'terminal-unverified'].includes(early.reason)) return false;
  if (early.success === true && ms(early.actionMs) !== null && ms(early.completedMs) !== null &&
      early.actionMs <= early.completedMs && early.completedMs < upstreamDoneMs && early.atMs === early.completedMs &&
      early.retentionLostVersion === null && early.retainedThroughVersion === early.finalVersion && Number.isSafeInteger(early.finalVersion)) return true;
  return null;
}

function scoreSample(record, item, audit, usage) {
  const { meta, events } = record;
  const { initial, versions } = audit ?? {};
  const transport = transfer(meta);
  const last = versions?.at(-1);
  const terminal = terminalStates.get(audit?.runtimeTerminal ?? meta.runtimeEnd ?? meta.end) ?? 'unknown';
  const execution = !audit?.terminal || (audit.attribution === 'automation' && !initial) ? null
    : terminal === 'complete' && audit.terminal === 'answer.complete' && last?.status === 'committed' && last.activeVersion === last.version;
  const business = execution === true ? bool(audit.pass) : null;
  const protocol = bool(meta.protocolValid);
  const strict = bool(meta.strictCompiled);
  const unnecessaryUI = item.interactive ? null : bool(audit?.unnecessaryUI);
  const recovered = !!meta.committedRepairs?.length || meta.visualRecoveryCount > 0 || audit?.visualRecoveryCount > 0 ||
    versions?.some(version => version.visualRecoveryCount > 0) || audit?.actions?.some(action => action.after?.visualRecoveryCount > 0) ||
    events.some(({ message }) => message?.type === 'repair.records' && message.repairs?.length > 0);
  const rejected = versions ? Math.max(versions.filter(version => version.status !== 'committed').length, count(meta.rejected) ?? 0)
    : count(meta.rejected);
  const firstChecks = [protocol, strict, execution, business, bool(meta.exact), !recovered,
    rejected === null ? null : rejected === 0,
    ...(item.interactive ? [] : [unnecessaryUI === null ? null : !unnecessaryUI])];
  const firstPass = firstChecks.includes(false) ? false : firstChecks.includes(null) ? null : true;
  const early = earlyOperation(meta, item);
  const attribution = ['failed', 'timeout'].includes(transport) ? 'upstream'
    : attributions.includes(audit?.attribution) ? audit.attribution : 'automation';
  return { transport, terminal, protocol, strict, execution, business, firstPass, attribution,
    controls: arraySize(initial?.controls), charts: arraySize(initial?.charts), unnecessaryUI, rejected,
    early, earlyMs: early === true ? meta.early.completedMs : null, elapsedMs: ms(meta.elapsed), usage };
}

function difference(full, other) {
  const comparable = sample => sample?.transport === 'ok' && sample.terminal === 'complete' && sample.execution === true &&
    sample.business === true && sample.unnecessaryUI !== true && sample.usage.totalInput !== null && sample.usage.totalOutput !== null;
  if (!comparable(full) || !comparable(other)) return null;
  const delta = (a, b) => a == null || b == null ? null : b - a;
  return { firstInput: delta(full.usage.firstInput, other.usage.firstInput), input: other.usage.totalInput - full.usage.totalInput,
    output: other.usage.totalOutput - full.usage.totalOutput, calls: other.usage.generationCalls - full.usage.generationCalls,
    lookups: other.usage.lookupCalls - full.usage.lookupCalls, elapsedMs: delta(full.elapsedMs, other.elapsedMs),
    earlyMs: delta(full.earlyMs, other.earlyMs) };
}

// 全组用量保留每次尝试的开销。策略对照只合计两边共同核实的同一组题。
function matchedUsage(rows, arm) {
  const paired = rows.filter(row => row.deltas[arm] !== null);
  if (!paired.length) return null;
  const totals = key => {
    const sum = field => count(paired.reduce((n, row) => n + row.arms[key].usage[field], 0));
    return { input: sum('totalInput'), output: sum('totalOutput'), calls: sum('generationCalls') };
  };
  return { ids: paired.map(row => row.id), full: totals('full'), [arm]: totals(arm) };
}

function summarize(rows) {
  const present = rows.filter(Boolean);
  const receipted = present.filter(row => row.usage.totalInput !== null && row.usage.totalOutput !== null);
  const elapsed = present.filter(row => row.transport === 'ok' && row.terminal === 'complete')
    .map(row => row.elapsedMs).filter(value => value !== null).sort((a, b) => a - b);
  const interactive = rows.filter((_, i) => cases[i].interactive);
  const prose = rows.filter((_, i) => !cases[i].interactive);
  const chartTasks = rows.filter((_, i) => cases[i].index === 18);
  const tally = (group, key, observed = Boolean) => ({ total: group.length,
    yes: group.filter(row => row?.[key] != null && observed(row[key])).length,
    unknown: group.filter(row => row?.[key] == null).length });
  return {
    planned: rows.length, captured: present.length, missing: rows.length - present.length,
    transport: Object.fromEntries(['ok', 'failed', 'timeout', 'unknown'].map(key => [key, present.filter(row => row.transport === key).length])),
    metrics: {
      ...Object.fromEntries(['protocol', 'strict', 'execution', 'business', 'firstPass'].map(key => [key, tally(rows, key)])),
      interactiveBusiness: tally(interactive, 'business'), interactiveFirstPass: tally(interactive, 'firstPass'),
      controls: tally(interactive, 'controls', value => value > 0), charts: tally(chartTasks, 'charts', value => value > 0),
      early: tally(interactive, 'early'), unnecessaryUI: tally(prose, 'unnecessaryUI'),
    },
    calls: present.length ? present.reduce((sum, row) => sum + row.usage.generationCalls, 0) : null,
    lookups: present.length ? present.reduce((sum, row) => sum + row.usage.lookupCalls, 0) : null,
    completeReceipts: receipted.length,
    totalInput: receipted.length === rows.length ? count(receipted.reduce((sum, row) => sum + row.usage.totalInput, 0)) : null,
    totalOutput: receipted.length === rows.length ? count(receipted.reduce((sum, row) => sum + row.usage.totalOutput, 0)) : null,
    elapsedMs: { n: elapsed.length, p50: elapsed[Math.ceil(elapsed.length / 2) - 1] ?? null },
  };
}

export async function buildReport(name, { includeIndex = false, workspace = process.cwd(), runtime = loadRuntime } = {}) {
  assertBatchName(name);
  const arms = includeIndex ? ['full', 'lookup', 'index'] : ['full', 'lookup'];
  const [full, lookup, index] = await Promise.all(arms.map(arm => loadArm(name, arm, workspace)));
  const available = [full, lookup, index].filter(Boolean);
  const direct = full ?? index;
  requireMatch(available.every(arm => arm.experimentId === available[0].experimentId && isDeepStrictEqual(arm.common, available[0].common)) &&
    (!lookup || !direct || lookup.formatHash !== direct.formatHash) && (!full || !index || index.formatHash === full.formatHash) &&
    new Set(available.map(arm => arm.instructionsHash)).size === available.length,
  '上下文实验各组的批次、设置或资料策略不匹配。');
  const batches = { full, lookup, index };
  let tools;
  const rows = [];
  for (const item of cases) {
    const samples = {};
    for (const arm of arms) {
      const batch = batches[arm];
      if (!batch) { samples[arm] = null; continue; }
      const { dir, manifest } = batch;
      const record = await readJSON(dir, `${item.id}.json`);
      if (record === undefined) { samples[arm] = null; continue; }
      const usage = checkedUsage(record, item, manifest);
      await checkJournal(dir, item, record);
      let audit;
      try { audit = await auditRecord(record, item, await (tools ??= runtime())); }
      catch { /* 运行环境或证据不足时，不推断业务结果。 */ }
      samples[arm] = scoreSample(record, item, audit, usage);
    }
    rows.push({ id: item.id, arms: samples,
      deltas: Object.fromEntries(arms.slice(1).map(arm => [arm, difference(samples.full, samples[arm])])) });
  }
  const summary = Object.fromEntries(arms.map(arm => [arm, summarize(rows.map(row => row.arms[arm]))]));
  const matched = Object.fromEntries(arms.slice(1).map(arm => [arm, matchedUsage(rows, arm)]));
  const pairs = Object.fromEntries(Object.entries(matched).map(([arm, group]) =>
    [arm, { planned: slots.length, comparable: group?.ids.length ?? 0 }]));
  return { complete: arms.every(arm => summary[arm].missing === 0), arms: summary, pairs, matchedUsage: matched, rows };
}
