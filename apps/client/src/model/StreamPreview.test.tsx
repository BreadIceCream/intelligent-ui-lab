// @vitest-environment jsdom

import { RuntimeController } from '@iui/runtime';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { authorProgram, type SampleNode } from '../../../../fixtures/author-program';
import { temperatureReplay } from '../../../../fixtures/runtime';
import { temperatureReplayPlans } from '../../../../fixtures/runtime-authoring';
import { QuickJSTestWorker } from '../runtime/quickjs-test-worker';
import { StreamPreview } from './StreamPreview';

const controllers = new Set<RuntimeController>();
const nativeAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');

afterEach(() => {
  cleanup();
  for (const controller of controllers) controller.dispose();
  controllers.clear();
  if (nativeAnimate) Object.defineProperty(Element.prototype, 'animate', nativeAnimate);
  else Reflect.deleteProperty(Element.prototype, 'animate');
  vi.unstubAllGlobals();
});

function createRuntime() {
  const controller = new RuntimeController(temperatureReplay[0].answerId, new QuickJSTestWorker());
  controllers.add(controller);
  return controller;
}

function recordAnimations() {
  const entries: Array<{ element: Element; frames: Keyframe[]; options: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }> = [];
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value(this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
      const animation = { oncancel: () => {}, cancel: vi.fn(() => animation.oncancel()) };
      entries.push({ element: this, frames, options, cancel: animation.cancel });
      return animation;
    },
  });
  return entries;
}

async function apply(controller: RuntimeController, index: number) {
  await act(async () => {
    expect(await controller.apply(temperatureReplay[index])).toEqual({ status: 'committed' });
  });
}

it('同一容器增量进入时只渐显新内容，原输入保持焦点与数值', async () => {
  const animations = recordAnimations();
  const controller = createRuntime();
  const { rerender, container } = render(<StreamPreview controller={controller} phase="running" visible preview={null} error={null} />);
  await apply(controller, 1);
  const slider = screen.getByRole<HTMLInputElement>('slider');
  const sliderArrival = animations.find(({ element }) => element.contains(slider));
  expect(sliderArrival?.options.delay).toBe(0);
  expect(sliderArrival?.frames[0]).toEqual({ opacity: 0.48 });

  await act(async () => {
    slider.focus();
    fireEvent.change(slider, { target: { value: '30' } });
  });
  const count = animations.length;
  await apply(controller, 2);
  expect(animations).toHaveLength(count);
  await apply(controller, 3);
  const arrivals = animations.slice(count);
  const reading = container.querySelector('.iui-value');
  expect(reading?.textContent).toBe('86 °F');
  expect(arrivals).toHaveLength(1);
  expect(arrivals[0].element.contains(reading)).toBe(true);
  expect(arrivals[0].frames[0]).toEqual({ opacity: 0.32, translate: '0 3px' });
  expect(screen.getByRole('slider')).toBe(slider);
  expect(slider.value).toBe('30');
  expect(document.activeElement).toBe(slider);

  rerender(<StreamPreview controller={controller} phase="cancelled" visible preview={null} error={null} />);
  expect(arrivals[0].cancel).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(slider);
});

it('立即完成的回答可以渐入，切换回来与减少动效时不重播', async () => {
  const animations = recordAnimations();
  const controller = createRuntime();
  await apply(controller, 0);
  const { rerender } = render(<StreamPreview controller={controller} phase="complete" visible preview={null} error={null} />);
  expect(screen.getByText('温度换算')).toBeTruthy();
  expect(animations.length).toBeGreaterThan(0);
  const initial = animations.length;

  rerender(<StreamPreview controller={controller} phase="complete" visible={false} preview={null} error={null} />);
  expect(animations.every(({ cancel }) => cancel.mock.calls.length === 1)).toBe(true);
  rerender(<StreamPreview controller={controller} phase="complete" visible preview={null} error={null} />);
  expect(animations).toHaveLength(initial);

  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  await apply(controller, 1);
  expect(screen.getByRole('slider')).toBeTruthy();
  expect(animations).toHaveLength(initial);
});

it('成批到达的透明布局分组逐个出现，有界的错峰覆盖所有标题', async () => {
  const animations = recordAnimations();
  const controller = createRuntime();
  render(<StreamPreview controller={controller} phase="running" visible preview={null} error={null} />);
  await apply(controller, 0);
  const count = animations.length;
  const baseline = temperatureReplayPlans[0];
  const children = Array.from({ length: 5 }, (_, index): SampleNode => ({
    id: `batch-${index}`, type: 'Row', props: {}, children: [{
      id: `heading-${index}`, type: 'Heading', props: { content: `批次 ${index + 1}` },
    }],
  }));
  await act(async () => {
    expect(await controller.apply(authorProgram({ ...baseline, version: 2, root: {
      ...baseline.root, children: [...baseline.root.children, { id: 'batches', type: 'Box', props: {}, children }],
    } }))).toEqual({ status: 'committed' });
  });
  const added = animations.slice(count);
  expect(added.map(({ element }) => element.textContent)).toEqual(children.map((_, index) => `批次 ${index + 1}`));
  expect(added.map(({ options }) => options.delay)).toEqual([0, 32, 64, 96, 128]);
});

it('已有正文只更新文字，不对追加段落重复播放组件渐入', async () => {
  const animations = recordAnimations();
  const controller = createRuntime();
  const baseline = temperatureReplayPlans[0];
  const first: SampleNode = { id: 'prose', type: 'Markdown', props: { content: '第一段正文' } };
  render(<StreamPreview controller={controller} phase="running" visible preview={null} error={null} />);
  await act(async () => {
    expect(await controller.apply(authorProgram({ ...baseline, root: { ...baseline.root, children: [first] } })))
      .toEqual({ status: 'committed' });
  });
  const paragraph = screen.getByText('第一段正文');
  const count = animations.length;
  await act(async () => {
    expect(await controller.apply(authorProgram({ ...baseline, version: 2, root: {
      ...baseline.root, children: [{ ...first, props: { content: '第一段正文\n\n第二段正文' } }],
    } }))).toEqual({ status: 'committed' });
  });
  expect(screen.getByText('第一段正文')).toBe(paragraph);
  expect(screen.getByText('第二段正文')).toBeTruthy();
  expect(animations).toHaveLength(count);
});

it('未封口正文一旦可见，后续空提交也不会再显示等待', async () => {
  const controller = createRuntime();
  const { rerender } = render(<StreamPreview controller={controller} phase="running" visible preview={null} error={null} />);
  expect(screen.getByText('正在生成').getAttribute('aria-hidden')).toBe('true');
  rerender(<StreamPreview controller={controller} phase="running" visible preview={{ version: 0, text: '已收到正文' }} error={null} />);
  expect(screen.getByText('已收到正文')).toBeTruthy();
  expect(screen.queryByText('正在生成')).toBeNull();
  const program = temperatureReplayPlans[0];
  await act(async () => {
    expect(await controller.apply(authorProgram({ ...program, root: { ...program.root, children: [] } })))
      .toEqual({ status: 'committed' });
  });
  expect(screen.queryByText('已收到正文')).toBeNull();
  expect(screen.queryByText('正在生成')).toBeNull();
});

it('查阅后等待与源码到达分开提示，重复查阅及停止清理计时', () => {
  const controller = createRuntime();
  vi.useFakeTimers();
  try {
    const props = { controller, phase: 'running', visible: true, error: null, preview: null, afterLookup: true } as const;
    const { rerender, container } = render(<StreamPreview {...props} />);
    const waiting = () => container.querySelector('.model-waiting')?.textContent;
    expect(waiting()).toContain('正在生成回答');
    act(() => vi.advanceTimersByTime(6000));
    expect(waiting()).toContain('6 秒');
    rerender(<StreamPreview {...props} lookingUp />);
    expect(waiting()).toBeUndefined();
    rerender(<StreamPreview {...props} />);
    expect(waiting()).not.toContain('6 秒');
    rerender(<StreamPreview {...props} receiving />);
    expect(waiting()).toContain('正在准备界面');
    rerender(<StreamPreview {...props} phase="cancelled" />);
    expect(waiting()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
