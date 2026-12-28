import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const question = '展示原生数据计算与交互。';
const block = (kind: 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = [
  block('js', 'const [minimum, setMinimum] = useState(20);'),
  block('jsx', '<Box><Slider label="门槛" min={0} max={30} value={minimum} onChange={setMinimum} /><Button label="增加门槛" onClick={() => setMinimum(previous => previous + 1)} /></Box>'),
].join('');
const suffix = [
  block('js', [
    'const entries = [["甲", 25], ["乙", 21], ["甲", 40]];',
    'function summarize(items, limit) {',
    '  const seen = new Set();',
    '  const selected = new Map();',
    '  let total = 0;',
    '  for (const [name, value] of items) {',
    '    if (value < limit || seen.has(name)) continue;',
    '    seen.add(name);',
    '    selected.set(name, value);',
    '    total += value;',
    '  }',
    '  const index = 1;',
    '  const rows = [...selected].sort((a, b) => b[index] - a[index]).map(pair => [pair[0], String(pair[index])]);',
    '  return { rows, total };',
    '}',
    'const { rows, total } = summarize(entries, minimum);',
    'const safeValue = minimum === 23 ? [].reduce((sum, value) => sum + value) : 100 / (23 - minimum);',
  ].join('\n')),
  block('jsx', '<Box><Table caption="原生计算结果" columns={["项目", "数值"]} rows={rows} /><Value value={total} unit="合计" /><Value value={safeValue} unit="校验" /></Box>'),
].join('');
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '门槛' });

async function installStream(page: Page) {
  const requests: Array<Record<string, unknown>> = [];
  const blocked: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseNativeProgram = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--NATIVE-GATE-->');
      if (parts.length !== 2) throw new Error('Expected local stream with a gate');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(parts[0]));
          await new Promise<void>(resolve => { release = resolve; });
          controller.enqueue(encoder.encode(parts[1]));
          controller.close();
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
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
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const answerId = body.answerId as string;
    const compiler = new SourceCompiler(answerId, { protocol: 'cfg' });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const finished = compiler.finish();
    expect(initial.diagnostic).toBeUndefined();
    expect(initial.snapshot).toBeDefined();
    expect(continued.diagnostic).toBeUndefined();
    expect(continued.snapshot).toBeDefined();
    expect(finished.diagnostic).toBeUndefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const first = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: prefix },
      { type: 'program.snapshot', program: initial.snapshot },
    ].map(event).join('');
    const second = [
      { type: 'model.delta', delta: suffix },
      { type: 'program.snapshot', program: continued.snapshot },
      ...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []),
      { type: 'answer.complete' },
    ].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${first}<!--NATIVE-GATE-->${second}` });
  });
  return { requests, blocked };
}

for (const width of [1280, 375]) {
  test(`QuickJS 原生计算和异常回滚在 ${width}px 保持交互`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect(slider(page)).toHaveValue('20');
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('21');
    await slider(page).evaluate(el => { (window as any).__nativeSlider = el; });
    await page.evaluate(() => (window as any).__releaseNativeProgram());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(await slider(page).evaluate(el => el === (window as any).__nativeSlider)).toBe(true);
    await expect(slider(page)).toBeFocused();
    await page.getByRole('button', { name: '打开模型响应' }).click();
    await expect(page.getByTestId('model-raw')).toHaveText(prefix + suffix);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await expect(slider(page)).toHaveValue('21');
    const table = preview(page).getByRole('table', { name: '原生计算结果' });
    await expect(table.locator('tbody tr')).toHaveText(['甲25', '乙21']);
    await expect(preview(page).locator('.iui-value')).toHaveText(['46 合计', '50 校验']);
    await preview(page).getByRole('button', { name: '增加门槛' }).click();
    await expect(slider(page)).toHaveValue('22');
    await expect(table.locator('tbody tr')).toHaveText(['甲25']);
    await expect(preview(page).locator('.iui-value')).toHaveText(['25 合计', '100 校验']);
    await slider(page).evaluate(el => {
      (window as any).__nativeAttempted = [];
      el.addEventListener('input', () => (window as any).__nativeAttempted.push(Number((el as HTMLInputElement).value)));
    });
    await slider(page).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => (window as any).__nativeAttempted)).toContain(23);
    await expect(slider(page)).toHaveValue('22');
    await expect(table.locator('tbody tr')).toHaveText(['甲25']);
    await expect(preview(page).locator('.iui-value')).toHaveText(['25 合计', '100 校验']);
    await page.keyboard.press('ArrowLeft');
    await expect(slider(page)).toHaveValue('21');
    await expect(preview(page).locator('.iui-value')).toHaveText(['46 合计', '50 校验']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(workers.length).toBeGreaterThan(0);
    expect(network.requests).toHaveLength(1);
    expect(network.blocked).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`native-program-${width}.png`), fullPage: true, animations: 'disabled' });
  });
}
