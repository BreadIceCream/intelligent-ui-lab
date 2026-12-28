import { expect, test, type Locator, type Page } from '@playwright/test';

async function visuals(locator: Locator) {
  return locator.evaluate(el => {
    const css = getComputedStyle(el);
    return { outlineStyle: css.outlineStyle, outlineWidth: css.outlineWidth, boxShadow: css.boxShadow,
      borderRadius: css.borderRadius, resize: css.resize, focusVisible: el.matches(':focus-visible') };
  });
}
async function noPointerRing(locator: Locator) {
  const style = await visuals(locator);
  expect(style.outlineStyle === 'none' || parseFloat(style.outlineWidth) === 0, 'pointer focus must not show an outline').toBe(true);
  expect(style.boxShadow, 'pointer focus must not show a shadow halo').toBe('none');
}
async function openInspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function choose(page: Page, type: string) {
  const open = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: type, exact: true }).click();
}

test('实验备注鼠标输入不高亮，Tab 返回时仍有键盘焦点', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#lab');
  const note = page.getByRole('textbox', { name: '实验备注' });
  await expect(note).toBeVisible();
  await note.click();
  await page.keyboard.type('鼠标输入 123');
  await expect(note).toHaveValue('鼠标输入 123');
  await note.screenshot({ path: testInfo.outputPath('note-pointer.png') });
  const pointer = await visuals(note);
  expect(pointer.borderRadius).toBe('10px');
  expect(pointer.resize).toBe('none');
  await noPointerRing(note);
  await page.keyboard.press('Tab');
  for (let i = 0; i < 100 && !(await note.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(note).toBeFocused();
  await expect(note).toHaveValue('鼠标输入 123');
  const keyboard = await visuals(note);
  expect(keyboard.focusVisible).toBe(true);
  expect(keyboard.outlineStyle !== 'none' && parseFloat(keyboard.outlineWidth) > 0 || keyboard.boxShadow !== 'none', 'keyboard focus must remain visible').toBe(true);
  await note.screenshot({ path: testInfo.outputPath('note-keyboard.png') });
});

test.describe('触屏输入', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 900 } });
  test('实验备注触屏聚焦无外框并可输入', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/#lab');
    const note = page.getByRole('textbox', { name: '实验备注' });
    await note.scrollIntoViewIfNeeded();
    const rect = (await note.boundingBox())!;
    await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await expect(note).toBeFocused();
    await page.keyboard.type('touch');
    await expect(note).toHaveValue('touch');
    await note.screenshot({ path: testInfo.outputPath('note-touch.png') });
    const style = await visuals(note);
    expect(style.borderRadius).toBe('10px');
    expect(style.resize).toBe('none');
    await noPointerRing(note);
  });
});

test('日历、输入和编辑控件鼠标聚焦不出现外框', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#lab');
  const date = page.getByRole('button', { name: /计划执行日期/ });
  await date.click();
  const calendar = page.getByRole('dialog', { name: '计划执行日期' });
  await expect(calendar).toBeVisible();
  const selectedDay = calendar.getByRole('button', { name: '2026年12月26日' });
  await expect(selectedDay).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('calendar-pointer.png') });
  await noPointerRing(date);
  await noPointerRing(selectedDay);
  await page.goto('/#components');
  const directory = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await directory.isVisible()) await directory.click();
  const search = page.getByRole('searchbox', { name: '查找组件' });
  await search.click();
  await noPointerRing(search);
  await choose(page, 'Input');
  const input = page.getByTestId('tree-preview').getByRole('textbox', { name: '咖啡豆名称' });
  await input.click();
  await noPointerRing(input);
  await choose(page, 'Select');
  const select = page.getByTestId('tree-preview').getByRole('combobox', { name: '研磨粗细' });
  await select.click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await noPointerRing(select);
  await page.keyboard.press('Escape');
  await openInspector(page);
  const editor = page.getByRole('textbox', { name: '节点树 JSON' });
  await editor.click();
  await noPointerRing(editor);
  await page.goto('/#model');
  const question = page.getByRole('textbox', { name: '问题' });
  await question.click();
  await question.fill('仅本地编辑，不提交');
  await expect(question).toHaveValue('仅本地编辑，不提交');
  await page.screenshot({ path: testInfo.outputPath('model-question-pointer.png') });
  await noPointerRing(question);
});
