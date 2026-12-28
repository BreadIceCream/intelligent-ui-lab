import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const lab = (JSON.parse(readFileSync('fixtures/model-lab-cases.json', 'utf8')) as Array<{ id: string; title: string; question: string }>).find(item => item.id === 'LAB')!;

async function protectNetwork(page: Page) {
  const blocked: string[] = [];
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || /^\/api(?:\/|$)/.test(url.pathname) || route.request().method() === 'POST') {
      blocked.push(`${route.request().method()} ${url.origin}${url.pathname}`);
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
  await page.goto('/');
  await source(page, '真实模式');
}
async function selectLab(page: Page) {
  await page.getByRole('combobox', { name: '测试用例' }).click();
  await page.getByRole('option', { name: lab.title, exact: true }).click();
}

test('真实自定义问题不补全，预设题干可编辑且来源草稿独立', async ({ page }, testInfo) => {
  const blocked = await protectNetwork(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await live(page);
  const question = page.getByRole('textbox', { name: '问题' });
  await expect(question).toHaveValue('');
  expect(await question.getAttribute('placeholder') || '').toBe('');
  await question.focus();
  await page.keyboard.press('Tab');
  await expect(question).toHaveValue('');
  await expect(question).not.toBeFocused();
  await selectLab(page);
  await expect(question).toHaveValue(lab.question);
  await question.fill(`${lab.question} 补充`);
  await page.locator('.model-composer').screenshot({ path: testInfo.outputPath('model-case-desktop.png'), animations: 'disabled' });
  await source(page, '离线模拟');
  await expect(question).toHaveValue(/\S/);
  await question.fill('离线草稿');
  await source(page, '真实模式');
  await expect(question).toHaveValue(`${lab.question} 补充`);
  await source(page, '离线模拟');
  await expect(question).toHaveValue('离线草稿');
  expect(blocked).toEqual([]);
});

test('空自定义问题 Shift+Tab 保持为空并正常向前导航', async ({ page }) => {
  const blocked = await protectNetwork(page);
  await live(page);
  const question = page.getByRole('textbox', { name: '问题' });
  await expect(question).toHaveValue('');
  await question.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(question).toHaveValue('');
  await expect(question).not.toBeFocused();
  expect(blocked).toEqual([]);
});

test.describe('触屏用例选择', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 900 } });
  test('选择预设题干后可编辑', async ({ page }, testInfo) => {
    const blocked = await protectNetwork(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await live(page);
    const question = page.getByRole('textbox', { name: '问题' });
    await expect(question).toHaveValue('');
    await page.getByRole('combobox', { name: '测试用例' }).tap();
    await page.getByRole('option', { name: lab.title, exact: true }).tap();
    await expect(question).toHaveValue(lab.question);
    await page.locator('.model-composer').screenshot({ path: testInfo.outputPath('model-case-mobile.png'), animations: 'disabled' });
    await question.tap();
    await question.press('Control+End');
    await page.keyboard.insertText(' 补充');
    await expect(question).toHaveValue(`${lab.question} 补充`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(blocked).toEqual([]);
  });
});
