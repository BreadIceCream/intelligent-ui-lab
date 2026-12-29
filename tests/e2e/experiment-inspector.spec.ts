import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { SourceCompiler } from '../../packages/compiler/src';

const question = 'PRIVATE_QUESTION_MARKER 展示温度换算';
const block = (kind: 'md' | 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const bad = 'const fahrenheit = celsius * 1.8 + ;';
const fixed = 'const fahrenheit = celsius === 100 ? 1 / 0 : celsius * 1.8 + 32;';
const prefix = [
  block('md', 'PRIVATE_SOURCE_MARKER 温度换算'),
  block('js', 'const [celsius, setCelsius] = useState(20);'),
  block('jsx', '<Slider label="摄氏温度" min={0} max={100} value={celsius} onChange={setCelsius} />'),
  block('js', bad),
  block('jsx', '<Value value={fahrenheit} unit="°F" />'),
].join('');
const suffix = block('md', '后续内容');
const original = prefix + suffix;
const effective = original.replace(bad, fixed);
const start = original.indexOf(bad);
const before = original.slice(0, start);
const repair = { method: 'model' as const, code: 'model.replace', start, end: start + bad.length, replacement: fixed,
  line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '摄氏温度' });

test.use({ trace: 'on', acceptDownloads: true });

async function installStream(page: Page) {
  const requests: string[] = [];
  const blocked: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseExperiment = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--EXPERIMENT-GATE-->');
      if (parts.length !== 2) throw new Error('Expected two local stream segments');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(parts[0]));
          await new Promise<void>(resolve => { release = resolve; });
          controller.enqueue(encoder.encode(parts[1]));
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
    const request = route.request().postDataJSON() as { answerId: string; mode: string; protocol: string; question: string };
    requests.push(new URL(route.request().url()).pathname);
    expect(request).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const compiler = new SourceCompiler(request.answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const repaired = compiler.replace(effective, true);
    expect(initial.snapshot).toBeDefined();
    expect(initial.diagnostics?.length).toBeGreaterThan(0);
    expect(continued.snapshot).toBeDefined();
    expect(repaired.snapshot).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: request.answerId, ...message })}\n\n`;
    const first = [
      { type: 'answer.start' }, { type: 'model.delta', delta: prefix },
      ...initial.diagnostics!.map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: initial.snapshot },
      { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0, model: 'private-repair-model' },
    ].map(event).join('');
    const last = [
      { type: 'model.delta', delta: suffix },
      ...(continued.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: continued.snapshot },
      { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 1234, inputTokens: 120, outputTokens: 25 },
      { type: 'repair.records', version: repaired.snapshot!.version, repairs: [repair] },
      { type: 'program.snapshot', program: repaired.snapshot },
      { type: 'answer.complete', usage: { inputTokens: 123, outputTokens: 45 }, repairWaitMs: 0 },
    ].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${first}<!--EXPERIMENT-GATE-->${last}` });
  });
  return { requests, blocked };
}

for (const width of [1280, 375]) {
  test(`运行记录导出与隔离回放 ${width}px`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined }));
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect(slider(page)).toHaveValue('20');
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await slider(page).focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('30');
    await page.evaluate(() => (window as any).__releaseExperiment());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(preview(page).locator('.iui-value')).toHaveText('86 °F');
    await expect(slider(page)).toBeFocused();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('35');
    await expect(preview(page).locator('.iui-value')).toHaveText('95 °F');
    await page.keyboard.press('End');
    await expect(page.getByTestId('model-interaction-error')).toBeVisible();
    await expect(slider(page)).toHaveValue('35');
    await expect(preview(page).locator('.iui-value')).toHaveText('95 °F');
    await slider(page).evaluate(el => { (window as any).__experimentSlider = el; });
    await page.getByRole('button', { name: '打开模型响应' }).click();
    await page.getByRole('button', { name: '运行记录', exact: true }).click();
    const record = page.getByRole('region', { name: '运行记录' });
    await expect(record).toBeVisible();
    await expect(record.getByText('记录信息', { exact: true })).toHaveCount(0);
    await expect(record.getByText('下载位置由浏览器设置决定。')).toBeVisible();
    const overview = record.locator('.experiment-overview');
    await expect(overview.locator('.experiment-token-total')).toHaveText('313');
    await overview.screenshot({ path: testInfo.outputPath(`overview-${width}.png`), animations: 'disabled' });
    await expect(overview.locator('details, select')).toHaveCount(0);
    await expect(overview.locator(':scope > *')).toHaveCount(3);
    for (const field of ['界面更新', '界面版本', '状态版本', '首段响应', '界面就绪', '总耗时', '修复耗时', '额外等待', '外观恢复']) {
      await expect(overview.getByText(field, { exact: true })).toBeVisible();
    }
    await expect(overview.locator('.experiment-counts').getByText('模型修复', { exact: true })).toBeVisible();
    const timings = overview.locator('.experiment-timing .experiment-facts > div');
    await expect(timings.filter({ hasText: '修复耗时' }).locator('dd')).toHaveText('1,234 ms');
    await expect(timings.filter({ hasText: '额外等待' }).locator('dd')).toHaveText('0 ms');
    const waitHelp = overview.getByRole('button', { name: '说明：额外等待' });
    const tooltip = record.getByRole('tooltip');
    if (width === 1280) await waitHelp.hover();
    else await waitHelp.click();
    await expect(tooltip).toContainText('主生成结束后');
    const timingHint = (await tooltip.boundingBox())!;
    const value = (await timings.filter({ hasText: '额外等待' }).locator('dd').boundingBox())!;
    expect(timingHint.y + timingHint.height <= value.y || timingHint.y >= value.y + value.height).toBe(true);
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await expect(record).toBeVisible();
    await expect(overview.locator('.experiment-timing-track')).toHaveCount(0);
    const readyHelp = overview.getByRole('button', { name: '说明：界面就绪' });
    await readyHelp.focus();
    await expect(tooltip).toContainText('%');
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    const readyHint = (await tooltip.boundingBox())!;
    const ready = (await timings.filter({ hasText: '界面就绪' }).locator('dd').boundingBox())!;
    expect(readyHint.y + readyHint.height <= ready.y || readyHint.y >= ready.y + ready.height).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`readiness-hint-${width}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    const tokenHelp = overview.getByRole('button', { name: '说明：Token 用量' });
    await tokenHelp.focus();
    await expect(tooltip).toContainText('实际金额以服务商账单为准');
    await expect(tooltip).toContainText('已拒绝');
    const tokenHint = (await tooltip.boundingBox())!;
    const tokenTable = (await overview.getByRole('table', { name: '主生成与合计 token 用量' }).boundingBox())!;
    expect(tokenHint.y + tokenHint.height).toBeLessThanOrEqual(tokenTable.y);
    if (width === 375) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(tooltip).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('overview-hint-dark-375.png'), animations: 'disabled' });
      await page.emulateMedia({ colorScheme: 'light' });
    }
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
    await expect(tokenHelp).toBeFocused();
    await expect(record).toBeVisible();
    const usage = overview.getByRole('table', { name: '主生成与合计 token 用量' });
    await expect(usage).not.toContainText(/[$¥￥]/);
    await expect(usage.getByRole('row', { name: /^主生成/ }).getByRole('cell')).toHaveText(['123', '45']);
    await expect(usage.getByRole('row', { name: /^模型修复/ }).getByRole('cell')).toHaveText(['120', '25']);
    const totalRow = usage.getByRole('row', { name: /^总量/ });
    await expect(totalRow.getByRole('cell')).toHaveText(['243', '70']);
    await expect(totalRow).toHaveCSS('border-top-width', '0px');
    await expect(totalRow.getByRole('cell').first()).toHaveCSS('border-top-width', '0px');
    await expect(usage.getByRole('row', { name: /^模型修复/ }).getByRole('cell').first()).toHaveCSS('border-bottom-width', '0px');
    await record.locator('summary').filter({ hasText: '逐批修复' }).click();
    const batch = record.getByRole('table', { name: '逐批修复 token 用量' }).getByRole('row', { name: /^第 1 批/ });
    await expect(batch.getByRole('cell')).toHaveText(['120', '25']);
    await expect(batch).toContainText('private-repair-model');
    await record.locator('summary').filter({ hasText: '运行时序' }).click();
    const history = record.locator('.experiment-history');
    const initialHeight = await history.evaluate(el => el.clientHeight);
    const filter = record.getByRole('combobox', { name: '筛选步骤' });
    const jump = record.getByRole('textbox', { name: '运行时序页码' });
    await jump.fill('2');
    await jump.press('Enter');
    await expect(jump).toHaveValue('2');
    await filter.click();
    await expect(page.getByRole('option', { name: '全部步骤' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('option', { name: '本地操作' }).click();
    await expect(jump).toHaveValue('1');
    const steps = record.getByRole('list', { name: '运行时序' }).locator(':scope > li');
    await expect(steps).toHaveCount(10);
    await jump.fill('2');
    await jump.press('Enter');
    await expect(steps).toHaveCount(6);
    await expect(steps.nth(4).getByLabel('已提交')).toBeVisible();
    await expect(steps.nth(5)).toContainText('已拒绝');
    await steps.nth(4).locator('summary').click();
    await expect(steps.nth(4)).toContainText('已提交');
    await expect(steps.nth(4)).toContainText('35');
    await steps.nth(5).locator('summary').click();
    await expect(steps.nth(5)).toContainText('状态版本');
    await expect(steps.nth(5)).toContainText('100');
    expect(await history.evaluate(el => el.clientHeight)).toBe(initialHeight);
    const list = record.getByRole('list', { name: '运行时序' });
    expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect(jump).toHaveValue('2');
    await page.screenshot({ path: testInfo.outputPath(`experiment-record-${width}.png`), fullPage: true, animations: 'disabled' });
    const summaryPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出脱敏摘要', exact: true }).click();
    const summary = await summaryPromise;
    const summaryPath = testInfo.outputPath('summary.json');
    await summary.saveAs(summaryPath);
    const summaryText = await readFile(summaryPath, 'utf8');
    const summaryJson = JSON.parse(summaryText);
    expect(summaryJson).toMatchObject({
      format: 'iui-experiment-summary-v1', mode: 'live', protocol: 'cfg',
      inputs: { committed: 15, rejected: 1 },
      mainUsage: { inputTokens: 123, outputTokens: 45 }, totalUsage: { inputTokens: 243, outputTokens: 70 },
      repairElapsedMs: 1234, repairWaitMs: 0,
    });
    for (const privateText of ['PRIVATE_QUESTION_MARKER', 'PRIVATE_SOURCE_MARKER', 'setCelsius', 'celsius', 'fahrenheit', 'private-repair-model']) expect(summaryText).not.toContain(privateText);
    const exportReplay = page.getByRole('button', { name: '导出本地回放', exact: true });
    const summaryButton = record.getByRole('button', { name: '导出脱敏摘要' });
    await exportReplay.scrollIntoViewIfNeeded();
    const original = await exportReplay.boundingBox();
    await exportReplay.click();
    const confirmation = page.getByRole('dialog', { name: '本地回放导出确认' });
    await expect(confirmation).toBeVisible();
    await expect(confirmation).toContainText(/原文|敏感/);
    const cancel = confirmation.getByRole('button', { name: '取消导出', exact: true });
    const confirm = confirmation.getByRole('button', { name: '确认导出', exact: true });
    await expect(exportReplay).toBeFocused();
    await expect(exportReplay).toHaveAttribute('aria-expanded', 'true');
    await expect(confirmation).toBeInViewport({ ratio: 1 });
    expect(await exportReplay.boundingBox()).toEqual(original);
    const anchor = original!;
    await confirmation.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const panel = (await confirmation.boundingBox())!;
    expect(Math.abs(panel.x + panel.width - anchor.x - anchor.width)).toBeLessThan(2);
    expect(anchor.y - panel.y - panel.height).toBeGreaterThan(0);
    expect(anchor.y - panel.y - panel.height).toBeLessThanOrEqual(16);
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirmation).toBeHidden();
    await expect(exportReplay).toBeFocused();
    await expect(record).toBeVisible();

    await exportReplay.click();
    await expect(confirmation).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await expect(summaryButton).toBeFocused();
    await expect(confirmation).toBeHidden();
    await exportReplay.click();
    const secondSummary = page.waitForEvent('download');
    await summaryButton.click();
    expect((await secondSummary).suggestedFilename()).toBe('iui-experiment-summary.json');
    await expect(confirmation).toBeHidden();
    await expect(record).toBeVisible();
    if (width === 1280) {
      await exportReplay.click();
      const questionBox = page.getByRole('textbox', { name: '问题' });
      await questionBox.click();
      await expect(questionBox).toBeFocused();
      await expect(confirmation).toBeHidden();
      await expect(record).toBeVisible();
    }

    await exportReplay.click();
    await expect(confirmation).toBeInViewport({ ratio: 1 });
    if (width === 375) {
      await page.screenshot({ path: testInfo.outputPath('export-confirm-light.png'), animations: 'disabled' });
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.screenshot({ path: testInfo.outputPath('export-confirm-dark.png'), animations: 'disabled' });
      await page.emulateMedia({ colorScheme: 'light' });
    }
    const replayPromise = page.waitForEvent('download');
    await confirm.click();
    const replayFile = await replayPromise;
    const replayPath = testInfo.outputPath('replay.json');
    await replayFile.saveAs(replayPath);
    const replayText = await readFile(replayPath, 'utf8');
    expect(replayText).toContain('PRIVATE_SOURCE_MARKER');
    expect(replayText).toContain('setCelsius');
    expect(replayText).toContain('private-repair-model');
    const file = page.locator('input[type="file"][aria-label="导入本地回放"]');
    if (width === 375) await page.getByRole('button', { name: '关闭模型响应' }).click();
    await file.setInputFiles(replayPath);
    const replay = page.getByTestId('experiment-replay');
    await expect(replay).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue(question);
    await expect(page.getByRole('combobox', { name: '回答来源' })).toContainText('真实模式');
    if (width === 1280) await expect(record).toBeVisible();
    else await expect(record).toBeHidden();
    await expect(replay).toContainText('回放完成', { timeout: 30000 });
    await expect(page.getByTestId('replay-preview').locator('.iui-value')).toHaveText('95 °F');
    await page.screenshot({ path: testInfo.outputPath(`experiment-replay-${width}.png`), fullPage: true, animations: 'disabled' });
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
    expect(workers.length).toBeGreaterThanOrEqual(2);
    await replay.getByRole('slider').press('ArrowRight');
    await expect(replay.locator('.iui-value')).toHaveText('96.80 °F');
    await file.setInputFiles({ name: 'corrupt.json', mimeType: 'application/json', buffer: Buffer.from('{broken') });
    await expect(page.getByTestId('replay-error')).toBeVisible();
    await expect(replay.locator('.iui-value')).toHaveText('96.80 °F');
    await file.setInputFiles(replayPath);
    await expect(replay.locator('.iui-value')).toHaveText('95 °F');
    await expect(page.getByTestId('replay-error')).toHaveCount(0);
    if (width === 375) await page.getByRole('button', { name: '打开模型响应' }).click();
    await expect(record.getByRole('button', { name: '导出本地回放' })).toHaveCount(0);
    await expect(record.getByText('记录信息', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '源码', exact: true }).click();
    await expect(page.getByTestId('model-raw')).toContainText('PRIVATE_SOURCE_MARKER');
    await page.getByRole('tab', { name: '有效源码' }).click();
    await expect(page.getByTestId('model-effective-source')).toContainText(fixed);
    await page.getByRole('button', { name: '关闭模型响应' }).click();
    await page.getByRole('button', { name: '关闭回放' }).click();
    await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue(question);
    await expect(slider(page)).toHaveValue('35');
    expect(await slider(page).evaluate(el => el === (window as any).__experimentSlider)).toBe(true);
    await expect(preview(page).locator('.iui-value')).toHaveText('95 °F');
    for (const [name, content] of [['corrupt.json', '{broken'], ['summary.json', summaryText]]) {
      await file.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
      await expect(page.getByTestId('replay-error')).toBeVisible();
      await expect(page.getByTestId('replay-error')).not.toBeEmpty();
      await expect(replay).toHaveCount(0);
      await expect(slider(page)).toBeVisible();
      await page.getByRole('button', { name: '关闭提示' }).click();
    }
    await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue(question);
    await expect(slider(page)).toHaveValue('35');
    await expect(preview(page).locator('.iui-value')).toHaveText('95 °F');

    await page.reload();
    await page.getByRole('combobox', { name: '模拟场景' }).click();
    await page.getByRole('option', { name: '野餐采购' }).click();
    await page.getByRole('combobox', { name: '输出协议' }).click();
    await page.getByRole('option', { name: /Structured Outputs/ }).click();
    const draft = page.getByRole('textbox', { name: '问题' });
    await draft.fill('未提交的草稿');
    await file.setInputFiles(replayPath);
    await expect(replay).toBeVisible();
    await expect(draft).toHaveValue('未提交的草稿');
    await expect(page.getByRole('combobox', { name: '回答来源' })).toContainText('离线模拟');
    await expect(page.getByRole('combobox', { name: '模拟场景' })).toContainText('野餐采购');
    await expect(page.getByRole('combobox', { name: '输出协议' })).toContainText('Structured Outputs');
    if (width === 1280) await page.getByRole('button', { name: '打开模型响应' }).click();
    await page.getByRole('button', { name: '关闭回放' }).click();
    await expect(page.getByRole('heading', { name: '模型实验' })).toBeVisible();
    await expect(draft).toHaveValue('未提交的草稿');
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);

    if (width === 1280) {
      await page.setViewportSize({ width: 375, height: 900 });
      await expect(draft).toBeEditable();
      await page.setViewportSize({ width, height: 900 });
      await file.setInputFiles(replayPath);
      await expect(replay).toBeVisible();
      await expect(page.getByRole('button', { name: '关闭模型响应' })).toBeVisible();
      await page.getByRole('combobox', { name: '回答来源' }).click();
      await page.getByRole('option', { name: '真实模式', exact: true }).click();
      await page.getByRole('combobox', { name: '输出协议' }).click();
      await page.getByRole('option', { name: /Custom Tools/ }).click();
      await draft.fill(question);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await expect(replay).toHaveCount(0);
      await expect(slider(page)).toHaveValue('20');
      await expect(page.getByRole('button', { name: '关闭模型响应' })).toHaveAttribute('aria-expanded', 'true');
      await page.evaluate(() => (window as any).__releaseExperiment());
      await expect(page.getByTestId('model-status')).toHaveText('已完成');
      expect(network.requests).toEqual(['/api/answer', '/api/answer']);
      expect(network.blocked).toEqual([]);
    }
  });
}

type PickerTestState = {
  next: 'save' | 'cancel' | 'fail';
  attempts: Array<{ name: string; active: boolean }>;
  saved: Record<string, string>;
};
type PickerTestWindow = typeof window & { experimentPicker: PickerTestState };

test('从用户操作选择两个文件的保存位置，取消和失败不下载，保存的回放可导入', async ({ page }) => {
  const network = await installStream(page);
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await page.addInitScript(() => {
    const state: PickerTestState = { next: 'save', attempts: [], saved: {} };
    (window as PickerTestWindow).experimentPicker = state;
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async ({ suggestedName }: { suggestedName: string }) => {
      state.attempts.push({ name: suggestedName, active: navigator.userActivation.isActive });
      const outcome = state.next;
      state.next = 'save';
      if (outcome === 'cancel') throw new DOMException('用户关闭选择器', 'AbortError');
      if (outcome === 'fail') throw new DOMException('PRIVATE_FILE_NAME', 'SecurityError');
      return {
        async createWritable() {
          let contents: string;
          return { async write(blob: Blob) { contents = await blob.text(); }, async close() { state.saved[suggestedName] = contents; } };
        },
      };
    } });
  });
  const picker = () => page.evaluate(() => (window as PickerTestWindow).experimentPicker);
  const selectOutcome = (outcome: PickerTestState['next']) => page.evaluate(next => {
    (window as PickerTestWindow).experimentPicker.next = next;
  }, outcome);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(slider(page)).toHaveValue('20');
  await page.evaluate(() => (window as any).__releaseExperiment());
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await slider(page).press('ArrowRight');
  await expect(preview(page).locator('.iui-value')).toHaveText('69.80 °F');
  await page.getByRole('button', { name: '打开模型响应' }).click();
  await page.getByRole('button', { name: '运行记录', exact: true }).click();
  const record = page.getByRole('region', { name: '运行记录' });
  await expect(record.getByText('下载位置由浏览器设置决定。')).toHaveCount(0);
  const exportSummary = record.getByRole('button', { name: '导出脱敏摘要' });
  const exportReplay = record.getByRole('button', { name: '导出本地回放' });

  await selectOutcome('cancel');
  await exportSummary.click();
  await expect.poll(async () => (await picker()).attempts.length).toBe(1);
  await expect(exportSummary).toBeEnabled();
  await expect(record.getByRole('alert')).toHaveCount(0);
  expect((await picker()).saved).toEqual({});

  await selectOutcome('fail');
  await exportSummary.click();
  await expect(record.getByRole('alert')).toHaveText('无法保存脱敏摘要，请重试。');
  expect((await picker()).saved).toEqual({});

  const summaryName = 'iui-experiment-summary.json';
  const replayName = 'iui-experiment-replay.json';
  await exportSummary.click();
  await expect.poll(async () => Boolean((await picker()).saved[summaryName])).toBe(true);
  const summary = (await picker()).saved[summaryName];
  expect(JSON.parse(summary)).toMatchObject({ format: 'iui-experiment-summary-v1', schemaVersion: 1 });
  for (const privateText of ['PRIVATE_QUESTION_MARKER', 'PRIVATE_SOURCE_MARKER', 'setCelsius', 'celsius', 'fahrenheit']) expect(summary).not.toContain(privateText);

  await exportReplay.click();
  const confirmation = page.getByRole('dialog', { name: '本地回放导出确认' });
  expect((await picker()).attempts).toHaveLength(3);
  await confirmation.getByRole('button', { name: '确认导出' }).click();
  await expect.poll(async () => Boolean((await picker()).saved[replayName])).toBe(true);
  const saved = await picker();
  expect(saved.attempts).toEqual([summaryName, summaryName, summaryName, replayName].map(name => ({ name, active: true })));
  expect(saved.saved[replayName]).toContain('PRIVATE_SOURCE_MARKER');
  expect(downloads).toEqual([]);

  const file = page.locator('input[type="file"][aria-label="导入本地回放"]');
  await file.setInputFiles({ name: replayName, mimeType: 'application/json', buffer: Buffer.from(saved.saved[replayName]) });
  await expect(page.getByTestId('experiment-replay')).toContainText('回放完成', { timeout: 30000 });
  await expect(page.getByTestId('replay-preview').locator('.iui-value')).toHaveText('69.80 °F');
  expect(network.requests).toEqual(['/api/answer']);
  expect(network.blocked).toEqual([]);
});

test('切换到离线模拟后运行记录不混入真实用量和操作', async ({ page }, testInfo) => {
  const requests: string[] = [];
  const blocked: string[] = [];
  const source = [
    block('js', 'const [celsius, setCelsius] = useState(20); const fahrenheit = celsius * 1.8 + 32;'),
    block('jsx', '<Box><Slider label="摄氏温度" value={celsius} onChange={setCelsius} /><Value value={fahrenheit} unit="°F" /></Box>'),
  ].join('');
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
    const request = route.request().postDataJSON() as { answerId: string; mode: string; protocol: string };
    requests.push(request.mode);
    const compiler = new SourceCompiler(request.answerId, { protocol: 'cfg' });
    const compiled = compiler.append(source);
    expect(compiled.snapshot).toBeDefined();
    const messages = [
      { type: 'answer.start' },
      ...(request.mode === 'live' ? [{ type: 'model.delta', delta: source }] : []),
      { type: 'program.snapshot', program: compiled.snapshot },
      { type: 'answer.complete', ...(request.mode === 'live' ? { usage: { inputTokens: 123, outputTokens: 45 } } : {}) },
    ];
    const body = messages.map(message => `data: ${JSON.stringify({ schemaVersion: 1, answerId: request.answerId, ...message })}\n\n`).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill('先查看真实来源');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(preview(page).locator('.iui-value')).toHaveText('69.80 °F');
  await page.getByRole('button', { name: '打开模型响应' }).click();
  await page.getByRole('button', { name: '运行记录', exact: true }).click();
  const record = page.getByRole('region', { name: '运行记录' });
  await expect(record.getByRole('table', { name: '主生成与合计 token 用量' }).getByRole('row', { name: /^主生成/ }).getByRole('cell')).toHaveText(['123', '45']);
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '离线模拟', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill('模拟来源独立');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(slider(page)).toHaveValue('20');
  await expect(preview(page).locator('.iui-value')).toHaveText('68 °F');
  await expect(page.getByRole('button', { name: '关闭运行记录' })).toHaveAttribute('aria-expanded', 'true');
  await expect(record).toBeVisible();
  await expect(page.getByRole('button', { name: '源码', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('model-raw')).toHaveCount(0);
  const offline = record.getByRole('table', { name: '主生成与合计 token 用量' });
  await expect(offline.getByRole('cell')).toHaveText(['—', '—']);
  await expect(record.locator('.experiment-token-total')).toHaveText('—');
  await expect(record.locator('.experiment-timing dd').first()).toHaveText('—');
  await expect(record.getByRole('table', { name: '逐批修复 token 用量' })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: '回答检查器' }).getByText('离线模拟', { exact: true })).toBeVisible();
  await expect(record.getByText('记录信息', { exact: true })).toHaveCount(0);
  await expect(record.getByText('离线不计费')).toBeVisible();
  await expect(record.locator('.experiment-overview details')).toHaveCount(0);
  await expect(record.locator('dl.experiment-facts > div').filter({ hasText: '本地操作' })).toContainText('已提交 0');
  await page.getByRole('combobox', { name: '模拟场景' }).click();
  await page.getByRole('option', { name: '野餐采购' }).click();
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(record).toBeVisible();
  await page.getByRole('button', { name: '关闭运行记录' }).click();
  await page.getByRole('combobox', { name: '模拟场景' }).click();
  await page.getByRole('option', { name: '温度换算' }).click();
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(page.getByRole('button', { name: '打开运行记录' })).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 375, height: 900 });
  await page.getByRole('button', { name: '打开运行记录' }).click();
  await page.screenshot({ path: testInfo.outputPath('experiment-mock-375.png'), fullPage: true, animations: 'disabled' });
  const readings = record.locator('.experiment-timing dd');
  const counters = record.locator('.experiment-counts dd');
  const fontSize = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
  expect(await readings.nth(2).evaluate(fontSize)).toBeGreaterThan(await counters.last().evaluate(fontSize));
  await page.emulateMedia({ colorScheme: 'dark' });
  await record.locator('.experiment-overview').screenshot({ path: testInfo.outputPath('overview-dark-375.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 320, height: 480 });
  const replayButton = record.getByRole('button', { name: '导出本地回放' });
  const summaryButton = record.getByRole('button', { name: '导出脱敏摘要' });
  await replayButton.click();
  const card = record.getByRole('dialog', { name: '本地回放导出确认' });
  await expect(card).toBeInViewport({ ratio: 1 });
  const replayBox = (await replayButton.boundingBox())!;
  expect((await summaryButton.boundingBox())!.y).toBeCloseTo(replayBox.y, 0);
  const cardBox = (await card.boundingBox())!;
  expect(replayBox.y - cardBox.y - cardBox.height).toBeLessThanOrEqual(16);
  await card.getByRole('button', { name: '取消导出' }).click();
  await expect(replayButton).toBeFocused();
  expect(requests).toEqual(['live', 'mock', 'mock', 'mock']);
  expect(blocked).toEqual([]);
});
