import { expect, test, type Page } from '@playwright/test';

// Responses and settings are synthetic and never reach the local settings service or a provider.
async function mockProvider(page: Page, baseURL: string) {
  const answers: any[] = [], blocked: string[] = [];
  let nextError: string | undefined;
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'http://127.0.0.1:4173') {
      blocked.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/api/settings' && req.method() === 'POST') {
      const { action } = req.postDataJSON();
      if (action === 'read') return route.fulfill({ json: { models: ['deepseek-chat'], hasApiKey: true, canImport: false, repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: 3, baseURL } });
      if (action === 'test') return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === '/api/answer' && req.method() === 'POST') {
      const body = req.postDataJSON();
      answers.push(body);
      const terminal = nextError ? { type: 'answer.error', message: '模型请求失败。', providerMessage: nextError } : { type: 'answer.complete' };
      nextError = undefined;
      const stream = [{ type: 'answer.start' }, terminal].map(message =>
        `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`).join('');
      return route.fulfill({ contentType: 'text/event-stream; charset=utf-8', body: stream });
    }
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method())) {
      blocked.push(`${req.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.continue();
  });
  return { answers, blocked, failNext: (message: string) => { nextError = message; } };
}

async function select(page: Page, label: string, name: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

for (const width of [1280, 375]) {
  test(`兼容接口保留全部协议，展示上游错误并手动恢复 ${width}px`, async ({ page }, info) => {
    const network = await mockProvider(page, 'https://api.deepseek.com');
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await select(page, '回答来源', '真实模式');
    const protocol = page.getByRole('combobox', { name: '输出协议', exact: true });
    await expect(protocol).toContainText('C · Custom Tools + CFG');
    await expect(page.getByTestId('model-protocol-note')).toHaveCount(0);
    await protocol.click();
    const list = page.getByRole('listbox', { name: '输出协议' });
    await expect(list.getByRole('option', { name: 'A · 现有 Markdown', exact: true })).toBeVisible();
    await expect(list.getByRole('option', { name: 'B · Structured Outputs', exact: true })).toBeVisible();
    const cfg = list.getByRole('option', { name: 'C · Custom Tools + CFG', exact: true });
    await expect(cfg).toBeVisible();
    expect(network.answers).toHaveLength(0);
    const layout = await page.evaluate(() => ({ scrollX, width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      form: document.querySelector('.model-form')?.getBoundingClientRect().toJSON() }));
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
    expect(layout.scrollX).toBe(0);
    expect(layout.form!.left).toBeGreaterThanOrEqual(-1);
    await page.screenshot({ path: info.outputPath(`provider-options-${width}.png`), animations: 'disabled' });
    await list.getByRole('option', { name: 'B · Structured Outputs', exact: true }).click();
    const field = page.getByRole('textbox', { name: '问题', exact: true });
    await field.fill('B 协议问题');
    await field.press('Enter');
    await expect.poll(() => network.answers.length).toBe(1);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.answers[0]).toMatchObject({ mode: 'live', protocol: 'json', question: 'B 协议问题' });

    await select(page, '输出协议', 'C · Custom Tools + CFG');
    const detail = 'HTTP 400 · Unsupported tool <render_ui>. ' + 'long_field_'.repeat(12);
    network.failNext(detail);
    await field.fill('需要恢复的原问题');
    await field.press('Enter');
    await expect(page.getByTestId('model-status')).toHaveText('生成失败');
    await expect(page.getByTestId('model-error')).toHaveText(detail);
    await expect(protocol).toContainText('C · Custom Tools + CFG');
    expect(await page.getByTestId('model-error').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(network.answers).toHaveLength(2);
    expect(network.answers[1]).toMatchObject({ mode: 'live', protocol: 'cfg', question: '需要恢复的原问题' });
    await page.screenshot({ path: info.outputPath(`provider-error-${width}.png`), animations: 'disabled' });
    const restore = page.getByRole('button', { name: '恢复本轮问题', exact: true });
    await field.fill('已经输入的新草稿');
    await restore.click();
    await expect(field).toHaveValue('已经输入的新草稿');
    await expect(page.getByText('输入框已有草稿，请清空后再恢复本轮问题。')).toBeVisible();
    expect(network.answers).toHaveLength(2);
    await field.clear();
    await restore.click();
    await expect(field).toHaveValue('需要恢复的原问题');
    await expect(field).toBeFocused();
    expect(network.answers).toHaveLength(2);
    await field.fill('修改后重新提交');
    await select(page, '输出协议', 'B · Structured Outputs');
    await field.press('Enter');
    await expect.poll(() => network.answers.length).toBe(3);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.answers[2]).toMatchObject({ mode: 'live', protocol: 'json', question: '修改后重新提交' });
    const open = page.getByRole('button', { name: '打开组件目录', exact: true });
    if (await open.isVisible()) await open.click();
    await page.getByRole('button', { name: '设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '模型设置' });
    await settings.getByRole('button', { name: '测试连通', exact: true }).click();
    await expect(settings.getByText('可读取模型信息。生成能力需以实际响应为准。')).toBeVisible();
    expect(network.answers).toHaveLength(3);
    expect(network.blocked).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

for (const baseURL of ['https://api.deepseek.com', 'https://api.deepseek.com.example/v1']) {
  test(`离线与其他服务协议不受限制：${baseURL}`, async ({ page }) => {
    const network = await mockProvider(page, baseURL);
    await page.goto('/#model');
    const protocol = page.getByRole('combobox', { name: '输出协议', exact: true });
    await expect(protocol).toContainText('C · Custom Tools + CFG');
    await page.getByRole('textbox', { name: '问题' }).fill('离线问题');
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    expect(network.answers[0]).toMatchObject({ mode: 'mock', protocol: 'cfg' });
    if (baseURL !== 'https://api.deepseek.com') {
      await select(page, '回答来源', '真实模式');
      await expect(protocol).toContainText('C · Custom Tools + CFG');
      await page.getByRole('textbox', { name: '问题' }).fill('其他服务问题');
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await expect(page.getByTestId('model-status')).toHaveText('已完成');
      expect(network.answers[1]).toMatchObject({ mode: 'live', protocol: 'cfg' });
    }
    expect(network.blocked).toEqual([]);
  });
}
