import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';
import { respondToSettingsRead } from './settings-read-mock';

type Protocol = 'cfg' | 'json';
const labels: Record<Protocol, string> = { cfg: 'C · Custom Tools + CFG', json: 'B · Structured Outputs' };
const question = '展示流式温度与备注。';
const script = 'const [temperature, setTemperature] = useState(20); const [note, setNote] = useState("周五送达");';
const controls = '<Box><Slider label="摄氏温度" min={0} max={100} value={temperature} onChange={setTemperature} /><Input label="送达备注" value={note} onChange={setNote} />';
const later = '<Value value={temperature * 1.8 + 32} unit="°F" /><Text content={note} />';
const close = '</Box>';
const preview = (page: Page) => page.getByTestId('model-preview');
const gate = '<!--INCREMENTAL-SUBTREE-GATE-->';

function chunks(protocol: Protocol) {
  if (protocol === 'cfg') return [
    `@@js\n${script}\n@@end\n`,
    `@@jsx\n${controls}`,
    later,
    `${close}\n@@end\n`,
  ];
  const part = (text: string) => JSON.stringify(text).slice(1, -1);
  return [
    `{"blocks":[{"js":${JSON.stringify(script)}}`,
    `,{"jsx":"${part(controls)}`,
    part(later),
    `${part(close)}"}]}`,
  ];
}

/** 仅在测试进程中编译逐段原文，通过本地 SSE 将真实快照交给页面。 */
async function installStream(page: Page) {
  const requests: Array<{ answerId: string; mode: string; protocol: Protocol; question: string }> = [];
  const blocked: string[] = [];
  await page.addInitScript(({ delimiter }) => {
    const originalFetch = window.fetch.bind(window);
    const releases: Array<() => void> = [];
    (window as any).__releaseSubtree = (index: number) => {
      if (!releases[index]) throw new Error(`Gate ${index} is not ready`);
      releases[index]();
    };
    const animate = Element.prototype.animate;
    (window as any).__subtreeAnimations = [];
    Element.prototype.animate = function (keyframes, options) {
      const frames = Array.isArray(keyframes) ? keyframes : [];
      if (frames.some(frame => Object.prototype.hasOwnProperty.call(frame, 'opacity'))) {
        (window as any).__subtreeAnimations.push(this);
      }
      return animate.call(this, keyframes, options);
    };
    window.fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split(delimiter);
      if (parts.length !== 5) throw new Error('Expected five local SSE segments');
      const gates = Array.from({ length: 4 }, (_, index) => new Promise<void>(resolve => { releases[index] = resolve; }));
      (window as any).__subtreeGatesReady = true;
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(parts[0]));
          for (let index = 0; index < gates.length; index++) {
            await gates[index];
            try { controller.enqueue(encoder.encode(parts[index + 1])); } catch { return; }
          }
          try { controller.close(); } catch { /* 已取消的流可以关闭。 */ }
        },
      }), { status: response.status, headers: response.headers });
    };
  }, { delimiter: gate });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    const request = route.request();
    if (new URL(request.url()).origin !== 'http://127.0.0.1:4173' || request.method() !== 'POST') return route.abort();
    const body = request.postDataJSON() as typeof requests[number];
    requests.push(body);
    expect(body).toMatchObject({ mode: 'live', question });
    const raw = chunks(body.protocol);
    const compiler = new SourceCompiler(body.answerId, { protocol: body.protocol, recover: true });
    const state = compiler.append(raw[0]);
    const first = compiler.append(raw[1]);
    const next = compiler.append(raw[2]);
    const closed = compiler.append(raw[3]);
    const finished = compiler.finish();
    for (const result of [state, first, next, closed, finished]) {
      expect(result.diagnostic).toBeUndefined();
      expect(result.diagnostics ?? []).toHaveLength(0);
    }
    expect(state.snapshot).toBeDefined();
    expect(state.snapshot!.sites.map(({ type }) => type)).toEqual(['Box']);
    expect(first.snapshot).toBeDefined();
    expect(next.snapshot).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const stage = (index: number, result: typeof state) => [
      { type: 'model.delta', delta: raw[index] },
      ...(result.snapshot ? [{ type: 'program.snapshot', program: result.snapshot }] : []),
    ];
    const stages = [
      [{ type: 'answer.start' }],
      stage(0, state),
      stage(1, first),
      stage(2, next),
      [...stage(3, closed), ...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []), { type: 'answer.complete' }],
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: stages.map(items => items.map(event).join('')).join(gate) });
  });
  return { requests, blocked };
}

async function release(page: Page, index: number) {
  await page.evaluate(index => (window as any).__releaseSubtree(index), index);
}
async function visibleWaiting(page: Page) {
  const candidates = await page.getByText('正在生成', { exact: true }).all();
  const readable = await Promise.all(candidates.map(async item => {
    if (!await item.isVisible()) return false;
    const box = await item.boundingBox();
    // 读屏状态被裁剪为 1×1，不是屏幕上可阅读的第二份提示。
    return !!box && box.width > 2 && box.height > 2;
  }));
  return readable.filter(Boolean).length;
}
async function animationsFor(page: Page, selector: 'slider' | 'value', after = 0) {
  return page.evaluate(({ kind, after }) => {
    const root = document.querySelector('[data-testid="model-preview"]');
    const target = kind === 'slider' ? root?.querySelector('input[type="range"]') : root?.querySelector('.iui-value');
    if (!target || !root) return -1;
    return ((window as any).__subtreeAnimations as Element[]).slice(after).filter(node => root.contains(node) &&
      (node === target || node.contains(target) || target.contains(node))).length;
  }, { kind: selector, after });
}

for (const protocol of ['cfg', 'json'] as const) for (const [width, motion] of [[1280, 'no-preference'], [375, 'reduce']] as const) {
  test(`${protocol} 未封口子树在 ${width}px 可操作并保留状态，动效 ${motion}`, async ({ page }, info) => {
    await page.clock.install();
    const network = await installStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light', reducedMotion: motion });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('combobox', { name: '输出协议' }).click();
    await page.getByRole('option', { name: labels[protocol], exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    const status = page.getByTestId('model-status');
    await expect(status).toHaveAttribute('data-phase', 'running');
    await expect(status).toHaveText('正在生成');
    await expect(status).toHaveClass(/\bmodel-sr\b/);
    await expect(status).toHaveCSS('clip-path', 'inset(50%)');
    const statusBox = await status.boundingBox();
    expect(statusBox).not.toBeNull();
    expect(statusBox!.width).toBeLessThanOrEqual(1);
    expect(statusBox!.height).toBeLessThanOrEqual(1);
    await expect(preview(page).locator('.model-waiting')).toBeVisible();
    await expect.poll(() => visibleWaiting(page)).toBe(1);
    await expect.poll(() => page.evaluate(() => (window as any).__subtreeGatesReady === true)).toBe(true);
    await release(page, 0);
    await expect(preview(page).locator('.model-flow')).not.toHaveAttribute('data-model-program', '0');
    await expect(preview(page).locator('.model-waiting')).toBeVisible();
    await expect.poll(() => visibleWaiting(page)).toBe(1);
    await expect(preview(page).getByRole('slider')).toHaveCount(0);
    await release(page, 1);
    const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
    const input = preview(page).getByRole('textbox', { name: '送达备注' });
    await expect(slider).toHaveValue('20');
    await expect(input).toHaveValue('周五送达');
    await expect(preview(page).locator('.model-waiting')).toHaveCount(0);
    await expect.poll(() => visibleWaiting(page)).toBe(0);
    await expect(status).toHaveAttribute('data-phase', 'running');
    await page.clock.fastForward(2000);
    await expect(preview(page).locator('.model-waiting-tail')).toHaveCount(0);
    await expect(preview(page).locator('.iui-value')).toHaveCount(0);
    const firstAnimations = await animationsFor(page, 'slider');
    if (motion === 'no-preference') expect(firstAnimations).toBeGreaterThan(0);
    else expect(firstAnimations).toBe(0);
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('21');
    await input.fill('周三送达');
    await input.focus();
    await input.evaluate(el => {
      const field = el as HTMLInputElement;
      field.setSelectionRange(1, 3);
      (window as any).__subtreeInput = field;
    });
    await slider.evaluate(el => { (window as any).__subtreeSlider = el; });
    expect(await animationsFor(page, 'slider')).toBe(firstAnimations);
    const animationCursor = await page.evaluate(() => ((window as any).__subtreeAnimations as Element[]).length);
    await release(page, 2);
    const value = preview(page).locator('.iui-value');
    await expect(value).toHaveText('69.80 °F');
    await expect(preview(page).getByText('周三送达', { exact: true })).toBeVisible();
    await expect(slider).toHaveValue('21');
    await expect(input).toHaveValue('周三送达');
    expect(await input.evaluate(el => ({ same: el === (window as any).__subtreeInput, focused: document.activeElement === el, start: (el as HTMLInputElement).selectionStart, end: (el as HTMLInputElement).selectionEnd })))
      .toEqual({ same: true, focused: true, start: 1, end: 3 });
    expect(await slider.evaluate(el => el === (window as any).__subtreeSlider)).toBe(true);
    expect(await animationsFor(page, 'slider')).toBe(firstAnimations);
    if (motion === 'no-preference') expect(await animationsFor(page, 'value', animationCursor)).toBeGreaterThan(0);
    else expect(await animationsFor(page, 'value', animationCursor)).toBe(0);
    await page.clock.fastForward(2000);
    await expect(preview(page).locator('.model-waiting-tail')).toHaveCount(0);
    await release(page, 3);
    await expect(status).toHaveAttribute('data-phase', 'complete');
    await expect(slider).toHaveValue('21');
    await expect(input).toHaveValue('周三送达');
    await expect(value).toHaveText('69.80 °F');
    await expect(preview(page).getByRole('slider', { name: '摄氏温度' })).toHaveCount(1);
    expect(await slider.evaluate(el => el === (window as any).__subtreeSlider)).toBe(true);
    expect(await input.evaluate(el => el === (window as any).__subtreeInput)).toBe(true);
    await expect(preview(page).locator('.model-waiting, .model-waiting-tail')).toHaveCount(0);
    expect(network.requests).toHaveLength(1);
    expect(network.requests[0]).toMatchObject({ mode: 'live', protocol, question });
    expect(network.blocked).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await preview(page).screenshot({ path: info.outputPath(`subtree-${protocol}-${width}-${motion}.png`), animations: 'disabled' });
  });
}
