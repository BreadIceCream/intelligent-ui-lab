import { expect, test, type Page } from '@playwright/test';

type Settings = {
  models: string[]; hasApiKey: boolean; canImport: boolean; repairEnabled: boolean;
  repairMaxRequests?: number; repairMaxTargets?: number; maxOutputTokens?: number;
};

// 所有 API 都在浏览器进程内替身；不会读取或写入用户设置。
async function mockNetwork(page: Page, initial: Settings) {
  let settings = { ...initial, models: [...initial.models] };
  const settingsCalls: any[] = [], answers: any[] = [], blocked: string[] = [];
  let failTest = false;
  let gate: Promise<void> | null = null;
  let release: (() => void) | undefined;
  const modelGates = new Map<string, { promise: Promise<void>; release: () => void }>();
  const settledTests: string[] = [];
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://127.0.0.1:4173') {
      blocked.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/api/settings' && req.method() === 'POST') {
      const body = req.postDataJSON();
      settingsCalls.push(body);
      if (body.action === 'test') {
        const modelGate = modelGates.get(body.model);
        if (modelGate) await modelGate.promise;
        if (gate) await gate;
        try {
          await route.fulfill({ status: failTest ? 400 : 200, json: failTest ? { error: '模拟连接失败' } : { ok: true } });
        } catch { /* 关闭或修改输入时，浏览器可以取消旧请求。 */ }
        finally { settledTests.push(body.model); }
        return;
      }
      if (body.action === 'save') {
        const { apiKey, ...value } = body.value;
        settings = { ...value, canImport: settings.canImport, hasApiKey: apiKey === null ? false : settings.hasApiKey };
      }
      if (!['read', 'save', 'import'].includes(body.action)) return route.abort();
      return route.fulfill({ json: settings });
    }
    if (url.pathname === '/api/answer' && req.method() === 'POST') {
      const body = req.postDataJSON();
      answers.push(body);
      const messages = [{ type: 'answer.start' }, { type: 'answer.complete' }];
      const stream = messages.map(message => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`).join('');
      return route.fulfill({ contentType: 'text/event-stream; charset=utf-8', body: stream });
    }
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method())) {
      blocked.push(`${req.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  return {
    settingsCalls, answers, blocked, settledTests, failTest: () => { failTest = true; },
    holdTest: () => { gate = new Promise<void>(resolve => { release = resolve; }); },
    releaseTest: () => { release?.(); gate = null; release = undefined; },
    holdModel: (model: string) => {
      let releaseModel!: () => void;
      const promise = new Promise<void>(resolve => { releaseModel = resolve; });
      modelGates.set(model, { promise, release: releaseModel });
    },
    releaseModel: (model: string) => { modelGates.get(model)?.release(); modelGates.delete(model); },
  };
}

const configured: Settings = { models: ['model-alpha', 'model-beta'], hasApiKey: true, canImport: true, repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: 3, maxOutputTokens: 600 };
const empty: Settings = { models: [], hasApiKey: false, canImport: false, repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: 3 };

async function select(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function openSettings(page: Page) {
  const open = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
}

test('默认离线可直接发送，七个场景有独立草稿，真实自定义为空', async ({ page }, info) => {
  const network = await mockNetwork(page, empty);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const question = page.getByRole('textbox', { name: '问题', exact: true });
  await expect(page.getByRole('heading', { name: '模型实验' })).toBeVisible();
  await expect(question).not.toHaveValue('');
  const names = ['温度换算', '智能体工作流', '野餐采购', '纯文字', '拒答', '中途断流', '局部错误'];
  const prompts: string[] = [];
  for (const name of names) {
    await select(page, '模拟场景', name);
    const prompt = await question.inputValue();
    expect(prompt.trim(), name).not.toBe('');
    prompts.push(prompt);
  }
  expect(new Set(prompts).size).toBe(names.length);
  expect(network.answers).toHaveLength(0);
  await select(page, '模拟场景', '温度换算');
  await question.fill('温度草稿');
  await select(page, '模拟场景', '野餐采购');
  await select(page, '模拟场景', '温度换算');
  await expect(question).toHaveValue('温度草稿');
  await select(page, '回答来源', '真实模式');
  await expect(question).toHaveValue('');
  await question.focus();
  await page.keyboard.press('Tab');
  await expect(question).toHaveValue('');
  await select(page, '回答来源', '离线模拟');
  await expect(question).toHaveValue('温度草稿');
  await page.getByRole('button', { name: '提交问题' }).click();
  await expect.poll(() => network.answers.length).toBe(1);
  expect(network.answers[0]).toMatchObject({ mode: 'mock', scenario: 'temperature', question: '温度草稿' });
  expect(network.blocked).toEqual([]);
  await page.screenshot({ path: info.outputPath('offline.png') });
});

test('设置保存、测试失败、移除密钥和修复参数均由显式操作触发', async ({ page }, info) => {
  const network = await mockNetwork(page, configured);
  await page.goto('/');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  await expect(dialog).toBeVisible();
  const required = dialog.locator('.settings-required-key');
  await expect(required).toContainText('真实模式必填');
  await expect(required.locator('.settings-required-mark svg')).toBeVisible();
  await expect(dialog.locator('.settings-required-label .settings-required-mark svg')).toHaveCount(2);
  await expect(dialog.getByLabel('API 密钥')).toHaveValue('');
  await expect(dialog.getByLabel('API 密钥')).toHaveAttribute('type', 'password');
  await dialog.getByRole('textbox', { name: '模型 ID 1' }).fill('model-alpha');
  await dialog.getByRole('button', { name: '添加模型' }).click();
  await dialog.getByRole('textbox', { name: '模型 ID 3' }).fill('model-gamma');
  await dialog.getByLabel('最大输出 Token', { exact: true }).clear();
  await dialog.getByRole('button', { name: '测试连通' }).first().click();
  await expect.poll(() => network.settingsCalls.filter(call => call.action === 'test').length).toBe(1);
  expect(network.settingsCalls.find(call => call.action === 'test')).toMatchObject({ model: 'model-alpha' });
  await expect(dialog.getByRole('status')).toContainText('连接成功');
  network.failTest();
  await dialog.getByRole('button', { name: '测试连通' }).first().click();
  await expect(dialog).toContainText('模拟连接失败');
  await dialog.getByRole('switch', { name: '启用自动修复' }).check();
  await dialog.getByLabel('修复模型 ID').fill('model-beta');
  await dialog.getByRole('button', { name: '移除密钥' }).click();
  await page.screenshot({ path: info.outputPath('settings.png') });
  await dialog.getByRole('button', { name: '保存设置' }).click();
  await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(1);
  expect(network.settingsCalls.find(call => call.action === 'save').value).toMatchObject({ apiKey: null, repairEnabled: true, repairModel: 'model-beta' });
  expect(network.settingsCalls.find(call => call.action === 'save').value.models).toEqual(['model-alpha', 'model-beta', 'model-gamma']);
  expect(network.settingsCalls.find(call => call.action === 'save').value.maxOutputTokens).toBeUndefined();
  await expect(dialog).toBeHidden();
  await openSettings(page);
  await expect(dialog.getByRole('textbox', { name: '模型 ID 3' })).toHaveValue('model-gamma');
  await expect(dialog.getByLabel('最大输出 Token', { exact: true })).toHaveValue('');
  await expect(dialog.getByRole('switch', { name: '启用自动修复' })).toBeChecked();
  await expect(dialog.getByRole('button', { name: '移除密钥' })).toHaveCount(0);
  expect(network.blocked).toEqual([]);
});

test.describe('触屏工作区', () => {
test.use({ hasTouch: true, isMobile: true });
test('真实模式选择模型只发送选中模型，触屏设置可用并可 Escape 返回', async ({ page }, info) => {
  const network = await mockNetwork(page, configured);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await select(page, '回答来源', '真实模式');
  const question = page.getByRole('textbox', { name: '问题', exact: true });
  for (const model of configured.models) {
    await select(page, '模型', model);
    await question.fill(`请比较 ${model}`);
    await page.getByRole('button', { name: '提交问题' }).tap();
    await expect.poll(() => network.answers.length).toBe(configured.models.indexOf(model) + 1);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.answers.at(-1)).toMatchObject({ mode: 'live', model, question: `请比较 ${model}` });
  }
  await page.getByRole('button', { name: '打开组件目录', exact: true }).tap();
  await page.getByRole('button', { name: '设置', exact: true }).tap();
  const opener = page.getByRole('button', { name: '设置', exact: true });
  await expect(page.getByRole('dialog', { name: '模型设置' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('mobile-settings.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '模型设置' })).toBeHidden();
  await expect(opener).toBeFocused();
  expect(network.blocked).toEqual([]);
});
});

for (const width of [1280, 375]) {
  test(`共享目录开合、品牌与固定设置入口 ${width}px`, async ({ page }, info) => {
    const network = await mockNetwork(page, empty);
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/');
    const open = page.getByRole('button', { name: '打开组件目录', exact: true });
    await expect(open).toBeVisible();
    await expect(page).toHaveTitle('Intelligent UI Lab');
    await expect(page.getByText('Intelligent UI Lab', { exact: true })).toBeHidden();
    await open.click();
    const navigation = page.getByRole('navigation', { name: '组件目录' });
    await expect(navigation).toBeVisible();
    const directory = page.locator('#component-directory');
    await expect(directory.getByText('Intelligent UI Lab', { exact: true })).toBeVisible();
    if (width === 375) {
      const bounds = await directory.boundingBox();
      expect(bounds).not.toBeNull();
      expect(Math.abs(bounds!.y)).toBeLessThanOrEqual(1);
    }
    await expect(page.getByRole('link', { name: '返回组件库' })).toHaveCount(0);
    const settings = page.getByRole('button', { name: '设置', exact: true });
    await expect(settings).toBeInViewport();
    const before = await settings.boundingBox();
    const scroll = await navigation.evaluate(element => {
      element.scrollTop = element.scrollHeight;
      const css = getComputedStyle(element);
      return { top: element.scrollTop, hidden: css.scrollbarWidth === 'none' || getComputedStyle(element, '::-webkit-scrollbar').display === 'none' };
    });
    expect(scroll.top).toBeGreaterThan(0);
    expect(scroll.hidden).toBe(true);
    const after = await settings.boundingBox();
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(Math.abs(before!.y - after!.y)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('directory.png') });
    const afterNavigation = async () => {
      if (width === 375) {
        await expect(directory).toBeHidden();
        await open.click();
      }
      await expect(navigation).toBeVisible();
    };
    await navigation.getByRole('link', { name: '流式回放', exact: true }).click();
    await expect(page).toHaveURL(/#stream$/);
    await afterNavigation();
    await expect(directory.getByText('Intelligent UI Lab', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '返回组件库' })).toHaveCount(0);
    await navigation.getByRole('link', { name: '实验评估', exact: true }).click();
    await expect(page).toHaveURL(/#lab$/);
    await afterNavigation();
    await navigation.getByRole('button', { name: '食谱配方', exact: true }).click();
    await expect(page).toHaveURL(/#components$/);
    await afterNavigation();
    await page.getByRole('button', { name: '收起组件目录', exact: true }).click();
    await expect(open).toBeVisible();
    await expect(directory).toBeHidden();
    await expect(page.getByText('Intelligent UI Lab', { exact: true })).toBeHidden();
    await expect(page.getByRole('link', { name: '返回组件库' })).toHaveCount(0);
    await page.evaluate(() => { location.hash = '#lab'; });
    await expect(page).toHaveURL(/#lab$/);
    await expect(directory).toBeHidden();
    await expect(open).toBeVisible();
    await open.click();
    await navigation.getByRole('link', { name: '模型实验', exact: true }).click();
    await expect(page).toHaveURL(/#model$/);
    await afterNavigation();
    await page.goto('/#components');
    await page.reload();
    await expect(open).toBeVisible();
    await expect(directory).toBeHidden();
    await expect(page.getByText('Intelligent UI Lab', { exact: true })).toBeHidden();
    expect(network.answers).toHaveLength(0);
    expect(network.blocked).toEqual([]);
  });
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`目录快速反向开合与动态偏好 ${motion}`, async ({ page }) => {
    await mockNetwork(page, empty);
    await page.emulateMedia({ reducedMotion: motion });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/#components');
    const toggle = page.locator('button[aria-controls="component-directory"]');
    const directory = page.locator('#component-directory');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await toggle.click();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(directory).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(directory).toBeHidden();
    await expect(directory).toHaveAttribute('inert', '');
    if (motion === 'reduce') {
      const durations = await directory.evaluate(element => getComputedStyle(element).transitionDuration);
      expect(durations.split(',').every(value => parseFloat(value) === 0)).toBe(true);
    }
  });
}

for (const [width, height] of [[1041, 787], [375, 812]]) {
  test(`工作区稳定画面 ${width}px`, async ({ page }, info) => {
    await mockNetwork(page, empty);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '模型实验', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('model-collapsed.png'), animations: 'disabled' });
    await page.getByRole('button', { name: '打开组件目录', exact: true }).click();
    const navigation = page.getByRole('navigation', { name: '组件目录' });
    await expect(navigation).toBeVisible();
    await expect(page.locator('#component-directory').getByText('Intelligent UI Lab', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('model-expanded.png'), animations: 'disabled' });
    await navigation.getByRole('button', { name: '食谱配方', exact: true }).click();
    await expect(page).toHaveURL(/#components$/);
    await expect(page.getByTestId('tree-preview').getByRole('heading', { name: '松饼食谱' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('components.png'), animations: 'disabled' });
  });
}

for (const [width, height] of [[1440, 980], [375, 812], [320, 600]]) {
  test(`设置弹窗展开修复时位置稳定、正文独立滚动 ${width}×${height}`, async ({ page }, info) => {
    await mockNetwork(page, configured);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    const title = dialog.getByRole('heading', { name: '模型设置' });
    const footer = dialog.locator('.settings-footer');
    const body = dialog.locator('.settings-body');
    const repair = dialog.getByRole('switch', { name: '启用自动修复' });
    const measure = async () => {
      const [outer, header, actions] = await Promise.all([dialog.boundingBox(), title.boundingBox(), footer.boundingBox()]);
      expect(outer).not.toBeNull(); expect(header).not.toBeNull(); expect(actions).not.toBeNull();
      return { outer: outer!, header: header!, actions: actions! };
    };
    const initial = await measure();
    await repair.check();
    const expanded = await measure();
    for (const region of ['outer', 'header', 'actions'] as const) {
      expect(Math.abs(expanded[region].y - initial[region].y), `${region} top`).toBeLessThanOrEqual(1);
      expect(Math.abs(expanded[region].height - initial[region].height), `${region} height`).toBeLessThanOrEqual(1);
    }
    const scrolling = await body.evaluate(element => {
      element.scrollTop = element.scrollHeight;
      return { top: element.scrollTop, scrollHeight: element.scrollHeight, height: element.clientHeight };
    });
    expect(scrolling.scrollHeight).toBeGreaterThan(scrolling.height);
    expect(scrolling.top).toBeGreaterThan(0);
    await expect(title).toBeInViewport();
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: '保存设置', exact: true })).toBeInViewport();
    await expect(dialog.getByLabel('修复超时', { exact: true })).toBeInViewport();
    await page.screenshot({ path: info.outputPath('repair-expanded.png'), animations: 'disabled' });
    await repair.uncheck();
    const restored = await measure();
    for (const region of ['outer', 'header', 'actions'] as const) {
      expect(Math.abs(restored[region].y - initial[region].y), `${region} restored top`).toBeLessThanOrEqual(1);
      expect(Math.abs(restored[region].height - initial[region].height), `${region} restored height`).toBeLessThanOrEqual(1);
    }
    await expect(dialog.getByLabel('修复超时', { exact: true })).toHaveCount(0);
  });
}

for (const [width, height] of [[1280, 900], [375, 812]]) {
  test(`目录按钮动画全程固定 ${width}px`, async ({ page }, info) => {
    await mockNetwork(page, empty);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '模型实验', exact: true })).toBeVisible();
    const toggle = page.locator('button[aria-controls="component-directory"]');
    const baseline = await toggle.boundingBox();
    expect(baseline).not.toBeNull();
    const expected = [baseline!.x, baseline!.y, baseline!.width, baseline!.height];
    for (const expanded of [true, false]) {
      await page.evaluate(() => {
        const samples: number[][] = [];
        const started = performance.now();
        const sample = () => {
          const box = document.querySelector('button[aria-controls="component-directory"]')!.getBoundingClientRect();
          samples.push([box.x, box.y, box.width, box.height]);
          if (performance.now() - started < 500) requestAnimationFrame(sample);
        };
        (window as any).__toggleFrames = samples;
        requestAnimationFrame(sample);
      });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
      await page.waitForTimeout(550);
      const frames = await page.evaluate(() => (window as any).__toggleFrames as number[][]);
      expect(frames.length).toBeGreaterThan(2);
      for (const frame of frames) for (let index = 0; index < expected.length; index++) {
        expect(Math.abs(frame[index] - expected[index]), `expanded=${expanded}, coordinate=${index}`).toBeLessThanOrEqual(1);
      }
      await page.screenshot({ path: info.outputPath(`toggle-${expanded ? 'open' : 'closed'}.png`), animations: 'disabled' });
    }
  });

  test(`连通状态不改变按钮与模型行几何 ${width}px`, async ({ page }, info) => {
    const network = await mockNetwork(page, configured);
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    const rows = dialog.locator('.settings-model-row');
    const first = rows.first().getByRole('button', { name: '测试连通', exact: true });
    const measure = async () => {
      const [button, row, next] = await Promise.all([first.boundingBox(), rows.first().boundingBox(), rows.nth(1).boundingBox()]);
      expect(button).not.toBeNull(); expect(row).not.toBeNull(); expect(next).not.toBeNull();
      return [button!.x, button!.y, button!.width, button!.height, row!.height, next!.y];
    };
    const initial = await measure();
    for (const outcome of ['success', 'error'] as const) {
      if (outcome === 'error') network.failTest();
      network.holdTest();
      await first.click();
      await expect(first).toHaveAttribute('data-state', 'pending');
      const pending = await measure();
      await page.screenshot({ path: info.outputPath(`connection-${outcome}-pending.png`), animations: 'disabled' });
      network.releaseTest();
      await expect(first).toHaveAttribute('data-state', outcome);
      await expect(first).toHaveAccessibleName('测试连通');
      const settled = await measure();
      for (const [phase, actual] of [['pending', pending], [outcome, settled]] as const) {
        for (let index = 0; index < initial.length; index++) {
          expect(Math.abs(actual[index] - initial[index]), `${phase}, coordinate=${index}`).toBeLessThanOrEqual(1);
        }
      }
      await page.screenshot({ path: info.outputPath(`connection-${outcome}.png`), animations: 'disabled' });
    }
  });
}

test('独立连通：一行等待时仍可编辑并并行测试其他模型', async ({ page }, info) => {
  const network = await mockNetwork(page, configured);
  network.holdModel('model-alpha');
  network.holdModel('model-beta');
  try {
    await page.goto('/');
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    const rows = dialog.locator('.settings-model-row');
    const first = rows.nth(0).getByRole('button', { name: '测试连通', exact: true });
    const second = rows.nth(1).getByRole('button', { name: '测试连通', exact: true });
    await first.click();
    await expect(first).toHaveAttribute('data-state', 'pending');
    await expect(first).toBeDisabled();
    await expect(dialog.getByLabel('请求超时')).toBeEditable();
    await dialog.getByLabel('请求超时').fill('8000');
    await dialog.getByRole('switch', { name: '启用自动修复' }).check();
    await dialog.getByLabel('修复模型 ID').fill('model-beta');
    await expect(second).toBeEnabled();
    await second.click();
    await expect(second).toHaveAttribute('data-state', 'pending');
    expect(network.settingsCalls.filter(call => call.action === 'test').map(call => call.model)).toEqual(['model-alpha', 'model-beta']);
    await page.screenshot({ path: info.outputPath('independent-pending.png'), animations: 'disabled' });
    network.releaseModel('model-beta');
    await expect(second).toHaveAttribute('data-state', 'success');
    await expect(first).toHaveAttribute('data-state', 'pending');
    network.releaseModel('model-alpha');
    await expect(first).toHaveAttribute('data-state', 'success');
    expect(network.blocked).toEqual([]);
  } finally {
    network.releaseModel('model-alpha');
    network.releaseModel('model-beta');
  }
});

test('独立连通：修改模型或密钥后旧结果失效', async ({ page }) => {
  const network = await mockNetwork(page, configured);
  network.holdModel('model-alpha');
  try {
    await page.goto('/');
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    const first = dialog.locator('.settings-model-row').first().getByRole('button', { name: '测试连通', exact: true });
    const model = dialog.getByRole('textbox', { name: '模型 ID 1' });
    await first.click();
    await expect(first).toHaveAttribute('data-state', 'pending');
    await model.fill('model-altered');
    network.releaseModel('model-alpha');
    await expect.poll(() => network.settledTests).toContain('model-alpha');
    await expect(first).not.toHaveAttribute('data-state', /success|error/);
    network.holdModel('model-altered');
    await first.click();
    await expect(first).toHaveAttribute('data-state', 'pending');
    // 本次输入是合成测试字符串，所有设置请求均在浏览器内被替身处理。
    await dialog.getByLabel('API 密钥').fill('synthetic-test-value');
    network.releaseModel('model-altered');
    await expect.poll(() => network.settledTests).toContain('model-altered');
    await expect(first).not.toHaveAttribute('data-state', /success|error/);
    expect(network.blocked).toEqual([]);
  } finally {
    network.releaseModel('model-alpha');
    network.releaseModel('model-altered');
  }
});

test('独立连通：等待期间可以保存其他设置', async ({ page }) => {
  const network = await mockNetwork(page, configured);
  network.holdModel('model-alpha');
  try {
    await page.goto('/');
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    await dialog.locator('.settings-model-row').first().getByRole('button', { name: '测试连通', exact: true }).click();
    await expect(dialog.locator('.settings-model-row').first().getByRole('button', { name: '测试连通' })).toHaveAttribute('data-state', 'pending');
    await dialog.getByLabel('请求超时').fill('9000');
    await dialog.getByRole('button', { name: '保存设置' }).click();
    await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(1);
    expect(network.settingsCalls.find(call => call.action === 'save').value.timeoutMs).toBe(9000);
    await expect(dialog).toBeHidden();
    expect(network.blocked).toEqual([]);
  } finally { network.releaseModel('model-alpha'); }
});

for (const [width, height] of [[1280, 900], [375, 812]]) {
  test(`场景分组、跨组键盘与协议顺序 ${width}px`, async ({ page }, info) => {
    const network = await mockNetwork(page, configured);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const scenario = page.getByRole('combobox', { name: '模拟场景', exact: true });
    await scenario.click();
    const menu = page.getByRole('listbox', { name: '模拟场景' });
    const normal = menu.getByRole('group', { name: '正常示例' });
    const errors = menu.getByRole('group', { name: '异常处理' });
    await expect(normal.getByRole('option')).toHaveText(['温度换算', '智能体工作流', '野餐采购', '纯文字']);
    await expect(errors.getByRole('option')).toHaveText(['拒答', '中途断流', '局部错误']);
    const rect = await menu.boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.y).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(width);
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(height);
    if (width === 375) {
      const options = menu.getByRole('option');
      await expect(options).toHaveCount(7);
      for (let index = 0; index < 7; index++) {
        const option = await options.nth(index).boundingBox();
        expect(option, `option ${index + 1}`).not.toBeNull();
        expect(option!.height, `option ${index + 1} touch height`).toBeGreaterThanOrEqual(44);
        expect(option!.y, `option ${index + 1} top`).toBeGreaterThanOrEqual(rect!.y);
        expect(option!.y + option!.height, `option ${index + 1} bottom`).toBeLessThanOrEqual(rect!.y + rect!.height);
      }
    }
    await page.screenshot({ path: info.outputPath('scenario-groups.png'), animations: 'disabled' });
    await scenario.focus();
    await page.keyboard.press('Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await expect(scenario).toHaveAttribute('aria-activedescendant', (await normal.getByRole('option', { name: '纯文字' }).getAttribute('id'))!);
    await page.keyboard.press('ArrowDown');
    await expect(scenario).toHaveAttribute('aria-activedescendant', (await errors.getByRole('option', { name: '拒答' }).getAttribute('id'))!);
    await page.keyboard.press('ArrowUp');
    await expect(scenario).toHaveAttribute('aria-activedescendant', (await normal.getByRole('option', { name: '纯文字' }).getAttribute('id'))!);
    await page.keyboard.press('Escape');

    for (const mode of ['离线模拟', '真实模式']) {
      if (mode === '真实模式') await select(page, '回答来源', mode);
      const protocol = page.getByRole('combobox', { name: '输出协议', exact: true });
      await expect(protocol).toContainText('C · Custom Tools + CFG');
      await protocol.click();
      const protocolMenu = page.getByRole('listbox', { name: '输出协议' });
      const protocolBounds = await protocolMenu.boundingBox();
      expect(protocolBounds).not.toBeNull();
      expect(protocolBounds!.x).toBeGreaterThanOrEqual(0);
      expect(protocolBounds!.y).toBeGreaterThanOrEqual(0);
      expect(protocolBounds!.x + protocolBounds!.width).toBeLessThanOrEqual(width);
      expect(protocolBounds!.y + protocolBounds!.height).toBeLessThanOrEqual(height);
      const options = protocolMenu.getByRole('option');
      await expect(options).toHaveText(['A · 现有 Markdown', 'B · Structured Outputs', 'C · Custom Tools + CFG']);
      await page.keyboard.press('Escape');
      const question = page.getByRole('textbox', { name: '问题', exact: true });
      await question.fill(`分组测试 ${mode}`);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await expect.poll(() => network.answers.length).toBe(mode === '离线模拟' ? 1 : 2);
      await expect(page.getByTestId('model-status')).toHaveText('已完成');
      expect(network.answers.at(-1)).toMatchObject({ mode: mode === '离线模拟' ? 'mock' : 'live', protocol: 'cfg' });
    }
    expect(network.blocked).toEqual([]);
  });
}
