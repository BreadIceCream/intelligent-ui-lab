import { expect, test, type Page } from '@playwright/test';
import { closeInspector } from './workspace-layout';

const types = ['Stack', 'Spacer', 'ScrollArea', 'AspectRatio', 'NumberInput', 'RangeSlider', 'Combobox', 'MultiSelect', 'Tabs', 'Tooltip', 'Popover', 'Dialog', 'Spinner', 'Skeleton', 'Alert', 'AreaChart', 'ScatterChart'] as const;
const roots: Record<(typeof types)[number], string> = {
  Stack: '.iui-stack', Spacer: '.iui-spacer', ScrollArea: '.iui-scroll-area', AspectRatio: '.iui-aspect-ratio',
  NumberInput: '.iui-number-group', RangeSlider: '.iui-range-heading', Combobox: '.iui-combobox-input', MultiSelect: '.iui-combobox-input',
  Tabs: '.iui-tabs-list', Tooltip: '.iui-tooltip-trigger', Popover: '.iui-layer-trigger', Dialog: '.iui-layer-trigger',
  Spinner: '.iui-spinner', Skeleton: '.iui-skeleton', Alert: '.iui-alert', AreaChart: 'figure.iui-chart', ScatterChart: 'figure.iui-chart',
};
const preview = (page: Page) => page.getByTestId('tree-preview');
async function choose(page: Page, name: string) {
  const menu = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name, exact: true }).click();
}
async function inspect(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
  return JSON.parse(await page.getByRole('textbox', { name: '节点树 JSON' }).inputValue());
}
async function latest(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
  return JSON.parse((await page.getByTestId('latest-event').innerText()).trim());
}
function meaning(tree: any): unknown {
  const keys = ['label', 'content', 'onChange', 'onClick', 'value', 'options', 'min', 'max', 'unit', 'asset', 'alt', 'labels', 'values', 'xValues', 'yValues'];
  return { id: tree.id, type: tree.type, props: Object.fromEntries(keys.filter(key => key in tree.props).map(key => [key, tree.props[key]])), children: tree.children?.map(meaning) };
}
test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4173' ? route.continue() : route.abort());
});

for (const [width, theme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`新增 17 个默认和自定义样本 ${width}px ${theme}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    for (const type of types) {
      await choose(page, type);
      let initial: unknown;
      let initialProps: unknown;
      for (const mode of ['默认', '自定义'] as const) {
        await page.getByRole('group', { name: '样本外观' }).getByRole('button', { name: mode, exact: true }).click();
        await expect(page.getByRole('group', { name: '样本外观' }).getByRole('button', { name: mode, exact: true })).toHaveAttribute('aria-pressed', 'true');
        const tree = await inspect(page);
        expect(tree.type).toBe(type);
        if (mode === '默认') { initial = meaning(tree); initialProps = tree.props; }
        else { expect(meaning(tree)).toEqual(initial); expect(tree.props).not.toEqual(initialProps); }
        await expect(page.locator('[role="alert"]:not(.iui-alert)')).toHaveCount(0);
        await closeInspector(page);
        await expect(preview(page)).toBeVisible();
        await expect(preview(page).locator(roots[type]).first()).toBeAttached();
        if (type !== 'Spacer') await expect(preview(page).locator(roots[type]).first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await preview(page).screenshot({ path: info.outputPath(`${type}-${mode}-${width}.png`), animations: 'disabled' });
      }
    }
  });
}

test('数值、双滑块和选项记录派发正确值', async ({ page }) => {
  await page.goto('/#components');
  await choose(page, 'NumberInput');
  const number = preview(page).getByRole('spinbutton', { name: '咖啡粉重量' });
  await number.fill('18');
  await number.blur();
  expect(await latest(page)).toMatchObject({ type: 'change', nodeId: 'number-input', value: 18 });
  await closeInspector(page);
  await choose(page, 'RangeSlider');
  const range = preview(page).getByRole('slider');
  await expect(range).toHaveCount(2);
  await range.first().focus();
  await page.keyboard.press('ArrowRight');
  expect(await latest(page)).toMatchObject({ type: 'range', nodeId: 'range-slider', value: [91, 96] });
  await closeInspector(page);
  await choose(page, 'Combobox');
  await preview(page).getByRole('combobox', { name: '咖啡豆产区' }).fill('埃塞');
  await page.getByRole('option', { name: '埃塞俄比亚 耶加雪菲' }).click();
  expect(await latest(page)).toMatchObject({ type: 'select', nodeId: 'combobox', value: 'yirgacheffe' });
  await closeInspector(page);
  await choose(page, 'MultiSelect');
  await preview(page).getByRole('combobox', { name: '杯测风味' }).click();
  await page.getByRole('option', { name: '柑橘' }).click();
  // 多选菜单允许连续选择，退出菜单后才能从顶栏读取事件。
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox', { name: '杯测风味' })).toBeHidden();
  expect(await latest(page)).toMatchObject({ type: 'multiSelect', nodeId: 'multi-select', value: ['citrus'] });
});

test('标签页与浮层支持指针、键盘和关闭焦点', async ({ page }) => {
  await page.goto('/#components');
  await choose(page, 'Tabs');
  await preview(page).getByRole('tab', { name: '待读' }).click();
  expect(await latest(page)).toMatchObject({ type: 'select', nodeId: 'tabs', value: 'queued' });
  await closeInspector(page);
  await preview(page).getByRole('tab', { name: '正在读' }).focus();
  await page.keyboard.press('ArrowRight');
  expect(await latest(page)).toMatchObject({ type: 'select', nodeId: 'tabs', value: 'queued' });
  await closeInspector(page);
  await choose(page, 'Tooltip');
  const tip = preview(page).getByRole('button', { name: '什么是闷蒸？' });
  await tip.hover();
  await expect(page.getByRole('tooltip')).toContainText('少量热水');
  await page.mouse.move(1, 1);
  await tip.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(tip).toBeFocused();
  await expect(page.getByRole('tooltip')).toContainText('少量热水');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await choose(page, 'Popover');
  const pop = preview(page).getByRole('button', { name: '查看配方来源' });
  await pop.click();
  await expect(page.locator('.iui-popover-panel').getByText('来自 12 月 12 日手冲实验。', { exact: false })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pop).toBeFocused();
  await choose(page, 'Dialog');
  const open = preview(page).getByRole('button', { name: '查阅实验记录' });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '12 月 12 日 · 手冲杯测' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test('窄屏文字放大后区间控件和对话框仍可操作', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await choose(page, 'RangeSlider');
  const lower = preview(page).getByRole('slider', { name: '冲煮水温区间下限' });
  await lower.focus();
  await page.keyboard.press('ArrowRight');
  expect(await latest(page)).toMatchObject({ type: 'range', value: [91, 96] });
  await closeInspector(page);
  await choose(page, 'Dialog');
  await preview(page).getByRole('button', { name: '查阅实验记录' }).click();
  await expect(page.getByRole('dialog', { name: '12 月 12 日 · 手冲杯测' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('dialog-mobile-200.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await expect(preview(page).getByRole('button', { name: '查阅实验记录' })).toBeFocused();
});

test('面积图、散点图和比例图片呈现本地数据', async ({ page }) => {
  await page.goto('/#components');
  await choose(page, 'AreaChart');
  const area = preview(page).getByRole('figure', { name: '手冲各阶段的累计注水' });
  await expect(area).toContainText('240');
  await expect(area.locator('svg')).toBeVisible();
  await choose(page, 'ScatterChart');
  const scatter = preview(page).getByRole('figure', { name: '实验运行偏差' });
  await expect(scatter).toContainText('缓存 A');
  await expect(scatter).toContainText('-15');
  await expect(scatter.locator('.iui-scatter-point')).toHaveCount(6);
  await choose(page, 'AspectRatio');
  const image = preview(page).getByRole('img', { name: '阿尔卑斯山和晨光下的湖泊' });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
});

for (const width of [1280, 375]) {
  test(`手冲实验筛选的计算、排序和重置 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#components');
    await choose(page, '手冲实验筛选');
    const root = preview(page);
    await expect(root.getByRole('heading', { name: '手冲实验筛选' })).toBeVisible();
    await expect(root).toContainText('6 组');
    await expect(root).toContainText('84.8 分');
    const lower = root.getByRole('slider', { name: '冲煮水温下限' });
    await lower.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(root).toContainText('4 组');
    await expect(root).toContainText('85.0 分');
    await root.getByRole('button', { name: '重置筛选' }).click();
    await expect(root).toContainText('6 组');
    await root.getByRole('button', { name: '移除耶加雪菲' }).click();
    await root.getByRole('button', { name: '移除哥伦比亚蕙兰' }).click();
    await expect(root).toContainText('2 组');
    await expect(root).toContainText('83.5 分');
    await root.getByRole('button', { name: '移除云南保山' }).click();
    await expect(root).toContainText('0 组');
    await expect(root.getByText('没有匹配的配方')).toBeVisible();
    await root.getByRole('button', { name: '重置筛选' }).click();
    await expect(root).toContainText('6 组');
    await root.getByRole('combobox', { name: '用时上限' }).click();
    await page.getByRole('option', { name: '2 分 30 秒', exact: true }).click();
    await expect(root).toContainText('2 组');
    await expect(root).toContainText('84.5 分');
    await root.getByRole('button', { name: '重置筛选' }).click();
    const budget = root.getByRole('spinbutton', { name: '单杯预算上限' });
    await budget.fill('5');
    await budget.blur();
    await expect(root).toContainText('3 组');
    await expect(root).toContainText('83.7 分');
    const table = root.getByRole('table', { name: '符合条件的配方明细' });
    await expect(table.locator('tbody tr')).toHaveCount(3);
    await table.getByRole('button', { name: /评分/ }).click();
    const sorted = await table.locator('tbody tr td:last-child').allTextContents();
    await table.getByRole('button', { name: /评分/ }).click();
    expect(await table.locator('tbody tr td:last-child').allTextContents()).toEqual([...sorted].reverse());
    await root.getByRole('button', { name: '重置筛选' }).click();
    await expect(root).toContainText('6 组');
    await expect(root.getByRole('figure', { name: '命中配方 · 水温与评分' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath(`brew-${width}.png`), fullPage: true, animations: 'disabled' });
  });
}
