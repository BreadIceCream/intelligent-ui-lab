// @vitest-environment jsdom

import { componentTypes, type ModelRequest, type Scalar } from '@iui/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { temperatureReplay } from '../../../../fixtures/runtime';
import { ModelPage } from './ModelPage';

vi.mock('../runtime-engine', async (importOriginal) => ({
  ...await importOriginal<typeof import('../runtime-engine')>(),
  WorkerEngine: class {
    async evaluate(_source: string, state: Readonly<Record<string, Scalar>>, outputs: readonly string[]) {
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
            return { type: 'program.snapshot', program: { ...temperatureReplay[version - 1], answerId } };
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
  fireEvent.click(screen.getByRole('option', { name: option }));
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('offers the evaluation prompt only in a blank live draft and submits only the edited text', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' });
  const tab = { key: 'Tab' };
  expect(fireEvent.keyDown(field, tab)).toBe(true);
  expect(field.placeholder).not.toContain('Agent Evaluation Lab');
  enterQuestion('离线草稿');
  select('回答来源', '真实模式');
  const example = field.placeholder;
  expect(example.length).toBeLessThanOrEqual(500);
  for (const name of componentTypes) expect(example).not.toContain(name);
  expect(example).not.toMatch(/JSX|JavaScript|js live|组件|围栏|代码|useState/i);
  for (const term of ['Agent Evaluation Lab', '两列', '100 项任务', '4 路并发', '30 美元', '立即更新', '费用占比', '恢复默认设置']) {
    expect(example).toContain(term);
  }
  expect(field.value).toBe('');
  for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey', 'isComposing']) {
    expect(fireEvent.keyDown(field, { ...tab, [modifier]: true })).toBe(true);
    expect(field.value).toBe('');
  }
  click('提交问题');
  expect(screen.getByRole('alert')).toBeDefined();
  field.focus();
  expect(fireEvent.keyDown(field, tab)).toBe(false);
  expect(field.value).toBe(example);
  expect(document.activeElement).toBe(field);
  expect(screen.queryByRole('alert')).toBeNull();
  const edited = example.replace('30 美元', '45 美元');
  expect(edited).not.toBe(example);
  enterQuestion(edited);
  expect(fireEvent.keyDown(field, tab)).toBe(true);
  select('回答来源', '离线模拟');
  expect(field.value).toBe('离线草稿');
  select('回答来源', '真实模式');
  expect(field.value).toBe(edited);
  expect(fetch).not.toHaveBeenCalled();
  click('提交问题');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(connections[0].request).toMatchObject({ mode: 'live', question: edited });
  connections[0].send({ type: 'answer.start' }, { type: 'answer.complete' });
  await status('已完成');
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
  click('提交问题');
  expect(fetch).toHaveBeenCalledTimes(1);
  const [offline] = connections;
  expect(offline.request).toEqual({ answerId: expect.any(String), mode: 'mock', scenario: 'prose', question });
  offline.send({ type: 'answer.start' }, offline.snapshot(1), { type: 'answer.complete' });
  await status('已完成');

  select('回答来源', '真实模式');
  expect(screen.getByText(/可能产生费用/)).toBeDefined();
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '问题' }).value).toBe('');
  expect(screen.queryByRole('combobox', { name: '模拟场景' })).toBeNull();
  expect(screen.getByTestId('model-source').textContent).toBe('离线模拟');
  expect(fetch).toHaveBeenCalledTimes(1);

  enterQuestion('明确提交的真实问题');
  click('提交问题');
  const live = connections[1];
  expect(live.request).toEqual({ answerId: expect.any(String), mode: 'live', question: '明确提交的真实问题' });
  expect(live.request.answerId).not.toBe(offline.request.answerId);
  live.send({ type: 'answer.start' }, { type: 'answer.error', message: '真实模型尚未启用。' });
  await status('生成失败');
  expect(screen.getByTestId('model-error').textContent).toBe('真实模型尚未启用。');
  expect(screen.getByTestId('model-source').textContent).toBe('真实模式');
});

it('shows compilation details while keeping the last answer interactive and isolating the next question', async () => {
  const { fetch, connections } = mockAnswerTransport();
  render(<ModelPage />);
  select('模拟场景', '语法错误');
  enterQuestion('换算温度');
  click('提交问题');
  const [first] = connections;
  const preview = within(screen.getByTestId('model-preview'));
  first.send({ type: 'answer.start' }, first.snapshot(2));
  const slider = await preview.findByRole('slider');
  fireEvent.change(slider, { target: { value: '30' } });
  first.send(
    { type: 'diagnostic', stage: 'compile', line: 5, message: '声明无法编译。' },
    { type: 'answer.error', message: '模型输出未通过编译。' },
  );
  await status('生成失败');
  expect(screen.getByTestId('model-error').textContent).toBe('模型输出未通过编译。');
  expect(screen.getByTestId('model-diagnostic').textContent).toContain('第 5 行');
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
  next.send({ type: 'answer.start' }, next.snapshot(2), { type: 'answer.complete' });
  await status('已完成');
  expect(preview.getByRole<HTMLInputElement>('slider').value).toBe('20');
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
  enterQuestion('展示温度');
  click('提交问题');
  const [first] = connections;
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
  click('提交问题');
  expect(screen.queryByTestId('model-raw')).toBeNull();
  expect(screen.queryByRole('slider')).toBeNull();
  await act(async () => first.send({ type: 'model.delta', delta: '迟到的内容' }));
  connections[1].send({ type: 'answer.start' }, { type: 'model.delta', delta: '另一份原文' },
    { type: 'answer.error', message: '模型输出未通过编译。' });
  await status('生成失败');
  expect(screen.getByTestId('model-raw').textContent).toBe('另一份原文');
  select('回答来源', '离线模拟');
  expect(screen.getByTestId('model-raw').textContent).toBe('另一份原文');
  enterQuestion('离线问题');
  click('提交问题');
  connections[2].send({ type: 'answer.start' }, { type: 'model.delta', delta: '禁止混入' });
  await status('已中断');
  expect(screen.queryByTestId('model-raw')).toBeNull();
});

it('reports a final runtime rejection without showing generated identifiers in the error', async () => {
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
  } }, { type: 'answer.complete' });

  await status('生成失败');
  expect(screen.getByRole('slider')).toBe(slider);
  expect(screen.getByTestId('model-error').textContent).toContain('本地运行校验');
  expect(screen.getByTestId('model-error').textContent).not.toContain('privateMarker');
  expect(screen.queryByTestId('model-diagnostic')).toBeNull();
});
