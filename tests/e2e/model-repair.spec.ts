import { closeRecord, openModelSource, expandRecord, expectChatClean, expectRepair } from './model-inspector-helpers';
import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const question = '展示温度换算与后续内容。';
const block = (kind: 'md' | 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const bad = 'const fahrenheit = celsius * 1.8 + ;';
const corrected = 'const fahrenheit = celsius * 1.8 + 32;';
const prefix = [
  block('js', 'const [celsius, setCelsius] = useState(20);'),
  block('jsx', '<Slider label="摄氏温度" value={celsius} onChange={setCelsius} />'),
  block('js', bad),
  block('jsx', '<Value value={fahrenheit} unit="°F" />'),
].join('');
const suffix = block('md', '修复等待期间到达的独立正文。');
const original = prefix + suffix;
const effective = original.replace(bad, corrected);
const start = original.indexOf(bad);
const before = original.slice(0, start);
const repair = {
  method: 'model' as const, code: 'model.replace', start, end: start + bad.length, replacement: corrected,
  line: before.split('\n').length, column: before.length - before.lastIndexOf('\n'),
};
const preview = (page: Page) => page.getByTestId('model-preview');
const slider = (page: Page) => preview(page).getByRole('slider', { name: '摄氏温度' });
const raw = (page: Page) => page.getByTestId('model-raw');

type Outcome = 'candidate' | 'failed';
async function installStream(page: Page, outcome: Outcome) {
  const requests: Array<Record<string, unknown>> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const releases: Array<(() => void) | undefined> = [];
    (window as any).__releaseModelRepair = (index: number) => releases[index]?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--TEST-GATE-->');
      if (chunks.length !== 4) throw new Error('Expected four local SSE segments');
      const gates = [0, 1, 2].map(index => new Promise<void>(resolve => { releases[index] = resolve; }));
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          for (let index = 0; index < 3; index++) {
            await gates[index];
            // A cancelled response may already have closed its reader; still attempt every late segment.
            try { controller.enqueue(encoder.encode(chunks[index + 1])); } catch {}
            (window as any).__modelRepairAttempted = index + 1;
          }
          try { controller.close(); } catch {}
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      forbidden.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    requests.push(body);
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const answerId = body.answerId as string;
    const compiler = new SourceCompiler(answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const fixed = compiler.replace(effective, true);
    expect(initial.snapshot).toBeDefined();
    expect(initial.diagnostics?.length).toBeGreaterThan(0);
    expect(continued.snapshot).toBeDefined();
    expect(fixed.snapshot).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const first = [
      { type: 'answer.start' },
      { type: 'model.delta', delta: prefix },
      ...initial.diagnostics!.map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: initial.snapshot },
      { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 },
    ].map(event).join('');
    const second = [
      { type: 'model.delta', delta: suffix },
      ...(continued.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: continued.snapshot },
    ].map(event).join('');
    const status = { type: 'repair.status', status: outcome, count: 1, elapsedMs: 1234,
      ...(outcome === 'candidate' ? { inputTokens: 120, outputTokens: 25 } : {}) };
    const last = outcome === 'candidate' ? [
      { type: 'repair.records', version: fixed.snapshot!.version, repairs: [repair] },
      { type: 'program.snapshot', program: fixed.snapshot },
      { type: 'answer.complete' },
    ] : [
      { type: 'answer.error', message: '部分组件无法显示。', partial: true },
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: [first, second, event(status), last.map(event).join('')].join('<!--TEST-GATE-->') });
  });
  return { requests, forbidden };
}

async function submit(page: Page) {
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
}
async function release(page: Page, index: number) {
  await page.evaluate(index => (window as any).__releaseModelRepair(index), index);
}
async function checkRaw(page: Page, expected: string) {
  await openModelSource(page);
  await expect(raw(page)).toHaveText(expected);
  await page.getByRole('button', { name: '关闭模型响应' }).click();
}

for (const width of [1280, 375]) {
  test(`等待模型修复期间继续交互并提交候选 ${width}px`, async ({ page }, testInfo) => {
    const network = await installStream(page, 'candidate');
    await page.setViewportSize({ width, height: 900 });
    await submit(page);
    await checkRaw(page, prefix);
    await expectRepair(page, 'pending');
    await closeRecord(page);
    await expect(slider(page)).toHaveValue('20');
    await slider(page).focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
    await expect(slider(page)).toHaveValue('30');
    await slider(page).evaluate(el => { (window as any).__modelRepairSlider = el; });
    await release(page, 0);
    await checkRaw(page, original);
    await slider(page).focus();
    await expect(preview(page).getByText('修复等待期间到达的独立正文。')).toBeVisible();
    await expect(preview(page).locator('.iui-value')).toHaveCount(0);
    await release(page, 1);
    await expectRepair(page, 'candidate');
    await closeRecord(page);
    await slider(page).focus();
    await release(page, 2);
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(slider(page)).toHaveValue('30');
    expect(await slider(page).evaluate(el => el === (window as any).__modelRepairSlider)).toBe(true);
    await expect(slider(page)).toBeFocused();
    await expect(preview(page).locator('.iui-value')).toHaveText('86 °F');
    const applied = await expectRepair(page, 'applied');
    await expect(applied.selected.getByRole('cell')).toHaveText(['120', '25']);
    await expect(applied.selected).toContainText('1,234 ms');
    await closeRecord(page);
    await openModelSource(page);
    await expect(raw(page)).toHaveText(original);
    await page.getByRole('tab', { name: '有效源码' }).click();
    await expect(page.getByTestId('model-effective-source')).toHaveText(effective);
    await page.getByRole('tab', { name: '修复记录' }).click();
    const records = page.getByTestId('model-repair-records');
    await expect(records).toContainText('应用模型修复');
    await expect(records).toContainText(bad);
    await expect(records).toContainText(corrected);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(network.requests).toHaveLength(1);
    expect(network.forbidden).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`model-repair-${width}.png`), fullPage: true, animations: 'disabled' });
  });
}

test('修复失败时保留独立交互和部分结果', async ({ page }) => {
  const network = await installStream(page, 'failed');
  await submit(page);
  await expect(slider(page)).toHaveValue('20');
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await release(page, 0);
  await expect(preview(page).getByText('修复等待期间到达的独立正文。')).toBeVisible();
  await release(page, 1);
  await expectRepair(page, 'failed');
  await closeRecord(page);
  await release(page, 2);
  await expect(page.getByTestId('model-status')).toHaveText('部分完成');
  await expect(slider(page)).toHaveValue('21');
  await expect(preview(page).locator('.iui-value')).toHaveCount(0);
  await checkRaw(page, original);
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider(page)).toHaveValue('22');
  expect(network.requests).toHaveLength(1);
  expect(network.forbidden).toEqual([]);
});

test('取消后迟到的候选不提交，新会话清除旧状态', async ({ page }) => {
  const network = await installStream(page, 'candidate');
  await submit(page);
  await expect(slider(page)).toHaveValue('20');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已取消');
  expect(network.requests).toHaveLength(1);
  await release(page, 0);
  await release(page, 1);
  await release(page, 2);
  await expect.poll(() => page.evaluate(() => (window as any).__modelRepairAttempted)).toBe(3);
  await expect(page.getByTestId('model-status')).toHaveText('已取消');
  await expect(preview(page).locator('.iui-value')).toHaveCount(0);
  await expect(page.getByTestId('model-repair-entry')).toHaveCount(0);
  await expectChatClean(page);
  await expandRecord(page, '运行时序');
  await expect(page.getByTestId('model-repair-status')).toHaveCount(0);
  await closeRecord(page);
  await expect(page.getByRole('textbox', { name: '问题' })).toHaveValue('');
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(slider(page)).toHaveValue('20');
  await checkRaw(page, prefix);
  await expectRepair(page, 'pending');
  await closeRecord(page);
  await expect(page.getByTestId('model-repair-entry')).toHaveCount(0);
  expect(network.requests).toHaveLength(2);
  expect(network.requests[0].answerId).not.toBe(network.requests[1].answerId);
  expect(network.forbidden).toEqual([]);
});

test('三批模型修复累计生效并保留原有交互', async ({ page }, testInfo) => {
  const broken = [
    'const fahrenheit = celsius * 1.8 + ;',
    'const doubled = celsius * ;',
    'const next = celsius + ;',
  ];
  const fixed = [
    'const fahrenheit = celsius * 1.8 + 32;',
    'const doubled = celsius * 2;',
    'const next = celsius + 1;',
  ];
  const source = [
    block('js', 'const [celsius, setCelsius] = useState(20);'),
    block('jsx', '<Slider label="摄氏温度" value={celsius} onChange={setCelsius} />'),
    ...broken.flatMap((script, index) => [
      block('js', script),
      block('jsx', [
        '<Value value={fahrenheit} unit="°F" />',
        '<Value value={doubled} unit="双倍" />',
        '<Value value={next} unit="加一" />',
      ][index]),
    ]),
    block('md', '独立正文保留。'),
  ].join('');
  const records = broken.map((value, index) => {
    const start = source.indexOf(value), before = source.slice(0, start);
    return { method: 'model', code: 'model.replace', start, end: start + value.length, replacement: fixed[index],
      line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
  });
  const requests: Array<Record<string, unknown>> = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const releases: Array<() => void> = [];
    (window as any).__releaseBatch = (index: number) => releases[index]?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--BATCH-GATE-->');
      if (chunks.length !== 4) throw new Error('Expected four batch segments');
      const gates = [0, 1, 2].map(index => new Promise<void>(resolve => { releases[index] = resolve; }));
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          for (let i = 0; i < gates.length; i++) {
            await gates[i];
            controller.enqueue(encoder.encode(chunks[i + 1]));
          }
          controller.close();
        },
      }), { status: response.status, headers: response.headers });
    };
  });
  await page.route('**/*', async route => {
    if (await respondToSettingsRead(route)) return;
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      forbidden.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    requests.push(body);
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
    const answerId = body.answerId as string;
    const compiler = new SourceCompiler(answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(source);
    expect(initial.snapshot).toBeDefined();
    expect(initial.diagnostics?.length).toBeGreaterThan(0);
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId, ...message })}\n\n`;
    const pending = () => ({ type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 });
    const chunks = [[
      { type: 'answer.start' },
      { type: 'model.delta', delta: source },
      ...initial.diagnostics!.map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: initial.snapshot },
      pending(),
    ].map(event).join('')];
    let current = source;
    for (let i = 0; i < broken.length; i++) {
      current = current.replace(broken[i], fixed[i]);
      const result = compiler.replace(current, i === broken.length - 1);
      expect(result.snapshot).toBeDefined();
      chunks.push([
        { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 100 + i },
        { type: 'repair.records', version: result.snapshot!.version, repairs: records.slice(0, i + 1) },
        { type: 'program.snapshot', program: result.snapshot },
        ...(i < broken.length - 1 ? [pending()] : [{ type: 'answer.complete' }]),
      ].map(event).join(''));
    }
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: chunks.join('<!--BATCH-GATE-->') });
  });
  await submit(page);
  await expectRepair(page, 'pending');
  await closeRecord(page);
  await slider(page).focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  await expect(slider(page)).toHaveValue('30');
  await slider(page).evaluate(el => { (window as any).__batchSlider = el; });
  for (let i = 0; i < 3; i++) {
    await page.evaluate(index => (window as any).__releaseBatch(index), i);
    await expect(preview(page).locator('.iui-value')).toHaveCount(i + 1);
    await expect(slider(page)).toHaveValue('30');
    expect(await slider(page).evaluate(el => el === (window as any).__batchSlider)).toBe(true);
    await expect(slider(page)).toBeFocused();
    await expectRepair(page, 'applied', i + 1);
    if (i < 2) await expectRepair(page, 'pending', i + 2);
    await closeRecord(page);
    await slider(page).focus();
  }
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(preview(page).locator('.iui-value')).toHaveText(['86 °F', '60 双倍', '31 加一']);
  await expect(preview(page).getByText('独立正文保留。')).toBeVisible();
  await openModelSource(page);
  await expect(raw(page)).toHaveText(source);
  await page.getByRole('tab', { name: '有效源码' }).click();
  await expect(page.getByTestId('model-effective-source')).toHaveText(broken.reduce((text, value, i) => text.replace(value, fixed[i]), source));
  await page.getByRole('tab', { name: '修复记录' }).click();
  await expect(page.getByTestId('model-repair-entry')).toHaveCount(3);
  expect(networkForBatch(requests, forbidden)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('model-repair-three-batches.png'), fullPage: true, animations: 'disabled' });
});

function networkForBatch(requests: Array<Record<string, unknown>>, forbidden: string[]) {
  return requests.length === 1 && forbidden.length === 0;
}
