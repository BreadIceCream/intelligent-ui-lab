import { expect, test, type Locator, type Page } from '@playwright/test';

type Settings = {
  models: string[]; hasApiKey: boolean; canImport: boolean; repairEnabled: boolean;
  repairMaxRequests?: number; repairMaxTargets?: number; maxOutputTokens?: number;
  timeoutMs?: number; repairMaxOutputTokens?: number; repairTimeoutMs?: number;
  repairModel?: string; repairReasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
};

// 所有 API 都在浏览器进程内替身；不会读取或写入用户设置。
async function mockNetwork(page: Page, initial: Settings) {
  let settings = { ...initial, models: [...initial.models] };
  const settingsCalls: any[] = [], answers: any[] = [], blocked: string[] = [];
  let failTest = false;
  let saveFailure: { error: string; field?: string; index?: number } | undefined;
  let answerFailure: string | undefined;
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
          await route.fulfill({ status: failTest ? 401 : 200, json: failTest ? { field: 'apiKey', error: '密钥验证失败，请检查 API 密钥。' } : { ok: true } });
        } catch { /* 关闭或修改输入时，浏览器可以取消旧请求。 */ }
        finally { settledTests.push(body.model); }
        return;
      }
      if (body.action === 'save') {
        if (saveFailure) {
          const failure = saveFailure;
          saveFailure = undefined;
          return route.fulfill({ status: 400, json: failure });
        }
        const { apiKey, ...value } = body.value;
        settings = { ...value, canImport: settings.canImport, hasApiKey: apiKey === undefined ? settings.hasApiKey : !!apiKey };
      }
      if (!['read', 'save', 'import'].includes(body.action)) return route.abort();
      return route.fulfill({ json: settings });
    }
    if (url.pathname === '/api/answer' && req.method() === 'POST') {
      const body = req.postDataJSON();
      answers.push(body);
      const terminal = answerFailure ? { type: 'answer.error', message: answerFailure } : { type: 'answer.complete' };
      answerFailure = undefined;
      const messages = [{ type: 'answer.start' }, terminal];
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
    failNextSave: (failure: { error: string; field?: string; index?: number }) => { saveFailure = failure; },
    failNextAnswer: (message: string) => { answerFailure = message; },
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
  if (label === '模型') {
    await page.getByRole('dialog', { name: '选择模型和推理强度' }).getByRole('button', { name: '选择模型', exact: true }).click();
  }
  const scope = label === '模型' ? page.getByRole('dialog', { name: '选择模型', exact: true }) : page;
  await scope.getByRole('option', { name: option, exact: true }).click();
  if (label === '模型') await page.keyboard.press('Escape');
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

test('最新连接草稿可先测试再保存，直接覆盖原密钥并保留修复参数', async ({ page }, info) => {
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
  await expect(dialog).toContainText('密钥验证失败，请检查 API 密钥。');
  await dialog.getByRole('switch', { name: '启用自动修复' }).check();
  await dialog.getByRole('radiogroup', { name: '修复模型 ID' }).getByRole('radio', { name: 'model-beta', exact: true }).check();
  await expect(dialog.getByRole('button', { name: /移除密钥|撤销移除/ })).toHaveCount(0);
  await dialog.getByLabel('API 根地址').fill('https://provider.example/v2/');
  await dialog.getByLabel('API 密钥').fill('synthetic-latest');
  await dialog.getByRole('button', { name: '测试连通' }).first().click();
  const draft = { baseURL: 'https://provider.example/v2', apiKey: 'synthetic-latest' };
  await expect.poll(() => network.settingsCalls.filter(call => call.action === 'test').length).toBe(3);
  expect(network.settingsCalls.filter(call => call.action === 'test').at(-1)).toEqual({ action: 'test', model: 'model-alpha', ...draft });
  expect(network.settingsCalls.some(call => call.action === 'save')).toBe(false);
  await page.screenshot({ path: info.outputPath('settings.png') });
  await dialog.getByRole('button', { name: '保存设置' }).click();
  await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(1);
  expect(network.settingsCalls.find(call => call.action === 'save').value).toMatchObject({ ...draft, repairEnabled: true, repairModel: 'model-beta' });
  expect(network.settingsCalls.find(call => call.action === 'save').value.models).toEqual(['model-alpha', 'model-beta', 'model-gamma']);
  expect(network.settingsCalls.find(call => call.action === 'save').value.maxOutputTokens).toBeUndefined();
  await expect(dialog).toBeHidden();
  await openSettings(page);
  await expect(dialog.getByRole('textbox', { name: '模型 ID 3' })).toHaveValue('model-gamma');
  await expect(dialog.getByLabel('最大输出 Token', { exact: true })).toHaveValue('');
  await expect(dialog.getByRole('switch', { name: '启用自动修复' })).toBeChecked();
  await expect(dialog.getByLabel('API 密钥')).toHaveValue('');
  await expect(dialog.getByLabel('API 密钥')).toHaveAttribute('placeholder', '••••••••');
  await expect(dialog.getByLabel('API 根地址')).toHaveValue(draft.baseURL);
  await expect(dialog.getByRole('button', { name: '移除密钥' })).toHaveCount(0);
  expect(network.blocked).toEqual([]);
});

test('服务端保存错误定位非空模型，旧服务错误提示检查版本', async ({ page }) => {
  const network = await mockNetwork(page, configured);
  await page.goto('/');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  const first = dialog.getByRole('textbox', { name: '模型 ID 1' });
  const blank = dialog.getByRole('textbox', { name: '模型 ID 2' });
  await blank.clear();
  await dialog.getByRole('button', { name: '添加模型' }).click();
  const second = dialog.getByRole('textbox', { name: '模型 ID 3' });
  await second.fill('provider/model-draft');
  const save = dialog.getByRole('button', { name: '保存设置' });

  network.failNextSave({ error: '旧服务错误' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText(/版本/);
  await expect(first).toHaveValue('model-alpha');
  await expect(blank).toHaveValue('');
  await expect(second).toHaveValue('provider/model-draft');

  network.failNextSave({ error: '模型 ID 已在列表中，请删除或修改这一行。', field: 'models', index: 1 });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('模型 ID 已在列表中，请删除或修改这一行。');
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute('aria-invalid', 'true');
  await expect(first).toHaveValue('model-alpha');
  await expect(blank).toHaveValue('');
  await expect(second).toHaveValue('provider/model-draft');
  expect(network.settingsCalls.filter(call => call.action === 'save').at(-1).value.models).toEqual(['model-alpha', 'provider/model-draft']);

  await second.fill('provider/model-corrected');
  await save.click();
  await expect(dialog).toBeHidden();
  expect(network.settingsCalls.filter(call => call.action === 'save').at(-1).value.models).toEqual(['model-alpha', 'provider/model-corrected']);
  expect(network.blocked).toEqual([]);
});

const limitFields = [
  { label: '请求超时', key: 'timeoutMs', initial: '12000', placeholder: '不设总时限', terms: [/留空/, /查阅/, /正文/, /修复/] },
  { label: '最大输出 Token', key: 'maxOutputTokens', initial: '600', placeholder: '模型默认', terms: [/每/, /请求/, /模型/] },
  { label: '修复超时', key: 'repairTimeoutMs', initial: '9000', placeholder: '不单独限时', terms: [/留空/, /修复/] },
  { label: '修复最大输出 Token', key: 'repairMaxOutputTokens', initial: '300', placeholder: '模型默认', terms: [/每/, /修复/, /模型/] },
  { label: '最多修复请求', key: 'repairMaxRequests', initial: '2', placeholder: '默认 1 次', terms: [/留空/, /1\s*次/] },
  { label: '每批修复目标', key: 'repairMaxTargets', initial: '2', placeholder: '默认 3 个', terms: [/每批/, /3\s*个/] },
] as const;

async function inspectLimitTip(page: Page, label: string, terms: readonly RegExp[], method: 'hover' | 'focus' | 'tap') {
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  const input = dialog.getByLabel(label, { exact: true });
  const trigger = dialog.getByRole('button', { name: `说明：${label}`, exact: true });
  await trigger.scrollIntoViewIfNeeded();
  const body = dialog.locator('.settings-body');
  const height = await body.evaluate(el => el.scrollHeight);
  const value = await input.inputValue();
  if (method === 'hover') await trigger.hover();
  else if (method === 'tap') await trigger.tap();
  else await trigger.focus();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  for (const term of terms) await expect(tooltip).toContainText(term);
  await expect(tooltip).toBeInViewport({ ratio: 1 });
  const [tip, target, panel] = await Promise.all([tooltip.boundingBox(), trigger.boundingBox(), dialog.boundingBox()]);
  expect(tip && target && panel).toBeTruthy();
  const t = tip!, a = target!, d = panel!;
  expect(t.x).toBeGreaterThanOrEqual(d.x - 1);
  expect(t.x + t.width).toBeLessThanOrEqual(d.x + d.width + 1);
  expect(t.y + t.height <= a.y || t.y >= a.y + a.height || t.x + t.width <= a.x || t.x >= a.x + a.width).toBe(true);
  expect(await body.evaluate(el => el.scrollHeight)).toBe(height);
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(input).toHaveValue(value);
  if (method === 'focus') await expect(trigger).toBeFocused();
}

test('设置限制说明支持悬停和键盘，清空后各项独立保存', async ({ page }, info) => {
  const network = await mockNetwork(page, { ...configured, repairEnabled: true, repairModel: 'model-beta',
    timeoutMs: 12000, maxOutputTokens: 600, repairTimeoutMs: 9000, repairMaxOutputTokens: 300,
    repairMaxRequests: 2, repairMaxTargets: 2 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  for (const field of limitFields) await expect(dialog.getByLabel(field.label, { exact: true })).toHaveValue(field.initial);
  await inspectLimitTip(page, limitFields[0].label, limitFields[0].terms, 'hover');
  await page.mouse.move(1, 1);
  for (const field of limitFields) await inspectLimitTip(page, field.label, field.terms, 'focus');
  const requestTip = dialog.getByRole('button', { name: '说明：最多修复请求' });
  await requestTip.focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.screenshot({ path: info.outputPath('limit-tip-desktop.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  for (const field of limitFields) await dialog.getByLabel(field.label, { exact: true }).clear();
  await dialog.getByRole('button', { name: '保存设置' }).click();
  await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(1);
  const cleared = network.settingsCalls.filter(call => call.action === 'save')[0].value;
  for (const field of limitFields) expect(cleared[field.key]).toBeUndefined();
  expect(cleared).toMatchObject({ repairEnabled: true, repairModel: 'model-beta' });
  await openSettings(page);
  for (const field of limitFields) {
    const input = dialog.getByLabel(field.label, { exact: true });
    await expect(input).toHaveValue('');
    await expect(input).toHaveAttribute('placeholder', field.placeholder);
  }
  await dialog.getByLabel('请求超时', { exact: true }).fill('18000');
  await dialog.getByLabel('修复最大输出 Token', { exact: true }).fill('450');
  await dialog.getByRole('button', { name: '保存设置' }).click();
  await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(2);
  const independent = network.settingsCalls.filter(call => call.action === 'save')[1].value;
  expect(independent).toMatchObject({ timeoutMs: 18000, repairMaxOutputTokens: 450 });
  for (const key of ['maxOutputTokens', 'repairTimeoutMs', 'repairMaxRequests', 'repairMaxTargets']) expect(independent[key]).toBeUndefined();
  expect(network.answers).toEqual([]);
  expect(network.blocked).toEqual([]);
});

test.describe('窄屏设置限制说明', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('暗色触摸与 Escape 保持设置和输入', async ({ page }, info) => {
    const network = await mockNetwork(page, { ...configured, repairEnabled: true, repairModel: 'model-beta' });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await openSettings(page);
    for (const field of limitFields) await inspectLimitTip(page, field.label, field.terms, 'tap');
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    await dialog.getByRole('button', { name: '说明：最多修复请求' }).tap();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.screenshot({ path: info.outputPath('limit-tip-dark-375.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(network.answers).toEqual([]);
    expect(network.blocked).toEqual([]);
  });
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

for (const width of [1280, 375]) {
  test(`切换回答来源时标题与输入框不移位 ${width}px`, async ({ page }) => {
    await mockNetwork(page, reasoningSettings);
    await page.setViewportSize({ width, height: 780 });
    await page.goto('/');
    const starters = page.getByRole('group', { name: '离线示例' });
    const positions = () => page.locator('.model-welcome, .model-composer')
      .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
    await expect(starters).toBeVisible();
    const initial = await positions();
    expect(initial).toHaveLength(2);
    await select(page, '回答来源', '真实模式');
    await expect(starters).toBeHidden();
    expect(await positions()).toEqual(initial);
    await select(page, '回答来源', '离线模拟');
    await expect(starters).toBeVisible();
    expect(await positions()).toEqual(initial);
  });
}

test('切入模型列表的首帧及过渡中途没有横向溢出', async ({ page }) => {
  await mockNetwork(page, reasoningSettings);
  await page.goto('/');
  await select(page, '回答来源', '真实模式');
  await page.getByRole('combobox', { name: '模型', exact: true }).click();
  const panel = page.locator('.model-picker-panel');
  await panel.getByRole('button', { name: '选择模型', exact: true }).click();
  await expect(panel.getByRole('listbox')).toBeVisible();
  const overflow = await panel.evaluate(node => {
    const animation = node.querySelector('.model-picker-view')!.getAnimations()[0];
    if (!animation) return [node.scrollWidth - node.clientWidth];
    animation.pause();
    const duration = Number(animation.effect!.getTiming().duration);
    return [0, 0.25, 0.5, 0.75, 1].map(progress => {
      animation.currentTime = duration * progress;
      return node.scrollWidth - node.clientWidth;
    });
  });
  expect(Math.max(...overflow)).toBe(0);
});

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
    await expect(dialog.getByLabel('请求超时', { exact: true })).toBeEditable();
    await dialog.getByLabel('请求超时', { exact: true }).fill('8000');
    await dialog.getByRole('switch', { name: '启用自动修复' }).check();
    await dialog.getByRole('radiogroup', { name: '修复模型 ID' }).getByRole('radio', { name: 'model-beta', exact: true }).check();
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
    await dialog.getByLabel('请求超时', { exact: true }).fill('9000');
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

const longModelId = 'unverified-model-with-a-long-descriptive-identifier-for-layout-check';
const reasoningSettings: Settings = {
  ...configured, models: ['gpt-6-luna', 'gpt-5.1', longModelId], repairEnabled: true,
  repairModel: 'gpt-5.1', repairReasoningEffort: 'low',
};

const effortLabels = ['低 · low', '中 · medium', '高 · high', '超高 · xhigh', '最高 · max'];

async function openRepairEffort(dialog: Locator) {
  const trigger = dialog.getByRole('combobox', { name: '修复推理强度', exact: true });
  await trigger.click();
  const list = dialog.getByRole('listbox', { name: '修复推理强度', exact: true });
  await expect(list).toBeVisible();
  await expect(list.getByRole('option')).toHaveText(effortLabels);
  return { trigger, list };
}
async function setRepairEffort(dialog: Locator, label: string) {
  const { trigger, list } = await openRepairEffort(dialog);
  await list.getByRole('option', { name: label, exact: true }).click();
  await expect(trigger).toContainText(label);
  await expect(list).toBeHidden();
}
async function openModels(panel: Locator, page: Page) {
  const button = panel.getByRole('button', { name: '选择模型', exact: true });
  await button.click();
  const listPanel = page.getByRole('dialog', { name: '选择模型', exact: true });
  await expect(listPanel).toBeVisible();
  return { button, listPanel, models: listPanel.getByRole('listbox', { name: '模型', exact: true }) };
}

for (const [width, height, theme] of [[1280, 900, 'light'], [375, 812, 'dark']] as const) {
  test(`主模型双层面板与滑杆独立提交 ${width}px ${theme}`, async ({ page }, info) => {
    const network = await mockNetwork(page, reasoningSettings);
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await select(page, '回答来源', '真实模式');
    const question = page.getByRole('textbox', { name: '问题', exact: true });
    const send = async (text: string) => {
      const previous = network.answers.length;
      await question.fill(text);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await expect.poll(() => network.answers.length).toBe(previous + 1);
      await expect(page.getByTestId('model-status')).toHaveText('已完成');
      return network.answers.at(-1);
    };
    const trigger = page.getByRole('combobox', { name: '模型', exact: true });
    const panel = page.getByRole('dialog', { name: '选择模型和推理强度' });
    const slider = panel.getByRole('slider', { name: '推理强度', exact: true });
    const modelButton = panel.getByRole('button', { name: '选择模型', exact: true });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await expect(slider).toHaveAttribute('type', 'range');
    await expect(slider).toHaveAttribute('min', '1');
    await expect(slider).toHaveAttribute('max', '5');
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    await expect(panel.getByRole('button')).toHaveCount(1);
    await expect(modelButton.locator('strong')).toHaveText(/高|high/i);
    await expect(modelButton.locator(':scope > span')).toContainText('GPT-6 Luna');
    const top = (await modelButton.locator('strong').boundingBox())!;
    const bottom = (await modelButton.locator(':scope > span').boundingBox())!;
    expect(top.y + top.height).toBeLessThanOrEqual(bottom.y + 1);
    await expect(panel.getByRole('listbox', { name: '模型' })).toHaveCount(0);
    await expect(panel.getByRole('radio')).toHaveCount(0);
    await expect(trigger).toContainText(/高|high/i);
    const bounds = await panel.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height + 1);
    const anchor = (await trigger.boundingBox())!;
    const aboveGap = anchor.y - (bounds!.y + bounds!.height);
    const belowGap = bounds!.y - (anchor.y + anchor.height);
    expect(aboveGap >= 0 && aboveGap <= 12 || belowGap >= 0 && belowGap <= 12).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: info.outputPath(`model-default-${width}.png`), animations: 'disabled' });
    await page.mouse.move(0, 0);
    const idleBackground = await modelButton.evaluate(el => getComputedStyle(el).backgroundColor);
    await modelButton.locator('strong').hover();
    const topBackground = await modelButton.evaluate(el => getComputedStyle(el).backgroundColor);
    await modelButton.locator(':scope > span').hover();
    const bottomBackground = await modelButton.evaluate(el => getComputedStyle(el).backgroundColor);
    expect(topBackground).toBe(bottomBackground);
    expect(topBackground).not.toBe(idleBackground);
    await page.screenshot({ path: info.outputPath(`model-hover-${width}.png`), animations: 'disabled' });
    await modelButton.locator('strong').click();
    const initialList = page.getByRole('dialog', { name: '选择模型', exact: true });
    await expect(initialList).toBeVisible();
    await expect(initialList.getByRole('button', { name: '使用模型默认强度' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(modelButton).toBeFocused();
    await modelButton.locator(':scope > span').click();
    await expect(initialList).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modelButton).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    const first = await send('默认强度');
    expect(first).toMatchObject({ mode: 'live', model: 'gpt-6-luna', question: '默认强度' });
    expect(first).toHaveProperty('reasoningEffort', 'high');
    expect(first).not.toHaveProperty('repairReasoningEffort');

    await trigger.click();
    // 初始高档与请求一致，点按中点仍保持第三档。
    await slider.click();
    await expect(slider).toHaveValue('3');
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    await slider.focus();
    await page.keyboard.press('End');
    await expect(slider).toHaveValue('5');
    await expect(slider).toHaveAttribute('aria-valuetext', '最高 · max');
    await page.screenshot({ path: info.outputPath(`model-highest-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Home');
    await expect(slider).toHaveValue('1');
    await expect(slider).toHaveAttribute('aria-valuetext', '低 · low');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', '中 · medium');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', '超高 · xhigh');
    await page.keyboard.press('End');
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 8, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(slider).toHaveValue('1');
    await slider.focus();
    await page.keyboard.press('End');
    await expect(slider).toHaveAttribute('aria-valuetext', '最高 · max');
    await page.keyboard.press('Escape');
    const max = await send('最高强度');
    expect(max).toMatchObject({ mode: 'live', model: 'gpt-6-luna', reasoningEffort: 'max' });
    expect(max).not.toHaveProperty('repairReasoningEffort');
    await expect(page.getByTestId('model-reasoning')).toContainText(/最高|max/i);

    await trigger.click();
    const { button, listPanel, models } = await openModels(panel, page);
    await expect(listPanel.getByRole('button', { name: '使用模型默认强度', exact: true })).toHaveCount(0);
    await expect(models.getByRole('option')).toHaveCount(reasoningSettings.models.length);
    for (const [index, id] of reasoningSettings.models.entries()) {
      await expect(models.getByRole('option').nth(index)).toHaveAccessibleName(id);
    }
    await expect(models.getByRole('option', { name: longModelId, exact: true })).toBeVisible();
    await expect(models.getByRole('option', { name: 'gpt-6-luna', exact: true })).toHaveAttribute('aria-selected', 'true');
    const listBounds = (await listPanel.boundingBox())!;
    expect(listBounds.x).toBeGreaterThanOrEqual(0);
    expect(listBounds.x + listBounds.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: info.outputPath(`model-list-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(listPanel).toBeHidden();
    await expect(panel).toBeVisible();
    await expect(button).toBeFocused();
    await button.click();
    await expect(listPanel).toBeVisible();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(listPanel).toBeHidden();
    await expect(panel).toBeVisible();
    await expect(button).toBeFocused();
    await expect(trigger).toHaveAccessibleDescription(/gpt-5\.1/);
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    await slider.focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    await page.keyboard.press('Escape');
    const high = await send('另一模型高强度');
    expect(high).toMatchObject({ mode: 'live', model: 'gpt-5.1', reasoningEffort: 'high' });
    expect(high).not.toHaveProperty('repairReasoningEffort');

    await trigger.click();
    const again = await openModels(panel, page);
    await again.models.getByRole('option', { name: 'gpt-6-luna', exact: true }).click();
    await expect(slider).toHaveAttribute('aria-valuetext', '最高 · max');
    const retainedList = await openModels(panel, page);
    await expect(retainedList.listPanel.getByRole('button', { name: '使用模型默认强度' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(modelButton).toBeFocused();
    await page.keyboard.press('Escape');
    const retained = await send('切回原模型');
    expect(retained).toMatchObject({ mode: 'live', model: 'gpt-6-luna', reasoningEffort: 'max' });
    await expect(page.getByTestId('model-reasoning')).toContainText(/最高|max/i);
    await select(page, '回答来源', '离线模拟');
    const offline = await send('离线不带模型参数');
    expect(offline).toMatchObject({ mode: 'mock', question: '离线不带模型参数' });
    expect(offline).not.toHaveProperty('model');
    expect(offline).not.toHaveProperty('reasoningEffort');
    expect(offline).not.toHaveProperty('repairReasoningEffort');
    expect(network.settingsCalls.filter(call => call.action === 'save')).toHaveLength(0);
    expect(network.blocked).toEqual([]);
  });

  test(`修复模型单选与独立强度下拉保存 ${width}px ${theme}`, async ({ page }, info) => {
    const network = await mockNetwork(page, reasoningSettings);
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '模型设置' });
    const model = dialog.getByRole('radiogroup', { name: '修复模型 ID', exact: true });
    const effort = dialog.getByRole('combobox', { name: '修复推理强度', exact: true });
    const modelOption = (name: string) => model.getByRole('radio', { name, exact: true });
    const enabled = dialog.getByRole('switch', { name: '启用自动修复' });
    await expect(enabled).toBeChecked();
    await expect(model).toBeVisible();
    await expect(effort).toContainText('低 · low');
    await expect(modelOption('gpt-5.1')).toBeChecked();
    await expect(model.getByRole('radio')).toHaveCount(reasoningSettings.models.length);
    for (const id of reasoningSettings.models) await expect(modelOption(id)).toBeVisible();
    await modelOption('gpt-6-luna').focus();
    await page.keyboard.press('Space');
    await expect(modelOption('gpt-6-luna')).toBeChecked();
    await expect(effort).toContainText('高 · high');
    const { list } = await openRepairEffort(dialog);
    await page.screenshot({ path: info.outputPath(`repair-dropdown-${width}.png`), animations: 'disabled' });
    await list.getByRole('option', { name: '最高 · max', exact: true }).click();
    await expect(effort).toContainText('最高 · max');
    await enabled.uncheck();
    await enabled.check();
    await expect(modelOption('gpt-6-luna')).toBeChecked();
    await expect(effort).toContainText('最高 · max');
    await model.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`repair-model-${width}.png`), animations: 'disabled' });
    await effort.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`repair-effort-${width}.png`), animations: 'disabled' });
    await dialog.getByRole('button', { name: '保存设置' }).click();
    await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(1);
    const saved = network.settingsCalls.filter(call => call.action === 'save')[0].value;
    expect(saved).toMatchObject({ repairEnabled: true, repairModel: 'gpt-6-luna', repairReasoningEffort: 'max' });
    expect(saved).not.toHaveProperty('apiKey');
    await expect(dialog).toBeHidden();
    await openSettings(page);
    await expect(modelOption('gpt-6-luna')).toBeChecked();
    await expect(effort).toContainText('最高 · max');
    await effort.focus();
    await page.keyboard.press('Enter');
    const keyboardList = dialog.getByRole('listbox', { name: '修复推理强度', exact: true });
    await expect(keyboardList).toBeVisible();
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(effort).toContainText('低 · low');
    await expect(effort).toBeFocused();
    await dialog.getByRole('button', { name: '保存设置' }).click();
    await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(2);
    const afterReset = network.settingsCalls.filter(call => call.action === 'save')[1].value;
    expect(afterReset).toMatchObject({ repairEnabled: true, repairModel: 'gpt-6-luna' });
    expect(afterReset).toHaveProperty('repairReasoningEffort', 'low');
    await expect(dialog).toBeHidden();
    await openSettings(page);
    await modelOption('gpt-5.1').check();
    await expect(effort).toContainText('高 · high');
    await setRepairEffort(dialog, '高 · high');
    await dialog.getByRole('button', { name: '移除模型 2', exact: true }).click();
    await expect(modelOption('gpt-5.1')).toHaveCount(0);
    await expect(modelOption('gpt-6-luna')).toBeChecked();
    await expect(effort).toContainText('高 · high');
    await dialog.getByRole('button', { name: '保存设置' }).click();
    await expect.poll(() => network.settingsCalls.filter(call => call.action === 'save').length).toBe(3);
    const afterRemoval = network.settingsCalls.filter(call => call.action === 'save')[2].value;
    expect(afterRemoval.models).toEqual(['gpt-6-luna', longModelId]);
    expect(afterRemoval.models).toContain(afterRemoval.repairModel);
    expect(afterRemoval).toHaveProperty('repairReasoningEffort', 'high');
    expect(afterRemoval).not.toHaveProperty('apiKey');
    expect(network.blocked).toEqual([]);
  });
}

test('未登记型号同样提供五档，旧设置不触发保存', async ({ page }) => {
  const legacy: Settings = { ...configured, models: ['unverified-model'], repairEnabled: true };
  const network = await mockNetwork(page, legacy);
  await page.goto('/');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  await expect(dialog.getByRole('radiogroup', { name: '修复模型 ID' }).getByRole('radio', { name: 'unverified-model', exact: true })).toBeChecked();
  const { trigger, list } = await openRepairEffort(dialog);
  await expect(trigger).toContainText('高 · high');
  await expect(list).not.toContainText(/未核实|档位.*上游.*决定/);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(trigger).toBeFocused();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  expect(network.settingsCalls.filter(call => call.action === 'save')).toHaveLength(0);
  await select(page, '回答来源', '真实模式');
  await page.getByRole('combobox', { name: '模型', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '选择模型和推理强度' });
  await expect(panel.getByRole('slider', { name: '推理强度' })).toHaveAttribute('aria-valuetext', '高 · high');
  await expect(panel).not.toContainText(/未核实|档位.*上游.*决定/);
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: '问题' }).fill('未确认型号');
  await page.getByRole('button', { name: '提交问题' }).click();
  await expect.poll(() => network.answers.length).toBe(1);
  expect(network.answers[0]).toMatchObject({ mode: 'live', model: 'unverified-model' });
  expect(network.answers[0]).toHaveProperty('reasoningEffort', 'high');
  expect(network.blocked).toEqual([]);
});

test('无登记模型时不能保存启用的修复配置', async ({ page }) => {
  const network = await mockNetwork(page, empty);
  await page.goto('/');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: '模型设置' });
  await dialog.getByRole('switch', { name: '启用自动修复' }).check();
  const models = dialog.getByRole('radiogroup', { name: '修复模型 ID' });
  await expect(models).toBeVisible();
  await expect(models.getByRole('radio')).toHaveCount(0);
  await expect(models).toContainText('请先在上方添加有效的模型 ID');
  await expect(dialog.getByRole('combobox', { name: '修复推理强度' })).toBeDisabled();
  const save = dialog.getByRole('button', { name: '保存设置' });
  if (await save.isEnabled()) await save.click();
  await expect(dialog).toBeVisible();
  expect(network.settingsCalls.filter(call => call.action === 'save')).toHaveLength(0);
  expect(network.blocked).toEqual([]);
});

test('上游拒绝所选强度时提示错误，不降档或额外重试', async ({ page }) => {
  const network = await mockNetwork(page, reasoningSettings);
  network.failNextAnswer('该模型不支持所选推理强度，请选择其他档位。');
  await page.goto('/');
  await select(page, '回答来源', '真实模式');
  await page.getByRole('combobox', { name: '模型', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '选择模型和推理强度' });
  const slider = panel.getByRole('slider', { name: '推理强度' });
  await slider.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: '问题' }).fill('检查上游拒绝');
  await page.getByRole('button', { name: '提交问题' }).click();
  await expect(page.getByTestId('model-status')).toHaveText('生成失败');
  await expect(page.getByTestId('model-error')).toContainText('该模型不支持所选推理强度');
  expect(network.answers).toHaveLength(1);
  expect(network.answers[0]).toMatchObject({ model: 'gpt-6-luna', reasoningEffort: 'max' });
  expect(network.blocked).toEqual([]);
});

test.describe('触屏强度滑杆', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('默认中点触摸即选择，拖动到最高并提交', async ({ page }) => {
    const network = await mockNetwork(page, reasoningSettings);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await select(page, '回答来源', '真实模式');
    await page.getByRole('combobox', { name: '模型', exact: true }).tap();
    const panel = page.getByRole('dialog', { name: '选择模型和推理强度' });
    const slider = panel.getByRole('slider', { name: '推理强度' });
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    const box = (await slider.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(box.x + box.width / 2, y);
    await expect(slider).toHaveValue('3');
    await expect(slider).toHaveAttribute('aria-valuetext', '高 · high');
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y }] });
      for (const fraction of [0.6, 0.7, 0.8, 0.9, 0.98]) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width * fraction, y }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await cdp.detach(); }
    await expect(slider).toHaveValue('5');
    await expect(slider).toHaveAttribute('aria-valuetext', '最高 · max');
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: '问题' }).fill('触屏调节');
    await page.getByRole('button', { name: '提交问题' }).tap();
    await expect.poll(() => network.answers.length).toBe(1);
    expect(network.answers[0]).toMatchObject({ mode: 'live', model: 'gpt-6-luna', reasoningEffort: 'max' });
    expect(network.blocked).toEqual([]);
  });
});
for (const [width, reducedMotion] of [[1280, 'no-preference'], [375, 'reduce']] as const) {
  test(`模型选择器紧凑且可连续切换 ${width}px ${reducedMotion}`, async ({ page }, info) => {
    const network = await mockNetwork(page, reasoningSettings);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion });
    await page.goto('/');
    await select(page, '回答来源', '真实模式');
    const trigger = page.getByRole('combobox', { name: '模型', exact: true });
    const panel = page.getByRole('dialog', { name: '选择模型和推理强度' });
    for (let i = 0; i < 3; i++) {
      await trigger.click();
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      expect(box.width).toBeLessThan(300);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      const { listPanel, models } = await openModels(panel, page);
      await models.getByRole('option', { name: i % 2 ? 'gpt-6-luna' : 'gpt-5.1', exact: true }).click();
      await expect(listPanel).toBeHidden();
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    await trigger.click();
    await expect(panel.getByRole('slider', { name: '推理强度' })).toBeEnabled();
    const transition = await panel.evaluate(node => getComputedStyle(node).transitionProperty);
    if (reducedMotion === 'reduce') {
      expect(transition).toBe('none');
      expect(await panel.evaluate(node => node.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBe(0);
    } else {
      expect(transition).toContain('opacity');
      expect(transition).toContain('display');
      expect(transition).toContain('overlay');
    }
    await page.screenshot({ path: info.outputPath(`compact-model-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: '问题' }).fill('连续切换后提交');
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect.poll(() => network.answers.length).toBe(1);
    expect(network.answers[0]).toMatchObject({ model: 'gpt-5.1', reasoningEffort: 'high' });
    expect(network.blocked).toEqual([]);
  });
}
