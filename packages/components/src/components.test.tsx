// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Box, Button, Checkbox, Divider, Grid, Heading, Input,
  Markdown, Progress, Row, Slider, Text, Value,
} from './index';

afterEach(cleanup);

describe('Box 和 Text', () => {
  const directory = dirname(fileURLToPath(import.meta.url));
  const themeStyles = readFileSync(
    resolve(directory, '../../design-system/src/styles.css'),
    'utf8',
  );
  const componentStyles = readFileSync(resolve(directory, './styles.css'), 'utf8');

  it('按顺序排列子项，并将语义值映射到设计令牌', () => {
    const { container } = render(
      <>
        <style>{themeStyles}</style>
        <style>{componentStyles}</style>
        <Box>
          <Text content="主要内容" />
          <Box padding="md" gap="sm">
            <Text content="补充说明" color="secondary" />
          </Box>
        </Box>
      </>,
    );
    const primary = screen.getByText('主要内容');
    const secondary = screen.getByText('补充说明');
    const outer = container.querySelector('.iui-box')!;
    const inner = secondary.parentElement!;
    expect(Array.from(outer.children)).toEqual([primary, inner]);
    expect(getComputedStyle(outer).display).toBe('grid');
    expect(getComputedStyle(outer).gap).toBe('var(--iui-space-md)');
    expect(getComputedStyle(inner).padding).toBe('var(--iui-space-md)');
    expect(getComputedStyle(inner).gap).toBe('var(--iui-space-sm)');
    expect(getComputedStyle(primary).color).toBe('var(--iui-surface-text, var(--iui-text))');
    expect(getComputedStyle(secondary).color).toBe('var(--iui-secondary)');
  });

  it('在 Grid 和 Row 上沿用间距令牌，保持标题、分隔线和子项顺序', () => {
    const { container } = render(
      <>
        <style>{componentStyles}</style>
        <Grid gap="sm">
          <Heading content="基础数据" />
          <Divider />
          <Row padding="md" gap="sm">
            <Text content="名称" />
            <Value value={150} unit="克" precision={2} />
          </Row>
        </Grid>
      </>,
    );
    const grid = container.querySelector('.iui-grid')!;
    const row = container.querySelector('.iui-row')!;
    const amount = row.querySelector('.iui-value');
    const title = screen.getByRole('heading', { level: 2, name: '基础数据' });
    const divider = screen.getByRole('separator');

    expect(Array.from(grid.children)).toEqual([title, divider, row]);
    expect(Array.from(row.children)).toEqual([screen.getByText('名称'), amount]);
    expect(amount?.textContent).toBe('150.00 克');
    expect(getComputedStyle(grid).display).toBe('grid');
    expect(getComputedStyle(grid).gap).toBe('var(--iui-space-sm)');
    expect(getComputedStyle(row).display).toBe('flex');
    expect(getComputedStyle(row).justifyContent).toBe('space-between');
    expect(getComputedStyle(row).padding).toBe('var(--iui-space-md)');
    expect(getComputedStyle(row).gap).toBe('var(--iui-space-sm)');
  });

  it.each([
    [undefined, 'var(--iui-grid-column-gap)', 'var(--iui-space-sm)'],
    ['sm', 'var(--iui-space-sm)', 'var(--iui-space-sm)'],
    ['md', 'var(--iui-space-md)', 'var(--iui-space-md)'],
  ] as const)('按 gap=%s 设置 Grid 间距和列宽计算', (gap, expectedGap, expectedColumnGap) => {
    const { container } = render(
      <>
        <style>{componentStyles}</style>
        <Grid gap={gap}><Text content="内容" /></Grid>
      </>,
    );
    const style = getComputedStyle(container.querySelector('.iui-grid')!);

    expect(style.gap).toBe(expectedGap);
    expect(style.getPropertyValue('--iui-grid-column-gap').trim()).toBe(expectedColumnGap);
    expect(style.gridTemplateColumns).toContain('var(--iui-grid-column-gap)');
  });
});

describe('语义属性覆盖', () => {
  it('显式等级使用原生标题，并保留省略等级时的语义', () => {
    const { rerender } = render(<Heading content="说明" />);
    expect(screen.getByRole('heading', { level: 2 }).hasAttribute('data-level')).toBe(false);
    for (const level of [1, 2, 3] as const) {
      rerender(<Heading content="说明" level={level} align="center" />);
      expect(screen.getByRole('heading', { name: '说明', level }).dataset.align).toBe('center');
    }
  });

  it('行列、间距与文字覆盖仅应用于指定节点，保留 false 和默认值', () => {
    const { container } = render(
      <Box border={false} padding="none" radius="md" surface="subtle">
        <Grid columns={3} gap="lg">
          <Row justify="end" align="center" wrap>
            <Text content="读数" size="sm" weight="medium" />
            <Value value={7.89} precision={1} weight="normal" size="lg" />
          </Row>
          <Text content="使用默认样式" />
        </Grid>
      </Box>,
    );
    expect(container.querySelector<HTMLElement>('.iui-box')?.dataset).toMatchObject({
      border: 'false', padding: 'none', radius: 'md', surface: 'subtle',
    });
    expect(container.querySelector<HTMLElement>('.iui-grid')?.dataset).toMatchObject({ columns: '3', gap: 'lg' });
    expect(container.querySelector<HTMLElement>('.iui-row')?.dataset).toMatchObject({
      justify: 'end', align: 'center', wrap: 'true',
    });
    expect(screen.getByText('读数').dataset).toMatchObject({ size: 'sm', weight: 'medium' });
    expect(screen.getByText('7.9').dataset).toMatchObject({ size: 'lg', weight: 'normal' });
    expect(screen.getByText('使用默认样式').dataset.size).toBeUndefined();
  });
});

describe('只读数值', () => {
  it.each([
    [1 / 3, 2, '个', '0.33 个'],
    [1.5, 2, '克', '1.50 克'],
    [1.005, 2, undefined, '1.01'],
    [-1.005, 2, undefined, '-1.01'],
    [-0.004, 2, undefined, '0.00'],
    [7, undefined, undefined, '7'],
    [7, 2, undefined, '7.00'],
    [1580, 2, undefined, '1,580.00'],
    [1.005, undefined, undefined, '1.01'],
    [1.5, 3, undefined, '1.500'],
    [1.5, 0, undefined, '2'],
  ])('将 %s 的读数格式化为 %s 位小数', (value, precision, unit, expected) => {
    const { container } = render(<Value value={value} precision={precision} unit={unit} />);
    expect(container.querySelector('.iui-value')?.textContent).toBe(expected);
  });

  it('提供进度语义、名称和数值', () => {
    const { rerender } = render(<Progress label="同步进度" value={37.5} />);
    const progress = screen.getByRole('progressbar', { name: '同步进度' }) as HTMLProgressElement;
    expect(progress.max).toBe(100);
    expect(progress.value).toBe(37.5);
    expect(screen.getByText('37.50%')).toBeTruthy();
    const budget = 18.48 / 30 * 100;
    rerender(<Progress label="同步进度" value={budget} />);
    expect(screen.getByText('61.60%')).toBeTruthy();
    expect(progress.value).toBe(budget);
  });
});

describe('Markdown', () => {
  it('保留标题、段落、列表和围栏代码的语义', () => {
    const content = [
      '# 开发指南',
      '',
      '可以使用 **信任的回调**。',
      '',
      '1. 绘制界面',
      '2. 接收事件',
      '',
      '```js',
      'if (value < 1) { ready = false; }',
      '```',
    ].join('\n');
    const { container } = render(<Markdown content={content} />);

    expect(screen.getByRole('heading', { name: '开发指南', level: 1 })).toBeTruthy();
    expect(screen.getByText('信任的回调').closest('p')).toBeTruthy();
    expect(screen.getByRole('list').tagName).toBe('OL');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '绘制界面', '接收事件',
    ]);
    expect(container.querySelector('pre > code')?.textContent).toBe(
      'if (value < 1) { ready = false; }\n',
    );
  });

  it('在表格分隔行到达后按行列显示后续流式内容', () => {
    const header = '| 项目 | 进度 |\n';
    const separator = '| :--- | ---: |\n';
    const firstRow = '| ~~草案~~ | **完成** |\n';
    const lastRow = '| 复核 | `2/3` |';
    const { rerender } = render(<Markdown content={header} />);
    expect(screen.queryByRole('table')).toBeNull();

    rerender(<Markdown content={header + separator + firstRow} />);
    const region = screen.getByRole('region', { name: '表格滚动区域' });
    expect(region.tabIndex).toBe(0);
    expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['项目', '进度']);
    expect(screen.getByText('草案').tagName).toBe('DEL');
    expect(screen.getByText('完成').tagName).toBe('STRONG');

    region.focus();
    rerender(<Markdown content={header + separator + firstRow + lastRow} />);
    expect(document.activeElement).toBe(region);
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['草案', '完成', '复核', '2/3']);
    expect(screen.getByText('2/3').tagName).toBe('CODE');
  });

  it('将任务列表状态显示为不可编辑的复选框', () => {
    render(<Markdown content={'- [x] 已完成\n- [ ] 待处理'} />);
    const [done, pending] = screen.getAllByRole<HTMLInputElement>('checkbox');

    expect(done.checked).toBe(true);
    expect(pending.checked).toBe(false);
    expect(done.disabled && pending.disabled).toBe(true);
    pending.click();
    expect(pending.checked).toBe(false);
  });

  it('将链接、图片和原始 HTML 呈现为不可执行的文字', () => {
    const html = '<script>window.previewChanged = true</script>';
    const content = [
      '[文档链接](https://example.test/docs)',
      '![图示](https://example.test/diagram.png)',
      'https://example.test/自动链接',
      '',
      html,
      '',
      '<img src="https://example.test/raw.png" onerror="alert(1)">',
      '',
      '<input type="checkbox" checked>',
    ].join('\n');
    const { container } = render(<Markdown content={content} />);

    expect(container.textContent).toContain('文档链接');
    expect(container.textContent).toContain('图示');
    expect(container.textContent).toContain('https://example.test/自动链接');
    expect(container.textContent).toContain(html);
    expect(container.querySelector('a, img, input, script, [href], [src], [onerror]')).toBeNull();
  });
});

describe('通用控件', () => {
  it('向有标签的滑块应用范围并展示当前数值，变化时交付数字', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Slider label="摄氏温度" min={-20} max={100} value={0} onChange={onChange} />,
    );
    const slider = screen.getByRole('slider', { name: '摄氏温度' }) as HTMLInputElement;

    expect(slider.min).toBe('-20');
    expect(slider.max).toBe('100');
    expect(slider.valueAsNumber).toBe(0);
    expect(screen.getByRole('status').textContent).toBe('0');

    fireEvent.change(slider, { target: { value: '21' } });
    expect(onChange.mock.calls).toEqual([[21]]);

    rerender(<Slider label="摄氏温度" min={-20} max={100} value={21} onChange={onChange} />);
    expect(screen.getByRole('status').textContent).toBe('21');
  });

  it('保留有效的小数值', () => {
    render(<Slider label="小数读数" min={0} max={100} value={20.5} onChange={vi.fn()} />);
    const slider = screen.getByRole('slider', { name: '小数读数' }) as HTMLInputElement;

    expect(slider.step).toBe('any');
    expect(slider.valueAsNumber).toBe(20.5);
    expect(screen.getByRole('status').textContent).toBe('20.50');
  });

  it('用原生禁用属性阻止滑块变化和按钮激活', () => {
    const onChange = vi.fn();
    const onClick = vi.fn();
    render(
      <>
        <Slider label="份数" min={1} max={12} value={3} disabled onChange={onChange} />
        <Button label="记录" disabled onClick={onClick} />
      </>,
    );
    const slider = screen.getByRole('slider', { name: '份数' }) as HTMLInputElement;
    const button = screen.getByRole('button', { name: '记录' }) as HTMLButtonElement;

    expect(slider.disabled).toBe(true);
    expect(button.disabled).toBe(true);
    fireEvent.change(slider, { target: { value: '5' } });
    fireEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('用有名称的原生按钮交付一次无载荷回调', () => {
    const onClick = vi.fn();
    render(<Button label="记录" onClick={onClick} />);
    const button = screen.getByRole('button', { name: '记录' });

    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(onClick.mock.calls).toEqual([[]]);
  });

  it('以约定类型交付文本与两种勾选状态', () => {
    const onInput = vi.fn();
    const onCheck = vi.fn();
    const { rerender } = render(
      <>
        <Input label="项目名称" value="" placeholder="输入名称" onChange={onInput} />
        <Checkbox label="显示预览" checked={false} onChange={onCheck} />
      </>,
    );
    const input = screen.getByRole('textbox', { name: '项目名称' });
    const checkbox = screen.getByRole('checkbox', { name: '显示预览' });

    expect(input).toBe(screen.getByPlaceholderText('输入名称'));
    fireEvent.change(input, { target: { value: '示例' } });
    fireEvent.click(checkbox);
    expect(onInput.mock.calls).toEqual([['示例']]);
    expect(onCheck.mock.calls).toEqual([[true]]);

    rerender(<Checkbox label="显示预览" checked onChange={onCheck} />);
    fireEvent.click(screen.getByRole('checkbox', { name: '显示预览' }));
    expect(onCheck.mock.calls).toEqual([[true], [false]]);
  });

  it('禁用文本框和复选框时不交付事件', () => {
    const onChange = vi.fn();
    render(
      <>
        <Input label="项目名称" value="示例" disabled onChange={onChange} />
        <Checkbox label="显示预览" checked disabled onChange={onChange} />
      </>,
    );
    const input = screen.getByRole('textbox', { name: '项目名称' }) as HTMLInputElement;
    const checkbox = screen.getByRole('checkbox', { name: '显示预览' }) as HTMLInputElement;

    expect(input.disabled).toBe(true);
    expect(checkbox.disabled).toBe(true);
    fireEvent.change(input, { target: { value: '修改' } });
    fireEvent.click(checkbox);
    expect(onChange).not.toHaveBeenCalled();
  });
});
