import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const types = ['Box', 'Row', 'Grid', 'Card', 'List', 'Disclosure', 'Divider', 'Heading', 'Text', 'Markdown', 'Image', 'Icon', 'Avatar', 'Badge', 'CodeBlock', 'Value', 'Progress', 'Table', 'BarChart', 'LineChart', 'Button', 'Slider', 'Stepper', 'Input', 'Textarea', 'Checkbox', 'Switch', 'Select', 'RadioGroup', 'SegmentedControl'];
type Node = { id: string; type: string; props: Record<string, any>; children?: Node[] };
const preview = (page: Page) => page.getByTestId('tree-preview');
const preset = (page: Page, name: '默认' | '自定义') => page.getByRole('group', { name: '样本外观' }).getByRole('button', { name, exact: true });
async function choose(page: Page, name: string) {
  const menu = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name, exact: true }).click();
}
async function inspector(page: Page) {
  const open = page.getByRole('button', { name: '打开检查器', exact: true });
  if (await open.isVisible()) await open.click();
}
async function closeInspector(page: Page) {
  const close = page.getByRole('button', { name: '收起检查器', exact: true });
  if (await close.isVisible()) await close.click();
}
async function source(page: Page): Promise<Node> {
  await inspector(page);
  return JSON.parse(await page.getByRole('textbox', { name: '节点树 JSON' }).inputValue());
}
async function apply(page: Page, tree: Node) {
  await inspector(page);
  await page.getByRole('textbox', { name: '节点树 JSON' }).fill(JSON.stringify(tree, null, 2));
  await page.getByRole('button', { name: '应用到预览', exact: true }).click();
}
async function event(page: Page) {
  await inspector(page);
  return JSON.parse((await page.getByTestId('latest-event').innerText()).trim());
}
async function evidence(page: Page) {
  return preview(page).evaluate(root => Array.from([root, ...root.querySelectorAll('*')]).filter(el => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }).map(el => {
    const css = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const base = root.getBoundingClientRect();
    return {
      tag: el.tagName, text: (el.textContent ?? '').trim().slice(0, 100),
      x: Math.round((rect.x - base.x) * 100) / 100, y: Math.round((rect.y - base.y) * 100) / 100,
      width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100,
      color: css.color, background: css.backgroundColor, border: css.border, borderTop: css.borderTop, radius: css.borderRadius,
      display: css.display, grid: css.gridTemplateColumns, align: css.alignItems, justify: css.justifyContent,
      wrap: css.flexWrap, gap: css.gap, padding: css.padding, font: css.fontSize, line: css.lineHeight,
      weight: css.fontWeight, textAlign: css.textAlign, whiteSpace: css.whiteSpace, listStyle: css.listStyleType,
      opacity: css.opacity, stroke: css.stroke, fill: css.fill,
    };
  }));
}
function meaning(tree: Node): unknown {
  const keys = ['label', 'content', 'onChange', 'onClick', 'value', 'checked', 'options', 'asset', 'alt', 'name', 'code', 'language', 'caption', 'labels', 'values', 'unit'];
  const props = Object.fromEntries(keys.filter(key => key in tree.props).map(key => [key, tree.props[key]]));
  if (tree.type === 'Table') { props.rows = tree.props.rows; props.columns = tree.props.columns; }
  return { id: tree.id, type: tree.type, props, children: tree.children?.map(meaning) };
}
const featureSpecs: Record<string, [string, string[]][]> = {
  Box: [['.iui-box', ['padding', 'gap', 'justifyItems', 'borderTopWidth', 'borderRadius', 'backgroundColor']]],
  Card: [['.iui-card', ['padding', 'gap', 'justifyItems', 'borderTopWidth', 'borderRadius', 'backgroundColor']]],
  Row: [['.iui-row', ['padding', 'gap', 'alignItems', 'justifyContent', 'flexWrap']]],
  Grid: [['.iui-grid', ['padding', 'gap', 'gridTemplateColumns']]],
  Text: [['.iui-text', ['color', 'fontSize', 'fontWeight', 'textAlign']]],
  Heading: [['.iui-heading', ['tag', 'textAlign']]],
  Markdown: [['.iui-markdown > * + *', ['marginTop']]],
  Divider: [['.iui-divider', ['borderTopStyle', 'borderTopWidth']]],
  List: [['.iui-list', ['listStyleType', 'paddingLeft']], ['.iui-list > li:nth-child(2)', ['marginTop']]],
  Disclosure: [['.iui-disclosure', ['borderTopWidth', 'borderRadius', 'backgroundColor']], ['.iui-disclosure > summary', ['fontSize']]],
  Image: [['.iui-image', ['width', 'borderRadius']]],
  Icon: [['.iui-icon', ['color']], ['.iui-icon svg', ['width', 'height']]],
  Avatar: [['.iui-avatar', ['width', 'height', 'borderRadius']]],
  Badge: [['.iui-badge', ['fontSize', 'padding', 'borderTopWidth', 'backgroundColor']]],
  CodeBlock: [['.iui-code-block pre', ['fontSize', 'whiteSpace']]],
  Table: [['.iui-table td', ['padding', 'textAlign']], ['.iui-table td:nth-child(2)', ['textAlign']], ['.iui-table tbody tr:nth-child(2)', ['backgroundColor']]],
  BarChart: [['.iui-chart', ['gridCount']], ['.iui-chart-bar', ['fill']]],
  LineChart: [['.iui-chart', ['gridCount']], ['.iui-chart-line', ['stroke']]],
  Value: [['.iui-value', ['fontSize', 'fontWeight']]],
  Progress: [['.iui-progress progress', ['height']]],
  Button: [['.iui-button', ['width', 'height', 'backgroundColor', 'iconCount']]],
  Slider: [['.iui-slider input', ['height']]],
  Stepper: [['.iui-stepper button', ['width', 'height']]],
  Input: [['.iui-field input', ['height']]],
  Textarea: [['.iui-field textarea', ['height']]],
  Checkbox: [['.iui-checkbox input', ['width', 'height']]],
  Switch: [['.iui-switch-track', ['width', 'height']]],
  Select: [['.iui-select-trigger', ['height']]],
  RadioGroup: [['.iui-choice-options', ['display', 'gridTemplateColumns', 'flexDirection', 'firstLabelX', 'secondLabelX']], ['.iui-choice input', ['width', 'height']]],
  SegmentedControl: [['.iui-choice-options', ['width']], ['.iui-choice label', ['width', 'height']]],
};
async function features(page: Page, type: string) {
  return preview(page).evaluate((root, specs) => Object.fromEntries(specs.map(([selector, keys]) => {
    const el = root.querySelector(selector);
    if (!el) throw new Error(`Missing feature element ${selector}`);
    const css = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return [selector, Object.fromEntries(keys.map(key => [key,
      key === 'width' || key === 'height' ? Math.round(rect[key] * 100) / 100 :
      key === 'tag' ? el.tagName : key === 'gridCount' ? el.querySelectorAll('.iui-chart-gridline').length :
      key === 'firstLabelX' || key === 'secondLabelX' ? el.querySelectorAll('label')[key === 'firstLabelX' ? 0 : 1]?.getBoundingClientRect().x :
      key === 'iconCount' ? el.querySelectorAll('svg').length : css[key as keyof CSSStyleDeclaration],
    ]))];
  })), featureSpecs[type]);
}
function assertFeatures(type: string, base: Record<string, any>, custom: Record<string, any>) {
  expect(custom, `${type}: relevant computed features must change`).not.toEqual(base);
  if (type === 'Divider') {
    expect(custom['.iui-divider'].borderTopStyle).toBe('dashed');
    expect(parseFloat(custom['.iui-divider'].borderTopWidth)).toBeGreaterThan(parseFloat(base['.iui-divider'].borderTopWidth));
  }
  if (type === 'List') expect(custom['.iui-list'].listStyleType).toBe('none');
  if (type === 'Grid') expect(custom['.iui-grid'].gridTemplateColumns.trim().split(/\s+/)).toHaveLength(1);
  if (type === 'Row') expect(custom['.iui-row']).toMatchObject({ alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' });
  if (type === 'Text') expect(custom['.iui-text'].textAlign).toBe('center');
  if (type === 'Heading') expect(custom['.iui-heading']).toMatchObject({ tag: 'H1', textAlign: 'center' });
  if (type === 'CodeBlock') expect(custom['.iui-code-block pre'].whiteSpace).toBe('pre-wrap');
  if (type === 'Table') {
    expect(custom['.iui-table td'].textAlign).toBe('start');
    expect(custom['.iui-table td:nth-child(2)'].textAlign).toBe('end');
  }
  if (type === 'BarChart' || type === 'LineChart') {
    expect(base['.iui-chart'].gridCount).toBeGreaterThan(0);
    expect(custom['.iui-chart'].gridCount).toBe(0);
  }
  if (type === 'Image') expect(custom['.iui-image'].width).toBeLessThan(base['.iui-image'].width);
  if (type === 'Button') expect(custom['.iui-button'].iconCount).toBeGreaterThan(base['.iui-button'].iconCount);
  if (type === 'RadioGroup') expect(custom['.iui-choice-options'].secondLabelX).toBeGreaterThan(custom['.iui-choice-options'].firstLabelX);
}
const interactive = new Set(['Button', 'Slider', 'Stepper', 'Input', 'Textarea', 'Checkbox', 'Switch', 'Select', 'RadioGroup', 'SegmentedControl']);
async function interact(page: Page, tree: Node) {
  const p = tree.props;
  let expected: Record<string, unknown>;
  if (tree.type === 'Button') {
    await preview(page).getByRole('button', { name: p.label, exact: true }).click();
    expected = { type: 'click', nodeId: tree.id, eventId: p.onClick };
  } else if (tree.type === 'Slider') {
    const control = preview(page).getByRole('slider', { name: p.label });
    await control.focus();
    await page.keyboard.press('ArrowRight');
    const value = Number(await control.inputValue());
    expect(value).toBeGreaterThan(p.value);
    if (p.step === 4) expect(value).toBe(96);
    expected = { type: 'change', nodeId: tree.id, eventId: p.onChange, value };
  } else if (tree.type === 'Stepper') {
    await preview(page).getByRole('button', { name: `增加${p.label}` }).click();
    expected = { type: 'change', nodeId: tree.id, eventId: p.onChange, value: p.value + 1 };
  } else if (tree.type === 'Input' || tree.type === 'Textarea') {
    const value = tree.type === 'Input' ? '测试咖啡' : '第一行\n第二行';
    await preview(page).getByRole('textbox', { name: p.label }).fill(value);
    expected = { type: 'input', nodeId: tree.id, eventId: p.onChange, value };
  } else if (tree.type === 'Checkbox' || tree.type === 'Switch') {
    await preview(page).getByRole(tree.type === 'Checkbox' ? 'checkbox' : 'switch', { name: p.label }).click();
    expected = { type: 'check', nodeId: tree.id, eventId: p.onChange, value: !p.checked };
  } else {
    const option = (p.options as Array<string | { label: string; value: string }>).map(item => typeof item === 'string' ? { label: item, value: item } : item).find(item => item.value !== p.value)!;
    const { label, value } = option;
    if (tree.type === 'Select') {
      await preview(page).getByRole('combobox', { name: p.label }).click();
      await page.getByRole('option', { name: label, exact: true }).click();
    } else {
      await preview(page).getByRole('radio', { name: label, exact: true }).click();
    }
    expected = { type: 'select', nodeId: tree.id, eventId: p.onChange, value };
  }
  expect(await event(page)).toEqual(expected);
}
async function checkDisabled(page: Page, tree: Node) {
  const disabled = structuredClone(tree);
  disabled.props.disabled = true;
  await apply(page, disabled);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const controls = preview(page).locator('input,textarea,button');
  expect(await controls.count()).toBeGreaterThan(0);
  for (const control of await controls.all()) await expect(control).toBeDisabled();
  const box = (await controls.first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('event-count')).toHaveText('0');
}

for (const [width, theme] of [[1280, 'light'], [375, 'dark']] as const) {
  test(`三十对属性样本：${width}px ${theme}`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/#components');
    const results: Record<string, unknown> = {};
    for (const type of types) {
      await choose(page, type);
      await expect(preset(page, '默认')).toHaveAttribute('aria-pressed', 'true');
      const pair: Record<string, unknown> = {};
      for (const appearance of ['默认', '自定义'] as const) {
        await preset(page, appearance).click();
        await expect(preset(page, appearance)).toHaveAttribute('aria-pressed', 'true');
        const tree = await source(page);
        expect(tree.type).toBe(type);
        await expect(preview(page)).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await closeInspector(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        if (type === 'Disclosure') {
          const details = preview(page).locator('details');
          await details.locator(':scope > summary').click();
          await expect(details).toHaveAttribute('open', '');
        }
        const width = (await preview(page).boundingBox())!.width;
        const specific = await features(page, type);
        const metrics = await evidence(page);
        const path = testInfo.outputPath('screenshots', type, `${appearance}.png`);
        mkdirSync(dirname(path), { recursive: true });
        await preview(page).screenshot({ path, animations: 'disabled' });
        let menu: unknown;
        if (type === 'Select') {
          await preview(page).getByRole('combobox', { name: tree.props.label }).click();
          const list = page.getByRole('listbox');
          await expect(list).toBeVisible();
          await expect(list.getByRole('option', { selected: true })).toHaveCount(1);
          menu = await list.evaluate(el => ({ fontSize: getComputedStyle(el).fontSize, height: el.getBoundingClientRect().height }));
          await page.screenshot({ path: testInfo.outputPath('screenshots', type, `${appearance}-menu.png`), animations: 'disabled' });
          await page.keyboard.press('Escape');
        }
        pair[appearance] = { root: tree, metrics, specific, previewWidth: width, menu };
        if (type === 'Disclosure') {
          const details = preview(page).locator('details');
          await details.locator(':scope > summary').click();
        }
        if (interactive.has(type)) {
          await interact(page, tree);
          await checkDisabled(page, tree);
        }
      }
      const a = pair['默认'] as { root: Node; metrics: Array<{ text: string }>; specific: Record<string, any>; previewWidth: number };
      const b = pair['自定义'] as { root: Node; metrics: Array<{ text: string }>; specific: Record<string, any>; previewWidth: number };
      expect(b.previewWidth, `${type}: compare at the same available width`).toBeCloseTo(a.previewWidth, 1);
      expect(meaning(b.root), `${type}: contents and bindings stay comparable`).toEqual(meaning(a.root));
      assertFeatures(type, a.specific, b.specific);
      const visual = (items: Array<{ text: string }>) => items.map(({ text, ...styles }) => styles);
      expect(JSON.stringify(visual(a.metrics)), `${type}: computed styles or geometry should differ`).not.toBe(JSON.stringify(visual(b.metrics)));
      results[type] = pair;
      writeFileSync(testInfo.outputPath(`computed-${width}-${theme}.json`), JSON.stringify(results, null, 2));
    }
  });
}

test('语义属性组合联动、非法输入隔离及修复', async ({ page }, testInfo) => {
  await page.goto('/#components');
  const tree: Node = { id: 'root', type: 'Box', props: { padding: 'lg', gap: 'sm', radius: 'lg', surface: 'subtle', border: true }, children: [
    { id: 'slider', type: 'Slider', props: { label: '调节份量', value: 20, min: 0, max: 100, step: 4, size: 'lg', tone: 'accent', onChange: 'update_amount' } },
    { id: 'result', type: 'Value', props: { source: 'slider', scale: 2, unit: '份', size: 'lg' } },
    { id: 'action', type: 'Button', props: { label: '记录结果', onClick: 'record_result', variant: 'secondary', icon: 'check' } },
  ] };
  await apply(page, tree);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const box = preview(page).locator('.iui-box').first();
  const styles = await box.evaluate(el => ({ padding: getComputedStyle(el).padding, border: getComputedStyle(el).borderStyle, radius: getComputedStyle(el).borderRadius }));
  const slider = preview(page).getByRole('slider', { name: '调节份量' });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('24');
  await expect(preview(page).locator('.iui-value')).toHaveText('48 份');
  expect(await event(page)).toEqual({ type: 'change', nodeId: 'slider', eventId: 'update_amount', value: 24 });
  for (const field of ['step', 'style', 'icon', 'size'] as const) {
    const invalid = structuredClone(tree);
    if (field === 'step') invalid.children![0].props.step = -1;
    if (field === 'style') invalid.props.style = { color: 'red' };
    if (field === 'icon') invalid.children![2].props.icon = 'unregistered';
    if (field === 'size') invalid.children![0].props.size = 'xl';
    await apply(page, invalid);
    await expect(page.getByRole('alert')).toContainText(field);
    await expect(slider).toHaveValue('24');
    await expect(preview(page).locator('.iui-value')).toHaveText('48 份');
  }
  await preview(page).getByRole('button', { name: '记录结果' }).click();
  expect(await event(page)).toEqual({ type: 'click', nodeId: 'action', eventId: 'record_result' });
  await apply(page, tree);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(slider).toHaveValue('20');
  expect(await box.evaluate(el => ({ padding: getComputedStyle(el).padding, border: getComputedStyle(el).borderStyle, radius: getComputedStyle(el).borderRadius }))).toEqual(styles);
  await preview(page).screenshot({ path: testInfo.outputPath('combination.png'), animations: 'disabled' });
});

test('自定义预设编辑还原、切换与 200% 缩放', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto('/#components');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await choose(page, 'Text');
  await preset(page, '自定义').click();
  const original = await source(page);
  const edited = structuredClone(original);
  edited.props.content = '修改后的长中文内容用于检查窄屏放大时仍能够正常换行和阅读。';
  await apply(page, edited);
  await expect(preview(page)).toContainText(edited.props.content);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole('button', { name: '还原样本' }).click();
  await expect(preview(page)).toContainText(original.props.content);
  await expect(preset(page, '自定义')).toHaveAttribute('aria-pressed', 'true');
  await choose(page, 'Disclosure');
  await expect(preset(page, '默认')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await preview(page).locator('summary').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
