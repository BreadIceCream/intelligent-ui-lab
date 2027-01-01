// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExperimentInspector } from './ExperimentInspector';
import { serializeReplay, serializeSummary } from './journal';
import { parseExperiment } from './replay';
import { experimentFormat, type ExperimentRecord, type ExperimentStep, type OperationResult, type RecordedStreamMessage } from './types';

const base = { schemaVersion: 1, answerId: 'inspector-test' } as const;
const raw = '<span id="private-generated">私有模型原文</span>';
const input = '私有用户输入';
const privateDiagnostic = 'internal stack trace';

function stream(atMs: number, message: Omit<RecordedStreamMessage, keyof typeof base> & Record<string, unknown>, result?: OperationResult): ExperimentStep {
  return { kind: 'stream', atMs, message: { ...base, ...message } as RecordedStreamMessage, result };
}

const commit = {
  status: 'committed', durationMs: 8, stateRevision: 1, eventCount: 0,
  changes: { note: '' }, removed: [], visualRecoveryCount: 0, visualRecoveries: [],
} satisfies OperationResult;

const steps: ExperimentStep[] = [
  stream(0, { type: 'answer.start' }),
  stream(2, { type: 'model.delta', delta: raw }),
  stream(10, { type: 'program.snapshot', program: {
    ...base, schemaVersion: 2, version: 1, states: { note: '' }, outputs: [], collections: {}, regions: [],
    source: 'return { $ui: { id: "input", type: "Input", props: { value: state.note, onChange: "note-change" } } };',
    sites: [{ id: 'input', type: 'Input', fields: ['value'], read: 'note' }],
    bindings: [{ nodeId: 'input', eventId: 'note-change', state: 'note' }],
  } }, commit),
  {
    kind: 'input', atMs: 12, version: 1,
    event: { type: 'input', nodeId: 'input', eventId: 'note-change', value: input },
    result: { ...commit, stateRevision: 2, eventCount: 1, changes: { note: input } },
  },
  stream(14, { type: 'diagnostic', stage: 'compile', line: 2, message: privateDiagnostic }),
  stream(16, { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0, model: 'private-repair-model' }),
  stream(20, { type: 'repair.status', status: 'timeout', count: 1, elapsedMs: 4, inputTokens: 9 }),
  stream(25, { type: 'answer.error', partial: true, message: privateDiagnostic, usage: { inputTokens: 0, outputTokens: 0 } }),
  {
    kind: 'input', atMs: 31, version: 1,
    event: { type: 'input', nodeId: 'input', eventId: 'note-change', value: 'rejected input' },
    result: { ...commit, status: 'rejected', diagnostic: 'event', stateRevision: 2, eventCount: 1, changes: {} },
  },
];

const record: ExperimentRecord = {
  format: experimentFormat, answerId: base.answerId, mode: 'live', protocol: 'cfg', phase: 'partial', elapsedMs: 25,
  truncated: false, steps,
};

it('按安全类别解释未调用，在时序保留位置并兼容旧决策', async () => {
  const categories = [
    ['boundary', '无法界定独立编辑范围'],
    ['authority', '无法核定事件或宿主权限'],
    ['effects', '修改可能影响其他数据'],
    ['context', '必要上下文无法安全发送'],
    ['limit', '超过局部单元上限'],
    [undefined, '没有可安全编辑的范围'],
  ] as const;
  const decisions = categories.map(([blocker], index) => stream(index + 2, {
    type: 'repair.decision', reason: 'no-safe-edit', line: 1, column: index + 1, ...(blocker && { blocker }),
  }));
  const captured: ExperimentRecord = { ...record, phase: 'complete', steps: [
    stream(0, { type: 'answer.start' }), stream(1, { type: 'model.delta', delta: '原文甲乙丙丁' }),
    ...decisions, stream(10, { type: 'answer.complete' }),
  ] };
  const locate = vi.fn();
  render(<ExperimentInspector record={captured} onLocateDecision={locate} />);

  fireEvent.click(screen.getByText('修复决策'));
  const list = within(await screen.findByRole('list', { name: '修复决策列表' }));
  const rows = list.getAllByRole('listitem');
  expect(rows).toHaveLength(categories.length);
  for (const [index, [, description]] of categories.entries()) {
    expect(within(rows[index]).getByText('未调用')).toBeDefined();
    expect(within(rows[index]).getByText(description)).toBeDefined();
  }

  fireEvent.click(screen.getByText('运行时序'));
  const timeline = within(await screen.findByRole('list', { name: '运行时序' }));
  const decisionSteps = timeline.getAllByText('修复决策');
  fireEvent.click(decisionSteps[1]);
  expect(await timeline.findByText('无法核定事件或宿主权限')).toBeDefined();
  fireEvent.click(timeline.getByRole('button', { name: '定位到第 1 行第 2 列' }));
  expect(locate).toHaveBeenCalledExactlyOnceWith({ line: 1, column: 2 });

  const summary = serializeSummary(captured);
  expect(JSON.parse(summary).repairDecisions).toEqual({ 'no-safe-edit': categories.length });
  for (const [blocker, description] of categories) {
    if (blocker) expect(summary).not.toContain(`"${blocker}"`);
    expect(summary).not.toContain(description);
  }
  const replay = parseExperiment(serializeReplay(captured));
  expect(replay.steps.slice(2, -1)).toEqual(decisions);
});

function cells(table: HTMLElement, row: RegExp) {
  return within(within(table).getByRole('row', { name: row })).getAllByRole('cell').map(cell => cell.textContent);
}

function readJson(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('separates measured zero, missing batch usage, partial totals and mock runs', async () => {
  const { rerender } = render(<ExperimentInspector record={record} />);
  const mainTable = screen.getByRole('table', { name: '主生成与合计 token 用量' });
  expect(cells(mainTable, /^主生成/)).toEqual(['0', '0']);
  expect(cells(mainTable, /^模型修复/)).toEqual(['9', '未返回']);
  expect(cells(mainTable, /^总量/)).toEqual(['9', '0部分']);
  fireEvent.click(screen.getByText('逐批修复'));
  const repairs = await screen.findByRole('table', { name: '逐批修复 token 用量' });
  expect(cells(repairs, /^第 1 批/)).toEqual(['9', '未返回']);
  expect(within(repairs).getByText('修复超时 · 1 个目标')).toBeDefined();
  expect(within(repairs).getByText('耗时 4 ms')).toBeDefined();
  expect(within(repairs).getByText('private-repair-model')).toBeDefined();

  rerender(<ExperimentInspector record={{ ...record, answerId: 'other', mode: 'mock', steps: [] }} />);
  const offline = screen.getByRole('table', { name: '主生成与合计 token 用量' });
  expect(cells(offline, /^主生成/)).toEqual(['—', '—']);
  expect(within(offline).getAllByRole('row')).toHaveLength(2);
  expect(screen.getByText('Token 用量').closest('h4')?.querySelector('.experiment-token-total')?.textContent).toBe('—');
  expect(screen.getByText('离线不计费')).toBeDefined();
  expect(screen.getByText('Token 用量').closest('details')).toBeNull();
  expect(screen.queryByText('逐批修复')).toBeNull();
  expect(screen.queryByText('已知用量（部分）')).toBeNull();
  expect(screen.queryByText('记录信息')).toBeNull();
});

it('汇总失败和拒绝的回执，仅将缺数的列标为部分', async () => {
  render(<ExperimentInspector record={{ ...record, steps: [
    ...steps.slice(0, 5),
    stream(16, { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0, model: 'repair-model-one' }),
    stream(18, { type: 'repair.status', status: 'rejected', count: 1, elapsedMs: 2, inputTokens: 3, outputTokens: 5 }),
    stream(19, { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0, model: 'repair-model-two' }),
    stream(23, { type: 'repair.status', status: 'failed', count: 1, elapsedMs: 4, outputTokens: 0 }),
    stream(25, { type: 'answer.error', partial: true, message: '已保留结果', usage: { inputTokens: 2, outputTokens: 4 }, repairWaitMs: 1 }),
  ] }} />);
  const mainTable = screen.getByRole('table', { name: '主生成与合计 token 用量' });
  expect(cells(mainTable, /^主生成/)).toEqual(['2', '4']);
  expect(cells(mainTable, /^模型修复/)).toEqual(['3部分', '5']);
  expect(cells(mainTable, /^总量/)).toEqual(['5部分', '9']);
  fireEvent.click(screen.getByText('逐批修复'));
  const repairs = await screen.findByRole('table', { name: '逐批修复 token 用量' });
  expect(cells(repairs, /^第 1 批/)).toEqual(['3', '5']);
  expect(cells(repairs, /^第 2 批/)).toEqual(['未返回', '0']);
  expect(within(repairs).getByText('repair-model-two')).toBeDefined();
});

it('多批查阅单独计量，首段响应、修复和总耗时保持各自的边界', async () => {
  render(<ExperimentInspector record={{ ...record, phase: 'complete', elapsedMs: 100, steps: [
    steps[0],
    stream(5, { type: 'model.lookup', components: ['Text', 'Box'], elapsedMs: 5, usage: { inputTokens: 5, outputTokens: 0 } }),
    stream(10, { type: 'model.lookup', components: ['Slider'], elapsedMs: 3, usage: { inputTokens: 7, outputTokens: 2 } }),
    stream(15, { type: 'model.lookup', components: ['Button'], elapsedMs: 7, usage: { inputTokens: 11, outputTokens: 1 } }),
    stream(20, { type: 'model.delta', delta: raw }),
    { ...steps[2], atMs: 40 },
    stream(50, { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 }),
    stream(58, { type: 'repair.status', status: 'failed', count: 1, elapsedMs: 8, inputTokens: 2, outputTokens: 3 }),
    stream(100, { type: 'answer.complete', usage: { inputTokens: 100, outputTokens: 9 } }),
  ] }} />);
  const table = screen.getByRole('table', { name: '主生成与合计 token 用量' });
  expect(cells(table, /^查阅组件/)).toEqual(['23', '3']);
  expect(cells(table, /^主生成/)).toEqual(['100', '9']);
  expect(cells(table, /^模型修复/)).toEqual(['2', '3']);
  expect(cells(table, /^总量/)).toEqual(['125', '15']);
  expect(screen.getByText('查阅次数').nextElementSibling?.textContent).toBe('3 批');
  const timing = within(screen.getByRole('region', { name: '生成时间' }));
  const reading = (label: string) => timing.getByText(label, { exact: true }).closest('dt')?.nextElementSibling?.textContent;
  expect(reading('查阅耗时')).toBe('15 ms');
  expect(reading('首段响应')).toBe('20 ms');
  expect(reading('修复耗时')).toBe('8 ms');
  expect(reading('总耗时')).toBe('100 ms');

  fireEvent.click(screen.getByText('运行时序'));
  const timeline = within(await screen.findByRole('list', { name: '运行时序' }));
  fireEvent.click(screen.getByRole('combobox', { name: '筛选步骤' }));
  fireEvent.click(screen.getByRole('option', { name: '查阅组件' }));
  const rows = timeline.getAllByRole('listitem');
  expect(rows).toHaveLength(3);
  expect(rows.map(row => row.querySelector('[data-kind="model.lookup"] .experiment-version')?.textContent))
    .toEqual(['第 1 批', '第 2 批', '第 3 批']);
  fireEvent.click(within(rows[1]).getByText('查阅组件'));
  expect(await within(rows[1]).findByText('Slider')).toBeDefined();
  const fact = (label: string) => within(rows[1]).getByText(label).nextElementSibling?.textContent;
  expect(fact('耗时')).toBe('3 ms');
  expect(fact('输入 token')).toBe('7');
  expect(fact('输出 token')).toBe('2');
});

it('取消和缺失查阅回执时保留精确的已知用量与耗时', async () => {
  const big = Number.MAX_SAFE_INTEGER;
  const { rerender } = render(<ExperimentInspector record={{ ...record, phase: 'cancelled', elapsedMs: 20, truncated: true, steps: [
    steps[0],
    stream(5, { type: 'model.lookup', components: ['Text'], elapsedMs: big, usage: { inputTokens: big, outputTokens: 0 } }),
    stream(10, { type: 'model.lookup', components: ['Box'], elapsedMs: 2, usage: { inputTokens: 1, outputTokens: big } }),
    stream(15, { type: 'model.lookup', components: ['Slider'], elapsedMs: 3 }),
  ] }} />);
  const table = screen.getByRole('table', { name: '主生成与合计 token 用量' });
  expect(cells(table, /^查阅组件/)).toEqual(['9,007,199,254,740,992部分', '9,007,199,254,740,991部分']);
  expect(cells(table, /^主生成/)).toEqual(['未返回', '未返回']);
  expect(cells(table, /^总量/)).toEqual(['9,007,199,254,740,992部分', '9,007,199,254,740,991部分']);
  expect(screen.getByText('总量未确认')).toBeDefined();
  expect(screen.getByText('查阅耗时').closest('dt')?.nextElementSibling?.textContent).toBe('9,007,199,254,740,996 ms');
  expect(screen.getByText('首段响应').closest('dt')?.nextElementSibling?.textContent).toBe('未收到');
  expect(screen.queryByText('逐批修复')).toBeNull();

  fireEvent.click(screen.getByText('运行时序'));
  const timeline = within(await screen.findByRole('list', { name: '运行时序' }));
  fireEvent.click(timeline.getByText('第 3 批'));
  expect(await timeline.findAllByText('未返回')).toHaveLength(2);

  rerender(<ExperimentInspector record={record} />);
  expect(within(table).queryByRole('row', { name: /^查阅组件/ })).toBeNull();
  expect(screen.queryByText('查阅耗时')).toBeNull();
  expect(screen.queryByText('查阅次数')).toBeNull();
});

it('pages raw deltas, lets users find local operations, and shows safe diagnostics with before and after state', async () => {
  const many = [steps[0], ...Array.from({ length: 1_000 }, () => steps[1]), ...steps.slice(2)];
  render(<ExperimentInspector record={{ ...record, steps: many }} />);
  const inspector = screen.getByRole('region', { name: '运行记录' });
  const overview = inspector.querySelector('.experiment-overview')!;
  expect(overview.querySelector('details, select')).toBeNull();
  expect(overview.querySelectorAll('button.experiment-metric-trigger')).toHaveLength(6);
  expect(overview.children).toHaveLength(3);
  const [metrics, usage, facts] = Array.from(overview.children);
  expect(metrics.textContent).toMatch(/首段响应.*运行诊断.*外观恢复.*模型修复/);
  expect(usage.textContent).toContain('Token 用量');
  expect(facts.textContent).toMatch(/输出协议.*界面版本.*本地操作/);
  expect(within(inspector).getByText('运行诊断').nextElementSibling?.textContent).toBe('2');
  expect(within(inspector).getByText('首段响应').closest('dt')?.nextElementSibling?.textContent).toBe('2 ms');
  expect(within(metrics as HTMLElement).getByText('模型修复').nextElementSibling?.textContent).toBe('1 批');
  expect(within(inspector).getByText('界面版本').nextElementSibling?.textContent).toBe('V1');
  expect(within(inspector).getByText('状态版本').nextElementSibling?.textContent).toBe('2');
  expect(within(inspector).getByText('外观恢复').nextElementSibling?.textContent).toBe('0');
  expect(within(inspector).getByText('本地操作').nextElementSibling?.textContent).toBe('已提交 1 · 已拒绝 1');
  expect(within(inspector).getByText('界面更新').nextElementSibling?.textContent).toBe('已提交 1 · 已拒绝 0');
  expect(within(inspector).queryByText('记录信息')).toBeNull();
  expect(within(inspector).queryByText('消息格式版本')).toBeNull();
  expect(within(inspector).queryByText('回放格式')).toBeNull();
  expect(screen.queryByRole('list', { name: '运行时序' })).toBeNull();
  fireEvent.click(screen.getByText('运行时序'));
  const timeline = await screen.findByRole('list', { name: '运行时序' });
  expect(within(timeline).getAllByRole('listitem')).toHaveLength(10);
  expect(screen.queryByText(raw)).toBeNull();
  fireEvent.click(within(timeline).getAllByText('原始增量')[0]);
  expect((await screen.findByText(raw)).textContent).toBe(raw);
  expect(document.getElementById('private-generated')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  const page = screen.getByRole<HTMLInputElement>('textbox', { name: '运行时序页码' });
  expect(page.value).toBe('2');
  fireEvent.change(page, { target: { value: '9999' } });
  fireEvent.keyDown(page, { key: 'Enter' });
  expect(page.value).toBe(String(Math.ceil(many.length / 10)));
  expect(within(timeline).getAllByRole('listitem')).toHaveLength(many.length % 10);
  fireEvent.change(page, { target: { value: 'bad' } });
  fireEvent.blur(page);
  expect(page.value).toBe(String(Math.ceil(many.length / 10)));
  fireEvent.change(page, { target: { value: '0' } });
  fireEvent.blur(page);
  expect(page.value).toBe('1');
  expect(screen.queryByText(raw)).toBeNull();

  const filter = screen.getByRole('combobox', { name: '筛选步骤' });
  fireEvent.click(filter);
  fireEvent.click(screen.getByRole('option', { name: '本地操作' }));
  const [accepted, rejected] = within(timeline).getAllByRole('listitem');
  fireEvent.click(within(accepted).getByText('输入文本'));
  const previous = await within(accepted).findByText('变化前');
  expect(JSON.parse(previous.nextElementSibling!.textContent!)).toEqual({ note: '' });
  expect(JSON.parse(within(accepted).getByText('变化后').nextElementSibling!.textContent!)).toEqual({ note: input });
  expect(within(accepted).getByText('状态版本 2', { exact: false })).toBeDefined();

  fireEvent.click(within(rejected).getByText('输入文本'));
  expect(await within(rejected).findByText('操作校验')).toBeDefined();
  expect(within(rejected).getByText('状态无变化。')).toBeDefined();
  fireEvent.click(filter);
  fireEvent.click(screen.getByRole('option', { name: '诊断' }));
  expect(within(timeline).getAllByRole('listitem')).toHaveLength(2);
  expect(within(timeline).queryByText('生成错误')).toBeNull();
  fireEvent.click(within(timeline).getByText('生成诊断'));
  expect(await within(timeline).findByText('组件编译')).toBeDefined();
  expect(screen.queryByText(privateDiagnostic)).toBeNull();
});

it('回放中的任意错误正文不会成为诊断文案，行列可定位且按页检查', async () => {
  const locate = vi.fn();
  const diagnostics = Array.from({ length: 21 }, (_, index) => stream(index + 1, {
    type: 'diagnostic', stage: 'compile', line: index + 1, column: 2, recoverable: index === 0, message: privateDiagnostic,
  }));
  render(<ExperimentInspector readOnly record={{ ...record, steps: diagnostics }}
    rawText={'ab\r\n'.repeat(19) + 'ab'} onLocateDecision={locate} />);
  expect(screen.queryByTestId('model-diagnostic')).toBeNull();
  fireEvent.click(screen.getByText('生成诊断'));
  const list = within(await screen.findByTestId('model-diagnostic'));
  expect(list.getAllByRole('listitem')).toHaveLength(20);
  expect(list.getByText('生成时已跳过局部内容。')).toBeDefined();
  expect(screen.queryByText(privateDiagnostic)).toBeNull();
  fireEvent.click(list.getByRole('button', { name: '定位到第 20 行第 2 列' }));
  expect(locate).toHaveBeenCalledExactlyOnceWith({ line: 20, column: 2 });
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  expect(list.getAllByRole('listitem')).toHaveLength(1);
  expect(list.getByText('第 21 行第 2 列')).toBeDefined();
  expect(list.queryByRole('button')).toBeNull();
  expect(screen.queryByText(privateDiagnostic)).toBeNull();
});

it('only downloads private data after confirmation and hides all exports in read-only mode', async () => {
  vi.stubGlobal('showSaveFilePicker', undefined);
  const downloaded: string[] = [];
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:download');
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloaded.push(this.download);
  });
  const { rerender } = render(<ExperimentInspector record={record} />);
  expect(screen.getByText('下载位置由浏览器设置决定。')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: '导出脱敏摘要' }));
  expect(downloaded).toEqual(['iui-experiment-summary.json']);
  const summary = await readJson(createObjectURL.mock.calls[0][0]);
  expect(summary).toContain('iui-experiment-summary-v1');
  for (const secret of [input, raw, privateDiagnostic, 'note-change', base.answerId, 'private-repair-model']) expect(summary).not.toContain(secret);

  const local = screen.getByRole('button', { name: '导出本地回放' });
  local.focus();
  fireEvent.click(local);
  const confirmation = screen.getByRole('dialog', { name: '本地回放导出确认' });
  expect(confirmation.textContent).toContain('操作输入');
  expect(confirmation.textContent).toContain('勿公开分享');
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  const cancel = within(confirmation).getByRole('button', { name: '取消导出' });
  expect(document.activeElement).toBe(local);
  fireEvent.click(cancel);
  expect(document.activeElement).toBe(local);
  expect(createObjectURL).toHaveBeenCalledTimes(1);

  fireEvent.click(local);
  fireEvent.click(screen.getByRole('button', { name: '确认导出' }));
  expect(downloaded).toEqual(['iui-experiment-summary.json', 'iui-experiment-replay.json']);
  expect(document.activeElement).toBe(local);
  const replay = JSON.parse(await readJson(createObjectURL.mock.calls[1][0]));
  expect(replay.format).toBe('iui-experiment-v1');
  expect(replay.steps[1].message.schemaVersion).toBe(1);
  expect(replay.steps[1].message.delta).toBe(raw);
  expect(replay.steps[3].event.value).toBe(input);
  expect(replay.steps[5].message.model).toBe('private-repair-model');

  rerender(<ExperimentInspector record={record} readOnly />);
  expect(screen.queryByRole('button', { name: /^导出/ })).toBeNull();
  expect(screen.queryByText('记录信息')).toBeNull();
  expect(screen.getByRole('region', { name: '运行记录' })).toBeDefined();
});

it('导出确认不抢焦点，Escape 只关确认卡，外部操作不被截断', () => {
  const picker = vi.fn();
  vi.stubGlobal('showSaveFilePicker', picker);
  const outsideKey = vi.fn();
  const externalAction = vi.fn();
  document.addEventListener('keydown', outsideKey);
  try {
    render(<><ExperimentInspector record={record} /><button onClick={externalAction}>外部操作</button></>);
    const local = screen.getByRole('button', { name: '导出本地回放' });
    const outside = screen.getByRole('button', { name: '外部操作' });
    local.focus();
    fireEvent.click(local);
    const card = screen.getByRole('dialog', { name: '本地回放导出确认' });
    expect(card.getAttribute('aria-modal')).not.toBe('true');
    expect(document.activeElement).toBe(local);
    const cancel = within(card).getByRole('button', { name: '取消导出' });
    cancel.focus();
    expect(fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })).toBe(true);
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(outsideKey.mock.calls.map(([event]) => event.key)).toEqual(['Tab']);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(local);

    fireEvent.click(local);
    fireEvent.pointerDown(outside);
    fireEvent.click(outside);
    expect(externalAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(local);
    fireEvent.focusIn(outside);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: '运行记录' })).toBeDefined();
    expect(picker).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('keydown', outsideKey);
  }
});

it('在操作中打开两个保存选择器，只向用户选中的文件写入相应 JSON', async () => {
  const write = vi.fn(async (_data: Blob) => {});
  const close = vi.fn(async () => {});
  const createWritable = vi.fn(async () => ({ write, close }));
  let choose!: (target: { createWritable: typeof createWritable }) => void;
  const picker = vi.fn(() => new Promise<{ createWritable: typeof createWritable }>(resolve => { choose = resolve; }));
  vi.stubGlobal('showSaveFilePicker', picker);
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<ExperimentInspector record={record} />);
  expect(screen.queryByText('下载位置由浏览器设置决定。')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '导出脱敏摘要' }));
  expect(picker).toHaveBeenNthCalledWith(1, { suggestedName: 'iui-experiment-summary.json', types: [
    { description: 'JSON 文件', accept: { 'application/json': ['.json'] } },
  ] });
  expect(createWritable).not.toHaveBeenCalled();
  choose({ createWritable });
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  const summary = await readJson(write.mock.calls[0][0]);
  expect(JSON.parse(summary)).toMatchObject({ format: 'iui-experiment-summary-v1', schemaVersion: 1 });
  for (const secret of [input, raw, privateDiagnostic, 'note-change', base.answerId]) expect(summary).not.toContain(secret);

  fireEvent.click(screen.getByRole('button', { name: '导出本地回放' }));
  expect(picker).toHaveBeenCalledTimes(1);
  const confirmation = screen.getByRole('dialog', { name: '本地回放导出确认' });
  fireEvent.click(within(confirmation).getByRole('button', { name: '确认导出' }));
  expect(picker).toHaveBeenNthCalledWith(2, expect.objectContaining({ suggestedName: 'iui-experiment-replay.json' }));
  expect(createWritable).toHaveBeenCalledTimes(1);
  choose({ createWritable });
  await waitFor(() => expect(close).toHaveBeenCalledTimes(2));
  const replay = JSON.parse(await readJson(write.mock.calls[1][0]));
  expect(replay.format).toBe('iui-experiment-v1');
  expect(replay.steps[1].message.delta).toBe(raw);
  expect(replay.steps[3].event.value).toBe(input);
  expect(download).not.toHaveBeenCalled();
});

it('系统取消、拒绝或写入失败时没有兼容下载，错误细节不暴露路径', async () => {
  const abort = vi.fn(async () => {});
  const write = vi.fn(async () => { throw new DOMException('private-file-path', 'AbortError'); });
  const close = vi.fn(async () => {});
  const createWritable = vi.fn(async () => ({ write, close, abort }));
  const picker = vi.fn().mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'))
    .mockRejectedValueOnce(new DOMException('private-file-path', 'SecurityError')).mockResolvedValueOnce({ createWritable });
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('showSaveFilePicker', picker);
  render(<ExperimentInspector record={record} />);
  const summary = screen.getByRole('button', { name: '导出脱敏摘要' });
  fireEvent.click(summary);
  await waitFor(() => expect(summary.hasAttribute('aria-disabled')).toBe(false));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(createWritable).not.toHaveBeenCalled();
  fireEvent.click(summary);
  expect((await screen.findByRole('alert')).textContent).toBe('无法保存脱敏摘要，请重试。');
  expect(createWritable).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '导出本地回放' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '本地回放导出确认' })).getByRole('button', { name: '确认导出' }));
  expect((await screen.findByRole('alert')).textContent).toBe('无法保存本地回放，请重试。');
  expect(write).toHaveBeenCalledTimes(1);
  expect(abort).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it('flags truncated records and disables only the private replay download', () => {
  render(<ExperimentInspector record={{ ...record, truncated: true }} />);
  expect(screen.getByRole('status').textContent).toContain('记录达到上限');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '导出本地回放' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '导出脱敏摘要' }).disabled).toBe(false);
});
