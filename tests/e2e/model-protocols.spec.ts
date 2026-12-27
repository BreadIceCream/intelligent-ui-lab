import { expect, test } from '@playwright/test';

const protocols = [
  ['cfg', 'C · Custom Tools + CFG'],
  ['legacy', 'A · 现有 Markdown'],
  ['json', 'B · Structured Outputs'],
] as const;

for (const [protocol, label] of protocols) {
  for (const width of [1280, 375]) {
    test(`${label} 模拟流中调温与布局 ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/#model');
      await expect(page.getByRole('combobox', { name: '输出协议' })).toContainText('C · Custom Tools + CFG');
      const forbidden: string[] = [];
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== 'http://127.0.0.1:4173') forbidden.push(url.href);
      });
      await page.getByRole('combobox', { name: '输出协议' }).click();
      await page.getByRole('option', { name: label, exact: true }).click();
      await page.getByRole('textbox', { name: '问题' }).fill('请展示温度换算。');
      const request = page.waitForRequest(req => new URL(req.url()).pathname === '/api/answer' && req.method() === 'POST');
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      const payload = (await request).postDataJSON();
      expect(payload).toMatchObject({ mode: 'mock', scenario: 'temperature' });
      expect(payload.protocol).toBe(protocol);
      const slider = page.getByTestId('model-preview').getByRole('slider', { name: '摄氏温度' });
      await expect(slider).toHaveValue('20');
      await expect(page.getByTestId('model-status')).toHaveText('正在生成');
      await slider.focus();
      for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
      await expect(slider).toHaveValue('30');
      await expect(page.getByTestId('model-status')).toHaveText('已完成', { timeout: 30000 });
      await expect(page.getByTestId('model-preview').locator('.iui-value')).toHaveText('86 °F');
      await expect(page.getByTestId('model-protocol')).toContainText(label);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      expect(forbidden).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${protocol}-${width}.png`), fullPage: true });
    });
  }
}
