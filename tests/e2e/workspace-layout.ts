import type { Page } from '@playwright/test';

// 几何对照与指针坐标需要稳定的可用宽度，仅等待工作区本身的过渡。
export async function waitForWorkspaceLayout(page: Page) {
  await page.locator('.workspace').evaluate(async area => {
    await Promise.all(area.getAnimations().map(animation => animation.finished));
  });
}

export async function closeInspector(page: Page) {
  const close = page.getByRole('button', { name: '收起检查器', exact: true });
  if (await close.isVisible()) await close.click();
  await waitForWorkspaceLayout(page);
}
