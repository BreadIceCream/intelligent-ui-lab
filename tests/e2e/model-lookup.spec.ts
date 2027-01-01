import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { SourceCompiler } from '../../packages/compiler/src';
import { closeRecord, expandRecord, openModelSource, openRunRecord } from './model-inspector-helpers';
import { respondToSettingsRead } from './settings-read-mock';

// Synthetic local stream: these values are fixtures, not measurements of a provider.
const question = 'PRIVATE_LOOKUP_QUESTION 温度换算';
const prefix = '@@js\nconst [celsius, setCelsius] = useState(20);\n@@end\n' +
  '@@jsx\n<Slider label="摄氏温度" min={0} max={100} value={celsius} onChange={setCelsius} />\n@@end\n';
const suffix = '@@jsx\n<Value value={celsius * 1.8 + 32} unit="°F" />\n@@end\n' +
  '@@md\nPRIVATE_LOOKUP_SOURCE\n@@end\n';
const first = { components: ['Slider'], elapsedMs: 123, usage: { inputTokens: 12, outputTokens: 8 } };
const second = { components: ['Row', 'Text'], elapsedMs: 245, usage: { inputTokens: 20, outputTokens: 10 } };
const third = { components: ['Text', 'Value'], elapsedMs: 70, usage: { inputTokens: 6, outputTokens: 4 } };
// A no-new-information lookup is a valid receipt. The following frame is the answer.
const repeated = { components: ['Text', 'Value'], elapsedMs: 30, usage: { inputTokens: 3, outputTokens: 2 } };
const captions = [
  '第 1 批 · 已查阅 1 个组件',
  '第 2 批 · 已查阅 2 个组件',
  '第 3 批 · 已查阅 2 个组件',
  '第 4 批 · 已查阅 2 个组件',
];
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '摄氏温度' });

test.use({ trace: 'on', acceptDownloads: true });

async function installStream(page: Page, variant: 'complete' | 'missing' | 'legacy' | 'late' | 'waiting') {
  const blocked: string[] = [];
  const requests: string[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__lookupGate = 0;
    (window as any).__releaseLookup = () => { const next = release; release = undefined; next?.(); };
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--LOOKUP-GATE-->');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          for (let i = 0; i < parts.length; i++) {
            controller.enqueue(encoder.encode(parts[i]));
            if (i < parts.length - 1) await new Promise<void>(resolve => {
              release = resolve;
              (window as any).__lookupGate = i + 1;
            });
          }
          controller.close();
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
    requests.push('/api/answer');
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const compiler = new SourceCompiler(body.answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const finished = compiler.finish();
    expect(initial.snapshot).toBeDefined();
    expect(continued.snapshot).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const lookups = variant === 'legacy' || variant === 'late' ? [] : variant === 'missing' ?
      [first, { components: second.components, elapsedMs: second.elapsedMs }] : [first, second, third, repeated];
    const baseParts = [
      [{ type: 'answer.start' }, ...lookups.map(lookup => ({ type: 'model.lookup', ...lookup }))],
      [{ type: 'model.delta', delta: prefix }, { type: 'program.snapshot', program: initial.snapshot }],
      variant === 'late' ? [{ type: 'model.lookup', ...first }] : [
        { type: 'model.delta', delta: suffix }, { type: 'program.snapshot', program: continued.snapshot },
        ...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []),
        { type: 'answer.complete', usage: { inputTokens: 100, outputTokens: 40 } },
      ],
    ];
    const parts = variant === 'complete' ? [
      [{ type: 'answer.start' }, { type: 'model.lookup.start' }],
      [{ type: 'model.lookup', ...first }],
      [{ type: 'model.lookup.start' }],
      [{ type: 'model.lookup', ...second }, { type: 'model.lookup.start' }, { type: 'model.lookup', ...third },
        { type: 'model.lookup.start' }, { type: 'model.lookup', ...repeated }],
      baseParts[1], baseParts[2],
    ] : variant === 'waiting' ? [
      [{ type: 'answer.start' }, { type: 'model.lookup.start' }],
      [{ type: 'model.lookup', ...first }],
      [{ type: 'model.delta', delta: prefix }],
      [{ type: 'program.snapshot', program: initial.snapshot }],
      baseParts[2],
    ] : baseParts;
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8',
      body: parts.map(part => part.map(event).join('')).join('<!--LOOKUP-GATE-->') });
  });
  return { blocked, requests };
}

async function release(page: Page, gate: number) {
  await expect.poll(() => page.evaluate(() => (window as any).__lookupGate)).toBe(gate);
  await page.evaluate(() => (window as any).__releaseLookup());
}

async function start(page: Page) {
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
}

async function download(page: Page, button: string, path: string) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const file = await pending;
  await file.saveAs(path);
  return readFile(path, 'utf8');
}

for (const width of [1280, 375]) {
  test(`查阅前置流、用量与本地回放 ${width}px`, async ({ page }, info) => {
    const network = await installStream(page, 'complete');
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });
    await start(page);
    const activity = page.getByTestId('model-lookup-activity');
    await expect(activity).toContainText('正在查阅组件');
    await expect(preview(page).locator('.model-waiting')).toHaveCount(0);
    await expect(activity.getByRole('button', { name: /已查阅/ })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`lookup-active-${width}.png`), fullPage: true, animations: 'disabled' });
    await release(page, 1);
    const summaryButton = activity.getByRole('button', { name: captions[0], exact: true });
    await expect(summaryButton).toBeVisible();
    await expect(preview(page).locator('.model-waiting')).toContainText('正在生成回答');
    await summaryButton.click();
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'true');
    await expect(activity.getByText('Slider', { exact: true })).toBeVisible();
    await summaryButton.evaluate(el => { (window as any).__lookupSummary = el; });
    await release(page, 2);
    await expect(activity).toContainText('正在查阅组件');
    await expect(activity.getByRole('status')).toHaveText('正在查阅组件');
    await expect(activity.getByRole('button')).toHaveText(captions.slice(0, 1));
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'true');
    await release(page, 3);
    await expect(activity.getByRole('status')).toHaveCount(0);
    await expect(activity.getByRole('button')).toHaveText(captions);
    for (const [index, batch] of [first, second, third, repeated].entries()) {
      const button = activity.getByRole('button', { name: captions[index], exact: true });
      if (index > 0) {
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await button.press('Enter');
      }
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(activity.getByRole('region', { name: captions[index], exact: true }).locator('dd > span')).toHaveText(batch.components);
    }
    await expect(activity.getByText('Text', { exact: true })).toHaveCount(3);
    await expect(activity.getByText('Value', { exact: true })).toHaveCount(2);
    await expect(preview(page).locator('.model-waiting')).toBeVisible();
    await expect(activity).not.toContainText(/token|耗时|诊断|123\s*ms|245\s*ms/i);
    expect(await activity.evaluate(el => !el.closest('[data-testid="model-preview"]'))).toBe(true);
    expect(await page.evaluate(() => {
      const user = document.querySelector('[aria-label="用户消息"]');
      const row = document.querySelector('[data-testid="model-lookup-activity"]');
      const output = document.querySelector('[data-testid="model-preview"]');
      return !!user && !!row && !!output && !!(user.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        !!(row.compareDocumentPosition(output) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
    expect(await summaryButton.evaluate(el => el === (window as any).__lookupSummary)).toBe(true);
    await page.screenshot({ path: info.outputPath(`lookup-expanded-${width}.png`), fullPage: true, animations: 'disabled' });
    let record = await openRunRecord(page);
    const timing = record.locator('.experiment-timing .experiment-facts > div');
    await expect(timing.filter({ hasText: '首段响应' }).locator('dd')).toHaveText('等待响应');
    await expect(timing.filter({ hasText: '界面就绪' }).locator('dd')).toHaveText('等待界面');
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await expect(preview(page)).not.toContainText('Row');
    await expect(preview(page)).not.toContainText('Value');
    await expect(slider(page)).toHaveCount(0);
    await expect(record.getByText('查阅次数', { exact: true }).locator('..').locator('dd')).toHaveText('4 批');
    await page.screenshot({ path: info.outputPath(`lookup-wait-${width}.png`), fullPage: true, animations: 'disabled' });
    await closeRecord(page);
    await release(page, 4);
    await expect(slider(page)).toHaveValue('20');
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'true');
    expect(await summaryButton.evaluate(el => el === (window as any).__lookupSummary)).toBe(true);
    await slider(page).focus();
    await slider(page).press('ArrowRight');
    await expect(slider(page)).toHaveValue('21');
    await slider(page).evaluate(el => { (window as any).__lookupSlider = el; });
    await release(page, 5);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(preview(page).locator('.iui-value')).toHaveText('69.80 °F');
    await expect(slider(page)).toBeFocused();
    expect(await slider(page).evaluate(el => el === (window as any).__lookupSlider)).toBe(true);
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'true');
    await summaryButton.focus();
    await page.keyboard.press('Escape');
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'false');
    await expect(summaryButton).toBeFocused();
    await expect(activity.getByRole('button', { name: captions[1], exact: true })).toHaveAttribute('aria-expanded', 'true');
    await summaryButton.click();
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'true');
    await summaryButton.click();
    await expect(summaryButton).toHaveAttribute('aria-expanded', 'false');
    await openModelSource(page);
    await expect(page.getByTestId('model-raw')).toContainText('PRIVATE_LOOKUP_SOURCE');
    await expect(page.getByTestId('model-raw')).not.toContainText('model.lookup');
    record = await openRunRecord(page);
    const lookupHint = record.getByRole('button', { name: '说明：查阅耗时' });
    await expect(lookupHint).toBeVisible();
    // 字段说明保持正文标签的层级，不能套用检查器的操作按钮样式。
    await expect(lookupHint).toHaveCSS('border-top-width', '0px');
    await expect(record.getByRole('button', { name: '说明：Token 用量' })).toHaveCSS('border-top-width', '0px');
    await expect(record.locator('.experiment-facts > div').filter({ has: page.getByRole('button', { name: '说明：查阅耗时' }) }).locator('dd')).toHaveText('468 ms');
    const usage = record.getByRole('table', { name: '主生成与合计 token 用量' });
    await expect(usage.getByRole('row', { name: /^查阅组件/ }).getByRole('cell')).toHaveText(['41', '24']);
    await expect(usage.getByRole('row', { name: /^主生成/ }).getByRole('cell')).toHaveText(['100', '40']);
    await expect(usage.getByRole('row', { name: /^总量/ }).getByRole('cell')).toHaveText(['141', '64']);
    await expandRecord(page, '运行时序');
    await record.getByRole('combobox', { name: '筛选步骤' }).click();
    await page.getByRole('option', { name: '查阅组件', exact: true }).click();
    const steps = record.getByRole('list', { name: '运行时序' }).locator(':scope > li')
      .filter({ has: page.locator("[data-kind='model.lookup']") });
    await expect(steps).toHaveCount(4);
    await steps.first().locator('summary').click();
    await expect(steps.first()).toContainText('Slider');
    await expect(steps.first()).toContainText('123 ms');
    await steps.nth(1).locator('summary').click();
    await expect(steps.nth(1)).toContainText('Row');
    await expect(steps.nth(1)).toContainText('245 ms');
    await steps.nth(2).locator('summary').click();
    await expect(steps.nth(2)).toContainText('Text、Value');
    await expect(steps.nth(2)).toContainText('70 ms');
    await steps.nth(3).locator('summary').click();
    await expect(steps.nth(3)).toContainText('Text、Value');
    await expect(steps.nth(3)).toContainText('30 ms');
    await page.screenshot({ path: info.outputPath(`lookup-record-${width}.png`), fullPage: true, animations: 'disabled' });
    const summary = await download(page, '导出脱敏摘要', info.outputPath('summary.json'));
    expect(JSON.parse(summary)).toMatchObject({ lookupBatches: [first, second, third, repeated], mainUsage: { inputTokens: 100, outputTokens: 40 }, totalUsage: { inputTokens: 141, outputTokens: 64 } });
    for (const secret of [question, 'PRIVATE_LOOKUP_SOURCE', 'setCelsius']) expect(summary).not.toContain(secret);
    await record.getByRole('button', { name: '导出本地回放' }).click();
    const replayDownload = page.waitForEvent('download');
    await page.getByRole('dialog', { name: '本地回放导出确认' }).getByRole('button', { name: '确认导出' }).click();
    const replayPath = info.outputPath('replay.json');
    await (await replayDownload).saveAs(replayPath);
    const replayText = await readFile(replayPath, 'utf8');
    expect(replayText).toContain('PRIVATE_LOOKUP_SOURCE');
    expect((replayText.match(/model\.lookup/g) ?? [])).toHaveLength(4);
    expect(replayText).not.toContain('model.lookup.start');
    if (width === 375) await closeRecord(page);
    await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles(replayPath);
    const replay = page.getByTestId('experiment-replay');
    await expect(replay).toContainText('回放完成', { timeout: 30000 });
    await expect(page.getByTestId('replay-preview').locator('.iui-value')).toHaveText('69.80 °F');
    const replayActivity = replay.getByTestId('model-lookup-activity');
    await expect(replayActivity.getByRole('button')).toHaveText(captions);
    for (const index of [2, 3]) {
      const button = replayActivity.getByRole('button', { name: captions[index], exact: true });
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await button.click();
      await expect(replayActivity.getByRole('region', { name: captions[index], exact: true }).locator('dd > span'))
        .toHaveText(repeated.components);
    }
    await page.screenshot({ path: info.outputPath(`lookup-replay-${width}.png`), fullPage: true, animations: 'disabled' });
    const exhausted = JSON.parse(replayText);
    const lastLookup = exhausted.steps.map((step: any) => step.message?.type).lastIndexOf('model.lookup');
    expect(lastLookup).toBeGreaterThanOrEqual(0);
    exhausted.steps.splice(lastLookup + 1, 0, structuredClone(exhausted.steps[lastLookup]));
    await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles({
      name: 'lookup-after-no-new.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exhausted)),
    });
    await expect(page.getByTestId('replay-error')).toBeVisible();
    await expect(page.getByTestId('replay-preview').locator('.iui-value')).toHaveText('69.80 °F');
    const invalid = JSON.parse(replayText);
    // Keep the lookup budget open here so this checks the ordering rule independently.
    invalid.steps.splice(lastLookup, 1);
    const firstDelta = invalid.steps.findIndex((step: any) => step.message?.type === 'model.delta');
    expect(firstDelta).toBeGreaterThan(lastLookup - 1);
    const lateLookup = { ...structuredClone(invalid.steps[lastLookup - 1]), atMs: invalid.steps[firstDelta].atMs };
    invalid.steps.splice(firstDelta + 1, 0, lateLookup);
    await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles({
      name: 'late-lookup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalid)),
    });
    await expect(page.getByTestId('replay-error')).toBeVisible();
    await expect(page.getByTestId('replay-preview').locator('.iui-value')).toHaveText('69.80 °F');
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
  });
}

for (const variant of ['missing', 'legacy'] as const) {
  test(`${variant === 'missing' ? '缺失查阅回执不虚构总量' : '无查阅的旧格式记录仍可回放'}`, async ({ page }, info) => {
    const network = await installStream(page, variant);
    await start(page);
    if (variant === 'legacy') {
      await expect(preview(page).locator('.model-waiting')).toBeVisible();
      await expect(page.getByTestId('model-lookup-activity')).toHaveCount(0);
    }
    await release(page, 1);
    await expect(slider(page)).toBeVisible();
    await release(page, 2);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    const record = await openRunRecord(page);
    const table = record.getByRole('table', { name: '主生成与合计 token 用量' });
    await expect(table.getByRole('row', { name: /^主生成/ }).getByRole('cell')).toHaveText(['100', '40']);
    const text = await download(page, '导出脱敏摘要', info.outputPath('summary.json'));
    const summary = JSON.parse(text);
    if (variant === 'missing') {
      await expect(table.getByRole('row', { name: /^查阅组件/ })).toContainText('部分');
      await expect(record).toContainText('总量未确认');
      expect(summary.lookupBatches).toMatchObject([first, { components: second.components, elapsedMs: 245 }]);
      expect(summary.lookupBatches[1].usage).toBeUndefined();
      expect(summary.totalUsage).toBeNull();
    } else {
      await expect(table.getByRole('row', { name: /^查阅组件/ })).toHaveCount(0);
      expect(summary.lookupBatches).toEqual([]);
      await expect(page.getByTestId('model-lookup-activity')).toHaveCount(0);
      await record.getByRole('button', { name: '导出本地回放' }).click();
      const pending = page.waitForEvent('download');
      await page.getByRole('dialog', { name: '本地回放导出确认' }).getByRole('button', { name: '确认导出' }).click();
      const path = info.outputPath('legacy.json');
      await (await pending).saveAs(path);
      expect(await readFile(path, 'utf8')).not.toContain('model.lookup');
      await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles(path);
      await expect(page.getByTestId('experiment-replay')).toContainText('回放完成', { timeout: 30000 });
      await expect(page.getByTestId('replay-preview').locator('.iui-value')).toHaveText('68 °F');
      await expect(page.getByTestId('model-lookup-activity')).toHaveCount(0);
    }
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
  });
}

test('离线模拟没有工具活动行', async ({ page }) => {
  const blocked: string[] = [];
  const requests: string[] = [];
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:4173' && url.pathname === '/api/answer' && request.method() === 'POST') {
      const body = request.postDataJSON();
      expect(body.mode).toBe('mock');
      requests.push(url.pathname);
      const frames = [{ type: 'answer.start' }, { type: 'answer.complete' }].map(message =>
        `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`).join('');
      return route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: frames });
    }
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto('/#model');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(page.getByTestId('model-lookup-activity')).toHaveCount(0);
  expect(requests).toEqual(['/api/answer']);
  expect(blocked).toEqual([]);
});

for (const confirmed of [false, true]) {
  test(`取消查阅时${confirmed ? '保留已确认摘要' : '不伪造完成记录'}`, async ({ page }, info) => {
    const network = await installStream(page, 'complete');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await start(page);
    const activity = page.getByTestId('model-lookup-activity');
    await expect(activity).toContainText('正在查阅组件');
    if (confirmed) {
      await release(page, 1);
      await expect(activity.getByRole('button', { name: captions[0], exact: true })).toBeVisible();
      await release(page, 2);
      await expect(activity).toContainText('正在查阅组件');
    }
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.getByTestId('model-status')).toHaveText('已取消');
    await expect(page.getByText('正在查阅组件', { exact: true })).toHaveCount(0);
    await expect(preview(page).locator('.model-waiting')).toHaveCount(0);
    if (confirmed) await expect(activity.getByRole('button', { name: captions[0], exact: true })).toBeVisible();
    else await expect(activity.getByRole('button', { name: /已查阅/ })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`lookup-cancel-${confirmed ? 'confirmed' : 'pending'}.png`), animations: 'disabled' });
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
  });
}

test('正文开始后的查阅帧被拒绝并保留已提交界面', async ({ page }) => {
  const network = await installStream(page, 'late');
  await start(page);
  await release(page, 1);
  await expect(slider(page)).toHaveValue('20');
  await slider(page).press('ArrowRight');
  await expect(slider(page)).toHaveValue('21');
  await release(page, 2);
  await expect(page.getByTestId('model-status')).toHaveText('已中断');
  await expect(slider(page)).toHaveValue('21');
  await expect(preview(page)).not.toContainText('Row');
  expect(network.requests).toEqual(['/api/answer']);
  expect(network.blocked).toEqual([]);
});

for (const [width, reducedMotion] of [[1280, 'no-preference'], [375, 'reduce']] as const) {
  test(`查阅后等待与收到源码阶段 ${width}px ${reducedMotion}`, async ({ page }, info) => {
    const network = await installStream(page, 'waiting');
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion });
    await start(page);
    await expect(page.getByTestId('model-lookup-activity')).toContainText('正在查阅组件');
    await release(page, 1);
    const waiting = preview(page).locator('.model-waiting');
    await expect(waiting).toContainText('正在生成回答');
    await expect(waiting).not.toContainText(/\d+ 秒/);
    await expect(waiting).toContainText(/· [3-9] 秒/, { timeout: 7000 });
    await expect(page.getByRole('button', { name: '取消', exact: true })).toBeEnabled();
    await release(page, 2);
    await expect(waiting).toContainText('已收到源码，正在准备界面');
    await expect(slider(page)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`waiting-source-${width}.png`), animations: 'disabled' });
    await release(page, 3);
    await expect(slider(page)).toHaveValue('20');
    await expect(waiting).toHaveCount(0);
    await release(page, 4);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
  });
}
