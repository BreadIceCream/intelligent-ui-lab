import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const cases = JSON.parse(readFileSync('fixtures/model-lab-cases.json', 'utf8')) as Array<{
  id: string; title: string; complexity: '入门' | '进阶' | '综合'; question: string; expected: string;
}>;
const festivalCase = cases.find(item => item.id === 'FESTIVAL')!;
const question = (page: Page) => page.getByRole('textbox', { name: '问题' });
const selector = (page: Page) => page.getByRole('combobox', { name: '测试用例' });

async function offlineStream(page: Page) {
  const requests: Array<Record<string, unknown>> = [];
  const blocked: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseCaseAnswer = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--CASE-GATE-->');
      if (chunks.length !== 2) throw new Error('Expected local SSE with a gate');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          await new Promise<void>(resolve => { release = resolve; });
          try { controller.enqueue(encoder.encode(chunks[1])); controller.close(); } catch {}
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route, ['fixture-model'])) return;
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
    const event = (type: string) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, type })}\n\n`;
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${event('answer.start')}<!--CASE-GATE-->${event('answer.complete')}` });
  });
  return { requests, blocked };
}
async function selectCase(page: Page, title: string) {
  await selector(page).click();
  await page.getByRole('option', { name: title, exact: true }).click();
}
async function checkPopovers(page: Page, expected: string, costScreenshot?: string) {
  const checkpoints = page.getByRole('button', { name: '验收要点', exact: true });
  const cost = page.getByRole('button', { name: '可能产生费用', exact: true });
  const expectedPanel = page.locator('#model-expected');
  const costPanel = page.locator('#model-cost');
  const positions = async () => Promise.all([checkpoints, cost, question(page)].map(locator => locator.boundingBox()));
  const before = await positions();
  expect(before.every(Boolean)).toBe(true);
  await checkpoints.click();
  await expect(expectedPanel).toBeVisible();
  await expect(expectedPanel).toContainText(expected);
  await expect(costPanel).not.toBeVisible();
  expect(await positions()).toEqual(before);
  const withinViewport = async (locator: typeof expectedPanel) => {
    const box = (await locator.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  };
  await withinViewport(expectedPanel);
  await cost.click();
  await expect(expectedPanel).not.toBeVisible();
  await expect(costPanel).toBeVisible();
  await expect(costPanel).toContainText(/费用/);
  expect(await positions()).toEqual(before);
  await withinViewport(costPanel);
  if (costScreenshot) await page.screenshot({ path: costScreenshot, fullPage: true, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(costPanel).not.toBeVisible();
  expect(await positions()).toEqual(before);
  await checkpoints.click();
  await expect(expectedPanel).toBeVisible();
  await page.mouse.click(2, 60);
  await expect(expectedPanel).not.toBeVisible();
  expect(await positions()).toEqual(before);
  await cost.click();
  await expect(costPanel).toBeVisible();
  await page.mouse.click(2, 60);
  await expect(costPanel).not.toBeVisible();
  await checkpoints.click();
  await expect(expectedPanel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(expectedPanel).not.toBeVisible();
  expect(await positions()).toEqual(before);
}

for (const width of [1280, 375]) {
  test(`真实模式测试用例、草稿和生成锁定 ${width}px`, async ({ page }, testInfo) => {
    const network = await offlineStream(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await expect(selector(page)).toContainText('自定义问题');
    expect(await question(page).getAttribute('placeholder')).toBeNull();
    await question(page).fill('我的自定义草稿');
    await selector(page).focus();
    await page.keyboard.press('Enter');
    const list = page.getByRole('listbox');
    await expect(list.getByRole('option')).toHaveCount(cases.length + 1);
    await expect(list.getByRole('option').first()).toHaveText('自定义问题');
    await expect(list.getByRole('option', { selected: true })).toHaveText('自定义问题');
    for (const complexity of ['入门', '进阶', '综合']) {
      await expect(list.getByRole('group', { name: complexity, exact: true }).getByRole('option')).toHaveText(
        cases.filter(item => item.complexity === complexity).map(item => item.title));
    }
    for (const item of cases) await expect(list.getByRole('option', { name: item.title, exact: true })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath(`case-options-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(selector(page)).toBeFocused();
    await expect(selector(page)).toContainText(festivalCase.title);
    await expect(question(page)).toHaveValue(festivalCase.question);
    await page.keyboard.press('Enter');
    await expect(list.getByRole('group', { name: '综合' }).getByRole('option', { selected: true })).toHaveText(festivalCase.title);
    expect(network.requests).toHaveLength(0);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(selector(page)).toContainText(cases[0].title);
    await expect(question(page)).toHaveValue(cases[0].question);
    for (const [index, item] of cases.entries()) {
      if (index) await selectCase(page, item.title);
      await expect(question(page)).toHaveValue(item.question);
      await question(page).fill(`${item.question}\n草稿 ${index + 1}`);
    }
    await selectCase(page, '自定义问题');
    await expect(question(page)).toHaveValue('我的自定义草稿');
    for (const [index, item] of cases.entries()) {
      await selectCase(page, item.title);
      await expect(question(page)).toHaveValue(`${item.question}\n草稿 ${index + 1}`);
    }
    const longest = cases.reduce((a, b) => a.question.length >= b.question.length ? a : b);
    await selectCase(page, longest.title);
    await expect(question(page)).toHaveValue(`${longest.question}\n草稿 ${cases.indexOf(longest) + 1}`);
    await page.getByRole('button', { name: '恢复原文' }).click();
    await expect(question(page)).toHaveValue(longest.question);
    await checkPopovers(page, longest.expected, testInfo.outputPath(`case-cost-${width}.png`));
    await page.getByRole('button', { name: '验收要点', exact: true }).click();
    await expect(page.getByText(longest.expected, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`case-long-${width}.png`), fullPage: true, animations: 'disabled' });
    await question(page).fill(`${longest.question}\n编辑后提交`);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await expect(selector(page)).toBeDisabled();
    await expect(question(page)).toHaveAttribute('readonly', '');
    await expect(question(page)).toHaveValue('');
    await expect(page.getByTestId('model-user-message')).toHaveText(`${longest.question}\n编辑后提交`);
    await expect(page.getByRole('button', { name: '恢复原文' })).toHaveCount(0);
    expect(network.requests).toHaveLength(1);
    expect(network.requests[0]).toEqual({ mode: 'live', protocol: 'cfg', answerId: expect.any(String), question: `${longest.question}\n编辑后提交`, model: 'fixture-model', reasoningEffort: 'high' });
    expect(network.blocked).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`case-running-${width}.png`), fullPage: true, animations: 'disabled' });
    await page.evaluate(() => (window as any).__releaseCaseAnswer());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(selector(page)).toBeEnabled();
    await expect(question(page)).toHaveValue('');
    await checkPopovers(page, longest.expected);
    const answerHeading = page.locator('.model-answer-heading');
    await expect(answerHeading.getByText(longest.title, { exact: true })).toBeVisible();
    const other = cases.find(item => item.id !== longest.id)!;
    await selectCase(page, other.title);
    await expect(question(page)).toHaveValue(`${other.question}\n草稿 ${cases.indexOf(other) + 1}`);
    await expect(answerHeading.getByText(longest.title, { exact: true })).toBeVisible();
    await expect(answerHeading.getByText(other.title, { exact: true })).toHaveCount(0);
    await selectCase(page, longest.title);
    await expect(question(page)).toHaveValue(longest.question);
    await question(page).fill('修改后恢复');
    await page.getByRole('button', { name: '恢复原文' }).click();
    await expect(question(page)).toHaveValue(longest.question);
    await selectCase(page, other.title);
    await expect(question(page)).toHaveValue(`${other.question}\n草稿 ${cases.indexOf(other) + 1}`);
    expect(network.blocked).toEqual([]);
  });
}
