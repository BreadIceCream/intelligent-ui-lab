import { expect, test, type Page } from '@playwright/test';
import { closeInspector } from './workspace-layout';

const preview = (page: Page) => page.getByTestId('tree-preview');

async function choose(page: Page, name: string) {
  const menu = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name, exact: true }).click();
  await closeInspector(page);
}

async function apply(page: Page, tree: unknown) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await closeInspector(page);
}

async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth + 1));
}

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === 'http://127.0.0.1:4173' && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`流程图的方向、标记和收起状态：375px ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    await choose(page, 'Diagram');
    const root = preview(page);
    const diagram = root.getByRole('figure', { name: '实验执行架构' });
    const canvas = diagram.getByRole('region', { name: '实验执行架构' });
    await expect(root).toHaveJSProperty('clientWidth', 343);
    await expect.poll(() => canvas.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await noPageOverflow(page);
    const details = diagram.locator('details');
    const summary = details.locator('summary');
    await expect(summary).toContainText('查看连线');
    await expect(summary).toContainText('7');
    await expect(details).not.toHaveAttribute('open', '');
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('open', '');
    const relations = [
      '任务描述 → 评估 Agent', '评估 Agent → 检索记忆', '评估 Agent → 搜索代码',
      '评估 Agent → 重排结果', '检索记忆 → 输出报告', '搜索代码 → 输出报告', '重排结果 → 输出报告',
    ];
    const buttons = details.getByRole('button', { name: /^在图中标记 / });
    await expect(buttons).toHaveCount(relations.length);
    for (const relation of relations) await expect(details.getByRole('button', { name: `在图中标记 ${relation}`, exact: true })).toBeVisible();
    const first = details.getByRole('button', { name: `在图中标记 ${relations[0]}`, exact: true });
    await first.focus();
    await expect(first).toBeFocused();
    await expect(diagram.locator('[data-node-name="任务描述"]')).toHaveAttribute('data-endpoint', 'source');
    await expect(diagram.locator('[data-node-name="评估 Agent"]')).toHaveAttribute('data-endpoint', 'target');
    await expect(diagram.locator('path[data-active="true"]')).toHaveCount(1);
    await page.keyboard.press('Space');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    const second = details.getByRole('button', { name: `在图中标记 ${relations[1]}`, exact: true });
    await second.hover();
    await expect(diagram.locator('[data-node-name="评估 Agent"]')).toHaveAttribute('data-endpoint', 'source');
    await expect(diagram.locator('[data-node-name="检索记忆"]')).toHaveAttribute('data-endpoint', 'target');
    await page.mouse.move(0, 0);
    await expect(diagram.locator('[data-node-name="任务描述"]')).toHaveAttribute('data-endpoint', 'source');
    await summary.click();
    await expect(details).not.toHaveAttribute('open', '');
    await expect(diagram.locator('path[data-active="true"]')).toHaveCount(0);
    await summary.click();
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    await noPageOverflow(page);
    await diagram.screenshot({ path: info.outputPath(`diagram-${theme}.png`), animations: 'disabled' });
  });
}

test('散点图用键盘浏览长标签和两轴读数，按需展开明细', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await apply(page, { id: 'scatter', type: 'ScatterChart', props: {
    label: '长标签散点图', labels: ['长标签：云南保山日晒批次实验记录', '长标签：哥伦比亚蕙兰水洗批次记录'],
    xLabel: '用时差（秒）', yLabel: '解决率差（百分点）', xValues: [-15, 7], yValues: [1, 8],
  } });
  const chart = preview(page).getByRole('figure', { name: '长标签散点图' });
  const target = chart.getByRole('button', { name: '浏览数据点' });
  const details = chart.locator('details');
  const summary = details.locator('summary');
  await expect(summary).toContainText('查看数据');
  await expect(summary).toContainText('2');
  await expect(details).not.toHaveAttribute('open', '');
  const readingId = await target.getAttribute('aria-describedby');
  expect(readingId).toBeTruthy();
  const reading = page.locator(`[id="${readingId}"]`);
  await expect(reading).toContainText('云南保山');
  await expect(reading).toContainText('-15');
  await expect(reading).toContainText('用时差（秒）');
  await target.focus();
  await page.keyboard.press('ArrowRight');
  await expect(target).toBeFocused();
  await expect(reading).toContainText('哥伦比亚蕙兰');
  await expect(reading).toContainText('7');
  await expect(reading).toContainText('8');
  await expect(reading).toContainText('解决率差（百分点）');
  await page.keyboard.press('Tab');
  await expect(summary).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', '');
  const rows = details.locator('dl > div');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('长标签：云南保山日晒批次实验记录');
  await expect(rows.nth(0)).toContainText('用时差（秒） -15');
  await expect(rows.nth(0)).toContainText('解决率差（百分点） 1');
  await expect(rows.nth(1)).toContainText('长标签：哥伦比亚蕙兰水洗批次记录');
  await expect(rows.nth(1)).toContainText('用时差（秒） 7');
  await expect(rows.nth(1)).toContainText('解决率差（百分点） 8');
  await noPageOverflow(page);
  await chart.screenshot({ path: info.outputPath('scatter-dark-200.png'), animations: 'disabled' });
  await summary.click();
  await expect(details).not.toHaveAttribute('open', '');
});

test('筛选后散点图读数和明细使用当前结果', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/#components');
  await choose(page, '手冲实验筛选');
  const root = preview(page);
  const chart = root.getByRole('figure', { name: '命中配方 · 水温与评分' });
  const target = chart.getByRole('button', { name: '浏览数据点' });
  await expect(target).toBeVisible();
  const summary = chart.locator('summary').filter({ hasText: '查看数据' });
  await expect(summary).toContainText('6');
  await expect(chart.locator('details')).not.toHaveAttribute('open', '');
  await target.focus();
  await page.keyboard.press('End');
  await root.getByRole('slider', { name: '冲煮水温下限' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(root).toContainText('4 组');
  await expect(root).toContainText('85.0 分');
  await expect(summary).toContainText('4');
  const readingId = await target.getAttribute('aria-describedby');
  const reading = page.locator(`[id="${readingId}"]`);
  await expect(reading).toContainText('蕙兰 B');
  await expect(reading).toContainText('96');
  await expect(reading).toContainText('86');
  await summary.click();
  const rows = chart.locator('details dl > div');
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: '蕙兰 B' })).toContainText('水温（°C） 96');
  await expect(rows.filter({ hasText: '蕙兰 B' })).toContainText('杯测评分 86');
  await expect(rows.filter({ hasText: '耶加 A' })).toHaveCount(0);
  await noPageOverflow(page);
});

test('深色放大文字下流程图的关系仍能读取和切换', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await choose(page, 'Diagram');
  const diagram = preview(page).getByRole('figure', { name: '实验执行架构' });
  const summary = diagram.locator('summary').filter({ hasText: '查看连线' });
  await summary.click();
  const relation = diagram.getByRole('button', { name: '在图中标记 评估 Agent → 检索记忆', exact: true });
  await expect(relation).toBeVisible();
  await relation.click();
  await expect(relation).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram.locator('[data-node-name="评估 Agent"]')).toHaveAttribute('data-endpoint', 'source');
  await expect(diagram.locator('[data-node-name="检索记忆"]')).toHaveAttribute('data-endpoint', 'target');
  await noPageOverflow(page);
  await diagram.screenshot({ path: info.outputPath('diagram-dark-200.png'), animations: 'disabled' });
  await relation.click();
  await expect(relation).toHaveAttribute('aria-pressed', 'false');
  await summary.click();
  await expect(diagram.locator('details')).not.toHaveAttribute('open', '');
});
