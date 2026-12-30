// 本地汇总仅包含计数、版本指纹与分类。不得把上游正文、错误串或控件值写入可分享报告。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generalizationCases } from './cases.mjs';
import { generationRounds, tokenSum } from '../evidence.mjs';

const categories = ['pass', 'upstream', 'model', 'project', 'automation', 'unverified'];
const timing = numbers => {
  const valid = numbers.filter(n => Number.isFinite(n) && n >= 0).sort((a,b) => a - b);
  const percentile = p => valid[Math.ceil(valid.length * p) - 1] ?? null;
  return { n: valid.length, p50: percentile(.5), p95: percentile(.95) };
};
const tally = (rows, key) => ({
  pass: rows.filter(row => row[key] === true).length,
  total: rows.length,
  unknown: rows.filter(row => row[key] == null).length,
});

function metrics(rows) {
  const interactive = rows.filter(r => r.interactive);
  const prose = rows.filter(r => !r.interactive);
  return {
    protocol: tally(rows, 'protocol'), strictCompile: tally(rows, 'strict'), execution: tally(rows, 'execution'),
    firstPass: tally(rows, 'firstPass'), functional: tally(rows, 'functional'),
    interactive: tally(interactive, 'functional'), prose: tally(prose, 'functional'),
    earlyInteraction: tally(interactive, 'early'), unnecessaryUI: tally(prose, 'unnecessaryUI'),
    browser: tally(rows, 'browser'),
  };
}

export function summarize(records, audit = {}, browser = {}, reviewed = {}) {
  const run = generalizationCases.filter(item => Object.hasOwn(records, item.id));
  assert(run.length > 0 && run.length === Object.keys(records).length, '批次中没有有效样本或编号不在登记范围');
  const main = [], lookup = [], generation = [], first = [], repairs = [], identities = new Set();
  const rows = run.map(({ id, question, index, round, interactive, holdout }) => {
    const { meta: m, events } = records[id];
    assert(m.id === id && m.mode === '--live' && m.protocol === 'cfg' && m.question === question, '样本与预登记问题不一致');
    assert(m.repair?.calls === m.repair?.requests?.length, '修复请求计数不符');
    const turns = generationRounds(m);
    const identity = JSON.stringify([m.head, m.fingerprint, m.model, m.protocol, m.instructionsHash,
      m.formatHash, m.timeoutMs, m.repair?.config, m.config, m.node, m.sdkVersion]);
    identities.add(createHash('sha256').update(identity).digest('hex'));
    const terminal = m.end === 'answer.complete';
    const protocol = m.protocolValid ?? null;
    const strict = protocol === false ? false : protocol === true ? m.strictCompiled ?? null : null;
    const execution = terminal && m.versions > 0 && m.rejected === 0;
    const local = (m.committedRepairs ?? []).filter(r => r.method === 'local').length;
    const model = (m.committedRepairs ?? []).filter(r => r.method === 'model').length;
    const check = audit[id], page = browser[id], override = reviewed[id];
    // 手工复核可补充读数/文本证据，不能改写首轮传输、编译、计数与运行结果。
    if (override) {
      assert(['pass', 'model', 'project', 'automation', 'unverified', 'upstream'].includes(override.category) &&
        (override.pass === true || override.pass === false || override.pass === null) &&
        (override.category === 'pass') === (override.pass === true) &&
        typeof override.evidence === 'string' && override.evidence.trim().length > 0, '人工复核必须列出证据与分类');
    }
    const browserOK = page ? page.rawEqualsDeltas === true && page.errors?.length === 0 && page.blocked?.length === 0 : null;
    const decision = override ? override.pass : check?.pass;
    const functional = !terminal || !m.versions ? false : decision ?? null;
    const firstPass = functional === true && strict && m.exact === true && execution && !local && !model &&
      m.repair.calls === 0 && !check?.visualRecoveryCount && !check?.versions?.some?.(v => v.visualRecoveryCount > 0) &&
      !check?.actions?.some?.(a => a.after?.visualRecoveryCount > 0);
    const category = functional ? 'pass' : override?.category ?? (m.http !== 200 ? 'upstream' :
      categories.includes(check?.attribution) && check.attribution !== 'pass' ? check.attribution : 'unverified');
    if (turns.length) first.push(turns[0].usage);
    for (const turn of turns) {
      generation.push(turn.usage);
      if (turn.phase === 'lookup') lookup.push(turn.usage);
      else main.push(turn.usage);
    }
    repairs.push(...(m.repair?.requests ?? []).map(r => r.usage));
    return {
      id, index, round, interactive, holdout, protocol, strict, execution, firstPass, functional, category,
      early: interactive ? m.early?.success ?? null : null,
      unnecessaryUI: interactive ? null : check?.unnecessaryUI ?? page?.hasUI ?? null,
      browser: browserOK, terminal, localRepairs: local, modelRepairs: model,
      generationCalls: turns.length, lookupCalls: turns.filter(turn => turn.phase === 'lookup').length,
      repairCalls: m.repair?.calls ?? 0, snapshots: m.versions, rejected: m.rejected,
      firstTextMs: m.firstText, firstProgramMs: m.firstProgram, firstBindingMs: m.firstBinding,
      earlyMs: m.early?.success ? m.early.atMs : null, elapsedMs: m.elapsed,
      deltas: events.filter(e => e.message.type === 'model.delta').length, reviewed: !!override,
    };
  });
  assert.equal(identities.size, 1, '未使用同一配置、实现或指令');
  assert(Object.keys(reviewed).every(id => Object.hasOwn(records, id)), '复核记录指向批次外样本');
  const groups = {
    all: metrics(rows), holdout: metrics(rows.filter(r => r.holdout)),
    rounds: [1,2,3].map(r => metrics(rows.filter(row => row.round === r))),
    tasks: Array.from({ length: 30 }, (_, i) => metrics(rows.filter(row => row.index === i + 1))),
  };
  return {
    identity: [...identities][0], completeBatch: rows.length === 90,
    groups, calls: { main: tokenSum(main), lookup: tokenSum(lookup), generation: tokenSum(generation),
      first: tokenSum(first), repair: tokenSum(repairs), total: tokenSum([...generation, ...repairs]) },
    localRecoverySamples: rows.filter(row => row.localRepairs).length,
    modelRecoverySamples: rows.filter(row => row.modelRepairs).length,
    latency: Object.fromEntries(['firstTextMs','firstProgramMs','firstBindingMs','earlyMs','elapsedMs'].map(k =>
      [k, timing(rows.map(r => r[k]))])),
    classifications: Object.fromEntries(categories.map(key => [key, rows.filter(r => r.category === key).length])),
    rows,
  };
}
