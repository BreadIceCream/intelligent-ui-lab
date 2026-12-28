import { expect, test, type Locator, type Page } from '@playwright/test';

const preview = (page: Page) => page.getByTestId('tree-preview');

async function choose(page: Page, name: string) {
  const menu = page.getByRole('button', { name: '打开组件目录', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name, exact: true }).click();
}

type Color = [number, number, number, number];
function color(value: string): Color {
  const match = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  if (!match) throw new Error(`Cannot compare computed color: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : Number(match[4])];
}
function composite(foreground: Color, background: Color): Color {
  return [0, 1, 2].map(i => foreground[i] * foreground[3] + background[i] * (1 - foreground[3])).concat(1) as Color;
}
function contrast(a: Color, b: Color) {
  const luminance = (c: Color) => c.slice(0, 3).map(n => n / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
    .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (x + 0.05) / (y + 0.05);
}

async function tokenAndSurface(locator: Locator) {
  return locator.evaluate(el => {
    const raw = getComputedStyle(el).getPropertyValue('--iui-track-edge').trim();
    const probe = document.createElement('span');
    probe.style.color = raw;
    el.parentElement!.appendChild(probe);
    const edge = getComputedStyle(probe).color;
    probe.remove();
    return { raw, edge, surface: getComputedStyle(document.documentElement).backgroundColor };
  });
}

// Sample 20–40% of the track: the Slider thumb is at 92%, and the RangeSlider
// sample is 90–96 within 80–100, so its selected segment begins at 50%.
// Chromium does not reliably expose native range pseudo-element styles through getComputedStyle.
async function edgePixels(page: Page, locator: Locator, edge: Color) {
  const png = await locator.screenshot({ animations: 'disabled' });
  return page.evaluate(async ({ data, edge }) => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let y = 0; y < image.height; y++) for (let x = Math.floor(image.width * 0.2); x < image.width * 0.4; x++) {
      const i = (y * image.width + x) * 4;
      if ([0, 1, 2].every(k => Math.abs(image.data[i + k] - edge[k]) <= 12)) count++;
    }
    return count;
  }, { data: png.toString('base64'), edge });
}

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    return url.origin === 'http://127.0.0.1:4173' && !url.pathname.startsWith('/api/') && !['fetch', 'xhr'].includes(request.resourceType())
      ? route.continue() : route.abort();
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`开关对齐、受控状态和焦点 ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'no-preference' });
    await page.goto('/#components');
    await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
    await choose(page, 'Switch');
    const root = preview(page), sw = root.getByRole('switch', { name: '显示水温提醒' });
    const track = root.locator('.iui-switch-track');
    await expect(sw).not.toBeChecked();
    const off = await track.evaluate(el => {
      const t = getComputedStyle(el), k = getComputedStyle(el, '::after'), r = el.getBoundingClientRect();
      const matrix = k.transform === 'none' ? new DOMMatrix() : new DOMMatrix(k.transform);
      return { track: t.backgroundColor, knob: k.backgroundColor, height: r.height,
        center: parseFloat(t.borderTopWidth) + parseFloat(k.top) + matrix.m42 + parseFloat(k.height) / 2,
        x: matrix.m41, width: r.width, knobWidth: parseFloat(k.width) };
    });
    expect(contrast(color(off.knob), color(off.track))).toBeGreaterThanOrEqual(3);
    expect(Math.abs(off.center - off.height / 2)).toBeLessThanOrEqual(0.25);
    expect(off.x).toBeCloseTo(0, 1);
    expect(off.width).toBeCloseTo(48, 0);
    expect(off.height).toBeCloseTo(28.5, 0);
    await root.screenshot({ path: info.outputPath(`switch-off-${scheme}.png`), animations: 'disabled' });
    await sw.click();
    await expect(sw).toBeChecked();
    await expect.poll(() => track.evaluate(el => {
      const transform = getComputedStyle(el, '::after').transform;
      return transform === 'none' ? 0 : new DOMMatrix(transform).m41;
    })).toBeCloseTo(off.width - off.height, 1);
    const on = await track.evaluate(el => {
      const t = getComputedStyle(el), k = getComputedStyle(el, '::after'), r = el.getBoundingClientRect();
      const matrix = k.transform === 'none' ? new DOMMatrix() : new DOMMatrix(k.transform);
      return { track: t.backgroundColor, knob: k.backgroundColor, height: r.height,
        center: parseFloat(t.borderTopWidth) + parseFloat(k.top) + matrix.m42 + parseFloat(k.height) / 2 };
    });
    expect(contrast(color(on.knob), color(on.track))).toBeGreaterThanOrEqual(3);
    expect(Math.abs(on.center - on.height / 2)).toBeLessThanOrEqual(0.25);
    const pointerOutline = await track.evaluate(el => getComputedStyle(el).outlineStyle);
    expect(pointerOutline).toBe('none');
    await sw.click();
    await expect(sw).not.toBeChecked();
    await page.keyboard.press('Tab');
    await sw.focus();
    await expect(sw).toBeFocused();
    const focus = await track.evaluate(el => ({ outline: getComputedStyle(el).outlineStyle, width: getComputedStyle(el).outlineWidth }));
    expect(focus.outline).not.toBe('none');
    expect(parseFloat(focus.width)).toBeGreaterThan(0);
    await page.keyboard.press('Space');
    await expect(sw).toBeChecked();
    await sw.click(); await sw.click();
    await expect(sw).toBeChecked();
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const duration = await track.evaluate(el => getComputedStyle(el, '::after').transitionDuration);
    expect(duration.split(',').every(value => parseFloat(value) === 0)).toBe(true);
    await sw.click();
    await expect(sw).not.toBeChecked();
    const position = () => track.evaluate(el => {
      const t = getComputedStyle(el), k = getComputedStyle(el, '::after'), r = el.getBoundingClientRect();
      const matrix = k.transform === 'none' ? new DOMMatrix() : new DOMMatrix(k.transform);
      return { x: matrix.m41, center: parseFloat(t.borderTopWidth) + parseFloat(k.top) + matrix.m42 + parseFloat(k.height) / 2, height: r.height };
    });
    const reducedOff = await position();
    expect(reducedOff.x).toBeCloseTo(0, 1);
    expect(Math.abs(reducedOff.center - reducedOff.height / 2)).toBeLessThanOrEqual(0.25);
    await sw.click();
    await expect(sw).toBeChecked();
    const reducedOn = await position();
    expect(reducedOn.x).toBeCloseTo(off.width - off.height, 1);
    expect(Math.abs(reducedOn.center - reducedOn.height / 2)).toBeLessThanOrEqual(0.25);
  });

  test(`增强对比下的表单边界 ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, contrast: 'more', reducedMotion: 'reduce' });
    await page.goto('/#components');
    await choose(page, 'Input');
    const input = preview(page).getByRole('textbox', { name: '咖啡豆名称' });
    const field = await input.evaluate(el => {
      const s = getComputedStyle(el);
      return { border: s.borderColor, background: s.backgroundColor };
    });
    expect(contrast(composite(color(field.border), color(field.background)), color(field.background))).toBeGreaterThanOrEqual(3);
    await input.screenshot({ path: info.outputPath(`input-${scheme}.png`) });
    await input.click();
    expect(await input.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none');

    await choose(page, 'Slider');
    const slider = preview(page).getByRole('slider', { name: '冲煮水温' });
    const sliderEdge = await tokenAndSurface(slider);
    expect(sliderEdge.raw).not.toBe('');
    expect(contrast(color(sliderEdge.edge), color(sliderEdge.surface))).toBeGreaterThanOrEqual(3);
    expect(await edgePixels(page, slider, color(sliderEdge.edge))).toBeGreaterThan(5);
    await slider.screenshot({ path: info.outputPath(`slider-${scheme}.png`) });
    await expect(slider).toHaveValue('92');
    await slider.focus(); await page.keyboard.press('ArrowRight'); await expect(slider).toHaveValue('93');

    await choose(page, 'RangeSlider');
    const range = preview(page).locator('.iui-range-track');
    await expect(range).toBeVisible();
    const rangeEdge = await tokenAndSurface(range);
    expect(rangeEdge.raw).not.toBe('');
    expect(contrast(color(rangeEdge.edge), color(rangeEdge.surface))).toBeGreaterThanOrEqual(3);
    expect(await edgePixels(page, range, color(rangeEdge.edge))).toBeGreaterThan(5);
    await range.screenshot({ path: info.outputPath(`range-${scheme}.png`) });
    await expect(preview(page).getByRole('slider')).toHaveCount(2);

    await choose(page, 'SegmentedControl');
    const selected = preview(page).locator('.iui-choice[data-segmented="true"] input:checked + span');
    await expect(selected).toBeVisible();
    const segment = await selected.evaluate(el => {
      const s = getComputedStyle(el), surface = getComputedStyle(document.documentElement).backgroundColor;
      return { border: s.borderColor, background: s.backgroundColor, surface };
    });
    const segmentBackground = composite(color(segment.background), color(segment.surface));
    expect(contrast(composite(color(segment.border), segmentBackground), segmentBackground)).toBeGreaterThanOrEqual(3);
    await selected.screenshot({ path: info.outputPath(`selected-${scheme}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
  test(`强制颜色沿用系统色并可切换 ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.emulateMedia({ colorScheme: scheme, forcedColors: 'active' });
    await page.goto('/#components');
    await choose(page, 'Switch');
    const sw = preview(page).getByRole('switch', { name: '显示水温提醒' });
    const track = preview(page).locator('.iui-switch-track');
    const colors = await track.evaluate(el => {
      const probe = document.createElement('span');
      el.appendChild(probe);
      const system = (name: string) => { probe.style.color = name; return getComputedStyle(probe).color; };
      const result = { canvas: system('Canvas'), text: system('ButtonText'), highlight: system('Highlight'),
        bg: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderColor,
        knob: getComputedStyle(el, '::after').backgroundColor };
      probe.remove(); return result;
    });
    expect(colors.bg).toBe(colors.canvas);
    expect(colors.border).toBe(colors.text);
    expect(colors.knob).toBe(colors.text);
    await track.screenshot({ path: info.outputPath(`forced-off-${scheme}.png`), animations: 'disabled' });
    await sw.click(); await expect(sw).toBeChecked();
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(colors.highlight);
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).borderColor)).toBe(colors.highlight);
    await page.keyboard.press('Tab'); await sw.focus(); await page.keyboard.press('Space'); await expect(sw).not.toBeChecked();
    await choose(page, 'RangeSlider');
    await expect(preview(page).getByRole('slider')).toHaveCount(2);
    await expect(preview(page).locator('.iui-range-track')).toBeVisible();
    await choose(page, 'Input');
    await expect(preview(page).getByRole('textbox', { name: '咖啡豆名称' })).toBeVisible();
  });

}
