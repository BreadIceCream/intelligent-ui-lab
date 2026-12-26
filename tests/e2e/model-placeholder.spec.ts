import { expect, test, type Page } from '@playwright/test';

async function protectNetwork(page: Page) {
  const blocked: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || /^\/api(?:\/|$)/.test(url.pathname)) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  return blocked;
}
async function source(page: Page, name: '真实模式' | '离线模拟') {
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
async function live(page: Page) {
  await page.goto('/#model');
  await source(page, '真实模式');
}
async function example(page: Page) {
  const question = page.getByRole('textbox', { name: '问题' });
  const prompt = await question.getAttribute('placeholder');
  expect(prompt).not.toBeNull();
  expect(prompt!.length).toBeGreaterThan(0);
  expect(prompt!.length).toBeLessThanOrEqual(500);
  expect(prompt).toContain('Agent Evaluation Lab');
  await expect(question).toHaveValue('');
  return prompt!;
}

test('真实模式示例占位可用 Tab 填入、编辑和继续导航，来源草稿独立', async ({ page }, testInfo) => {
  const blocked = await protectNetwork(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await live(page);
  const question = page.getByRole('textbox', { name: '问题' });
  const prompt = await example(page);
  await page.locator('.model-composer').screenshot({ path: testInfo.outputPath('model-placeholder-desktop.png'), animations: 'disabled' });
  const size = await question.evaluate(el => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  expect(size.scroll, 'placeholder should be readable within the question box').toBeLessThanOrEqual(size.client + 1);
  await question.click();
  await page.keyboard.press('Tab');
  await expect(question).toHaveValue(prompt);
  await expect(question).toBeFocused();
  await question.press('End');
  await question.press('Control+End');
  await page.keyboard.insertText(' 补充');
  const edited = prompt + ' 补充';
  await expect(question).toHaveValue(edited);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '提交问题', exact: true })).toBeFocused();
  await expect(question).toHaveValue(edited);
  await source(page, '离线模拟');
  await expect(question).toHaveValue('');
  await expect(question).toHaveAttribute('placeholder', '例如，用滑块把摄氏温度换算成华氏温度。');
  await question.fill('离线草稿');
  await source(page, '真实模式');
  await expect(question).toHaveValue(edited);
  await source(page, '离线模拟');
  await expect(question).toHaveValue('离线草稿');
  expect(blocked).toEqual([]);
});

test('空问题框 Shift+Tab 保持为空并正常向前导航', async ({ page }) => {
  const blocked = await protectNetwork(page);
  await live(page);
  const question = page.getByRole('textbox', { name: '问题' });
  await example(page);
  await question.click();
  await page.keyboard.press('Shift+Tab');
  await expect(question).toHaveValue('');
  await expect(question).not.toBeFocused();
  expect(blocked).toEqual([]);
});

test.describe('触屏示例补全', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 900 } });
  test('通过填入示例按钮填入完整文本并聚焦', async ({ page }, testInfo) => {
    const blocked = await protectNetwork(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await live(page);
    const question = page.getByRole('textbox', { name: '问题' });
    const prompt = await example(page);
    await page.locator('.model-composer').screenshot({ path: testInfo.outputPath('model-placeholder-mobile.png'), animations: 'disabled' });
    const size = await question.evaluate(el => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(size.scroll, 'placeholder should be readable within the question box').toBeLessThanOrEqual(size.client + 1);
    await page.getByRole('button', { name: /填入示例/ }).tap();
    await expect(question).toHaveValue(prompt);
    await expect(question).toBeFocused();
    await question.press('Control+End');
    await page.keyboard.insertText(' 补充');
    await expect(question).toHaveValue(prompt + ' 补充');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(blocked).toEqual([]);
  });
});
