import { expect, type Page } from '@playwright/test';

export async function openRunRecord(page: Page) {
  const opener = page.getByRole('button', { name: '打开模型响应' });
  if (await opener.isVisible()) await opener.click();
  const offline = page.getByRole('button', { name: '打开运行记录' });
  if (await offline.isVisible()) await offline.click();
  const tab = page.getByRole('button', { name: '运行记录', exact: true });
  if (await tab.isVisible() && await tab.getAttribute('aria-pressed') !== 'true') await tab.click();
  const record = page.getByRole('region', { name: '运行记录' });
  await expect(record).toBeVisible();
  return record;
}

export async function expandRecord(page: Page, label: string) {
  const record = await openRunRecord(page);
  const details = record.locator('details').filter({ has: page.locator('summary').filter({ hasText: label }) });
  await expect(details).toHaveCount(1);
  if (await details.getAttribute('open') === null) await details.locator('summary').click();
  return record;
}

export async function closeRecord(page: Page) {
  const closer = page.getByRole('button', { name: '关闭模型响应' });
  if (await closer.isVisible()) await closer.click();
  const offlineCloser = page.getByRole('button', { name: '关闭运行记录' });
  if (await offlineCloser.isVisible()) await offlineCloser.click();
  await page.evaluate(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const rails = document.querySelectorAll('.model-page, aside.model-inspector');
    await Promise.allSettled(Array.from(rails).flatMap(element => element.getAnimations().map(animation => animation.finished)));
  });
}

export async function openModelSource(page: Page) {
  const opener = page.getByRole('button', { name: '打开模型响应' });
  if (await opener.isVisible()) await opener.click();
  const source = page.getByRole('button', { name: '源码', exact: true });
  if (await source.isVisible() && await source.getAttribute('aria-pressed') !== 'true') await source.click();
}

export async function expectChatClean(page: Page) {
  const chat = page.locator('.model-chat');
  await expect(chat.locator('.model-diagnostic, .model-diagnostic-entry, .model-fix-count, [data-testid="model-diagnostic"], [data-testid="model-diagnostic-entry"], [data-testid="model-repair-status"], [data-testid="model-visual-recovery"], [data-testid="model-run-error"]')).toHaveCount(0);
  await expect(chat).not.toContainText('生成诊断');
  await expect(chat).not.toContainText(/模型修复已生效|模型修复未通过校验|模型修复失败|正在请求模型修复|正在校验模型修复|已调整\s*\d+\s*项外观设置|修复耗时/);
}

export async function expectRepair(page: Page, status: string, batch = 1) {
  await expectChatClean(page);
  const record = await expandRecord(page, '逐批修复');
  const selected = record.locator(`[data-testid="model-repair-status"][data-batch="${batch}"]`);
  await expect(selected).toHaveAttribute('data-status', status);
  const labels: Record<string, string> = { pending: '等待修复', candidate: '待校验', applied: '已生效', failed: '修复失败', timeout: '修复超时', rejected: '未通过校验' };
  await expect(selected).toContainText(labels[status]);
  await expect(selected).toContainText('1 个目标');
  await expect(selected.getByRole('cell')).toHaveCount(2);
  return { record, selected };
}
