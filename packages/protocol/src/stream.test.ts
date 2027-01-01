import { expect, it } from 'vitest';
import { applyRepairRecords, isOptionRepairInput, optionRepairProblem, type RepairRecord, Utf8ByteCounter, utf8ByteLength } from './stream';
import { temperatureReplay } from '../../../fixtures/runtime';
import { componentTypes } from './types';
import { ComponentLookups, parseLookupComponents } from './stream';
import { isAnswerId, maxModelSourceBytes, modelScenarios, parseModelRequest, parseReplayRequest, parseStreamMessage, replayModes, replayScenarios } from './stream';

it('严格限定独立单选关联的公开标识与标签范围', () => {
  const input = { id: 'option-4-8', kind: 'option' as const, source: 'cost', available: ['完成情况', '开支 💵'],
    required: [], problem: optionRepairProblem };
  expect(isOptionRepairInput(input)).toBe(true);
  for (const available of [[], ['唯一'], ['重复', '重复'], ['A', 'cost'], ['A', ' '], ['A', 'B\nC'], ['A', '<B>'],
    ['A', 'B'.repeat(65)], Array(2), Array.from({ length: 17 }, (_, i) => String(i))]) {
    expect(isOptionRepairInput({ ...input, available })).toBe(false);
  }
  for (const source of ['1', 'A B', 'a'.repeat(33), 'x.y', 'x()']) {
    expect(isOptionRepairInput({ ...input, source })).toBe(false);
  }
  expect(isOptionRepairInput({ ...input, context: { before: 'unused' } })).toBe(false);
  expect(isOptionRepairInput({ ...input, required: ['cost'] })).toBe(false);
  expect(isOptionRepairInput({ ...input, problem: 'arbitrary' })).toBe(false);
});

it('keeps exact UTF-8 prefix sizes across empty, malformed and split surrogate boundaries', () => {
  const encoder = new TextEncoder();
  for (const input of ['中😀\n👋x', '\ud800\ud800\udc00\udc00', '字'.repeat(768), '📦'.repeat(4096)]) {
    expect(utf8ByteLength(input)).toBe(encoder.encode(input).length);
    for (let width = 1; width <= 5; width++) {
      const count = new Utf8ByteCounter();
      for (let i = 0; i < input.length; i += width) {
        const n = count.append(input.slice(i, i + width));
        if (i < 10 || i + width >= input.length) {
          expect(n).toBe(encoder.encode(input.slice(0, i + width)).length);
          expect(count.append('')).toBe(n);
        }
      }
    }
  }
  const count = new Utf8ByteCounter();
  expect(count.append('a'.repeat(maxModelSourceBytes - 4) + '\ud83d')).toBe(maxModelSourceBytes - 1);
  expect(count.append('\udce6')).toBe(maxModelSourceBytes);
  expect(count.append('b')).toBe(maxModelSourceBytes + 1);
});

it('requires an explicit model source and rejects credentials and routing overrides', () => {
  const missing = { answerId: 'one', question: '问题', mode: 'live' };
  expect(parseModelRequest(missing)).toBeNull();
  expect(parseModelRequest({ ...missing, mode: 'mock', scenario: 'cart' })).toBeNull();
  const request = { ...missing, protocol: 'cfg' };
  expect(parseModelRequest(request)).toEqual(request);
  for (const protocol of ['cfg', 'legacy', 'json']) {
    for (const body of [{ ...request, protocol }, { ...request, protocol, mode: 'mock', scenario: 'cart' }]) {
      expect(parseModelRequest(body)).toEqual(body);
      expect(parseModelRequest({ ...body, grammar: 'custom' })).toBeNull();
    }
  }
  for (const protocol of [null, undefined, 'xml', {}]) {
    expect(parseModelRequest({ ...request, protocol })).toBeNull();
  }
  expect(parseModelRequest({ ...request, model: 'client' })).toEqual({ ...request, model: 'client' });
  for (const scenario of modelScenarios) {
    const mock = { ...request, mode: 'mock', scenario };
    expect(parseModelRequest({ ...mock, question: '  问题  ' })).toEqual(mock);
    expect(parseModelRequest({ ...mock, apiKey: 'client' })).toBeNull();
    expect(parseModelRequest({ ...mock, model: 'client' })).toBeNull();
  }
  for (const extra of [{ mode: 'mock' }, { mode: 'mock', scenario: 'bad' }, { question: ' ' },
    { question: '中'.repeat(501) }, { question: 1 }, { answerId: 'a/b' }, { mode: undefined },
    { scenario: 'prose' }, { baseURL: 'test' }, { model: '../client' }, { model: '' }, { apiKey: 'client' }]) {
    expect(parseModelRequest({ ...request, ...extra })).toBeNull();
  }
});

const base = { schemaVersion: 1, answerId: 'temperature' };
const parse = (value: unknown) => parseStreamMessage(value, base.answerId);

it('只接受有界的正文增量，按 UTF-16 偏移拼接，不能带入程序、原文标志或半个字符', () => {
  const item = { ...base, type: 'markdown.delta', offset: 2, delta: '新段落 🙌' };
  expect(parse(item)).toEqual(item);
  expect(parse({ ...item, offset: 0, delta: ' ' })).toMatchObject({ delta: ' ' });
  for (const extra of [
    { answerId: 'other' }, { offset: -1 }, { offset: 0.5 }, { offset: '2' }, { offset: 65536 },
    { delta: '' }, { delta: '文'.repeat(22000) }, { delta: '\ud83d' }, { delta: '\ude00' },
    { program: {} }, { kind: 'js' }, { raw: 'payload' },
  ]) expect(parse({ ...item, ...extra })).toBeNull();
  expect(modelScenarios).toContain('agent');
});

it('checks ordered repair spans, limits, exact fields and non-accessor arrays', () => {
  const edit: RepairRecord = {
    method: 'local', start: 2, end: 4, line: 1, column: 3, code: '类型转换', replacement: 'lg',
  };
  const message = { ...base, type: 'repair.records', version: 1, repairs: [edit] };
  expect(parse(message)).toEqual(message);
  expect(applyRepairRecords('😀xx 后文', [edit])).toBe('😀lg 后文');
  expect(() => applyRepairRecords('abc', [edit])).toThrow();
  expect(() => applyRepairRecords('😀xx', [{ ...edit, line: 2 }])).toThrow();
  expect(() => applyRepairRecords('😀xx', [{ ...edit, start: 1, column: 2 }])).toThrow();
  expect(applyRepairRecords('\r\nxx', [{ ...edit, line: 2, column: 1 }])).toBe('\r\nlg');
  expect(parse({ ...message, version: 0 })).toBeNull();
  const unsafe = Object.defineProperty([], 0, { get() { throw Error('getter ran'); } });
  for (const repairs of [[edit, edit], new Array(2), unsafe, [{ ...edit, start: -1 }],
    [{ ...edit, replacement: 'a'.repeat(16385) }], [{ ...edit, token: 'unexpected' }]]) {
    expect(parse({ ...message, repairs })).toBeNull();
  }
});

it('keeps repair decisions bounded and free of arbitrary diagnostic payloads', () => {
  const message = { ...base, type: 'repair.decision', reason: 'declined', line: 2, column: 17 };
  expect(parse(message)).toEqual(message);
  for (const invalid of [
    { reason: 'arbitrary' }, { source: 'private' }, { replacement: 'value' }, { line: 0 },
    { column: -1 }, { line: 1.2 }, { column: maxModelSourceBytes + 1 }, { answerId: 'other' },
    { inputTokens: 20 }, { count: 1 },
  ]) expect(parse({ ...message, ...invalid })).toBeNull();
});

it('retains a bounded reason for unavailable repair scope and accepts historical decisions', () => {
  const message = { ...base, type: 'repair.decision', reason: 'no-safe-edit', line: 2, column: 17 };
  expect(parse(message)).toEqual(message);
  for (const blocker of ['boundary', 'authority', 'effects', 'context', 'limit']) {
    expect(parse({ ...message, blocker })).toEqual({ ...message, blocker });
  }

  for (const blocker of ['private', '', { source: 'private' }, null, undefined]) {
    expect(parse({ ...message, blocker })).toBeNull();
  }
  for (const reason of ['waiting', 'disabled', 'unavailable', 'budget', 'declined', 'invalid-edit', 'stale', 'validation']) {
    expect(parse({ ...message, reason })).toEqual({ ...message, reason });
    expect(parse({ ...message, reason, blocker: 'authority' })).toBeNull();
  }
  expect(parse({ ...message, blocker: 'context', source: 'private' })).toBeNull();
});

it('工具参数和回放只接受已登记且不重复的组件名，不读取访问器', () => {
  const source = [...componentTypes].reverse();
  expect(parseLookupComponents(source)).toEqual(source);
  const message = { ...base, type: 'model.lookup', components: source, elapsedMs: 0 };
  const event = parse(message);
  expect(event).toEqual(message);
  expect(event).not.toBe(message);
  if (event?.type !== 'model.lookup') throw new Error('查阅回执缺失');
  expect(event.components).not.toBe(source);
  for (const invalid of [
    undefined, 'Row', [], [null], ['unknown'], ['__proto__'], ['Text', 'Text'], [' Card'], Array(1),
    [...source, 'Box'], Object.assign(['Row'], { secret: true }),
    Object.defineProperty(['Card'], '0', { get() { throw new Error('getter ran'); } }),
    Object.defineProperty(['Card'], '0', { enumerable: false }),
  ]) {
    expect(parseLookupComponents(invalid)).toBeUndefined();
    expect(parse({ ...message, components: invalid })).toBeNull();
  }
});

it('连续单项查阅只按实际内容推进，覆盖所有登记名后才收起工具', () => {
  const lookup = new ComponentLookups();
  for (const [index, name] of componentTypes.entries()) {
    expect(lookup.available).toBe(true);
    expect(lookup.add([name])).toBe(true);
    expect(lookup.known.size).toBe(index + 1);
  }
  expect(lookup.available).toBe(false);
  expect(lookup.add(['Slider'])).toBe(false);
});

it('只读进度按题独立，部分重叠仍可新增，全重复保留本次回执并停止继续查阅', () => {
  const lookup = new ComponentLookups();
  expect(lookup.add(['Unknown', 'Slider'])).toBe(false);
  expect(lookup.known.size).toBe(0);
  expect(lookup.add(['Slider', 'Text'])).toBe(true);
  expect(lookup.add(['Text', 'Value'])).toBe(true);
  expect(lookup.add(['Value', 'Icon'])).toBe(true);
  expect(lookup.available).toBe(true);
  expect(lookup.add(['Slider', 'Icon'])).toBe(true);
  expect(lookup.available).toBe(false);
  expect(lookup.add(['Card'])).toBe(false);
  expect([...lookup.known]).toEqual(['Slider', 'Text', 'Value', 'Icon']);
  expect(new ComponentLookups().known.size).toBe(0);
});

it('查阅开始信号不含未确认的名称、参数、计时或回执', () => {
  const start = { ...base, type: 'model.lookup.start' };
  expect(parse(start)).toEqual(start);
  for (const field of ['components', 'elapsedMs', 'usage', 'name', 'arguments', 'call_id', 'targets']) {
    expect(parse({ ...start, [field]: 'not-verified' })).toBeNull();
  }
});

it('组件查阅只携带公开字段，已知的零用量与缺失用量明确区分', () => {
  const message = { ...base, type: 'model.lookup', components: ['Row', 'Value'], elapsedMs: 12 };
  const usage = { inputTokens: 0, outputTokens: 9 };
  expect(parse(message)).toEqual(message);
  expect(parse({ ...message, usage })).toEqual({ ...message, usage });
  for (const elapsedMs of [-1, 0.1, NaN, '5', Number.MAX_SAFE_INTEGER + 1, undefined]) {
    expect(parse({ ...message, elapsedMs })).toBeNull();
  }
  for (const bad of [undefined, null, { outputTokens: 1 }, { ...usage, inputTokens: -1 }, { ...usage, costs: 0 }]) {
    expect(parse({ ...message, usage: bad })).toBeNull();
  }
  for (const key of ['question', 'call_id', 'arguments', 'encrypted_content', 'model', 'result']) {
    expect(parse({ ...message, [key]: 'private' })).toBeNull();
  }
});

it('limits model repair status to a bounded count, duration and aggregate usage', () => {
  const message = { ...base, type: 'repair.status', status: 'pending', count: 3, elapsedMs: 0 };
  expect(parse(message)).toEqual(message);
  for (const status of ['pending', 'candidate', 'failed', 'timeout', 'rejected']) {
    const result = { ...message, status, count: 1, elapsedMs: 480, inputTokens: 0, outputTokens: 5 };
    expect(parse(result)).toEqual(result);
  }
  expect(parse({ ...message, inputTokens: 3 })).toEqual({ ...message, inputTokens: 3 });
  expect(parse({ ...message, outputTokens: 2 })).toEqual({ ...message, outputTokens: 2 });
  for (const invalid of [
    { status: 'applied' }, { count: 4 }, { count: 0 }, { count: 1.5 }, { count: '1' },
    { elapsedMs: -1 }, { elapsedMs: 0.5 }, { elapsedMs: null }, { elapsedMs: Number.MAX_SAFE_INTEGER + 1 },
    { inputTokens: -1 }, { inputTokens: undefined }, { outputTokens: NaN }, { outputTokens: Infinity },
    { error: 'provider-specific text' }, { get outputTokens() { throw new Error('getter ran'); } },
  ]) {
    expect(parse(Object.defineProperties({ ...message }, Object.getOwnPropertyDescriptors(invalid)))).toBeNull();
  }
});
const program = temperatureReplay[1];

it('validates an isolated terminal baseline as a program belonging to this answer', () => {
  const frame = { ...base, type: 'repair.baseline', program };
  const normalized = parse({ ...base, type: 'program.snapshot', program });
  expect(normalized).toMatchObject({ type: 'program.snapshot', program });
  expect(parse(frame)).toEqual({ ...normalized, type: 'repair.baseline' });
  const edit = { method: 'local', code: 'optional', start: 1, end: 2, line: 1, column: 2, replacement: '' };
  expect(parse({ ...frame, repairs: [edit] })).toEqual({ ...normalized, type: 'repair.baseline', repairs: [edit] });
  expect(parse({ ...frame, type: 'program.snapshot', repairs: [edit] })).toBeNull();
  for (const repairs of [[], [edit, edit], [{ ...edit, method: 'model' }], [{ ...edit, extra: 1 }], undefined]) {
    expect(parse({ ...frame, repairs })).toBeNull();
  }
  expect(parse({ ...frame, program: { ...program, answerId: 'other' } })).toBeNull();
  expect(parse({ ...frame, program: { ...program, version: 0 } })).toBeNull();
});

it('accepts the finite replay matrix and rejects arbitrary source', () => {
  for (const scenario of replayScenarios) for (const mode of replayModes) {
    const request = { answerId: 'sample_12-34', mode, scenario };
    expect(parseReplayRequest(request)).toEqual(request);
    for (const extra of [{ scenario: 'unknown' }, { mode: 'all' }, { source: 'hi' }, { answerId: '' }]) {
      expect(parseReplayRequest({ ...request, ...extra })).toBeNull();
    }
  }
  for (const id of [1, null, 'a/b', 'a\n', 'x'.repeat(65)]) expect(isAnswerId(id)).toBe(false);
});

it.each([
  { type: 'answer.start' }, { type: 'answer.paused' }, { type: 'answer.complete' },
  { type: 'model.delta', delta: '  \r\n标题 📖\n' },
  { type: 'program.snapshot', program }, { type: 'answer.error', message: '中断' },
  { type: 'diagnostic', stage: 'compile', line: 1, message: '未知组件' },
])('validates $type and its envelope', payload => {
  const message = { ...base, ...payload };
  const parsed = parse(message);
  expect(parsed).toMatchObject(message);
  if (parsed?.type === 'program.snapshot') {
    expect(parsed.program.sites).toContainEqual({ id: 'n2', type: 'Slider', fields: ['value'], read: 's1' });
    expect(parsed.program).not.toHaveProperty('root');
  }
  expect(parse({ ...message, schemaVersion: 2 })).toBeNull();
  expect(parse({ ...message, answerId: 'another' })).toBeNull();
  expect(parse({ ...message, extra: 1 })).toBeNull();
});

it('preserves model deltas as text and enforces the per-message UTF-8 limit', () => {
  const message = { ...base, type: 'model.delta' };
  const ideographs = '中'.repeat(Math.floor(maxModelSourceBytes / 3));
  for (const delta of [' \r\n\t', ideographs + 'a', '🙂'.repeat(maxModelSourceBytes / 4)]) {
    expect(parse({ ...message, delta })).toEqual({ ...message, delta });
  }
  for (const delta of ['', undefined, null, { text: 'raw' }, ideographs + '中', ' '.repeat(maxModelSourceBytes + 1)]) {
    expect(parse({ ...message, delta })).toBeNull();
  }
  expect(parse({ ...message, get delta() { throw Error('getter'); } })).toBeNull();
});

it('validates inner ownership and complete program before routing', () => {
  for (const invalid of [{ ...program, answerId: 'another' }, { ...program, version: 0 },
    { ...program, bindings: [] }, { ...program, schemaVersion: 1 }, null]) {
    expect(parse({ ...base, type: 'program.snapshot', program: invalid })).toBeNull();
  }
});

it('rejects malformed diagnostics, accessors and unrecognized messages', () => {
  const diagnostic = { type: 'diagnostic', stage: 'compile', line: 1, message: '错误' };
  for (const extra of [{ stage: null }, { line: 0 }, { line: 1.2 }, { message: ' ' }, { message: 'x'.repeat(1025) }]) {
    expect(parse({ ...base, ...diagnostic, ...extra })).toBeNull();
  }
  expect(parse({ ...base, get type() { throw Error('getter'); } })).toBeNull();
  expect(parse({ ...base, type: 'eval' })).toBeNull();
  expect(parse([])).toBeNull();
});

it('validates optional diagnostic locations and terminal flags without requiring them on older messages', () => {
  const diagnostic = { ...base, type: 'diagnostic', stage: 'compile', line: 1, message: '未知组件' };
  const error = { ...base, type: 'answer.error', message: '中断' };
  for (const extra of [{}, { column: 3 }, { recoverable: false }, { column: 2, recoverable: true }]) {
    expect(parse({ ...diagnostic, ...extra })).toEqual({ ...diagnostic, ...extra });
  }
  for (const column of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2', null, undefined]) {
    expect(parse({ ...diagnostic, column })).toBeNull();
  }
  for (const value of [1, 'true', null, undefined]) {
    expect(parse({ ...diagnostic, recoverable: value })).toBeNull();
    expect(parse({ ...error, partial: value })).toBeNull();
  }
  for (const partial of [true, false]) expect(parse({ ...error, partial })).toEqual({ ...error, partial });
  expect(parse({ ...diagnostic, partial: true })).toBeNull();
  expect(parse({ ...error, recoverable: true })).toBeNull();
  expect(parse({ ...base, type: 'answer.complete', partial: true })).toBeNull();
});

it.each([
  { type: 'answer.complete' },
  { type: 'answer.error', message: '中断' },
  { type: 'answer.error', message: '部分组件无法显示。', partial: true },
])('allows only complete main request usage on $type', payload => {
  const message = { ...base, ...payload };
  expect(parse(message)).toEqual(message);
  const usage = { inputTokens: 0, outputTokens: Number.MAX_SAFE_INTEGER };
  expect(parse({ ...message, usage })).toEqual({ ...message, usage });
  for (const invalid of [
    undefined, null, [], { inputTokens: 0 }, { outputTokens: 0 }, { ...usage, totalTokens: 1 },
    { ...usage, inputTokens: -1 }, { ...usage, inputTokens: 0.5 }, { ...usage, inputTokens: '0' },
    { ...usage, outputTokens: Number.MAX_SAFE_INTEGER + 1 }, { ...usage, outputTokens: Infinity },
    { ...usage, get outputTokens() { throw new Error('getter ran'); } },
  ]) {
    expect(parse({ ...message, usage: invalid })).toBeNull();
  }
  expect(parse({ ...message, ...usage })).toBeNull();
  expect(parse({ ...base, type: 'answer.start', usage })).toBeNull();
});

it('关联声明和目标按原文坐标一起重建，不能分割代理对或覆盖其他修复', () => {
  const source = '😀xx\r\n<View/>';
  const edit: RepairRecord = {
    method: 'model', code: 'model.jsx', start: 6, end: 13, line: 2, column: 1,
    replacement: '<Input/>', setup: { at: 6, text: 'setup\n' },
  };
  const earlier: RepairRecord = { method: 'local', code: 'example', start: 2, end: 4, line: 1, column: 3, replacement: 'y' };
  const msg = { ...base, type: 'repair.records', version: 1, repairs: [earlier, edit] };
  expect(parseStreamMessage(msg, base.answerId)).toEqual(msg);
  expect(applyRepairRecords(source, msg.repairs)).toBe('😀y\r\nsetup\n<Input/>');
  const withSetup = (at: number) => ({ ...edit, setup: { at, text: 'new' } });
  for (const bad of [withSetup(-1), withSetup(7), withSetup(3), { ...edit, method: 'local' },
    { ...edit, code: 'model.reference' }, { ...edit, setup: { at: 0, text: '' } },
    { ...edit, setup: { at: 0, text: 'new', extra: true } }]) {
    expect(parseStreamMessage({ ...msg, repairs: [earlier, bad] }, base.answerId)).toBeNull();
  }
  expect(() => applyRepairRecords(source, [withSetup(1)])).toThrow();
  expect(() => applyRepairRecords(source, [withSetup(5)])).toThrow();
  expect(applyRepairRecords(source, [earlier, withSetup(0)])).toBe('new😀y\r\n<Input/>');
});

it('等待耗时只允许出现在终态，实际修复模型只允许出现在起始回执', () => {
  const pending = { ...base, type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 };
  const start = { ...pending, model: 'model-public' };
  expect(parse(start)).toEqual(start);
  expect(parse({ ...start, status: 'candidate' })).toBeNull();
  for (const model of [undefined, null, '', 'sk-do-not-send', '包含空格 ', 'a'.repeat(129)]) {
    expect(parse({ ...pending, model })).toBeNull();
  }
  expect(parse({ ...pending, repairWaitMs: 1 })).toBeNull();
  for (const terminal of [{ ...base, type: 'answer.complete' }, { ...base, type: 'answer.error', message: '停止' }]) {
    for (const repairWaitMs of [0, 255]) expect(parse({ ...terminal, repairWaitMs })).toEqual({ ...terminal, repairWaitMs });
    for (const repairWaitMs of [null, '0', -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parse({ ...terminal, repairWaitMs })).toBeNull();
    }
  }
});
