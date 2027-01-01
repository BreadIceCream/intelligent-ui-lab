import { SourceCompiler } from '@iui/compiler';
import { applyRepairRecords, modelProtocols, type ModelProtocol, type StreamMessage } from '@iui/protocol';
import { beforeEach, expect, it, vi } from 'vitest';
import { RuntimeController } from '../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../packages/runtime/src/quickjs';
import { renderTestProgram } from '../render-test-program';
import { runAnswer } from './answer';
import { readModelConfig } from './config';
import { encodeExample, type OutputBlock } from './formats';
import { streamModel } from './provider';
import { requestRepair } from './repair/provider';

vi.mock('./config', () => ({ readModelConfig: vi.fn() }));
vi.mock('./provider', async original => ({ ...await original<typeof import('./provider')>(), streamModel: vi.fn() }));
vi.mock('./repair/provider', async original => ({
  ...await original<typeof import('./repair/provider')>(), requestRepair: vi.fn(),
}));

const answerId = 'deferred-case';
const question = '在摘要里显示备注和数量。';
const settings = {
  enabled: true, apiKey: 'offline-only', model: 'offline',
  repair: { model: 'offline-repair', maxTargets: 3, maxRequests: 3 },
} as const;
const setup: OutputBlock[] = [
  { kind: 'js', body: 'const [n,setN]=useState(2); const [notes,setNotes]=useState("说明");' },
  { kind: 'jsx', body: '<Slider label="数量" value={n} onChange={setN}/>' },
];
const blocked: OutputBlock = {
  kind: 'js', body: 'const data = {数量:n,备注};\nconst summary = JSON.stringify(data);',
};
const later: OutputBlock[] = [
  { kind: 'jsx', body: '<Text content={summary}/>' },
  { kind: 'md', body: '结束说明' },
];

function parts(protocol: ModelProtocol) {
  const prefix = (blocks: OutputBlock[]) => {
    const encoded = encodeExample(protocol, blocks);
    return protocol === 'json' ? encoded.slice(0, -2) : encoded + (protocol === 'legacy' ? '\n' : '');
  };
  const ready = prefix(setup);
  const pending = prefix([...setup, blocked]);
  const raw = encodeExample(protocol, [...setup, blocked, ...later]);
  expect(raw.startsWith(pending) && pending.startsWith(ready)).toBe(true);
  return { ready, pending, raw, chunks: [ready, pending.slice(ready.length), raw.slice(pending.length)] };
}

function channel() {
  const connection = new AbortController();
  const log: StreamMessage[] = [];
  const send = async (message: StreamMessage) => { log.push(message); };
  return { connection, log, send, signal: connection.signal, end: vi.fn() };
}

function mockStream(chunks: string[]) {
  vi.mocked(streamModel).mockImplementationOnce(async function* (_, _signal, _settings, options) {
    yield* chunks;
    options?.onUsage?.({ input_tokens: 113, output_tokens: 82 });
  });
}

beforeEach(() => { vi.resetAllMocks(); });

it.each(modelProtocols)('%s keeps the last safe version and records the entire stream without repair', async protocol => {
  const { ready, raw, chunks } = parts(protocol);
  mockStream(chunks);
  const output = channel();
  await runAnswer({ mode: 'live', protocol, answerId, question }, output);
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(raw);
  expect(output.log.at(-1)).toMatchObject({
    type: 'answer.error', partial: true, usage: { inputTokens: 113, outputTokens: 82 },
  });
  const issues = output.log.filter(m => m.type === 'diagnostic');
  expect(issues.map(m => m.message)).toEqual([
    '计算引用了未声明的值，已暂停发布相关内容。', '无法安全隔离可能改写其他计算的代码。',
  ]);
  expect(issues.every(m => m.recoverable)).toBe(true);
  expect(JSON.stringify(issues)).not.toMatch(/data|summary|备注|JSON\.stringify/u);
  const locate = (offset: number) => {
    const lines = raw.slice(0, offset).split('\n');
    return { line: lines.length, column: lines.at(-1)!.length + 1 };
  };
  expect(issues[0]).toMatchObject(locate(raw.indexOf('备注')));
  expect(issues[1]).toMatchObject(locate(raw.indexOf('JSON.stringify')));
  const previous = new SourceCompiler(answerId, { recover: true, protocol }).append(ready);
  const published = output.log.filter(event => event.type === 'program.snapshot');
  expect(published.at(-1)?.program).toEqual(previous.snapshot);
  expect(requestRepair).not.toHaveBeenCalled();
});

it('does not turn policy failures following a blocked script into recoverable errors', async () => {
  const { pending } = parts('cfg');
  const unsafe = '@@js\nconst illicit=fetch("forbidden");\n@@end\n';
  mockStream([pending, unsafe, '@@md\nshould-not-arrive\n@@end\n']);
  const output = channel();
  await runAnswer({ mode: 'live', protocol: 'cfg', answerId, question }, output);
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(pending + unsafe);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', message: '模型输出未通过编译。' });
  expect(output.log.at(-1)).not.toHaveProperty('partial');
  expect(output.log.filter(m => m.type === 'diagnostic').at(-1)).not.toHaveProperty('recoverable');
  expect(requestRepair).not.toHaveBeenCalled();
});

it.each(modelProtocols)('%s merges the constrained repair onto the latest raw source and keeps user state', async protocol => {
  const { raw, chunks } = parts(protocol);
  const output = channel();
  vi.mocked(readModelConfig).mockResolvedValue(settings);
  vi.mocked(requestRepair).mockImplementation(async (_config, _secret, _question, targets) => {
    const [target] = targets;
    return { repairs: [{ id: target.id, replacement: 'notes' }], usage: { input_tokens: 71, output_tokens: 21 } };
  });
  mockStream(chunks);
  await runAnswer({ mode: 'live', protocol, answerId, question }, output);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  const [, , sent, targets] = vi.mocked(requestRepair).mock.calls[0];
  expect(sent).toBe(question);
  expect(targets).toMatchObject([{ kind: 'reference', available: ['n', 'notes'], required: [] }]);
  expect(JSON.stringify(targets)).not.toMatch(/setNotes|JSON\.stringify|说明|useState/u);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.complete', usage: { inputTokens: 113, outputTokens: 82 } });
  expect(output.log.filter(m => m.type === 'repair.status')).toMatchObject([
    { status: 'pending' }, { status: 'candidate', inputTokens: 71, outputTokens: 21 },
  ]);
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(raw);
  const records = output.log.filter(m => m.type === 'repair.records').at(-1)!.repairs;
  expect(records).toMatchObject([{ method: 'model', code: 'model.reference' }]);
  expect(applyRepairRecords(raw, records)).toBe(raw.replace('备注}', '备注: notes}'));
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    let first;
    for (const message of output.log) {
      if (message.type !== 'program.snapshot') continue;
      const { program } = message;
      expect(await runtime.apply(program)).toMatchObject({ status: 'committed' });
      if (!first && program.bindings.length) {
        first = program.bindings[0];
        const { nodeId, eventId } = first;
        expect(await runtime.dispatch({ type: 'change', nodeId, eventId, value: 7 }, program.version))
          .toEqual({ status: 'committed' });
      }
    }
    expect(runtime.getSnapshot().tree?.children).toMatchObject([
      { type: 'Slider', id: first!.nodeId, props: { value: 7 } },
      { type: 'Text', props: { content: '{"数量":7,"备注":"说明"}' } },
      { type: 'Markdown', props: { content: expect.stringContaining('结束说明') } },
    ]);
  } finally { runtime.dispose(); }
});

it.each([null, 'notes + n'])('a declined or invalid suggestion (%s) does not authorize new code or a retry', async replacement => {
  const { raw, chunks } = parts('cfg');
  vi.mocked(readModelConfig).mockResolvedValue(settings);
  vi.mocked(requestRepair).mockImplementation(async (_config, _secret, _question, [target]) => ({
    repairs: [{ id: target.id, replacement }],
  }));
  const output = channel();
  mockStream(chunks);
  await runAnswer({ mode: 'live', protocol: 'cfg', answerId, question }, output);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(output.log.filter(m => m.type === 'repair.status').map(m => m.status)).toEqual(['pending', 'rejected']);
  expect(output.log.some(m => m.type === 'repair.records')).toBe(false);
  expect(output.log.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(raw);
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});

it('receives later fragments during an in-flight repair and ignores its response on cancellation', async () => {
  const { chunks, raw } = parts('cfg');
  const output = channel();
  let resolveRepair!: (value: string) => void;
  const waiting = new Promise<string>(resolve => { resolveRepair = resolve; });
  let started = false;
  vi.mocked(readModelConfig).mockResolvedValue(settings);
  vi.mocked(requestRepair).mockImplementation(async (_config, _secret, _question, [target]) => {
    started = true;
    return { repairs: [{ id: target.id, replacement: await waiting }] };
  });
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield* chunks;
    output.connection.abort();
    resolveRepair('notes');
  });
  await runAnswer({ mode: 'live', protocol: 'cfg', answerId, question }, output);
  expect(started).toBe(true);
  const writes = output.log.filter(m => m.type === 'model.delta' || m.type === 'repair.status');
  expect(writes.map(m => m.type)).toEqual(['model.delta', 'model.delta', 'repair.status', 'model.delta']);
  expect(writes.filter(m => m.type === 'model.delta').map(m => m.delta).join('')).toBe(raw);
  expect(output.log.some(m => m.type === 'repair.records' || m.type === 'answer.complete')).toBe(false);
  expect(output.log.filter(m => m.type === 'program.snapshot')).toHaveLength(1);
  expect(output.end).toHaveBeenCalledOnce();
});

it('keeps declarations received while suspended, including two interdependent repair targets', async () => {
  const first = encodeExample('cfg', [
    { kind: 'md', body: '摘要' },
    { kind: 'js', body: 'const [n,setN]=useState(2);' },
    { kind: 'jsx', body: '<Slider label="数量" value={n} onChange={setN}/>' },
  ]);
  const middle = encodeExample('cfg', [{
    kind: 'js', body: [
      'const [notes,setNotes]=useState("首稿");',
      'const a={备注}; const b={数量};',
      'const text=JSON.stringify([a,b]);',
    ].join('\n'),
  }]);
  const last = encodeExample('cfg', [
    { kind: 'js', body: 'const [show,setShow]=useState(false);' },
    { kind: 'jsx', body: '<Checkbox label="预览" checked={show} onChange={setShow}/>' },
    { kind: 'jsx', body: '<Text content={text}/>' },
  ]);
  let release!: () => void;
  const untilTail = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(readModelConfig).mockResolvedValue(settings);
  vi.mocked(requestRepair).mockImplementation(async (_config, _secret, _question, targets) => {
    await untilTail;
    return { repairs: targets.map(t => ({ id: t.id, replacement: t.source === '备注' ? 'notes' : 'n' })) };
  });
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield first;
    yield middle;
    yield last;
    release();
  });
  const output = channel();
  await runAnswer({ mode: 'live', protocol: 'cfg', answerId, question }, output);
  expect(requestRepair).toHaveBeenCalledTimes(1);
  expect(output.log.filter(m => m.type === 'repair.status')).toMatchObject([
    { status: 'pending', count: 2 }, { status: 'candidate', count: 2 },
  ]);
  expect(output.log.at(-1)?.type).toBe('answer.complete');
  const record = output.log.filter(m => m.type === 'repair.records').at(-1)!;
  expect(applyRepairRecords(first + middle + last, record.repairs)).toBe(
    first + middle.replace('{备注}', '{备注: notes}').replace('{数量}', '{数量: n}') + last,
  );
  const current = output.log.filter(m => m.type === 'program.snapshot').at(-1)!.program;
  expect(current.states).toEqual({ n: 2, notes: '首稿', show: false });
  expect((await renderTestProgram(current)).children?.map(c => c.type)).toEqual(['Markdown', 'Slider', 'Checkbox', 'Text']);
});

it('sends a candidate and its matching version together even if new JSX was invalid while held', async () => {
  const first = parts('cfg');
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(readModelConfig).mockResolvedValue(settings);
  vi.mocked(requestRepair).mockImplementation(async (_config, _secret, _question, [target]) => {
    await wait;
    return { repairs: [{ id: target.id, replacement: 'notes' }] };
  });
  vi.mocked(streamModel).mockImplementationOnce(async function* () {
    yield* first.chunks;
    yield '@@jsx\n<NotRegistered/><Text>仍可显示</Text>\n@@end\n';
    release();
  });
  const output = channel();
  await runAnswer({ mode: 'live', protocol: 'cfg', answerId, question }, output);
  const i = output.log.findIndex(m => m.type === 'repair.status' && m.status === 'candidate');
  expect(i).toBeGreaterThan(0);
  expect(output.log.slice(i + 1, i + 3).map(m => m.type)).toEqual(['repair.records', 'program.snapshot']);
  expect(output.log).toContainEqual(expect.objectContaining({
    type: 'diagnostic', recoverable: true, message: '组件名称未注册。',
  }));
  expect(output.log.at(-1)).toMatchObject({ type: 'answer.error', partial: true });
});
