import { expect, test, type Locator } from '@playwright/test';

for (const width of [1558, 375]) {
  test(`五个组合示例共享检查器的开关 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 787 });
    await page.goto('/#components');
    const inspect = page.locator('button[aria-controls="inspector"]');
    const catalog = page.locator('button[aria-controls="component-directory"]');
    const panel = page.getByRole('complementary', { name: '检查器' });
    const choose = async (name: string) => {
      if (await catalog.getAttribute('aria-expanded') === 'false') await catalog.click();
      const entry = page.getByRole(name === '实验评估' ? 'link' : 'button', { name, exact: true });
      await entry.click();
      if (width === 375) await expect(catalog).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('.breadcrumb h1')).toHaveText(name);
    };

    await inspect.click();
    for (const name of ['实验评估', '食谱配方', '温度调节', '手冲实验筛选', '实验评估', '出行预算']) {
      await choose(name);
      await expect(inspect).toHaveAttribute('aria-expanded', 'true');
      const program = name === '实验评估' || name === '手冲实验筛选';
      await expect(panel.getByRole('textbox', { name: program ? '程序快照 JSON' : '节点树 JSON' })).toBeVisible();
    }
    await inspect.click();
    for (const name of ['实验评估', '食谱配方']) {
      await choose(name);
      await expect(inspect).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeHidden();
    }
  });
}

const motion = (panel: Locator) => panel.evaluate(el => {
  const { transitionDuration, transitionTimingFunction, transitionProperty } = getComputedStyle(el);
  return { transitionDuration, transitionTimingFunction, transitionProperty };
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`检查器占满视口高度并复用目录的开合动效 ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: 1558, height: 787 });
    await page.goto('/#lab');
    const toggle = page.locator('button[aria-controls="inspector"]');
    const inspector = page.locator('#inspector');
    const directory = page.locator('#component-directory');
    await expect(page.getByRole('slider', { name: '测试任务数量' })).toHaveValue('100');
    await expect(page.getByText('查看示例源码')).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const start = await toggle.boundingBox();
    await page.getByRole('button', { name: '打开组件目录' }).click();
    await toggle.click();
    await expect(inspector).toBeVisible();
    const left = await motion(directory);
    expect(await motion(inspector)).toEqual(left);
    expect(left.transitionProperty).toContain('clip-path');
    expect(parseFloat(left.transitionDuration) > 0).toBe(reducedMotion === 'no-preference');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => toggle.boundingBox()).toEqual(start);
    const bounds = await inspector.boundingBox();
    expect(bounds?.y).toBe(0);
    expect(bounds?.height).toBe(787);
    expect(bounds!.x + bounds!.width).toBeCloseTo(await page.evaluate(() => document.documentElement.clientWidth), 0);
    await toggle.click();
    await toggle.click();
    await toggle.click();
    await expect(inspector).toHaveAttribute('inert', '');
    await expect(inspector).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
}

test('窄屏全高检查器内可取消还原，关闭后可继续操作', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto('/#components');
  const open = page.getByRole('button', { name: '打开检查器' });
  await open.click();
  const inspector = page.getByRole('complementary', { name: '检查器' });
  await expect(inspector).toBeVisible();
  const editor = inspector.getByRole('textbox', { name: '节点树 JSON' });
  await editor.fill('{"draft":');
  await inspector.getByRole('button', { name: '还原样本' }).click();
  const confirm = inspector.getByRole('group', { name: '确认还原样本' });
  await expect(confirm).toBeFocused();
  await confirm.getByRole('button', { name: '取消' }).click();
  await expect(editor).toHaveValue('{"draft":');
  await editor.focus();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(inspector).toBeHidden();
  const slider = page.getByRole('slider', { name: '份数' });
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('4');
});
