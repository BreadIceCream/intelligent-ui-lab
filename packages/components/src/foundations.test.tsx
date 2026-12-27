// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Alert, AspectRatio, ScrollArea, Skeleton, Spacer, Spinner, Stack } from './foundations';
import { Dialog, Popover, Tooltip } from './layers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mockViewport() {
  // JSDOM 不做布局，给定位器一个有尺寸的视口与可见的触发器。
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('html, body, .iui-dialog-viewport')) return new DOMRect(0, 0, 375, 800);
    if (this.matches('dialog, .iui-dialog-panel, .iui-dialog-content')) return new DOMRect(32, 32, 307, 520);
    return new DOMRect(132, 80, 80, 40);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getBoundingClientRect().width;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getBoundingClientRect().height;
  });
}

it('以稳定顺序组合布局，并提供可键盘进入的命名滚动区域', () => {
  const { container } = render(
    <Stack>
      <Spacer />
      <ScrollArea label="采购条目">
        <AspectRatio><p>原始内容</p></AspectRatio>
      </ScrollArea>
      <Stack direction="row" gap="none" padding="lg" align="end" justify="between" wrap>
        <p>左侧内容</p>
        <Spacer size="sm" orientation="horizontal" grow />
        <ScrollArea label="补充说明" height="lg">
          <AspectRatio ratio="4:3"><p>复核内容</p></AspectRatio>
        </ScrollArea>
      </Stack>
    </Stack>,
  );
  const [outer, inner] = container.querySelectorAll<HTMLElement>('.iui-stack');
  expect(outer.dataset.direction).toBe('column');
  expect(outer.dataset.wrap).toBe('false');
  expect(inner.dataset).toMatchObject({
    direction: 'row', gap: 'none', padding: 'lg', align: 'end', justify: 'between', wrap: 'true',
  });
  expect(inner.children[0].textContent).toBe('左侧内容');
  const [vertical, horizontal] = container.querySelectorAll<HTMLElement>('.iui-spacer');
  expect(vertical.dataset).toMatchObject({ size: 'md', orientation: 'vertical', grow: 'false' });
  expect(vertical.getAttribute('aria-hidden')).toBe('true');
  expect(horizontal.dataset).toMatchObject({ size: 'sm', orientation: 'horizontal', grow: 'true' });
  const defaultArea = screen.getByRole('region', { name: '采购条目' });
  expect(defaultArea.getAttribute('data-height')).toBe('md');
  expect(defaultArea.tabIndex).toBe(0);
  expect(within(defaultArea).getByText('原始内容').parentElement?.dataset.ratio).toBe('16:9');
  const customArea = screen.getByRole('region', { name: '补充说明' });
  expect(customArea.getAttribute('data-height')).toBe('lg');
  expect(within(customArea).getByText('复核内容').parentElement?.dataset.ratio).toBe('4:3');
});

it('反馈提供默认状态、自定义外观和可访问名称', () => {
  render(
    <>
      <Spinner label="整理报价" />
      <Spinner label="同步已选项" size="lg" tone="accent" />
      <Skeleton label="加载库存" />
      <Skeleton label="加载计划" lines={6} size="sm" animate={false} />
      <Alert content="将显示最近数据。" />
      <Alert title="报价已更新" content="新价格已生效。" tone="success" />
      <Alert title="库存不足" content="请调整数量。" tone="danger" />
    </>,
  );
  const spinner = screen.getByText('整理报价');
  expect(spinner.dataset).toMatchObject({ size: 'md', tone: 'neutral' });
  expect(spinner.getAttribute('role')).toBe('status');
  expect(screen.getByText('同步已选项').dataset).toMatchObject({ size: 'lg', tone: 'accent' });
  const normalSkeleton = screen.getByRole('status', { name: '加载库存' });
  expect(normalSkeleton.dataset).toMatchObject({ size: 'md', animate: 'true' });
  expect(normalSkeleton.children).toHaveLength(3);
  const stillSkeleton = screen.getByRole('status', { name: '加载计划' });
  expect(stillSkeleton.dataset).toMatchObject({ size: 'sm', animate: 'false' });
  expect(stillSkeleton.children).toHaveLength(6);
  expect(Array.from(stillSkeleton.children).every(line => line.getAttribute('aria-hidden') === 'true')).toBe(true);
  expect(screen.getByText('将显示最近数据。').closest('[role="status"]')?.getAttribute('data-tone')).toBe('neutral');
  expect(screen.getByText('报价已更新').closest('[role="status"]')?.getAttribute('data-tone')).toBe('success');
  expect(screen.getByRole('alert').textContent).toContain('请调整数量。');
});

it('说明文字由用户聚焦或点击触发，Escape 和卸载清除门户', async () => {
  mockViewport();
  const { unmount } = render(<Tooltip label="运费说明" content="报价不包含跨区运费。" placement="right" />);
  const trigger = screen.getByRole('button', { name: '运费说明' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => trigger.focus());
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip.textContent).toBe('报价不包含跨区运费。');
  expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id);
  expect(tooltip.closest('[data-side]')?.getAttribute('data-side')).toBe('right');
  fireEvent.keyDown(trigger, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  await screen.findByRole('tooltip');
  unmount();
  expect(document.querySelector('.iui-layer-portal')).toBeNull();
});

it('浮层只在点击后挂载，原生对话框中的门户保留作用域，关闭还原焦点', async () => {
  mockViewport();
  render(
    <dialog open aria-label="回放">
      <Popover label="选择配送时间" placement="left"><button type="button">选择上午</button></Popover>
    </dialog>,
  );
  const scope = screen.getByRole('dialog', { name: '回放' });
  const trigger = within(scope).getByRole('button', { name: '选择配送时间' });
  expect(within(scope).queryByRole('button', { name: '选择上午' })).toBeNull();
  fireEvent.click(trigger);
  const popup = await within(scope).findByRole('dialog', { name: '选择配送时间' });
  expect(popup.closest('[data-side]')?.getAttribute('data-side')).toBe('left');
  const option = within(popup).getByRole('button', { name: '选择上午' });
  act(() => option.focus());
  fireEvent.keyDown(option, { key: 'Escape' });
  await waitFor(() => expect(within(scope).queryByRole('button', { name: '选择上午' })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(scope.querySelector('.iui-layer-portal')).toBeNull();
});

it('对话框关联标题与说明，嵌套层先关闭并恢复各自触发器焦点', async () => {
  mockViewport();
  const onAction = vi.fn();
  const { unmount } = render(
    <Dialog label="查看订单" title="订单明细" description="包含商品与配送选项。" size="lg">
      <Popover label="配送选项" title="配送方式"><button onClick={onAction} type="button">确认送货</button></Popover>
    </Dialog>,
  );
  const opener = screen.getByRole('button', { name: '查看订单' });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(opener);
  const dialog = await screen.findByRole('dialog', { name: '订单明细' });
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(dialog.getAttribute('data-size')).toBe('lg');
  expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe('包含商品与配送选项。');
  const nestedTrigger = within(dialog).getByRole('button', { name: '配送选项' });
  fireEvent.click(nestedTrigger);
  const nested = await screen.findByRole('dialog', { name: '配送方式' });
  expect(nested.closest('.iui-layer-portal')?.parentElement).toBe(dialog.closest('.iui-layer-portal'));
  expect(nested.getAttribute('data-side')).toBe('bottom');
  fireEvent.click(await screen.findByRole('button', { name: '确认送货' }));
  expect(onAction).toHaveBeenCalledOnce();
  fireEvent.click(within(nested).getByRole('button', { name: '关闭浮层' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '配送方式' })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(nestedTrigger));

  fireEvent.keyDown(nestedTrigger, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(opener));
  fireEvent.click(opener);
  await screen.findByRole('dialog', { name: '订单明细' });
  unmount();
  expect(document.querySelector('.iui-layer-portal')).toBeNull();
});
