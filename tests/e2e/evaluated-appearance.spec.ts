import { closeRecord, expectChatClean, openRunRecord } from './model-inspector-helpers';
import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const question = '展示天数与动态读数。';
const block = (kind: 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = [
  block('js', 'const [days, setDays] = useState(7); const items = [{ id: "a", label: "第一项" }, { id: "b", label: "第二项" }];'),
  block('jsx', `<Box>
    <Slider label="天数" min={5} max={8} value={days} onChange={setDays} />
    <Value value={days === 8 ? 1 / 0 : days * 10} unit="普通" tone={days >= 7 ? 'accent' : 'violet'} />
    {items.map(item => <Row key={item.id}><Text content={item.label} /><Value value={days * 10} unit={item.label} tone={days >= 7 ? 'accent' : 'violet'} /></Row>)}
  </Box>`),
].join('');
const suffix = block('jsx', '<Text content="后续段落" />');
const preview = (page: Page) => page.getByTestId('model-preview');

test.use({ trace: 'on' });

async function installStream(page: Page) {
  const requests: string[] = [];
  const blocked: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const releases: Array<(() => void) | undefined> = [];
    (window as any).__releaseAppearance = (index: number) => releases[index]?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--APPEARANCE-GATE-->');
      if (parts.length !== 3) throw new Error('Expected three local stream segments');
      const gates = [0, 1].map(index => new Promise<void>(resolve => { releases[index] = resolve; }));
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(parts[0]));
          for (let i = 0; i < gates.length; i++) {
            await gates[i];
            try { controller.enqueue(encoder.encode(parts[i + 1])); } catch { return; }
          }
          try { controller.close(); } catch {}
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
    const body = route.request().postDataJSON() as { answerId: string; mode: string; protocol: string; question: string };
    requests.push(new URL(route.request().url()).pathname);
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const compiler = new SourceCompiler(body.answerId, { protocol: 'cfg' });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const finished = compiler.finish();
    expect(initial.diagnostic).toBeUndefined();
    expect(initial.snapshot).toBeDefined();
    expect(continued.diagnostic).toBeUndefined();
    expect(continued.snapshot).toBeDefined();
    expect(finished.diagnostic).toBeUndefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const first = [{ type: 'answer.start' }, { type: 'model.delta', delta: prefix }, { type: 'program.snapshot', program: initial.snapshot }].map(event).join('');
    const second = [{ type: 'model.delta', delta: suffix }, { type: 'program.snapshot', program: continued.snapshot }].map(event).join('');
    const third = [...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []), { type: 'answer.complete' }].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: [first, second, third].join('<!--APPEARANCE-GATE-->') });
  });
  return { requests, blocked };
}

for (const width of [1280, 375]) for (const end of ['complete', 'cancel'] as const) {
  test(`求值外观恢复及事务回滚 ${width}px ${end}`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    const slider = preview(page).getByRole('slider', { name: '天数' });
    const values = preview(page).locator('.iui-value');
    const visual = page.getByTestId('model-visual-recovery');
    const checkVisual = async (expected: 'positive' | 'zero') => {
      await expectChatClean(page);
      await openRunRecord(page);
      await expect(visual).toHaveText(expected === 'zero' ? '0' : /[1-9]/);
      await closeRecord(page);
      await slider.focus();
    };
    const error = page.getByTestId('model-interaction-error');
    await expect(slider).toHaveValue('7');
    await expect(values).toHaveText(['70 普通', '70 第一项', '70 第二项']);
    await expect(values).toHaveCount(3);
    for (let i = 0; i < 3; i++) await expect(values.nth(i)).toHaveAttribute('data-tone', 'accent');
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await slider.focus();
    await slider.evaluate(el => { (window as any).__appearanceSlider = el; });
    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveValue('6');
    await expect(values).toHaveText(['60 普通', '60 第一项', '60 第二项']);
    for (let i = 0; i < 3; i++) await expect(values.nth(i)).not.toHaveAttribute('data-tone', 'violet');
    await checkVisual('positive');
    await expect(error).toHaveCount(0);
    await page.evaluate(() => (window as any).__releaseAppearance(0));
    await expect(preview(page).getByText('后续段落', { exact: true })).toBeVisible();
    await expect(slider).toHaveValue('6');
    await expect(values).toHaveText(['60 普通', '60 第一项', '60 第二项']);
    await checkVisual('positive');
    expect(await slider.evaluate(el => el === (window as any).__appearanceSlider)).toBe(true);
    await expect(slider).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('7');
    await expect(values).toHaveText(['70 普通', '70 第一项', '70 第二项']);
    for (let i = 0; i < 3; i++) await expect(values.nth(i)).toHaveAttribute('data-tone', 'accent');
    await checkVisual('zero');
    await page.keyboard.press('ArrowRight');
    await expect(error).toBeVisible();
    await expect(error).not.toContainText(/violet|stack|1\s*\/\s*0/i);
    await expect(slider).toHaveValue('7');
    await expect(values).toHaveText(['70 普通', '70 第一项', '70 第二项']);
    for (let i = 0; i < 3; i++) await expect(values.nth(i)).toHaveAttribute('data-tone', 'accent');
    await expect(slider).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveValue('6');
    await expect(values).toHaveText(['60 普通', '60 第一项', '60 第二项']);
    await expect(error).toHaveCount(0);
    await checkVisual('positive');
    await page.screenshot({ path: testInfo.outputPath(`appearance-${width}-${end}.png`), fullPage: true });
    if (end === 'complete') {
      await page.evaluate(() => (window as any).__releaseAppearance(1));
      await expect(page.getByTestId('model-status')).toHaveText('已完成');
    } else {
      await page.getByRole('button', { name: '取消', exact: true }).click();
      await expect(page.getByTestId('model-status')).toHaveText('已取消');
      await page.evaluate(() => (window as any).__releaseAppearance(1));
    }
    await expect(slider).toHaveValue('6');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('7');
    await expect(values).toHaveText(['70 普通', '70 第一项', '70 第二项']);
    await checkVisual('zero');
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
    expect(workers.length).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
