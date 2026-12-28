import { expect, test, type Page } from '@playwright/test';

async function prepare(page: Page, width: number) {
  const blocked: string[] = [];
  let requests = 0;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:4173') {
      if (url.pathname === '/api/answer' && request.method() === 'POST') {
        const body = request.postDataJSON();
        if (++requests === 1 && body.mode === 'mock' && body.scenario === 'temperature') return route.continue();
      } else if (!url.pathname.startsWith('/api/') && request.method() !== 'POST') return route.continue();
    }
    blocked.push(`${request.method()} ${url.origin}${url.pathname}`);
    return route.abort();
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '模拟场景' }).click();
  await page.getByRole('option', { name: '温度换算', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill('请展示温度换算。');
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成', { timeout: 30_000 });
  const slider = page.getByTestId('model-preview').getByRole('slider', { name: '摄氏温度' });
  await expect(slider).toBeVisible();
  return { slider, blocked };
}

for (const width of [1280, 375]) {
  test(`关闭运行记录后正常返回入口 ${width}px`, async ({ page }) => {
    const { blocked } = await prepare(page, width);
    const opener = page.getByRole('button', { name: '打开运行记录', exact: true });
    await opener.click();
    if (width === 375) await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: '关闭运行记录', exact: true }).click();
    await expect(opener).toBeFocused();
    expect(blocked).toEqual([]);
  });

  for (const target of ['slider', 'question'] as const) {
    test(`关闭运行记录后保留新的 ${target} 焦点 ${width}px`, async ({ page }) => {
      const { slider, blocked } = await prepare(page, width);
      await page.getByRole('button', { name: '打开运行记录', exact: true }).click();
      const outcome = await page.evaluate(async target => {
        const close = document.querySelector<HTMLButtonElement>('button[aria-label="关闭运行记录"]')!;
        const selected = target === 'slider'
          ? document.querySelector<HTMLElement>('[data-testid="model-preview"] [role="slider"], [data-testid="model-preview"] input[type="range"]')!
          : document.querySelector<HTMLElement>('#model-question')!;
        close.click();
        await Promise.resolve();
        await Promise.resolve();
        selected.focus();
        const focusedImmediately = document.activeElement === selected;
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return { focusedImmediately, stillFocused: document.activeElement === selected, connected: selected.isConnected };
      }, target);
      expect(outcome).toEqual({ focusedImmediately: true, stillFocused: true, connected: true });
      if (target === 'slider') {
        const before = Number(await slider.inputValue());
        await page.keyboard.press('ArrowRight');
        await expect(slider).toHaveValue(String(before + 1));
      } else {
        await page.keyboard.type('后续输入');
        await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue(/后续输入/);
      }
      expect(blocked).toEqual([]);
    });
  }
}
