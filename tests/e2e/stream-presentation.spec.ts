import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

type Protocol = 'cfg' | 'json';
const labels: Record<Protocol, string> = { cfg: 'C · Custom Tools + CFG', json: 'B · Structured Outputs' };
const opening = Array.from({ length: 30 }, (_, i) => `阅读段落 ${i + 1}：这是一段用于观察阅读位置的正文。`).join('\n\n') + '\n\n未闭合的说明 🎨';
const openingEnd = '，现在完整。🎨';
const tail = '后续说明已经开始';
const tailEnd = '，继续展示普通代码。\n\n```js\nconst example = "仅供阅读";\n```';
const preview = (page: Page) => page.getByTestId('model-preview');

/** Use a fulfilled local SSE response and release each segment independently in the browser. */
async function installStream(page: Page, baseURL: string) {
  const requests: Array<{ answerId: string; mode: string; protocol: Protocol }> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    const releases: Array<Array<() => void>> = [];
    let index = 0;
    (window as any).__releasePresentation = (request: number, gate: number) => releases[request]?.[gate]?.();
    window.fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--PRESENTATION-GATE-->');
      if (parts.length !== 4) throw new Error('Expected four local stream segments');
      const current = index++;
      const gates = Array.from({ length: 3 }, (_, gate) => new Promise<void>(resolve => {
        (releases[current] ??= [])[gate] = resolve;
      }));
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(parts[0]));
          for (let gate = 0; gate < gates.length; gate++) {
            await gates[gate];
            try { controller.enqueue(encoder.encode(parts[gate + 1])); } catch { /* Reader may be cancelled. */ }
          }
          try { controller.close(); } catch { /* Reader may be cancelled. */ }
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin || url.pathname.startsWith('/api/')) {
      forbidden.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    const request = route.request().postDataJSON() as typeof requests[number];
    requests.push(request);
    expect(request.mode).toBe('mock');
    const { answerId, protocol } = request;
    const first = requests.length === 1 ? opening : '新回答的独立正文';
    const end = requests.length === 1 ? openingEnd : '，不会混入旧内容。';
    const md = first + end;
    const state = 'const [temperature, setTemperature] = useState(20);';
    const control = '<Slider label="摄氏温度" value={temperature} onChange={setTemperature} />';
    const firstRaw = protocol === 'cfg' ? `@@md\n${first}` : `{"blocks":[{"md":${JSON.stringify(first).slice(0, -1)}`;
    const secondRaw = protocol === 'cfg'
      ? `${end}\n@@end\n@@js\n${state}\n@@end\n@@jsx\n${control}\n@@end\n`
      : `${JSON.stringify(end).slice(1)}},{"js":${JSON.stringify(state)}},{"jsx":${JSON.stringify(control)}}`;
    const thirdRaw = protocol === 'cfg' ? `@@md\n${tail}` : `,{"md":${JSON.stringify(tail).slice(0, -1)}`;
    const fourthRaw = protocol === 'cfg' ? `${tailEnd}\n@@end\n` : `${JSON.stringify(tailEnd).slice(1)}}]}`;
    const compiler = new SourceCompiler(answerId, { protocol, recover: true });
    const initial = compiler.append(firstRaw + secondRaw).snapshot;
    const complete = compiler.append(thirdRaw + fourthRaw).snapshot;
    expect(initial).toBeDefined(); expect(complete).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const stages = [
      [{ type: 'answer.start' }, { type: 'markdown.delta', offset: 0, delta: first }],
      [{ type: 'markdown.delta', offset: first.length, delta: end }, { type: 'program.snapshot', program: initial }],
      [{ type: 'markdown.delta', offset: 0, delta: tail }],
      [{ type: 'markdown.delta', offset: tail.length, delta: tailEnd }, { type: 'program.snapshot', program: complete }, { type: 'answer.complete' }],
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: stages.map(stage => stage.map(event).join('')).join('<!--PRESENTATION-GATE-->') });
  });
  return { requests, forbidden };
}

async function open(page: Page, protocol: Protocol) {
  await page.goto('/#model');
  await expect(page.getByRole('combobox', { name: '回答来源' })).toContainText('离线模拟');
  await page.getByRole('combobox', { name: '输出协议' }).click();
  await page.getByRole('option', { name: labels[protocol], exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill('展示一段可交互的回答。');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
}
async function release(page: Page, gate: number, request = 0) {
  await page.evaluate(([r, g]) => (window as any).__releasePresentation(r, g), [request, gate]);
}
async function scrollContainer(page: Page) {
  return preview(page).evaluateHandle(node => {
    let current: HTMLElement | null = node as HTMLElement;
    while (current && !(current.scrollHeight > current.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(current).overflowY))) current = current.parentElement;
    return current;
  });
}

for (const protocol of ['cfg', 'json'] as const) for (const width of [1280, 375]) {
  test(`${protocol} 未闭合正文、阅读位置和交互在 ${width}px 保留`, async ({ page, baseURL }, info) => {
    const network = await installStream(page, baseURL!);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: width === 375 ? 'reduce' : 'no-preference' });
    await open(page, protocol);
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await expect(preview(page)).toContainText('未闭合的说明');
    await expect(preview(page)).not.toContainText('@@md');
    await expect(preview(page).getByRole('slider')).toHaveCount(0);
    if (width === 375) {
      expect(await preview(page).evaluate(node => node.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').length)).toBe(0);
    }
    await page.screenshot({ path: info.outputPath(`partial-${protocol}-${width}.png`), animations: 'disabled' });

    await release(page, 0);
    const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
    await expect(slider).toHaveValue('20');
    await slider.focus(); await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('21');
    await slider.evaluate(node => { (window as any).__presentationSlider = node; });
    await release(page, 1);
    await expect(preview(page)).toContainText(tail);
    await expect(slider).toBeFocused();
    expect(await slider.evaluate(node => node === (window as any).__presentationSlider)).toBe(true);

    const scroll = await scrollContainer(page);
    expect(await scroll.jsonValue()).not.toBeNull();
    await scroll.evaluate((node: any) => { node.scrollTop = 0; node.dispatchEvent(new Event('scroll')); });
    const selected = await preview(page).getByText('阅读段落 1：这是一段用于观察阅读位置的正文。', { exact: true }).evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
      return selection.toString();
    });
    await release(page, 2);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(selected);
    expect(await scroll.evaluate((node: any) => node.scrollTop)).toBeLessThan(20);
    await expect(preview(page).getByText('阅读段落 1：这是一段用于观察阅读位置的正文。', { exact: true })).toHaveCount(1);
    await expect(preview(page)).toContainText('未闭合的说明 🎨，现在完整。🎨');
    await expect(preview(page)).toContainText('后续说明已经开始，继续展示普通代码。');
    await expect(preview(page).getByText('后续说明已经开始，继续展示普通代码。', { exact: true })).toHaveCount(1);
    await expect(preview(page)).not.toContainText('@@end');
    await expect(preview(page)).not.toContainText('{"blocks"');
    await expect(preview(page)).not.toContainText('正在生成…');
    await expect(preview(page).getByRole('slider')).toHaveCount(1);
    await expect(slider).toHaveValue('21');
    expect(await slider.evaluate(node => node === (window as any).__presentationSlider)).toBe(true);
    await page.getByRole('button', { name: '滚动到最新回答' }).click();
    await expect.poll(() => scroll.evaluate((node: any) => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(32);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.requests[0]).toMatchObject({ mode: 'mock', protocol });
    expect(network.forbidden).toEqual([]);
    await page.screenshot({ path: info.outputPath(`complete-${protocol}-${width}.png`), animations: 'disabled' });
  });
}

test('取消清除暂态正文，重提不接收旧流迟到片段', async ({ page, baseURL }) => {
  const network = await installStream(page, baseURL!);
  await page.setViewportSize({ width: 375, height: 900 });
  await open(page, 'cfg');
  await release(page, 0);
  const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
  await expect(slider).toHaveValue('20'); await slider.focus(); await page.keyboard.press('ArrowRight');
  await release(page, 1); await expect(preview(page)).toContainText(tail);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已取消');
  await expect(preview(page)).not.toContainText(tail);
  await expect(preview(page)).not.toContainText('正在生成…');
  await expect(slider).toHaveValue('21');
  await page.getByRole('textbox', { name: '问题' }).fill('再次展示可交互回答。');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(preview(page)).toContainText('新回答的独立正文');
  await release(page, 2, 0);
  await release(page, 0, 1); await release(page, 1, 1); await release(page, 2, 1);
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(preview(page)).not.toContainText('阅读段落 1');
  await expect(preview(page)).toContainText('新回答的独立正文，不会混入旧内容。');
  expect(network.requests).toHaveLength(2);
  expect(network.requests[0].answerId).not.toBe(network.requests[1].answerId);
  expect(network.forbidden).toEqual([]);
});
