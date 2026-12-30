import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const labCase = (JSON.parse(readFileSync('fixtures/model-lab-cases.json', 'utf8')) as Array<{ id: string; title: string; question: string }>).find(item => item.id === 'LAB')!;

const drafts = {
  温度换算: '我的温度草稿：补充冰点的例子。',
  智能体工作流: '我的工作流草稿：先询问例会改期的具体时间。',
  野餐采购: '我的野餐草稿：按三人安排采购。',
};
const preview = (page: Page) => page.getByTestId('model-preview');
const status = (page: Page) => page.getByTestId('model-status');
const question = (page: Page) => page.getByRole('textbox', { name: '问题', exact: true });
const shortcut = (page: Page, name: string) => page.getByRole('button', { name: `填入${name}示例`, exact: true });
const shortcuts = (page: Page) => page.getByRole('button', { name: /^填入(温度换算|智能体工作流|野餐采购)示例$/ });

async function offlineNetwork(page: Page, scenario: 'agent' | 'temperature') {
  const requests: Array<{ mode?: string; scenario?: string; question?: string }> = [];
  const blocked: string[] = [];
  let submitted = false;
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:4173') {
      if (url.pathname === '/api/answer' && request.method() === 'POST') {
        const body = request.postDataJSON();
        requests.push(body);
        if (submitted && requests.length === 1 && body?.mode === 'mock' && body.scenario === scenario) {
          await route.continue();
          return;
        }
      } else if (!/^\/api(?:\/|$)/.test(url.pathname)) {
        await route.continue();
        return;
      }
    }
    blocked.push(`${request.method()} ${url.href}`);
    await route.abort();
  });
  return {
    requests,
    blocked,
    async send(field: Locator) {
      submitted = true;
      await field.press('Enter');
    },
  };
}

async function source(page: Page, name: '离线模拟' | '真实模式') {
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

async function expectSelectors(page: Page, mode: 'mock' | 'live') {
  const names = ['回答来源', mode === 'mock' ? '模拟场景' : '测试用例', '输出协议'];
  for (const name of names) await expectReachable(page.getByRole('combobox', { name, exact: true }));
}

async function expectReachable(element: Locator) {
  await element.scrollIntoViewIfNeeded();
  await expect(element).toBeInViewport({ ratio: 0.9 });
}

const layouts = [
  { width: 375, height: 568, theme: 'light' },
  { width: 1280, height: 900, theme: 'dark' },
] as const;

for (const { width, height, theme } of layouts) {
  test(`模型实验离线捷径保留草稿并在显式提交时试运行 ${width}px ${theme}`, async ({ page }, testInfo) => {
    const network = await offlineNetwork(page, 'agent');
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#model');

    const field = question(page);
    const scenario = page.getByRole('combobox', { name: '模拟场景' });
    await expect(field).toHaveValue(/\S/);
    await expectSelectors(page, 'mock');
    await expect(shortcuts(page)).toHaveCount(3);
    await expectReachable(shortcut(page, '野餐采购'));
    await expectReachable(page.getByRole('heading', { name: '模型实验', exact: true }));
    await expectReachable(page.getByRole('button', { name: '打开组件目录' }));
    await page.screenshot({ path: testInfo.outputPath(`workspace-examples-${theme}.png`), animations: 'disabled' });

    const filledExamples = new Set<string>();
    for (const [name, draft] of Object.entries(drafts)) {
      await shortcut(page, name).click();
      await expect(scenario).toContainText(name);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(/\S/);
      filledExamples.add(await field.inputValue());
      await field.fill(draft);
    }
    expect(filledExamples.size).toBe(3);
    for (const name of ['温度换算', '野餐采购', '智能体工作流'] as const) {
      await shortcut(page, name).click();
      await expect(scenario).toContainText(name);
      await expect(field).toHaveValue(drafts[name]);
    }

    await source(page, '真实模式');
    await expectSelectors(page, 'live');
    await expect(shortcuts(page)).toHaveCount(0);
    const liveDraft = '我为真实模式单独保留的问题。';
    await field.fill(liveDraft);

    const cost = page.getByRole('button', { name: '可能产生费用', exact: true });
    const explanation = page.getByText('真实模式费用说明', { exact: true });
    const positions = () => Promise.all([field.boundingBox(), cost.boundingBox()]);
    await expectReachable(cost);
    const before = await positions();
    expect(before.every(Boolean)).toBe(true);
    await cost.click();
    await expect(explanation).toBeInViewport();
    expect(await positions()).toEqual(before);
    await page.screenshot({ path: testInfo.outputPath(`workspace-cost-${theme}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(explanation).toBeHidden();
    expect(await positions()).toEqual(before);

    await source(page, '离线模拟');
    await expect(scenario).toContainText('智能体工作流');
    await expect(field).toHaveValue(drafts.智能体工作流);
    await source(page, '真实模式');
    await expect(field).toHaveValue(liveDraft);
    await source(page, '离线模拟');
    await expect(field).toHaveValue(drafts.智能体工作流);
    const message = page.getByTestId('model-user-message');
    await expect(message).toHaveCount(0);
    expect(network.requests).toEqual([]);
    expect(network.blocked).toEqual([]);

    await network.send(field);
    await expect.poll(() => network.requests).toEqual([
      expect.objectContaining({ mode: 'mock', scenario: 'agent', question: drafts.智能体工作流 }),
    ]);
    await expect(message).toHaveText(drafts.智能体工作流);
    await expect(field).toHaveValue('');
    await expect(shortcuts(page)).toHaveCount(0);

    const progress = preview(page).getByRole('progressbar', { name: '改期处理进度' });
    const next = preview(page).getByRole('button', { name: '执行下一步', exact: true });
    await expect(progress).toHaveAttribute('value', '0');
    await expect(status(page)).toHaveText('正在生成');
    await next.click();
    await expect(progress).toHaveAttribute('value', /^[1-9]\d*$/);
    await expect(status(page)).toHaveText('正在生成');
    const advanced = await progress.getAttribute('value');
    await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
    await expect(field).toHaveValue('');
    await page.getByRole('button', { name: '恢复原文' }).click();
    await expect(field).not.toHaveValue('');
    await expect(field).not.toHaveValue(drafts.智能体工作流);
    await expect.poll(() => progress.getAttribute('value')).toBe(advanced);
    await preview(page).getByRole('button', { name: '重置', exact: true }).click();
    await expect(progress).toHaveAttribute('value', '0');

    await expectReachable(message);
    await expectReachable(page.getByRole('button', { name: '提交问题', exact: true }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.blocked).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`workspace-answer-${theme}.png`), animations: 'disabled' });
  });
}

for (const [width, height, scale] of [[320, 600, 100], [375, 812, 100], [1000, 750, 150]] as const) {
  test(`长示例的发送和费用说明在首屏可见 ${width}px ${scale}%`, async ({ page }) => {
    const network = await offlineNetwork(page, 'temperature');
    await page.setViewportSize({ width, height });
    await page.goto('/#model');
    if (scale > 100) await page.addStyleTag({ content: `html { font-size: ${scale}% !important; }` });
    const selectors = page.getByRole('combobox');
    await expect(selectors).toHaveCount(3);
    const boxes = await selectors.evaluateAll(nodes => nodes.map(node => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right };
    }));
    expect(boxes[0].right).toBeLessThanOrEqual(boxes[1].left + 1);
    expect(boxes[1].right).toBeLessThanOrEqual(boxes[2].left + 1);
    await source(page, '真实模式');
    await expect(question(page)).toHaveValue('');
    await page.getByRole('combobox', { name: '测试用例' }).click();
    await page.getByRole('option', { name: labCase.title, exact: true }).click();
    await expect(question(page)).toHaveValue(labCase.question);
    const submit = page.getByRole('button', { name: '提交问题', exact: true });
    const cost = page.getByRole('button', { name: '可能产生费用', exact: true });
    await expect(submit).toBeInViewport({ ratio: 0.99 });
    await expect(cost).toBeInViewport({ ratio: 0.99 });
    await cost.click();
    await expect(page.getByText('真实模式费用说明', { exact: true })).toBeVisible();
    expect(await submit.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await question(page).focus();
    await expect(page.getByText('真实模式费用说明', { exact: true })).toBeHidden();
    expect(network.requests).toEqual([]);
    expect(network.blocked).toEqual([]);
  });
}

test('窄屏运行记录限制键盘焦点，关闭时回到入口并保留已操作值', async ({ page }, testInfo) => {
  const network = await offlineNetwork(page, 'temperature');
  await page.setViewportSize({ width: 375, height: 650 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/#model');
  const field = question(page);
  await field.fill('请展示温度换算。');
  await network.send(field);
  const slider = preview(page).getByRole('slider', { name: '摄氏温度' });
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('21');
  await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });

  const open = page.getByRole('button', { name: '打开运行记录', exact: true });
  await page.getByRole('button', { name: '打开组件目录' }).click();
  await expect(page.getByRole('button', { name: '切换深色主题' })).toBeVisible();
  await page.getByRole('button', { name: '收起组件目录' }).click();
  await expect(page.locator('.runtime-bar').getByRole('button', { name: '打开运行记录' })).toBeVisible();
  await expect(page.getByRole('button', { name: '打开组件目录' })).toBeVisible();
  await expect(page.getByRole('button', { name: '提交问题', exact: true })).toBeVisible();
  await open.click();
  const dialog = page.getByRole('dialog', { name: '回答检查器', exact: true });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.getByRole('region', { name: '运行记录', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '关闭运行记录', exact: true })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('workspace-inspector-mobile.png'), animations: 'disabled' });

  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  const tabSteps = await dialog.getByRole('button').count() + 1;
  for (let step = 0; step < tabSteps; step++) {
    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await expect(slider).toHaveValue('21');
  expect(network.requests).toHaveLength(1);
  expect(network.blocked).toEqual([]);
});
