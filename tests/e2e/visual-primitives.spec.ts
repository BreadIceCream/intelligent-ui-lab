import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

type Node = { id: string; type: string; props: Record<string, any>; children?: Node[] };
const addedTypes = ['DatePicker', 'CopyButton', 'Link', 'Show', 'Carousel', 'Formula', 'DonutChart', 'Diagram', 'GeoMap'];
const preview = (page: Page) => page.getByTestId('tree-preview');
const preset = (page: Page, name: '默认' | '自定义') => page.getByRole('group', { name: '样本外观' }).getByRole('button', { name, exact: true });
async function choose(page: Page, name: string) {
  const menu = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name, exact: true }).click();
}
async function inspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function closeInspector(page: Page) {
  const close = page.getByRole('button', { name: '收起检查器', exact: true });
  if (await close.isVisible()) await close.click();
}
async function source(page: Page): Promise<Node> {
  await inspector(page);
  return JSON.parse(await page.getByRole('textbox', { name: '节点树 JSON' }).inputValue());
}
async function apply(page: Page, tree: Node) {
  await inspector(page);
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree, null, 2));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
}
async function event(page: Page) {
  await inspector(page);
  return JSON.parse((await page.getByTestId('latest-event').innerText()).trim());
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}
function meaning(node: Node): unknown {
  const keys = ['label', 'value', 'min', 'max', 'onChange', 'text', 'href', 'when', 'expression', 'labels', 'values', 'unit', 'levels', 'edges', 'latitudes', 'longitudes', 'content', 'asset', 'alt'];
  return { id: node.id, type: node.type, props: Object.fromEntries(keys.filter(key => key in node.props).map(key => [key, node.props[key]])), children: node.children?.map(meaning) };
}
async function metrics(page: Page) {
  return preview(page).evaluate(root => Array.from([root, ...root.querySelectorAll('*')]).filter(el => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }).map(el => {
    const css = getComputedStyle(el), rect = el.getBoundingClientRect(), base = root.getBoundingClientRect();
    return { tag: el.tagName, x: Math.round((rect.x - base.x) * 100) / 100, y: Math.round((rect.y - base.y) * 100) / 100,
      width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100,
      color: css.color, background: css.backgroundColor, border: css.border, radius: css.borderRadius,
      display: css.display, gap: css.gap, padding: css.padding, font: css.fontSize, weight: css.fontWeight,
      stroke: css.stroke, fill: css.fill };
  }));
}

for (const [width, theme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`九种新增组件双预览：${width}px ${theme}`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    const results: Record<string, unknown> = {};
    for (const type of addedTypes) {
      await choose(page, type);
      await expect(preset(page, '默认')).toHaveAttribute('aria-pressed', 'true');
      const pair: Record<string, { tree: Node; metrics: Awaited<ReturnType<typeof metrics>>; width: number }> = {};
      for (const appearance of ['默认', '自定义'] as const) {
        await preset(page, appearance).click();
        await expect(preset(page, appearance)).toHaveAttribute('aria-pressed', 'true');
        const tree = await source(page);
        expect(tree.type).toBe(type);
        await expect(page.getByRole('alert')).toHaveCount(0);
        await closeInspector(page);
        await expect(preview(page)).toBeVisible();
        if (type === 'Formula') {
          await expect(preview(page).locator('.katex .mfrac')).toBeVisible();
          await expect.poll(() => preview(page).locator('.katex').evaluate(el => getComputedStyle(el).fontFamily)).toContain('KaTeX');
        }
        if (type === 'GeoMap') {
          const land = preview(page).locator('.iui-geo-land');
          await expect(land).toHaveAttribute('d', /\S/);
          await expect.poll(() => land.evaluate(el => getComputedStyle(el).strokeWidth)).toBe('0.35px');
        }
        await noOverflow(page);
        const size = (await preview(page).boundingBox())!.width;
        const values = await metrics(page);
        const path = testInfo.outputPath('screenshots', type, `${appearance}.png`);
        mkdirSync(dirname(path), { recursive: true });
        await preview(page).screenshot({ path, animations: 'disabled' });
        pair[appearance] = { tree, metrics: values, width: size };
      }
      expect(pair['自定义'].width, `${type}: available width`).toBeCloseTo(pair['默认'].width, 1);
      expect(meaning(pair['自定义'].tree), `${type}: comparable content and behavior`).toEqual(meaning(pair['默认'].tree));
      expect(pair['自定义'].metrics, `${type}: computed appearance`).not.toEqual(pair['默认'].metrics);
      results[type] = pair;
    }
    writeFileSync(testInfo.outputPath(`computed-${width}-${theme}.json`), JSON.stringify(results, null, 2));
  });
}

test('复制仅由用户触发，使用最新文本并报告拒绝', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { writes: [] as string[], reject: false };
    Object.assign(window, { clipboardTest: state });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => {
      state.writes.push(text);
      if (state.reject) throw new DOMException('Denied', 'NotAllowedError');
    } } });
  });
  await page.goto('/#components');
  const tree: Node = { id: 'copy', type: 'CopyButton', props: { text: '第一版', label: '复制内容' } };
  await apply(page, tree);
  const copy = preview(page).getByRole('button', { name: '复制内容' });
  await expect(copy).toHaveAttribute('data-icon', 'copy');
  expect(await page.evaluate(() => (window as any).clipboardTest.writes)).toEqual([]);
  tree.props.text = '最新的中文内容';
  tree.props.icon = 'code';
  await apply(page, tree);
  await expect(copy).toHaveAttribute('data-icon', 'code');
  expect(await page.evaluate(() => (window as any).clipboardTest.writes)).toEqual([]);
  await preview(page).getByRole('button', { name: '复制内容' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).clipboardTest.writes)).toEqual(['最新的中文内容']);
  await expect(preview(page)).toContainText(/已复制|复制成功/);
  await expect(copy).toHaveAttribute('data-icon', 'check');
  await expect(copy).toHaveAttribute('data-icon', 'code');
  await page.evaluate(() => { (window as any).clipboardTest.reject = true; });
  await preview(page).getByRole('button', { name: '复制内容' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).clipboardTest.writes)).toEqual(['最新的中文内容', '最新的中文内容']);
  await expect(preview(page)).toContainText(/复制失败|无法复制/);
  tree.props.disabled = true;
  await apply(page, tree);
  await expect(preview(page).getByRole('button', { name: '复制内容' })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).clipboardTest.writes)).toHaveLength(2);
});

test('安全链接显示目标并隔离新窗口，渲染不访问外站', async ({ page, context }) => {
  const external: string[] = [];
  const navigationHeaders: Record<string, string>[] = [];
  await context.route('https://example.com/reference', async route => {
    navigationHeaders.push(await route.request().allHeaders());
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>本地拦截目标</title>' });
  });
  await page.route('**/*', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173') {
      external.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  await page.goto('/#components');
  await apply(page, { id: 'link', type: 'Link', props: { label: '参考资料', href: 'https://example.com/reference' } });
  await expect(page.getByRole('alert')).toHaveCount(0);
  const link = preview(page).getByRole('link', { name: /参考资料/ });
  await expect(link).toHaveAttribute('href', 'https://example.com/reference');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
  await expect(link).toHaveAttribute('rel', /\bnoreferrer\b/);
  await expect(preview(page)).toContainText('example.com');
  await link.focus();
  await expect(link).toBeFocused();
  expect(external).toEqual([]);
  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const popup = await popupPromise;
  await expect(popup).toHaveTitle('本地拦截目标');
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  expect(navigationHeaders).toHaveLength(1);
  expect(navigationHeaders[0].referer).toBeUndefined();
  expect(external).toEqual([]);
});

test('条件容器隐藏子树并阻止键盘访问，恢复后内容仍可用', async ({ page }) => {
  await page.goto('/#components');
  const tree: Node = { id: 'show', type: 'Show', props: { when: false }, children: [
    { id: 'hidden', type: 'Button', props: { label: '条件操作', onClick: 'conditional_action' } },
  ] };
  await apply(page, tree);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(preview(page).getByRole('button', { name: '条件操作' })).toHaveCount(0);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).not.toBe('条件操作');
  }
  tree.props.when = true;
  await apply(page, tree);
  const button = preview(page).getByRole('button', { name: '条件操作' });
  await expect(button).toBeVisible();
  await button.focus();
  await page.keyboard.press('Enter');
  expect(await event(page)).toEqual({ type: 'click', nodeId: 'hidden', eventId: 'conditional_action' });
  tree.props.when = false;
  await apply(page, tree);
  await expect(preview(page).getByRole('button', { name: '条件操作' })).toHaveCount(0);
});

test('新增语义属性改变信息层级并保留控件行为', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  const tree: Node = { id: 'root', type: 'Card', props: { surface: 'success', padding: 'md', gap: 'sm' }, children: [
    { id: 'icon', type: 'Icon', props: { name: 'flask', label: '实验', tile: true } },
    { id: 'badge', type: 'Badge', props: { content: '进行中', tone: 'info', dot: true } },
    { id: 'value', type: 'Value', props: { value: 42, prefix: '¥', unit: '元', tone: 'success', emphasis: true } },
    { id: 'progress', type: 'Progress', props: { label: '完成进度', value: 60, tone: 'violet', showLabel: false } },
    { id: 'slider', type: 'Slider', props: { label: '预算', value: 20, min: 0, max: 100, prefix: '¥', unit: '元', showBounds: false, onChange: 'set_budget' } },
    { id: 'check', type: 'Checkbox', props: { label: '检查清单', description: '补充说明', checked: false, strikeThrough: true, onChange: 'check_item' } },
    { id: 'table', type: 'Table', props: { caption: '预算表', columns: ['项目', '金额'], rows: [['咖啡', '42']], columnAligns: ['start', 'end'], emphasisColumn: 1 } },
    { id: 'code', type: 'Textarea', props: { label: '代码', value: 'const x = 1;', monospace: true, onChange: 'edit_code' } },
  ] };
  await apply(page, tree);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await closeInspector(page);
  await expect(preview(page).locator('.iui-card')).toHaveAttribute('data-surface', 'success');
  await expect(preview(page).getByRole('img', { name: '实验' })).toBeVisible();
  await expect(preview(page).getByRole('img', { name: '实验' })).toHaveAttribute('data-tile', 'true');
  await expect(preview(page).locator('.iui-badge')).toContainText('进行中');
  await expect(preview(page).locator('.iui-badge')).toHaveAttribute('data-dot', 'true');
  expect(parseFloat(await preview(page).locator('.iui-badge').evaluate(el => getComputedStyle(el, '::before').width))).toBeGreaterThan(0);
  await expect(preview(page).locator('.iui-value')).toHaveText('¥42 元');
  await expect(preview(page).locator('.iui-value')).toHaveAttribute('data-emphasis', 'true');
  const progress = preview(page).getByRole('progressbar', { name: '完成进度' });
  await expect(progress).toHaveAttribute('value', '60');
  await expect(preview(page).getByText('完成进度', { exact: true })).toHaveCount(0);
  const slider = preview(page).getByRole('slider', { name: '预算' });
  await expect(slider).toHaveAttribute('aria-valuetext', '¥20 元');
  await expect(preview(page).locator('.iui-slider-range')).toHaveCount(0);
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '¥21 元');
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'slider', eventId: 'set_budget', value: 21 });
  const check = preview(page).getByRole('checkbox', { name: '检查清单' });
  await expect(check).toHaveAccessibleDescription('补充说明');
  await check.check();
  await expect(check).toBeChecked();
  expect(await event(page)).toEqual({ type: 'check', nodeId: 'check', eventId: 'check_item', value: true });
  const label = preview(page).getByText('检查清单', { exact: true });
  await expect.poll(() => label.evaluate(el => getComputedStyle(el).textDecorationLine)).toContain('line-through');
  const cells = preview(page).getByRole('row', { name: /咖啡.*42/ }).getByRole('cell');
  expect(await cells.nth(1).evaluate(el => getComputedStyle(el).textAlign)).toMatch(/end|right/);
  expect(Number(await cells.nth(1).evaluate(el => getComputedStyle(el).fontWeight))).toBeGreaterThan(Number(await cells.nth(0).evaluate(el => getComputedStyle(el).fontWeight)));
  const textarea = preview(page).getByRole('textbox', { name: '代码' });
  expect(await textarea.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
  await noOverflow(page);
  await preview(page).screenshot({ path: testInfo.outputPath('semantic-properties.png'), animations: 'disabled' });
});

test('新增组件窄屏文字放大后仍可阅读且页面不横溢', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  for (const type of addedTypes) {
    await choose(page, type);
    await expect(preview(page)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await noOverflow(page);
  }
});

test('日期键盘选择、范围约束、焦点恢复和禁用', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  const tree: Node = { id: 'date', type: 'DatePicker', props: { label: '计划日期', value: '2026-12-26', min: '2026-12-24', max: '2026-12-28', onChange: 'set_date' } };
  await apply(page, tree);
  await closeInspector(page);
  const trigger = preview(page).getByRole('button', { name: /计划日期/ });
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  const dialog = page.getByRole('dialog', { name: '计划日期' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '2026年12月26日' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: '2026年12月23日' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: '2026年12月29日' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: '上个月' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: '下个月' })).toBeDisabled();
  const rect = (await dialog.boundingBox())!;
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(375);
  await dialog.screenshot({ path: testInfo.outputPath('date-calendar.png'), animations: 'disabled' });
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: '2026年12月27日' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('2026-12-27');
  expect(await event(page)).toEqual({ type: 'input', nodeId: 'date', eventId: 'set_date', value: '2026-12-27' });
  await closeInspector(page);
  await trigger.click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  tree.props.disabled = true;
  await apply(page, tree);
  await expect(trigger).toBeDisabled();
  await expect(page.getByTestId('event-count')).toHaveText('0');
});

test('窄屏轮播逐项到达最后一项且滚动局限在容器', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#components');
  await choose(page, 'Carousel');
  const track = preview(page).getByRole('list', { name: '周末路线导览' });
  const last = track.getByRole('listitem').last();
  await expect(last).toContainText('出发前检查');
  const next = preview(page).getByRole('button', { name: '下一项' });
  await expect(next).toBeEnabled();
  for (let i = 0; i < 10 && await next.isEnabled(); i++) {
    const previous = await track.evaluate(el => el.scrollLeft);
    await next.click();
    await expect.poll(() => track.evaluate(el => el.scrollLeft)).toBeGreaterThan(previous);
  }
  await expect(next).toBeDisabled();
  const visibility = await last.evaluate(el => {
    const item = el.getBoundingClientRect(), viewport = el.parentElement!.getBoundingClientRect();
    return item.right <= viewport.right + 1 && item.left >= viewport.left - 1;
  });
  expect(visibility).toBe(true);
  await noOverflow(page);
  await preview(page).screenshot({ path: testInfo.outputPath('carousel-last.png'), animations: 'disabled' });
  await preview(page).getByRole('button', { name: '上一项' }).click();
  await expect(next).toBeEnabled();
});

test('双线第三点、零值环图、分支和离线地图可读', async ({ page }, testInfo) => {
  const external: string[] = [];
  await page.route('**/*', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173') {
      external.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  await page.goto('/#components');
  await choose(page, 'LineChart');
  const chart = preview(page).getByRole('figure', { name: '版本解决率' });
  const points = chart.locator('.iui-line-target');
  await expect(points).toHaveCount(5);
  await points.nth(2).hover();
  const readout = chart.locator('.iui-line-readout');
  await expect(readout).toContainText('V3');
  await expect(readout).toContainText('Baseline');
  await expect(readout).toContainText('53');
  await expect(readout).toContainText('Memory Agent');
  await expect(readout).toContainText('67');
  await points.first().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(points.nth(2)).toBeFocused();
  await expect(readout).toContainText('53');
  await expect(readout).toContainText('67');
  await chart.screenshot({ path: testInfo.outputPath('line-third-point.png'), animations: 'disabled' });
  await choose(page, 'DonutChart');
  const donut = preview(page).getByRole('figure', { name: '实验成本构成' });
  await expect(donut.locator('.iui-donut-summary')).toContainText('54.72');
  await expect(donut).toContainText('Verification');
  await expect(donut.locator('.iui-donut-segment')).toHaveCount(3);
  await choose(page, 'Diagram');
  const diagram = preview(page).getByRole('figure', { name: '实验执行架构' });
  await expect(diagram.locator('.iui-diagram-node')).toHaveCount(6);
  await expect(diagram.locator('.iui-diagram-edge')).toHaveCount(7);
  await diagram.getByText('查看连线').click();
  await expect(diagram).toContainText('评估 Agent');
  await expect(diagram).toContainText('检索记忆');
  await expect(diagram).toContainText('输出报告');
  await choose(page, 'GeoMap');
  const map = preview(page).getByRole('figure', { name: '跨洲评估节点' });
  await expect(map.locator('.iui-geo-pin')).toHaveCount(2);
  await expect(map).toContainText('旧金山');
  await expect(map).toContainText('东京');
  const coordinates = await map.locator('.iui-geo-pin').evaluateAll(pins => pins.map(pin => [pin.getAttribute('cx'), pin.getAttribute('cy'), pin.getAttribute('transform')]));
  expect(coordinates[0]).not.toEqual(coordinates[1]);
  expect(external).toEqual([]);
});

test('分式下标排版，非法公式安全降级', async ({ page }) => {
  const external: string[] = [];
  await page.route('**/*', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173') {
      external.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  await page.goto('/#components');
  await apply(page, { id: 'formula', type: 'Formula', props: { expression: String.raw`\frac{x_1}{y_2}` } });
  const formula = preview(page).locator('.iui-formula');
  await expect(formula.locator('.katex .mfrac')).toBeVisible();
  await expect(formula.locator('.katex .msupsub')).toHaveCount(2);
  const chinese = String.raw`运输占比 = \frac{运输费}{总费用}`;
  await apply(page, { id: 'formula', type: 'Formula', props: { expression: chinese } });
  const fraction = formula.locator('.katex .mfrac');
  await expect(fraction.locator('.frac-line')).toBeVisible();
  await expect(fraction).toContainText('运输费');
  await expect(fraction).toContainText('总费用');
  const untrusted = String.raw`\href{https://example.com/}{运输费}`;
  await apply(page, { id: 'formula', type: 'Formula', props: { expression: untrusted } });
  await expect(formula.locator('a, iframe, img')).toHaveCount(0);
  const invalid = String.raw`\notARealCommand{hello}`;
  await apply(page, { id: 'formula', type: 'Formula', props: { expression: invalid } });
  await expect(formula).toHaveText(invalid);
  await expect(formula.locator('script, iframe, a, img')).toHaveCount(0);
  expect(external).toEqual([]);
});

for (const [width, theme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`实验组合状态联动与面板往返：${width}px ${theme}`, async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      const writes: string[] = [];
      Object.assign(window, { labClipboardWrites: writes });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { writes.push(text); } } });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#lab');
    const lab = page.locator('.visual-lab');
    await expect(lab.getByRole('heading', { name: 'Agent Evaluation Lab' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    const date = lab.getByRole('button', { name: /计划执行日期/ });
    await date.click();
    const dialog = page.getByRole('dialog', { name: '计划执行日期' });
    await expect(dialog.getByRole('button', { name: '2026年12月26日' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(date).toContainText('2026-12-27');
    await expect(lab.getByText(/2026-12-27.*100.*2\/4 完成/)).toBeVisible();
    await expect(lab.getByText('2/4 完成', { exact: true })).toBeVisible();
    const check = lab.getByRole('checkbox', { name: '配置 Agent 与 API' });
    await check.check();
    await expect(lab.getByText('3/4 完成', { exact: true })).toBeVisible();
    await expect(lab.getByRole('progressbar', { name: '准备进度' })).toHaveAttribute('value', '75');
    const slider = lab.getByRole('slider', { name: '测试任务数量' });
    await expect(slider).toHaveValue('100');
    await expect(lab.locator('.iui-value').filter({ hasText: '$16.80' })).toBeVisible();
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('110');
    await expect(lab.locator('.iui-value').filter({ hasText: '$18.48' })).toBeVisible();
    await lab.getByRole('radio', { name: '成本构成' }).check();
    await expect(lab.getByRole('figure', { name: '每 100 项任务的费用' })).toBeVisible();
    await expect(lab.getByRole('figure', { name: '各版本解决率' })).toHaveCount(0);
    await lab.getByRole('radio', { name: '执行架构' }).check();
    await expect(lab.getByRole('figure', { name: '任务处理流程' })).toBeVisible();
    await lab.getByRole('radio', { name: '性能对比' }).check();
    await expect(lab.getByRole('figure', { name: '各版本解决率' })).toBeVisible();
    await expect(check).toBeChecked();
    await expect(slider).toHaveValue('110');
    await expect(date).toContainText('2026-12-27');
    expect(await page.evaluate(() => (window as any).labClipboardWrites)).toEqual([]);
    await lab.getByRole('button', { name: '复制摘要' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).labClipboardWrites)).toEqual(['2026-12-27 · 110 项任务 · $18.48 · 3/4 完成']);
    await expect(lab.locator('.iui-copy').getByRole('status')).toHaveText('已复制');
    await noOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`lab-${width}-${theme}.png`), fullPage: true, animations: 'disabled' });
  });
}
