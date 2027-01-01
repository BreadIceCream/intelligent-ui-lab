// @vitest-environment jsdom

import { componentTypes, type ModelRequest, type RepairRecord, type Scalar } from '@iui/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { temperatureReplay } from '../../../../fixtures/runtime';
import labCases from '../../../../fixtures/model-lab-cases.json';
import { ExperimentJournal } from '../experiment/journal';
import { ModelPage } from './ModelPage';

const settingsFixture = vi.hoisted(() => ({
  settings: { models: [], hasApiKey: false } as { models: string[]; hasApiKey: boolean; baseURL?: string },
  openSettings: vi.fn(),
  refreshSettings: vi.fn(async () => {}),
}));
vi.mock('../settings/context', () => ({ useSettings: () => settingsFixture }));

vi.mock('../runtime-engine', async (importOriginal) => ({
  ...await importOriginal<typeof import('../runtime-engine')>(),
  WorkerEngine: class {
    async evaluate(_source: string, state: Readonly<Record<string, Scalar>>, outputs: readonly string[]) {
      if (outputs.includes('recoveryTone')) {
        const days = Number(state.days);
        return { recoveryTone: days === 6 ? 'internal-tone' : 'accent', reading: days === 5 ? Infinity : days };
      }
      return Object.fromEntries(outputs
        .filter((name) => name === 'fahrenheit')
        .map((name) => [name, Number(state.s1) * 1.8 + 32]));
    }

    dispose() {}
  },
}));

function mockAnswerTransport() {
  const connections: Array<{
    request: ModelRequest;
    signal?: AbortSignal | null;
    send: (...messages: { type: string; [key: string]: unknown }[]) => void;
    snapshot: (version: number) => { type: string; program: object };
  }> = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/answer');
    const request = JSON.parse(String(init.body)) as ModelRequest;
    const { answerId } = request;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        connections.push({
          request,
          signal: init.signal,
          send(...messages) {
            for (const message of messages) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`));
            }
          },
          snapshot(version) {
            const program = temperatureReplay[version - 1] ?? temperatureReplay[temperatureReplay.length - 1];
            return { type: 'program.snapshot', program: { ...program, version, answerId } };
          },
        });
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, connections };
}

function select(control: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: control }));
  const options = control === '模型' ? openModelOptions() : screen;
  fireEvent.click(options.getByRole('option', { name: option }));
}

function openModelOptions() {
  fireEvent.click(screen.getByRole('button', { name: '选择模型' }));
  return within(screen.getByRole('listbox', { name: '模型' }));
}

function enterQuestion(question: string) {
  fireEvent.change(screen.getByRole('textbox', { name: '问题' }), { target: { value: question } });
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function status(label: string) {
  return waitFor(() => expect(screen.getByTestId('model-status').textContent).toBe(label));
}

function openRunRecord() {
  const opener = screen.queryByRole('button', { name: /^打开(?:模型响应|运行记录)$/ });
  if (opener) fireEvent.click(opener);
  const run = screen.queryByRole('button', { name: '运行记录' });
  if (run?.getAttribute('aria-pressed') === 'false') fireEvent.click(run);
  return within(screen.getByRole('region', { name: '运行记录' }));
}

async function openRunSection(name: string) {
  const inspector = openRunRecord();
  const label = await inspector.findByText(name, { exact: true });
  if (!label.closest('details')?.open) fireEvent.click(label);
  return inspector;
}

async function repairBatches(...statuses: string[]) {
  return waitFor(() => {
    const rows = screen.queryAllByTestId('model-repair-status');
    expect(rows.map(row => row.getAttribute('data-status'))).toEqual(statuses);
    return rows;
  });
}

const originalValue = 'background="<img src=x>"';
const sourcePrefix = '说明\r\n😀 <Box ';
const repairSource = `${sourcePrefix}${originalValue} />\n`;
const visualRepair: RepairRecord = {
  method: 'local', code: 'visual.omit', start: sourcePrefix.length, end: sourcePrefix.length + originalValue.length,
  replacement: '', line: 2, column: sourcePrefix.length - sourcePrefix.indexOf('\n'),
};
const modelRepair: RepairRecord = { ...visualRepair, method: 'model', code: 'model.replace' };
const repairPending = { type: 'repair.status', status: 'pending', count: 2, elapsedMs: 0 };
const repairCandidate = { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 340, inputTokens: 20, outputTokens: 8 };

function retainsDeclarations(message: { type: string; program: object }) {
  return { ...message, program: { ...message.program, states: temperatureReplay[1].states } };
}

function expectConversationHasNoGenerationDetails() {
  const chat = document.querySelector('.model-chat');
  expect(chat).not.toBeNull();
  expect(chat!.querySelectorAll('[data-testid="model-diagnostic"], [data-testid="model-diagnostic-entry"], ' +
    '[data-testid="model-repair-status"], [data-testid="model-visual-recovery"], [data-testid="model-run-error"], .model-fix-count')).toHaveLength(0);
  expect(chat!.textContent).not.toMatch(/生成诊断|修复决策|逐批修复|模型修复(?:已生效|未通过校验|失败|超时)|正在(?:请求|校验)模型修复|已调整 \d+ 项外观设置/);
}

it('空脚本继续显示单份等待，首个可见回答到达后仍可取消', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('展示控件');
  click('提交问题');
  const preview = screen.getByTestId('model-preview');
  const status = screen.getByTestId('model-status');
  expect(status.getAttribute('data-phase')).toBe('running');
  expect(status.classList.contains('model-sr')).toBe(true);
  expect(status.textContent).toBe('正在生成');
  const waiting = within(preview).getByText('正在生成');
  expect(waiting.getAttribute('aria-hidden')).toBe('true');
  expect(within(preview).queryByRole('status')).toBeNull();

  const [connection] = connections;
  const program = temperatureReplay[0];
  connection.send({ type: 'answer.start' }, { type: 'program.snapshot', program: {
    ...program, answerId: connection.request.answerId, root: { ...program.root, children: [] },
  } });
  await waitFor(() => expect(preview.querySelector('.model-flow')?.getAttribute('data-model-program')).toBe('1'));
  expect(within(preview).getByText('正在生成')).toBe(waiting);

  connection.send(connection.snapshot(2));
  const slider = await within(preview).findByRole('slider');
  expect(within(preview).queryByText('正在生成')).toBeNull();
  expect(preview.querySelector('.model-waiting-tail')).toBeNull();
  expect(status.getAttribute('data-phase')).toBe('running');
  expect(status.classList.contains('model-sr')).toBe(true);
  click('取消');
  expect(status.textContent).toBe('已取消');
  expect(within(preview).getByRole('slider')).toBe(slider);
});

it('对话只呈现修复后的结果，生成诊断与实际批次由用户打开运行记录查看', async () => {
  const { connections, fetch } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2));
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  connection.send({ type: 'diagnostic', stage: 'compile', line: 2, column: visualRepair.column, recoverable: true, message: '存在局部问题。' },
    repairPending, repairCandidate, { type: 'repair.records', version: 4, repairs: [modelRepair] },
    retainsDeclarations(connection.snapshot(4)), { type: 'answer.complete' });
  await status('已完成');
  expectConversationHasNoGenerationDetails();
  expect(screen.queryByRole('region', { name: '运行记录' })).toBeNull();
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
  expect(screen.getByTestId('model-preview').textContent).toContain('86 °F');
  click('打开模型响应');
  expect(screen.getByRole('button', { name: '源码' }).getAttribute('aria-pressed')).toBe('true');
  click('运行记录');
  const inspector = within(screen.getByRole('region', { name: '运行记录' }));
  fireEvent.click(inspector.getByText('生成诊断'));
  const list = await inspector.findByTestId('model-diagnostic');
  expect(list.tagName).toBe('UL');
  const item = within(list).getByTestId('model-diagnostic-entry');
  expect(item.tagName).toBe('LI');
  expect(item.getAttribute('data-recoverable')).toBe('true');
  const entry = within(item);
  expect(entry.getByText('存在局部问题。')).toBeDefined();
  fireEvent.click(inspector.getByText('逐批修复'));
  const batch = await inspector.findByTestId('model-repair-status');
  expect(batch.tagName).toBe('TR');
  expect(batch.getAttribute('data-status')).toBe('applied');
  expect(batch.getAttribute('data-batch')).toBe('1');
  expect(within(batch).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['20', '8']);
  const locate = entry.getByRole('button', { name: `定位到第 2 行第 ${visualRepair.column} 列` });
  fireEvent.click(locate);
  const raw = screen.getByTestId('model-raw');
  expect(raw.textContent).toBe(repairSource);
  expect(document.activeElement).toBe(raw);
  expect(fetch).toHaveBeenCalledTimes(1);
  expectConversationHasNoGenerationDetails();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  settingsFixture.settings = { models: [], hasApiKey: false };
  settingsFixture.openSettings.mockClear();
  settingsFixture.refreshSettings.mockClear();
});

it('publishes one source update per drawing frame and flushes pending deltas on cancel', async () => {
  const frames: FrameRequestCallback[] = [];
  const requestFrame = vi.fn((callback: FrameRequestCallback) => frames.push(callback));
  const cancelFrame = vi.fn((_frame: number) => {});
  vi.stubGlobal('requestAnimationFrame', requestFrame);
  vi.stubGlobal('cancelAnimationFrame', cancelFrame);
  const journalStream = vi.spyOn(ExperimentJournal.prototype, 'stream');
  const { connections } = mockAnswerTransport();
  const renderPage = vi.fn();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    render(<Profiler id="model" onRender={renderPage}><ModelPage /></Profiler>);
    select('回答来源', '真实模式');
    enterQuestion('展示原文');
    click('提交问题');
    const [first] = connections;
    await act(async () => first.send({ type: 'answer.start' }));
    renderPage.mockClear();
    const burst = [...Array.from({ length: 24 }, (_, index) => `字${index} `), '\r\n', '\uD83D'];
    for (const delta of burst) await act(async () => first.send({ type: 'model.delta', delta }));

    expect(requestFrame).toHaveBeenCalledTimes(1);
    expect(renderPage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('model-raw')).toBeNull();
    await act(async () => frames[0](0));
    expect(renderPage).toHaveBeenCalledTimes(1);
    const raw = screen.getByTestId('model-raw');
    expect(raw.textContent).toBe(burst.join(''));
    const readHeight = vi.fn(() => 120);
    Object.defineProperty(raw, 'scrollHeight', { get: readHeight });

    const tail = ['\uDE00', ' \n'];
    for (const delta of tail) await act(async () => first.send({ type: 'model.delta', delta }));
    expect(requestFrame).toHaveBeenCalledTimes(2);
    click('取消');
    expect(cancelFrame).toHaveBeenCalledWith(2);
    expect(screen.getByTestId('model-status').textContent).toBe('已取消');
    expect(raw.textContent).toBe(burst.concat(tail).join(''));
    expect(readHeight).not.toHaveBeenCalled();
    click('打开模型响应');
    expect(screen.getByTestId('model-raw')).toBe(raw);
    expect(readHeight).toHaveBeenCalledTimes(1);
    const [journal] = journalStream.mock.contexts as ExperimentJournal[];
    const deltas = journal.getSnapshot().steps.flatMap(step =>
      step.kind === 'stream' && step.message.type === 'model.delta' ? [step.message.delta] : []);
    expect(deltas).toEqual(burst.concat(tail));

    enterQuestion('展示原文');
    click('提交问题');
    await act(async () => frames[1](10));
    expect(screen.queryByTestId('model-raw')).toBeNull();
    const [, next] = connections;
    await act(async () => next.send(
      { type: 'answer.start' }, { type: 'model.delta', delta: '新的原文' },
      { type: 'diagnostic', stage: 'compile', line: 1, column: 2, recoverable: true, message: '局部诊断' },
    ));
    vi.useRealTimers();
    const inspector = await openRunSection('生成诊断');
    fireEvent.click(await inspector.findByRole('button', { name: '定位到第 1 行第 2 列' }));
    const nextRaw = screen.getByTestId('model-raw');
    expect(nextRaw.textContent).toBe('新的原文');
    expect(document.activeElement).toBe(nextRaw);
    await act(async () => next.send({ type: 'model.delta', delta: '\n末尾' }, { type: 'answer.complete' }));
    expect(nextRaw.textContent).toBe('新的原文\n末尾');
    expect(nextRaw.querySelector('.model-raw-column')?.textContent).toBe('的');
  } finally {
    journalStream.mockRestore();
    vi.useRealTimers();
  }
});

it.each(['unavailable', 'suspended'] as const)('publishes text when the drawing callback is %s', async (frame) => {
  const requestFrame = vi.fn(() => 1);
  vi.stubGlobal('requestAnimationFrame', frame === 'suspended' ? requestFrame : undefined);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示原文');
  click('提交问题');
  connections[0].send({ type: 'answer.start' }, { type: 'model.delta', delta: '后台原文' });
  const raw = await screen.findByTestId('model-raw');
  expect(raw.textContent).toBe('后台原文');
  click('打开模型响应');
  expect(screen.getByTestId('model-raw')).toBe(raw);
  expect(raw.closest('aside')?.hidden).toBe(false);
});

it('shows local appearance recovery and rejection while the preview retains the focused control', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('调节计划天数');
  click('提交问题');
  const [connection] = connections;
  const program = {
    schemaVersion: 1, answerId: connection.request.answerId, version: 1, states: { days: 7 },
    source: 'return { recoveryTone: state.days === 6 ? "internal-tone" : "accent", reading: state.days === 5 ? 1 / 0 : state.days };',
    outputs: ['recoveryTone', 'reading'],
    root: {
      id: 'plan', type: 'Box', props: {}, children: [
        { id: 'days', type: 'Slider', props: { label: '计划天数', value: 7, min: 1, max: 10, onChange: 'set_days' } },
        { id: 'reading', type: 'Value', props: { value: 7, unit: '天', tone: 'accent' } },
      ],
    },
    targets: [
      { nodeId: 'days', prop: 'value', state: 'days' },
      { nodeId: 'reading', prop: 'value', output: 'reading' },
      { nodeId: 'reading', prop: 'tone', output: 'recoveryTone' },
    ],
    bindings: [{ nodeId: 'days', state: 'days', eventId: 'set_days' }],
  };
  connection.send({ type: 'answer.start' }, { type: 'program.snapshot', program });
  const slider = await screen.findByRole<HTMLInputElement>('slider', { name: '计划天数' });
  const reading = screen.getByTestId('model-preview').querySelector('.iui-value')!;
  expect(reading.textContent).toBe('7 天');
  expect(reading.getAttribute('data-tone')).toBe('accent');
  slider.focus();

  fireEvent.change(slider, { target: { value: '6' } });
  await waitFor(() => expect(reading.textContent).toBe('6 天'));
  expect(document.activeElement).toBe(slider);
  expectConversationHasNoGenerationDetails();
  const inspector = openRunRecord();
  expect((await inspector.findByTestId('model-visual-recovery')).textContent).toBe('1');
  slider.focus();
  expect(screen.queryByTestId('model-interaction-error')).toBeNull();
  expect(reading.textContent).toBe('6 天');
  expect(reading.hasAttribute('data-tone')).toBe(false);

  connection.send({ type: 'program.snapshot', program: {
    ...program, version: 2, root: {
      ...program.root,
      children: [...program.root.children, { id: 'note', type: 'Text', props: { content: '后续说明' } }],
    },
  } });
  await screen.findByText('后续说明');
  fireEvent.change(slider, { target: { value: '5' } });
  expect((await screen.findByTestId('model-interaction-error')).textContent).toBe('操作未应用。计算结果不符合要求。');
  expect(slider.value).toBe('6');
  expect(reading.textContent).toBe('6 天');
  expect(inspector.getByTestId('model-visual-recovery').textContent).toBe('1');
  expect(screen.getByRole('slider', { name: '计划天数' })).toBe(slider);
  expect(document.activeElement).toBe(slider);
  expect(screen.getByTestId('model-status').textContent).toBe('正在生成');

  fireEvent.change(slider, { target: { value: '7' } });
  await waitFor(() => expect(inspector.getByTestId('model-visual-recovery').textContent).toBe('0'));
  expect(screen.queryByTestId('model-interaction-error')).toBeNull();
  expect(reading.getAttribute('data-tone')).toBe('accent');
  expect(reading.textContent).toBe('7 天');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('leaves custom live input blank and only prefills the explicitly selected evaluation case', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  const tab = { key: 'Tab' };
  expect(fireEvent.keyDown(field, tab)).toBe(true);
  expect(field.value).toContain('摄氏');
  enterQuestion('离线草稿');
  select('回答来源', '真实模式');
  expect(field.hasAttribute('placeholder')).toBe(false);
  expect(screen.queryByText('填入示例')).toBeNull();
  expect(field.value).toBe('');
  for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey', 'isComposing']) {
    expect(fireEvent.keyDown(field, { ...tab, [modifier]: true })).toBe(true);
    expect(field.value).toBe('');
  }
  expect(fireEvent.keyDown(field, tab)).toBe(true);
  expect(field.value).toBe('');
  click('提交问题');
  expect(screen.getByRole('alert')).toBeDefined();
  expect(fetch).not.toHaveBeenCalled();
  const evaluation = labCases.find(item => item.id === 'LAB')!;
  select('测试用例', evaluation.title);
  const example = field.value;
  expect(example).toBe(evaluation.question);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(example.length).toBeLessThanOrEqual(500);
  for (const name of componentTypes) expect(example).not.toContain(name);
  expect(example).not.toMatch(/JSX|JavaScript|js live|组件|围栏|代码|useState/i);
  for (const term of ['Agent Evaluation Lab', '两列', '100 项任务', '4 路并发', '30 美元', '立即更新', '费用占比', '恢复默认设置']) {
    expect(example).toContain(term);
  }
  const edited = example.replace('30 美元', '45 美元');
  expect(edited).not.toBe(example);
  enterQuestion(edited);
  expect(fireEvent.keyDown(field, tab)).toBe(true);
  select('回答来源', '离线模拟');
  expect(field.value).toBe('离线草稿');
  select('回答来源', '真实模式');
  expect(field.value).toBe(edited);
  select('测试用例', '自定义问题');
  expect(field.value).toBe('');
  expect(field.hasAttribute('placeholder')).toBe(false);
  select('测试用例', evaluation.title);
  expect(field.value).toBe(edited);
  expect(fetch).not.toHaveBeenCalled();
  click('提交问题');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(field.value).toBe('');
  expect(screen.getByTestId('model-user-message').textContent).toBe(edited);
  expect(connections[0].request).toMatchObject({ mode: 'live', protocol: 'cfg', question: edited });
  connections[0].send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');
});

it('按场景用途分组，方向键跨组移动时跳过标题', () => {
  const { fetch } = mockAnswerTransport();
  render(<ModelPage />);
  const selector = screen.getByRole('combobox', { name: '模拟场景' });
  fireEvent.click(selector);
  for (const [name, labels] of [
    ['正常示例', ['温度换算', '智能体工作流', '野餐采购', '纯文字']],
    ['异常处理', ['拒答', '中途断流', '局部错误']],
  ] as const) {
    const group = screen.getByRole('group', { name });
    expect(within(group).getAllByRole('option').map(item => item.textContent)).toEqual(labels);
  }
  for (let i = 0; i < 4; i++) fireEvent.keyDown(selector, { key: 'ArrowDown' });
  expect(document.getElementById(selector.getAttribute('aria-activedescendant')!)?.textContent).toBe('拒答');
  fireEvent.keyDown(selector, { key: 'Enter' });
  expect(selector.textContent).toBe('拒答');
  expect(fetch).not.toHaveBeenCalled();
});

it('prefills all seven simulation scenarios and keeps individual edits through both menus and shortcuts', () => {
  const { fetch } = mockAnswerTransport();
  render(<ModelPage />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  expect(field.value).toContain('摄氏');
  expect(screen.getByText('输出仅取决于所选场景，与输入无关，不调用模型。')).toBeDefined();
  expect(screen.queryByRole('button', { name: '去设置' })).toBeNull();
  expect(settingsFixture.refreshSettings).not.toHaveBeenCalled();

  click('填入野餐采购示例');
  expect(screen.getByRole('combobox', { name: '模拟场景' }).textContent).toBe('野餐采购');
  expect(field.value).toContain('野餐采购');
  expect(document.activeElement).toBe(field);
  const names = ['温度换算', '智能体工作流', '野餐采购', '纯文字', '拒答', '中途断流', '局部错误'];
  const prefills = names.map(name => {
    select('模拟场景', name);
    const prefill = field.value;
    enterQuestion(`编辑后的${name}`);
    return prefill;
  });
  expect(prefills.every(value => value.trim().length > 0)).toBe(true);
  expect(new Set(prefills).size).toBe(7);
  click('填入温度换算示例');
  expect(field.value).toBe('编辑后的温度换算');
  for (const name of names) {
    select('模拟场景', name);
    expect(field.value).toBe(`编辑后的${name}`);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('submits the prefilled default scenario without manually entering a question', () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  const question = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' }).value;
  expect(question).toContain('华氏温度');
  click('提交问题');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(connections[0].request).toEqual({ answerId: expect.any(String), mode: 'mock', protocol: 'cfg', scenario: 'temperature', question });
  expect(screen.getByTestId('model-user-message').textContent).toBe(question);
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' }).value).toBe('');
});

it('发送只清空当前预设，停止后可恢复，校验失败保留草稿', () => {
  const { fetch } = mockAnswerTransport();
  render(<ModelPage />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  const original = field.value;
  enterQuestion('   ');
  click('提交问题');
  expect(field.value).toBe('   ');
  expect(fetch).not.toHaveBeenCalled();
  enterQuestion('发出的内容');
  click('提交问题');
  click('取消');
  expect(field.value).toBe('');
  click('恢复原文');
  expect(field.value).toBe(original);
  expect(screen.getByTestId('model-user-message').textContent).toBe('发出的内容');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('offers local setup from live mode without issuing a generation request', () => {
  const { fetch } = mockAnswerTransport();
  render(<ModelPage />);
  expect(settingsFixture.refreshSettings).not.toHaveBeenCalled();
  select('回答来源', '真实模式');
  expect(screen.getByText('请配置 API 密钥和模型')).toBeDefined();
  expect(screen.queryByRole('combobox', { name: '模型' })).toBeNull();
  expect(settingsFixture.refreshSettings).toHaveBeenCalledTimes(1);
  click('去设置');
  expect(settingsFixture.openSettings).toHaveBeenCalledTimes(1);
  select('回答来源', '离线模拟');
  expect(screen.queryByRole('button', { name: '去设置' })).toBeNull();
  expect(settingsFixture.refreshSettings).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('defaults to the first configured model and freezes the chosen model for the submitted answer', async () => {
  const { fetch, connections } = mockAnswerTransport();
  settingsFixture.settings = { hasApiKey: true, models: ['first-model', 'second-model'] };
  const { rerender } = render(<ModelPage />);
  expect(screen.queryByRole('combobox', { name: '模型' })).toBeNull();
  select('回答来源', '真实模式');
  const picker = screen.getByRole<HTMLButtonElement>('combobox', { name: '模型' });
  expect(within(picker).getByText('first-model')).toBeTruthy();
  expect(within(picker).getByText('高')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '去设置' })).toBeNull();
  select('模型', 'second-model');
  enterQuestion('真实问题');
  expect(fetch).not.toHaveBeenCalled();
  click('提交问题');
  expect(connections[0].request).toEqual({ answerId: expect.any(String), mode: 'live', protocol: 'cfg', question: '真实问题', model: 'second-model', reasoningEffort: 'high' });
  expect(picker.disabled).toBe(true);
  expect(screen.getByTestId('model-name').textContent).toBe('second-model');
  connections[0].send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');

  settingsFixture.settings = { hasApiKey: true, models: ['third-model', 'first-model'] };
  rerender(<ModelPage />);
  expect(within(picker).getByText('third-model')).toBeTruthy();
  expect(screen.getByTestId('model-name').textContent).toBe('second-model');
  select('模型', 'first-model');
  expect(screen.getByTestId('model-name').textContent).toBe('second-model');
  expect(fetch).toHaveBeenCalledTimes(1);
  enterQuestion('真实问题');
  click('提交问题');
  expect(connections[1].request).toMatchObject({ model: 'first-model' });
  expect(screen.getByTestId('model-name').textContent).toBe('first-model');
});

it('强度与模型共享入口，滑杆提交五档并显示当前档位', () => {
  settingsFixture.settings = { hasApiKey: true, models: ['gpt-6-luna', 'custom-model'] };
  render(<ModelPage />);
  select('回答来源', '真实模式');
  const picker = screen.getByRole('combobox', { name: '模型' });
  fireEvent.keyDown(picker, { key: 'ArrowDown' });
  const panel = within(screen.getByRole('dialog', { name: '选择模型和推理强度' }));
  const slider = panel.getByRole<HTMLInputElement>('slider', { name: '推理强度' });
  const subpageTrigger = panel.getByRole('button', { name: '选择模型' });
  const modelDefault = () => panel.queryByRole('button', { name: '使用模型默认强度' });

  expect(document.activeElement).toBe(subpageTrigger);
  expect(panel.queryByRole('listbox')).toBeNull();
  expect(panel.queryByRole('radio')).toBeNull();
  expect(slider.min).toBe('1');
  expect(slider.max).toBe('5');
  expect(slider.step).toBe('1');
  expect(slider.getAttribute('aria-valuetext')).toBe('高 · high');
  expect(panel.getAllByRole('button')).toHaveLength(1);
  expect(panel.getByRole('button')).toBe(subpageTrigger);
  expect(within(subpageTrigger).getByText('高')).toBeTruthy();
  expect(within(subpageTrigger).getByText('GPT-6 Luna')).toBeTruthy();
  expect(modelDefault()).toBeNull();
  ['低 · low', '中 · medium', '高 · high', '超高 · xhigh', '最高 · max'].forEach((label, index) => {
    fireEvent.change(slider, { target: { value: String(index + 1) } });
    expect(slider.getAttribute('aria-valuetext')).toBe(label);
  });
  expect(within(picker).getByText('最高')).toBeTruthy();
});

function openLiveModelPicker() {
  settingsFixture.settings = { hasApiKey: true, models: ['gpt-6-luna', 'custom-model'] };
  render(<ModelPage />);
  select('回答来源', '真实模式');
  const picker = screen.getByRole('combobox', { name: '模型' });
  fireEvent.keyDown(picker, { key: 'ArrowDown' });
  const pickerArea = within(picker.parentElement!);
  const slider = () => pickerArea.getByRole<HTMLInputElement>('slider', { name: '推理强度' });
  const subpageTrigger = () => pickerArea.getByRole('button', { name: '选择模型' });
  return { picker, pickerArea, slider, subpageTrigger };
}

it('分层选择模型时可逐级返回，每个模型保留各自的滑杆档位', () => {
  const { picker, pickerArea, slider, subpageTrigger } = openLiveModelPicker();
  fireEvent.change(slider(), { target: { value: '5' } });
  const options = openModelOptions();
  const luna = options.getByRole('option', { name: 'gpt-6-luna' });
  const custom = options.getByRole('option', { name: 'custom-model' });
  expect(document.activeElement).toBe(luna);
  expect(luna.getAttribute('title')).toBe('gpt-6-luna');
  expect(pickerArea.queryByRole('slider', { name: '推理强度' })).toBeNull();
  fireEvent.keyDown(luna, { key: 'End' });
  expect(document.activeElement).toBe(custom);
  expect(luna.getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(custom, { key: 'Escape' });
  expect(document.activeElement).toBe(subpageTrigger());
  expect(slider().getAttribute('aria-valuetext')).toBe('最高 · max');

  fireEvent.click(openModelOptions().getByRole('option', { name: 'custom-model' }));
  expect(document.activeElement).toBe(subpageTrigger());
  expect(slider().getAttribute('aria-valuetext')).toBe('高 · high');
  fireEvent.change(slider(), { target: { value: '4' } });
  fireEvent.click(openModelOptions().getByRole('option', { name: 'gpt-6-luna' }));
  expect(slider().getAttribute('aria-valuetext')).toBe('最高 · max');
  fireEvent.click(openModelOptions().getByRole('option', { name: 'custom-model' }));
  expect(slider().getAttribute('aria-valuetext')).toBe('超高 · xhigh');
  fireEvent.keyDown(slider(), { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: '选择模型和推理强度' })).toBeNull();
  expect(document.activeElement).toBe(picker);
});

it('切换强度和模型时，页头与请求采用提交时的选择', async () => {
  const { connections } = mockAnswerTransport();
  const { picker, pickerArea, slider, subpageTrigger } = openLiveModelPicker();
  fireEvent.change(slider(), { target: { value: '5' } });
  fireEvent.keyDown(slider(), { key: 'Escape' });
  enterQuestion('按已选强度生成');
  click('提交问题');
  expect(connections[0].request).toMatchObject({ mode: 'live', model: 'gpt-6-luna', reasoningEffort: 'max' });
  const submitted = screen.getByTestId('model-reasoning');
  expect(submitted.textContent).toContain('最高');
  connections[0].send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');

  select('模型', 'custom-model');
  fireEvent.change(slider(), { target: { value: '4' } });
  expect(slider().getAttribute('aria-valuetext')).toBe('超高 · xhigh');
  fireEvent.click(within(subpageTrigger()).getByText('超高'));
  expect(pickerArea.queryByRole('button', { name: '使用模型默认强度' })).toBeNull();
  fireEvent.keyDown(pickerArea.getByRole('option', { name: 'custom-model' }), { key: 'Escape' });
  expect(document.activeElement).toBe(subpageTrigger());
  expect(within(picker).getByText('超高')).toBeTruthy();
  expect(submitted.textContent).toContain('最高');
  enterQuestion('按已选强度生成');
  click('提交问题');
  expect(connections[1].request).toEqual({
    answerId: expect.any(String), mode: 'live', model: 'custom-model', reasoningEffort: 'xhigh', protocol: 'cfg', question: '按已选强度生成',
  });
  expect(screen.getByTestId('model-reasoning').textContent).toContain('超高');
  connections[1].send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');

  select('回答来源', '离线模拟');
  click('提交问题');
  expect(connections[2].request).toMatchObject({ mode: 'mock', scenario: 'temperature' });
  expect(connections[2].request).not.toHaveProperty('model');
  expect(connections[2].request).not.toHaveProperty('reasoningEffort');
});

it('配置移除模型后还原该模型默认档位，外部点按关闭选择面板', () => {
  settingsFixture.settings = { hasApiKey: true, models: ['alpha', 'beta'] };
  const { rerender } = render(<ModelPage />);
  select('回答来源', '真实模式');
  const picker = screen.getByRole('combobox', { name: '模型' });
  select('模型', 'beta');
  fireEvent.change(screen.getByRole('slider', { name: '推理强度' }), { target: { value: '1' } });
  expect(within(picker).getByText('低')).toBeTruthy();
  const question = screen.getByRole('textbox', { name: '问题' });
  fireEvent.pointerDown(question);
  expect(picker.getAttribute('aria-expanded')).toBe('false');

  settingsFixture.settings = { hasApiKey: true, models: ['alpha'] };
  rerender(<ModelPage />);
  expect(within(picker).getByText('alpha')).toBeTruthy();
  settingsFixture.settings = { hasApiKey: true, models: ['beta', 'alpha'] };
  rerender(<ModelPage />);
  expect(within(picker).getByText('beta')).toBeTruthy();
  select('模型', 'beta');
  expect(screen.getByRole('slider', { name: '推理强度' }).getAttribute('aria-valuetext')).toBe('高 · high');
  expect(within(picker).getByText('高')).toBeTruthy();
});

it.each(labCases)('loads the registered $title question and checks locally', item => {
  const { fetch } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  select('测试用例', item.title);
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' }).value).toBe(item.question);
  expect(screen.getByText(item.expected)).toBeDefined();
  expect(fetch).not.toHaveBeenCalled();
});

it('groups every public case and uses the shared keyboard and selected states', () => {
  const { fetch } = mockAnswerTransport();
  const festival = labCases.find(item => item.id === 'FESTIVAL')!;
  render(<ModelPage />);
  select('回答来源', '真实模式');
  const picker = screen.getByRole('combobox', { name: '测试用例' });
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  fireEvent.keyDown(picker, { key: 'Enter' });
  const list = within(screen.getByRole('listbox'));
  const options = list.getAllByRole('option');
  expect(options).toHaveLength(labCases.length + 1);
  expect(options[0]).toBe(list.getByRole('option', { name: '自定义问题', selected: true }));
  const groups = ['入门', '进阶', '综合'];
  expect(list.getAllByRole('group').map(group => group.getAttribute('aria-label')).filter(Boolean)).toEqual(groups);
  for (const complexity of groups) {
    const group = within(list.getByRole('group', { name: complexity }));
    expect(group.getAllByRole('option').map(option => option.textContent)).toEqual(
      labCases.filter(item => item.complexity === complexity).map(item => item.title));
  }
  const festivalOption = within(list.getByRole('group', { name: '综合' })).getByRole('option', { name: festival.title });
  fireEvent.keyDown(picker, { key: 'End' });
  expect(picker.getAttribute('aria-activedescendant')).toBe(festivalOption.id);
  fireEvent.keyDown(picker, { key: 'Enter' });
  expect(field.value).toBe(festival.question);
  expect(document.activeElement).toBe(picker);
  fireEvent.keyDown(picker, { key: 'Enter' });
  expect(screen.getByRole('option', { name: festival.title, selected: true })).toBeDefined();
  fireEvent.keyDown(picker, { key: 'Home' });
  fireEvent.keyDown(picker, { key: 'Enter' });
  expect(field.value).toBe('');
  expect(field.hasAttribute('placeholder')).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps separate drafts for every registered case and custom input', () => {
  const { fetch } = mockAnswerTransport();
  render(<ModelPage />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  select('回答来源', '真实模式');
  enterQuestion('自定义草稿');
  const picker = screen.getByRole('combobox', { name: '测试用例' });
  const choose = (name: string) => {
    fireEvent.click(picker);
    fireEvent.click(within(screen.getByRole('listbox')).getByText(name));
  };
  for (const item of labCases) {
    choose(item.title);
    fireEvent.change(field, { target: { value: item.title + ' 的草稿' } });
  }
  choose('自定义问题');
  expect(field.value).toBe('自定义草稿');
  for (const item of labCases) {
    choose(item.title);
    expect(field.value).toBe(item.title + ' 的草稿');
  }
  click('恢复原文');
  expect(field.value).toBe(labCases.at(-1)!.question);
  expect(fetch).not.toHaveBeenCalled();
});

it('only sends the active question on submission and retains the answer label', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  const offlineQuestion = field.value;
  expect(screen.queryByRole('combobox', { name: '测试用例' })).toBeNull();
  select('回答来源', '真实模式');
  select('测试用例', labCases[1].title);
  enterQuestion(labCases[1].title + ' 的草稿');
  const first = labCases[0];
  select('测试用例', first.title);
  expect(field.value).toBe(first.question);
  enterQuestion('当前编辑版');
  select('回答来源', '离线模拟');
  expect(field.value).toBe(offlineQuestion);
  select('回答来源', '真实模式');
  expect(field.value).toBe('当前编辑版');
  expect(fetch).not.toHaveBeenCalled();
  click('提交问题');
  expect(fetch).toHaveBeenCalledTimes(1);
  const [connection] = connections;
  expect(connection.request).toEqual({ mode: 'live', protocol: 'cfg', question: '当前编辑版', answerId: expect.any(String) });
  expect(screen.getByRole<HTMLButtonElement>('combobox', { name: '测试用例' }).disabled).toBe(true);
  connection.send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');
  select('测试用例', labCases[1].title);
  expect(field.value).toBe(labCases[1].title + ' 的草稿');
  expect(within(screen.getByRole('region', { name: '回答' })).getByText(first.title)).toBeDefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('validates the trimmed question and requires a separate, explicit live submission', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  expect(screen.getByTestId('model-source').textContent).toBe('离线模拟');

  for (const invalid of ['    ', '问'.repeat(501)]) {
    enterQuestion(invalid);
    click('提交问题');
    expect(screen.getByRole('alert').textContent).toContain('1–500');
  }
  expect(fetch).not.toHaveBeenCalled();

  select('模拟场景', '纯文字');
  const question = '问'.repeat(500);
  enterQuestion(`  ${question}\n`);
  click('提交问题');
  // 生成中发送键已换为取消键，直接向表单派发第二次提交，验证请求锁。
  expect(screen.getByRole('button', { name: '取消' })).toBeDefined();
  fireEvent.submit(screen.getByRole('textbox', { name: '问题' }).closest('form')!);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [offline] = connections;
  expect(offline.request).toEqual({ answerId: expect.any(String), mode: 'mock', protocol: 'cfg', scenario: 'prose', question });
  offline.send({ type: 'answer.start' }, offline.snapshot(1), { type: 'answer.complete' });
  await status('已完成');

  select('回答来源', '真实模式');
  expect(screen.getByText(/可能产生费用/)).toBeDefined();
  expect(screen.getByText(/按需查阅组件可能增加模型请求和用量/)).toBeDefined();
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' }).value).toBe('');
  expect(screen.queryByRole('combobox', { name: '模拟场景' })).toBeNull();
  expect(screen.getByTestId('model-source').textContent).toBe('离线模拟');
  expect(fetch).toHaveBeenCalledTimes(1);

  enterQuestion('明确提交的真实问题');
  click('提交问题');
  const live = connections[1];
  expect(live.request).toEqual({ answerId: expect.any(String), mode: 'live', protocol: 'cfg', question: '明确提交的真实问题' });
  expect(live.request.answerId).not.toBe(offline.request.answerId);
  live.send({ type: 'answer.start' }, { type: 'answer.error', message: '请在设置中配置 API 密钥并选择有效模型。' });
  await status('生成失败');
  expect(screen.getByTestId('model-error').textContent).toBe('请在设置中配置 API 密钥并选择有效模型。');
  expect(screen.getByTestId('model-source').textContent).toBe('真实模式');
});

it('未完成的首次工具调用中止时不展示虚假的完成信息，新回答不串入查阅记录', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('请求文档');
  click('提交问题');
  connections[0].send({ type: 'answer.start' }, { type: 'model.lookup.start' });
  await screen.findByTestId('model-lookup-activity');
  click('取消');
  expect(screen.queryByTestId('model-lookup-activity')).toBeNull();
  enterQuestion('请求文档');
  click('提交问题');
  connections[1].send({ type: 'answer.start' }, connections[1].snapshot(1), { type: 'answer.complete' });
  await status('已完成');
  expect(screen.queryByTestId('model-lookup-activity')).toBeNull();
});

it('在正文外实时显示查阅进度，保留已确认组件与交互，不向原文写入工具活动', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示温度控件');
  click('提交问题');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.lookup.start' });
  const preview = screen.getByTestId('model-preview');
  const activity = within(await screen.findByTestId('model-lookup-activity'));
  expect(activity.getByText('正在查阅组件')).toBeTruthy();
  expect(preview.textContent).not.toContain('正在生成');
  expect(activity.queryByRole('button')).toBeNull();
  connection.send({
    type: 'model.lookup', components: ['Avatar', 'CodeBlock'], elapsedMs: 12, usage: { inputTokens: 5, outputTokens: 0 },
  });
  const summary = await activity.findByRole('button', { name: '第 1 批 · 已查阅 2 个组件' });
  expect(summary.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(summary);
  expect(activity.getByText('Avatar')).toBeTruthy();
  expect(activity.getByText('CodeBlock')).toBeTruthy();
  expect(activity.getByText('图像与标识')).toBeTruthy();
  expect(activity.queryByText(/Token|12 ms|回执|原文|诊断/iu)).toBeNull();
  const inspector = openRunRecord();
  const lookup = within(await inspector.findByRole('row', { name: /^查阅组件/ }));
  expect(lookup.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['5', '0']);
  expect(preview.textContent).toContain('正在生成');
  expect(preview.textContent).not.toMatch(/查阅组件|Avatar|CodeBlock/);
  expect(inspector.getByText('首段响应').closest('dt')?.nextElementSibling?.textContent).toBe('等待响应');

  connection.send({ type: 'model.lookup.start' });
  await activity.findByText('正在查阅组件');
  expect(activity.getAllByRole('button')).toEqual([summary]);
  expect(activity.getByText('Avatar')).toBeTruthy();
  connection.send({ type: 'model.lookup', components: ['Avatar', 'Slider'], elapsedMs: 6 });
  const second = await activity.findByRole('button', { name: '第 2 批 · 已查阅 2 个组件' });
  expect(activity.getAllByRole('button')).toEqual([summary, second]);
  expect(second.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(second);
  expect(activity.getAllByText('Avatar')).toHaveLength(2);
  expect(activity.getByText('Slider')).toBeTruthy();
  const raw = '@@md\n这是实际回答。\n@@end\n';
  connection.send({ type: 'model.delta', delta: raw }, connection.snapshot(2), { type: 'answer.complete' });
  await status('已完成');
  const direct = within(preview).getByRole('slider');
  expect(summary.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(summary, { key: 'Escape' });
  expect(summary.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(summary);
  expect(second.getAttribute('aria-expanded')).toBe('true');
  expect(activity.queryByText('CodeBlock')).toBeNull();
  expect(activity.getByText('Avatar')).toBeTruthy();
  expect(within(preview).getByRole('slider')).toBe(direct);
  expect(preview.textContent).not.toMatch(/查阅组件|Avatar|CodeBlock/);
  click('源码');
  expect(screen.getByTestId('model-raw').textContent).toBe(raw);
});

it('preserves the selected protocol regardless of the provider address', async () => {
  settingsFixture.settings = { models: ['provider/model'], hasApiKey: true, baseURL: 'https://api.deepseek.com/v1' };
  const { connections } = mockAnswerTransport();
  const { rerender } = render(<ModelPage />);
  const protocol = screen.getByRole('combobox', { name: '输出协议' });
  const protocolA = 'A · 现有 Markdown';
  const protocolB = 'B · Structured Outputs';
  const protocolC = 'C · Custom Tools + CFG';
  expect(protocol.textContent).toBe(protocolC);

  select('回答来源', '真实模式');
  expect(protocol.textContent).toBe(protocolC);
  fireEvent.click(protocol);
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([protocolA, protocolB, protocolC]);
  fireEvent.keyDown(protocol, { key: 'Escape' });
  enterQuestion('兼容接口问题');
  click('提交问题');
  expect(connections[0].request).toMatchObject({ mode: 'live', protocol: 'cfg' });
  connections[0].send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');

  select('输出协议', protocolB);
  select('回答来源', '离线模拟');
  expect(protocol.textContent).toBe(protocolB);
  expect(screen.queryByTestId('model-protocol-note')).toBeNull();
  fireEvent.click(protocol);
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([protocolA, protocolB, protocolC]);
  fireEvent.keyDown(protocol, { key: 'Escape' });
  select('回答来源', '真实模式');
  expect(protocol.textContent).toBe(protocolB);

  settingsFixture.settings = { ...settingsFixture.settings, baseURL: 'https://api.deepseek.com.example/v1' };
  rerender(<ModelPage />);
  expect(screen.queryByTestId('model-protocol-note')).toBeNull();
  select('输出协议', protocolC);
  expect(protocol.textContent).toBe(protocolC);
  expect(connections).toHaveLength(1);
});

it.each([
  { source: '离线模拟', mode: 'mock' },
  { source: '真实模式', mode: 'live' },
])('submits the selected protocol in $source and labels the answer with its submitted protocol', async ({ source, mode }) => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  if (mode === 'live') select('回答来源', source);
  const protocolNames = ['A · 现有 Markdown', 'B · Structured Outputs', 'C · Custom Tools + CFG'];
  const selector = screen.getByRole<HTMLButtonElement>('combobox', { name: '输出协议' });
  expect(selector.textContent).toBe(protocolNames[2]);
  fireEvent.click(selector);
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(protocolNames);
  fireEvent.keyDown(selector, { key: 'Escape' });
  const question = '换算温度';
  enterQuestion(question);
  click('提交问题');
  const [first] = connections;
  expect(first.request).toMatchObject({ mode, protocol: 'cfg', question });
  expect(selector.disabled).toBe(true);
  expect(screen.getByTestId('model-protocol').textContent).toBe(protocolNames[2]);

  const cfg = '@@md\n温度换算\n@@end\n@@jsx\n<Slider';
  first.send(
    { type: 'answer.start' }, first.snapshot(2),
    ...(mode === 'live' ? [{ type: 'model.delta', delta: cfg }] : []),
    { type: 'diagnostic', stage: 'protocol', line: 5, recoverable: true, message: '协议块不完整。' },
    { type: 'answer.error', partial: true, message: '部分组件无法显示。' },
  );
  await status('部分完成');
  const record = await openRunSection('生成诊断');
  const diagnostic = within(await record.findByTestId('model-diagnostic'));
  expect(diagnostic.getByText('输出协议')).toBeDefined();
  if (mode === 'live') click('源码');
  expect(screen.queryByTestId('model-raw')?.textContent).toBe(mode === 'live' ? cfg : undefined);

  select('输出协议', protocolNames[1]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('model-protocol').textContent).toBe(protocolNames[2]);
  expect(screen.queryByTestId('model-raw')?.textContent).toBe(mode === 'live' ? cfg : undefined);

  enterQuestion('换算温度');
  click('提交问题');
  const [, next] = connections;
  expect(next.request).toMatchObject({ mode, protocol: 'json', question });
  expect(next.request.answerId).not.toBe(first.request.answerId);
  expect(screen.getByTestId('model-protocol').textContent).toBe(protocolNames[1]);
  expect(screen.queryByTestId('model-diagnostic')).toBeNull();
  expect(screen.queryByTestId('model-raw')).toBeNull();
  const json = '{"blocks": [ {"md": "温度\\n换算"} ]}\n';
  next.send(
    { type: 'answer.start' },
    ...(mode === 'live' ? [{ type: 'model.delta', delta: json }] : []),
    next.snapshot(2), { type: 'answer.complete' },
  );
  await status('已完成');
  expect(screen.queryByTestId('model-raw')?.textContent).toBe(mode === 'live' ? json : undefined);
  expect(openRunRecord().queryByText('生成诊断')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('shows compilation details while keeping the last answer interactive and isolating the next question', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('模拟场景', '局部错误');
  enterQuestion('换算温度');
  click('提交问题');
  const [first] = connections;
  const preview = within(screen.getByTestId('model-preview'));
  first.send({ type: 'answer.start' }, first.snapshot(2));
  const slider = await preview.findByRole('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  first.send(
    { type: 'diagnostic', stage: 'compile', line: 5, column: 3, recoverable: true, message: '组件类型未注册。' },
    { type: 'answer.error', message: '部分组件无法显示。', partial: true },
  );
  await status('部分完成');
  expect(screen.queryByTestId('model-error')).toBeNull();
  const record = await openRunSection('生成诊断');
  expect(record.getByTestId('model-run-error').textContent).toBe('部分组件无法显示。');
  const diagnostics = within(await record.findByTestId('model-diagnostic'));
  expect(diagnostics.getByText('第 5 行第 3 列')).toBeDefined();
  expect(diagnostics.getByText('组件编译')).toBeDefined();
  expect(diagnostics.getByText('组件类型未注册。')).toBeDefined();
  expect(diagnostics.queryByRole('button')).toBeNull();
  expect(screen.queryByTestId('model-raw')).toBeNull();
  expect(preview.getByRole('slider')).toBe(slider);
  fireEvent.change(slider, { target: { value: '35' } });
  await waitFor(() => expect(preview.getByText('35')).toBeDefined());
  expect(fetch).toHaveBeenCalledTimes(1);

  select('模拟场景', '温度换算');
  enterQuestion('新问题');
  click('提交问题');
  const next = connections[1];
  expect(next.request.answerId).not.toBe(first.request.answerId);
  expect(screen.queryByTestId('model-error')).toBeNull();
  expect(screen.queryByTestId('model-diagnostic')).toBeNull();
  next.send({ type: 'answer.start' }, next.snapshot(2), { type: 'answer.complete' });
  await status('已完成');
  expect(preview.getByRole<HTMLInputElement>('slider').value).toBe('20');
  expect(openRunRecord().queryByText('生成诊断')).toBeNull();
});

it('locates multiple diagnostics in unmodified live text and continues updating the preview', async () => {
  const { connections, fetch } = mockAnswerTransport();
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<ModelPage />);
  select('回答来源', '真实模式');
  select('输出协议', 'A · 现有 Markdown');
  enterQuestion('展示控件');
  click('提交问题');
  const [first] = connections;
  const linePrefix = '\t😀' + '很长的属性值'.repeat(200);
  const errorLine = linePrefix + '<Unsupported />';
  const source = `第一行\r\n${errorLine}\u2028\t<Text />\n`;
  const column = linePrefix.length + 1;
  first.send({ type: 'answer.start' }, first.snapshot(2), { type: 'model.delta', delta: source });
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  expect((await screen.findByTestId('model-raw')).textContent).toBe(source);
  fireEvent.change(slider, { target: { value: '30' } });
  first.send(
    { type: 'diagnostic', stage: 'compile', line: 2, column, recoverable: true, message: '组件类型未注册。' },
    { type: 'diagnostic', stage: 'validate', line: 3, recoverable: true, message: '缺少必填属性。' },
    { type: 'diagnostic', stage: 'validate', line: 20, recoverable: true, message: '属性值超过允许范围。' },
  );

  const inspector = await openRunSection('生成诊断');
  const entries = await inspector.findAllByTestId('model-diagnostic-entry');
  expect(entries).toHaveLength(3);
  expect(entries[0].getAttribute('data-recoverable')).toBe('true');
  expect(screen.getByTestId('model-status').textContent).toBe('正在生成');
  expect(screen.queryByTestId('model-error')).toBeNull();
  expect(within(entries[2]).queryByRole('button')).toBeNull();

  const locate = within(entries[0]).getByRole('button', { name: `定位到第 2 行第 ${column} 列` });
  locate.focus();
  fireEvent.click(locate);
  let raw = screen.getByTestId('model-raw');
  expect(document.activeElement).toBe(raw);
  expect(raw.getAttribute('aria-description')).toBe(`第 2 行第 ${column} 列`);
  expect(raw.querySelector(`.model-raw-highlight[data-line="2"][data-column="${column}"]`)?.textContent).toBe(errorLine);
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('<');
  expect(raw.querySelector('unsupported')).toBeNull();
  expect(raw.textContent).toBe(source);

  const nextInspector = await openRunSection('生成诊断');
  fireEvent.click(await nextInspector.findByRole('button', { name: '定位到第 3 行' }));
  raw = screen.getByTestId('model-raw');
  expect(raw.querySelector('.model-raw-highlight')?.textContent).toBe('\t<Text />');
  const diagnosticsAgain = await openRunSection('生成诊断');
  const previous = await diagnosticsAgain.findByRole('button', { name: `定位到第 2 行第 ${column} 列` });
  expect(previous.hasAttribute('aria-current')).toBe(false);
  fireEvent.click(diagnosticsAgain.getByRole('button', { name: '定位到第 3 行' }));
  raw = screen.getByTestId('model-raw');

  const tail = '后续文字\n';
  first.send({ type: 'model.delta', delta: tail }, first.snapshot(4),
    { type: 'answer.error', message: '部分组件无法显示。', partial: true });
  await status('部分完成');
  expect(raw.textContent).toBe(source + tail);
  expect(raw.querySelector('.model-raw-highlight')?.textContent).toBe('\t<Text />');
  click('复制原文');
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(source + tail));
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
  expect(screen.getByTestId('model-preview').textContent).toContain('86 °F');
  expect(fetch).toHaveBeenCalledTimes(1);

  enterQuestion('展示控件');
  click('提交问题');
  expect(screen.queryByTestId('model-diagnostic')).toBeNull();
  expect(screen.queryByTestId('model-raw')).toBeNull();
  expect(screen.getByTestId('model-status').textContent).toBe('正在生成');
  expect(openRunRecord().queryByText('生成诊断')).toBeNull();
});

it('compares original text and committed repairs through streaming and partial completion', async () => {
  const { connections, fetch } = mockAnswerTransport();
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;

  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource },
    { type: 'repair.records', version: 2, repairs: [visualRepair] });
  const raw = await screen.findByTestId('model-raw');
  expect(raw.textContent).toBe(repairSource);
  expect(screen.queryByRole('tablist')).toBeNull();

  connection.send(connection.snapshot(2));
  const original = await screen.findByRole('tab', { name: '原文' });
  const slider = screen.getByRole('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  const effective = screen.getByRole('tab', { name: '有效源码' });
  const records = screen.getByRole('tab', { name: '修复记录' });
  original.focus();
  fireEvent.keyDown(original, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(effective);
  expect(effective.getAttribute('aria-selected')).toBe('true');
  const effectiveText = repairSource.replace(originalValue, visualRepair.replacement);
  expect(screen.getByTestId('model-effective-source').textContent).toBe(effectiveText);
  click('复制有效源码');
  await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(effectiveText));

  fireEvent.keyDown(effective, { key: 'End' });
  expect(document.activeElement).toBe(records);
  const entry = screen.getByTestId('model-repair-entry');
  expect(entry.textContent).toContain('省略无效的可选外观属性');
  expect(entry.textContent).toContain(originalValue);
  expect(entry.textContent).toContain('（空）');
  expect(entry.querySelector('img')).toBeNull();
  click(`定位到第 2 行第 ${visualRepair.column} 列`);
  expect(document.activeElement).toBe(raw);
  expect(raw.textContent).toBe(repairSource);
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('b');
  click('复制原文');
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(repairSource));

  const tail = '<Text tone="quiet" />\n';
  const tailRepair: RepairRecord = {
    method: 'local', code: 'visual.alias', start: repairSource.length + tail.indexOf('"quiet"'),
    end: repairSource.length + tail.indexOf('"quiet"') + '"quiet"'.length,
    replacement: '"secondary"', line: 3, column: tail.indexOf('"quiet"') + 1,
  };
  connection.send({ type: 'model.delta', delta: tail });
  await waitFor(() => expect(raw.textContent).toBe(repairSource + tail));
  fireEvent.click(effective);
  expect(screen.getByTestId('model-effective-source').textContent).toBe(effectiveText);

  connection.send({ type: 'repair.records', version: 4, repairs: [visualRepair, tailRepair] },
    connection.snapshot(4), { type: 'answer.error', message: '部分组件无法显示。', partial: true });
  await status('部分完成');
  expect(screen.queryByTestId('model-error')).toBeNull();
  expect(screen.getByTestId('model-effective-source').textContent).toBe(effectiveText + tail.replace('"quiet"', '"secondary"'));
  expect(openRunRecord().getByTestId('model-run-error').textContent).toBe('部分组件无法显示。');
  expect(screen.getByRole('slider')).toBe(slider);
  expect(screen.getByRole<HTMLInputElement>('slider').value).toBe('30');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('continues generating during model repair and marks only a committed candidate as applied', async () => {
  const { connections, fetch } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  expect(screen.getByText(/可能产生额外费用，修复请求次数上限由服务端配置决定/)).toBeDefined();
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2),
    { type: 'diagnostic', stage: 'compile', line: 2, recoverable: true, message: '已有生成诊断。' }, repairPending);
  await openRunSection('逐批修复');
  const [pending] = await repairBatches('pending');
  expect(pending.textContent).toContain('等待修复');
  expect(pending.textContent).toContain('2 个目标');
  const slider = screen.getByRole<HTMLInputElement>('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  const tail = '更多内容\n';
  connection.send({ type: 'model.delta', delta: tail }, connection.snapshot(3));
  await waitFor(() => expect(screen.getByTitle('程序版本').textContent).toBe('V3'));
  expect(pending.getAttribute('data-status')).toBe('pending');
  click('源码');
  expect(screen.getByTestId('model-raw').textContent).toBe(repairSource + tail);

  connection.send(repairCandidate, { type: 'repair.records', version: 4, repairs: [modelRepair] });
  await openRunSection('逐批修复');
  const [progress] = await repairBatches('candidate');
  expect(progress.textContent).toContain('待校验');
  expect(progress.textContent).toContain('1 个目标');
  expect(progress.textContent).toContain('耗时 340 ms');
  expect(within(progress).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['20', '8']);
  click('源码');
  expect(screen.queryByRole('tablist')).toBeNull();

  connection.send(connection.snapshot(4), { type: 'answer.complete' });
  await status('已完成');
  await openRunSection('逐批修复');
  await repairBatches('applied');
  const inspector = await openRunSection('生成诊断');
  expect(await inspector.findByText('已有生成诊断。')).toBeDefined();
  click('源码');
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
  expect(screen.getByTestId('model-raw').textContent).toBe(repairSource + tail);
  fireEvent.click(screen.getByRole('tab', { name: '有效源码' }));
  expect(screen.getByTestId('model-effective-source').textContent).toBe(repairSource.replace(originalValue, '') + tail);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('tracks three batches and preserves cumulative fixes when the last batch fails', async () => {
  const { connections, fetch } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2),
    { type: 'diagnostic', stage: 'compile', line: 2, recoverable: true, message: '已有生成诊断。' }, repairPending);
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  fireEvent.change(slider, { target: { value: '32' } });
  connection.send(repairCandidate, { type: 'repair.records', version: 3, repairs: [modelRepair] }, retainsDeclarations(connection.snapshot(3)));
  await openRunSection('逐批修复');
  await repairBatches('applied');

  const tail = '尾部生成继续\n';
  connection.send(repairPending, { type: 'model.delta', delta: tail },
    { type: 'repair.records', version: 4, repairs: [modelRepair] }, connection.snapshot(4));
  await waitFor(() => expect(screen.getByTitle('程序版本').textContent).toBe('V4'));
  await repairBatches('applied', 'pending');
  click('源码');
  expect(screen.getByTestId('model-raw').textContent).toBe(repairSource + tail);

  const earlier: RepairRecord = { ...modelRepair, start: 0, end: 2, line: 1, column: 1, replacement: '导语' };
  const cumulative = [earlier, modelRepair];
  connection.send({ ...repairCandidate, outputTokens: 12 },
    { type: 'repair.records', version: 5, repairs: cumulative }, connection.snapshot(5));
  await waitFor(() => expect(screen.getByTitle('程序版本').textContent).toBe('V5'));
  await openRunSection('逐批修复');
  const [, second] = await repairBatches('applied', 'applied');
  expect(within(second).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['20', '12']);

  connection.send(repairPending, { ...repairCandidate, status: 'timeout', elapsedMs: 1234 },
    { type: 'repair.records', version: 6, repairs: cumulative }, connection.snapshot(6),
    { type: 'answer.error', partial: true, message: '部分组件无法显示。' });
  await status('部分完成');
  const progress = await repairBatches('applied', 'applied', 'timeout');
  expect(progress.map(row => row.getAttribute('data-batch'))).toEqual(['1', '2', '3']);
  expect(within(progress[2]).getByText('第 3 批')).toBeDefined();
  expect(progress[2].textContent).toContain('修复超时');
  expect(progress[2].textContent).toContain('耗时 1,234 ms');
  const inspector = await openRunSection('生成诊断');
  expect(await inspector.findByText('已有生成诊断。')).toBeDefined();
  click('源码');
  fireEvent.click(screen.getByRole('tab', { name: '有效源码' }));
  expect(screen.getByTestId('model-effective-source').textContent).toBe(`导语${repairSource.slice(2).replace(originalValue, '')}${tail}`);
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('32');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('lets a later cumulative snapshot apply a previously rejected batch and keeps it on cancellation', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2),
    repairPending, repairCandidate, { type: 'repair.records', version: 3, repairs: [modelRepair] },
    { type: 'program.snapshot', program: { ...connection.snapshot(3).program, outputs: ['invalidName'] } });
  await openRunSection('逐批修复');
  await repairBatches('rejected');
  click('源码');
  expect(screen.queryByRole('tab', { name: '有效源码' })).toBeNull();

  connection.send(repairPending, { type: 'repair.records', version: 4, repairs: [modelRepair] }, retainsDeclarations(connection.snapshot(4)));
  await openRunSection('逐批修复');
  await repairBatches('applied', 'pending');
  click('取消');
  await status('已取消');
  await repairBatches('applied');
  click('源码');
  expect(screen.getByRole('tab', { name: '有效源码' })).toBeDefined();
});

it('accepts a fourth repair batch when the server continues repair', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  const [connection] = connections;
  const rejected = { ...repairCandidate, status: 'rejected' };
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2), repairPending, rejected,
    repairPending, rejected, repairPending, rejected, repairPending);
  await openRunSection('逐批修复');
  const [, , , fourth] = await repairBatches('rejected', 'rejected', 'rejected', 'pending');
  expect(fourth.getAttribute('data-batch')).toBe('4');
  const slider = screen.getByRole('slider');
  connection.send(repairCandidate, { type: 'repair.records', version: 3, repairs: [modelRepair] },
    retainsDeclarations(connection.snapshot(3)), { type: 'answer.complete' });
  await status('已完成');
  await repairBatches('rejected', 'rejected', 'rejected', 'applied');
  expect(screen.getByRole('slider')).toBe(slider);
});

it('rejects cumulative records that replace a previously announced model edit', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, repairPending,
    repairCandidate, { type: 'repair.records', version: 2, repairs: [modelRepair] }, connection.snapshot(2));
  await openRunSection('逐批修复');
  await repairBatches('applied');
  connection.send({ type: 'repair.records', version: 3, repairs: [{ ...modelRepair, replacement: 'background="bad"' }] },
    connection.snapshot(3));
  await status('已中断');
  await repairBatches('applied');
  expect(openRunRecord().getByTestId('model-run-error').textContent).toContain('候选与程序快照不匹配');
  click('源码');
  fireEvent.click(screen.getByRole('tab', { name: '有效源码' }));
  expect(screen.getByTestId('model-effective-source').textContent).toBe(repairSource.replace(originalValue, ''));
});

it('shows runtime rejection and keeps the previous interactive preview when a repair candidate cannot commit', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2), repairPending);
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  connection.send(repairCandidate, { type: 'repair.records', version: 3, repairs: [modelRepair] },
    { type: 'program.snapshot', program: { ...connection.snapshot(3).program, outputs: ['invalidName'] } },
    { type: 'answer.complete' });
  await status('部分完成');
  await openRunSection('逐批修复');
  const [progress] = await repairBatches('rejected');
  expect(progress.textContent).toContain('未通过校验');
  click('源码');
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
});

it('按需查看未调用、模型放弃和服务端拒绝，在时序核对试算失败并定位原文', async () => {
  const { connections, fetch } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  click('运行记录');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2),
    { type: 'repair.decision', reason: 'no-safe-edit', line: 2, column: visualRepair.column });
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  connection.send({ ...repairPending, count: 3 },
    { type: 'repair.decision', reason: 'declined', line: 1, column: 1 },
    { type: 'repair.decision', reason: 'invalid-edit', line: 2, column: 1 },
    repairCandidate, { type: 'repair.records', version: 3, repairs: [modelRepair] },
    { type: 'program.snapshot', program: { ...connection.snapshot(3).program, outputs: ['invalidName'] } },
    { type: 'answer.complete', usage: { inputTokens: 1, outputTokens: 2 } });
  await status('部分完成');
  const inspector = within(screen.getByRole('region', { name: '运行记录' }));
  const topDisclosure = await inspector.findByText('修复决策');
  expect(inspector.queryByRole('list', { name: '修复决策列表' })).toBeNull();
  expect(inspector.queryByText('模型放弃修复')).toBeNull();
  fireEvent.click(topDisclosure);
  const decisions = within(await inspector.findByRole('list', { name: '修复决策列表' }));
  expect(decisions.getAllByRole('listitem').map(row => row.textContent)).toEqual([
    `未调用没有可安全编辑的范围第 2 行第 ${visualRepair.column} 列`,
    '已放弃模型放弃修复第 1 行第 1 列', '已拒绝修改越过授权范围第 2 行第 1 列',
  ]);
  fireEvent.click(inspector.getByText('逐批修复'));
  const batches = within(await inspector.findByRole('table', { name: '逐批修复 token 用量' }));
  expect(batches.getByText('未通过校验 · 1 个目标')).toBeDefined();
  expect(batches.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['20', '8']);

  fireEvent.click(inspector.getByText('运行时序'));
  const timeline = within(await inspector.findByRole('list', { name: '运行时序' }));
  select('筛选步骤', '修复与外观恢复');
  const rows = timeline.getAllByRole('listitem');
  expect(rows.map(row => row.querySelector('.experiment-step-title')?.firstElementChild?.textContent)).toEqual([
    '修复决策', '修复进度', '修复决策', '修复决策', '修复进度', '修复记录', '程序快照',
  ]);
  expect(timeline.getByText('修复试算未通过').closest('li')).toBe(rows.at(-1));
  expect(timeline.queryByText('修复已生效')).toBeNull();
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
  expect(fetch).toHaveBeenCalledTimes(1);

  const firstStep = within(rows[0]);
  fireEvent.click(firstStep.getByText('修复决策'));
  const locate = await firstStep.findByRole('button', { name: `定位到第 2 行第 ${visualRepair.column} 列` });
  fireEvent.click(locate);
  const raw = screen.getByTestId('model-raw');
  expect(document.activeElement).toBe(raw);
  expect(raw.textContent).toBe(repairSource);
  expect(raw.querySelector('.model-raw-column')?.textContent).toBe('b');
  expect(screen.queryByRole('tab', { name: '有效源码' })).toBeNull();
});

it('运行时序显示终态独立程序已提交，原界面输入和失败候选记录保留', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2));
  const slider = await screen.findByRole<HTMLInputElement>('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  connection.send(repairPending, repairCandidate, { type: 'repair.records', version: 3, repairs: [modelRepair] },
    { type: 'program.snapshot', program: { ...connection.snapshot(3).program, outputs: ['invalidName'] } },
    { type: 'model.delta', delta: '独立后文' }, { ...retainsDeclarations(connection.snapshot(4)), type: 'repair.baseline' },
    { type: 'answer.complete', usage: { inputTokens: 2, outputTokens: 3 } });
  await status('部分完成');
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
  expect(screen.getByTestId('model-preview').textContent).toContain('86');
  expect(screen.queryByRole('tab', { name: '有效源码' })).toBeNull();

  const inspector = await openRunSection('逐批修复');
  const [failed] = await repairBatches('rejected');
  expect(failed.textContent).toContain('未通过校验');
  expect(inspector.getByText('部分完成')).toBeDefined();
  fireEvent.click(inspector.getByText('运行时序'));
  const timeline = within(await inspector.findByRole('list', { name: '运行时序' }));
  select('筛选步骤', '修复与外观恢复');
  const independent = within(timeline.getByText('独立程序').closest('li')!);
  expect(independent.getByText('V4')).toBeDefined();
  expect(independent.getByText('已提交')).toBeDefined();
  expect(timeline.getByText('修复试算未通过')).toBeDefined();
  expect(timeline.queryByText('修复已生效')).toBeNull();
});

it.each(['failed', 'timeout', 'rejected'])('retains the partial preview when the model request reports %s', async (terminal) => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, connection.snapshot(2), repairPending);
  const slider = await screen.findByRole('slider');
  connection.send({ ...repairCandidate, status: terminal, inputTokens: 0 },
    { type: 'answer.error', partial: true, message: '部分组件无法显示。' });
  await status('部分完成');
  await openRunSection('逐批修复');
  const [row] = await repairBatches(terminal);
  expect(within(row).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '8']);
  click('源码');
  expect(screen.getByRole('slider')).toBe(slider);
  expect(screen.queryByRole('tablist')).toBeNull();
});

it('clears an in-flight model repair on cancel and drops later results after retry', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2), repairPending);
  await openRunSection('逐批修复');
  await repairBatches('pending');
  click('取消');
  await status('已取消');
  await repairBatches();
  const inspector = await openRunSection('运行时序');
  const timeline = within(await inspector.findByRole('list', { name: '运行时序' }));
  select('筛选步骤', '修复与外观恢复');
  fireEvent.click(timeline.getByText('修复进度'));
  expect(await timeline.findByText('等待修复')).toBeDefined();
  expect(screen.getByRole('slider')).toBeDefined();
  click('源码');
  enterQuestion('展示控件');
  click('提交问题');
  expect(screen.getByRole('button', { name: '关闭模型响应' }).getAttribute('aria-expanded')).toBe('true');
  await act(async () => connection.send(repairCandidate, { type: 'repair.records', version: 4, repairs: [modelRepair] }, connection.snapshot(4)));
  connections[1].send({ type: 'answer.start' }, { type: 'model.delta', delta: '另一个回答' }, { type: 'answer.complete' });
  await status('已完成');
  expect(screen.queryByTestId('model-repair-status')).toBeNull();
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByTestId('model-raw').textContent).toBe('另一个回答');
  expect(openRunRecord().queryByText('逐批修复')).toBeNull();
});

it('rejects unexpected upstream usage on a mock stream', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('离线试算');
  click('提交问题');
  connections[0].send({ type: 'answer.start' }, { type: 'answer.complete', usage: { inputTokens: 10, outputTokens: 20 } });
  await status('已中断');
  expect(openRunRecord().getByTestId('model-run-error').textContent).toContain('用量');
  expect(screen.getByTestId('model-error').textContent).toBe('模型未返回可显示的内容。');
});

it('rejects model repair status in offline simulation', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('展示控件');
  click('提交问题');
  connections[0].send({ type: 'answer.start' }, repairPending);
  await status('已中断');
  expect(openRunRecord().getByTestId('model-run-error').textContent).toBe('当前来源不接受模型修复状态。');
  expect(screen.getByTestId('model-error').textContent).toBe('模型未返回可显示的内容。');
  expectConversationHasNoGenerationDetails();
  expect(screen.queryByTestId('model-repair-status')).toBeNull();
});

it('rejects model records without an announced candidate', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  connections[0].send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource },
    { type: 'repair.records', version: 2, repairs: [modelRepair] }, connections[0].snapshot(2));
  await status('已中断');
  expect(openRunRecord().getByTestId('model-run-error').textContent).toContain('模型修复记录缺少对应候选');
  expect(screen.getByTestId('model-error').textContent).toBe('模型未返回可显示的内容。');
  click('源码');
  expect(screen.queryByRole('tab', { name: '有效源码' })).toBeNull();
});

it('retains the previous recovery when a newer snapshot is rejected and clears it on retry', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [first] = connections;
  first.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource },
    { type: 'repair.records', version: 2, repairs: [visualRepair] }, first.snapshot(2));
  const effective = await screen.findByRole('tab', { name: '有效源码' });
  fireEvent.click(effective);
  first.send(repairPending, repairCandidate, { type: 'repair.records', version: 3, repairs: [{
    ...visualRepair, method: 'model', code: 'model.replace', replacement: 'background="bad"',
  }] },
    { type: 'program.snapshot', program: { ...first.snapshot(3).program, outputs: ['invalidName'] } },
    { type: 'diagnostic', stage: 'compile', line: 2, recoverable: true, message: '新版未通过校验。' });
  const inspector = await openRunSection('生成诊断');
  expect(await inspector.findByText('新版未通过校验。')).toBeDefined();
  click('源码');
  expect(screen.getByTestId('model-effective-source').textContent).toBe(repairSource.replace(originalValue, visualRepair.replacement));

  click('取消');
  await status('已取消');
  expect(screen.getByRole('tab', { name: '有效源码' }).getAttribute('aria-selected')).toBe('true');
  enterQuestion('展示控件');
  click('提交问题');
  expect(screen.getByRole('button', { name: '关闭模型响应' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.queryByTestId('model-raw')).toBeNull();
  await act(async () => first.send({ type: 'repair.records', version: 4, repairs: [visualRepair] }, first.snapshot(4)));
  connections[1].send({ type: 'answer.start' }, { type: 'model.delta', delta: '下一次回答' },
    connections[1].snapshot(2), { type: 'answer.complete' });
  await status('已完成');
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByTestId('model-raw').textContent).toBe('下一次回答');
});

it.each([
  { label: '过期版本', version: 2, snapshot: 2, end: visualRepair.end, error: '已过期' },
  { label: '不匹配的快照', version: 3, snapshot: 4, end: visualRepair.end, error: '不匹配' },
  { label: '越界区间', version: 3, snapshot: 3, end: repairSource.length + 1, error: '原文区间无效' },
])('rejects repair records with $label while keeping the committed preview', async ({ version, snapshot, end, error }) => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('展示控件');
  click('提交问题');
  click('打开模型响应');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, { type: 'model.delta', delta: repairSource }, connection.snapshot(2));
  const slider = await screen.findByRole('slider');
  connection.send({ type: 'repair.records', version, repairs: [{ ...visualRepair, end }] }, connection.snapshot(snapshot));
  await status('已中断');
  expect(openRunRecord().getByTestId('model-run-error').textContent).toContain(error);
  expect(screen.queryByTestId('model-error')).toBeNull();
  click('源码');
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.getByRole('slider')).toBe(slider);
});

it.each([false, true])('fails when a partial terminal message has no usable preview (empty snapshot: %s)', async (empty) => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('展示控件');
  click('提交问题');
  const [connection] = connections;
  const program = temperatureReplay[0];
  const snapshots = empty ? [{ type: 'program.snapshot', program: {
    ...program, answerId: connection.request.answerId, root: { ...program.root, children: [] },
  } }] : [];
  connection.send({ type: 'answer.start' }, ...snapshots,
    { type: 'answer.error', message: '部分组件无法显示。', partial: true });
  await status('生成失败');
  expect(screen.getByTestId('model-error').textContent).toBe('模型未返回可显示的内容。');
});

it('拒答保留必要的对话提示，技术详情仍不出现在对话中', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('模拟场景', '拒答');
  enterQuestion('试验拒答');
  click('提交问题');
  connections[0].send({ type: 'answer.start' }, { type: 'answer.error', message: '模拟拒答。' });
  await status('生成失败');
  expect(screen.getByTestId('model-error').textContent).toBe('模拟拒答。');
  expectConversationHasNoGenerationDetails();
});

it('普通连接错误保留必要的对话提示', async () => {
  const fetch = vi.fn(async () => { throw new Error('transport failure'); });
  vi.stubGlobal('fetch', fetch);
  render(<ModelPage />);
  enterQuestion('试验连接中断');
  click('提交问题');
  await status('已中断');
  expect(screen.getByTestId('model-error').textContent).toBe('连接在生成完成前中断。');
  expect(fetch).toHaveBeenCalledTimes(1);
  expectConversationHasNoGenerationDetails();
});

it('真实生成失败后可以恢复本轮问题，保留已有草稿且只在显式提交时联网', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  enterQuestion('原问题');
  click('提交问题');
  const message = 'HTTP 400 · Unsupported custom tool: render_ui';
  connections[0].send({ type: 'answer.start' }, { type: 'answer.error', message: '模型服务拒绝了请求。', providerMessage: message });
  await status('生成失败');
  expect(screen.getByTestId('model-error').textContent).toBe(message);

  const question = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  enterQuestion('新草稿');
  click('恢复本轮问题');
  expect(question.value).toBe('新草稿');
  expect(screen.getByText('输入框已有草稿，请清空后再恢复本轮问题。')).toBeTruthy();
  expect(connections).toHaveLength(1);

  enterQuestion('');
  click('恢复本轮问题');
  expect(question.value).toBe('原问题');
  expect(document.activeElement).toBe(question);
  expect(connections).toHaveLength(1);
  click('提交问题');
  expect(connections[1].request).toMatchObject({ mode: 'live', question: '原问题' });
});

it('cancels the connection, retains the mounted slider, and drops late errors', async () => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('换算温度');
  click('提交问题');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, connection.snapshot(2));
  const slider = await screen.findByRole('slider');
  click('取消');
  expect(connection.signal?.aborted).toBe(true);
  await act(async () => {
    connection.send({ type: 'answer.error', message: '模型请求已取消。' });
  });
  await status('已取消');
  expect(screen.getByRole('slider')).toBe(slider);
  expect(screen.queryByTestId('model-error')).toBeNull();
});

it('keeps the live output verbatim and isolated from the interactive preview across cancellation and retry', async () => {
  const { connections, fetch } = mockAnswerTransport();
  render(<ModelPage />);
  select('回答来源', '真实模式');
  select('输出协议', 'A · 现有 Markdown');
  enterQuestion('展示温度');
  click('提交问题');
  const [first] = connections;
  expect(first.request).toMatchObject({ mode: 'live', protocol: 'legacy' });
  const prefix = '# 温度\r\n\n```js live\n';
  const markup = '<img src="https://example.invalid/test" />\n<Slider';
  first.send({ type: 'answer.start' }, { type: 'model.delta', delta: prefix },
    { type: 'model.delta', delta: '  ' }, first.snapshot(2));
  const raw = await screen.findByTestId('model-raw');
  const slider = await screen.findByRole('slider');
  expect(raw.textContent).toBe(prefix + '  ');
  fireEvent.change(slider, { target: { value: '30' } });
  first.send({ type: 'model.delta', delta: markup }, first.snapshot(4));
  await waitFor(() => expect(screen.getByTestId('model-preview').textContent).toContain('86'));
  expect(raw.textContent).toBe(prefix + '  ' + markup);
  expect(raw.querySelector('img')).toBeNull();
  expect(screen.getByRole('slider')).toBe(slider);
  expect(fetch).toHaveBeenCalledTimes(1);

  click('取消');
  await status('已取消');
  expect(raw.textContent).toBe(prefix + '  ' + markup);
  enterQuestion('展示温度');
  click('提交问题');
  expect(screen.queryByTestId('model-raw')).toBeNull();
  expect(screen.queryByRole('slider')).toBeNull();
  expect(connections[1].request).toMatchObject({ mode: 'live', protocol: 'legacy' });
  await act(async () => first.send({ type: 'model.delta', delta: '迟到的内容' }));
  connections[1].send({ type: 'answer.start' }, { type: 'model.delta', delta: '另一份原文' },
    { type: 'answer.error', message: '模型输出未通过编译。' });
  await status('生成失败');
  expect(screen.getByTestId('model-raw').textContent).toBe('另一份原文');
  select('回答来源', '离线模拟');
  expect(screen.getByTestId('model-raw').textContent).toBe('另一份原文');
  enterQuestion('离线问题');
  click('提交问题');
  expect(connections[2].request).toMatchObject({ mode: 'mock', protocol: 'legacy' });
  connections[2].send({ type: 'answer.start' }, { type: 'model.delta', delta: '禁止混入' });
  await status('已中断');
  expect(screen.queryByTestId('model-raw')).toBeNull();
});

it.each([
  { type: 'answer.complete' },
  { type: 'answer.error', message: '部分组件无法显示。', partial: true },
])('reports a final runtime rejection without showing generated identifiers ($type)', async (terminal) => {
  const { connections } = mockAnswerTransport();
  render(<ModelPage />);
  enterQuestion('换算温度');
  click('提交问题');
  const [connection] = connections;
  connection.send({ type: 'answer.start' }, connection.snapshot(2));
  const slider = await screen.findByRole('slider');

  const { program } = connection.snapshot(3);
  connection.send({ type: 'program.snapshot', program: {
    ...program, outputs: ['privateMarker'], targets: temperatureReplay[1].targets,
  } }, terminal);

  await status('生成失败');
  expect(screen.getByRole('slider')).toBe(slider);
  const error = openRunRecord().getByTestId('model-run-error');
  expect(error.textContent).toContain('本地运行校验');
  expect(error.textContent).not.toContain('privateMarker');
  expect(screen.queryByTestId('model-error')).toBeNull();
  expect(screen.queryByTestId('model-diagnostic')).toBeNull();
});
