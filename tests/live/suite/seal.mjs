// 校验一个本机候选的来源与完整性。摘要用于发现混批或漂移，不充当身份认证。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName, batchFile, readBatch } from '../batch-paths.mjs';
import { EvaluationFailure, generationRounds } from '../evidence.mjs';
import { casesFor, suiteCases } from './cases.mjs';
import { sourceFingerprint } from './identity.mjs';
import { score } from './score.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const registryHash = sha(JSON.stringify(suiteCases));
const bindingName = 'frozen-test.json';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const verdict = pass => pass === null || typeof pass === 'boolean';

function ensure(condition, message) {
  if (!condition) throw new EvaluationFailure(message);
}

function registration(dir) {
  const manifest = read(batchFile(dir, 'manifest.json'));
  ensure(manifest?.schemaVersion === 2 && manifest.kind === 'independent-evaluation' &&
    manifest.protocol === 'cfg' && ['--live', '--offline'].includes(manifest.mode) &&
    ['test', 'validation'].includes(manifest.split) && manifest.casesHash === registryHash,
  '需要与当前题库匹配的独立评测清单。');
  const items = casesFor(manifest.split);
  ensure(isDeepStrictEqual(manifest.slots, items.map(item => item.id)), '题号或顺序与登记不一致。');
  return { manifest, items };
}

function checkRecord({ meta, events }, item, manifest, log) {
  const fields = ['head', 'fingerprint', 'protocol', 'version', 'node', 'sdkVersion', 'components',
    'casesHash', 'instructionsHash', 'formatHash', 'config', 'split', 'mode'];
  ensure(meta?.id === item.id && meta.question === item.question && meta.interactive === item.interactive &&
    meta.submissions === 1 && fields.every(key => isDeepStrictEqual(meta[key], manifest[key])) &&
    meta.repair?.calls === meta.repair?.requests?.length && Array.isArray(events),
  '题目、参数或调用记录与批次不符。');

  // 两份证据必须来自同一次提交。日志时间包括写入开销，仅比较事件本体。
  let index = 0, audit = false;
  for (const line of log.trimEnd().split('\n')) {
    const entry = JSON.parse(line);
    if (entry.kind === 'event') {
      ensure(isDeepStrictEqual(entry.data, events[index++]?.message), '事件日志与采集文件不一致。');
    }
    if (entry.kind === 'audit') audit = isDeepStrictEqual(entry.data?.meta, meta);
  }
  if (index !== events.length || meta.requestRejected) return false;
  if (meta.mode === '--live') {
    generationRounds(meta);
    ensure(meta.model === manifest.model && meta.repair.config !== undefined &&
      isDeepStrictEqual(meta.repair.config, meta.config.repair), '样本实际模型或修复设置不一致。');
  }
  const last = events.at(-1)?.message;
  const end = last?.partial ? 'partial' : last?.type;
  return audit && events[0]?.message.type === 'answer.start' &&
    ['answer.complete', 'answer.error'].includes(last?.type) && meta.end === end;
}

function browserEvidence(item, meta, page) {
  if (page?.observations?.answerRequests !== 1 || !page.terminal || !page.suite ||
      page.suite.reason === 'evidence-unavailable' || page.errors?.length || page.blocked?.length) return false;
  // 有证据的失败保留原判。没有程序时，同样可以确认服务端拒答或上游失败。
  if (meta.end === 'answer.error' && !meta.versions) return true;
  if (!page.rawEqualsDeltas || !page.lookupMatches || typeof page.hasUI !== 'boolean') return false;
  const { steps, reason, pass } = page.suite;
  if (!Array.isArray(steps) || !steps.length || steps.length > item.steps.length) return false;
  if (steps.some((step, index) => step.index !== index || !step.observation ||
      typeof step.acted !== 'boolean' || !verdict(step.pass))) return false;
  // 能复核的定位失败计作未验证，不得以空的错误占位替代实际首屏。
  return steps.length === item.steps.length ? verdict(pass) && reason === undefined
    : pass === null && reason === 'step-' + steps.length + '-unobserved';
}

// 只绑定评分实际使用的记录及浏览器轨迹。续跑的每个进程均可单独检查，不依赖最新目录名。
function evidenceDigest(dir, browser, items) {
  const hash = createHash('sha256');
  function add(...parts) {
    const bytes = readFileSync(batchFile(dir, ...parts));
    ensure(bytes.length > 0, '不能冻结空文件。');
    hash.update(parts.join('/')).update('\0').update(sha(bytes));
  }
  add('manifest.json');
  add(browser, 'report.json');
  for (const { id } of items) {
    add(id + '.json');
    add(id + '.ndjson');
    add(browser, id, 'trace.zip');
  }
  return hash.digest('hex');
}

export function verifyFrozenTest(fromTest, conditions, run, workspace = process.cwd()) {
  const dir = readBatch(fromTest, workspace);
  const { manifest, items } = registration(dir);
  const { started, slots, ...test } = manifest;
  ensure(test.split === 'test' && test.mode === '--live' && test.model && !test.frozenTest &&
    isDeepStrictEqual({ ...test, split: 'validation' }, conditions),
  '验证需要同一实现、题库、模型与配置下的真实测试。');
  const seal = read(batchFile(dir, bindingName));
  ensure(seal.version === 1 && seal.validation === run, '当前候选未登记这批验证。');
  ensure(seal.evidence === evidenceDigest(dir, seal.browser, items), '测试证据已变动，无法验证。');
  return sha(JSON.stringify(seal));
}

export function evaluateBatch(batch, browser, { freeze, workspace = process.cwd() } = {}) {
  const dir = readBatch(batch, workspace);
  const { manifest, items } = registration(dir);
  const { split, mode, slots, started, frozenTest, ...common } = manifest;
  const live = mode === '--live';
  if (live && split === 'validation') {
    ensure(sourceFingerprint() === manifest.fingerprint, '评分环境已变动，不能复用验证结果。');
    ensure(frozenTest && verifyFrozenTest(frozenTest.batch, { ...common, split, mode }, batch, workspace)
      === frozenTest.digest, '验证记录没有对应的测试版本。');
  }
  if (freeze !== undefined) {
    assertBatchName(freeze);
    ensure(live && split === 'test' && !frozenTest && batch.toLowerCase() !== freeze.toLowerCase(),
      '只能从真实测试冻结一个独立验证批次。');
    ensure(!existsSync(batchFile(dir, bindingName)), '测试批次已冻结，不能改写。');
    ensure(sourceFingerprint() === manifest.fingerprint, '代码或评分规则已变化，不能冻结。');
  }

  const pages = read(batchFile(dir, browser, 'report.json'));
  ensure(Object.keys(pages).every(id => slots.includes(id)), '浏览器报告含其他批次的题号。');
  const records = {};
  let complete = true;
  for (const item of items) {
    const id = item.id;
    const file = batchFile(dir, id + '.json');
    const log = batchFile(dir, id + '.ndjson');
    if (!existsSync(file) || !existsSync(log)) {
      complete = false;
      continue;
    }
    const snapshot = readFileSync(file);
    let record, captured;
    try {
      record = JSON.parse(snapshot.toString('utf8'));
      captured = checkRecord(record, item, manifest, readFileSync(log, 'utf8'));
    } catch (error) {
      // 进程在写入时中断的槽位占用原分母。来源冲突或跨批证据仍拒绝混合。
      if (!(error instanceof SyntaxError)) throw error;
      complete = false;
      continue;
    }
    const page = pages[id];
    if (page) ensure(page.id === id && page.recordHash === sha(snapshot), '浏览器复核与首次采集不一致。');
    if (!captured || !browserEvidence(item, record.meta, page)) complete = false;
    const last = record.events.findLast(({ message }) => message.type === 'program.snapshot');
    records[id] = { ...record.meta, finalVersion: last?.message.program.version };
  }
  const report = { mode, complete, ...score(items, records, pages, split) };
  if (freeze !== undefined) {
    ensure(complete, '测试证据不完整，不能冻结。');
    const binding = { version: 1, validation: freeze, browser,
      evidence: evidenceDigest(dir, browser, items), scores: sha(JSON.stringify(report)) };
    writeFileSync(batchFile(dir, bindingName), JSON.stringify(binding, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  return report;
}
