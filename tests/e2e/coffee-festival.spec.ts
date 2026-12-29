import { expect, test } from '@playwright/test';

const example = '山野咖啡节运营工作台';

for (const width of [1280, 375]) {
  test(`咖啡节组合示例联动、复制与共享工作区 ${width}px`, async ({ page }) => {
    const blocked: string[] = [];
    await page.route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin === 'http://127.0.0.1:4173' && !pathname.startsWith('/api/')) return route.continue();
      blocked.push(pathname);
      return route.abort();
    });
    await page.addInitScript(() => {
      const writes: string[] = [];
      Object.assign(window, { coffeeFestivalClipboard: writes });
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: (text: string) => { writes.push(text); return Promise.resolve(); } },
      });
    });
    const readCopies = () => page.evaluate(() =>
      (window as Window & { coffeeFestivalClipboard?: string[] }).coffeeFestivalClipboard);

    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(width === 1280 ? '/#lab' : '/#coffee-festival');
    if (width === 1280) {
      await page.getByRole('button', { name: '打开检查器' }).click();
      await expect(page.getByRole('textbox', { name: '程序快照 JSON' })).toHaveValue(/"evaluation"/);
      await page.getByRole('button', { name: '打开组件目录' }).click();
      await page.getByRole('link', { name: example }).click();
      await expect(page.getByRole('link', { name: example })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('textbox', { name: '程序快照 JSON' })).toHaveValue(/"coffee-festival"/);
      await page.getByRole('button', { name: '收起组件目录' }).click();
      await page.getByRole('button', { name: '收起检查器' }).click();
    }
    await expect(page).toHaveURL(/#coffee-festival$/);
    await expect(page.getByRole('heading', { name: example })).toBeVisible();
    const preview = page.getByTestId('tree-preview');
    const slider = preview.getByRole('slider', { name: '报名人数' });
    const add = preview.getByRole('button', { name: '增加 5 位报名' });
    const revenue = (amount: number) => preview.locator('.iui-value').filter({ hasText: `${amount.toLocaleString('zh-CN')} 元` });
    const coverage = preview.getByRole('progressbar', { name: '预算覆盖进度' });
    await expect(slider).toHaveValue('68');
    await expect(revenue(2584)).toBeVisible();
    await expect(coverage).toHaveAttribute('value', '81');
    await add.click();
    await expect(slider).toHaveValue('73');
    await expect(revenue(2774)).toBeVisible();
    await expect(coverage).toHaveAttribute('value', '87');

    const ticket = preview.getByRole('combobox', { name: '票种方案' });
    await ticket.click();
    await page.getByRole('option', { name: '深度票', exact: true }).click();
    await expect(revenue(4964)).toBeVisible();
    await preview.getByRole('radio', { name: '工作坊', exact: true }).check();
    await expect(preview.getByRole('tab', { name: '工作坊' })).toHaveAttribute('aria-selected', 'true');
    const session = preview.getByRole('combobox', { name: '重点场次' });
    await expect(session).toContainText('手冲入门');
    await expect(preview.getByText('14:00 风味品鉴', { exact: true })).toBeVisible();
    await session.click();
    await page.getByRole('option', { name: '风味品鉴', exact: true }).click();
    await expect(preview.getByText(/11:00–17:00 开放。工作坊 · 风味品鉴/)).toBeVisible();
    const date = preview.getByRole('button', { name: /活动日期/ });
    await date.click();
    await page.getByRole('dialog', { name: '活动日期' }).getByRole('button', { name: '2026年6月22日' }).click();
    await expect(date).toContainText('2026-06-22');
    await preview.getByRole('checkbox', { name: '显示运营预览' }).uncheck();
    await expect(preview.getByText('预览摘要', { exact: true })).toHaveCount(0);
    await preview.getByRole('checkbox', { name: '物资已复核' }).check();
    await expect(preview.getByRole('progressbar', { name: '筹备进度 2/3' })).toHaveAttribute('value', '67');
    await preview.getByText('查看活动手册', { exact: true }).click();
    await expect(preview.getByText('物资：磨豆机、手冲壶、滤杯、桌牌、分类桶和急救包。')).toBeVisible();

    await slider.press('End');
    await expect(revenue(6800)).toBeVisible();
    await slider.press('ArrowLeft');
    await expect(revenue(6732)).toBeVisible();
    await add.click();
    await expect(slider).toHaveValue('100');
    await expect(add).toBeDisabled();
    await preview.getByRole('button', { name: '重置报名' }).click();
    await expect(slider).toHaveValue('68');
    await expect(revenue(4624)).toBeVisible();
    await expect(preview.getByRole('checkbox', { name: '物资已复核' })).toBeChecked();
    await expect(preview.getByText('预览摘要', { exact: true })).toHaveCount(0);

    await preview.getByRole('button', { name: '复制活动摘要' }).click();
    await preview.getByRole('button', { name: '复制筹备清单' }).click();
    await expect.poll(readCopies).toEqual([
      expect.stringContaining('日期：2026-06-22｜活动方式：工作坊｜报名：68/100 人｜票种：深度票（68 元/人）｜预计收入：4624 元'),
      expect.stringContaining('物资（完成）：磨豆机、手冲壶、滤杯'),
    ]);

    await page.getByRole('button', { name: '打开检查器' }).click();
    await expect(page.getByTestId('latest-event')).toContainText('"type": "click"');
    await expect(page.getByRole('textbox', { name: '程序快照 JSON' })).toHaveValue(/"coffee-festival"/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '打开组件目录' }).click();
    await page.getByRole('button', { name: '切换深色主题' }).click();
    await page.getByRole('button', { name: '收起组件目录' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(revenue(4624)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(blocked).toEqual([]);
  });
}
