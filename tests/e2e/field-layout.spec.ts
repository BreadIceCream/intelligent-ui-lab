import { expect, test, type Page } from '@playwright/test';

async function mountPreview(page: Page, tree: object) {
  await page.goto('/#components');
  const show = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await show.isVisible()) await show.click();
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
  if (page.viewportSize()!.width < 768) await page.getByRole('button', { name: '收起检查器', exact: true }).click();
  return page.getByTestId('tree-preview');
}

// 与评估台一样，将多行备注与单行字段放在同一网格里。
async function showFields(page: Page) {
  const preview = await mountPreview(page, {
    id: 'fields', type: 'Grid', props: { columns: 2, gap: 'md' },
    children: [
      { id: 'date', type: 'DatePicker', props: { label: '计划执行日期', value: '2026-12-26', onChange: 'date_edit' } },
      { id: 'notes', type: 'Textarea', props: { label: '冲煮笔记', value: '水温 92°C', onChange: 'notes_edit' } },
      { id: 'name', type: 'Input', props: { label: '咖啡豆名称', value: '', onChange: 'name_edit' } },
      { id: 'grams', type: 'NumberInput', props: { label: '咖啡粉重量', value: 15, unit: '克', onChange: 'grams_edit' } },
    ],
  });
  const date = preview.getByRole('button', { name: /计划执行日期/ });
  const notes = preview.getByRole('textbox', { name: '冲煮笔记' });
  const name = preview.getByRole('textbox', { name: '咖啡豆名称' });
  const amount = preview.locator('.iui-number-group');
  await expect(date).toBeVisible();
  await expect(amount).toBeVisible();
  return { date, notes, name, amount };
}

for (const width of [1440, 375]) {
  test(`同一行按钮的图标不应改变文字基线 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 920 });
    const preview = await mountPreview(page, {
      id: 'actions', type: 'Row', props: { wrap: true, justify: 'start', gap: 'sm' },
      children: [
        { id: 'next', type: 'Button', props: { icon: 'arrow-right', label: '执行下一步', onClick: 'advance' } },
        { id: 'reset', type: 'Button', props: { variant: 'secondary', label: '重置', onClick: 'reset' } },
      ],
    });
    const buttons = preview.getByRole('button');
    await expect(buttons).toHaveCount(2);
    const [next, reset] = await buttons.evaluateAll(elements => elements.map(button => {
      const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT).nextNode()!;
      const range = document.createRange();
      range.selectNodeContents(text);
      return { top: button.getBoundingClientRect().top, labelTop: range.getBoundingClientRect().top };
    }));
    expect(Math.abs(next.top - reset.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(next.labelTop - reset.labelTop)).toBeLessThanOrEqual(1);
  });

  test(`混排时单行控件保持高度和起始位置 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 920 });
    await page.emulateMedia({ colorScheme: width === 375 ? 'dark' : 'light' });
    const { date, notes, name, amount } = await showFields(page);
    const [d, n, i, a] = await Promise.all([date, notes, name, amount].map(async locator => {
      const rect = await locator.boundingBox();
      expect(rect).not.toBeNull();
      return rect!;
    }));
    await page.screenshot({ path: info.outputPath('mixed-inputs.png') });
    expect(n.height).toBeGreaterThan(d.height);
    expect(Math.abs(d.height - i.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(a.height - i.height)).toBeLessThanOrEqual(1);
    if (width === 1440) {
      expect(Math.abs(d.y - n.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(i.y - a.y)).toBeLessThanOrEqual(1);
    } else {
      expect(d.height).toBeGreaterThanOrEqual(44);
      expect(n.y).toBeGreaterThan(d.y + d.height);
      expect(Math.abs(d.x - n.x)).toBeLessThanOrEqual(1);
    }
    await date.click();
    await expect(page.getByRole('dialog', { name: '计划执行日期' })).toBeVisible();
    await page.keyboard.press('Escape');
    await notes.fill('改期说明\n复查两项参数');
    await expect(notes).toHaveValue('改期说明\n复查两项参数');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
