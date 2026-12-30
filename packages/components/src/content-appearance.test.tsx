// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Avatar, Badge, Card, Carousel, CodeBlock, CopyButton, Dialog, Disclosure, Formula, Icon, Image, List, Popover, Table, Tooltip } from './index';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('卡片分轴留白独立于原间距，列表与轮播分别接收间距', () => {
  const { container } = render(
    <>
      <Card title="评估" padding="md" paddingX="none" paddingY="xl" grow={false}>
        <List ordered density="compact" gap="xl"><span>样本一</span><span>样本二</span></List>
      </Card>
      <Card title="默认评估"><List ordered={false}><span>样本三</span></List></Card>
      <Carousel label="结果" gap="xs"><span>结果一</span><span>结果二</span></Carousel>
    </>,
  );
  const [adjusted, defaults] = container.querySelectorAll<HTMLElement>('.iui-card');
  expect(adjusted.getAttribute('data-padding')).toBe('md');
  expect(adjusted.getAttribute('data-padding-x')).toBe('none');
  expect(adjusted.getAttribute('data-padding-y')).toBe('xl');
  expect(adjusted.getAttribute('data-grow')).toBe('false');
  expect(defaults.hasAttribute('data-padding-x')).toBe(false);
  expect(defaults.hasAttribute('data-grow')).toBe(false);
  const list = within(adjusted).getByRole('list');
  expect(list.tagName).toBe('OL');
  expect(list.getAttribute('data-gap')).toBe('xl');
  expect(getComputedStyle(list).getPropertyValue('--iui-list-gap')).toBe('var(--iui-space-xl)');
  expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  expect(within(defaults).getByRole('list').hasAttribute('data-gap')).toBe(false);
  expect(screen.getByRole('region', { name: '结果' }).getAttribute('data-gap')).toBe('xs');
});

it.each(['3:2', '2:3', '3:4', '9:16'] as const)('图像及失败占位都保留 %s 比例与边界', (aspectRatio) => {
  const { rerender } = render(<Image asset="coast" alt="海岸" aspectRatio={aspectRatio} fit="contain" radius="xl" border />);
  const image = screen.getByRole('img', { name: '海岸' });
  expect(image.tagName).toBe('IMG');
  expect(image.getAttribute('data-aspect-ratio')).toBe(aspectRatio);
  expect(image.getAttribute('data-border')).toBe('true');
  expect(getComputedStyle(image).aspectRatio).toBe(aspectRatio.replace(':', ' / '));
  fireEvent.error(image);

  const fallback = screen.getByRole('img', { name: '海岸' });
  expect(fallback.tagName).not.toBe('IMG');
  expect(fallback.getAttribute('data-aspect-ratio')).toBe(aspectRatio);
  expect(fallback.getAttribute('data-border')).toBe('true');
  expect(fallback.getAttribute('data-radius')).toBe('xl');

  rerender(<Image asset="alpine" alt="山脉" aspectRatio="16:9" fit="cover" border={false} />);
  const next = screen.getByRole('img', { name: '山脉' });
  expect(next.tagName).toBe('IMG');
  expect(next.getAttribute('data-border')).toBe('false');
  expect(next.hasAttribute('data-radius')).toBe(false);
});

it('保留图标、头像与公式内容语义，附加主题颜色及徽标样式', () => {
  const { container } = render(
    <>
      <Icon name="info" label="状态说明" color="info" tile />
      <Icon name="alert-circle" label="状态异常" color="danger" />
      <Avatar name="舟 安" tone="warning" shape="square" />
      <Avatar name="访客" />
      <Badge content="待处理" tone="danger" variant="solid" radius="none" dot />
      <Badge content="重点" tone="accent" variant="outline" />
      <Formula expression="x+1" color="danger" inline />
    </>,
  );
  expect(screen.getByRole('img', { name: '状态说明' }).getAttribute('data-color')).toBe('info');
  expect(screen.getByRole('img', { name: '状态异常' }).getAttribute('data-color')).toBe('danger');
  const avatar = screen.getByRole('img', { name: '舟 安' });
  expect(avatar.getAttribute('data-tone')).toBe('warning');
  expect(avatar.textContent).toBe('舟安');
  expect(screen.getByRole('img', { name: '访客' }).hasAttribute('data-tone')).toBe(false);
  const solid = screen.getByText('待处理');
  expect(solid.getAttribute('data-tone')).toBe('danger');
  expect(solid.getAttribute('data-variant')).toBe('solid');
  expect(solid.getAttribute('data-radius')).toBe('none');
  expect(screen.getByText('重点').getAttribute('data-tone')).toBe('accent');
  expect(container.querySelector('.iui-formula')?.getAttribute('data-color')).toBe('danger');
});

it('表格边框、圆角和垂直对齐覆盖独立于原生表头和排序', () => {
  const { rerender } = render(
    <Table caption="账目" columns={['余额']} rows={[['10'], ['2']]} sortable radius="xl" border verticalAlign="bottom" />,
  );
  const region = screen.getByRole('region', { name: '账目' });
  expect(region.getAttribute('data-radius')).toBe('xl');
  expect(region.getAttribute('data-border')).toBe('true');
  const table = within(region).getByRole('table', { name: '账目' });
  expect(table.getAttribute('data-vertical-align')).toBe('bottom');
  expect(getComputedStyle(within(table).getByRole('columnheader')).verticalAlign).toBe('bottom');
  expect(getComputedStyle(within(table).getByRole('cell', { name: '10' })).verticalAlign).toBe('bottom');
  fireEvent.click(within(table).getByRole('button', { name: '余额' }));
  expect(within(table).getByRole('columnheader').getAttribute('aria-sort')).toBe('ascending');
  expect(within(table).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['2', '10']);

  rerender(<Table caption="账目" columns={['余额']} rows={[['10'], ['2']]} sortable border={false} />);
  expect(region.getAttribute('data-border')).toBe('false');
  expect(region.hasAttribute('data-radius')).toBe(false);
  expect(table.hasAttribute('data-vertical-align')).toBe(false);
  expect(within(table).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['2', '10']);
});

it('代码与折叠圆角作用于内容面板', () => {
  render(
    <Disclosure label="执行示例" radius="none" variant="card" defaultOpen>
      <CodeBlock code="1 + 1" language="JavaScript" radius="xl" />
    </Disclosure>,
  );
  expect(screen.getByText('执行示例').closest('details')?.getAttribute('data-radius')).toBe('none');
  const code = screen.getByRole('region', { name: 'JavaScript 代码' });
  expect(code.textContent).toBe('1 + 1');
  expect(code.closest('.iui-code-block')?.getAttribute('data-radius')).toBe('xl');
});

it('辅助弹层圆角由各面板接收，触发器维持自身边角', async () => {
  // JSDOM 没有布局，为定位器提供可见的触发器与视口。
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('html, body') ? new DOMRect(0, 0, 375, 800) : new DOMRect(132, 80, 80, 40);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getBoundingClientRect().width;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getBoundingClientRect().height;
  });
  const { rerender } = render(<Tooltip label="查看说明" content="金额以元计。" radius="none" />);
  const tooltipTrigger = await screen.findByRole('button', { name: '查看说明' });
  fireEvent.click(tooltipTrigger);
  expect(tooltipTrigger.hasAttribute('data-radius')).toBe(false);
  expect((await screen.findByRole('tooltip')).getAttribute('data-radius')).toBe('none');

  rerender(<Popover label="查看选项" title="选项" radius="lg"><span>明细</span></Popover>);
  const popoverTrigger = await screen.findByRole('button', { name: '查看选项' });
  fireEvent.click(popoverTrigger);
  expect(popoverTrigger.hasAttribute('data-radius')).toBe(false);
  expect((await screen.findByRole('dialog', { name: '选项' })).getAttribute('data-radius')).toBe('lg');

  rerender(<Dialog label="查看账目" title="账目" radius="xl"><span>明细</span></Dialog>);
  const dialogTrigger = await screen.findByRole('button', { name: '查看账目' });
  fireEvent.click(dialogTrigger);
  expect(dialogTrigger.hasAttribute('data-radius')).toBe(false);
  expect((await screen.findByRole('dialog', { name: '账目' })).getAttribute('data-radius')).toBe('xl');
});

it('复制按钮转发主题、圆角和全宽属性，保留复制反馈', async () => {
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    render(<CopyButton text="账目甲" tone="accent" radius="none" fullWidth />);
    const button = screen.getByRole('button', { name: '复制' });
    expect(button.getAttribute('data-variant')).toBe('secondary');
    expect(button.getAttribute('data-tone')).toBe('accent');
    expect(button.getAttribute('data-radius')).toBe('none');
    expect(button.getAttribute('data-full-width')).toBe('true');
    expect(button.parentElement?.getAttribute('data-full-width')).toBe('true');
    fireEvent.click(button);
    expect(await screen.findByText('已复制')).toBe(screen.getByRole('status'));
    expect(writeText).toHaveBeenCalledWith('账目甲');
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, 'clipboard', oldClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
