import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { compileSource } from '../../packages/compiler/src';
import { closeRecord, openRunRecord } from './model-inspector-helpers';

const question = '第一行\n第二行';
const first = `${Array.from({ length: 35 }, (_, i) => `第 ${i + 1} 段回答内容。`).join('\n\n')}\n\n\`\`\`js live\nconst [temperature, setTemperature] = useState(20);\n\`\`\`\n<Slider label="摄氏温度" value={temperature} onChange={setTemperature} />\n`;
const second = '\n```js live\nconst fahrenheit = temperature * 1.8 + 32;\n```\n<Value value={fahrenheit} unit="°F" precision={1} />\n';
const preview = (page: Page) => page.getByTestId('model-preview');

async function installStream(page: Page) {
  const requests: Array<Record<string, unknown>> = [];
  const blocked: string[] = [];
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseChat = () => release?.();
    window.fetch = async (input, init) => {
      const response = await fetchOriginal(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--CHAT-GATE-->');
      if (chunks.length !== 2) throw new Error('Expected local stream with a gate');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          await new Promise<void>(resolve => { release = resolve; });
          controller.enqueue(encoder.encode(chunks[1]));
          controller.close();
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route, ['fixture-model'])) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    requests.push(body);
    const answerId = body.answerId as string;
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const prefix = [{ type: 'answer.start' }, { type: 'model.delta', delta: first }, { type: 'program.snapshot', program: compileSource(first, answerId, 'legacy') }].map(event).join('');
    const suffix = [{ type: 'model.delta', delta: second }, { type: 'program.snapshot', program: { ...compileSource(first + second, answerId, 'legacy'), version: 2 } }, { type: 'answer.complete' }].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${prefix}<!--CHAT-GATE-->${suffix}` });
  });
  return { requests, blocked };
}

for (const width of [1280, 375]) {
  test(`切换页面保留生成、交互与检查器直到新请求 ${width}px`, async ({ page }, info) => {
    const network = await installStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('combobox', { name: '输出协议' }).click();
    await page.getByRole('option', { name: 'A · 现有 Markdown', exact: true }).click();
    const field = page.getByRole('textbox', { name: '问题' });
    await field.fill('第一轮问题');
    await field.press('Enter');
    await expect.poll(() => network.requests.length).toBe(1);
    const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
    await expect(slider).toHaveValue('20');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('21');
    await expect(field).toHaveAttribute('readonly', '');
    const record = await openRunRecord(page);
    const operations = record.locator('dl.experiment-facts > div').filter({ hasText: '本地操作' });
    await expect(operations).toContainText('已提交 1');
    await closeRecord(page);

    async function navigate(name: '食谱配方' | '流式回放' | '模型实验') {
      const open = page.getByRole('button', { name: '打开组件目录', exact: true });
      if (await open.isVisible()) await open.click();
      const directory = page.getByRole('navigation', { name: '组件目录' });
      if (name === '食谱配方') await directory.getByRole('button', { name, exact: true }).click();
      else await directory.getByRole('link', { name, exact: true }).click();
      await expect(page).toHaveURL(name === '食谱配方' ? /#components$/ : name === '流式回放' ? /#stream$/ : /#model$/);
    }

    await navigate('食谱配方');
    await expect(page.getByRole('button', { name: /^(打开|关闭)(模型响应|运行记录)$/ })).toHaveCount(0);
    await expect(record).toBeHidden();
    expect(network.requests).toHaveLength(1);
    await navigate('模型实验');
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await expect(slider).toHaveValue('21');
    await expect(page.getByTestId('model-user-message')).toHaveText('第一轮问题');
    await openRunRecord(page);
    await expect(operations).toContainText('已提交 1');
    await closeRecord(page);

    await navigate('流式回放');
    await expect(page.getByRole('button', { name: /^(打开|关闭)(模型响应|运行记录)$/ })).toHaveCount(0);
    await expect(record).toBeHidden();
    await page.evaluate(() => (window as any).__releaseChat());
    await navigate('模型实验');
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(slider).toHaveValue('21');
    await expect(preview(page).locator('.iui-value')).toHaveText('69.8 °F');
    await openRunRecord(page);
    await expect(operations).toContainText('已提交 1');
    await page.screenshot({ path: info.outputPath(`retained-${width}.png`), animations: 'disabled' });
    expect(network.requests).toHaveLength(1);

    await closeRecord(page);
    await field.fill('尚未发送的草稿');
    await navigate('食谱配方');
    await navigate('模型实验');
    await expect(field).toHaveValue('尚未发送的草稿');
    await expect(slider).toHaveValue('21');
    await field.clear();
    await field.press('Enter');
    expect(network.requests).toHaveLength(1);
    await expect(page.getByTestId('model-user-message')).toHaveText('第一轮问题');
    await expect(slider).toHaveValue('21');
    await field.fill('第二轮问题');
    await field.press('Enter');
    await expect.poll(() => network.requests.length).toBe(2);
    expect(network.requests.map(request => request.question)).toEqual(['第一轮问题', '第二轮问题']);
    await expect(page.getByTestId('model-user-message')).toHaveText('第二轮问题');
    await expect(slider).toHaveValue('20');
    const nextRecord = await openRunRecord(page);
    await expect(nextRecord.locator('dl.experiment-facts > div').filter({ hasText: '本地操作' })).toContainText('已提交 0');
    await page.evaluate(() => (window as any).__releaseChat());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.blocked).toEqual([]);
  });
}

for (const width of [1280, 375]) {
  test(`聊天输入与回答侧栏在 ${width}px 保留流中交互`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await expect(page.getByRole('textbox', { name: '问题' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`chat-empty-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('combobox', { name: '输出协议' }).click();
    await page.getByRole('option', { name: 'A · 现有 Markdown', exact: true }).click();
    const field = page.getByRole('textbox', { name: '问题' });
    const form = field.locator('xpath=ancestor::form[1]');
    for (const name of ['回答来源', '测试用例', '输出协议']) await expect(form.getByRole('combobox', { name })).toBeVisible();
    await field.fill('第一行');
    await field.press('End');
    await field.press('Shift+Enter');
    await field.pressSequentially('第二行');
    await expect(field).toHaveValue(question);
    await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 });
    await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true });
    expect(network.requests).toHaveLength(0);
    await field.press('Enter');
    await expect.poll(() => network.requests.length).toBe(1);
    expect(network.requests[0]).toMatchObject({ mode: 'live', protocol: 'legacy', question });
    await expect(page.getByTestId('model-user-message')).toHaveCount(1);
    await expect(page.getByTestId('model-user-message')).toHaveText(question);
    await expect(field).toHaveValue('');
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
    await expect(slider).toHaveValue('20');
    const scrolling = await preview(page).evaluate(node => {
      let current: HTMLElement | null = node as HTMLElement;
      while (current && !(current.scrollHeight > current.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(current).overflowY))) current = current.parentElement;
      if (!current) return false;
      current.scrollTop = 0;
      return current.scrollHeight > current.clientHeight;
    });
    expect(scrolling).toBe(true);
    await expect(field).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`chat-message-${width}.png`), fullPage: true, animations: 'disabled' });
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('21');
    await slider.evaluate(el => { (window as any).__chatSlider = el; });
    const open = page.getByRole('button', { name: '打开模型响应' });
    await expect(open).toBeVisible();
    await expect(page.getByTestId('model-raw')).not.toBeVisible();
    await open.click();
    const raw = page.getByTestId('model-raw');
    await expect(raw).toHaveText(first);
    await expect(raw).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`chat-sidebar-${width}.png`), fullPage: true, animations: 'disabled' });
    if (width === 1280) {
      const responseBox = (await raw.boundingBox())!;
      const answerBox = (await preview(page).boundingBox())!;
      expect(responseBox.x).toBeGreaterThan(answerBox.x);
    }
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await expect(open).toBeFocused();
    await expect(raw).not.toBeVisible();
    expect(await slider.evaluate(el => el === (window as any).__chatSlider)).toBe(true);
    await page.evaluate(() => (window as any).__releaseChat());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(slider).toHaveValue('21');
    await expect(preview(page).locator('.iui-value')).toHaveText('69.8 °F');
    await page.screenshot({ path: testInfo.outputPath(`chat-answer-${width}.png`), fullPage: true, animations: 'disabled' });
    await open.click();
    await expect(raw).toHaveText(first + second);
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await expect(raw).not.toBeVisible();
    await expect(field).toBeVisible();
    await field.fill('新的草稿');
    await expect(page.getByTestId('model-user-message')).toHaveText(question);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.blocked).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`chat-${width}.png`), fullPage: true, animations: 'disabled' });
  });
}

for (const [width, reducedMotion] of [[1280, 'no-preference'], [375, 'reduce']] as const) {
  test(`长问题输入、消息独立滚动和即时发送 ${width}px ${reducedMotion}`, async ({ page }, info) => {
    const network = await installStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    const field = page.getByRole('textbox', { name: '问题' });
    const text = Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 行长问题内容。`).join('\n');
    await field.fill(text);
    const fieldMetrics = await field.evaluate(el => {
      const node = el as HTMLTextAreaElement;
      node.scrollTop = node.scrollHeight;
      return { height: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop, overflow: getComputedStyle(node).overflowY };
    });
    expect(fieldMetrics.scrollHeight).toBeGreaterThan(fieldMetrics.height);
    expect(fieldMetrics.scrollTop).toBeGreaterThan(0);
    expect(fieldMetrics.overflow).toMatch(/auto|scroll/);
    await expect(page.getByRole('button', { name: '提交问题', exact: true })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`long-input-${width}.png`), animations: 'disabled' });
    await field.press('Enter');
    await expect.poll(() => network.requests.length).toBe(1);
    expect(network.requests[0]).toMatchObject({ question: text, reasoningEffort: 'high' });
    await expect(field).toHaveValue('');
    const bubble = page.getByTestId('model-user-message');
    await expect(bubble).toHaveText(text);
    const bar = await page.locator('.model-chat-bar').boundingBox();
    expect(bar!.y).toBeLessThan(2);
    const frame = page.locator('.model-bubble');
    await expect(frame).toBeVisible();
    const inset = await bubble.evaluate(node => {
      const text = node.getBoundingClientRect();
      const outer = node.parentElement!.getBoundingClientRect();
      return Math.min(text.top - outer.top, outer.bottom - text.bottom, outer.right - text.right);
    });
    expect(inset).toBeGreaterThan(4);
    const bubbleMetrics = await bubble.evaluate(node => {
      const el = node as HTMLElement;
      el.scrollTop = el.scrollHeight;
      return { height: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, overflow: getComputedStyle(el).overflowY };
    });
    expect(bubbleMetrics.scrollHeight).toBeGreaterThan(bubbleMetrics.height);
    expect(bubbleMetrics.scrollTop).toBeGreaterThan(0);
    expect(bubbleMetrics.overflow).toMatch(/auto|scroll/);
    await expect(preview(page).getByRole('slider', { name: '摄氏温度' })).toBeEnabled();
    if (reducedMotion === 'reduce') {
      expect(await frame.evaluate(node => node.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBe(0);
    }
    await page.screenshot({ path: info.outputPath(`long-bubble-${width}.png`), animations: 'disabled' });
    await page.evaluate(() => (window as any).__releaseChat());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.requests).toHaveLength(1);
    expect(network.blocked).toEqual([]);
  });
}
