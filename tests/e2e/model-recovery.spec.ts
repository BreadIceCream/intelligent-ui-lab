import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';
import { closeRecord, expandRecord, expectChatClean, openRunRecord } from './model-inspector-helpers';

const question = '请展示比较数据。';
const first = [
  '```js live',
  'const [rate, setRate] = useState(20);',
  '```',
  '<Box>',
  '<Slider label="比例" value={rate} onChange={setRate} />',
  '',
].join('\n');
const later = [
  '  <Box>',
  '    <Unsupported />',
  '    <Text content="无效属性" unknown />',
  '    <Text content="错误之后的内容" />',
  '  </Box>',
  '  <BarChart label="比较图" labels={["基准", "当前"]} values={[64, rate]} />',
  '  <Table caption="比较表" columns={["项目", "数值"]} rows={[["基准", 64], ["当前", rate]].map(row => [row[0], `${row[1]}`])} />',
  '  <Value value={rate} unit="%" />',
  '</Box>',
  '',
].join('\n');
const full = first + later;
const preview = (page: Page) => page.getByTestId('model-preview');
const raw = (page: Page) => page.getByTestId('model-raw');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '比例' });

async function installStream(page: Page, tail = later) {
  const requests: Array<Record<string, unknown>> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseRecovery = () => release?.();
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
    const initial = compiler.append(first);
    expect(initial.snapshot).toBeDefined();
    const recovered = compiler.append(tail);
    expect(recovered.snapshot).toBeDefined();
    expect(recovered.diagnostics).toHaveLength(2);
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const prefix = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: first },
      { type: 'program.snapshot', program: initial.snapshot },
    ].map(event).join('');
    const suffix = [
      { type: 'model.delta', delta: tail },
      ...recovered.diagnostics!.map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: recovered.snapshot },
      { type: 'answer.error', message: '模型输出部分内容未通过编译', partial: true },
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
async function checkRaw(page: Page, expected: string) {
  await page.getByRole('button', { name: '打开模型响应' }).click();
  await expect(raw(page)).toHaveText(expected);
  await page.getByRole('button', { name: '关闭模型响应' }).click();
}

for (const width of [1280, 375]) {

  test(`原始响应在 ${width}px 默认保持长行，定位与手动折行不改变内容`, async ({ page }) => {
    const indented = later.replace('    <Unsupported />', ' '.repeat(250) + '<Unsupported />');
    const original = first + indented;
    const network = await installStream(page, indented);
    await page.setViewportSize({ width, height: 820 });
    await submit(page);
    await expect(slider(page)).toHaveValue('20');
    await page.evaluate(() => (window as any).__releaseRecovery());
    await expect(page.getByTestId('model-status')).toHaveText('部分完成');
    const chat = page.locator('.model-chat');
    await expect(chat.locator('.model-diagnostic, .model-diagnostic-entry, [data-testid="model-diagnostic"], [data-testid="model-diagnostic-entry"], [data-testid="model-repair-status"], [data-testid="model-visual-recovery"]')).toHaveCount(0);
    await expect(chat).not.toContainText('生成诊断');
    await expect(chat).not.toContainText('模型输出部分内容未通过编译');
    const line = original.slice(0, original.indexOf('<Unsupported />')).split('\n').length;
    const record = await expandRecord(page, '生成诊断');
    await expect(record.getByTestId('model-run-error')).toContainText('模型输出部分内容未通过编译');
    await page.getByTestId('model-diagnostic-entry').filter({ hasText: `第 ${line} 行` })
      .getByRole('button', { name: /定位到/ }).click();
    const panel = raw(page);
    const toggle = page.getByRole('button', { name: '长行折行' });
    const marker = panel.locator('.model-raw-column');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(panel).toHaveCSS('white-space', 'pre');
    await expect(marker).toBeInViewport();
    expect(await panel.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    expect(await panel.textContent()).toBe(original);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(panel).toHaveCSS('white-space', 'pre-wrap');
    await expect(marker).toBeInViewport();
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await toggle.click();
    await expect(marker).toBeInViewport();
    expect(await panel.textContent()).toBe(original);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.forbidden).toEqual([]);
  });

  test(`局部恢复、定位和动态集合在 ${width}px 保持联动`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    await page.setViewportSize({ width, height: 900 });
    await submit(page);
    await checkRaw(page, first);
    await expect(slider(page)).toHaveValue('20');
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('21');
    await slider(page).evaluate(el => { (window as any).__recoverySlider = el; });
    await page.screenshot({ path: testInfo.outputPath(`model-recovery-before-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.evaluate(() => (window as any).__releaseRecovery());
    await expect(page.getByTestId('model-status')).toHaveText('部分完成');
    await checkRaw(page, full);
    await expect(preview(page).getByText('错误之后的内容', { exact: true })).toBeVisible();
    await expect(preview(page).getByText('无效属性', { exact: true })).toHaveCount(0);
    await expect(slider(page)).toHaveValue('21');
    expect(await slider(page).evaluate(el => el === (window as any).__recoverySlider)).toBe(true);
    const chart = preview(page).locator('figure').filter({ hasText: '比较图' });
    const table = preview(page).getByRole('table', { name: '比较表' });
    await expect(chart.locator('.iui-chart-data')).toContainText('基准64');
    await expect(chart.locator('.iui-chart-data')).toContainText('当前21');
    await expect(table.locator('tbody tr').nth(1)).toHaveText('当前21');
    await expect(preview(page).locator('.iui-value')).toHaveText('21 %');
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(chart.locator('.iui-chart-data')).toContainText('当前22');
    await expect(table.locator('tbody tr').nth(1)).toHaveText('当前22');
    await expect(preview(page).locator('.iui-value')).toHaveText('22 %');
    await expectChatClean(page);
    await expandRecord(page, '生成诊断');
    const entries = page.getByTestId('model-diagnostic-entry');
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0)).toHaveAttribute('data-recoverable', 'true');
    for (const bad of ['<Unsupported />', '<Text content="无效属性" unknown />']) {
      const line = full.slice(0, full.indexOf(bad)).split('\n').length;
      const entry = entries.filter({ hasText: `第 ${line} 行` });
      const locate = entry.getByRole('button', { name: new RegExp(`定位到第 ${line} 行`) });
      await locate.focus();
      await page.keyboard.press('Enter');
      await expect(raw(page)).toBeFocused();
      await expect(raw(page).locator(`.model-raw-highlight[data-line="${line}"]`)).toContainText(bad);
      await page.getByRole('button', { name: '关闭模型响应' }).click();
      if (bad === '<Unsupported />') await expandRecord(page, '生成诊断');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(workers.length).toBeGreaterThan(0);
    expect(network.requests).toHaveLength(1);
    expect(network.forbidden).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`model-recovery-${width}.png`), fullPage: true, animations: 'disabled' });

    await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue('');
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await checkRaw(page, first);
    await openRunRecord(page);
    await expect(entries).toHaveCount(0);
    await closeRecord(page);
    await expect(slider(page)).toHaveValue('20');
    await page.screenshot({ path: testInfo.outputPath(`model-recovery-reset-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.evaluate(() => (window as any).__releaseRecovery());
    await expect(page.getByTestId('model-status')).toHaveText('部分完成');
    await expect(table.locator('tbody tr').nth(1)).toHaveText('当前20');
    expect(network.requests).toHaveLength(2);
    expect(network.requests[0].answerId).not.toBe(network.requests[1].answerId);
    expect(network.forbidden).toEqual([]);
  });
}

test('无原文时诊断只显示位置文本，不提供定位按钮', async ({ page }) => {
  const blocked: string[] = [];
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href); await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const { answerId } = route.request().postDataJSON() as { answerId: string };
    const messages = [
      { type: 'answer.start' },
      { type: 'diagnostic', stage: 'compile', line: 3, column: 5, message: '无法编译', recoverable: false },
      { type: 'answer.error', message: '生成失败', partial: false },
    ];
    const body = messages.map(message => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body });
  });
  await submit(page);
  await expect(page.getByTestId('model-status')).toHaveText('生成失败');
  await expect(page.getByTestId('model-error')).toBeVisible();
  await expectChatClean(page);
  const record = await expandRecord(page, '生成诊断');
  const entry = record.getByTestId('model-diagnostic-entry');
  await expect(entry).toHaveAttribute('data-recoverable', 'false');
  await expect(entry).toContainText('第 3 行第 5 列');
  await expect(entry.getByRole('button', { name: /定位到/ })).toHaveCount(0);
  expect(blocked).toEqual([]);
});
