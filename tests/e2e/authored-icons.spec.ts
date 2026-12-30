import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';
import { closeInspector } from './workspace-layout';
import { respondToSettingsRead } from './settings-read-mock';

const question = '展示自绘图标与可调读数。';
const filledPath = 'M12 3 C17 3 21 7 21 12 C21 17 17 21 12 21 C7 21 3 17 3 12 C3 7 7 3 12 3 Z M9 12 L11 14 L16 9';
const outlinePath = 'M3 16 Q12 2 21 16 M7 17 C9 20 15 20 17 17';
const block = (kind: 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const source = [
  block('js', 'const [level, setLevel] = useState(0);'),
  block('jsx', `<Box>
    <Slider label="图标等级" min={0} max={1} value={level} onChange={setLevel} />
    <Value value={level} unit="级" />
    <Row>
      <Icon label="自绘实心徽记" d="${filledPath}" viewBox="0 0 24 24" fill="currentColor" color={level === 0 ? 'accent' : 'success'} size="lg" tile />
      <Icon label="自绘轮廓徽记" d="${outlinePath}" color="accent" size="lg" tile />
      <Icon label="预置对照" name="check" color="accent" size="lg" tile />
    </Row>
  </Box>`),
].join('');

type Node = { id: string; type: string; props: Record<string, unknown>; children?: Node[] };
const componentTree: Node = { id: 'root', type: 'Box', props: {}, children: [
  { id: 'icon', type: 'Icon', props: { label: '保留徽记', d: filledPath, viewBox: '0 0 24 24', fill: 'currentColor', size: 'lg' } },
  { id: 'input', type: 'Input', props: { label: '保留内容', value: '初始', onChange: 'edit_value' } },
] };

async function installOfflineModel(page: Page) {
  const requests: string[] = [];
  const blocked: string[] = [];
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    const request = route.request();
    if (new URL(request.url()).origin !== 'http://127.0.0.1:4173' || request.method() !== 'POST') return route.abort();
    const body = request.postDataJSON() as { answerId: string; mode: string; protocol: string; question: string };
    requests.push(new URL(request.url()).pathname);
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const compiler = new SourceCompiler(body.answerId, { protocol: 'cfg' });
    const compiled = compiler.append(source);
    const finished = compiler.finish();
    expect(compiled.diagnostic).toBeUndefined();
    expect(compiled.snapshot).toBeDefined();
    expect(finished.diagnostic).toBeUndefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const messages = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: source },
      { type: 'program.snapshot', program: compiled.snapshot },
      ...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []),
      { type: 'answer.complete' },
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: messages.map(event).join('') });
  });
  return { requests, blocked };
}

async function inspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function submitTree(page: Page, tree: Node) {
  await inspector(page);
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree, null, 2));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
}

for (const [width, theme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`离线模型回答中的自绘和预置图标联动 ${width}px ${theme}`, async ({ page }, info) => {
    const network = await installOfflineModel(page);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    await expect(page.getByTestId('model-status')).toHaveText('已完成', { timeout: 30_000 });
    const preview = page.getByTestId('model-preview');
    const filled = preview.getByRole('img', { name: '自绘实心徽记', exact: true });
    const outline = preview.getByRole('img', { name: '自绘轮廓徽记', exact: true });
    const preset = preview.getByRole('img', { name: '预置对照', exact: true });
    for (const icon of [filled, outline, preset]) {
      await expect(icon).toBeVisible();
      await expect(icon).not.toHaveAttribute('tabindex', '0');
      await expect(icon.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      await expect(icon.locator('svg')).toHaveAttribute('focusable', 'false');
    }
    const filledSvg = filled.locator('svg');
    const filledGeometry = filledSvg.locator('path');
    await expect(filledSvg).toHaveAttribute('viewBox', '0 0 24 24');
    await expect(filledGeometry).toHaveAttribute('d', filledPath);
    await expect(filledGeometry).toHaveAttribute('fill', 'currentColor');
    const outlineSvg = outline.locator('svg');
    const outlineGeometry = outlineSvg.locator('path');
    await expect(outlineSvg).toHaveAttribute('viewBox', '0 0 24 24');
    await expect(outlineGeometry).toHaveAttribute('d', outlinePath);
    await expect(outlineGeometry).toHaveAttribute('fill', 'none');
    await expect(outlineGeometry).toHaveAttribute('stroke', 'currentColor');
    const geometryBox = await filledGeometry.evaluate(el => {
      const box = (el as SVGGraphicsElement).getBBox();
      return { width: box.width, height: box.height };
    });
    expect(geometryBox.width).toBeGreaterThan(0);
    expect(geometryBox.height).toBeGreaterThan(0);
    const sizes = await Promise.all([filledSvg, outlineSvg, preset.locator('svg')].map(icon => icon.boundingBox()));
    expect(sizes.every(Boolean)).toBe(true);
    expect(sizes[0]!.width).toBeGreaterThan(0);
    expect(sizes[0]!.height).toBeGreaterThan(0);
    expect(sizes[0]!.width).toBeCloseTo(sizes[2]!.width, 1);
    expect(sizes[0]!.height).toBeCloseTo(sizes[2]!.height, 1);
    expect(sizes[1]!.width).toBeCloseTo(sizes[2]!.width, 1);
    await expect(filled).toHaveAttribute('data-color', 'accent');
    const beforeColor = await filled.evaluate(el => getComputedStyle(el).color);
    const slider = preview.getByRole('slider', { name: '图标等级' });
    await expect(slider).toHaveValue('0');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('1');
    await expect(preview.locator('.iui-value')).toHaveText('1 级');
    await expect(filled).toHaveAttribute('data-color', 'success');
    await expect.poll(() => filled.evaluate(el => getComputedStyle(el).color)).not.toBe(beforeColor);
    await expect(filledGeometry).toHaveAttribute('d', filledPath);
    await expect(outlineGeometry).toHaveAttribute('d', outlinePath);
    await expect(preview.locator('svg use, svg image, svg foreignObject')).toHaveCount(0);
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await preview.screenshot({ path: info.outputPath(`authored-icon-${width}-${theme}.png`), animations: 'disabled' });
    expect(network.blocked).toEqual([]);
  });
}

test('组件预览拒绝非法图标来源并保留有效图形与已输入内容', async ({ page }, info) => {
  const blocked: string[] = [];
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.setViewportSize({ width: 375, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#components');
  await submitTree(page, componentTree);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await closeInspector(page);
  const preview = page.getByTestId('tree-preview');
  const icon = preview.getByRole('img', { name: '保留徽记' });
  const path = icon.locator('svg path');
  const input = preview.getByRole('textbox', { name: '保留内容' });
  await expect(path).toHaveAttribute('d', filledPath);
  await input.fill('用户已编辑');
  const invalidSources: Array<{ props: Record<string, unknown>; field: RegExp }> = [
    { props: { label: '非法标签', d: '<path d="M0 0" />' }, field: /\.props\.d\b/ },
    { props: { label: '非法外链', d: 'https://example.invalid/icon.svg' }, field: /\.props\.d\b/ },
    { props: { label: '缺少来源' }, field: /\.props\.name\b/ },
    { props: { label: '重复来源', name: 'check', d: filledPath }, field: /\.props\.d\b/ },
  ];
  for (const { props, field } of invalidSources) {
    const invalid = structuredClone(componentTree);
    invalid.children![0].props = props;
    await submitTree(page, invalid);
    await expect(page.getByRole('alert').locator('code').first()).toHaveText(field);
    await closeInspector(page);
    await expect(icon).toBeVisible();
    await expect(path).toHaveAttribute('d', filledPath);
    await expect(input).toHaveValue('用户已编辑');
  }
  await input.fill('仍可操作');
  await expect(input).toHaveValue('仍可操作');
  expect(blocked).toEqual([]);
  await preview.screenshot({ path: info.outputPath('authored-icon-rejected.png'), animations: 'disabled' });
});
