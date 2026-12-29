// 独立离线审计。只读取原始记录，借用 Shared 校验和 QuickJS；不启动服务或模型请求。
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { batchFile, createBatchOutput, readBatch } from '../batch-paths.mjs';
import { createProgramApplier, evaluatedTerminal, isProgramFrame, ProgramFrameError } from '../program-frames.mjs';
import { generalizationCases } from './cases.mjs';
import { changingNumbers, changingReadouts, chartCheck, feedbackCheck, locateControl, numericCheck, textChecks, visibleView } from './audit-checks.mjs';
import { plans } from './audit-plans.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const terminals = new Set(['answer.complete', 'answer.error']);

async function loadRuntime() {
  const { runnerImport } = createRequire(resolve(root, 'apps/client/package.json'))('vite');
  const [runtime, quickjs, protocol, formatting] = await Promise.all([
    'packages/runtime/src/controller.ts', 'packages/runtime/src/quickjs.ts',
    'packages/protocol/src/index.ts', 'packages/components/src/format-number.ts',
  ].map(async path => (await runnerImport(resolve(root, path))).module));
  return { ...runtime, ...quickjs, ...protocol, ...formatting };
}

function frame(snapshot, view) {
  return {
    version: snapshot.version, stateRevision: snapshot.stateRevision, eventCount: snapshot.eventCount,
    controls: view.controls, readouts: view.readouts, charts: view.charts,
    visualRecoveryCount: snapshot.visualRecoveryCount, visualRecoveries: snapshot.visualRecoveries,
  };
}

function verdict(report, pass, attribution, reason) {
  return { ...report, pass, attribution, reason };
}

function successfulChecks(report, reason) {
  if ((report.runtimeTerminal ?? report.terminal) === 'answer.complete') return verdict(report, true, 'pass', reason);
  report.prefixChecksPassed = true;
  return verdict(report, null, report.terminal ? 'unverified' : 'upstream', `${reason}。本轮只核实了可用前缀`);
}

function currentMatches(control, action, value) {
  if (!control) return false;
  if (action.kind === 'number' && typeof control.value === 'string') return control.value.trim() !== '' && Number(control.value) === Number(value);
  if (action.kind === 'multiSelect') return Array.isArray(control.value) && isDeepStrictEqual(new Set(control.value), new Set(value));
  if (action.kind === 'range') return isDeepStrictEqual(control.value, value);
  return typeof value === 'number' ? control.value === value : Object.is(control.value, value);
}

async function perform(controller, summarize, action, checkpoint, report, observations) {
  const before = controller.getSnapshot();
  const view = summarize(before.tree);
  const candidates = locateControl(view, action);
  const attempt = { checkpoint, kind: action.kind, label: action.label.source,
    target: action.value ?? null, version: before.version, candidates, status: 'unresolved' };
  report.actions.push(attempt);
  if (candidates.length !== 1) {
    attempt.reason = candidates.length ? '多个可匹配控件' : '未识别可操作控件';
    return { pass: null, attribution: 'automation', reason: `${attempt.reason}（${action.label.source}）` };
  }
  const { control, value } = candidates[0];
  if (control.event !== 'click' && currentMatches(control, action, value)) {
    attempt.status = 'already-set';
    return;
  }
  if (control.disabled || !control.eventId) {
    attempt.reason = '控件禁用或缺少事件标识';
    return { pass: null, attribution: 'automation', reason: attempt.reason };
  }
  const event = { type: control.event, nodeId: control.id, eventId: control.eventId,
    ...(control.event === 'click' ? {} : { value }) };
  const started = performance.now();
  const result = await controller.dispatch(event, before.version);
  const after = controller.getSnapshot();
  const afterView = summarize(after.tree);
  attempt.event = event;
  attempt.status = result.status;
  attempt.durationMs = Math.round((performance.now() - started) * 100) / 100;
  attempt.before = { stateRevision: before.stateRevision, eventCount: before.eventCount };
  attempt.after = { stateRevision: after.stateRevision, eventCount: after.eventCount,
    control: afterView.controls.find(entry => entry.id === control.id), visualRecoveryCount: after.visualRecoveryCount };
  if (result.status === 'rejected') attempt.diagnostic = result.diagnostic;
  if (result.status !== 'committed') {
    const runtime = result.status === 'rejected' && !['event', 'state'].includes(result.diagnostic.phase);
    return { pass: runtime ? false : null, attribution: runtime ? 'project' : 'automation',
      reason: `操作${result.status === 'rejected' ? `被拒绝 (${result.diagnostic.phase})` : '未应用'}` };
  }
  observations.push(afterView);
  if (control.event !== 'click' && !currentMatches(attempt.after.control, action, value)) {
    return { pass: null, attribution: 'automation', reason: '事件已提交，无法确认原控件达到预设值' };
  }
}

export async function auditRecord(record, testCase, tools) {
  const { id, index, interactive, holdout, expected } = testCase;
  const report = { id, index, interactive, holdout, expected, sourceRecord: `../${id}.json`, terminal: null,
    versions: [], diagnostics: [], actions: [], checkpoints: [], checks: [], unnecessaryUI: null };
  if (record?.meta?.id !== id || !Array.isArray(record.events) ||
      (record.meta.question !== undefined && record.meta.question !== testCase.question)) {
    return verdict(report, null, 'automation', '采集文件与登记题目不一致');
  }
  const answerId = record.events[0]?.message?.answerId;
  let previousMs = 0;
  const messages = [];
  for (const [index, entry] of record.events.entries()) {
    const message = tools.parseStreamMessage(entry?.message, answerId);
    if (!message || !Number.isFinite(entry.ms) || entry.ms < previousMs || report.terminal ||
        (message.type === 'answer.start') !== (index === 0)) {
      return verdict(report, null, 'automation', `无法核对原始帧 ${index + 1} 的归属、顺序或格式`);
    }
    previousMs = entry.ms;
    if (terminals.has(message.type)) report.terminal = message.type;
    if (message.type === 'diagnostic') report.diagnostics.push({ ms: entry.ms, ...message });
    messages.push({ ms: entry.ms, message });
  }
  const raw = messages.filter(({ message }) => message.type === 'model.delta').map(({ message }) => message.delta).join('');
  report.raw = { characters: raw.length, sha256: createHash('sha256').update(raw).digest('hex') };
  if (!messages.some(({ message }) => isProgramFrame(message))) {
    const status = record.meta.http;
    if ((status !== undefined && status !== 200) || (!report.terminal && !raw)) {
      return verdict(report, null, 'upstream', '缺少可离线执行的程序快照');
    }
    return verdict(report, report.terminal === 'answer.complete' ? false : null,
      report.diagnostics.length ? 'project' : 'unverified', '原始帧没有可离线执行的程序快照');
  }

  const engine = await tools.createQuickJSEngine();
  const controller = new tools.RuntimeController(answerId, engine, { recoverAppearance: true });
  const applier = createProgramApplier(controller, repairs => tools.applyRepairRecords(raw, repairs));
  const summarize = tree => visibleView(tree, tools.formatNumber);
  try {
    for (const { ms, message } of messages) {
      let outcome;
      try { outcome = await applier.apply(message); }
      catch (error) {
        if (!(error instanceof ProgramFrameError)) throw error;
        return verdict(report, null, 'automation', error.message);
      }
      if (!outcome) continue;
      const { frame, result, preserveVisible, attempted, reason, durationMs } = outcome;
      const { version } = frame.program;
      if (frame.type === 'repair.baseline') report.repairBaseline = { version, attempted, status: result.status, reason };
      if (!attempted) continue;
      const snapshot = controller.getSnapshot();
      report.versions.push({ ms, version, activeVersion: snapshot.version, status: result.status,
        ...(preserveVisible && { frame: frame.type, preserveVisible }),
        visualRecoveryCount: snapshot.visualRecoveryCount, visualRecoveries: snapshot.visualRecoveries,
        durationMs: Math.round(durationMs * 100) / 100,
        ...(result.status === 'rejected' && { diagnostic: result.diagnostic }) });
    }
    const initial = controller.getSnapshot();
    if (applier.unresolvedRepair) report.runtimeTerminal = evaluatedTerminal(report.terminal, true, initial.tree);
    report.initialTree = initial.tree;
    report.finalTree = initial.tree;
    report.visualRecoveryCount = initial.visualRecoveryCount;
    if (initial.tree === null) return verdict(report, false, 'project', '没有程序通过本地运行时提交');
    const initialView = summarize(initial.tree);
    report.initial = frame(initial, initialView);
    if (!interactive) {
      const { checks, unnecessary } = textChecks(index, initialView);
      report.checks = checks;
      report.unnecessary = unnecessary;
      report.unnecessaryUI = unnecessary.length > 0;
      return checks.every(check => check.pass === true)
        ? successfulChecks(report, '可见文字满足本题检查，额外界面另计')
        : verdict(report, null, 'unverified', '文字语义或格式需要人工复核');
    }

    const plan = plans[index];
    const observations = [initialView], views = [];
    let blocked;
    for (const [offset, step] of plan.entries()) {
      const checkpoint = offset + 1;
      for (const action of step.actions) {
        blocked = await perform(controller, summarize, action, checkpoint, report, observations);
        if (blocked) break;
      }
      const snapshot = controller.getSnapshot();
      const view = summarize(snapshot.tree);
      report.checkpoints.push({ checkpoint, reached: !blocked, ...frame(snapshot, view) });
      if (blocked) break;
      observations.push(view);
      views.push(view);
    }
    const final = controller.getSnapshot();
    report.finalTree = final.tree;
    report.final = frame(final, summarize(final.tree));
    report.visualRecoveryCount = final.visualRecoveryCount;
    const changed = changingReadouts(observations);
    const numbers = changingNumbers(observations, changed);
    report.changedReadouts = [...changed];
    for (const [offset, view] of views.entries()) {
      const step = plan[offset];
      const checks = step.feedback ? [feedbackCheck(view, changed, step.feedback)] :
        step.metrics.map(metric => numericCheck(view, changed, metric, numbers));
      report.checks.push(...checks.map(check => ({ checkpoint: offset + 1, ...check })));
    }
    if (index === 18) report.checks.push(chartCheck(initialView));
    if (blocked) return verdict(report, blocked.pass, blocked.attribution, blocked.reason);
    if (!report.actions.some(action => action.status === 'committed')) {
      return verdict(report, null, 'automation', '没有可确认的实际控件写入');
    }
    if (report.checks.some(check => check.pass === false)) {
      return verdict(report, false, 'model', '控件达到目标，但可见结果与登记预期不符');
    }
    if (!report.checks.length || report.checks.some(check => check.pass === null)) {
      return verdict(report, null, 'unverified', '已执行操作，无法自动确认全部可见读数');
    }
    return successfulChecks(report, '实际派发操作后，可见读数与登记预期一致');
  } finally { controller.dispose(); }
}

async function main([batch, ...ids]) {
  if (!batch || new Set(ids).size !== ids.length ||
      ids.some(id => !generalizationCases.some(item => item.id === id))) {
    throw Error('用法：node tests/live/generalization/audit.mjs <batch> [G01R1 ...]');
  }
  const directory = readBatch(batch, root);
  const captures = new Set(await readdir(directory));
  const selected = generalizationCases.filter(item => ids.length ? ids.includes(item.id) : captures.has(`${item.id}.json`));
  if (!selected.length) throw Error('批次目录内没有已登记的采集 JSON');
  const tools = await loadRuntime();
  const output = createBatchOutput(directory, 'audit');
  const report = Object.create(null);
  for (const testCase of selected) {
    try {
      const record = JSON.parse(await readFile(batchFile(directory, `${testCase.id}.json`), 'utf8'));
      report[testCase.id] = await auditRecord(record, testCase, tools);
    } catch (error) {
      report[testCase.id] = { pass: null, attribution: 'automation', reason: '审计未能执行，需检查采集文件和本地环境',
        error: error instanceof Error ? error.message : String(error) };
    }
  }
  const target = resolve(output, 'report.json');
  await writeFile(target, JSON.stringify(report, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  const results = Object.values(report);
  process.stdout.write(`${JSON.stringify({ report: target, passed: results.filter(item => item.pass === true).length,
    failed: results.filter(item => item.pass === false).length, review: results.filter(item => item.pass === null).length })}\n`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main(process.argv.slice(2));
}

export { loadRuntime };
