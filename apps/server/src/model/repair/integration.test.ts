import { beforeEach, expect, it, vi } from 'vitest';
import { applyRepairRecords, parseStreamMessage, type StreamMessage } from '@iui/protocol';
import { RuntimeController } from '../../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../../packages/runtime/src/quickjs';
import { renderTestProgram } from '../../render-test-program';
import { runAnswer } from '../answer';
import { readModelConfig } from '../config';
import { streamModel } from '../provider';
import { requestRepair, RepairProviderError } from './provider';

vi.mock('../config', async orig => ({ ...await orig<typeof import('../config')>(), readModelConfig: vi.fn() }));
vi.mock('../provider', async orig => ({ ...await orig<typeof import('../provider')>(), streamModel: vi.fn() }));
vi.mock('./provider', async orig => ({ ...await orig<typeof import('./provider')>(), requestRepair: vi.fn() }));

const live = { mode: 'live', answerId: 'parallel', protocol: 'cfg', question: '摄氏换算为华氏' } as const;
const settings = { enabled: true, model: 'offline', apiKey: 'fake-only',
  repair: { model: 'offline', maxTargets: 3, timeoutMs: 2000, maxOutputTokens: 600 } } as const;
const prefix = '@@js\nconst [celsius, setCelsius] = useState(20);\n@@end\n' +
  '@@jsx\n<Slider label="摄氏" value={celsius} onChange={setCelsius} />\n@@end\n';
const broken = '@@js\nconst fahrenheit = celsius * 1.8 + ;\n@@end\n';
const view = '@@jsx\n<Value value={fahrenheit} unit="°F" />\n@@end\n';
const tail = '@@jsx\n<Text size="large" content="后续内容" />\n@@end\n';
const fixed = 'celsius * 1.8 + 32';
const batched = [
  { name: 'fahrenheit', expression: 'celsius * 1.8 +', replacement: fixed, unit: '°F' },
  { name: 'doubleReading', expression: 'celsius * 2 +', replacement: 'celsius * 2 + 5', unit: '倍' },
  { name: 'adjustedReading', expression: 'celsius -', replacement: 'celsius - 4', unit: '校正' },
  { name: 'futureReading', expression: 'celsius +', replacement: 'celsius + 10', unit: '备用' },
].map(spec => ({ ...spec, source:
  `@@js\nconst ${spec.name} = ${spec.expression} ;\n@@end\n` +
  `@@jsx\n<Value value={${spec.name}} unit="${spec.unit}" />\n@@end\n`,
}));
const batchSettings = { ...settings, repair: { ...settings.repair, maxTargets: 1, maxRequests: 3 } };

function channel() {
  const log: StreamMessage[] = [];
  const abort = new AbortController();
  return { log, abort, signal: abort.signal, end: vi.fn(), async send(m: StreamMessage) {
    expect(parseStreamMessage(m, live.answerId)).toEqual(m);
    log.push(m);
  } };
}
function latch() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readModelConfig).mockResolvedValue(settings);
});

it.each(['cfg', 'json'] as const)('%s 的临时子树不触发修复，封口后只处理真实字段', async protocol => {
  const js = 'const [celsius, setCelsius] = useState(20);';
  const first = '<Card><Slider label="摄氏" value={celsius} onChange={setCelsius}/>';
  const invalid = '<Text wrong content="温度说明"/>';
  const valid = '<Text content="温度说明"/>';
  const encode = (part: string) => protocol === 'json' ? JSON.stringify(part).slice(1, -1) : part;
  const start = protocol === 'cfg' ? '@@js\n' + js + '\n@@end\n@@jsx\n'
    : '{"blocks":[' + JSON.stringify({ js }) + ',{"jsx":"';
  const close = protocol === 'cfg' ? '\n@@end\n' : '"}]}';
  const output = channel();
  let beforeSeal: StreamMessage[] = [];
  let requestedEarly = true;
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield start + encode(first);
    yield encode(invalid);
    yield '</Card>';
    beforeSeal = output.log.slice();
    requestedEarly = vi.mocked(requestRepair).mock.calls.length > 0;
    yield close;
  });
  vi.mocked(requestRepair).mockImplementationOnce(async (_, __, ___, [target]) => ({
    repairs: [{ id: target.id, replacement: valid }],
    usage: { input_tokens: 15, output_tokens: 6 },
  }));
  await runAnswer({ ...live, protocol }, output);
  expect(requestedEarly).toBe(false);
  expect(beforeSeal.some(m => m.type === 'diagnostic' || m.type.startsWith('repair.'))).toBe(false);
  const firstProgram = beforeSeal.filter(m => m.type === 'program.snapshot').at(-1)?.program;
  expect(firstProgram?.bindings).toHaveLength(1);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(vi.mocked(requestRepair).mock.calls[0][3]).toMatchObject([{ source: invalid }]);
  expect(output.log.at(-1)?.type).toBe('answer.complete');
  const records = output.log.filter(m => m.type === 'repair.records').at(-1)!;
  expect(applyRepairRecords(start + encode(first + invalid) + '</Card>' + close, records.repairs))
    .toBe(start + encode(first + valid) + '</Card>' + close);
  const last = output.log.filter(m => m.type === 'program.snapshot').at(-1)!.program;
  expect(last.bindings).toEqual(firstProgram?.bindings);
  expect((await renderTestProgram(last)).children?.[0].children)
    .toMatchObject([{ type: 'Slider' }, { type: 'Text', props: { content: '温度说明' } }]);
});

const conflict = '@@js\nconst [celsius, change] = useState(70);\n@@end\n';

it.each(['before', 'pending', 'after'] as const)('retains the last interface and consumes bounded source after a declaration conflict (%s)', async timing => {
  const out = channel();
  const gate = latch();
  const replay = [prefix, ...(timing === 'before' ? [] : [broken]), conflict, tail, broken, view, '@@md\n结束\n@@end\n'];
  const snapshots = () => out.log.filter(m => m.type === 'program.snapshot').map(m => m.program);
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    await gate.promise;
    return { repairs: [{ id: target.id, replacement: fixed }], usage: { input_tokens: 53, output_tokens: 15 } };
  });
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  vi.mocked(streamModel).mockImplementation(async function* (_req, _sig, _cfg, options) {
    yield replay[0];
    const first = snapshots()[0];
    await runtime.apply(first);
    const { eventId, nodeId } = first.bindings[0];
    await runtime.dispatch({ type: 'change', nodeId, eventId, value: 31 }, first.version);
    for (const chunk of replay.slice(1)) {
      yield chunk;
      if (chunk === conflict && timing === 'pending') gate.release();
    }
    options?.onUsage?.({ input_tokens: 345, output_tokens: 89 });
  });
  if (timing === 'after') gate.release();
  try {
    await runAnswer(live, out);
    expect(out.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(replay.join(''));
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true, usage: { inputTokens: 345, outputTokens: 89 } });
    const at = out.log.findIndex(m => m.type === 'diagnostic' && m.message === '同一作用域不能重复声明变量。');
    expect(out.log[at]).toMatchObject({ recoverable: true, line: timing === 'before' ? 8 : 11, column: 1 });
    expect(out.log.slice(at).some(m => ['program.snapshot', 'markdown.delta', 'repair.baseline', 'repair.records'].includes(m.type))).toBe(false);
    expect(out.log.filter(m => m.type === 'repair.decision' && m.reason === 'no-safe-edit')).toHaveLength(1);
    expect(requestRepair).toHaveBeenCalledTimes(timing === 'before' ? 0 : 1);
    if (timing === 'pending') {
      expect(out.log.filter(m => m.type === 'repair.status')).toMatchObject([
        { status: 'pending' }, { status: 'rejected', inputTokens: 53, outputTokens: 15 },
      ]);
      expect(out.log.some(m => m.type === 'repair.decision' && m.reason === 'stale')).toBe(true);
    }
    for (const program of snapshots().slice(1)) expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children).toMatchObject([{ props: { value: 31 } }]);
  } finally {
    gate.release();
    runtime.dispose();
  }
});

const incompleteInput = '@@jsx\n<Input label="收件人" value="示例" onChange={() => setCelsius(celsius)}/>\n@@end\n';
const validInput = {
  setup: 'const [receiver, setReceiver] = useState("示例");',
  replacement: '<Input label="收件人" value={receiver} onChange={setReceiver}/>',
};

it.each(['fixed', 'budget', 'repeated', 'declined', 'untrusted', 'offline'] as const)(
  '独立单元只有可纠正诊断才带新信息重试，计入每轮预算 %s', async mode => {
    const out = channel();
    const maxRequests = mode === 'budget' ? 1 : 5;
    vi.mocked(readModelConfig).mockResolvedValue({
      ...settings, repair: mode === 'offline' ? undefined : { ...settings.repair, maxRequests, maxTargets: 1 },
    });
    vi.mocked(streamModel).mockImplementation(async function* () {
      yield prefix + incompleteInput.slice(0, -6);
      expect(requestRepair).not.toHaveBeenCalled();
      yield incompleteInput.slice(-6);
      yield '@@jsx\n<Text content="无需重发的后文"/>\n@@end\n';
    });
    vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
      const attempt = vi.mocked(requestRepair).mock.calls.length;
      const proposal = mode === 'declined' ? { replacement: null, setup: null }
        : mode === 'untrusted' ? { ...validInput, replacement: '<Text content="仅隐藏故障"/>' }
          : attempt === 2 && mode === 'fixed' ? validInput : { ...validInput, replacement: '<Input label="错误提案"' };
      return { repairs: [{ id: target.id, ...proposal }], usage: { input_tokens: 100 + attempt, output_tokens: 40 } };
    });
    await runAnswer(live, out);
    const calls = vi.mocked(requestRepair).mock.calls;
    const terminal = out.log.at(-1)!;
    if (terminal.type !== 'answer.complete' && terminal.type !== 'answer.error') throw new Error('缺少终态');
    if (calls.length) {
      expect(terminal.repairWaitMs).toBeGreaterThanOrEqual(0);
      expect(out.log.filter(m => m.type === 'repair.status' && m.status === 'pending'))
        .toEqual(calls.map(() => expect.objectContaining({ model: settings.repair.model })));
    } else expect(terminal.repairWaitMs).toBeUndefined();
    expect(calls).toHaveLength(mode === 'offline' ? 0 : ['fixed', 'repeated'].includes(mode) ? 2 : 1);
    const receipts = out.log.filter(m => m.type === 'repair.status' && m.status !== 'pending');
    expect(receipts).toHaveLength(calls.length);
    for (const [i, call] of calls.entries()) {
      const [target] = call[3];
      expect(call[3]).toHaveLength(1);
      expect(target).toMatchObject({ kind: 'unit', scope: { language: 'jsx', canDeclare: true } });
      expect(JSON.stringify(call[3])).not.toMatch(/无需重发的后文|错误提案/);
      if (i === 0) expect(target.scope!.feedback).toBeUndefined();
      else expect(target.scope!.feedback).toMatch(/JSX/);
      expect(receipts[i]).toMatchObject({ count: 1, inputTokens: 101 + i, outputTokens: 40,
        status: mode === 'fixed' && i === 1 ? 'candidate' : 'rejected' });
    }
    const records = out.log.filter(m => m.type === 'repair.records');
    const decisions = out.log.filter(m => m.type === 'repair.decision').map(m => m.reason);
    if (mode === 'fixed') {
      expect(records.at(-1)?.repairs).toMatchObject([{ code: 'model.jsx', setup: expect.objectContaining({ text: expect.stringContaining('setReceiver') }) }]);
      expect(out.log.at(-1)?.type).toBe('answer.complete');
    } else {
      expect(records).toHaveLength(0);
      expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
    }
    if (mode === 'budget') expect(decisions).toContain('budget');
    if (mode === 'offline') expect(decisions).toEqual(['disabled']);
    if (mode === 'declined') expect(decisions).toEqual(['declined']);
    if (mode === 'untrusted') expect(decisions).toEqual(['invalid-edit']);
  },
);

it('独立修复途中先保留后文，同一原文上的新目标先于纠错请求', async () => {
  const out = channel();
  const release = latch();
  const addition = '@@jsx\n<Tooltip label="说明" content="标签"><Icon name="info"/></Tooltip>\n@@end\n';
  vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { ...settings.repair, maxRequests: 3 } });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + incompleteInput;
    yield addition + '@@md\n后文一直可读\n@@end\n';
    release.release();
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    await release.promise;
    const proposal = target.scope?.feedback ? validInput : target.source.startsWith('<Tooltip')
      ? { setup: null, replacement: '<Tooltip label="说明" content="标签"/>' }
      : { ...validInput, replacement: '<Input' };
    return { repairs: [{ id: target.id, ...proposal }] };
  });
  await runAnswer(live, out);
  const calls = vi.mocked(requestRepair).mock.calls.map(call => call[3][0]);
  expect(calls.map(t => t.scope?.feedback ? 'retry' : t.scope?.components[0])).toEqual(['Input', 'Tooltip', 'retry']);
  const records = out.log.filter(m => m.type === 'repair.records').at(-1)!.repairs;
  expect(records).toHaveLength(2);
  expect(records[0].setup).toBeDefined();
  expect(out.log.at(-1)?.type).toBe('answer.complete');
});

it('settles a superseded request even when the remote transport ignores cancellation', async () => {
  const out = channel();
  const gate = latch();
  const ended = latch();
  let obsolete: AbortSignal | undefined;
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target], signal) => {
    obsolete = signal;
    await gate.promise;
    return { repairs: [{ id: target.id, replacement: fixed }], usage: { input_tokens: 99, output_tokens: 10 } };
  });
  vi.mocked(streamModel).mockImplementation(async function* (_req, _sig, _cfg, options) {
    yield prefix + broken;
    yield conflict;
    yield tail;
    options?.onUsage?.({ input_tokens: 40, output_tokens: 20 });
    ended.release();
  });
  const run = runAnswer(live, out);
  try {
    await ended.promise;
    // 主流已完成。此时没有网络或输入待处理，只有一个故意不响应取消的旧请求。
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(out.end).toHaveBeenCalledOnce();
    expect(obsolete?.aborted).toBe(true);
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true, usage: { inputTokens: 40, outputTokens: 20 } });
    expect(out.log.filter(m => m.type === 'repair.decision').map(m => m.reason).sort()).toEqual(['no-safe-edit', 'stale']);
    const receipts = out.log.filter(m => m.type === 'repair.status');
    expect(receipts).toMatchObject([{ status: 'pending' }, { status: 'rejected' }]);
    expect(receipts[1]).not.toHaveProperty('inputTokens');
    const count = out.log.length;
    gate.release();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(out.log).toHaveLength(count);
  } finally {
    gate.release();
    await run;
  }
});

it.each(['empty', 'oversize', 'disconnect', 'unsafe'] as const)('does not loosen terminal checks after a declaration conflict (%s)', async mode => {
  const out = channel();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield mode === 'empty' ? prefix.slice(0, prefix.indexOf('@@jsx')) : prefix;
    yield mode === 'unsafe' ? '@@js\nconst celsius = window.location;\n@@end\n' : conflict;
    if (mode === 'disconnect') out.abort.abort();
    yield mode === 'oversize' ? '文'.repeat(24_000) : tail;
  });
  await runAnswer(live, out);
  expect(requestRepair).not.toHaveBeenCalled();
  if (mode === 'disconnect') {
    expect(out.log.some(m => m.type === 'answer.error' || m.type === 'answer.complete')).toBe(false);
    return;
  }
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', message: mode === 'empty' ? '模型未返回可显示的内容。' : '模型输出未通过编译。' });
  expect(out.log.at(-1)).not.toHaveProperty('partial');
  if (mode === 'oversize') expect(out.log.at(-2)).toMatchObject({ type: 'diagnostic', stage: 'input' });
  if (mode === 'unsafe') expect(out.log.some(m => m.type === 'model.delta' && m.delta === tail)).toBe(false);
});

it.each(['disabled', 'no-safe-edit', 'declined', 'invalid-edit', 'budget'] as const)(
  'emits one bounded decision per location and reason, separate from usage: %s', async reason => {
    const out = channel();
    if (reason === 'disabled') vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: undefined });
    if (reason === 'budget') vi.mocked(readModelConfig).mockResolvedValue({
      ...settings, repair: { ...settings.repair, maxTargets: 1, maxRequests: 1 },
    });
    const field = reason === 'no-safe-edit' ? '温度, ...{}' : '温度, celsius';
    const fragment = '@@js\nconst data = JSON.stringify({' + field + '});\n@@end\n';
    const second = reason === 'budget' ? '@@js\nconst more = {读数};\n@@end\n' : '';
    vi.mocked(streamModel).mockImplementationOnce(async function* () {
      yield prefix + fragment + second;
      yield tail;
      yield '@@md\n后文\n@@end\n';
    });
    vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => ({
      repairs: [{ id: target.id, replacement: reason === 'declined' ? null
        : reason === 'invalid-edit' ? '温度: celsius, celsius' : '温度: celsius' }],
      usage: { input_tokens: 70, output_tokens: 9 },
    }));
    await runAnswer(live, out);
    const decisions = out.log.filter(m => m.type === 'repair.decision');
    const lines = (prefix + fragment + second).split('\n');
    const key = reason === 'budget' ? '读数' : '温度';
    const line = lines.findIndex(s => s.startsWith('const ') && s.includes(key));
    expect(decisions).toEqual([{
      schemaVersion: 1, answerId: live.answerId, type: 'repair.decision', reason,
      ...(reason === 'no-safe-edit' && { blocker: 'boundary' }),
      line: line + 1, column: lines[line].indexOf(key) + 1,
    }]);
    const calls = reason === 'disabled' || reason === 'no-safe-edit' ? 0 : 1;
    expect(requestRepair).toHaveBeenCalledTimes(calls);
    const statuses = out.log.filter(m => m.type === 'repair.status');
    expect(statuses).toHaveLength(2 * calls);
    if (reason === 'declined' || reason === 'invalid-edit') {
      expect(out.log.indexOf(statuses[0])).toBeLessThan(out.log.indexOf(decisions[0]));
      expect(out.log.indexOf(decisions[0])).toBeLessThan(out.log.indexOf(statuses[1]));
      expect(statuses[1]).toMatchObject({ status: 'rejected', inputTokens: 70, outputTokens: 9 });
    }
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
  },
);

it('waits for a deferred read and preserves the recorded position across the final boundary', async () => {
  const out = channel();
  const js = '@@js\nconst data = [20].map(x => ({温度, x}));\n@@end\n';
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield prefix + js;
    expect(requestRepair).not.toHaveBeenCalled();
    yield tail;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) =>
    ({ repairs: [{ id: target.id, replacement: 'celsius' }] }));
  await runAnswer(live, out);
  expect(out.log.filter(m => m.type === 'repair.decision').map(m => m.reason)).toEqual(['waiting']);
  expect(out.log.filter(m => m.type === 'repair.status').map(m => m.status)).toEqual(['pending', 'candidate']);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.complete' });
});

it('rejects a sensitive group before reserving a request and still repairs an independent target', async () => {
  const out = channel();
  vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { ...settings.repair, maxRequests: 1, maxTargets: 1 } });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + '@@js\nconst config = {"Bearer demonstration_123456":1,温度,celsius};\n@@end\n';
    yield broken + view;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [t]) => ({
    repairs: [{ id: t.id, replacement: fixed }],
  }));
  await runAnswer(live, out);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(vi.mocked(requestRepair).mock.calls[0][3]).toMatchObject([{ kind: 'expression' }]);
  expect(out.log.filter(m => m.type === 'repair.decision').map(m => m.reason)).toEqual(['no-safe-edit']);
  expect(out.log.find(m => m.type === 'repair.decision')).toMatchObject({ blocker: 'context' });
  expect(out.log.filter(m => m.type === 'repair.status').map(m => m.status)).toEqual(['pending', 'candidate']);
});

it.each(['early', 'late'] as const)('keeps a valid partial proposal until its view arrives (%s)', async order => {
  const out = channel();
  const gate = latch();
  const sent = latch();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield '@@js\nconst [n,setN]=useState(20); const a={温度}; const b={数量};\n@@end\n';
    await sent.promise;
    if (order === 'early') await new Promise(resolve => setImmediate(resolve));
    yield '@@jsx\n<CopyButton label="复制" text={JSON.stringify(a)}/>\n@@end\n';
    gate.release();
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    sent.release();
    if (order === 'late') await gate.promise;
    return { repairs: targets.map(t => ({ id: t.id, replacement: t.source === '温度' ? 'n' : null })) };
  });
  await runAnswer(live, out);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(out.log.filter(m => m.type === 'repair.status').map(m => m.status)).toEqual(['pending', 'candidate']);
  expect(out.log.filter(m => m.type === 'repair.decision' && m.reason === 'declined')).toHaveLength(1);
  expect(out.log.some(m => m.type === 'repair.decision' && m.reason === 'validation')).toBe(false);
  const program = out.log.filter(m => m.type === 'program.snapshot').at(-1)?.program;
  expect((await renderTestProgram(program))?.children?.[0]?.type).toBe('CopyButton');
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it.each(['upstream', 'timeout', 'disconnect'])('retains a received usage receipt when a pending view cannot arrive (%s)', async cause => {
  const out = channel();
  const received = latch();
  vi.mocked(streamModel).mockImplementation(async function* (_, signal) {
    yield '@@js\nconst [n,setN]=useState(20); const data={温度};\n@@end\n';
    await received.promise;
    await new Promise(resolve => setImmediate(resolve));
    if (cause === 'disconnect') out.abort.abort();
    if (cause === 'timeout' && !signal.aborted) {
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    }
    throw new Error('生成中止');
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    received.release();
    return { repairs: [{ id: target.id, replacement: 'n' }], usage: { input_tokens: 17, output_tokens: 6 } };
  });
  await runAnswer(live, out, cause === 'timeout' ? 200 : 4000);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(out.log.some(m => m.type === 'program.snapshot' || m.type === 'repair.records')).toBe(false);
  const progress = out.log.filter(m => m.type === 'repair.status');
  if (cause === 'disconnect') {
    expect(progress.map(m => m.status)).toEqual(['pending']);
    expect(out.log.at(-1)?.type).toBe('repair.status');
  } else {
    expect(progress).toMatchObject([
      { status: 'pending' }, { status: 'failed', count: 1, inputTokens: 17, outputTokens: 6 },
    ]);
    expect(out.log.at(-1)?.type).toBe('answer.error');
  }
});

it.each(['received', 'in-flight'])('主流中止时独立保留无用量的修复耗时 %s', async phase => {
  const out = channel();
  const started = latch();
  let now = 100;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    vi.mocked(streamModel).mockImplementation(async function* () {
      yield '@@js\nconst [n,setN]=useState(20); const data={温度};\n@@end\n';
      await started.promise;
      await new Promise(resolve => setImmediate(resolve));
      now += 75;
      throw new Error('生成中止');
    });
    vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
      now += 25;
      started.release();
      if (phase === 'in-flight') return new Promise<never>(() => {});
      return { repairs: [{ id: target.id, replacement: 'n' }] };
    });
    await runAnswer(live, out);
    const status = out.log.filter(m => m.type === 'repair.status');
    expect(status).toMatchObject([
      { status: 'pending' }, { status: 'failed', elapsedMs: phase === 'received' ? 25 : 100 },
    ]);
    expect(status[1]).not.toHaveProperty('inputTokens');
    expect(status[1]).not.toHaveProperty('outputTokens');
    expect(out.log.at(-1)?.type).toBe('answer.error');
    expect(out.log.at(-1)).not.toHaveProperty('repairWaitMs');
    expect(out.log.some(m => m.type === 'program.snapshot' || m.type === 'repair.records')).toBe(false);
  } finally {
    clock.mockRestore();
  }
});

it('measures the repair response separately from waiting for its first view', async () => {
  const out = channel();
  const sent = latch();
  let now = 100;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    vi.mocked(streamModel).mockImplementation(async function* () {
      yield '@@js\nconst [n,setN]=useState(20); const a={温度};\n@@end\n';
      await sent.promise;
      await new Promise(resolve => setImmediate(resolve));
      now += 900;
      yield '@@jsx\n<Value value={a.温度}/>\n@@end\n';
    });
    vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
      now += 25;
      sent.release();
      return { repairs: [{ id: target.id, replacement: 'n' }] };
    });
    await runAnswer(live, out);
    expect(out.log.filter(m => m.type === 'repair.status')).toMatchObject([
      { status: 'pending', elapsedMs: 0 }, { status: 'candidate', elapsedMs: 25 },
    ]);
    expect(out.log.at(-1)?.type).toBe('answer.complete');
  } finally {
    clock.mockRestore();
  }
});

it.each(['', ' size="large"'])('provides one independent terminal program when a static candidate fails QuickJS (%s)', async attribute => {
  const out = channel();
  const next = latch();
  const send = out.send;
  out.send = async message => {
    await send(message);
    if (message.type === 'repair.status' && message.status === 'candidate') next.release();
  };
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix;
    yield '@@js\nconst amount = celsius ** ;\n@@end\n@@jsx\n<Value value={amount}/>\n@@end\n';
    await next.promise;
    yield `@@jsx\n<Text${attribute}>后续独立说明</Text>\n@@end\n`;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) =>
    ({ repairs: [{ id: target.id, replacement: 'celsius ** 10000' }] }));
  await runAnswer(live, out, 4000);
  expect(out.log.filter(m => m.type === 'repair.baseline')).toHaveLength(1);
  const frames = out.log.filter(m => m.type === 'program.snapshot');
  const fallback = out.log.at(-2);
  if (fallback?.type !== 'repair.baseline') throw new Error('缺少收尾程序');
  expect(fallback.program.version).toBe(frames.at(-1)!.program.version + 1);
  expect(fallback.program.source).not.toContain('10000');
  if (attribute) {
    const raw = out.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('');
    expect(fallback.repairs).toMatchObject([{ method: 'local' }]);
    const effective = applyRepairRecords(raw, fallback.repairs!);
    expect(effective).not.toContain('size="large"');
    expect(effective).toContain('celsius ** ;');
  } else expect(fallback.repairs).toBeUndefined();
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  try {
    const [first, ...rest] = frames;
    expect((await runtime.apply(first.program)).status).toBe('committed');
    const { nodeId, eventId } = first.program.bindings[0];
    expect((await runtime.dispatch({ type: 'change', nodeId, eventId, value: 35 }, first.program.version)).status)
      .toBe('committed');
    for (const frame of rest) {
      expect((await runtime.apply(frame.program, undefined, { preserveVisible: true })).status).toBe('rejected');
    }
    expect((await runtime.apply(fallback.program, undefined, { preserveVisible: true })).status).toBe('committed');
    expect(runtime.getSnapshot().state.celsius).toBe(35);
    expect(runtime.getSnapshot().tree?.children?.map(n => n.type)).toEqual(['Slider', 'Text']);
    expect(runtime.getSnapshot().tree?.children?.at(-1)?.props).toMatchObject({ content: '后续独立说明' });
  } finally { runtime.dispose(); }
  expect(requestRepair).toHaveBeenCalledOnce();
});

it('continues the same Markdown offset through an asynchronous repair candidate', async () => {
  const out = channel();
  const repair = latch();
  const resume = latch();
  const finish = latch();
  const first = '@@md\n开始\n@@end\n' + prefix + broken + view + '@@md\n已经';
  const last = '\n@@end\n';
  const previews = () => out.log.filter(event => event.type === 'markdown.delta');
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    await repair.promise;
    return { repairs: [{ id: target.id, replacement: fixed }] };
  });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield first;
    await resume.promise;
    yield '继续';
    await finish.promise;
    yield last;
  });

  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(previews()).toMatchObject([{ offset: 0, delta: '已经' }]));
    repair.release();
    await vi.waitFor(() => {
      const candidate = out.log.findIndex(event => event.type === 'repair.status' && event.status === 'candidate');
      expect(candidate).toBeGreaterThan(0);
      expect(out.log.slice(candidate, candidate + 3)).toMatchObject([
        { type: 'repair.status', status: 'candidate' }, { type: 'repair.records' }, { type: 'program.snapshot' },
      ]);
    });
    resume.release();
    await vi.waitFor(() => expect(previews()).toMatchObject([{ offset: 0, delta: '已经' }, { offset: 2, delta: '继续' }]));
    finish.release();
    await run;
    const programs = out.log.filter(event => event.type === 'program.snapshot');
    expect(programs).toHaveLength(3);
    expect((await renderTestProgram(programs.at(-1)?.program))?.children?.at(-1))
      .toMatchObject({ type: 'Markdown', props: { content: '已经继续' } });
    expect(out.log.filter(event => event.type === 'model.delta').map(({ delta }) => delta).join('')).toBe(first + '继续' + last);
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.complete' });
  } finally {
    repair.release();
    resume.release();
    finish.release();
    await run;
  }
});

it.each(['early', 'late'] as const)('runs one concurrent repair with %s result and preserves the latest input', async order => {
  const out = channel();
  const gate = latch();
  const allowTail = latch();
  const statuses = () => out.log.filter(m => m.type === 'repair.status').map(m => m.status);
  const snapshots = () => out.log.filter(m => m.type === 'program.snapshot').map(m => m.program);
  let premature = false;
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    await gate.promise;
    return { repairs: [{ id: targets[0].id, replacement: fixed }], usage: { input_tokens: 67, output_tokens: 12 } };
  });
  vi.mocked(streamModel).mockImplementation(async function* (_request, _signal, _settings, options) {
    yield prefix + broken.slice(0, -6);
    premature = !!vi.mocked(requestRepair).mock.calls.length;
    yield broken.slice(-6);
    yield view;
    await allowTail.promise;
    yield tail;
    options?.onUsage?.({ input_tokens: 140, output_tokens: 45 });
  });
  const run = runAnswer(live, out);
  await vi.waitFor(() => expect(statuses()).toEqual(['pending']));
  expect(premature).toBe(false);
  expect((await renderTestProgram(snapshots().at(-1)))?.children?.map(n => n.type)).toEqual(['Slider']);
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  try {
    const initial = snapshots()[0];
    expect(await runtime.apply(initial)).toMatchObject({ status: 'committed' });
    const { nodeId, eventId } = initial.bindings[0];
    expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 30 }, initial.version))
      .toMatchObject({ status: 'committed' });
    if (order === 'early') {
      gate.release();
      await vi.waitFor(async () =>
        expect((await renderTestProgram(snapshots().at(-1)))?.children?.map(n => n.type)).toEqual(['Slider', 'Value']));
      allowTail.release();
    } else {
      allowTail.release();
      await vi.waitFor(async () =>
        expect((await renderTestProgram(snapshots().at(-1)))?.children?.map(n => n.type)).toEqual(['Slider', 'Text']));
      gate.release();
    }
    await run;
    expect(statuses()).toEqual(['pending', 'candidate']);
    expect(requestRepair).toHaveBeenCalledTimes(1);
    const at = out.log.findIndex(m => m.type === 'repair.status' && m.status === 'candidate');
    expect(out.log.slice(at, at + 3)).toMatchObject([
      { inputTokens: 67, outputTokens: 12 }, { type: 'repair.records' }, { type: 'program.snapshot' },
    ]);
    expect(out.log.at(-1)?.type).toBe('answer.complete');
    expect(out.log.at(-1)).toHaveProperty('usage', { inputTokens: 140, outputTokens: 45 });
    const raw = out.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('');
    expect(raw).toBe(prefix + broken + view + tail);
    const records = out.log.filter(m => m.type === 'repair.records').at(-1)!.repairs;
    expect(records.map(r => r.method)).toEqual(['model', 'local']);
    expect(applyRepairRecords(raw, records)).toContain('size="lg"');
    for (const [i, program] of snapshots().entries()) {
      expect(program.version).toBe(i + 1);
      if (i) expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
    }
    expect(runtime.getSnapshot().tree?.children).toMatchObject([
      { id: nodeId, props: { value: 30 } }, { props: { value: 86 } }, { props: { content: '后续内容' } },
    ]);
  } finally {
    allowTail.release();
    gate.release();
    runtime.dispose();
  }
});

it('does not let newly eligible missing names displace the one request already in flight', async () => {
  const out = channel();
  const gate = latch();
  const missing = ['x', 'y', 'z'].map(v => '@@js\nconst ' + v + ' = celsius + typo;\n@@end\n').join('');
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + missing + broken + view;
    yield tail;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    await gate.promise;
    return { repairs: [{ id: targets[0].id, replacement: fixed }] };
  });
  const run = runAnswer(live, out);
  const latest = () => out.log.filter(m => m.type === 'program.snapshot').at(-1)?.program;
  await vi.waitFor(async () => expect((await renderTestProgram(latest()))?.children?.at(-1)?.type).toBe('Text'));
  gate.release();
  await run;
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect((await renderTestProgram(latest()))?.children?.map(n => n.type))
    .toEqual(['Slider', 'Value', 'Text']);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it('同一动态表达式按原文逐项恢复，完整前不展示半个列表，按实际批次记录用量', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const first = '<Text unknownTitle content={item}/>';
  const second = '<Text unknownNote content={item + "组"}/>';
  const fragment = '@@jsx\n<Box>{["甲"].map(item=><Box key={item}>' + first + second + '</Box>)}</Box>\n@@end\n';
  const replacements = new Map([[first, '<Text content={item}/>'], [second, '<Text content={item + "组"}/>']]);
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix;
    yield fragment;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    expect(target.required).toEqual(['item']);
    expect(target.available).toEqual(['item']);
    const replacement = replacements.get(target.source);
    if (!replacement) throw new Error('请求范围超出单个故障元素');
    return { repairs: [{ id: target.id, replacement, setup: null }], usage: { input_tokens: 17, output_tokens: 4 } };
  });
  await runAnswer(live, out);
  expect(vi.mocked(requestRepair).mock.calls.map(call => call[3].map(t => t.source))).toEqual([[first], [second]]);
  expect(out.log.at(-1)?.type).toBe('answer.complete');
  expect(out.log.filter(m => m.type === 'repair.status')).toMatchObject([
    { status: 'pending' }, { status: 'candidate', inputTokens: 17, outputTokens: 4 },
    { status: 'pending' }, { status: 'candidate', inputTokens: 17, outputTokens: 4 },
  ]);
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  let edits = 0;
  let changed = false;
  try {
    for (const frame of out.log) {
      if (frame.type === 'repair.records') {
        edits = frame.repairs.length;
        if (edits === 2) expect(applyRepairRecords(prefix + fragment, frame.repairs)).toBe(
          prefix + fragment.replace(first, replacements.get(first)!).replace(second, replacements.get(second)!));
      }
      if (frame.type !== 'program.snapshot') continue;
      const { program } = frame;
      expect(await runtime.apply(program, undefined, { preserveVisible: edits > 0 })).toMatchObject({ status: 'committed' });
      if (!changed) {
        const { nodeId, eventId } = program.bindings[0];
        expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 28 }, program.version))
          .toMatchObject({ status: 'committed' });
        changed = true;
      }
      expect(runtime.getSnapshot().state.celsius).toBe(28);
      const list = runtime.getSnapshot().tree?.children?.[1]?.children;
      if (edits < 2) expect(list?.length ?? 0).toBe(0);
      else expect(list).toMatchObject([{ children: [{ props: { content: '甲' } }, { props: { content: '甲组' } }] }]);
    }
    expect(edits).toBe(2);
  } finally { runtime.dispose(); }
});

it('publishes three cumulative batches with original offsets and preserves slider edits while the fourth target stays isolated', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const more = latch();
  const finish = latch();
  const gates = batched.slice(0, 3).map(() => latch());
  const snapshots = () => out.log.filter(m => m.type === 'program.snapshot').map(m => m.program);
  const candidates = () => out.log.filter(m => m.type === 'repair.status' && m.status === 'candidate');
  const runtime = new RuntimeController(live.answerId, await createQuickJSEngine());
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched[0].source;
    await more.promise;
    for (const target of batched.slice(1)) yield target.source;
    yield tail;
    await finish.promise;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets) => {
    const index = vi.mocked(requestRepair).mock.calls.length - 1;
    expect(targets.map(target => target.source)).toEqual([batched[index].expression]);
    await gates[index].promise;
    return { repairs: [{ id: targets[0].id, replacement: batched[index].replacement }] };
  });

  let applied = 0;
  async function applyNewSnapshots() {
    for (const program of snapshots().slice(applied)) {
      expect(program.version).toBe(++applied);
      await expect(runtime.apply(program)).resolves.toEqual({ status: 'committed' });
    }
  }

  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(1));
    await applyNewSnapshots();
    const { nodeId, eventId } = snapshots()[0].bindings[0];
    const change = (value: number) => runtime.dispatch({ type: 'change', nodeId, eventId, value }, applied);
    await expect(change(30)).resolves.toEqual({ status: 'committed' });

    more.release();
    await vi.waitFor(async () =>
      expect((await renderTestProgram(snapshots().at(-1)))?.children?.map(node => node.type)).toEqual(['Slider', 'Text']));
    expect(requestRepair).toHaveBeenCalledTimes(1);
    expect(candidates()).toEqual([]);
    gates[0].release();
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(2));
    await applyNewSnapshots();
    expect(runtime.getSnapshot().outputs).toEqual({ fahrenheit: 86 });
    await expect(change(40)).resolves.toEqual({ status: 'committed' });

    gates[1].release();
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(3));
    gates[2].release();
    await vi.waitFor(() => expect(candidates()).toHaveLength(3));
    expect(out.log.some(message => message.type === 'answer.complete' || message.type === 'answer.error')).toBe(false);
    finish.release();
    await run;

    expect(requestRepair).toHaveBeenCalledTimes(3);
    const requested = vi.mocked(requestRepair).mock.calls.flatMap(call => call[3]);
    expect(new Set(requested.map(target => target.id)).size).toBe(3);
    expect(requested.map(target => target.source)).toEqual(batched.slice(0, 3).map(target => target.expression));
    expect(out.log.filter(message => message.type === 'repair.status').map(({ status, count }) => [status, count]))
      .toEqual([['pending', 1], ['candidate', 1], ['pending', 1], ['candidate', 1], ['pending', 1], ['candidate', 1]]);
    const raw = out.log.filter(message => message.type === 'model.delta').map(message => message.delta).join('');
    expect(raw).toBe(prefix + batched.map(target => target.source).join('') + tail);
    for (const [index, candidate] of candidates().entries()) {
      const at = out.log.indexOf(candidate);
      const [records, snapshot] = out.log.slice(at + 1, at + 3);
      expect(records.type).toBe('repair.records');
      expect(snapshot.type).toBe('program.snapshot');
      if (records.type !== 'repair.records' || snapshot.type !== 'program.snapshot') throw new Error('缺少候选快照');
      expect(records.version).toBe(snapshot.program.version);
      const model = records.repairs.filter(record => record.method === 'model');
      expect(model.map(record => raw.slice(record.start, record.end)))
        .toEqual(batched.slice(0, index + 1).map(target => target.expression));
      expect(model.map(record => record.replacement)).toEqual(batched.slice(0, index + 1).map(target => target.replacement));
      expect(applyRepairRecords(raw, records.repairs)).toBe(prefix + batched.map((target, position) => position <= index
        ? target.source.replace(target.expression, target.replacement) : target.source).join('') + tail.replace('large', 'lg'));
    }
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
    await applyNewSnapshots();
    expect(runtime.getSnapshot()).toMatchObject({
      state: { celsius: 40 }, outputs: { fahrenheit: 104, doubleReading: 85, adjustedReading: 36 },
      tree: { children: [
        { id: nodeId, props: { value: 40, onChange: eventId } },
        { type: 'Value', props: { value: 104, unit: '°F' } },
        { type: 'Value', props: { value: 85, unit: '倍' } },
        { type: 'Value', props: { value: 36, unit: '校正' } },
        { type: 'Text', props: { content: '后续内容' } },
      ] },
    });
  } finally {
    more.release();
    finish.release();
    for (const gate of gates) gate.release();
    runtime.dispose();
    await run;
  }
});

it('allows a fourth independent batch when the configured budget permits it', async () => {
  vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { ...batchSettings.repair, maxRequests: 4 } });
  const out = channel();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.map(item => item.source).join('');
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => ({
    repairs: [{ id: target.id, replacement: batched.find(item => item.expression === target.source)!.replacement }],
  }));
  await runAnswer(live, out);
  expect(requestRepair).toHaveBeenCalledTimes(4);
  expect(out.log.filter(m => m.type === 'repair.records').at(-1)?.repairs).toHaveLength(4);
  expect(out.log.at(-1)?.type).toBe('answer.complete');
});

it('does not request a rejected target again when new content and another target arrive', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const more = latch();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched[0].source;
    await more.promise;
    yield tail;
    yield batched[1].source;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => ({
    repairs: [{ id: target.id, replacement: target.source === batched[1].expression ? batched[1].replacement : null }],
  }));
  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(out.log.some(message => message.type === 'repair.status' && message.status === 'rejected')).toBe(true));
    expect(requestRepair).toHaveBeenCalledOnce();
    more.release();
    await run;
    const requested = vi.mocked(requestRepair).mock.calls.flatMap(call => call[3]);
    expect(requested.map(target => target.source)).toEqual(batched.slice(0, 2).map(target => target.expression));
    expect(new Set(requested.map(target => target.id)).size).toBe(2);
    expect(out.log.filter(message => message.type === 'repair.status').map(({ status }) => status))
      .toEqual(['pending', 'rejected', 'pending', 'candidate']);
    const records = out.log.filter(message => message.type === 'repair.records').at(-1)?.repairs;
    expect(records?.filter(record => record.method === 'model').map(record => record.replacement)).toEqual([batched[1].replacement]);
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
  } finally {
    more.release();
    await run;
  }
});

it('cancels the next batch without publishing its late result or starting a queued target', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  const finish = latch();
  const late = latch();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.slice(0, 3).map(target => target.source).join('');
    await finish.promise;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, [target]) => {
    const batch = batched.find(candidate => candidate.expression === target.source)!;
    if (batch === batched[1]) await late.promise;
    return { repairs: [{ id: target.id, replacement: batch.replacement }] };
  });
  const run = runAnswer(live, out);
  try {
    await vi.waitFor(() => expect(requestRepair).toHaveBeenCalledTimes(2));
    const signal = vi.mocked(requestRepair).mock.calls[1][4];
    expect(signal.aborted).toBe(false);
    out.abort.abort();
    expect(signal.aborted).toBe(true);
    const beforeLateResult = out.log.slice();
    late.release();
    finish.release();
    await run;
    expect(requestRepair).toHaveBeenCalledTimes(2);
    expect(out.log).toEqual(beforeLateResult);
    expect(out.log.filter(message => message.type === 'repair.status').map(({ status }) => status))
      .toEqual(['pending', 'candidate', 'pending']);
    expect(out.log.filter(message => message.type === 'program.snapshot').at(-1)?.program.outputs).toEqual(['fahrenheit']);
    expect(out.end).toHaveBeenCalledOnce();
  } finally {
    late.release();
    finish.release();
    await run;
  }
});

it('halts the remaining batch budget after an upstream request fails', async () => {
  vi.mocked(readModelConfig).mockResolvedValue(batchSettings);
  const out = channel();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.slice(0, 2).map(target => target.source).join('');
    yield tail;
  });
  vi.mocked(requestRepair).mockRejectedValue(new RepairProviderError('upstream'));
  await runAnswer(live, out);
  expect(requestRepair).toHaveBeenCalledOnce();
  expect(out.log.filter(message => message.type === 'repair.status').map(({ status }) => status)).toEqual(['pending', 'failed']);
  const program = out.log.filter(message => message.type === 'program.snapshot').at(-1)?.program;
  expect((await renderTestProgram(program))?.children?.map(node => node.type)).toEqual(['Slider', 'Text']);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it('reports a rejected repair effort for its targets and halts the remaining budget', async () => {
  const request = { ...live, model: 'gpt-5.2', reasoningEffort: 'high' } as const;
  const repair = { ...batchSettings.repair, model: 'gpt-6-luna', reasoningEffort: 'low' } as const;
  vi.mocked(readModelConfig).mockResolvedValue({ ...batchSettings, model: request.model, repair });
  const out = channel();
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + batched.slice(0, 2).map(target => target.source).join('');
    yield tail;
  });
  vi.mocked(requestRepair).mockRejectedValue(new RepairProviderError('unsupportedEffort'));
  await runAnswer(request, out);
  expect(vi.mocked(streamModel).mock.calls[0][0]).toEqual(request);
  expect(requestRepair).toHaveBeenCalledOnce();
  expect(vi.mocked(requestRepair).mock.calls[0][0]).toEqual(repair);
  const status = out.log.filter(message => message.type === 'repair.status');
  const decisions = out.log.filter(message => message.type === 'repair.decision' && message.reason === 'unsupported-effort');
  expect(status).toMatchObject([{ status: 'pending', model: repair.model }, { status: 'rejected' }]);
  expect(decisions).toHaveLength(1);
  expect(out.log.indexOf(decisions[0])).toBeGreaterThan(out.log.indexOf(status[0]));
  expect(out.log.indexOf(decisions[0])).toBeLessThan(out.log.indexOf(status[1]));
  const program = out.log.filter(message => message.type === 'program.snapshot').at(-1)?.program;
  expect((await renderTestProgram(program))?.children?.map(node => node.type)).toEqual(['Slider', 'Text']);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it('cancels an unlimited repair when the main answer expires', async () => {
  const out = channel();
  vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { model: 'offline', maxTargets: 3 } });
  vi.mocked(streamModel).mockImplementation(async function* () { yield prefix + broken + view; });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, ____, signal) => {
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    throw signal.reason;
  });
  await runAnswer(live, out, 100);
  expect(requestRepair).toHaveBeenCalledOnce();
  expect(out.log.some(m => m.type === 'program.snapshot')).toBe(true);
  expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型请求超时。' });
});

it.each(['cancel', 'timeout', 'reject', 'failure', 'off', 'local', 'unsafe'] as const)('fails safely: %s', async mode => {
  const out = channel();
  if (mode === 'off') vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: undefined });
  if (mode === 'timeout') vi.mocked(readModelConfig).mockResolvedValue({ ...settings, repair: { ...settings.repair, timeoutMs: 10 } });
  vi.mocked(streamModel).mockImplementation(async function* () {
    yield prefix + (mode === 'local' ? '' : mode === 'unsafe' ? '@@js\nconst v = window.location;\n@@end\n' : broken + view);
    yield tail;
  });
  vi.mocked(requestRepair).mockImplementation(async (_, __, ___, targets, signal) => {
    if (mode === 'cancel' || mode === 'timeout') {
      if (mode === 'cancel') out.abort.abort();
      if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      signal.throwIfAborted();
    }
    if (mode === 'failure') throw new RepairProviderError('upstream');
    return { repairs: [{ id: targets[0].id, replacement: 'fetch("bad")' }] };
  });
  await runAnswer(live, out);
  expect(out.end).toHaveBeenCalledOnce();
  expect(requestRepair).toHaveBeenCalledTimes(['off', 'local', 'unsafe'].includes(mode) ? 0 : 1);
  expect(out.log.some(m => m.type === 'repair.records' && m.repairs.some(r => r.method === 'model'))).toBe(false);
  if (mode === 'cancel') expect(out.log.at(-1)).toMatchObject({ type: 'repair.status', status: 'pending' });
  else if (mode === 'local') expect(out.log.at(-1)?.type).toBe('answer.complete');
  else if (mode === 'unsafe') expect(out.log.at(-1)?.type).toBe('answer.error');
  else {
    expect(out.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
    if (mode !== 'off') expect(out.log.filter(m => m.type === 'repair.status').at(-1)?.status)
      .toBe(mode === 'failure' ? 'failed' : mode === 'timeout' ? 'timeout' : 'rejected');
  }
});
