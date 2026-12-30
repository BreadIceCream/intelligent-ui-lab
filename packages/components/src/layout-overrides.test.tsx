// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Alert, AspectRatio, Box, Divider, Grid, Heading, Progress, Row, ScrollArea, Skeleton, Spinner, Stack, Text, Value } from './index';

afterEach(cleanup);

const directory = dirname(fileURLToPath(import.meta.url));
const styles = ['styles.css', 'foundations.css', 'text-colors.css', 'appearance.css']
  .map(file => readFileSync(resolve(directory, file), 'utf8')).join('\n');

it('布局单轴覆盖保留另一轴的通用值，网格列宽使用独立列间距', () => {
  const view = (columnGap?: 'none') => (
    <>
      <style>{styles}</style>
      <Box surface="info" padding="xl" paddingX="xs" radius="xl" grow={false}>
        <Row paddingY="none" gap="lg" columnGap="xs" rowGap="xl" align="stretch" justify="around" grow>
          <Grid gap="lg" columnGap={columnGap}>
            <Stack direction="row" paddingX="md" paddingY="sm" gap="xs" rowGap="none" align="baseline" justify="evenly" grow>
              <Text content="航段" />
            </Stack>
          </Grid>
        </Row>
      </Box>
    </>
  );
  const { container, rerender } = render(view('none'));
  const box = container.querySelector<HTMLElement>('.iui-box')!;
  const row = container.querySelector<HTMLElement>('.iui-row')!;
  const grid = container.querySelector<HTMLElement>('.iui-grid')!;
  const stack = container.querySelector<HTMLElement>('.iui-stack')!;

  expect(box.dataset).toMatchObject({ padding: 'xl', paddingX: 'xs', grow: 'false', radius: 'xl', surface: 'info' });
  expect(getComputedStyle(box).padding).toBe('var(--iui-space-xl)');
  expect(getComputedStyle(box).paddingInline).toBe('var(--iui-space-unit)');
  expect(getComputedStyle(box).getPropertyValue('--iui-surface-fill')).toBe('var(--iui-info-soft)');
  expect(getComputedStyle(box).getPropertyValue('--iui-radius-override')).toBe('var(--iui-radius-xl)');
  expect(row.dataset).toMatchObject({ paddingY: 'none', rowGap: 'xl', columnGap: 'xs', grow: 'true' });
  expect(getComputedStyle(row)).toMatchObject({ flexGrow: '1', alignItems: 'stretch', justifyContent: 'space-around' });
  expect(getComputedStyle(row).rowGap).toBe('var(--iui-space-xl)');
  expect(getComputedStyle(row).columnGap).toBe('var(--iui-override-column-gap)');
  expect(getComputedStyle(grid).getPropertyValue('--iui-grid-column-gap')).toBe('var(--iui-space-lg)');
  expect(getComputedStyle(grid).getPropertyValue('--iui-override-column-gap')).toBe('0px');
  expect(getComputedStyle(grid).gridTemplateColumns).toContain('var(--iui-override-column-gap, var(--iui-grid-column-gap))');
  expect(getComputedStyle(stack)).toMatchObject({ flexGrow: '1', alignItems: 'baseline', justifyContent: 'space-evenly' });

  rerender(view());
  expect(grid.dataset.columnGap).toBeUndefined();
  expect(getComputedStyle(grid).getPropertyValue('--iui-override-column-gap')).not.toBe('0px');
});

it('文字、标题和读数保留语义并使用各自的显示覆盖', () => {
  render(
    <>
      <style>{styles}</style>
      <Text content="检查预算" color="danger" weight="bold" italic decoration="underline" />
      <Heading content="预算明细" level={3} color="info" weight="bold" />
      <Row><Value value={42} precision={1} unit="元" tone="danger" weight="bold" align="start" /></Row>
    </>,
  );
  const text = screen.getByText('检查预算');
  const title = screen.getByRole('heading', { name: '预算明细', level: 3 });
  const value = screen.getByText('42.0');
  expect(getComputedStyle(text)).toMatchObject({ fontStyle: 'italic', textDecorationLine: 'underline', fontWeight: '700' });
  expect(getComputedStyle(text).getPropertyValue('--iui-semantic-color')).toBe('var(--iui-danger)');
  expect(getComputedStyle(title).fontWeight).toBe('700');
  expect(getComputedStyle(title).getPropertyValue('--iui-semantic-color')).toBe('var(--iui-info)');
  expect(getComputedStyle(value)).toMatchObject({ textAlign: 'start', fontWeight: '700' });
  expect(value.textContent).toBe('42.0 元');
});

it('保持分隔线、滚动区和反馈原语可访问并公开新增外观', () => {
  const { container } = render(
    <>
      <style>{styles}</style>
      <Divider />
      <Divider orientation="vertical" variant="dashed" weight="thick" />
      <ScrollArea label="车次" radius="xl"><AspectRatio radius="sm"><p>行程</p></AspectRatio></ScrollArea>
      <Skeleton label="等待数据" lines={2} radius="none" />
      <Alert content="行程已同步" tone="accent" radius="xl" />
      <Spinner label="读取余票" tone="warning" />
      <Progress label="同步进度" value={25} tone="info" />
    </>,
  );
  const [horizontal, vertical] = screen.getAllByRole('separator');
  expect(horizontal.hasAttribute('aria-orientation')).toBe(false);
  expect(vertical.getAttribute('aria-orientation')).toBe('vertical');
  expect(getComputedStyle(vertical).getPropertyValue('--iui-divider-style')).toBe('dashed');
  expect(getComputedStyle(vertical).getPropertyValue('--iui-divider-thickness')).toBe('0.125rem');
  const scroll = screen.getByRole('region', { name: '车次' });
  expect(scroll.tabIndex).toBe(0);
  expect(scroll.dataset.radius).toBe('xl');
  expect(within(scroll).getByText('行程').parentElement?.dataset.radius).toBe('sm');
  const skeleton = screen.getByRole('status', { name: '等待数据' });
  expect([...skeleton.querySelectorAll<HTMLElement>('.iui-skeleton-line')].map(line => line.dataset.radius)).toEqual(['none', 'none']);
  expect(screen.getByText('行程已同步').closest('[role="status"]')?.getAttribute('data-radius')).toBe('xl');
  expect(getComputedStyle(container.querySelector('.iui-spinner-indicator')!).color).toBe('var(--iui-tone-ink)');
  const progressBar = screen.getByRole('progressbar', { name: '同步进度' }) as HTMLProgressElement;
  expect(progressBar.value).toBe(25);
  expect(getComputedStyle(progressBar.parentElement!).getPropertyValue('--iui-progress-color')).toBe('var(--iui-tone-ink)');
});
