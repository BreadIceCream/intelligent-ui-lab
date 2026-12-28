import { expect, test, type Locator, type Page } from '@playwright/test';

const preview = (page: Page) => page.getByTestId('stream-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '摄氏温度' });
const status = (page: Page) => page.getByTestId('stream-status');
const version = (page: Page) => page.getByTestId('stream-version');
const result = (page: Page) => preview(page).locator('.iui-value');

async function start(page: Page, scenario = 'temperature', mode = 'unit') {
  await page.goto('/#stream');
  const scenarios: Record<string, string> = { temperature: '温度换算', input: '输入框更新', repair: '错误与修复', interrupt: '中途断流' };
  const modes: Record<string, string> = { unit: '按阶段', character: '单字符', random: '固定随机块', byte: '逐字节' };
  await page.getByRole('combobox', { name: '场景' }).click();
  await page.getByRole('option', { name: scenarios[scenario], exact: true }).click();
  await page.getByRole('combobox', { name: '切分方式' }).click();
  await page.getByRole('option', { name: modes[mode], exact: true }).click();
  const request = page.waitForRequest(req => new URL(req.url()).pathname === '/api/replay' && req.method() === 'POST');
  await page.getByRole('button', { name: '开始回放', exact: true }).click();
  const body = (await request).postDataJSON() as { answerId: string };
  await expect(status(page)).toHaveText('已暂停', { timeout: 30_000 });
  return body.answerId;
}

async function resume(page: Page, answerId: string) {
  const response = await page.evaluate(async id => {
    const res = await fetch('/api/resume', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answerId: id }) });
    return res.status;
  }, answerId);
  expect(response).toBeGreaterThanOrEqual(200);
  expect(response).toBeLessThan(300);
}

async function point(control: Locator, value: number) {
  const rect = (await control.boundingBox())!;
  const thumb = await control.evaluate(el => {
    const raw = getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size').trim();
    return raw.endsWith('rem') ? parseFloat(raw) * parseFloat(getComputedStyle(document.documentElement).fontSize) : parseFloat(raw);
  });
  const size = Number.isFinite(thumb) ? thumb : 14;
  return { x: rect.x + size / 2 + (rect.width - size) * value / 100, y: rect.y + rect.height / 2 };
}

async function drag(page: Page, from: number, to: number) {
  const control = slider(page);
  const a = await point(control, from);
  const b = await point(control, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await expect(control).toHaveValue(String(to));
}

for (const mode of ['unit', 'character', 'random', 'byte']) {
  test(`真实流 ${mode}：暂停交互、重发及边界`, async ({ page }, testInfo) => {
    const requests: string[] = [];
    const workers: string[] = [];
    page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/api/')) requests.push(new URL(req.url()).pathname); });
    page.on('worker', worker => workers.push(worker.url()));
    const id = await start(page, 'temperature', mode);
    await expect(version(page)).toHaveText('V2');
    await expect(slider(page)).toHaveValue('20');
    await expect(result(page)).toHaveCount(0);
    await drag(page, 20, 30);
    expect(requests).toEqual(['/api/replay']);
    await slider(page).evaluate(el => { (window as any).__streamSlider = el; });
    await preview(page).evaluate(root => {
      const samples: string[] = [];
      const sample = () => { const value = root.querySelector('.iui-value'); if (value) samples.push(value.textContent?.trim() ?? ''); };
      const observer = new MutationObserver(sample);
      observer.observe(root, { subtree: true, childList: true, characterData: true });
      (window as any).__streamTrace = { samples, observer };
      sample();
    });
    if (mode === 'unit') await page.getByRole('button', { name: '继续', exact: true }).click();
    else await resume(page, id);
    await expect(status(page)).toHaveText('已完成', { timeout: 30_000 });
    await expect(version(page)).toHaveText('V4');
    await expect(result(page)).toHaveText('86 °F');
    expect(await slider(page).evaluate(el => el === (window as any).__streamSlider)).toBe(true);
    const samples = await page.evaluate(() => { const trace = (window as any).__streamTrace; trace.observer.disconnect(); return trace.samples as string[]; });
    expect(samples[0]).toBe('86 °F');
    const ignored = page.getByRole('list', { name: '流消息' }).locator('[data-message-type="program.snapshot"][data-result="ignored"]');
    await expect(ignored).toHaveCount(2);
    await slider(page).focus();
    await page.keyboard.press('Home');
    await expect(result(page)).toHaveText('32 °F');
    await page.keyboard.press('End');
    await expect(result(page)).toHaveText('212 °F');
    expect(requests).toEqual(['/api/replay', '/api/resume']);
    expect(workers.length).toBeGreaterThan(0);
    if (mode === 'unit') await page.screenshot({ path: testInfo.outputPath('stream-desktop-light.png'), fullPage: true });
  });
}

test('指针按下跨版本持续拖动，控件实例不变', async ({ page }) => {
  const id = await start(page);
  const control = slider(page);
  await control.evaluate(el => { (window as any).__streamSlider = el; });
  const a = await point(control, 20), b = await point(control, 30), c = await point(control, 75);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  try {
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await expect(control).toHaveValue('30');
    await resume(page, id);
    await expect(status(page)).toHaveText('已完成');
    expect(await control.evaluate(el => el === (window as any).__streamSlider)).toBe(true);
    await expect(result(page)).toHaveText('86 °F');
    await page.mouse.move(c.x, c.y, { steps: 5 });
    await expect(control).toHaveValue('75');
    await expect(result(page)).toHaveText('167 °F');
  } finally { await page.mouse.up(); }
});

test('输入框追加同级节点时保留实例、焦点和选区', async ({ page }) => {
  await start(page, 'input');
  const input = preview(page).getByRole('textbox');
  await input.fill('周五下午送达');
  await input.focus();
  await input.evaluate(el => { const field = el as HTMLInputElement; field.setSelectionRange(2, 4); (window as any).__streamInput = field; });
  await page.getByRole('button', { name: '继续', exact: true }).click();
  await expect(status(page)).toHaveText('已完成');
  expect(await input.evaluate(el => ({ same: el === (window as any).__streamInput, focused: document.activeElement === el, start: (el as HTMLInputElement).selectionStart, end: (el as HTMLInputElement).selectionEnd }))).toEqual({ same: true, focused: true, start: 2, end: 4 });
  await page.keyboard.insertText('周三');
  await expect(input).toHaveValue('周五周三送达');
});

test('编译错误保留控件，修复后首次使用新值', async ({ page }) => {
  const id = await start(page, 'repair');
  await drag(page, 20, 30);
  await slider(page).evaluate(el => { (window as any).__streamSlider = el; });
  await resume(page, id);
  await expect(page.getByTestId('stream-diagnostic')).toBeVisible();
  await expect(page.getByTestId('stream-diagnostic')).toContainText(/编译|compile/i);
  await expect(page.getByTestId('stream-diagnostic')).toContainText(/\d/);
  await expect(status(page)).toHaveText('已暂停');
  expect(await slider(page).evaluate(el => el === (window as any).__streamSlider)).toBe(true);
  await drag(page, 30, 35);
  await preview(page).evaluate(root => {
    const samples: string[] = [];
    const observer = new MutationObserver(() => { const value = root.querySelector('.iui-value'); if (value) samples.push(value.textContent?.trim() ?? ''); });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    (window as any).__repairTrace = { samples, observer };
  });
  await resume(page, id);
  await expect(status(page)).toHaveText('已完成');
  await expect(result(page)).toHaveText('95 °F');
  const samples = await page.evaluate(() => { const trace = (window as any).__repairTrace; trace.observer.disconnect(); return trace.samples as string[]; });
  expect(samples[0]).toBe('95 °F');
  await expect(page.getByRole('list', { name: '流消息' }).locator('[data-message-type="program.snapshot"][data-result="rejected"]')).toHaveCount(1);
});

test('断流和取消保留可用界面，重开隔离会话', async ({ page }) => {
  const id = await start(page, 'interrupt');
  await drag(page, 20, 30);
  await resume(page, id);
  await expect(status(page)).toHaveText('已中断');
  await expect(result(page)).toHaveCount(0);
  await drag(page, 30, 35);
  const request = page.waitForRequest(req => new URL(req.url()).pathname === '/api/replay' && req.method() === 'POST');
  await page.getByRole('button', { name: '重新开始', exact: true }).click();
  const nextId = ((await request).postDataJSON() as { answerId: string }).answerId;
  expect(nextId).not.toBe(id);
  await expect(status(page)).toHaveText('已暂停');
  await expect(slider(page)).toHaveValue('20');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(status(page)).toHaveText('已取消');
  await drag(page, 20, 30);
  const restarted = page.waitForRequest(req => new URL(req.url()).pathname === '/api/replay' && req.method() === 'POST');
  await page.getByRole('button', { name: '重新开始', exact: true }).click();
  expect(((await restarted).postDataJSON() as { answerId: string }).answerId).not.toBe(nextId);
  await expect(status(page)).toHaveText('已暂停');
  await expect(slider(page)).toHaveValue('20');
  await page.getByRole('button', { name: '取消', exact: true }).click();
});

test('窄屏深色无横向溢出', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.getByRole('button', { name: '打开组件目录' }).click();
  await page.getByRole('button', { name: '切换深色主题' }).click();
  await page.getByRole('button', { name: '收起组件目录' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('stream-mobile-dark.png'), fullPage: true });
  await page.getByRole('button', { name: '取消', exact: true }).click();
});
