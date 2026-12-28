import { test, expect, type Locator, type Page } from '@playwright/test';
import { waitForWorkspaceLayout } from './workspace-layout';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Node = { id: string; type: string; props: Record<string, unknown>; children?: Node[] };
const fixture = (name: string): Node => JSON.parse(readFileSync(resolve('fixtures', `${name}.json`), 'utf8'));
const preview = (page: Page) => page.getByTestId('tree-preview');
async function select(page: Page, name: string) {
  const open = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name, exact: true }).click();
}
async function inspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function apply(page: Page, tree: Node | string) {
  await inspector(page);
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(typeof tree === 'string' ? tree : JSON.stringify(tree, null, 2));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
}
async function event(page: Page) {
  await inspector(page);
  return JSON.parse((await page.getByTestId('latest-event').innerText()).trim());
}
async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}
async function fontSize(locator: Locator) {
  return locator.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
}
async function descending(label: string, ...locators: Locator[]) {
  const sizes = await Promise.all(locators.map(fontSize));
  for (let i = 1; i < sizes.length; i++) expect(sizes[i - 1], `${label}: ${sizes.join(' > ')}`).toBeGreaterThan(sizes[i]);
}

function contrast(foreground: string, background: string) {
  const luminance = (color: string) => {
    const rgb = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => {
      const s = n / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const [a, b] = [luminance(foreground), luminance(background)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
function findNode(node: Node, id: string): Node | undefined {
  return node.id === id ? node : node.children?.map(child => findNode(child, id)).find(Boolean);
}
async function setRange(page: Page, name: string, target: number, min: number) {
  const slider = preview(page).getByRole('slider', { name });
  await slider.focus();
  await page.keyboard.press('Home');
  for (let value = min; value < target; value++) await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue(String(target));
}

for (const [width, theme, zoom] of [[1280, 'light', false], [375, 'dark', false], [375, 'light', true]] as const) {
  test(`字号层级：折叠面板 ${width} ${theme}${zoom ? ' 放大' : ''}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    if (zoom) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await select(page, 'Disclosure');
    const panel = preview(page).locator('details');
    await panel.locator(':scope > summary').click();
    await page.screenshot({ path: testInfo.outputPath('disclosure-expanded.png'), fullPage: true });
    await descending('独立折叠面板', page.locator('.preview__intro h2'), panel.locator(':scope > summary'), panel.locator('.iui-text'));
    await noPageOverflow(page);
  });

  test(`字号层级：嵌套折叠面板 ${width} ${theme}${zoom ? ' 放大' : ''}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    if (zoom) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const nested: Node = { id: 'outer', type: 'Disclosure', props: { label: '外层标题' }, children: [
      { id: 'inner', type: 'Disclosure', props: { label: '内层标题' }, children: [
        { id: 'body', type: 'Markdown', props: { content: '# 嵌套一级\n\n## 嵌套二级\n\n嵌套正文' } },
      ] },
    ] };
    await apply(page, nested);
    if (width === 375) await page.getByRole('button', { name: '收起检查器', exact: true }).click();
    const outer = preview(page).locator('details').first();
    const inner = outer.locator('details');
    const innerIcon = inner.locator(':scope > summary svg');
    const before = await innerIcon.evaluate(el => getComputedStyle(el).transform);
    expect(before).toBe('none');
    await outer.locator(':scope > summary').click();
    await page.screenshot({ path: testInfo.outputPath('nested-inner-collapsed.png'), fullPage: true });
    expect(await innerIcon.evaluate(el => getComputedStyle(el).transform)).toBe(before);
    await inner.locator(':scope > summary').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath('nested-disclosure-expanded.png'), fullPage: true });
    const body = inner.getByText('嵌套正文', { exact: true });
    await descending('嵌套折叠面板', outer.locator(':scope > summary'), inner.locator(':scope > summary'), inner.getByRole('heading', { name: '嵌套一级' }), inner.getByRole('heading', { name: '嵌套二级' }), body);
    await noPageOverflow(page);
  });
}

test('字号层级：出行费用明细', async ({ page }) => {
  await page.goto('/#components');
  await select(page, '出行预算');
  await preview(page).getByText('费用明细', { exact: true }).click();
  await descending('费用名称', preview(page).getByRole('heading', { name: '山湖徒步' }), preview(page).getByText('费用明细', { exact: true }), preview(page).getByText('往返车费', { exact: true }));
  await descending('费用金额', preview(page).getByRole('heading', { name: '山湖徒步' }), preview(page).getByText('费用明细', { exact: true }), preview(page).locator('.iui-row').filter({ has: page.getByText('往返车费', { exact: true }) }).locator('.iui-value'));
});

test('字号层级：食谱', async ({ page }) => {
  await page.goto('/#components');
  await select(page, '食谱配方');
  await descending('食谱', preview(page).getByRole('heading', { name: '松饼食谱' }), preview(page).getByRole('heading', { name: '干料' }), preview(page).getByText('普通面粉', { exact: true }));
});
test('字号层级：表格', async ({ page }) => {
  await page.goto('/#components');
  await select(page, 'Table');
  await descending('表格', preview(page).locator('caption'), preview(page).locator('th').first(), preview(page).locator('td').first());
});
for (const type of ['BarChart', 'LineChart']) {
  test(`字号层级：${type}`, async ({ page }) => {
    await page.goto('/#components');
    await select(page, type);
    await descending(type, preview(page).locator('figcaption'), preview(page).locator('dd').first(), preview(page).locator('dt').first());
  });
}
test('字号层级：卡片', async ({ page }) => {
  await page.goto('/#components');
  await select(page, 'Card');
  await descending('卡片', page.locator('.preview__intro h2'), preview(page).getByRole('heading', { name: '海岸手冲' }), preview(page).locator('.iui-text'));
});

test('字号层级：Markdown 各级标题与正文', async ({ page }) => {
  await page.goto('/#components');
  await apply(page, { id: 'headings', type: 'Markdown', props: { content: '# 一级\n\n## 二级\n\n### 三级\n\n#### 四级\n\n##### 五级\n\n###### 六级\n\n正文内容' } });
  await descending('Markdown', ...['一级', '二级', '三级', '四级', '五级', '六级'].map(name => preview(page).getByRole('heading', { name, exact: true })), preview(page).getByText('正文内容', { exact: true }));
});
test('食谱七种配料实时换算并往返', async ({ page }, testInfo) => {
  await page.goto('/#components');
  await select(page, '食谱配方');
  const names = ['普通面粉', '泡打粉', '细砂糖', '盐', '牛奶', '鸡蛋', '融化的无盐黄油'];
  const units = ['克', '克', '克', '克', '毫升', '个', '克'];
  const check = async (amounts: string[]) => {
    for (let i = 0; i < names.length; i++) {
      const row = preview(page).locator('.iui-row').filter({ has: page.getByText(names[i], { exact: true }) });
      await expect(row.locator('.iui-value')).toHaveText(`${amounts[i]} ${units[i]}`);
    }
  };
  await check(['150', '6', '15', '1', '180', '1', '20']);
  await setRange(page, '份数', 6, 1);
  await check(['300', '12', '30', '2', '360', '2', '40']);
  await page.screenshot({ path: testInfo.outputPath('recipe-six-servings.png'), fullPage: true });
  await expect(preview(page)).not.toContainText('按 3 份');
  await setRange(page, '份数', 1, 1);
  await check(['50', '2', '5', '0.33', '60', '0.33', '6.67']);
  await setRange(page, '份数', 12, 1);
  await check(['600', '24', '60', '4', '720', '4', '80']);
  await setRange(page, '份数', 3, 1);
  await check(['150', '6', '15', '1', '180', '1', '20']);
});

test('温度绑定边界、编辑倍率与非法引用恢复', async ({ page }) => {
  await page.goto('/#components');
  await select(page, '温度调节');
  const result = preview(page).locator('.iui-row').filter({ hasText: '华氏温度' }).locator('.iui-value');
  await expect(result).toHaveText('68 °F');
  for (const [celsius, fahrenheit] of [[0, 32], [30, 86], [100, 212]]) {
    await setRange(page, '摄氏温度', celsius, 0);
    await expect(result).toHaveText(`${fahrenheit} °F`);
  }
  const modified = fixture('temperature');
  findNode(modified, 'fahrenheit-value')!.props.scale = 2;
  await apply(page, modified);
  await expect(result).toHaveText('72 °F');
  for (const [field, value] of [['source', 'missing'], ['source', 'temperature-title'], ['scale', 'bad']] as const) {
    const invalid = structuredClone(modified);
    findNode(invalid, 'fahrenheit-value')!.props[field] = value;
    await apply(page, invalid);
    await expect(page.getByRole('alert')).toContainText(field);
    await expect(result).toHaveText('72 °F');
    await setRange(page, '摄氏温度', 21, 0);
    await expect(result).toHaveText('74 °F');
    await apply(page, modified);
    await expect(page.getByRole('alert')).toHaveCount(0);
  }
});

test('出行预算人数、费用明细和本地图片', async ({ page }, testInfo) => {
  const external: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173') { external.push(url.href); await route.abort(); return; }
    await route.continue();
  });
  await page.goto('/#components');
  await select(page, '出行预算');
  const image = preview(page).getByRole('img', { name: '雪山下的松林与蓝绿色湖泊' });
  await expect(image).toBeVisible();
  expect(await image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  const amount = (name: string) => preview(page).locator('.iui-row').filter({ has: page.getByText(name, { exact: true }) }).locator('.iui-value');
  await expect(amount('预计总费用')).toHaveText('336 元');
  await preview(page).getByText('费用明细', { exact: true }).click();
  for (const [name, text] of [['往返车费', '160 元'], ['午餐', '76 元'], ['景区门票', '100 元']]) await expect(amount(name)).toHaveText(text);
  await preview(page).getByRole('button', { name: '增加出行人数' }).click();
  await expect(amount('预计总费用')).toHaveText('504 元');
  for (const [name, text] of [['往返车费', '240 元'], ['午餐', '114 元'], ['景区门票', '150 元']]) await expect(amount(name)).toHaveText(text);
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'travelers', eventId: 'update_travelers', value: 3 });
  await page.screenshot({ path: testInfo.outputPath('trip-three-travelers.png'), fullPage: true });
  const tree = fixture('trip');
  findNode(tree, 'landscape')!.props.asset = 'https://example.invalid/remote.png';
  await apply(page, tree);
  await expect(page.getByRole('alert')).toContainText('asset');
  await expect(amount('预计总费用')).toHaveText('504 元');
  expect(external).toEqual([]);
});

for (const width of [375, 1280]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`样本布局 ${width}px ${colorScheme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/#components');
    for (const [name, heading, file] of [
      ['温度调节', '温度调节器', 'temperature'],
      ['食谱配方', '松饼食谱', 'recipe'],
      ['Markdown', '手冲咖啡笔记', 'markdown'],
    ]) {
      await select(page, name);
      await expect(preview(page).getByRole('heading', { name: heading })).toBeVisible();
      await noPageOverflow(page);
      if (file === 'recipe') {
        const dry = (await preview(page).getByRole('heading', { name: '干料' }).boundingBox())!;
        const wet = (await preview(page).getByRole('heading', { name: '湿料' }).boundingBox())!;
        if (width === 375) expect(wet.y).toBeGreaterThan(dry.y);
        else expect(wet.x).toBeGreaterThan(dry.x);
      }
      await page.screenshot({ path: testInfo.outputPath(`${file}-${width}-${colorScheme}.png`), fullPage: true });
    }
    await inspector(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath(`inspector-${width}-${colorScheme}.png`), fullPage: true });
    const longTree: Node = { id: 'long-root', type: 'Box', props: {}, children: [
      { id: 'long-label', type: 'Slider', props: { label: '很长的中文滑块标签用于验证窄屏中所有文字都能够完整显示并自然换行', value: 20, onChange: 'long_event' } },
      { id: 'long-code', type: 'Markdown', props: { content: `## 长代码\n\n\`\`\`text\n${'0123456789'.repeat(30)}\n\`\`\`` } },
    ] };
    await apply(page, longTree);
    if (width === 375) await page.getByRole('button', { name: '收起检查器', exact: true }).click();
    await expect(preview(page).getByRole('slider')).toBeVisible();
    const code = preview(page).locator('pre');
    await expect(code).toBeVisible();
    await noPageOverflow(page);
    expect(await code.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    await code.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    expect(await code.evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1)).toBe(true);
    const bounds = await preview(page).getByRole('slider').boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath(`long-content-${width}-${colorScheme}.png`), fullPage: true });
  });
}

test('用户指定视口食谱截图', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1553, height: 785 });
  await page.goto('/#components');
  await select(page, '食谱配方');
  await expect(preview(page).getByRole('heading', { name: '松饼食谱' })).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('recipe-1553x785.png'), fullPage: true });
});

for (const colorScheme of ['light', 'dark'] as const) test(`官方样式、对比度和图标 ${colorScheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  await page.goto('/#components');
  await select(page, '食谱配方');
  const colors = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    const secondary = getComputedStyle(document.querySelector('.iui-text[data-color="secondary"]')!);
    const primary = getComputedStyle(document.querySelector('.iui-text:not([data-color="secondary"])')!);
    return { font: body.fontFamily, size: body.fontSize, line: body.lineHeight, background: root.backgroundColor, primary: primary.color, secondary: secondary.color };
  });
  expect(colors.font).toContain('system-ui');
  expect(colors.size).toBe('16px');
  expect(colors.line).toBe('24px');
  expect(colors.background).toBe(colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(13, 13, 13)');
  expect(colors.primary).toBe(colorScheme === 'light' ? 'rgb(13, 13, 13)' : 'rgb(255, 255, 255)');
  expect(colors.secondary).toBe(colorScheme === 'light' ? 'rgb(93, 93, 93)' : 'rgb(175, 175, 175)');
  expect(contrast(colors.primary, colors.background)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(colors.secondary, colors.background)).toBeGreaterThanOrEqual(4.5);
  const slider = preview(page).getByRole('slider', { name: '份数' });
  const metrics = await slider.evaluate(el => {
    const computed = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.display = 'block';
    probe.style.width = computed.getPropertyValue('--iui-slider-track-size');
    probe.style.height = computed.getPropertyValue('--iui-slider-thumb-size');
    el.parentElement!.appendChild(probe);
    const dimensions = getComputedStyle(probe);
    const label = el.parentElement!.querySelector('label')!;
    const result = { track: dimensions.width, thumb: dimensions.height, label: getComputedStyle(label).fontSize };
    probe.remove();
    return result;
  });
  expect(metrics).toEqual({ track: '24px', thumb: '20px', label: '14px' });
  for (let i = 0; i < 80 && !(await slider.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(slider).toBeFocused();
  await expect(slider).toHaveCSS('outline-style', 'none');
  await expect(slider).toHaveCSS('box-shadow', 'none');
  const readout = preview(page).locator('.iui-slider-value');
  await expect(readout).toHaveCSS('text-decoration-line', 'underline');
  await expect(readout).toHaveCSS('text-decoration-thickness', '2px');
  expect(contrast(await readout.evaluate(el => getComputedStyle(el).color), colors.background)).toBeGreaterThanOrEqual(4.5);
  const icons = await page.locator('.catalog button svg, .toolbar button svg').evaluateAll(elements => elements.map(el => ({ fill: el.getAttribute('fill'), stroke: el.getAttribute('stroke') })));
  expect(icons.length).toBeGreaterThan(10);
  expect(icons.every(icon => icon.fill === 'none' && icon.stroke === 'currentColor')).toBe(true);
  for (const [selector, size, stroke] of [
    ['.catalog button:not(.catalog-toggle) svg', 16, 1.75],
    ['.toolbar-button:not(.catalog-toggle):visible svg', 18, 1.75],
    ['.catalog-toggle:visible svg', 20, 1.7],
  ] as const) {
    const metrics = await page.locator(selector).evaluateAll(elements => elements.filter(el => el.getBoundingClientRect().width > 0).map(el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, stroke: getComputedStyle(el).strokeWidth })));
    expect(metrics.length).toBeGreaterThan(0);
    expect(metrics.every(metric => metric.width === size && metric.height === size && parseFloat(metric.stroke) === stroke)).toBe(true);
  }
  for (const group of await preview(page).locator('.iui-grid > .iui-box').all()) {
    const rows = group.locator('.iui-row');
    const edges = await rows.locator('.iui-value').evaluateAll(els => els.map(el => el.getBoundingClientRect().right));
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(1);
  }
});

for (const width of [320, 375]) test(`文字放大 200% 下窄屏 ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/#components');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page.getByRole('button', { name: '打开组件目录' }).click();
  const edges = await page.locator('#component-directory').evaluate(el => {
    const { top, bottom } = el.getBoundingClientRect();
    return { top, bottom, viewport: window.innerHeight };
  });
  expect(Math.abs(edges.top)).toBeLessThanOrEqual(1);
  expect(edges.bottom).toBeGreaterThanOrEqual(edges.viewport - 1);
  const markdownLines = await page.getByRole('button', { name: 'Markdown', exact: true }).evaluate(el => {
    const text = [...el.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() === 'Markdown')!;
    const range = document.createRange();
    range.selectNodeContents(text);
    return range.getClientRects().length;
  });
  expect(markdownLines).toBe(1);
  await page.screenshot({ path: testInfo.outputPath(`catalog-zoom-${width}.png`), fullPage: true });
  await select(page, '食谱配方');
  await expect(preview(page).getByRole('slider', { name: '份数' })).toBeVisible();
  await noPageOverflow(page);
  await select(page, 'Select');
  await expect(preview(page).getByRole('combobox', { name: '研磨粗细' })).toBeVisible();
  await select(page, 'Input');
  const titleLines = await page.locator('.breadcrumb h1').evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length;
  });
  expect(titleLines).toBe(1);
  await expect(preview(page).getByRole('textbox', { name: '咖啡豆名称' })).toBeVisible();
  await noPageOverflow(page);
  await select(page, 'Markdown');
  expect(await page.locator('.breadcrumb h1').evaluate(el => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects().length; })).toBe(1);
  await noPageOverflow(page);
  await apply(page, { id: 'long-heading', type: 'Heading', props: { content: '很长的中文标题用于验证放大文字之后依然可以完整阅读和自然换行' } });
  await page.getByRole('button', { name: '收起检查器' }).click();
  const heading = preview(page).getByRole('heading', { name: '很长的中文标题用于验证放大文字之后依然可以完整阅读和自然换行' });
  await expect(heading).toBeVisible();
  expect(await heading.evaluate(el => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) * 1.5)).toBe(true);
  await noPageOverflow(page);
  await expect(page.getByRole('button', { name: '打开检查器' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath(`input-zoom-${width}.png`), fullPage: true });
});

test('320px 原始字级目录与检查器', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/#components');
  await noPageOverflow(page);
  await select(page, 'Input');
  await inspector(page);
  await expect(page.getByRole('textbox', { name: '节点树 JSON' })).toBeVisible();
  await noPageOverflow(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('input-inspector-320.png'), fullPage: true });
});

test('目录按英文和中文搜索并清除', async ({ page }) => {
  await page.goto('/#components');
  const directory = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await directory.isVisible()) await directory.click();
  const search = page.getByRole('searchbox', { name: '查找组件' });
  await search.fill('stepper');
  await expect(page.getByRole('button', { name: 'Stepper', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Textarea', exact: true })).toHaveCount(0);
  await search.fill('步进');
  await expect(page.getByRole('button', { name: 'Stepper', exact: true })).toBeVisible();
  await search.fill('不存在的组件');
  await expect(page.getByText('未找到匹配的样本或组件。')).toBeVisible();
  await page.getByRole('button', { name: '清除搜索' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Textarea', exact: true })).toBeVisible();
});

test('三十种单项预览均可编辑和还原', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/#components');
  const types = ['Box', 'Text', 'Markdown', 'Slider', 'Button', 'Row', 'Grid', 'Heading', 'Divider', 'Value', 'Progress', 'Input', 'Checkbox', 'Select', 'Card', 'List', 'Disclosure', 'Image', 'Icon', 'Avatar', 'Badge', 'CodeBlock', 'Table', 'BarChart', 'LineChart', 'Switch', 'Textarea', 'RadioGroup', 'SegmentedControl', 'Stepper'];
  const expected: Record<string, string> = {
    Box: '.iui-box', Text: '.iui-text', Markdown: '.iui-markdown', Slider: 'input[type=range]',
    Button: 'button', Row: '.iui-row', Grid: '.iui-grid', Heading: 'h1,h2,h3,h4,h5,h6', Divider: 'hr',
    Value: '.iui-value', Progress: 'progress,[role=progressbar]', Input: 'input[type=text]', Checkbox: 'input[type=checkbox]', Select: '[role=combobox]',
    Card: '.iui-card', List: 'ol', Disclosure: 'details', Image: 'img', Icon: '[role=img]', Avatar: '[role=img]', Badge: '.iui-badge', CodeBlock: 'pre code', Table: 'table', BarChart: 'figure', LineChart: 'figure', Switch: '[role=switch]', Textarea: 'textarea', RadioGroup: '[role=radiogroup],fieldset', SegmentedControl: '[role=radiogroup],fieldset', Stepper: '[role=group]',
  };
  for (const type of types) {
    await select(page, type);
    await expect(preview(page).locator(expected[type]).first()).toBeVisible();
    await inspector(page);
    const editor = page.getByRole('textbox', { name: '节点树 JSON' });
    const tree: Node = JSON.parse(await editor.inputValue());
    expect(tree.type).toBe(type);
    const id = tree.id;
    tree.id = `edited-${id}`;
    if (type === 'Text' || type === 'Heading') tree.props.content = '编辑后的可见内容';
    if (type === 'Value') tree.props.value = 42;
    if (type === 'Progress') tree.props.value = 35;
    await apply(page, tree);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(preview(page).locator(expected[type]).first()).toBeVisible();
    if (type === 'Text' || type === 'Heading') await expect(preview(page)).toContainText('编辑后的可见内容');
    if (type === 'Value') await expect(preview(page).locator('.iui-value')).toContainText('42');
    if (type === 'Progress') await expect(preview(page).getByRole('progressbar')).toHaveAttribute('value', '35');
    await page.getByRole('button', { name: '还原样本' }).click();
    expect(JSON.parse(await editor.inputValue()).id).toBe(id);
    await expect(page.getByTestId('event-count')).toHaveText('0');
  }
});

test('输入、复选和选择控件派发有类型事件，禁用不派发', async ({ page }, testInfo) => {
  await page.goto('/#components');
  await select(page, 'Slider');
  const slider = preview(page).getByRole('slider', { name: '冲煮水温' });
  await expect(slider).toHaveValue('92');
  const sliderRect = (await slider.boundingBox())!;
  await page.mouse.move(sliderRect.x + sliderRect.width * .92, sliderRect.y + sliderRect.height / 2);
  await page.mouse.down();
  await page.mouse.move(sliderRect.x + sliderRect.width * .65, sliderRect.y + sliderRect.height / 2, { steps: 5 });
  await page.mouse.up();
  const sliderValue = Number(await slider.inputValue());
  expect(sliderValue).not.toBe(92);
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'slider', eventId: 'event_brew_temperature', value: sliderValue });
  await select(page, 'Input');
  const input = preview(page).getByRole('textbox', { name: '咖啡豆名称' });
  await input.fill('云南咖啡');
  await page.screenshot({ path: testInfo.outputPath('input-primitive.png'), fullPage: true });
  expect(await event(page)).toEqual({ type: 'input', nodeId: 'input', eventId: 'event_coffee_name', value: '云南咖啡' });
  await select(page, 'Checkbox');
  const checkbox = preview(page).getByRole('checkbox', { name: '预先润湿滤纸' });
  await checkbox.check();
  expect(await event(page)).toEqual({ type: 'check', nodeId: 'checkbox', eventId: 'event_wet_filter', value: true });
  await checkbox.uncheck();
  expect(await event(page)).toEqual({ type: 'check', nodeId: 'checkbox', eventId: 'event_wet_filter', value: false });
  await select(page, 'Select');
  const choice = preview(page).getByRole('combobox', { name: '研磨粗细' });
  await choice.click();
  await page.getByRole('option', { name: '粗研磨' }).click();
  expect(await event(page)).toEqual({ type: 'select', nodeId: 'select', eventId: 'event_grind_size', value: '粗研磨' });
  for (const type of ['Input', 'Checkbox', 'Select', 'Slider']) {
    await select(page, type);
    await inspector(page);
    const tree: Node = JSON.parse(await page.getByRole('textbox', { name: '节点树 JSON' }).inputValue());
    tree.props.disabled = true;
    await apply(page, tree);
    const control = type === 'Select' ? preview(page).getByRole('combobox') : preview(page).locator('input');
    await expect(control).toBeDisabled();
    const rect = (await control.boundingBox())!;
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(page.getByTestId('event-count')).toHaveText('0');
  }
});

test('新增输入控件交付类型正确的事件和禁用状态', async ({ page }) => {
  await page.goto('/#components');
  await select(page, 'Switch');
  const toggle = preview(page).getByRole('switch', { name: '显示水温提醒' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await event(page)).toEqual({ type: 'check', nodeId: 'switch', eventId: 'event_temperature_reminder', value: true });
  await select(page, 'Textarea');
  const textarea = preview(page).getByRole('textbox', { name: '冲煮笔记' });
  await textarea.fill('第一行\n第二行');
  await expect(textarea).toHaveValue('第一行\n第二行');
  expect(await event(page)).toEqual({ type: 'input', nodeId: 'textarea', eventId: 'event_brew_notes', value: '第一行\n第二行' });
  await select(page, 'RadioGroup');
  await preview(page).getByRole('radio', { name: '原色滤纸' }).click();
  await expect(preview(page).getByRole('radio', { name: '原色滤纸' })).toBeChecked();
  expect(await event(page)).toEqual({ type: 'select', nodeId: 'radio-group', eventId: 'event_filter_paper', value: '原色滤纸' });
  await select(page, 'SegmentedControl');
  await preview(page).getByRole('radio', { name: '冰饮' }).click();
  await expect(preview(page).getByRole('radio', { name: '冰饮' })).toBeChecked();
  expect(await event(page)).toEqual({ type: 'select', nodeId: 'segmented-control', eventId: 'event_brew_style', value: '冰饮' });
  await select(page, 'Stepper');
  const minus = preview(page).getByRole('button', { name: '减少冲煮杯数' });
  const plus = preview(page).getByRole('button', { name: '增加冲煮杯数' });
  await plus.click();
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'stepper', eventId: 'event_brew_cups', value: 3 });
  await plus.click();
  await expect(plus).toBeDisabled();
  await minus.click();
  await minus.click();
  await minus.click();
  await expect(minus).toBeDisabled();
  for (const type of ['Switch', 'Textarea', 'RadioGroup', 'SegmentedControl', 'Stepper']) {
    await select(page, type);
    await inspector(page);
    const tree: Node = JSON.parse(await page.getByRole('textbox', { name: '节点树 JSON' }).inputValue());
    tree.props.disabled = true;
    await apply(page, tree);
    const controls = preview(page).locator('input, textarea, button');
    expect(await controls.count()).toBeGreaterThan(0);
    for (const control of await controls.all()) await expect(control).toBeDisabled();
    const rect = (await controls.first().boundingBox())!;
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(page.getByTestId('event-count')).toHaveText('0');
  }
});

test('媒体与数据语义及 Disclosure 键盘切换', async ({ page }, testInfo) => {
  await page.goto('/#components');
  await select(page, 'Disclosure');
  const summary = preview(page).getByText('水温与注水建议', { exact: true });
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(preview(page)).toContainText('从 92°C 开始');
  await page.keyboard.press('Enter');
  await expect(preview(page).getByText('从 92°C 开始', { exact: false })).not.toBeVisible();
  await select(page, 'Image');
  const image = preview(page).getByRole('img', { name: '海岸线与海面' });
  expect(await image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('image-primitive.png'), fullPage: true });
  await select(page, 'List');
  await expect(preview(page).getByRole('listitem')).toHaveCount(3);
  await select(page, 'Table');
  await expect(preview(page).getByRole('table', { name: '冲煮配方对照' })).toBeVisible();
  await expect(preview(page).getByRole('columnheader', { name: '咖啡粉' })).toBeVisible();
  await expect(preview(page).getByRole('cell', { name: '240 毫升' })).toBeVisible();
  await select(page, 'BarChart');
  await expect(preview(page).getByRole('figure', { name: '不同研磨度的冲煮时间' })).toContainText('200');
  await page.screenshot({ path: testInfo.outputPath('bar-chart-primitive.png'), fullPage: true });
  await select(page, 'LineChart');
  await expect(preview(page).getByRole('figure', { name: '版本解决率' })).toContainText('42');
  await select(page, 'CodeBlock');
  await expect(preview(page).locator('pre code')).toContainText('const coffeeGrams = 15;');
});

test('窄屏目录与按钮反馈不依赖检查器', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 785 });
  await page.goto('/#components');
  await select(page, 'Button');
  const button = preview(page).getByRole('button', { name: '添加到清单' });
  await button.click();
  await expect(page.getByRole('status')).toContainText('已触发点击事件（第 1 次）');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('已触发点击事件（第 2 次）');
  await expect(page.getByRole('button', { name: '打开检查器' })).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) test(`默认与语义样式映射到当前主题令牌 ${colorScheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  await page.goto('/#components');
  const tree: Node = { id: 'root', type: 'Box', props: {}, children: [
    { id: 'styled', type: 'Box', props: { padding: 'md', gap: 'sm' }, children: [
      { id: 'text', type: 'Text', props: { content: '次要说明', color: 'secondary' } },
      { id: 'slider', type: 'Slider', props: { label: '语义滑块', value: 20, onChange: 'semantic_event' } },
    ] },
  ] };
  await apply(page, tree);
  const box = preview(page).locator('.iui-box[data-padding="md"][data-gap="sm"]');
  const text = preview(page).locator('.iui-text[data-color="secondary"]');
  await expect(text).toHaveText('次要说明');
  const values = await box.evaluate(el => {
    const style = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.paddingTop = 'var(--iui-space-md)';
    probe.style.paddingBottom = 'var(--iui-space-sm)';
    el.appendChild(probe);
    const measured = getComputedStyle(probe);
    const result = { padding: style.paddingTop, gap: style.rowGap, md: measured.paddingTop, sm: measured.paddingBottom };
    probe.remove();
    return result;
  });
  expect(values.padding).toBe(values.md);
  expect(values.gap).toBe(values.sm);
  const colors = await text.evaluate(el => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--iui-secondary)';
    el.appendChild(probe);
    const result = [getComputedStyle(el).color, getComputedStyle(probe).color];
    probe.remove();
    return result;
  });
  expect(colors[0]).toBe(colors[1]);
  await expect(preview(page).getByRole('slider')).toHaveValue('20');
});

test('范围、键盘焦点、拖动与按钮事件', async ({ page }) => {
  await page.goto('/#components');
  await select(page, '温度调节');
  const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
  await expect(slider).toHaveAttribute('min', '0');
  await expect(slider).toHaveAttribute('max', '100');
  await expect(slider).toHaveValue('20');
  // Navigate using Tab until the native slider receives focus.
  for (let i = 0; i < 80 && !(await slider.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(slider).toBeFocused();
  const focus = await slider.evaluate(el => {
    const style = getComputedStyle(el);
    return { outline: style.outlineStyle, shadow: style.boxShadow };
  });
  expect(focus).toEqual({ outline: 'none', shadow: 'none' });
  await expect(preview(page).locator('.iui-slider-value')).toHaveCSS('font-weight', '600');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('21');
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'n2', eventId: 'event_1', value: 21 });
  await waitForWorkspaceLayout(page);
  const rect = (await slider.boundingBox())!;
  await page.mouse.move(rect.x + rect.width * .21, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .7, rect.y + rect.height / 2, { steps: 10 });
  await expect(slider).toHaveCSS('outline-style', 'none');
  await expect(slider).toHaveCSS('box-shadow', 'none');
  await page.mouse.up();
  const value = Number(await slider.inputValue());
  expect(value).toBeGreaterThan(21);
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'n2', eventId: 'event_1', value });
  await expect(preview(page).locator('output')).toContainText(String(value));
  await page.mouse.click(rect.x + 1, rect.y + rect.height / 2);
  await expect(slider).toHaveCSS('outline-style', 'none');
  await expect(slider).toHaveCSS('box-shadow', 'none');
  await expect(slider).toHaveValue('0');
  await page.mouse.click(rect.x + rect.width - 1, rect.y + rect.height / 2);
  await expect(slider).toHaveValue('100');
  await select(page, '食谱配方');
  const servings = preview(page).getByRole('slider', { name: '份数' });
  await expect(servings).toHaveAttribute('min', '1');
  await expect(servings).toHaveAttribute('max', '12');
  await expect(servings).toHaveValue('3');
  await select(page, 'Button');
  await apply(page, { id: 'test-button', type: 'Button', props: { label: '添加到清单', onClick: 'event_button' } });
  const button = preview(page).getByRole('button', { name: '添加到清单' });
  await button.click();
  expect(await event(page)).toEqual({ type: 'click', nodeId: 'test-button', eventId: 'event_button' });
  await expect(page.getByTestId('event-count')).toHaveText('1');
  await button.focus();
  await page.keyboard.press('Enter');
  expect(await event(page)).toEqual({ type: 'click', nodeId: 'test-button', eventId: 'event_button' });
  await expect(page.getByTestId('event-count')).toHaveText('2');
  await apply(page, { id: 'test-button', type: 'Button', props: { label: '添加到清单', onClick: 'event_button', disabled: true } });
  const disabled = preview(page).getByRole('button', { name: '添加到清单' });
  await expect(disabled).toBeDisabled();
  const disabledRect = (await disabled.boundingBox())!;
  await page.mouse.click(disabledRect.x + disabledRect.width / 2, disabledRect.y + disabledRect.height / 2);
  await expect(page.getByTestId('event-count')).toHaveText('0');
  await apply(page, { id: 'partial', type: 'Slider', props: { label: '部分范围', value: 0, min: -20, onChange: 'partial_event' } });
  await expect(preview(page).getByRole('slider')).toHaveAttribute('min', '-20');
  await expect(preview(page).getByRole('slider')).toHaveAttribute('max', '100');
  await expect(preview(page).getByRole('slider')).toHaveValue('0');
});

test('重排节点、非法输入隔离和恢复', async ({ page }) => {
  await page.goto('/#components');
  const recipe = fixture('recipe');
  const children = recipe.children!.find(node => node.id === 'ingredient-grid')!.children!;
  const dry = children.findIndex(node => node.id === 'dry-ingredients');
  const wet = children.findIndex(node => node.id === 'wet-ingredients');
  [children[dry], children[wet]] = [children[wet], children[dry]];
  children[wet].children!.push({ id: 'extra', type: 'Text', props: { content: '追加干料标记' } });
  await apply(page, recipe);
  const content = await preview(page).innerText();
  expect(content.indexOf('湿料')).toBeLessThan(content.indexOf('干料'));
  expect(content).toContain('追加干料标记');
  const bad = structuredClone(recipe);
  bad.children![0].id = bad.children![1].id;
  await apply(page, bad);
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(preview(page)).toContainText('追加干料标记');
  await select(page, '温度调节');
  const confirmation = page.getByRole('group', { name: '确认切换样本' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(preview(page)).toContainText('追加干料标记');
  await select(page, '温度调节');
  await confirmation.getByRole('button', { name: '放弃草稿并切换' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(preview(page).getByRole('slider', { name: '摄氏温度' })).toHaveValue('20');
});

test('Markdown 语义、外部资源隔离和无业务请求', async ({ page }) => {
  const external: string[] = [];
  const api: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173') { external.push(url.href); await route.abort(); return; }
    if (['fetch', 'xhr'].includes(route.request().resourceType()) || /\/(api|model|generate)(\/|\?|$)/i.test(url.pathname)) api.push(url.href);
    await route.continue();
  });
  await page.goto('/#components');
  await select(page, '温度调节');
  await select(page, '食谱配方');
  await select(page, 'Markdown');
  await expect(preview(page).getByRole('heading', { name: '手冲咖啡笔记' })).toBeVisible();
  await expect(preview(page).locator('ul, ol').first()).toBeVisible();
  await expect(preview(page).locator('pre code')).toBeVisible();
  await expect(preview(page).locator('button, input')).toHaveCount(0);
  await apply(page, { id: 'malicious', type: 'Markdown', props: { content: '# 安全测试\n\n<img src="https://example.invalid/raw.png" onerror="window.markdownExecuted=1">\n\n![远程图片](https://example.invalid/image.png)\n\n[外链](https://example.invalid/path)\n\n```js\nwindow.markdownExecuted = 1\n```' } });
  await expect(preview(page).getByRole('heading', { name: '安全测试' })).toBeVisible();
  await expect(preview(page).locator('img, a, script, iframe')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).markdownExecuted)).toBeUndefined();
  expect(external).toEqual([]);
  expect(api).toEqual([]);
  expect(errors).toEqual([]);
});

test('主题切换、源码滚动与还原', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#components');
  await page.getByRole('button', { name: '打开组件目录' }).click();
  await page.getByRole('button', { name: '切换深色主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '切换浅色主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await select(page, '温度调节');
  await inspector(page);
  const editor = page.getByRole('textbox', { name: '节点树 JSON' });
  const tree: Node = { id: 'scroll', type: 'Markdown', props: { content: `## 编辑验证\n\n${'长文本'.repeat(300)}` } };
  await editor.fill(JSON.stringify(tree, null, 2) + '\n'.repeat(50));
  await editor.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; el.dispatchEvent(new Event('scroll')); });
  expect(await editor.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await editor.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await page.getByRole('button', { name: '应用到预览' }).click();
  await page.getByRole('button', { name: '收起检查器', exact: true }).click();
  await expect(preview(page).getByRole('heading', { name: '编辑验证' })).toBeVisible();
  await inspector(page);
  await page.getByRole('button', { name: '还原样本' }).click();
  await page.getByRole('button', { name: '收起检查器', exact: true }).click();
  await expect(preview(page).getByRole('slider', { name: '摄氏温度' })).toHaveValue('20');
  await inspector(page);
  expect(await editor.evaluate(el => [el.scrollTop, el.scrollLeft])).toEqual([0, 0]);
  await select(page, '食谱配方');
  await page.getByRole('button', { name: '收起检查器', exact: true }).click();
  await expect(preview(page).getByRole('slider', { name: '份数' })).toHaveValue('3');
  await inspector(page);
  expect(await editor.evaluate(el => [el.scrollTop, el.scrollLeft])).toEqual([0, 0]);
});
