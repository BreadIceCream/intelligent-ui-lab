import { closeRecord, expandRecord, expectChatClean, openModelSource } from './model-inspector-helpers';
import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const question = '展示独立控件和后续结果。';
const block = (kind: 'md' | 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = [
  block('md', '独立控件先到达。'),
  block('js', 'const [rate, setRate] = useState(20);'),
  block('jsx', '<Slider label="比例" value={rate} onChange={setRate} />'),
].join('');
const suffix = [
  block('js', 'const broken = ;'),
  block('js', 'const derived = broken + 1;'),
  block('js', 'const transitive = derived + 1;'),
  block('jsx', '<Text content={"不应显示 " + transitive} />'),
  block('js', 'const doubled = rate * 2;'),
  block('jsx', '<Value value={doubled} unit="%" />'),
  block('md', '后续正文仍然可见。'),
].join('');
const full = prefix + suffix;
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '比例' });

async function installStream(page: Page) {
  const requests: Array<Record<string, unknown>> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseIsolation = () => release?.();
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
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const answerId = body.answerId as string;
    const compiler = new SourceCompiler(answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(prefix);
    const recovered = compiler.append(suffix);
    const finished = compiler.finish();
    expect(initial.snapshot).toBeDefined();
    expect(recovered.diagnostic).toBeUndefined();
    expect(recovered.diagnostics?.length).toBeGreaterThan(0);
    expect(recovered.snapshot).toBeDefined();
    expect(finished.diagnostic).toBeUndefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const first = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: prefix },
      { type: 'program.snapshot', program: initial.snapshot },
    ].map(event).join('');
    const second = [
      { type: 'model.delta', delta: suffix },
      ...recovered.diagnostics!.map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: recovered.snapshot },
      ...(finished.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      ...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []),
      { type: 'answer.error', message: '部分组件无法显示。', partial: true },
    ].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${first}<!--TEST-GATE-->${second}` });
  });
  return { requests, forbidden };
}

for (const width of [1280, 375]) {
  test(`CFG 依赖隔离后独立控件和后续内容在 ${width}px 保持可用`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await page.getByRole('button', { name: '打开模型响应' }).click();
    await expect(page.getByTestId('model-raw')).toHaveText(prefix);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await expect(slider(page)).toHaveValue('20');
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('21');
    await slider(page).evaluate(el => { (window as any).__isolationSlider = el; });
    await page.evaluate(() => (window as any).__releaseIsolation());
    await expect(page.getByTestId('model-status')).toHaveText('部分完成');
    await expect(preview(page).getByText('后续正文仍然可见。')).toBeVisible();
    await expect(preview(page).getByText(/不应显示/)).toHaveCount(0);
    await expect(slider(page)).toHaveValue('21');
    expect(await slider(page).evaluate(el => el === (window as any).__isolationSlider)).toBe(true);
    await expect(slider(page)).toBeFocused();
    await expect(preview(page).locator('.iui-value')).toHaveText('42 %');
    await expectChatClean(page);
    await expandRecord(page, '生成诊断');
    await expect(page.getByTestId('model-diagnostic-entry').first()).toBeVisible();
    await closeRecord(page);
    await openModelSource(page);
    await expect(page.getByTestId('model-raw')).toHaveText(full);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(preview(page).locator('.iui-value')).toHaveText('44 %');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.forbidden).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`dependency-isolation-${width}.png`), fullPage: true, animations: 'disabled' });
  });
}
