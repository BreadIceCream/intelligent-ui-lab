import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 900 }, trace: 'on' });

for (const [name, label, query, option] of [
  ['Combobox', '咖啡豆产区', '埃塞', '埃塞俄比亚 耶加雪菲'],
  ['MultiSelect', '杯测风味', '柑橘', '柑橘'],
] as const) {
  test(`${name} 触屏重复点击后，点外部会持续收起且仍可编辑重开`, async ({ page }, info) => {
    await page.route('**/*', route => new URL(route.request().url()).origin === 'http://127.0.0.1:4173' ? route.continue() : route.abort());
    await page.goto('/#components');
    const directory = page.getByRole('button', { name: '打开组件目录', exact: true });
    if (await directory.isVisible()) await directory.tap();
    await page.getByRole('button', { name, exact: true }).tap();
    const input = page.getByTestId('tree-preview').getByRole('combobox', { name: label });
    await expect(input).toBeVisible();
    await expect(page.getByTestId('tree-preview').locator('.iui-control-pending')).toHaveCount(0);
    const box = await input.boundingBox();
    expect(box).not.toBeNull();
    const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
    await page.clock.install({ time: new Date('2025-01-01T00:00:00.000Z') });
    await page.clock.pauseAt(new Date('2025-01-01T00:00:01.000Z'));
    await page.touchscreen.tap(point.x, point.y);
    await page.clock.fastForward(150);
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.touchscreen.tap(point.x, point.y);
    await page.touchscreen.tap(5, 200);
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await page.clock.fastForward(200);
    await page.screenshot({ path: info.outputPath('after-outside.png') });
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('listbox')).toBeHidden();
    await page.touchscreen.tap(point.x, point.y);
    await page.clock.fastForward(150);
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await expect(input).toBeFocused();
    await input.fill(query);
    await expect(page.getByRole('option', { name: option })).toBeVisible();
  });
}
