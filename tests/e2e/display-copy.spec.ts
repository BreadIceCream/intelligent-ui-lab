import { expect, test, type Page } from '@playwright/test';
import { formatNumber } from '../../packages/protocol/src';

type Node = { id: string; type: string; props: Record<string, unknown>; children?: Node[] };

async function apply(page: Page, tree: Node) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
  if (page.viewportSize()!.width < 768) await page.getByRole('button', { name: '收起检查器', exact: true }).click();
}

for (const width of [1280, 375]) {
  test(`业务复制与当前显示精度一致 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === 'http://127.0.0.1:4173' && !url.pathname.startsWith('/api/')
        ? route.continue() : route.abort();
    });
    await page.addInitScript(() => {
      const state = { writes: [] as string[], reject: false };
      Object.assign(window, { clipboardTest: state });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async (text: string) => {
          state.writes.push(text);
          if (state.reject) throw new DOMException('Denied', 'NotAllowedError');
        },
      } });
    });
    await page.goto('/#components');
    const amount = 110 * (0.12 + 0.03 + 0.018);
    expect(amount).toBe(18.479999999999997);
    const data = { tasks: 110, note: '18.479999999999997', id: '00110', rawId: amount };
    const report = (precision: number) => JSON.stringify({ ...data, result: { amount: Number(formatNumber(amount, precision)) } });
    const value = { id: 'amount', type: 'Value', props: { value: amount, precision: 2, prefix: '$' } };
    const tree: Node = { id: 'root', type: 'Box', props: {}, children: [value,
      { id: 'copy', type: 'CopyButton', props: { text: report(value.props.precision), label: '复制结果' } },
    ] };
    await apply(page, tree);
    const preview = page.getByTestId('tree-preview');
    const copy = preview.getByRole('button', { name: '复制结果' });
    const writes = () => page.evaluate(() => (window as any).clipboardTest.writes as string[]);
    await expect(preview.locator('.iui-value')).toHaveText('$18.48');
    expect(await writes()).toEqual([]);
    await copy.click();
    await expect.poll(async () => (await writes()).length).toBe(1);
    expect(JSON.parse((await writes())[0])).toEqual({ ...data, result: { amount: 18.48 } });
    await expect(preview.getByRole('status')).toHaveText('已复制');
    await page.screenshot({ path: info.outputPath('rounded-copy.png') });

    value.props.precision = 1;
    tree.children![1].props.text = report(value.props.precision);
    await apply(page, tree);
    await expect(preview.locator('.iui-value')).toHaveText('$18.5');
    await copy.click();
    await expect.poll(async () => (await writes()).length).toBe(2);
    expect(JSON.parse((await writes())[1])).toEqual({ ...data, result: { amount: 18.5 } });

    const next = 1.23456;
    value.props.value = next;
    value.props.precision = 3;
    tree.children![1].props.text = JSON.stringify({ amount: Number(formatNumber(next, value.props.precision)), id: '00110', rawId: next });
    await apply(page, tree);
    await expect(preview.locator('.iui-value')).toHaveText('$1.235');
    await copy.click();
    await expect.poll(async () => (await writes()).length).toBe(3);
    expect(JSON.parse((await writes())[2])).toEqual({ amount: 1.235, id: '00110', rawId: 1.23456 });

    await page.evaluate(() => { (window as any).clipboardTest.reject = true; });
    await copy.click();
    await expect(preview.getByRole('status')).toHaveText('复制失败');
    await page.waitForTimeout(300);
    expect(await writes()).toHaveLength(4);
    await page.screenshot({ path: info.outputPath('permission-denied.png') });
  });
}
