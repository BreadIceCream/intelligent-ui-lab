import { expect, test, type Page } from '@playwright/test';
import { closeInspector } from './workspace-layout';

type Node = { id: string; type: string; props: Record<string, unknown>; children?: Node[] };
const preview = (page: Page) => page.getByTestId('tree-preview');

async function inspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function submit(page: Page, tree: Node) {
  await inspector(page);
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree, null, 2));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
}
async function apply(page: Page, tree: Node) {
  await submit(page, tree);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await closeInspector(page);
}
async function lastEvent(page: Page) {
  await inspector(page);
  return JSON.parse((await page.getByTestId('latest-event').innerText()).trim());
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth + 1));
}

const formTree: Node = { id: 'root', type: 'Row', props: { align: 'stretch' }, children: [
  { id: 'card', type: 'Card', props: { title: '订单设置', padding: 'md', paddingX: 'none', paddingY: 'xl', radius: 'none', surface: 'info', grow: true }, children: [
    { id: 'row', type: 'Row', props: { gap: 'xl', rowGap: 'sm', columnGap: 'xs', align: 'stretch' }, children: [
      { id: 'first', type: 'Text', props: { content: '待处理', weight: 'bold', italic: true, decoration: 'underline', color: 'danger' } },
      { id: 'divider', type: 'Divider', props: { orientation: 'vertical', variant: 'dashed', weight: 'thick' } },
      { id: 'second', type: 'Text', props: { content: '已审核' } },
    ] },
    { id: 'grid', type: 'Grid', props: { columns: 2, gap: 'xl', rowGap: 'sm', columnGap: 'none' }, children: [
      { id: 'grid-a', type: 'Text', props: { content: '项目甲' } },
      { id: 'grid-b', type: 'Text', props: { content: '项目乙' } },
    ] },
    { id: 'box', type: 'Box', props: { padding: 'sm', paddingX: 'xl', radius: 'xl' }, children: [
      { id: 'box-text', type: 'Text', props: { content: '轴向留白' } },
    ] },
    { id: 'badge', type: 'Badge', props: { content: '需复核', tone: 'warning', variant: 'solid', radius: 'xl' } },
    { id: 'progress', type: 'Progress', props: { label: '处理进度', value: 40, tone: 'success' } },
    { id: 'input', type: 'Input', props: { label: '订单编号', value: '12', inputMode: 'numeric', description: '请输入数字编号', radius: 'none', onChange: 'edit_order' } },
    { id: 'notes', type: 'Input', props: { label: '联系人', value: '小林', inputMode: 'text', radius: 'xl', onChange: 'edit_contact' } },
    { id: 'save', type: 'Button', props: { label: '保存订单', tone: 'accent', radius: 'xl', onClick: 'save_order' } },
    { id: 'disabled', type: 'Button', props: { label: '不可提交', tone: 'danger', radius: 'none', disabled: true, onClick: 'disabled_action' } },
  ] },
] };

const chartTree: Node = { id: 'chart-root', type: 'Box', props: { gap: 'xl' }, children: [
  { id: 'bar', type: 'BarChart', props: { label: '横向用量', labels: ['甲', '乙', '丙'], values: [0, 25, 50], unit: '克', orientation: 'horizontal', tone: 'warning', defaultOpen: true } },
  { id: 'line', type: 'LineChart', props: { label: '趋势', labels: ['一月', '二月', '三月'], values: [10, 20, 30], unit: '份', showDots: false, strokeWidth: 4, defaultOpen: true } },
  { id: 'scatter', type: 'ScatterChart', props: { label: '测量', labels: ['样本甲', '样本乙'], xValues: [-2, 5], yValues: [4, 8], xLabel: '横轴', yLabel: '纵轴', pointSize: 8, defaultOpen: true } },
  { id: 'diagram', type: 'Diagram', props: { label: '处理流程', levels: [['准备'], ['核对']], edges: [['准备', '核对']], gap: 'xl', radius: 'xl', tone: 'success', defaultOpen: true } },
  { id: 'control', type: 'Input', props: { label: '备注', value: '初始', onChange: 'edit_note' } },
] };

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === 'http://127.0.0.1:4173' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
});

for (const [width, theme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`布局、表单、状态及非法样式回滚 ${width}px ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    await apply(page, formTree);
    const root = preview(page);
    const card = root.locator('.iui-card');
    const cardStyle = await card.evaluate(el => {
      const css = getComputedStyle(el);
      return { top: parseFloat(css.paddingTop), right: parseFloat(css.paddingRight), bottom: parseFloat(css.paddingBottom), left: parseFloat(css.paddingLeft), radius: css.borderRadius, grow: css.flexGrow };
    });
    expect(cardStyle).toMatchObject({ right: 0, left: 0, radius: '0px', grow: '1' });
    expect(cardStyle.top).toBeGreaterThan(0);
    expect(cardStyle.bottom).toBe(cardStyle.top);
    const box = root.getByText('轴向留白').locator('..');
    const boxStyle = await box.evaluate(el => { const s = getComputedStyle(el); return { x: parseFloat(s.paddingLeft), y: parseFloat(s.paddingTop), radius: parseFloat(s.borderTopLeftRadius) }; });
    expect(boxStyle.x).toBeGreaterThan(boxStyle.y);
    expect(boxStyle.y).toBeGreaterThan(0);
    expect(boxStyle.radius).toBeGreaterThan(0);
    const row = root.locator('.iui-card > .iui-row');
    const gaps = await row.evaluate(el => { const s = getComputedStyle(el); return { row: parseFloat(s.rowGap), column: parseFloat(s.columnGap) }; });
    expect(gaps.row).toBeGreaterThan(gaps.column);
    expect(gaps.column).toBeGreaterThan(0);
    const grid = root.locator('.iui-grid');
    const gridGaps = await grid.evaluate(el => { const s = getComputedStyle(el); return { row: parseFloat(s.rowGap), column: parseFloat(s.columnGap) }; });
    expect(gridGaps.row).toBeGreaterThan(0);
    expect(gridGaps.column).toBe(0);
    const divider = root.getByRole('separator');
    await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
    const dividerSize = await divider.boundingBox();
    expect(dividerSize!.height).toBeGreaterThan(dividerSize!.width);
    await expect(divider).toHaveCSS('border-left-style', 'dashed');
    const text = root.getByText('待处理', { exact: true });
    await expect(text).toHaveCSS('font-weight', '700');
    await expect(text).toHaveCSS('font-style', 'italic');
    await expect(text).toHaveCSS('text-decoration-line', 'underline');
    await expect(text).toHaveAttribute('data-color', 'danger');
    await expect(root.getByText('需复核')).toHaveAttribute('data-tone', 'warning');
    await expect(root.getByRole('progressbar', { name: '处理进度' })).toHaveJSProperty('value', 40);
    const input = root.getByRole('textbox', { name: '订单编号' });
    await expect(input).toHaveAttribute('inputmode', 'numeric');
    await expect(input).toHaveAccessibleDescription('请输入数字编号');
    await expect(input).toHaveCSS('border-radius', '0px');
    const notes = root.getByRole('textbox', { name: '联系人' });
    expect(parseFloat(await notes.evaluate(el => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThan(0);
    await input.focus();
    await expect(input).toBeFocused();
    await input.fill('12345');
    expect(await lastEvent(page)).toMatchObject({ type: 'input', nodeId: 'input', eventId: 'edit_order', value: '12345' });
    await closeInspector(page);
    const save = root.getByRole('button', { name: '保存订单' });
    await expect(save).toHaveAttribute('data-tone', 'accent');
    expect(parseFloat(await save.evaluate(el => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThan(0);
    await expect(root.getByRole('button', { name: '不可提交' })).toBeDisabled();
    await save.click();
    expect(await lastEvent(page)).toMatchObject({ type: 'click', nodeId: 'save', eventId: 'save_order' });
    const invalid = structuredClone(formTree);
    invalid.props.style = { color: 'red' };
    await submit(page, invalid);
    await expect(page.getByRole('alert')).toContainText('style');
    await closeInspector(page);
    await expect(input).toHaveValue('12345');
    await expect(text).toHaveCSS('font-style', 'italic');
    await expect(save).toBeEnabled();
    await noOverflow(page);
    await root.screenshot({ path: info.outputPath(`overrides-${width}-${theme}.png`), animations: 'disabled' });
  });

  test(`图形覆盖、用户开合与当前数据 ${width}px ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    await apply(page, chartTree);
    const root = preview(page);
    const bar = root.getByRole('figure', { name: '横向用量' });
    await expect(bar).toHaveAttribute('data-orientation', 'horizontal');
    await expect(bar.locator('details')).toHaveAttribute('open', '');
    await expect(bar.locator('details')).toContainText('25 克');
    const barRects = bar.locator('.iui-chart-bar');
    await expect(barRects).toHaveCount(2);
    const lengths = await barRects.evaluateAll(els => els.map(el => Number(el.getAttribute('width'))));
    expect(lengths[1]).toBeGreaterThan(lengths[0]);
    const zero = bar.getByRole('button', { name: '甲，主序列 0 克' });
    await zero.focus();
    await page.keyboard.press('ArrowDown');
    await expect(bar.getByRole('button', { name: '乙，主序列 25 克' })).toBeFocused();
    const line = root.getByRole('figure', { name: '趋势' });
    await expect(line.locator('details')).toHaveAttribute('open', '');
    expect(await line.evaluate(el => (el as HTMLElement).style.getPropertyValue('--iui-chart-line-width'))).toBe('4px');
    await expect(line.locator('.iui-chart-point')).toHaveCount(1);
    const start = line.getByRole('button', { name: '一月，主序列 10 份' });
    await start.focus();
    await page.keyboard.press('End');
    await expect(line.getByRole('button', { name: '三月，主序列 30 份' })).toBeFocused();
    await expect(line.locator('.iui-line-readout')).toContainText('30');
    const scatter = root.getByRole('figure', { name: '测量' });
    await expect(scatter.locator('details')).toHaveAttribute('open', '');
    await expect(scatter.locator('.iui-scatter-point')).toHaveCount(2);
    expect(await scatter.locator('.iui-scatter-point').evaluateAll(els => els.map(el => el.getAttribute('r')))).toEqual(['8', '8']);
    await expect(scatter.locator('details')).toContainText('横轴 -2');
    await expect(scatter.locator('details')).toContainText('纵轴 8');
    const diagram = root.getByRole('figure', { name: '处理流程' });
    await expect(diagram.locator('details')).toHaveAttribute('open', '');
    await expect(diagram.getByRole('button', { name: '在图中标记 准备 → 核对' })).toBeVisible();
    expect(parseFloat(await diagram.locator('[data-node-name="准备"]').evaluate(el => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThan(0);
    await line.locator('summary').click();
    await diagram.locator('summary').click();
    await expect(line.locator('details')).not.toHaveAttribute('open', '');
    await expect(diagram.locator('details')).not.toHaveAttribute('open', '');
    await root.getByRole('textbox', { name: '备注' }).fill('已更新');
    await expect(line.locator('details')).not.toHaveAttribute('open', '');
    await expect(diagram.locator('details')).not.toHaveAttribute('open', '');
    await expect(bar.locator('details')).toHaveAttribute('open', '');
    await expect(scatter.locator('details')).toHaveAttribute('open', '');
    await diagram.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(diagram.locator('details')).toHaveAttribute('open', '');
    await expect(diagram.getByRole('button', { name: '在图中标记 准备 → 核对' })).toBeVisible();
    await noOverflow(page);
    await diagram.screenshot({ path: info.outputPath(`diagram-overrides-${width}-${theme}.png`), animations: 'disabled' });
  });
}
