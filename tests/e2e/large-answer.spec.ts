import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const intro = '下面的界面按五个小组展开。';
const after = '五组已就绪，可以继续操作。';
const block = (kind: 'md' | 'js' | 'jsx', body: string) => `@@${kind}\n${body}\n@@end\n`;
const first = block('md', `${intro}\n\n每组独立展示读数与操作。`) +
  block('js', 'const [oldValue, setOldValue] = useState(20); const [newValue, setNewValue] = useState(10);') +
  block('jsx', '<Slider label="已就绪输入" value={oldValue} onChange={setOldValue} />');
const big = block('jsx', `<Box>${Array.from({ length: 5 }, (_, index) => `
  <Row><Heading level={3}>批次分组 ${index + 1}</Heading></Row><Divider />
  <Box>${index === 0 ? '<Slider label="新批次输入" value={newValue} onChange={setNewValue} />' : ''}
    ${Array.from({ length: 6 }, (_, row) => `<Text content="第 ${index + 1} 组第 ${row + 1} 项。观察输入、当前读数和接下来的变化。" />`).join('')}
  </Box>`).join('')}</Box>`);

type LocalWindow = Window & {
  releaseLargeAnswer: (gate: number) => void;
  largeAnswerAnimations: Array<{ text: string; delay: number }>;
  oldSlider?: Element;
};

async function prepare(page: Page, baseURL: string) {
  const endpoint = new URL('/api/answer', baseURL).href;
  await page.addInitScript(target => {
    const local = window as unknown as LocalWindow;
    const fetchResponse = window.fetch.bind(window);
    const animate = Element.prototype.animate;
    const releases: Array<() => void> = [];
    local.largeAnswerAnimations = [];
    local.releaseLargeAnswer = gate => releases[gate]?.();
    Element.prototype.animate = function (frames, options) {
      if (this.closest('.model-flow')) {
        const delay = typeof options === 'object' ? options.delay ?? 0 : 0;
        local.largeAnswerAnimations.push({ text: this.textContent ?? '', delay });
      }
      return animate.call(this, frames, options);
    };
    window.fetch = async (input, init) => {
      const response = await fetchResponse(input, init);
      if (response.url !== target) return response;
      const segments = (await response.text()).split('<!--LARGE-ANSWER-GATE-->');
      if (segments.length !== 3) throw new Error('Expected three segments from the controlled answer');
      const gates = [0, 1].map(index => new Promise<void>(resolve => { releases[index] = resolve; }));
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(segments[0]));
          for (const [index, gate] of gates.entries()) {
            await gate;
            controller.enqueue(encoder.encode(segments[index + 1]));
          }
          controller.close();
        },
      }), { headers: response.headers, status: response.status });
    };
  }, endpoint);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === new URL(baseURL).origin && !url.pathname.startsWith('/api/') ? route.continue() : route.abort();
  });
  await page.route(endpoint, async route => {
    const { answerId, mode, protocol } = route.request().postDataJSON();
    expect({ mode, protocol }).toEqual({ mode: 'mock', protocol: 'cfg' });
    const compiler = new SourceCompiler(answerId, { protocol: 'cfg', recover: true });
    const snapshot = (source: string) => {
      const { snapshot: program, diagnostic } = compiler.append(source);
      expect(diagnostic).toBeUndefined();
      expect(program).toBeDefined();
      return { type: 'program.snapshot', program };
    };
    const segments = [
      [{ type: 'answer.start' }, snapshot(first)],
      [snapshot(big)],
      [snapshot(block('md', after)), { type: 'answer.complete' }],
    ];
    const encode = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    await route.fulfill({ contentType: 'text/event-stream', body: segments.map(segment => segment.map(encode).join('')).join('<!--LARGE-ANSWER-GATE-->') });
  });
  await page.goto('/#model');
  await page.getByRole('textbox', { name: '问题' }).fill('核对大批次的阅读位置。');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
}

const release = (page: Page, gate: number) => page.evaluate(index => (window as unknown as LocalWindow).releaseLargeAnswer(index), gate);

for (const { width, motion } of [{ width: 1280, motion: 'no-preference' }, { width: 375, motion: 'reduce' }] as const) {
  test(`大批次在 ${width}px 保留阅读起点，并能继续跟随小批次`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.emulateMedia({ reducedMotion: motion });
    await prepare(page, baseURL!);
    const reply = page.getByTestId('model-preview');
    const thread = page.locator('.model-scroll');
    const jump = page.getByRole('button', { name: '滚动到最新回答' });
    const dot = reply.locator('.model-waiting-tail');
    await expect(reply.getByText(intro)).toBeVisible();
    const height = await reply.evaluate(node => node.getBoundingClientRect().height);
    // 让上游暂停超过旧版尾点的 600 ms 延迟，核对等待期间也没有额外占位。
    await page.waitForTimeout(750);
    await expect(dot).toHaveCount(0);
    await expect(reply.getByText('正在生成')).toHaveCount(0);
    expect(await reply.evaluate(node => node.getBoundingClientRect().height)).toBe(height);
    await expect(jump).toHaveCount(0);

    const initialViewport = await thread.evaluate(element => element.clientHeight);
    const oldSlider = reply.getByRole('slider', { name: '已就绪输入' });
    await oldSlider.evaluate(node => { (window as unknown as LocalWindow).oldSlider = node; });
    await page.evaluate(() => { (window as unknown as LocalWindow).largeAnswerAnimations.length = 0; });
    await release(page, 0);
    await expect(jump).toBeVisible();
    expect(await thread.evaluate(element => element.clientHeight)).toBe(initialViewport);
    const circle = await jump.evaluate(button => {
      const { left, right, top, width, height } = button.getBoundingClientRect();
      const y = top + height / 2;
      const passesThrough = (x: number) => !!document.elementFromPoint(x, y)?.closest('.model-scroll');
      return {
        width, height,
        round: getComputedStyle(button).borderRadius,
        left: passesThrough(left - 2), right: passesThrough(right + 2),
        center: document.elementFromPoint(left + width / 2, y)?.closest('button') === button,
      };
    });
    expect(circle).toMatchObject({ left: true, right: true, center: true });
    expect(circle.width).toBe(circle.height);
    expect(circle.width).toBeLessThanOrEqual(36);
    expect(circle.width).toBeGreaterThanOrEqual(28);
    expect(circle.round).not.toBe('0px');
    await expect(reply.getByRole('heading', { name: '批次分组 1' })).toBeInViewport();
    await expect(reply.getByRole('heading', { name: '批次分组 5' })).not.toBeInViewport();
    await expect(reply.getByText('每组独立展示读数与操作。')).toHaveCount(1);

    const animations = await page.evaluate(() => (window as unknown as LocalWindow).largeAnswerAnimations);
    expect(animations.length).toBeLessThanOrEqual(12);
    expect(animations.some(({ text }) => text.includes(intro) || text.includes('已就绪输入'))).toBe(false);
    if (motion === 'reduce') expect(animations).toEqual([]);
    else {
      expect(animations.filter(({ text }) => text.startsWith('批次分组')).map(({ text }) => text))
        .toEqual(Array.from({ length: 5 }, (_, index) => `批次分组 ${index + 1}`));
      expect(new Set(animations.map(({ delay }) => delay)).size).toBeGreaterThan(1);
      expect(Math.max(...animations.map(({ delay }) => delay))).toBeLessThanOrEqual(128);
    }
    expect(await oldSlider.evaluate(node => node === (window as unknown as LocalWindow).oldSlider)).toBe(true);

    const newSlider = reply.getByRole('slider', { name: '新批次输入' });
    await newSlider.press('ArrowRight');
    await expect(newSlider).toHaveValue('11');
    await jump.click();
    const remaining = () => thread.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop);
    await expect.poll(remaining).toBeLessThan(4);
    await release(page, 1);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(reply.getByText(after)).toBeInViewport();
    await expect.poll(remaining).toBeLessThan(4);
    await expect(dot).toHaveCount(0);
  });
}

test('已有输入和检查器的重排不会被大批次抢走阅读位置', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await prepare(page, baseURL!);
  const reply = page.getByTestId('model-preview');
  const thread = page.locator('.model-scroll');
  const jump = page.getByRole('button', { name: '滚动到最新回答' });
  const opener = page.locator('.model-inspect');
  await expect(reply.getByText(intro)).toBeVisible();
  await opener.click();
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await expect(jump).toHaveCount(0);
  await opener.click();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  const oldSlider = reply.getByRole('slider', { name: '已就绪输入' });
  await oldSlider.press('ArrowRight');
  await expect(oldSlider).toHaveValue('21');
  const scrollTop = await thread.evaluate(node => node.scrollTop);
  await release(page, 0);
  await expect(reply.getByRole('heading', { name: '批次分组 5' })).toHaveCount(1);
  await expect(jump).toBeVisible();
  await expect(oldSlider).toBeFocused();
  await expect(oldSlider).toHaveValue('21');
  expect(await thread.evaluate(node => node.scrollTop)).toBeCloseTo(scrollTop, 0);
  await release(page, 1);
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
});
