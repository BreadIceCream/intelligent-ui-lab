import { expect, test, type Locator, type Page } from '@playwright/test';

const blockedRequests = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const blocked: string[] = [];
  blockedRequests.set(page, blocked);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && (url.origin !== 'http://127.0.0.1:4173' || /\/(api|model|generate|chat|answers)(\/|$)/i.test(url.pathname))) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
});
test.afterEach(async ({ page }) => { expect(blockedRequests.get(page)).toEqual([]); });

const lane = (page: Page, name = '回答') => page.getByRole('article', { name, exact: true });
const version = (article: Locator) => article.getByTestId('runtime-version');
const count = (article: Locator) => article.getByTestId('runtime-event-count');
const slider = (article: Locator) => article.getByRole('slider', { name: '摄氏温度' });
const preview = (article: Locator) => article.getByTestId('runtime-preview');
const json = async (article: Locator, id: string) => JSON.parse((await article.getByTestId(id).innerText()).trim());
async function open(page: Page, scenario: string, width = 1280, dark = false) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
  await page.goto('/#runtime');
  await page.getByRole('group', { name: '回放场景' }).getByRole('button', { name: scenario, exact: true }).click();
}
async function next(article: Locator, expected: number) {
  await article.getByRole('button', { name: '推进下一版', exact: true }).click();
  await expect(version(article)).toHaveText(`V${expected}`);
}
async function setTemperature(page: Page, article: Locator, value: number) {
  const control = slider(article);
  await control.scrollIntoViewIfNeeded();
  const rect = (await control.boundingBox())!;
  const thumb = await control.evaluate(el => {
    const v = getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size').trim();
    return v.endsWith('rem') ? parseFloat(v) * parseFloat(getComputedStyle(document.documentElement).fontSize) : parseFloat(v);
  });
  const size = Number.isFinite(thumb) ? thumb : 14;
  await page.mouse.click(rect.x + size / 2 + (rect.width - size) * value / 100, rect.y + rect.height / 2);
  await expect.poll(async () => (await json(article, 'runtime-state')).s1).toBe(value);
  await expect(control).toHaveValue(String(value));
}
async function editor(article: Locator) {
  const details = article.locator('details.runtime-snapshot');
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  return article.getByRole('textbox', { name: '程序快照 JSON' });
}
async function load(article: Locator, which: '当前' | '下一版') {
  const textbox = await editor(article);
  await article.getByRole('button', { name: `加载${which}快照`, exact: true }).click();
  return JSON.parse(await textbox.inputValue()) as Record<string, any>;
}
async function submit(article: Locator, candidate: Record<string, unknown>, empty = false) {
  const textbox = await editor(article);
  await textbox.fill(JSON.stringify(candidate, null, 2));
  await article.getByRole('button', { name: empty ? '从空回答提交' : '提交候选', exact: true }).click();
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

for (const [width, dark] of [[1280, false], [375, true]] as const) {
  test(`D1 双回答隔离、失败、超时和恢复 ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(45_000);
    await open(page, '双回答', width, dark);
    const a = lane(page, '回答 A');
    const b = lane(page, '回答 B');
    await expect(version(a)).toHaveText('V1');
    await expect(version(b)).toHaveText('V1');
    await next(a, 2);
    await next(b, 2);
    await setTemperature(page, a, 30);
    await expect(count(a)).toHaveText('1');
    await expect(slider(b)).toHaveValue('20');
    await expect(count(b)).toHaveText('0');
    const candidate = await load(a, '下一版');
    candidate.source = "throw new Error('PRIVATE_A_MARKER');";
    await submit(a, candidate);
    await expect(a.getByRole('alert')).toBeVisible();
    await expect(a.getByRole('alert')).not.toContainText('PRIVATE_A_MARKER');
    await expect(version(a)).toHaveText('V2');
    await expect(slider(a)).toHaveValue('30');
    await expect(version(b)).toHaveText('V2');
    await expect(slider(b)).toHaveValue('20');
    await expect(b.getByRole('alert')).toHaveCount(0);
    await setTemperature(page, b, 25);
    await expect(count(b)).toHaveText('1');
    candidate.source = 'while (true) {}';
    await submit(a, candidate);
    await expect(a.getByRole('alert')).toContainText('超时', { timeout: 8000 });
    await expect(version(a)).toHaveText('V2');
    await expect(slider(a)).toHaveValue('30');
    await setTemperature(page, b, 35);
    await expect(count(b)).toHaveText('2');
    expect((await json(b, 'runtime-state')).s1).toBe(35);
    await expect(b.getByRole('alert')).toHaveCount(0);
    const fixed = await load(a, '下一版');
    await submit(a, fixed);
    await expect(version(a)).toHaveText('V3');
    await expect(a.getByRole('alert')).toHaveCount(0);
    expect((await json(a, 'runtime-outputs')).fahrenheit).toBe(86);
    await expect(a.getByRole('list', { name: '快照顺序' }).locator('[aria-current="step"]')).toContainText('V3');
    await expect(a.locator('.runtime-controls [role="status"]')).toHaveText('下一步：显示换算结果');
    await next(a, 4);
    await expect(preview(a).locator('.iui-value')).toHaveText('86 °F');
    await noOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`dual-${width}-${dark ? 'dark' : 'light'}.png`), fullPage: true });
    await a.getByRole('button', { name: '重置回放', exact: true }).click();
    await expect(version(a)).toHaveText('V1');
    await expect(version(b)).toHaveText('V2');
    await expect(slider(b)).toHaveValue('35');
    await expect(count(b)).toHaveText('2');
    await next(a, 2);
    await expect(slider(a)).toHaveValue('20');
  });
}

test('D2 首次非法候选后修复，重复和乱序不改变已提交状态', async ({ page }) => {
  await open(page, '温度换算');
  const a = lane(page);
  await expect(version(a)).toHaveText('V1');
  const first = await load(a, '当前');
  const invalid = structuredClone(first);
  invalid.schemaVersion = 2;
  await submit(a, invalid, true);
  await expect(version(a)).toHaveText('V0');
  await expect(a.getByRole('alert')).toContainText('schemaVersion');
  await expect(preview(a).getByRole('slider')).toHaveCount(0);
  await expect(preview(a).getByRole('heading', { name: '温度换算' })).toHaveCount(0);
  await expect(count(a)).toHaveText('0');
  await submit(a, first);
  await expect(version(a)).toHaveText('V1');
  await expect(a.getByRole('alert')).toHaveCount(0);
  await a.getByRole('button', { name: '重置回放', exact: true }).click();
  await expect(version(a)).toHaveText('V1');
  await next(a, 2);
  const v2 = await load(a, '当前');
  await setTemperature(page, a, 30);
  await expect(count(a)).toHaveText('1');
  await submit(a, v2);
  await expect(a.getByTestId('runtime-snapshot-status')).toContainText('忽略');
  await submit(a, first);
  await expect(a.getByTestId('runtime-snapshot-status')).toContainText('忽略');
  await expect(version(a)).toHaveText('V2');
  await expect(slider(a)).toHaveValue('30');
  await expect(count(a)).toHaveText('1');
});

test('D2 错误 V3 保留旧控件，更新到 35 后修复首次显示 95°F', async ({ page }, testInfo) => {
  await open(page, '失败恢复');
  const a = lane(page);
  await expect(version(a)).toHaveText('V2');
  await setTemperature(page, a, 30);
  await a.getByRole('button', { name: '推进下一版', exact: true }).click();
  await expect(a.getByRole('alert')).toBeVisible();
  await expect(version(a)).toHaveText('V2');
  await expect(slider(a)).toHaveValue('30');
  await expect(preview(a).locator('.iui-value')).toHaveCount(0);
  await setTemperature(page, a, 35);
  expect(await json(a, 'runtime-last-event')).toMatchObject({ nodeId: 'n2', eventId: 'event_1', type: 'change', value: 35 });
  await a.evaluate(root => {
    const host = window as typeof window & { runtimeFirstValues?: string[]; runtimeValueObserver?: MutationObserver };
    host.runtimeFirstValues = [];
    const sample = () => { const value = root.querySelector('.iui-value')?.textContent?.trim(); if (value) host.runtimeFirstValues!.push(value); };
    host.runtimeValueObserver = new MutationObserver(sample);
    host.runtimeValueObserver.observe(root, { childList: true, characterData: true, subtree: true });
  });
  await next(a, 3);
  await expect(a.getByRole('alert')).toHaveCount(0);
  await expect(preview(a).locator('.iui-value')).toHaveText('95 °F');
  const firstValues = await page.evaluate(() => {
    const host = window as typeof window & { runtimeFirstValues?: string[]; runtimeValueObserver?: MutationObserver };
    host.runtimeValueObserver?.disconnect();
    return host.runtimeFirstValues;
  });
  expect(firstValues?.length).toBeGreaterThan(0);
  expect(firstValues?.[0]).toBe('95 °F');
  await page.screenshot({ path: testInfo.outputPath('recovery-95.png'), fullPage: true });
});

test('D2 事件导致非法值时回滚控件与计数，后续有效事件恢复', async ({ page }) => {
  await open(page, '温度换算');
  const a = lane(page);
  await expect(version(a)).toHaveText('V1');
  await next(a, 2);
  await next(a, 3);
  await next(a, 4);
  const candidate = await load(a, '当前');
  candidate.version = 5;
  candidate.source = 'return { fahrenheit: state.s1 === 40 ? 1 / 0 : state.s1 * 1.8 + 32 };';
  await submit(a, candidate);
  await expect(version(a)).toHaveText('V5');
  await setTemperature(page, a, 30);
  await expect(preview(a).locator('.iui-value')).toHaveText('86 °F');
  await expect(count(a)).toHaveText('1');
  const control = slider(a);
  const rect = (await control.boundingBox())!;
  const thumb = 14;
  await page.mouse.click(rect.x + thumb / 2 + (rect.width - thumb) * 0.4, rect.y + rect.height / 2);
  await expect(a.getByRole('alert')).toBeVisible();
  await expect(control).toHaveValue('30');
  await expect(preview(a).locator('.iui-value')).toHaveText('86 °F');
  await expect(count(a)).toHaveText('1');
  expect((await json(a, 'runtime-state')).s1).toBe(30);
  await setTemperature(page, a, 35);
  await expect(a.getByRole('alert')).toHaveCount(0);
  await expect(preview(a).locator('.iui-value')).toHaveText('95 °F');
  await expect(count(a)).toHaveText('2');
});

test('D3 宿主、存储和网络标记不可读写且诊断脱敏', async ({ page }) => {
  await open(page, '温度换算');
  const a = lane(page);
  await expect(version(a)).toHaveText('V1');
  await next(a, 2);
  await page.evaluate(() => {
    (window as typeof window & { runtimeSecurityMarker?: string }).runtimeSecurityMarker = 'PRIVATE_HOST_MARKER';
    localStorage.setItem('runtimeSecurityMarker', 'PRIVATE_HOST_MARKER');
    document.cookie = 'runtimeSecurityMarker=PRIVATE_HOST_MARKER; path=/';
  });
  const candidate = await load(a, '下一版');
  for (const source of [
    'return { fahrenheit: document.cookie.length };',
    "return { fahrenheit: localStorage.getItem('runtimeSecurityMarker').length };",
    "fetch('https://example.invalid/runtime-forbidden-probe'); return { fahrenheit: 1 };",
  ]) {
    candidate.source = source;
    await submit(a, candidate);
    await expect(a.getByRole('alert')).toBeVisible();
    await expect(a.getByRole('alert')).not.toContainText('PRIVATE_HOST_MARKER');
    await expect(version(a)).toHaveText('V2');
    await expect(slider(a)).toHaveValue('20');
  }
  candidate.source = "globalThis.runtimeSecurityMarker = 'OVERWRITTEN'; return { fahrenheit: state.s1 * 1.8 + 32 };";
  await submit(a, candidate);
  await expect(a.getByRole('alert')).toBeVisible();
  await expect(a.getByRole('alert')).not.toContainText('PRIVATE_HOST_MARKER');
  await expect(version(a)).toHaveText('V2');
  await expect(slider(a)).toHaveValue('20');
  expect(await page.evaluate(() => ({ marker: (window as typeof window & { runtimeSecurityMarker?: string }).runtimeSecurityMarker, storage: localStorage.getItem('runtimeSecurityMarker'), cookie: document.cookie.includes('runtimeSecurityMarker=PRIVATE_HOST_MARKER') }))).toEqual({ marker: 'PRIVATE_HOST_MARKER', storage: 'PRIVATE_HOST_MARKER', cookie: true });
  candidate.source = 'return { fahrenheit: state.s1 * 1.8 + 32 };';
  await submit(a, candidate);
  await expect(version(a)).toHaveText('V3');
  await expect(a.getByRole('alert')).toHaveCount(0);
  await setTemperature(page, a, 25);
  expect((await json(a, 'runtime-outputs')).fahrenheit).toBe(77);
});
