import { expect, test, type Locator, type Page } from '@playwright/test';

const forbiddenByPage = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const forbidden: string[] = [];
  forbiddenByPage.set(page, forbidden);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && (url.origin !== 'http://127.0.0.1:4173' || /\/(api|model|generate|chat|answers)(\/|$)/i.test(url.pathname))) {
      forbidden.push(url.href);
      await route.abort();
    } else await route.continue();
  });
});
test.afterEach(async ({ page }) => {
  expect(forbiddenByPage.get(page)).toEqual([]);
});

const answer = (page: Page) => page.getByRole('article', { name: '回答', exact: true });
const version = (article: Locator) => article.getByTestId('runtime-version');
const count = (article: Locator) => article.getByTestId('runtime-event-count');
const slider = (article: Locator) => article.getByRole('slider', { name: '摄氏温度' });
async function readJson(article: Locator, id: string) {
  return JSON.parse((await article.getByTestId(id).innerText()).trim());
}
async function replay(page: Page, scenario: string) {
  await page.goto('/#runtime');
  await page.getByRole('group', { name: '回放场景' }).getByRole('button', { name: scenario, exact: true }).click();
  const article = answer(page);
  await expect(version(article)).toHaveText('V1');
  return article;
}
async function next(article: Locator, expected: number) {
  await article.getByRole('button', { name: '推进下一版', exact: true }).click();
  await expect(version(article)).toHaveText(`V${expected}`);
}
async function coordinate(control: Locator, value: number) {
  const rect = (await control.boundingBox())!;
  const size = await control.evaluate(el => {
    const raw = getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size').trim();
    return raw.endsWith('rem') ? parseFloat(raw) * parseFloat(getComputedStyle(document.documentElement).fontSize) : parseFloat(raw);
  });
  const thumb = Number.isFinite(size) ? size : 14;
  return { x: rect.x + thumb / 2 + (rect.width - thumb) * value / 100, y: rect.y + rect.height / 2 };
}
async function observeTemperature(article: Locator) {
  await article.evaluate(root => {
    const host = window as typeof window & { runtimeTemperatureTrace?: { samples: Array<{ slider: string | null; result: string | null }>; stop(): void } };
    const input = root.querySelector<HTMLInputElement>('input[type="range"]')!;
    const samples: Array<{ slider: string | null; result: string | null }> = [];
    const sample = () => samples.push({ slider: root.querySelector<HTMLInputElement>('input[type="range"]')?.value ?? null, result: root.querySelector('.iui-value')?.textContent?.trim() ?? null });
    const observer = new MutationObserver(sample);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    let active = true;
    const frame = () => { if (active) { sample(); requestAnimationFrame(frame); } };
    sample();
    requestAnimationFrame(frame);
    const original = Object.getOwnPropertyDescriptor(input, 'value');
    if (original?.get && original.set) Object.defineProperty(input, 'value', {
      ...original,
      set(value) { original.set!.call(this, value); sample(); },
    });
    host.runtimeTemperatureTrace = { samples, stop() {
      active = false;
      observer.disconnect();
      if (original) Object.defineProperty(input, 'value', original);
    } };
  });
}
async function stopTemperatureTrace(page: Page) {
  return page.evaluate(() => {
    const host = window as typeof window & { runtimeTemperatureTrace?: { samples: Array<{ slider: string | null; result: string | null }>; stop(): void } };
    const trace = host.runtimeTemperatureTrace!;
    trace.stop();
    delete host.runtimeTemperatureTrace;
    return trace.samples;
  });
}

test('组件目录可进入回放，主题切换后可返回', async ({ page }) => {
  await page.goto('/#components');
  const openDirectory = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await openDirectory.isVisible()) await openDirectory.click();
  await page.getByRole('link', { name: '程序回放', exact: true }).click();
  await expect(page).toHaveURL(/#runtime$/);
  await expect(version(answer(page))).toHaveText('V1');
  const toggle = page.getByRole('button', { name: '切换深色主题' });
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '切换浅色主题' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  if (await openDirectory.isVisible()) await openDirectory.click();
  const recipe = page.getByRole('button', { name: '食谱配方', exact: true });
  await recipe.click();
  await expect(page).toHaveURL(/#components$/);
  await expect(recipe).toHaveAttribute('aria-pressed', 'true');
});

test('C1 温度 V1–V4 首次显示、状态保留、边界与重置', async ({ page }, testInfo) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  const article = await replay(page, '温度换算');
  await expect(article.getByRole('heading', { name: '温度换算', exact: true })).toBeVisible();
  await expect(slider(article)).toHaveCount(0);
  await expect(article.locator('.iui-value')).toHaveCount(0);
  await next(article, 2);
  const control = slider(article);
  await expect(control).toHaveValue('20');
  const point = await coordinate(control, 30);
  await page.mouse.click(point.x, point.y);
  await expect(control).toHaveValue('30');
  await expect(count(article)).toHaveText('1');
  expect((await readJson(article, 'runtime-state')).s1).toBe(30);
  expect(await readJson(article, 'runtime-last-event')).toMatchObject({ type: 'change', nodeId: 'n2', eventId: 'event_1', value: 30 });
  await observeTemperature(article);
  await next(article, 3);
  await expect(control).toHaveValue('30');
  expect((await readJson(article, 'runtime-outputs')).fahrenheit).toBe(86);
  await expect(article.locator('.iui-value')).toHaveCount(0);
  await next(article, 4);
  await expect(article.locator('.iui-value')).toHaveText('86 °F');
  const trace = await stopTemperatureTrace(page);
  const visibleResults = trace.filter(sample => sample.result !== null);
  expect(visibleResults.length).toBeGreaterThan(0);
  expect(visibleResults[0].result).toBe('86 °F');
  expect(trace.every(sample => sample.slider === '30')).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('temperature-v4-86.png'), fullPage: true });
  await control.focus();
  await page.keyboard.press('Home');
  await expect(control).toHaveValue('0');
  await expect(article.locator('.iui-value')).toHaveText('32 °F');
  await page.keyboard.press('End');
  await expect(control).toHaveValue('100');
  await expect(article.locator('.iui-value')).toHaveText('212 °F');
  await expect(count(article)).toHaveText('3');
  await article.getByRole('button', { name: '重置回放', exact: true }).click();
  await expect(version(article)).toHaveText('V1');
  await expect(count(article)).toHaveText('0');
  await next(article, 2);
  await expect(slider(article)).toHaveValue('20');
  expect(workers.length).toBeGreaterThan(0);
});

test('C2 五类控件事件和派生状态同步', async ({ page }, testInfo) => {
  const article = await replay(page, '咖啡采购');
  const assertEvent = async (expected: Record<string, unknown>, n: number) => {
    await expect(count(article)).toHaveText(String(n));
    expect(await readJson(article, 'runtime-last-event')).toMatchObject(expected);
  };
  const total = article.locator('.iui-value');
  await expect(total).toHaveText('96 元');
  await article.getByRole('button', { name: '增加采购份数' }).click();
  await assertEvent({ type: 'change', nodeId: 'order-quantity', eventId: 'update_quantity', value: 3 }, 1);
  await expect(total).toHaveText('144 元');
  const note = article.getByRole('textbox', { name: '采购备注' });
  const description = article.getByText('尚未填写备注。', { exact: true });
  const before = await description.evaluate(el => getComputedStyle(el).color);
  await note.fill('周五收货');
  await assertEvent({ type: 'input', nodeId: 'order-note', eventId: 'update_note', value: '周五收货' }, 2);
  const updated = article.getByText('备注：周五收货', { exact: true });
  await expect(updated).toBeVisible();
  expect(await updated.evaluate(el => getComputedStyle(el).color)).not.toBe(before);
  await article.getByRole('switch', { name: '加购配件' }).click();
  await assertEvent({ type: 'check', nodeId: 'order-extras', eventId: 'update_extras', value: true }, 3);
  await expect(total).toHaveText('180 元');
  await article.getByRole('combobox', { name: '套装类型' }).click();
  await page.getByRole('option', { name: '冷萃套装' }).click();
  await assertEvent({ type: 'select', nodeId: 'order-plan', eventId: 'update_plan', value: '冷萃套装' }, 4);
  await expect(total).toHaveText('198 元');
  await article.getByRole('button', { name: '重置份数', exact: true }).click();
  await assertEvent({ type: 'click', nodeId: 'order-reset', eventId: 'reset_quantity' }, 5);
  await expect(total).toHaveText('132 元');
  await expect(article.getByRole('button', { name: '重置份数', exact: true })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('coffee-five-events.png'), fullPage: true });
});

test('C4 自动插入兄弟节点时保持中文输入实例、焦点与选区', async ({ page }, testInfo) => {
  const article = await replay(page, '咖啡采购');
  const input = article.getByRole('textbox', { name: '采购备注' });
  await input.fill('周五下午送达');
  await expect(count(article)).toHaveText('1');
  await article.getByRole('button', { name: '2 秒后推进', exact: true }).click();
  await input.focus();
  await input.evaluate(el => {
    const field = el as HTMLInputElement;
    field.setSelectionRange(2, 4);
    (window as typeof window & { runtimeInputReference?: HTMLInputElement }).runtimeInputReference = field;
  });
  await expect(version(article)).toHaveText('V2', { timeout: 8000 });
  await expect(article.getByTestId('runtime-preview').getByText('采购三份或更多时，每份减 3 元。可在备注中填写配送时间。')).toBeVisible();
  expect(await input.evaluate(el => ({ same: el === (window as typeof window & { runtimeInputReference?: HTMLInputElement }).runtimeInputReference, focused: document.activeElement === el, start: (el as HTMLInputElement).selectionStart, end: (el as HTMLInputElement).selectionEnd }))).toEqual({ same: true, focused: true, start: 2, end: 4 });
  await page.keyboard.insertText('周三');
  await expect(input).toHaveValue('周五周三送达');
  await expect(count(article)).toHaveText('2');
  expect(await readJson(article, 'runtime-last-event')).toMatchObject({ type: 'input', nodeId: 'order-note', eventId: 'update_note', value: '周五周三送达' });
  await page.screenshot({ path: testInfo.outputPath('coffee-selection-preserved.png'), fullPage: true });
});

test('C5 拖动未松开时追加结果，保留实例与连续交互', async ({ page }, testInfo) => {
  const article = await replay(page, '温度换算');
  await next(article, 2);
  await next(article, 3);
  const control = slider(article);
  await article.getByRole('button', { name: '2 秒后推进', exact: true }).click();
  await control.evaluate(el => { (window as typeof window & { runtimeSliderReference?: Element }).runtimeSliderReference = el; });
  const start = await coordinate(control, 20);
  const middle = await coordinate(control, 30);
  const end = await coordinate(control, 75);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  let holding = true;
  try {
    await page.mouse.move(middle.x, middle.y, { steps: 5 });
    await expect(control).toHaveValue('30');
    await expect.poll(async () => (await readJson(article, 'runtime-state')).s1).toBe(30);
    await observeTemperature(article);
    await expect(version(article)).toHaveText('V4', { timeout: 8000 });
    expect(await control.evaluate(el => el === (window as typeof window & { runtimeSliderReference?: Element }).runtimeSliderReference)).toBe(true);
    await expect(control).toHaveValue('30');
    await expect(article.locator('.iui-value')).toHaveText('86 °F');
    await page.mouse.move(end.x, end.y, { steps: 5 });
    await expect(control).toHaveValue('75');
    await expect.poll(async () => (await readJson(article, 'runtime-state')).s1).toBe(75);
    await expect(article.locator('.iui-value')).toHaveText('167 °F');
    const trace = await stopTemperatureTrace(page);
    const results = trace.filter(sample => sample.result !== null);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].result).toBe('86 °F');
    expect(trace.every(sample => sample.slider !== null && Number(sample.slider) >= 30)).toBe(true);
    const beforeRelease = Number(await count(article).innerText());
    await page.mouse.up();
    holding = false;
    await page.waitForTimeout(250);
    await expect(count(article)).toHaveText(String(beforeRelease));
    await expect(control).toHaveValue('75');
  } finally {
    if (holding) await page.mouse.up();
  }
  await page.screenshot({ path: testInfo.outputPath('temperature-drag-v4.png'), fullPage: true });
});
