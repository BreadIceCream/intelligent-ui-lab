import { test, expect, type Page } from '@playwright/test';

async function sample(page: Page) {
  await page.goto('/#components');
  const open = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
}
async function inspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function apply(page: Page, tree: object) {
  await inspector(page);
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree, null, 2));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
}
const trigger = (page: Page) => page.getByTestId('tree-preview').getByRole('combobox', { name: '研磨粗细' });
async function latest(page: Page) {
  await inspector(page);
  return JSON.parse((await page.getByTestId('latest-event').innerText()).trim());
}

test('选择菜单鼠标、键盘、取消与禁用', async ({ page }, testInfo) => {
  await sample(page);
  const box = trigger(page);
  await expect(box).toContainText('中研磨');
  await box.click();
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('option', { name: '中研磨' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('option', { name: '粗研磨' }).click();
  await expect(box).toContainText('粗研磨');
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  expect(await latest(page)).toEqual({ type: 'select', nodeId: 'select', eventId: 'event_grind_size', value: '粗研磨' });
  await expect(page.getByTestId('event-count')).toHaveText('1');
  await box.focus();
  await page.keyboard.press('Enter');
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(box).toContainText('粗研磨');
  await expect(page.getByRole('option', { name: '粗研磨' })).toHaveAttribute('aria-selected', 'true');
  const highlighted = page.getByRole('option', { name: '中研磨' });
  await expect(highlighted).toHaveAttribute('aria-selected', 'false');
  await expect(box).toHaveAttribute('aria-activedescendant', (await highlighted.getAttribute('id'))!);
  await expect(highlighted).toHaveAttribute('data-highlighted');
  const highlightedColor = await highlighted.evaluate(el => getComputedStyle(el).backgroundColor);
  const selectedColor = await page.getByRole('option', { name: '粗研磨' }).evaluate(el => getComputedStyle(el).backgroundColor);
  expect(highlightedColor).not.toBe(selectedColor);
  await expect(page.getByRole('option', { name: '粗研磨' }).locator('svg')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('select-active-vs-selected.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('event-count')).toHaveText('1');
  await box.click();
  await page.getByRole('heading', { name: '下拉选择器' }).click();
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await expect(box).toContainText('粗研磨');
  await expect(page.getByTestId('event-count')).toHaveText('1');
  await box.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(box).toContainText('细研磨');
  await expect(page.getByTestId('event-count')).toHaveText('2');
  expect(await latest(page)).toEqual({ type: 'select', nodeId: 'select', eventId: 'event_grind_size', value: '细研磨' });
  await box.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await expect(box).toContainText('中研磨');
  await expect(page.getByTestId('event-count')).toHaveText('3');
  await expect(box).not.toBeFocused();
  await box.click();
  await page.getByRole('option', { name: '中研磨' }).click();
  await expect(page.getByTestId('event-count')).toHaveText('3');
  await apply(page, { id: 'select', type: 'Select', props: { label: '研磨粗细', value: '中研磨', options: ['细研磨', '中研磨', '粗研磨'], onChange: 'event_grind_size', disabled: true } });
  await expect(box).toBeDisabled();
  const rect = (await box.boundingBox())!;
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.getByTestId('event-count')).toHaveText('0');
});

for (const [width, colorScheme] of [[1280, 'light'], [1280, 'dark'], [375, 'light'], [375, 'dark']] as const) {
  test(`展开选择菜单样式 ${width}px ${colorScheme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    await sample(page);
    const box = trigger(page);
    await box.click();
    const menu = page.getByRole('listbox');
    await expect(menu).toBeVisible();
    const selected = page.getByRole('option', { name: '中研磨' });
    await expect(selected).toHaveAttribute('aria-selected', 'true');
    await expect(selected.locator('svg')).toBeVisible();
    const styles = await menu.evaluate(el => { const css = getComputedStyle(el); return { radius: css.borderRadius, padding: css.padding, shadow: css.boxShadow }; });
    expect(styles.radius).toBe('16px');
    expect(styles.padding).toBe('6px');
    expect(styles.shadow).not.toBe('none');
    const option = await selected.evaluate(el => { const css = getComputedStyle(el); return { font: css.fontSize, line: css.lineHeight, padding: css.padding }; });
    expect(option).toEqual({ font: '14px', line: '20px', padding: '4px 10px' });
    const bounds = (await menu.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`select-open-${width}-${colorScheme}.png`), animations: 'disabled' });
  });
}

test('长列表在底部避让并滚动到最后一项', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 500 });
  await sample(page);
  const options = Array.from({ length: 30 }, (_, i) => `选项 ${String(i + 1).padStart(2, '0')}`);
  await apply(page, { id: 'long-root', type: 'Box', props: {}, children: [
    { id: 'before', type: 'Text', props: { content: '菜单定位前的内容\n'.repeat(24) } },
    { id: 'long-select', type: 'Select', props: { label: '研磨粗细', value: options[0], options, onChange: 'event_long' } },
    { id: 'after', type: 'Text', props: { content: '菜单定位后的内容\n'.repeat(24) } },
  ] });
  await page.getByRole('button', { name: '收起检查器' }).click();
  const box = trigger(page);
  await box.scrollIntoViewIfNeeded();
  await box.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - 460));
  expect((await box.boundingBox())!.y).toBeGreaterThan(300);
  await box.click();
  const menu = page.getByRole('listbox');
  await expect(menu).toHaveAttribute('data-side', 'top');
  const bounds = (await menu.boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(500);
  expect(await menu.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await page.getByRole('option', { name: '选项 30' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('select-opens-up-at-bottom.png'), animations: 'disabled' });
  await page.getByRole('option', { name: '选项 30' }).click();
  await expect(box).toContainText('选项 30');
  expect(await latest(page)).toEqual({ type: 'select', nodeId: 'long-select', eventId: 'event_long', value: '选项 30' });
  await page.getByRole('button', { name: '收起检查器' }).click();
  await box.click();
  await page.screenshot({ path: testInfo.outputPath('select-long-list.png'), animations: 'disabled' });
});

test('200% 字号时窄屏展开菜单仍可操作', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await sample(page);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const box = trigger(page);
  await box.click();
  const menu = page.getByRole('listbox');
  await expect(menu).toBeVisible();
  const bounds = (await menu.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(800);
  await page.screenshot({ path: testInfo.outputPath('select-open-zoom-320.png'), animations: 'disabled' });
  await page.getByRole('option', { name: '粗研磨' }).click();
  await expect(box).toContainText('粗研磨');
});
