import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName } from '../live/batch-paths.mjs';
import { runUnitsBatch } from '../live/repair-units.mjs';

const pairs = [
  { id: 'size-alias', code: 'visual.alias', healthy: '<Badge content="合成提示" size="lg" />', broken: '<Badge content="合成提示" size="large" />' },
  { id: 'border-literal', code: 'visual.literal', healthy: '<Card border={false}><Text content="合成卡片" /></Card>', broken: '<Card border="false"><Text content="合成卡片" /></Card>' },
  { id: 'size-omission', code: 'visual.omit', healthy: '<Text content="合成附注" />', broken: '<Text content="合成附注" size="unsupported" />' },
];
const simulatedCases = ['TOOLTIP', 'OWNER', 'PACKING', 'SCALE', 'SWITCH_INVERSE', 'SELECT_DERIVED'];
const memo = '合成已编辑便签';
const block = (kind, source) => `@@${kind}\n${source}\n@@end\n`;
const prefix = block('js', `
const [quantity, setQuantity] = useState(2);
const [note, setNote] = useState("合成原始便签");
const total = quantity * 5;`) +
  block('jsx', '<NumberInput label="样张数" value={quantity} onChange={setQuantity} min={0} max={20} />') +
  block('jsx', '<Input label="便签" value={note} onChange={setNote} />') +
  block('jsx', '<Value value={total} unit="枚" />') +
  block('md', '合成独立后文仍然可见。');

const asContent = ({ version, ...program }) => program;

async function localCase({ id, code, healthy, broken }, recovery, tools) {
  const { RepairCoordinator, CompileError, compileSource, RuntimeController, createQuickJSEngine, applyRepairRecords } = tools;
  const answerId = `harness-recovery-${id}`;
  const raw = prefix + block('jsx', recovery ? broken : healthy);
  const result = { id, pass: false, original: null, repairRequests: 0, repairs: [], protectedState: null,
    runtime: { committedVersions: 0, dispatches: 0, committedActions: 0 } };
  let phase = 'strict';
  let runtime;
  let coordinator;
  let compared;
  try {
    try {
      compileSource(raw, answerId, 'cfg');
      result.original = { kind: 'accepted' };
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      result.original = { kind: 'compile', stage: error.stage, line: error.line, column: error.column };
    }
    assert.equal(result.original.kind, recovery ? 'compile' : 'accepted', '原文严格入口结果不符。');
    if (recovery) assert.equal(result.original.stage, 'validate', '损坏样本未按组件属性校验错误报告。');

    phase = 'publish-prefix';
    runtime = new RuntimeController(answerId, await createQuickJSEngine());
    const records = [];
    coordinator = new RepairCoordinator(
      { answerId, mode: 'live', protocol: 'cfg', question: '调整样张数量，查看对应枚数，并编辑独立便签。' },
      { enabled: true, model: 'offline', apiKey: 'harness-local-fixture-only', repair: { model: 'offline', maxRequests: 1, maxTargets: 1 } },
      new AbortController().signal,
      async event => {
        // 正式协调器先发 pending，再发送请求。意外派发在这里失败，不向上游递交。
        if (event.type === 'repair.status' && event.status === 'pending') {
          result.repairRequests++;
          throw new Error('本地案例意外派发了模型修复。');
        }
      },
      () => runtime.getSnapshot().program ?? undefined,
      async ({ diagnostics, diagnostic, snapshot, repairs }) => {
        assert(!diagnostic && !diagnostics?.length, '恢复编译留下诊断。');
        if (repairs) records.push(...repairs);
        result.repairs = records.map(({ method, code }) => ({ method, code }));
        if (!snapshot) return;
        const { status } = await runtime.apply(snapshot);
        assert.equal(status, 'committed', `QuickJS 未提交第 ${snapshot.version} 个版本。`);
        result.runtime.committedVersions++;
      },
    );
    const dispatch = async (state, type, value) => {
      const { program, version } = runtime.getSnapshot();
      const binding = program.bindings.find(item => item.state === state);
      assert(binding, `缺少 ${state} 的控件绑定。`);
      result.runtime.dispatches++;
      const { status } = await runtime.dispatch({ type, value, nodeId: binding.nodeId, eventId: binding.eventId }, version);
      assert.equal(status, 'committed', `${state} 操作未提交。`);
      result.runtime.committedActions++;
    };
    const observe = (quantity, note) => {
      const { state, outputs, tree } = runtime.getSnapshot();
      const reading = tree.children.find(node => node.type === 'Value')?.props;
      assert(state.quantity === quantity && state.note === note && reading?.value === quantity * 5 && reading.unit === '枚',
        '操作后的状态或可见业务读数不符。');
      return { state: { ...state }, outputs: { ...outputs }, tree };
    };
    await coordinator.compile(prefix);
    observe(2, '合成原始便签');
    phase = 'interact-prefix';
    await dispatch('note', 'input', memo);
    await dispatch('quantity', 'change', 5);
    const before = observe(5, memo);
    const bindings = runtime.getSnapshot().program.bindings;

    phase = 'publish-final';
    await coordinator.compile(raw, true);
    await coordinator.drain();
    assert(!coordinator.session.incomplete && result.repairRequests === 0, '终态仍有未解决问题或模型修复派发。');
    assert.equal(result.runtime.committedVersions, 2, '预期只提交前缀与终态两个版本。');
    assert.deepEqual(result.repairs, recovery ? [{ method: 'local', code }] : [], '修复记录或方式与预期不符。');
    const effective = applyRepairRecords(raw, records);
    const strict = compileSource(effective, answerId, 'cfg');
    assert.deepEqual(asContent(runtime.getSnapshot().program), asContent(strict), '补丁回放的严格程序与发布程序不符。');

    phase = 'preserve';
    result.protectedState = false;
    const continued = observe(5, memo);
    assert.deepEqual(continued.state, before.state, '终态重置了用户状态。');
    assert.deepEqual(continued.tree.children.slice(0, before.tree.children.length), before.tree.children, '终态改变了独立内容。');
    assert.deepEqual(runtime.getSnapshot().program.bindings, bindings, '终态改变了已有绑定。');
    result.protectedState = true;

    phase = 'interact-final';
    await dispatch('quantity', 'change', 8);
    const changed = observe(8, memo);
    await dispatch('quantity', 'change', 0);
    const final = observe(0, memo);
    compared = { continued, changed, final };
    result.runtime.finalValue = final.tree.children.find(node => node.type === 'Value').props.value;
    result.pass = true;
  } catch (error) {
    Object.assign(result, { phase, reason: error.message });
  } finally {
    await coordinator?.close();
    runtime?.dispose();
  }
  return { result, compared };
}

function simulatedResult(entry) {
  const events = readFileSync(entry.trace, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const candidate = events.find(({ kind, data }) => kind === 'trial' && data.proposed)?.data;
  const pending = events.find(({ kind }) => kind === 'pending-tail')?.data.state;
  const verified = events.find(({ kind }) => kind === 'verified')?.data;
  const dispatches = events.filter(({ kind }) => kind === 'interaction');
  const protectedState = pending && candidate ? candidate.preserveVisible && candidate.result.status === 'committed' &&
    Object.entries(pending).every(([key, value]) => isDeepStrictEqual(candidate.state[key], value)) : null;
  const replayEquivalent = verified ? isDeepStrictEqual(verified.observed, verified.replayed) : null;
  const pass = entry.pass && !!entry.original && entry.mainCalls === 0 && entry.repairCalls === 1 &&
    protectedState === true && replayEquivalent === true;
  return {
    id: entry.id, pass, original: entry.original ?? null, repairRequests: entry.repairCalls, protectedState, replayEquivalent,
    runtime: { candidate: candidate?.result.status ?? null, dispatches: dispatches.length,
      committedActions: dispatches.filter(({ data }) => data.result.status === 'committed').length },
    outcome: entry.outcome, ...(pass ? {} : { reason: entry.reason ?? '模拟恢复证据不完整。' }),
  };
}

function summary(cases) {
  return { total: cases.length, passed: cases.filter(item => item.pass).length,
    originalFailures: cases.filter(({ original }) => ['compile', 'behavior'].includes(original?.kind)).length,
    repairRequests: cases.reduce((total, item) => total + item.repairRequests, 0),
    dispatches: cases.reduce((total, item) => total + item.runtime.dispatches, 0),
    committedActions: cases.reduce((total, item) => total + item.runtime.committedActions, 0),
    protected: cases.filter(item => item.protectedState === true).length, cases };
}

export async function runRecovery(batchName) {
  assertBatchName(batchName);
  const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
  const tools = Object.assign({}, ...await Promise.all([
    'apps/server/src/model/repair/coordinator.ts', 'packages/compiler/src/index.ts', 'packages/runtime/src/controller.ts',
    'packages/runtime/src/quickjs.ts', 'packages/protocol/src/index.ts',
  ].map(async path => (await runnerImport(resolve(path))).module)));
  const healthy = [];
  const deterministic = [];
  for (const pair of pairs) {
    const clean = await localCase(pair, false, tools);
    const repaired = await localCase(pair, true, tools);
    const equivalent = clean.result.pass && repaired.result.pass ? isDeepStrictEqual(clean.compared, repaired.compared) : null;
    healthy.push(clean.result);
    deterministic.push({ ...repaired.result, equivalent, pass: repaired.result.pass && equivalent === true,
      ...(repaired.result.pass && equivalent !== true && { phase: 'compare', reason: '与健康对照的状态或输出不一致，或对照不可用。' }) });
  }

  const offline = await runUnitsBatch('--offline', batchName, { letters: ['C'], cases: simulatedCases });
  assert.equal(offline.mode, '--offline', '模拟提议须使用离线模式。');
  assert.deepEqual(offline.cases.map(({ letter, id }) => `${letter}-${id}`), simulatedCases.map(id => `C-${id}`), '模拟提议记录与固定样本不符。');
  const simulated = offline.cases.map(simulatedResult);
  return {
    pass: [...healthy, ...deterministic, ...simulated].every(item => item.pass), mode: 'offline', externalRequests: 0,
    healthy: { ...summary(healthy), falseRepairs: healthy.filter(item => item.repairs.length || item.repairRequests).length },
    deterministic: summary(deterministic),
    simulated: { ...summary(simulated), source: 'fixture', report: offline.report },
  };
}

if (import.meta.main) {
  try {
    const result = await runRecovery(process.argv[2]);
    console.log(JSON.stringify(result));
    if (!result.pass) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
