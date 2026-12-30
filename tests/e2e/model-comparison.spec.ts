import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { compileSource } from '../../packages/compiler/src';

const question = '请展示温度换算。';
const first = '温度示例：\n\n```js live\nconst [temperature, setTemperature] = useState(20);\n```\n<Heading content="温度换算" />\n<Slider label="摄氏温度" value={temperature} onChange={setTemperature} />\n';
const second = '\n```js live\nconst fahrenheit = temperature * 1.8 + 32;\n```\n<Value value={fahrenheit} unit="°F" precision={1} />\n';
const partial = '\n<Slider label="未完成"\n';
const retry = '新的回答\n\n' + first;
const raw = (page: Page) => page.getByTestId('model-raw');
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '摄氏温度' });

/** Local route supplies the whole SSE response; this transport gate releases its two halves separately. */
async function installLocalStream(page: Page, failFirst = false) {
  const requests: Array<Record<string, unknown>> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const writes: string[] = [];
    (window as any).__modelClipboard = writes;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { writes.push(text); } } });
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseModel = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--TEST-GATE-->');
      if (chunks.length !== 2) throw new Error('Expected two local SSE segments');
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          await new Promise<void>(resolve => { release = resolve; });
          controller.enqueue(encoder.encode(chunks[1]));
          controller.close();
        },
      });
      return new Response(stream, { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      forbidden.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    requests.push(body);
    expect(body).toMatchObject({ mode: 'live', protocol: 'legacy', question });
    const answerId = body.answerId as string;
    const isFailure = failFirst && requests.length === 1;
    const isRetry = failFirst && requests.length > 1;
    const initial = isRetry ? retry : first;
    const later = isFailure ? partial : second;
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const prefix = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: initial },
      { type: 'program.snapshot', program: compileSource(initial, answerId, 'legacy') },
    ].map(event).join('');
    const suffix = [
      ...(later ? [{ type: 'model.delta', delta: later }] : []),
      ...(!isFailure ? [{ type: 'program.snapshot', program: { ...compileSource(initial + later, answerId, 'legacy'), version: 2 } }] : []),
      ...(isFailure ? [{ type: 'answer.error', message: '模拟编译失败' }] : [{ type: 'answer.complete' }]),
    ].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${prefix}<!--TEST-GATE-->${suffix}` });
  });
  return { requests, forbidden };
}

async function openLive(page: Page) {
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('combobox', { name: '输出协议' }).click();
  await page.getByRole('option', { name: 'A · 现有 Markdown', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
}
async function release(page: Page) {
  await page.evaluate(() => (window as any).__releaseModel());
}
async function changeTemperature(page: Page) {
  await expect(slider(page)).toHaveValue('20');
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider(page)).toHaveValue('21');
}
async function checkRaw(page: Page, expected: string) {
  await page.getByRole('button', { name: '打开模型响应' }).click();
  await expect(raw(page)).toHaveText(expected);
  await page.getByRole('button', { name: '关闭模型响应' }).click();
}

for (const [width, scheme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`真实模式原文与交互结果对照 ${width}px ${scheme}`, async ({ page }, testInfo) => {
    const network = await installLocalStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await openLive(page);
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await checkRaw(page, first);
    await changeTemperature(page);
    await checkRaw(page, first);
    await release(page);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await page.getByRole('button', { name: '打开模型响应' }).click();
    await expect(raw(page)).toHaveText(first + second);
    expect(await page.evaluate(() => (window as any).__modelClipboard)).toEqual([]);
    await page.getByRole('button', { name: '复制原文' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__modelClipboard)).toEqual([first + second]);
    const original = (await raw(page).boundingBox())!;
    const rendered = (await preview(page).boundingBox())!;
    if (width === 1280) expect(original.x).toBeGreaterThan(rendered.x);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await expect(slider(page)).toHaveValue('21');
    await expect(preview(page).locator('.iui-value')).toHaveText('69.8 °F');
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(preview(page).locator('.iui-value')).toHaveText('71.6 °F');
    await checkRaw(page, first + second);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.forbidden).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`model-comparison-${width}-${scheme}.png`), fullPage: true, animations: 'disabled' });
  });
}

test('失败保留部分原文及可操作预览，重试清除旧回答', async ({ page }) => {
  const network = await installLocalStream(page, true);
  await openLive(page);
  await checkRaw(page, first);
  await changeTemperature(page);
  await release(page);
  await expect(page.getByTestId('model-status')).toHaveText('生成失败');
  await expect(page.getByTestId('model-error')).toContainText('模拟编译失败');
  await checkRaw(page, first + partial);
  await expect(slider(page)).toHaveValue('21');
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider(page)).toHaveValue('22');
  await checkRaw(page, first + partial);
  await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue('');
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await checkRaw(page, retry);
  await expect(slider(page)).toHaveValue('20');
  await release(page);
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await checkRaw(page, retry + second);
  await expect(preview(page).locator('.iui-value')).toHaveText('68.0 °F');
  expect(network.requests).toHaveLength(2);
  expect(network.requests[0].answerId).not.toBe(network.requests[1].answerId);
  expect(network.forbidden).toEqual([]);
});
