import { generationRounds, hasUpstreamFailure, tokenSum } from '../evidence.mjs';
import { checkStep } from './checks.mjs';

function business(item, page) {
  if (!page?.suite || typeof page.hasUI !== 'boolean') return null;
  if (!item.interactive && page.hasUI) return false;
  const { steps, pass } = page.suite;
  if (!Array.isArray(steps)) return null;
  // 复算实际观察，继续检查其他已完成步骤，以保留可确认的反例。
  let confirmed = true;
  for (const [index, { expect, action }] of item.steps.entries()) {
    const step = steps[index];
    if (step?.index !== index || !step.observation) return null;
    const blocked = action?.kind === 'click' && action.allowDisabled && step.blocked === true && step.acted === false;
    if (!blocked && step.acted !== Boolean(action)) return null;
    const checked = checkStep(expect, step.observation).pass;
    if (checked === false) return false;
    if (checked === null) confirmed = false;
  }
  return confirmed && steps.length === item.steps.length && pass === true ? true : null;
}

function retainedBeforeEnd({ early, upstreamDoneMs }) {
  if (!early || !Number.isFinite(upstreamDoneMs)) return null;
  if (!early.success) return early.reason?.startsWith('probe-') ? null : false;
  const { actionMs, completedMs, atMs, retentionLostVersion } = early;
  return Number.isFinite(actionMs) && Number.isFinite(completedMs) && atMs === completedMs &&
    actionMs >= 0 && actionMs <= completedMs && completedMs < upstreamDoneMs && retentionLostVersion === null;
}

function category(meta, functional, browser) {
  if (functional) return 'pass';
  if (meta.requestRejected) return 'automation';
  if (hasUpstreamFailure(meta)) return 'upstream';
  if (browser !== true || functional === null) return 'automation';
  // 终态或业务不符不能仅凭报错名归咎于模型或产品。测试阶段再做同源归因。
  return 'unverified';
}

export function scoreCase(item, meta, page) {
  const result = { id: item.id, interactive: item.interactive };
  if (!meta) return { ...result, category: 'missing' };
  const complete = meta.end === 'answer.complete' && meta.runtimeEnd === 'answer.complete';
  const execution = complete && meta.versions > 0 &&
    meta.committedVersion === (meta.finalVersion ?? meta.versions);
  const browser = page ? page.observations?.answerRequests === 1 && page.rawEqualsDeltas === true &&
    page.lookupMatches === true && page.errors?.length === 0 && page.blocked?.length === 0 : null;
  const functional = !execution ? false : browser && page.terminal === '已完成' ? business(item, page) : null;
  const recoveries = meta.committedRepairs ?? [];
  const strict = meta.protocolValid === true ? meta.strictCompiled ?? null : meta.protocolValid ?? null;
  const firstPass = strict === true && meta.exact === true && recoveries.length === 0 &&
    meta.rejected === 0 && meta.visualRecoveryCount === 0 && meta.repair?.calls === 0 ? functional : false;
  return {
    ...result, protocol: meta.protocolValid ?? null, strict, execution, browser, functional, firstPass,
    early: item.interactive ? retainedBeforeEnd(meta) : null,
    unnecessaryUI: !item.interactive && complete ? page?.hasUI ?? null : null,
    localRecovery: recoveries.some(r => r.method === 'local'),
    modelRecovery: recoveries.some(r => r.method === 'model'),
    category: category(meta, functional, browser),
  };
}

function latency(values) {
  const sorted = values.filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  const rank = p => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { n: sorted.length, p50: rank(.5), p95: rank(.95) };
}

// 缺少任何一轮时保留已确认的计数，不把部分和标成整组总量。
function usage(requests, missing) {
  const sum = tokenSum(requests.map(request => request.usage));
  const full = !missing && sum.receipts === sum.requests;
  return { requests: sum.requests, receipts: sum.receipts, knownInput: sum.input, knownOutput: sum.output,
    input: full ? sum.input : null, output: full ? sum.output : null };
}

export function score(items, records, reports, split) {
  const rows = items.map(item => scoreCase(item, records[item.id], reports[item.id]));
  const measures = ['protocol', 'strict', 'execution', 'firstPass', 'functional', 'browser',
    'early', 'unnecessaryUI', 'localRecovery', 'modelRecovery'];
  const metrics = Object.fromEntries(measures.map(key => {
    const applicable = rows.filter(row => key === 'early' ? row.interactive : key !== 'unnecessaryUI' || !row.interactive);
    return [key, { pass: applicable.filter(row => row[key] === true).length, total: applicable.length,
      unknown: applicable.filter(row => row[key] == null).length }];
  }));
  const samples = items.map(item => records[item.id]).filter(Boolean);
  const turns = samples.map(meta => meta.mode === '--offline' ? [] : generationRounds(meta));
  const first = turns.flatMap(rounds => rounds.slice(0, 1));
  const generation = turns.flat();
  const lookup = generation.filter(r => r.phase === 'lookup');
  const answer = generation.filter(r => r.phase === 'answer');
  const unknown = generation.filter(r => r.phase === 'unknown');
  const repair = samples.flatMap(meta => meta.repair?.requests ?? []);
  const missing = samples.length !== items.length;
  const calls = Object.fromEntries(Object.entries({ first, lookup, answer, unknown, repair, total: [...generation, ...repair] })
    .map(([key, requests]) => [key, usage(requests, missing)]));
  const times = Object.fromEntries(['firstText', 'firstProgram', 'elapsed'].map(field =>
    [field, latency(samples.map(meta => meta[field]))]));
  const timingMs = { ...times, early: latency(samples.flatMap(m => retainedBeforeEnd(m) ? [m.early.atMs] : [])),
    lookup: latency(lookup.map(r => r.elapsedMs)), repair: latency(repair.map(r => r.elapsedMs)) };
  return {
    split, planned: items.length, collected: samples.length, metrics, calls, timingMs,
    outcomes: Object.fromEntries(['pass', 'upstream', 'automation', 'unverified', 'missing'].map(key =>
      [key, rows.filter(row => row.category === key).length])),
    ...(split === 'test' ? { rows } : {}),
  };
}
