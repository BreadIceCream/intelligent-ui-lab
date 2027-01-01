import { closeRecord, expandRecord, expectChatClean, openRunRecord } from './model-inspector-helpers';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { resolve } from 'node:path';
import { temperatureReplay } from '../../fixtures/runtime';

const preview = (page: Page) => page.getByTestId('model-preview');
const status = (page: Page) => page.getByTestId('model-status');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '摄氏温度' });
const result = (page: Page) => preview(page).locator('.iui-value');
const question = '请展示一个可交互的温度换算示例。';
const scenarios: Record<string, string> = { temperature: '温度换算', cart: '野餐采购', prose: '纯文字', refusal: '拒答', interrupt: '中途断流', invalid: '局部错误' };

test.beforeEach(async ({ page }) => {
  const external: string[] = [];
  (page as Page & { externalRequests?: string[] }).externalRequests = external;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== 'http://127.0.0.1:4173') {
      external.push(url.origin);
      await route.abort();
    } else await route.continue();
  });
});

test.afterEach(async ({ page }) => {
  expect((page as Page & { externalRequests?: string[] }).externalRequests).toEqual([]);
});

test('开发服务器不暴露项目根目录环境配置', async ({ request }) => {
  const path = resolve(process.cwd(), '.env').replace(/\\/g, '/');
  const response = await request.get(`/@fs/${path}`);
  expect([403, 404]).toContain(response.status());
});

async function open(page: Page, scenario = 'temperature') {
  await page.goto('/#model');
  await expect(page.getByRole('heading', { name: '模型实验', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '回答来源' })).toContainText('离线模拟');
  await page.getByRole('combobox', { name: '模拟场景' }).click();
  await page.getByRole('option', { name: scenarios[scenario], exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
}

async function submit(page: Page): Promise<Request> {
  const request = page.waitForRequest(req => new URL(req.url()).pathname === '/api/answer' && req.method() === 'POST');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  return request;
}

async function point(control: Locator, value: number) {
  const rect = (await control.boundingBox())!;
  const thumb = await control.evaluate(el => {
    const raw = getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size').trim();
    return raw.endsWith('rem') ? parseFloat(raw) * parseFloat(getComputedStyle(document.documentElement).fontSize) : parseFloat(raw);
  });
  const size = Number.isFinite(thumb) ? thumb : 14;
  return { x: rect.x + size / 2 + (rect.width - size) * value / 100, y: rect.y + rect.height / 2 };
}

async function drag(page: Page, from: number, to: number) {
  const control = slider(page);
  const a = await point(control, from), b = await point(control, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await expect(control).toHaveValue(String(to));
}

test('离线温度回答生成期间交互，首次结果和完成后均使用本地值', async ({ page }, testInfo) => {
  const api: string[] = [];
  const workers: string[] = [];
  page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/api/')) api.push(new URL(req.url()).pathname); });
  page.on('worker', worker => workers.push(worker.url()));
  await open(page);
  const request = await submit(page);
  expect(request.postDataJSON()).toMatchObject({ mode: 'mock', scenario: 'temperature', question });
  await expect(page.getByTestId('model-source')).toContainText(/离线|模拟/);
  await expect(slider(page)).toHaveValue('20');
  await expect(status(page)).toHaveText('正在生成');
  await expect(result(page)).toHaveCount(0);
  await drag(page, 20, 30);
  await slider(page).evaluate(el => { (window as any).__modelSlider = el; });
  await preview(page).evaluate(root => {
    const samples: string[] = [];
    const observer = new MutationObserver(() => { const value = root.querySelector('.iui-value'); if (value) samples.push(value.textContent?.trim() ?? ''); });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    (window as any).__modelTrace = { samples, observer };
  });
  await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
  await expect(result(page)).toHaveText('86 °F');
  expect(await slider(page).evaluate(el => el === (window as any).__modelSlider)).toBe(true);
  const samples = await page.evaluate(() => { const trace = (window as any).__modelTrace; trace.observer.disconnect(); return trace.samples as string[]; });
  expect(samples[0]).toBe('86 °F');
  await slider(page).focus();
  await page.keyboard.press('End');
  await expect(result(page)).toHaveText('212 °F');
  expect(api).toEqual(['/api/answer']);
  expect(workers.length).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath('model-desktop-light.png'), fullPage: true });
});

test('纯文字与代码示例按 Markdown 展示，不生成控件', async ({ page }) => {
  await open(page, 'prose');
  await submit(page);
  await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
  await expect(preview(page)).toContainText('学习笔记 📖');
  await expect(preview(page)).toContainText(/先读示例[\s\S]*再动手/);
  await expect(preview(page).locator('pre code')).toBeVisible();
  await expect(preview(page).locator('pre code')).toContainText('<Slider label="示例" />');
  await expect(preview(page).getByRole('slider')).toHaveCount(0);
  await expect(preview(page).getByRole('textbox')).toHaveCount(0);
});

test('野餐采购本地回调和滑块更新数量及总价', async ({ page }) => {
  const api: string[] = [];
  const workers: string[] = [];
  page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/api/')) api.push(new URL(req.url()).pathname); });
  page.on('worker', worker => workers.push(worker.url()));
  await open(page, 'cart');
  await page.getByRole('textbox', { name: '问题' }).fill('请展示野餐采购清单。');
  const request = await submit(page);
  expect(request.postDataJSON()).toMatchObject({ mode: 'mock', scenario: 'cart' });
  await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
  const control = preview(page).getByRole('slider', { name: '数量' });
  const total = preview(page).locator('.iui-value');
  await expect(control).toHaveValue('2');
  await expect(preview(page).getByText('数量 2', { exact: true })).toBeVisible();
  await expect(total).toHaveText(/30\s*元/);
  await control.evaluate(el => { (window as any).__cartSlider = el; });
  await preview(page).getByRole('button', { name: '再加一份' }).click();
  await expect(control).toHaveValue('3');
  await expect(preview(page).getByText('数量 3', { exact: true })).toBeVisible();
  await expect(total).toHaveText(/45\s*元/);
  await control.focus();
  await page.keyboard.press('ArrowRight');
  await expect(control).toHaveValue('4');
  await expect(preview(page).getByText('数量 4', { exact: true })).toBeVisible();
  await expect(total).toHaveText(/60\s*元/);
  expect(await control.evaluate(el => el === (window as any).__cartSlider)).toBe(true);
  expect(api).toEqual(['/api/answer']);
  expect(workers.length).toBeGreaterThan(0);
});

test('拒答显示原因而不报告完成', async ({ page }) => {
  await open(page, 'refusal');
  await submit(page);
  await expect(status(page)).toHaveText('生成失败', { timeout: 30_000 });
  await expect(page.getByTestId('model-error')).toContainText(/拒答|拒绝/);
  await expect(preview(page).getByRole('slider')).toHaveCount(0);
});

test('末版运行时拒绝不误报完成、不泄露内部标识并保留控件', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  await page.route('**/api/answer', async route => {
    const { answerId } = route.request().postDataJSON() as { answerId: string };
    const valid = { ...temperatureReplay[1], answerId };
    const rejected = { ...valid, version: 3, outputs: ['privateMarker'],
      source: valid.source.replace('return {};', 'return { privateMarker: 1 / 0 };') };
    const messages = [
      { type: 'answer.start' },
      { type: 'program.snapshot', program: valid },
      { type: 'program.snapshot', program: rejected },
      { type: 'answer.complete' },
    ];
    const body = messages.map(message => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body });
  });
  await open(page);
  await submit(page);
  await expect(status(page)).toHaveText('生成失败', { timeout: 30_000 });
  await expectChatClean(page);
  const record = await openRunRecord(page);
  await expect(record.getByTestId('model-run-error')).toContainText('本地运行校验');
  await expect(record.getByTestId('model-run-error')).not.toContainText('privateMarker');
  await expect(page.getByTestId('model-diagnostic')).toHaveCount(0);
  await closeRecord(page);
  await expect(slider(page)).toHaveValue('20');
  await drag(page, 20, 30);
  expect(workers.length).toBeGreaterThan(0);
});

for (const scenario of ['interrupt', 'invalid']) {
  test(`${scenarios[scenario]}保留已有控件，重新提问隔离旧回答`, async ({ page }) => {
    const api: Request[] = [];
    page.on('request', req => { if (new URL(req.url()).pathname === '/api/answer') api.push(req); });
    await open(page, scenario);
    await submit(page);
    await expect(slider(page)).toHaveValue('20');
    await drag(page, 20, 30);
    await slider(page).evaluate(el => { (window as any).__modelSlider = el; });
    await expect(status(page)).toHaveText(scenario === 'interrupt' ? '生成失败' : '部分完成', { timeout: 30_000 });
    if (scenario === 'interrupt') {
      await expect(page.getByTestId('model-error')).toContainText('模型流意外断开');
    } else {
      await expectChatClean(page);
      const record = await expandRecord(page, '生成诊断');
      await expect(record.getByTestId('model-run-error')).toContainText('部分组件无法显示');
      await expect(record.getByTestId('model-diagnostic')).toContainText('组件名称未注册');
      await closeRecord(page);
      await expect(result(page)).toHaveText('86 °F');
    }
    expect(await slider(page).evaluate(el => el === (window as any).__modelSlider)).toBe(true);
    await expect(slider(page)).toHaveValue('30');
    await drag(page, 30, 35);
    await page.getByRole('combobox', { name: '模拟场景' }).click();
    await page.getByRole('option', { name: '温度换算', exact: true }).click();
    await submit(page);
    await expect(slider(page)).toHaveValue('20');
    await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
    await expect(result(page)).toHaveText('68 °F');
    expect(api).toHaveLength(2);
    expect(api[0].postDataJSON().answerId).not.toBe(api[1].postDataJSON().answerId);
  });
}

test('取消后仍可操作，重新提交隔离旧流', async ({ page }) => {
  await open(page);
  const first = await submit(page);
  await expect(slider(page)).toHaveValue('20');
  await drag(page, 20, 30);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(status(page)).toHaveText('已取消');
  await drag(page, 30, 35);
  await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue('');
  await page.getByRole('button', { name: '恢复原文' }).click();
  const second = await submit(page);
  expect(first.postDataJSON().answerId).not.toBe(second.postDataJSON().answerId);
  await expect(slider(page)).toHaveValue('20');
  await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
  await expect(result(page)).toHaveText('68 °F');
});

test('窄屏深色来源可辨且无横向溢出', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: '打开组件目录' }).click();
  await page.getByRole('button', { name: '切换深色主题' }).click();
  await page.getByRole('button', { name: '收起组件目录' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await submit(page);
  await expect(slider(page)).toHaveValue('20');
  await expect(page.getByTestId('model-source')).toContainText(/离线|模拟/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('model-mobile-dark.png'), fullPage: true });
  await page.getByRole('button', { name: '取消', exact: true }).click();
});
