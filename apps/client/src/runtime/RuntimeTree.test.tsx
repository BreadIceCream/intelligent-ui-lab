// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RuntimeController, type ExecutionEngine, type Values } from '@iui/runtime';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { multiControlReplay, temperatureReplay } from '../../../../fixtures/runtime';
import { rendererRegistry } from '../../../../packages/renderer-react/src/tree-renderer';
import { RuntimeTree } from './RuntimeTree';

type DeferredEvaluation = {
  state: Readonly<Values>;
  complete(): void;
  fail(): void;
};

const controllers = new Set<RuntimeController>();

afterEach(() => {
  cleanup();
  controllers.forEach((controller) => controller.dispose());
  controllers.clear();
});

function fixtureOutputs(state: Readonly<Values>, outputs: readonly string[]): Values {
  const values: Values = {
    fahrenheit: Number(state.s1) * 1.8 + 32,
    total: 96,
    noteText: state.note ? `备注：${state.note}` : '尚未填写备注。',
    noteColor: state.note ? 'primary' : 'secondary',
    resetDisabled: state.quantity === 2,
  };
  return Object.fromEntries(outputs.map((name) => [name, values[name]]));
}

async function setupRuntime(program: { answerId: string }) {
  const requests: DeferredEvaluation[] = [];
  let delayed = false;
  const engine: ExecutionEngine = {
    async evaluate(_source, state, outputNames) {
      const outputs = fixtureOutputs(state, outputNames);
      if (!delayed) return outputs;
      return new Promise((resolve, reject) => {
        requests.push({
          state,
          complete: () => resolve(outputs),
          fail: () => reject(new Error('fixture failure')),
        });
      });
    },
    dispose() {},
  };
  const controller = new RuntimeController(program.answerId, engine);
  controllers.add(controller);
  expect(await controller.apply(program)).toEqual({ status: 'committed' });
  return { controller, requests, delay() { delayed = true; } };
}

function findNote() {
  return screen.getByRole<HTMLInputElement>('textbox', { name: '采购备注' });
}

function findTemperature() {
  return screen.getByRole<HTMLInputElement>('slider', { name: '摄氏温度' });
}

describe('RuntimeTree', () => {
  test('输入临时回显和回滚复用无关容器，后续版本拒绝旧回调并接受新输入', async () => {
    const [initial, withHint] = multiControlReplay;
    const { controller, requests, delay } = await setupRuntime(initial);
    const renderRow = vi.spyOn(rendererRegistry, 'Row');
    const renderInput = vi.spyOn(rendererRegistry, 'Input');
    try {
      const { rerender } = render(<RuntimeTree controller={controller} />);
      const input = findNote();
      const initialHandler = renderInput.mock.calls[0][1].onEvent;
      expect(renderRow).toHaveBeenCalledTimes(1);
      delay();

      fireEvent.change(input, { target: { value: '暂存备注' } });
      expect(input.value).toBe('暂存备注');
      expect(renderRow).toHaveBeenCalledTimes(1);
      expect(renderInput.mock.calls[1][1].onEvent).toBe(initialHandler);
      rerender(<RuntimeTree controller={controller} />);
      expect(renderInput).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(requests).toHaveLength(1));
      await act(async () => { requests[0].fail(); });
      expect(input.value).toBe('');
      expect(renderRow).toHaveBeenCalledTimes(1);

      const nextVersion = controller.apply(withHint);
      await waitFor(() => expect(requests).toHaveLength(2));
      await act(async () => { requests[1].complete(); await nextVersion; });
      const event = { type: 'input', nodeId: 'order-note', eventId: 'update_note', value: '过期备注' } as const;
      await act(async () => { initialHandler(event); });
      expect(requests).toHaveLength(2);
      expect(findNote()).toBe(input);

      fireEvent.change(input, { target: { value: '当前版本备注' } });
      await waitFor(() => expect(requests).toHaveLength(3));
      await act(async () => { requests[2].complete(); });
      expect(controller.getSnapshot().state.note).toBe('当前版本备注');
    } finally {
      renderRow.mockRestore();
      renderInput.mockRestore();
    }
  });

  test('慢求值期间连续输入中文，较早提交不会覆盖较新的值', async () => {
    const { controller, requests, delay } = await setupRuntime(multiControlReplay[0]);
    render(<RuntimeTree controller={controller} />);
    const input = findNote();
    input.focus();
    delay();

    fireEvent.change(input, { target: { value: '云' } });
    expect(input.value).toBe('云');
    await waitFor(() => expect(requests).toHaveLength(1));
    fireEvent.change(input, { target: { value: '云南咖啡' } });
    input.setSelectionRange(1, 3);
    expect(input.value).toBe('云南咖啡');
    expect(controller.getSnapshot().state.note).toBe('');

    await act(async () => { requests[0].complete(); });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests.map(({ state }) => state.note)).toEqual(['云', '云南咖啡']);
    expect(controller.getSnapshot().state.note).toBe('云');
    expect(input.value).toBe('云南咖啡');
    expect(screen.getByText('备注：云')).toBeDefined();
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);

    await act(async () => { requests[1].complete(); });
    expect(findNote()).toBe(input);
    expect(input.value).toBe('云南咖啡');
    expect(screen.getByText('备注：云南咖啡')).toBeDefined();
    expect(controller.getSnapshot().eventCount).toBe(2);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
  });

  test('较早失败保留后续输入，最新失败恢复已提交的值和焦点', async () => {
    const { controller, requests, delay } = await setupRuntime(multiControlReplay[0]);
    render(<RuntimeTree controller={controller} />);
    const input = findNote();
    input.focus();
    delay();

    fireEvent.change(input, { target: { value: '星' } });
    fireEvent.change(input, { target: { value: '星期五' } });
    await waitFor(() => expect(requests).toHaveLength(1));
    await act(async () => { requests[0].fail(); });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(input.value).toBe('星期五');
    expect(controller.getSnapshot().eventCount).toBe(0);

    await act(async () => { requests[1].fail(); });
    expect(controller.getSnapshot().diagnostic?.phase).toBe('evaluation');
    expect(controller.getSnapshot().state.note).toBe('');
    expect(findNote()).toBe(input);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: '周五收货' } });
    await waitFor(() => expect(requests).toHaveLength(3));
    await act(async () => { requests[2].complete(); });
    expect(input.value).toBe('周五收货');
    expect(controller.getSnapshot().diagnostic).toBeNull();
    expect(controller.getSnapshot().eventCount).toBe(1);
  });

  test('输入框前插入兄弟节点时保留原实例与选区', async () => {
    const [initial, withHint] = multiControlReplay;
    const { controller } = await setupRuntime(initial);
    render(<RuntimeTree controller={controller} />);
    const input = findNote();
    await act(async () => { fireEvent.change(input, { target: { value: '上午预约收货' } }); });
    input.focus();
    input.setSelectionRange(2, 4);

    await act(async () => { expect(await controller.apply(withHint)).toEqual({ status: 'committed' }); });
    expect(screen.getByText(/采购三份或更多时/)).toBeDefined();
    expect(findNote()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4]);
    expect(input.value).toBe('上午预约收货');
  });

  test('拖动期间可追加结果并保留滑块实例与新读数', async () => {
    const [, controls, formula, result] = temperatureReplay;
    const { controller } = await setupRuntime(controls);
    render(<RuntimeTree controller={controller} />);
    const slider = findTemperature();
    slider.focus();
    fireEvent.pointerDown(slider);
    await act(async () => { fireEvent.change(slider, { target: { value: '30' } }); });
    await act(async () => { await controller.apply(formula); });
    await act(async () => { await controller.apply(result); });
    expect(findTemperature()).toBe(slider);
    expect(slider.value).toBe('30');
    expect(document.activeElement).toBe(slider);
    expect(screen.getByText('86')).toBeDefined();

    await act(async () => { fireEvent.change(slider, { target: { value: '35' } }); });
    fireEvent.pointerUp(slider);
    expect(slider.value).toBe('35');
    expect(screen.getByText('95')).toBeDefined();
    expect(controller.getSnapshot().eventCount).toBe(2);
  });

  test('滑块即时回显，程序读数和线性来源读数只读取已提交的值', async () => {
    const result = temperatureReplay[3];
    const program = {
      ...result,
      root: {
        ...result.root,
        children: [...result.root.children, { id: 'celsius-value', type: 'Value', props: { source: 'n2', unit: '°C' } }],
      },
    };
    const { controller, requests, delay } = await setupRuntime(program);
    const { container } = render(<RuntimeTree controller={controller} />);
    const slider = findTemperature();
    const readings = () => Array.from(container.querySelectorAll('.iui-value'), (node) => node.textContent);
    delay();

    fireEvent.change(slider, { target: { value: '30' } });
    expect(slider.value).toBe('30');
    expect(readings()).toEqual(['41 °F', '5 °C']);
    await waitFor(() => expect(requests).toHaveLength(1));
    await act(async () => { requests[0].complete(); });
    expect(readings()).toEqual(['86 °F', '30 °C']);
  });

  test('替换控制器后，旧请求的收尾不会清除当前控制器的输入', async () => {
    const old = await setupRuntime(multiControlReplay[0]);
    const current = await setupRuntime(multiControlReplay[0]);
    const { rerender } = render(<RuntimeTree controller={old.controller} />);
    old.delay();
    fireEvent.change(findNote(), { target: { value: '旧回答的备注' } });
    await waitFor(() => expect(old.requests).toHaveLength(1));

    rerender(<RuntimeTree controller={current.controller} />);
    const input = findNote();
    expect(input.value).toBe('');
    current.delay();
    fireEvent.change(input, { target: { value: '当前回答的备注' } });
    await waitFor(() => expect(current.requests).toHaveLength(1));
    await act(async () => { old.requests[0].complete(); });
    expect(input.value).toBe('当前回答的备注');

    await act(async () => { current.requests[0].complete(); });
    expect(current.controller.getSnapshot().state.note).toBe('当前回答的备注');
  });
});
