import { closeRecord, expandRecord, expectChatClean, openModelSource } from './model-inspector-helpers';
import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const question = '请展示可交互的数据。';
const originalNode = '<Text content={missing} />';
const replacement = '<Text content="前序内容" />';
const original = [
  '```js live',
  'const [rate, setRate] = useState(20);',
  '```',
  '<Box>',
  '  <Text content="🧪 修复前" />',
  `  ${originalNode}`,
  '  <Slider label="比例" value={rate} onChange={setRate} />',
  '  <Value value={rate} unit="%" />',
  '</Box>',
  '',
].join('\n');
const effective = original.replace(originalNode, replacement);
const start = original.indexOf(originalNode);
const before = original.slice(0, start);
const repair = {
  method: 'model' as const, code: 'model.replace', start, end: start + originalNode.length, replacement,
  line: before.split('\n').length, column: before.length - before.lastIndexOf('\n'),
};
const raw = (page: Page) => page.getByTestId('model-raw');
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '比例' });

async function installStream(page: Page) {
  const requests: Array<Record<string, unknown>> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseRepair = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--TEST-GATE-->');
      if (chunks.length !== 2) throw new Error('Expected two local SSE segments');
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
    const compiler = new SourceCompiler(answerId, { recover: true, protocol: 'legacy' });
    const initial = compiler.append(original);
    const terminal = compiler.finish();
    const fixed = compiler.replace(effective);
    expect(initial.snapshot).toBeDefined();
    expect(terminal.diagnostics).toHaveLength(1);
    expect(fixed.snapshot).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const prefix = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: original },
      ...terminal.diagnostics!.map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: terminal.snapshot ?? initial.snapshot },
      { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 },
    ].map(event).join('');
    const suffix = [
      { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 320 },
      { type: 'repair.records', version: fixed.snapshot!.version, repairs: [repair] },
      { type: 'program.snapshot', program: fixed.snapshot },
      { type: 'answer.complete' },
    ].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${prefix}<!--TEST-GATE-->${suffix}` });
  });
  return { requests, forbidden };
}

async function submit(page: Page) {
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('combobox', { name: '输出协议' }).click();
  await page.getByRole('option', { name: 'A · 现有 Markdown', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
}

for (const width of [1280, 375]) {
  test(`修复对照和前序节点补回在 ${width}px 保持交互`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    await page.setViewportSize({ width, height: 900 });
    await submit(page);
    await openModelSource(page);
    await expect(raw(page)).toHaveText(original);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await expectChatClean(page);
    await expandRecord(page, '生成诊断');
    await expect(page.getByTestId('model-diagnostic-entry')).toHaveCount(1);
    await closeRecord(page);
    await expect(slider(page)).toHaveValue('20');
    await expect(preview(page).getByText('前序内容', { exact: true })).toHaveCount(0);
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('21');
    await slider(page).evaluate(el => { (window as any).__repairSlider = el; });
    await page.evaluate(() => (window as any).__releaseRepair());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(preview(page).getByText('前序内容', { exact: true })).toBeVisible();
    await expect(slider(page)).toHaveValue('21');
    expect(await slider(page).evaluate(el => el === (window as any).__repairSlider)).toBe(true);
    await expect(slider(page)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(preview(page).locator('.iui-value')).toHaveText('22 %');
    await openModelSource(page);
    await expect(raw(page)).toHaveText(original);
    const tabs = page.getByRole('tablist');
    await expect(tabs).toBeVisible();
    await page.getByRole('tab', { name: '有效源码' }).click();
    await expect(page.getByTestId('model-effective-source')).toHaveText(effective);
    await page.getByRole('tab', { name: '修复记录' }).click();
    const records = page.getByTestId('model-repair-records');
    const entries = page.getByTestId('model-repair-entry');
    await expect(entries).toHaveCount(1);
    await expect(records).toContainText('应用模型修复');
    await expect(records).toContainText('模型修复');
    await expect(records).toContainText(originalNode);
    await expect(records).toContainText(replacement);
    await page.screenshot({ path: testInfo.outputPath(`repair-records-${width}.png`), fullPage: true, animations: 'disabled' });
    await entries.getByRole('button', { name: `定位到第 ${repair.line} 行第 ${repair.column} 列` }).click();
    await expect(raw(page)).toBeFocused();
    await expect(raw(page)).toHaveText(original);
    await expect(raw(page).locator(`.model-raw-highlight[data-line="${repair.line}"][data-column="${repair.column}"]`)).toContainText(originalNode);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.forbidden).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`repair-inspector-${width}.png`), fullPage: true, animations: 'disabled' });

    await page.getByRole('button', { name: '关闭模型响应' }).click();
    // 发送后清空草稿。重新输入同一问题，确认这是新请求，再核对是否重置。
    const composer = page.getByRole('textbox', { name: '问题' });
    await expect(composer).toHaveValue('');
    await composer.fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect.poll(() => network.requests.length).toBe(2);
    await openModelSource(page);
    await expect(raw(page)).toHaveText(original);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await expect(slider(page)).toHaveValue('20');
    await expect(page.getByTestId('model-repair-entry')).toHaveCount(0);
    await expect(page.getByRole('tab', { name: '修复记录' })).toHaveCount(0);
    expect(network.requests).toHaveLength(2);
    expect(network.requests[0].answerId).not.toBe(network.requests[1].answerId);
    await page.evaluate(() => (window as any).__releaseRepair());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.forbidden).toEqual([]);
  });
}
