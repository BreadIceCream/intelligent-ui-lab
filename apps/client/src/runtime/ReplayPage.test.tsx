// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Scalar } from '@iui/protocol';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { temperatureReplay } from '../../../../fixtures/runtime';
import { ReplayPage } from './ReplayPage';

const disposeEngine = vi.hoisted(() => vi.fn());

vi.mock('../runtime-engine', async (importOriginal) => {
  const originals = await importOriginal<typeof import('../runtime-engine')>();
  return {
    ...originals,
    WorkerEngine: class {
      async evaluate(source: string, state: Readonly<Record<string, Scalar>>, names: readonly string[]) {
        if (source.includes('1 / 0')) throw new Error('test execution failure');
        const values = { fahrenheit: Number(state.s1) * 1.8 + 32, explanation: '' };
        return Object.fromEntries(names.map((name) => [name, values[name as keyof typeof values]]));
      }

      dispose() {
        disposeEngine();
      }
    },
  };
});

afterEach(() => {
  cleanup();
  disposeEngine.mockClear();
  vi.useRealTimers();
});

function answer(name = '回答') {
  return within(screen.getByRole('article', { name }));
}

function choose(name: string) {
  const scenes = within(screen.getByRole('group', { name: '回放场景' }));
  fireEvent.click(scenes.getByRole('button', { name }));
}

function advance(view = answer()) {
  fireEvent.click(view.getByRole('button', { name: '推进下一版' }));
}

function read(view: ReturnType<typeof answer>, key: string) {
  return JSON.parse(view.getByTestId(`runtime-${key}`).textContent ?? 'null');
}

function expectVersion(version: number, view = answer()) {
  expect(view.getByTestId('runtime-version').textContent).toBe(`V${version}`);
}

describe('ReplayPage', () => {
  it('aligns the timeline with a manual version jump, then advances to the next newer version', async () => {
    render(<ReplayPage />);
    const view = answer();
    await waitFor(() => expectVersion(1, view));
    fireEvent.click(view.getByText('快照检查器'));
    const editor = view.getByRole('textbox', { name: '程序快照 JSON' });
    fireEvent.change(editor, { target: { value: JSON.stringify(temperatureReplay[2]) } });
    fireEvent.click(view.getByRole('button', { name: '提交候选' }));
    await waitFor(() => expectVersion(3, view));
    const timeline = view.getByRole('list', { name: '快照顺序' });
    expect(timeline.querySelector('[aria-current="step"]')?.textContent).toContain('V3');
    expect(view.getByText('下一步：显示换算结果')).toBeDefined();
    advance(view);
    await waitFor(() => expectVersion(4, view));
  });

  it('advances the temperature program with one slider instance and keeps it interactive at the end', async () => {
    render(<ReplayPage />);
    const view = answer();
    await waitFor(() => expectVersion(1, view));
    expect(view.queryByRole('slider')).toBeNull();

    advance(view);
    await waitFor(() => expectVersion(2, view));
    const slider = view.getByRole<HTMLInputElement>('slider', { name: '摄氏温度' });
    expect(slider.value).toBe('20');
    fireEvent.change(slider, { target: { value: '30' } });
    await waitFor(() => expect(read(view, 'state')).toEqual({ s1: 30 }));
    expect(read(view, 'last-event')).toEqual({ type: 'change', nodeId: 'n2', eventId: 'event_1', value: 30 });

    advance(view);
    await waitFor(() => expectVersion(3, view));
    expect(read(view, 'outputs')).toEqual({ fahrenheit: 86 });
    expect(view.getByTestId('runtime-preview').textContent).not.toContain('86 °F');
    expect(view.getByRole('slider')).toBe(slider);

    advance(view);
    await waitFor(() => expectVersion(4, view));
    expect(view.getByTestId('runtime-preview').textContent).toContain('86 °F');
    expect(view.getByRole('slider')).toBe(slider);
    fireEvent.change(slider, { target: { value: '100' } });
    await waitFor(() => expect(view.getByTestId('runtime-preview').textContent).toContain('212 °F'));
    expect(view.getByRole<HTMLButtonElement>('button', { name: '推进下一版' }).disabled).toBe(true);
    expect(read(view, 'event-count')).toBe(2);
  });

  it('schedules one advance at a time and cancels a queued advance on reset', async () => {
    vi.useFakeTimers();
    await act(async () => { render(<ReplayPage />); });
    const view = answer();
    expectVersion(1, view);

    await act(async () => { fireEvent.click(view.getByRole('button', { name: '2 秒后推进' })); });
    expect(view.getByRole('button', { name: '取消延时推进' })).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
    expectVersion(1, view);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expectVersion(2, view);

    await act(async () => { fireEvent.click(view.getByRole('button', { name: '2 秒后推进' })); });
    await act(async () => { fireEvent.click(view.getByRole('button', { name: '重置回放' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expectVersion(1, view);
    expect(read(view, 'event-count')).toBe(0);
  });

  it('resets only the selected answer and releases every engine, including in Strict Mode', async () => {
    const view = render(<StrictMode><ReplayPage /></StrictMode>);
    choose('双回答');
    const a = answer('回答 A');
    const b = answer('回答 B');
    await waitFor(() => expectVersion(1, a));
    await waitFor(() => expectVersion(1, b));

    advance(a);
    advance(b);
    await waitFor(() => expectVersion(2, a));
    await waitFor(() => expectVersion(2, b));
    const bSlider = b.getByRole<HTMLInputElement>('slider');
    fireEvent.change(a.getByRole('slider'), { target: { value: '35' } });
    await waitFor(() => expect(read(a, 'state')).toEqual({ s1: 35 }));
    expect(read(b, 'state')).toEqual({ s1: 20 });

    disposeEngine.mockClear();
    fireEvent.click(a.getByRole('button', { name: '重置回放' }));
    await waitFor(() => expectVersion(1, a));
    expectVersion(2, b);
    expect(b.getByRole('slider')).toBe(bSlider);
    expect(read(b, 'state')).toEqual({ s1: 20 });
    expect(disposeEngine).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(disposeEngine).toHaveBeenCalledTimes(3);
  });

  it('keeps the last committed answer interactive through the failed step and repairs the same version', async () => {
    render(<ReplayPage />);
    choose('失败恢复');
    const view = answer();
    await waitFor(() => expectVersion(2, view));
    const slider = view.getByRole<HTMLInputElement>('slider');

    advance(view);
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('$.source'));
    expectVersion(2, view);
    expect(view.getByRole('slider')).toBe(slider);
    fireEvent.change(slider, { target: { value: '35' } });
    await waitFor(() => expect(read(view, 'state')).toEqual({ s1: 35 }));

    advance(view);
    await waitFor(() => expectVersion(3, view));
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByRole('slider')).toBe(slider);
    expect(view.getByTestId('runtime-preview').textContent).toContain('95 °F');
  });

  it('accepts a manual first failure and permits repair and duplicate submission in the inspector', async () => {
    render(<ReplayPage />);
    const view = answer();
    await waitFor(() => expectVersion(1, view));
    fireEvent.click(view.getByText('快照检查器'));

    const edit = view.getByRole<HTMLTextAreaElement>('textbox', { name: '程序快照 JSON' });
    const bad = { ...temperatureReplay[0], answerId: 'wrong-answer' };
    fireEvent.change(edit, { target: { value: JSON.stringify(bad) } });
    fireEvent.click(view.getByRole('button', { name: '从空回答提交' }));
    await waitFor(() => expect(view.getByRole('alert')).toBeDefined());
    expectVersion(0, view);
    expect(view.getByTestId('runtime-preview').textContent).toContain('暂无可预览的已提交快照');

    fireEvent.click(view.getByRole('button', { name: '加载下一版快照' }));
    fireEvent.click(view.getByRole('button', { name: '提交候选' }));
    await waitFor(() => expectVersion(1, view));
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: '提交候选' }));
    await waitFor(() => expect(view.getByTestId('runtime-snapshot-status').textContent).toContain('已忽略'));
    expectVersion(1, view);
  });
});
