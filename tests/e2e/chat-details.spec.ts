import { expect, test, type Page } from '@playwright/test';
import { compileSource } from '../../packages/compiler/src';

// All API calls are fulfilled here; this never reads or writes local settings.
async function mockNetwork(page: Page) {
  let settings: any = { models: ['provider/chat-model'], hasApiKey: false, canImport: false, repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: 3 };
  const calls: any[] = [];
  const blocked: string[] = [];
  const markdown = `| ${Array.from({ length: 8 }, (_, i) => `列${i + 1}`).join(' | ')} |\n| ${Array(8).fill('---').join(' | ')} |\n| ${Array.from({ length: 8 }, (_, i) => `很长的内容${i + 1}`).join(' | ')} |`;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'http://127.0.0.1:4173') {
      blocked.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/api/settings' && request.method() === 'POST') {
      const body = request.postDataJSON();
      calls.push(body);
      if (body.action === 'test') return route.fulfill({ json: { ok: true } });
      if (body.action === 'save') {
        const { apiKey, ...value } = body.value;
        settings = { ...settings, ...value, hasApiKey: !!apiKey };
      }
      if (['read', 'save'].includes(body.action)) return route.fulfill({ json: settings });
    }
    if (url.pathname === '/api/answer' && request.method() === 'POST') {
      const { answerId } = request.postDataJSON();
      const frames = [
        { type: 'answer.start' },
        { type: 'model.delta', delta: markdown },
        { type: 'program.snapshot', program: compileSource(markdown, answerId, 'legacy') },
        { type: 'answer.complete' },
      ].map(message => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`).join('');
      return route.fulfill({ contentType: 'text/event-stream; charset=utf-8', body: frames });
    }
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(request.method())) {
      blocked.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  return { calls, blocked };
}

for (const width of [1280, 375]) {
  test(`顶部对齐及 Markdown 宽表内部横滚 ${width}px`, async ({ page }, info) => {
    const network = await mockNetwork(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('combobox', { name: '输出协议' }).click();
    await page.getByRole('option', { name: 'A · 现有 Markdown', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill('表格');
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    const bar = (await page.locator('.model-chat-bar').boundingBox())!;
    for (const name of ['打开组件目录', '打开模型响应']) {
      const button = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(Math.abs((bar.y + bar.height / 2) - (button.y + button.height / 2)), name).toBeLessThan(3);
      expect(button.x + button.width <= bar.x || bar.x + bar.width <= button.x, name).toBe(true);
    }
    const region = page.getByRole('region', { name: '表格滚动区域' });
    await expect(region.getByRole('columnheader')).toHaveCount(8);
    const metrics = await region.evaluate(el => {
      el.scrollLeft = el.scrollWidth;
      return { client: el.clientWidth, scroll: el.scrollWidth, left: el.scrollLeft, overflow: getComputedStyle(el).overflowX };
    });
    expect(metrics.scroll).toBeGreaterThan(metrics.client);
    expect(metrics.left).toBeGreaterThan(0);
    expect(metrics.overflow).toMatch(/auto|scroll/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.blocked).toEqual([]);
    await page.screenshot({ path: info.outputPath(`table-${width}.png`), animations: 'disabled' });
  });
}

test('自定义模型根地址可模拟试连并保存', async ({ page }, info) => {
  const network = await mockNetwork(page);
  await page.goto('/#model');
  const open = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置' });
  await dialog.getByLabel('API 根地址').fill('https://provider.example/v1/');
  await dialog.getByLabel('API 密钥').fill('synthetic-test-value');
  await dialog.getByLabel('模型 ID 1').fill('provider/chat-model');
  await dialog.getByRole('button', { name: '测试连通' }).click();
  await expect(dialog.getByText('连接成功，可读取模型信息。')).toBeVisible();
  expect(network.calls.find(call => call.action === 'test')).toMatchObject({ action: 'test', model: 'provider/chat-model', baseURL: 'https://provider.example/v1', apiKey: 'synthetic-test-value' });
  await page.screenshot({ path: info.outputPath('settings.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: '保存设置' }).click();
  await expect(dialog).not.toBeVisible();
  expect(network.calls.find(call => call.action === 'save')).toMatchObject({ value: { models: ['provider/chat-model'], baseURL: 'https://provider.example/v1', apiKey: 'synthetic-test-value' } });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(dialog.getByLabel('API 根地址')).toHaveValue('https://provider.example/v1');
  expect(network.blocked).toEqual([]);
});
