// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ImageAsset } from '@iui/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Avatar, Badge, BarChart, Button, Card, CodeBlock, Disclosure, Icon, Image, LineChart, List, Table, Text } from './index';

afterEach(cleanup);

const styles = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), './content.css'), 'utf8');

describe('结构与媒体组件', () => {
  it('卡片接收间距和子项，列表按顺序生成条目', () => {
    const { container, rerender } = render(
      <Card padding="sm" gap="md" align="center" radius="none" surface="subtle" border={false}>
        <List ordered density="compact" marker="none">
          <Text content="称豆" />
          <Text content="烧水" />
        </List>
      </Card>,
    );
    const card = container.querySelector('.iui-card');
    expect(card?.getAttribute('data-padding')).toBe('sm');
    expect(card?.getAttribute('data-gap')).toBe('md');
    expect(card?.getAttribute('data-align')).toBe('center');
    expect(card?.getAttribute('data-radius')).toBe('none');
    expect(card?.getAttribute('data-surface')).toBe('subtle');
    expect(card?.getAttribute('data-border')).toBe('false');
    const list = screen.getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(list.getAttribute('data-density')).toBe('compact');
    expect(list.getAttribute('data-marker')).toBe('none');
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['称豆', '烧水']);

    rerender(<List ordered={false}><Text content="滤纸" /></List>);
    const defaultList = screen.getByRole('list');
    expect(defaultList.tagName).toBe('UL');
    expect(defaultList.hasAttribute('data-marker')).toBe(false);
  });

  it('卡片按层级呈现纯文本标题，省略标题时保持原来的直接子项', () => {
    const title = '<img src="other.png"> & 预览';
    const view = (heading?: string) => (
      <Card title={heading}>
        <Text content="卡片正文" />
        <Card title="嵌套卡片"><Text content="嵌套正文" /></Card>
      </Card>
    );
    const { container, rerender } = render(view());
    const card = container.firstElementChild!;
    const body = screen.getByText('卡片正文');
    const nested = screen.getByRole('heading', { level: 2, name: '嵌套卡片' }).parentElement;
    expect([...card.children]).toEqual([body, nested]);

    rerender(view(title));
    const heading = screen.getByRole('heading', { level: 2, name: title });
    expect(heading.textContent).toBe(title);
    expect(heading).toBe(card.firstElementChild);
    expect(heading.nextElementSibling).toBe(body);
    expect(card.hasAttribute('title')).toBe(false);
    expect(heading.querySelector('img')).toBeNull();
    expect(screen.getByRole('heading', { level: 3, name: '嵌套卡片' }).parentElement).toBe(nested);

    rerender(view());
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
    expect([...card.children]).toEqual([body, nested]);
  });

  it('保留折叠区的原生语义以及当前展开状态', () => {
    const view = (label: string, defaultOpen: boolean) => (
      <Disclosure label={label} defaultOpen={defaultOpen}><Text content="行程须知" /></Disclosure>
    );
    const { container, rerender } = render(view('展开详情', false));
    const details = container.querySelector('details');
    const summary = screen.getByText('展开详情').closest('summary')!;

    expect(details?.open).toBe(false);
    fireEvent.click(summary);
    expect(details?.open).toBe(true);
    rerender(<Disclosure label="行程详情" defaultOpen={false} variant="card" size="lg"><Text content="行程须知" /></Disclosure>);
    expect(details?.open).toBe(true);
    expect(details?.getAttribute('data-variant')).toBe('card');
    expect(details?.getAttribute('data-size')).toBe('lg');
    fireEvent.click(summary);
    expect(details?.open).toBe(false);

    rerender(view('行程详情', true));
    expect(details?.open).toBe(true);
  });

  it('图片引用已登记文件，并公开替代文字和显示参数', () => {
    const { rerender } = render(<Image asset="alpine" alt="山谷步道" aspectRatio="16:9" fit="cover" />);
    const image = screen.getByRole('img', { name: '山谷步道' });
    expect(image.getAttribute('src')).toBe(new URL('./assets/alpine.svg', import.meta.url).href);
    expect(image.getAttribute('data-aspect-ratio')).toBe('16:9');

    rerender(<Image asset="coast" alt="海边步道" aspectRatio="1:1" fit="contain" radius="sm" width="half" />);
    expect(screen.getByRole('img', { name: '海边步道' })).toBe(image);
    expect(image.getAttribute('src')).toBe(new URL('./assets/coast.svg', import.meta.url).href);
    expect(image.getAttribute('data-fit')).toBe('contain');
    expect(image.getAttribute('data-radius')).toBe('sm');
    expect(image.getAttribute('data-width')).toBe('half');
  });

  it('图片保持本地资源、加载策略和失败占位，切换资源后可以重新加载', () => {
    const props = { alt: '山谷步道', aspectRatio: '4:3', fit: 'contain', radius: 'sm', width: 'half' } as const;
    const { container, rerender } = render(<Image {...props} asset="alpine" loading="lazy" />);
    const image = screen.getByRole('img', { name: props.alt });
    expect(image.getAttribute('loading')).toBe('lazy');
    rerender(<Image {...props} asset="alpine" loading="eager" />);
    expect(image.getAttribute('loading')).toBe('eager');

    fireEvent.error(image);
    const placeholder = screen.getByRole('img', { name: props.alt });
    expect(container.querySelector('img, [src]')).toBeNull();
    expect(placeholder.textContent).toBe(props.alt);
    expect(placeholder.getAttribute('data-aspect-ratio')).toBe('4:3');
    expect(placeholder.getAttribute('data-width')).toBe('half');
    expect(placeholder.getAttribute('data-radius')).toBe('sm');

    rerender(<Image {...props} asset="coast" />);
    expect(screen.getByRole('img', { name: props.alt }).getAttribute('src')).toBe(new URL('./assets/coast.svg', import.meta.url).href);
    rerender(<Image {...props} asset="alpine" />);
    expect(screen.getByRole('img', { name: props.alt }).tagName).toBe('IMG');
    rerender(<Image {...props} asset={'https://example.invalid/image.svg' as ImageAsset} />);
    expect(container.querySelector('img, [src]')).toBeNull();
    expect(screen.getByRole('img', { name: props.alt }).textContent).toBe(props.alt);
  });

  it('图标和头像提供名称，徽标显示原始文本与语义色', () => {
    render(
      <>
        <Icon name="location" label="集合地点" size="lg" color="secondary" />
        <Avatar name="👩🏽‍💻陈小满" size="sm" shape="square" />
        <Badge content="名额充足" tone="success" size="lg" variant="outline" />
      </>,
    );
    const icon = screen.getByRole('img', { name: '集合地点' });
    expect(icon.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(icon.getAttribute('data-size')).toBe('lg');
    expect(icon.getAttribute('data-color')).toBe('secondary');
    const avatar = screen.getByRole('img', { name: '👩🏽‍💻陈小满' });
    expect(avatar.textContent).toBe('👩🏽‍💻陈');
    expect(avatar.getAttribute('data-size')).toBe('sm');
    expect(avatar.getAttribute('data-shape')).toBe('square');
    const badge = screen.getByText('名额充足');
    expect(badge.getAttribute('data-tone')).toBe('success');
    expect(badge.getAttribute('data-size')).toBe('lg');
    expect(badge.getAttribute('data-variant')).toBe('outline');
  });

  it('图标和文字共用语义色，新增图形可作为按钮装饰', () => {
    const onClick = vi.fn();
    const colors = ['accent', 'success', 'warning'] as const;
    const semanticStyles = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), './text-colors.css'), 'utf8');
    render(
      <>
        <style>{semanticStyles}</style>
        {colors.map((color) => (
          <div key={color}>
            <Text content={`${color} 文字`} color={color} />
            <Icon name="check-circle" label={`${color} 图标`} color={color} tile />
          </div>
        ))}
        <Button label="新增任务" icon="plus" onClick={onClick} />
      </>,
    );
    for (const color of colors) {
      const text = screen.getByText(`${color} 文字`);
      const icon = screen.getByRole('img', { name: `${color} 图标` });
      expect(getComputedStyle(text).getPropertyValue('--iui-semantic-color')).toBe(`var(--iui-${color})`);
      expect(getComputedStyle(icon).getPropertyValue('--iui-semantic-color')).toBe(`var(--iui-${color})`);
      expect(icon.querySelector('.lucide-circle-check')).toBeTruthy();
    }
    const button = screen.getByRole('button', { name: '新增任务' });
    expect(button.querySelector('.lucide-plus')?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('宽度、标记和对齐映射到局部样式', () => {
    render(
      <>
        <style>{styles}</style>
        <Image asset="alpine" alt="山峰" aspectRatio="16:9" fit="cover" radius="none" width="half" />
        <List ordered={false} marker="none"><Text content="滤纸" /></List>
        <Table caption="预算" columns={['费用']} rows={[[ '100 元' ]]} align="end" />
      </>,
    );
    const imageStyle = getComputedStyle(screen.getByRole('img', { name: '山峰' }));
    expect(imageStyle.inlineSize).toBe('50%');
    expect(imageStyle.borderRadius).toBe('0');
    expect(getComputedStyle(screen.getByRole('list')).listStyle).toBe('none');
    expect(getComputedStyle(screen.getByRole('cell', { name: '100 元' })).textAlign).toBe('end');
  });
});

describe('数据组件', () => {
  it('代码和表格单元格按普通文本呈现', () => {
    const source = '<img src="https://example.com/image.svg">\n<script>window.changed = true</script>';
    const { container } = render(
      <>
        <CodeBlock code={source} language="HTML" size="sm" wrap />
        <Table caption="行程费用" columns={['项目', '金额']} rows={[[source, '120 元']]} density="compact" striped align="end" />
      </>,
    );
    const table = screen.getByRole('table', { name: '行程费用' });
    expect(within(table).getAllByRole('columnheader').map((column) => column.textContent)).toEqual(['项目', '金额']);
    expect(within(table).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([source, '120 元']);
    expect(table.getAttribute('data-density')).toBe('compact');
    expect(table.getAttribute('data-striped')).toBe('true');
    expect(table.getAttribute('data-align')).toBe('end');
    const codeRegion = screen.getByRole('region', { name: 'HTML 代码' });
    expect(codeRegion.querySelector('code')?.textContent).toBe(source);
    expect(codeRegion.parentElement?.getAttribute('data-wrap')).toBe('true');
    expect(codeRegion.parentElement?.getAttribute('data-size')).toBe('sm');
    expect(container.querySelector('img, script')).toBeNull();
  });

  it('表头按钮稳定地按数值或文字排序，并可复原数据顺序', () => {
    const columns = ['批次', '余额'];
    const rows = [['批10', '10.20 元'], ['批2', '−2.1 元'], ['批1', '2.10 元'], ['批3', '-12.5 元'], ['批20', '10.2 元']];
    const view = (nextRows = rows, sortable = true) => <Table caption="批次余额" columns={columns} rows={nextRows} sortable={sortable} />;
    const { rerender } = render(view());
    const rowNames = () => screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent);
    const balance = screen.getByRole('button', { name: '余额' });
    const balanceHeader = screen.getByRole('columnheader', { name: '余额' });
    balance.focus();
    expect(document.activeElement).toBe(balance);
    expect(balance.tagName).toBe('BUTTON');

    fireEvent.click(balance);
    expect(balanceHeader.getAttribute('aria-sort')).toBe('ascending');
    expect(rowNames()).toEqual(['批3', '批2', '批1', '批10', '批20']);
    expect(screen.getByRole('cell', { name: '−2.1 元' })).toBeTruthy();
    fireEvent.click(balance);
    expect(balanceHeader.getAttribute('aria-sort')).toBe('descending');
    expect(rowNames()).toEqual(['批10', '批20', '批1', '批2', '批3']);
    fireEvent.click(balance);
    expect(balanceHeader.hasAttribute('aria-sort')).toBe(false);
    expect(rowNames()).toEqual(rows.map(([name]) => name));
    expect(screen.getByRole('status').textContent).toBe('当前按原始顺序排列');

    const batch = screen.getByRole('button', { name: '批次' });
    fireEvent.click(batch);
    expect(rowNames()).toEqual(['批1', '批2', '批3', '批10', '批20']);
    rerender(view([['批30', '20 元'], ['批2', '4 元']]));
    expect(rowNames()).toEqual(['批2', '批30']);
    rerender(view(rows, false));
    expect(screen.queryByRole('button')).toBeNull();
    expect(rowNames()).toEqual(rows.map(([name]) => name));
  });

  it.each([
    { name: '柱状图', Component: BarChart },
    { name: '折线图', Component: LineChart },
  ])('$name 等价数据可读，单点、全零和极大值均有有效坐标', ({ name, Component }) => {
    const { rerender } = render(<Component label={name} labels={['周六', '周日']} values={[0, 0]} unit="元" />);
    const figure = screen.getByRole('figure', { name });
    expect(Array.from(figure.querySelectorAll('dt'), (point) => point.textContent)).toEqual(['周六', '周日']);
    expect(Array.from(figure.querySelectorAll('dd'), (point) => point.textContent)).toEqual(['0 元', '0 元']);
    expect(figure.querySelectorAll('svg circle')).toHaveLength(2);
    expect(figure.querySelectorAll('.iui-chart-gridline')).toHaveLength(4);
    expect(figure.querySelector('svg')?.outerHTML).not.toMatch(/NaN|Infinity/u);

    rerender(<Component label={name} labels={['周六']} values={[Number.MAX_VALUE]} unit="元" tone="neutral" showGrid={false} />);
    expect(figure.querySelector('dd')?.textContent).toBe(`${Number.MAX_VALUE} 元`);
    expect(figure.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(figure.getAttribute('data-tone')).toBe('neutral');
    expect(figure.querySelectorAll('.iui-chart-gridline')).toHaveLength(0);
    expect(figure.querySelectorAll('.iui-chart-baseline')).toHaveLength(1);
    expect(figure.querySelector('svg')?.outerHTML).not.toMatch(/NaN|Infinity/u);
  });
});
