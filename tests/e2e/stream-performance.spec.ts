import { expect, test, type Locator } from '@playwright/test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { cpus, platform, release } from 'node:os';
import { join } from 'node:path';

test.use({ trace: 'on' });
test.setTimeout(90_000);

function sourceIdentity() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });
  const diff = execFileSync('git', ['diff', '--binary', 'HEAD'], { maxBuffer: 32 * 1024 * 1024 });
  const runtimeDir = join(process.cwd(), 'packages', 'runtime', 'src');
  const runtimeHash = createHash('sha256');
  for (const name of readdirSync(runtimeDir).filter(name => name.endsWith('.ts')).sort()) runtimeHash.update(name).update(readFileSync(join(runtimeDir, name)));
  return { projectRoot: process.cwd(), runtimeHash: runtimeHash.digest('hex'), head, dirty: status.length > 0, statusHash: createHash('sha256').update(status).digest('hex'), diffHash: createHash('sha256').update(diff).digest('hex') };
}

async function point(control: Locator, value: number) {
  const rect = (await control.boundingBox())!;
  const thumb = await control.evaluate(el => {
    const raw = getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size').trim();
    return raw.endsWith('rem') ? parseFloat(raw) * parseFloat(getComputedStyle(document.documentElement).fontSize) : parseFloat(raw);
  });
  const size = Number.isFinite(thumb) ? thumb : 14;
  return { x: rect.x + size / 2 + (rect.width - size) * value / 100, y: rect.y + rect.height / 2 };
}

test('真实本地流早期输入与 30 次交互的结果更新和绘制机会', async ({ page, browser }, testInfo) => {
  const identityBefore = sourceIdentity();
  const requests: string[] = [];
  const blocked: string[] = [];
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/')) requests.push(path);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || (url.pathname.startsWith('/api/') && !['/api/replay', '/api/resume'].includes(url.pathname))) {
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#stream');
  await page.getByRole('combobox', { name: '场景' }).click();
  await page.getByRole('option', { name: '温度换算', exact: true }).click();
  await page.getByRole('combobox', { name: '切分方式' }).click();
  await page.getByRole('option', { name: '按阶段', exact: true }).click();
  await page.getByRole('button', { name: '开始回放', exact: true }).click();
  await expect(page.getByTestId('stream-status')).toHaveText('已暂停', { timeout: 30_000 });
  await expect(page.getByTestId('stream-version')).toHaveText('V2');
  const root = page.getByTestId('stream-preview');
  const slider = root.getByRole('slider', { name: '摄氏温度' });
  const output = root.locator('.iui-value');
  await expect(slider).toHaveValue('20');
  await expect(output).toHaveCount(0);
  const a = await point(slider, 20), b = await point(slider, 30);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  await expect(slider).toHaveValue('30');
  await slider.evaluate(el => { (window as any).__performanceSlider = el; });
  await root.evaluate(element => {
    const samples: string[] = [];
    const observer = new MutationObserver(() => {
      const value = element.querySelector('.iui-value');
      if (value) samples.push(value.textContent?.trim() ?? '');
    });
    observer.observe(element, { subtree: true, childList: true, characterData: true });
    (window as any).__firstResult = { samples, observer };
  });
  await page.getByRole('button', { name: '继续', exact: true }).click();
  await expect(page.getByTestId('stream-status')).toHaveText('已完成', { timeout: 30_000 });
  await expect(page.getByTestId('stream-version')).toHaveText('V4');
  await expect(output).toHaveText('86 °F');
  const firstResult = await page.evaluate(() => {
    const trace = (window as any).__firstResult;
    trace.observer.disconnect();
    return trace.samples as string[];
  });
  expect(firstResult[0]).toBe('86 °F');
  expect(await slider.evaluate(el => el === (window as any).__performanceSlider)).toBe(true);
  await slider.focus();
  await root.evaluate(element => {
    type Sample = { value: number; expected: number; domMs: number; frameOpportunityMs: number };
    const input = element.querySelector<HTMLInputElement>('input[type="range"]')!;
    const value = element.querySelector('.iui-value')!;
    const state: { pending: null | { at: number; value: number }; samples: Sample[]; observer?: MutationObserver } = { pending: null, samples: [] };
    input.addEventListener('input', () => { state.pending = { at: performance.now(), value: Number(input.value) }; });
    const observer = new MutationObserver(() => {
      const pending = state.pending;
      if (!pending) return;
      const expected = Math.round((pending.value * 1.8 + 32) * 10) / 10;
      const rendered = Number(value.textContent?.match(/-?\d+(?:\.\d+)?/)?.[0]);
      if (rendered !== expected) return;
      const domMs = performance.now() - pending.at;
      state.pending = null;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        state.samples.push({ value: pending.value, expected, domMs, frameOpportunityMs: performance.now() - pending.at });
      }));
    });
    observer.observe(value, { subtree: true, childList: true, characterData: true });
    state.observer = observer;
    (window as any).__streamPerformance = state;
  });
  for (let i = 0; i < 30; i++) {
    const current = i % 2 === 0 ? 31 : 30;
    await page.keyboard.press(i % 2 === 0 ? 'ArrowRight' : 'ArrowLeft');
    await expect(slider).toHaveValue(String(current));
    const expected = Math.round((current * 1.8 + 32) * 10) / 10;
    const rendered = String(expected).includes('.') ? `${String(expected).replace('.', '\\.')}0*` : `${expected}(?:\\.0+)?`;
    await expect(output).toHaveText(new RegExp(`^${rendered} °F$`));
    await expect.poll(() => page.evaluate(() => (window as any).__streamPerformance.samples.length)).toBe(i + 1);
  }
  const samples = await page.evaluate(() => {
    const state = (window as any).__streamPerformance;
    state.observer.disconnect();
    return state.samples as Array<{ value: number; expected: number; domMs: number; frameOpportunityMs: number }>;
  });
  expect(samples).toHaveLength(30);
  expect(samples.every(sample => sample.domMs >= 0 && sample.frameOpportunityMs >= sample.domMs)).toBe(true);
  expect(requests).toEqual(['/api/replay', '/api/resume']);
  expect(blocked).toEqual([]);
  expect(workers.length).toBeGreaterThan(0);
  const percentile = (items: number[], p: number) => [...items].sort((x, y) => x - y)[Math.ceil(items.length * p) - 1];
  const stats = (key: 'domMs' | 'frameOpportunityMs') => {
    const times = samples.map(sample => sample[key]);
    return { p50: percentile(times, 0.5), p95: percentile(times, 0.95), max: Math.max(...times) };
  };
  const identityAfter = sourceIdentity();
  const report = {
    timestamp: new Date().toISOString(), identityBefore, identityAfter,
    browser: browser.version(), userAgent: await page.evaluate(() => navigator.userAgent),
    os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, cpuCount: cpus().length,
    viewport: page.viewportSize(), sampleCount: samples.length,
    measurement: 'input event to result DOM mutation; and to second requestAnimationFrame after that mutation (paint opportunity, not measured screen presentation)',
    firstResult: firstResult[0], domMs: stats('domMs'), frameOpportunityMs: stats('frameOpportunityMs'), samples,
  };
  await writeFile(testInfo.outputPath('latency.json'), JSON.stringify(report, null, 2));
  await page.screenshot({ path: testInfo.outputPath('performance.png'), fullPage: true, animations: 'disabled' });
  console.log(JSON.stringify({ domMs: report.domMs, frameOpportunityMs: report.frameOpportunityMs, sampleCount: report.sampleCount, identityBefore, identityAfter }));
});
