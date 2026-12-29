import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { SourceCompiler, makeModelRecord } from '../../packages/compiler/src';
import { applyRepairRecords } from '../../packages/protocol/src/stream';
import { respondToSettingsRead } from './settings-read-mock';

const question = 'PRIVATE_QUESTION 决策验收';
const block = (kind: 'md' | 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = [
  block('md', 'PRIVATE_SOURCE 🧪 决策示例'),
  block('js', 'const [enabled, setEnabled] = useState(false);'),
  block('jsx', '<Switch label="接收提醒" checked={enabled} onChange={setEnabled} />'),
].join('');
const bad = '提醒';
const suffix = block('js', 'const serialized = JSON.stringify({提醒, enabled});') +
  block('jsx', '<CopyButton label="复制结果" text={serialized} />');
const original = prefix + suffix;
const start = original.indexOf(bad, prefix.length);
const before = original.slice(0, start);
const position = { line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
const decisionCases = [
  { reason: 'disabled', label: '自动修复未启用', paid: false },
  { reason: 'no-safe-edit', label: '没有可安全编辑的范围', paid: false },
  { reason: 'declined', label: '模型放弃修复', paid: true },
  { reason: 'invalid-edit', label: '修改越过授权范围', paid: true },
] as const;
type Decision = typeof decisionCases[number];

test.use({ acceptDownloads: true });

async function installStream(page: Page, outcome: Decision | 'candidate') {
  const requests: string[] = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseDecisionTest = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--DECISION-GATE-->');
      if (chunks.length !== 2) throw new Error('Expected two local SSE segments');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          await new Promise<void>(resolve => { release = resolve; });
          controller.enqueue(encoder.encode(chunks[1]));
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
    const body = route.request().postDataJSON() as { answerId: string; question: string; mode: string; protocol: string };
    requests.push('/api/answer');
    expect(body).toMatchObject({ question, mode: 'live', protocol: 'cfg' });
    const compiler = new SourceCompiler(body.answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const target = compiler.repairTargets(false).find(item => item.input.kind === 'properties');
    expect(target?.input).toMatchObject({ kind: 'properties', source: '提醒, enabled', required: ['enabled'] });
    const repair = makeModelRecord(target!, '提醒: enabled', 'cfg');
    expect(repair).toMatchObject({ code: 'model.properties', ...position });
    const effective = applyRepairRecords(original, [repair!]);
    const fixed = compiler.replace(effective, true);
    expect(initial.snapshot).toBeDefined();
    expect(fixed.snapshot).toBeDefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const first = [
      { type: 'answer.start' }, { type: 'model.delta', delta: prefix },
      { type: 'program.snapshot', program: initial.snapshot }, { type: 'model.delta', delta: suffix },
      ...(continued.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      ...(continued.snapshot ? [{ type: 'program.snapshot', program: continued.snapshot }] : []),
      ...(outcome === 'candidate' || outcome.paid ? [{ type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 }] : []),
    ].map(event).join('');
    const last = outcome === 'candidate' ? [
      { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 320, inputTokens: 12, outputTokens: 3 },
      { type: 'repair.records', version: fixed.snapshot!.version, repairs: [repair!] },
      { type: 'program.snapshot', program: fixed.snapshot }, { type: 'answer.complete' },
    ] : [
      { type: 'repair.decision', reason: outcome.reason, ...position },
      ...(outcome.paid ? [{ type: 'repair.status', status: 'rejected', count: 1, elapsedMs: 320, inputTokens: 12, outputTokens: 3 }] : []),
      { type: 'answer.complete' },
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${first}<!--DECISION-GATE-->${last.map(event).join('')}` });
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

async function openRecord(page: Page) {
  await page.getByRole('button', { name: '打开模型响应' }).click();
  await page.getByRole('button', { name: '运行记录', exact: true }).click();
  return page.getByRole('region', { name: '运行记录' });
}

for (const width of [1280, 375]) {
  for (const decision of decisionCases) {
  test(`${decision.reason} 决策可解释、脱敏并可回放 ${width}px`, async ({ page }, info) => {
    const network = await installStream(page, decision);
    await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined }));
    await page.setViewportSize({ width, height: 900 });
    await submit(page);
    await expect(page.getByTestId('model-preview').getByRole('switch', { name: '接收提醒' })).toBeVisible();
    await page.evaluate(() => (window as any).__releaseDecisionTest());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    const record = await openRecord(page);
    await record.locator('summary').filter({ hasText: '修复决策' }).click();
    await expect(record.getByText(decision.label, { exact: true })).toBeVisible();
    const decisionsList = record.getByRole('list', { name: '修复决策列表' });
    await expect(decisionsList.getByRole('listitem')).toHaveCount(1);
    await expect(record.locator('.experiment-overview')).toContainText(`${decision.paid ? 1 : 0} 批`);
    await page.screenshot({ path: info.outputPath(`decisions-${width}.png`), fullPage: true, animations: 'disabled' });
    const download = page.waitForEvent('download');
    await record.getByRole('button', { name: '导出脱敏摘要' }).click();
    const summaryPath = info.outputPath('summary.json');
    await (await download).saveAs(summaryPath);
    const summary = await readFile(summaryPath, 'utf8');
    for (const privateText of ['PRIVATE_QUESTION', 'PRIVATE_SOURCE', 'enabled', 'setEnabled', '提醒']) expect(summary).not.toContain(privateText);
    await record.getByRole('button', { name: '导出本地回放' }).click();
    const replayDownload = page.waitForEvent('download');
    await page.getByRole('dialog', { name: '本地回放导出确认' }).getByRole('button', { name: '确认导出' }).click();
    const replayPath = info.outputPath('replay.json');
    await (await replayDownload).saveAs(replayPath);
    const replay = JSON.parse(await readFile(replayPath, 'utf8'));
    const decisions = replay.steps.filter((step: any) => step.message?.type === 'repair.decision').map((step: any) => step.message);
    expect(decisions.map((item: any) => item.reason)).toEqual([decision.reason]);
    for (const item of decisions) expect(item).toMatchObject(position);
    await decisionsList.getByRole('listitem').filter({ hasText: decision.label })
      .getByRole('button', { name: `定位到第 ${position.line} 行第 ${position.column} 列` }).click();
    await expect(page.getByTestId('model-raw')).toBeFocused();
    await expect(page.getByTestId('model-raw')).toHaveText(original);
    await page.getByRole('button', { name: '运行记录', exact: true }).click();
    await record.locator('summary').filter({ hasText: '运行时序' }).click();
    await record.getByRole('combobox', { name: '筛选步骤' }).click();
    await page.getByRole('option', { name: '修复与外观恢复' }).click();
    const timeline = record.getByRole('list', { name: '运行时序' });
    await expect(timeline.getByText('修复决策')).toHaveCount(1);
    if (width === 375) await page.getByRole('button', { name: '关闭模型响应' }).click();
    await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles(replayPath);
    await expect(page.getByTestId('experiment-replay')).toContainText('回放完成', { timeout: 30000 });
    if (width === 375) await page.getByRole('button', { name: '打开模型响应' }).click();
    const recordButton = page.getByRole('button', { name: '运行记录', exact: true });
    if (await recordButton.getAttribute('aria-pressed') !== 'true') await recordButton.click();
    await record.locator('summary').filter({ hasText: '修复决策' }).click();
    await expect(record.getByText(decision.label, { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`decisions-replay-${width}.png`), fullPage: true, animations: 'disabled' });
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.forbidden).toEqual([]);
  });
  }
}

test('等待期间修改开关，模型字段修复原子提交并复制当前中文字段', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const network = await installStream(page, 'candidate');
  await submit(page);
  const preview = page.getByTestId('model-preview');
  const toggle = preview.getByRole('switch', { name: '接收提醒' });
  await expect(page.getByTestId('model-repair-status')).toHaveAttribute('data-status', 'pending');
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await expect(preview.getByRole('button', { name: '复制结果' })).toHaveCount(0);
  await page.evaluate(() => (window as any).__releaseDecisionTest());
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(page.getByTestId('model-repair-status')).toHaveAttribute('data-status', 'applied');
  await expect(toggle).toBeChecked();
  const copy = preview.getByRole('button', { name: '复制结果' });
  await copy.click();
  await expect(preview.getByRole('status')).toHaveText('已复制');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied)).toEqual({ 提醒: true });
  await page.screenshot({ path: info.outputPath('candidate-copy.png'), fullPage: true, animations: 'disabled' });
  expect(network.requests).toEqual(['/api/answer']);
  expect(network.forbidden).toEqual([]);
});

test('候选试算失败后独立终态保留输入、后文和本地回放', async ({ page }, info) => {
  const first = block('js', 'const [celsius, setCelsius] = useState(20);') +
    block('jsx', '<Slider label="摄氏温度" value={celsius} onChange={setCelsius} />');
  const broken = block('js', 'const amount = celsius ** ;') + block('jsx', '<Value value={amount} />');
  const tail = block('jsx', '<Text>后续独立说明</Text>');
  const originalSource = first + broken + tail;
  const requests: string[] = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    const nativeFetch = window.fetch.bind(window);
    const releases: Array<(() => void) | undefined> = [];
    (window as any).__releaseBaselineTest = (index: number) => releases[index]?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const chunks = (await response.text()).split('<!--BASELINE-GATE-->');
      if (chunks.length !== 3) throw new Error('Expected three local SSE segments');
      const gates = [0, 1].map(index => new Promise<void>(resolve => { releases[index] = resolve; }));
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(chunks[0]));
          for (let index = 0; index < gates.length; index++) {
            await gates[index];
            controller.enqueue(encoder.encode(chunks[index + 1]));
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
    const body = route.request().postDataJSON() as { answerId: string; question: string; mode: string; protocol: string };
    requests.push('/api/answer');
    expect(body).toMatchObject({ question, mode: 'live', protocol: 'cfg' });
    const compiler = new SourceCompiler(body.answerId, { protocol: 'cfg', recover: true });
    const initial = compiler.append(first);
    const incomplete = compiler.append(broken);
    const target = compiler.repairTargets(false).find(item => item.input.kind === 'expression');
    expect(target).toBeDefined();
    const repair = makeModelRecord(target!, 'celsius ** 10000', 'cfg');
    expect(repair).toMatchObject({ code: 'model.replace' });
    const candidate = compiler.replace(applyRepairRecords(first + broken, [repair!]), true);
    const independent = new SourceCompiler(body.answerId, { protocol: 'cfg', recover: true });
    independent.append(first);
    independent.append(broken);
    const baseline = independent.append(tail);
    expect(initial.snapshot).toBeDefined();
    expect(candidate.snapshot).toBeDefined();
    expect(baseline.snapshot).toBeDefined();
    const baselineProgram = { ...baseline.snapshot!, version: candidate.snapshot!.version + 1 };
    expect(baselineProgram.source).not.toContain('10000');
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const segments = [
      [
        { type: 'answer.start' }, { type: 'model.delta', delta: first },
        { type: 'program.snapshot', program: initial.snapshot }, { type: 'model.delta', delta: broken },
        ...(incomplete.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
        { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 },
      ],
      [
        { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 320, inputTokens: 12, outputTokens: 3 },
        { type: 'repair.records', version: candidate.snapshot!.version, repairs: [repair!] },
        { type: 'program.snapshot', program: candidate.snapshot },
      ],
      [
        { type: 'model.delta', delta: tail }, { type: 'repair.baseline', program: baselineProgram },
        { type: 'answer.complete', usage: { inputTokens: 20, outputTokens: 5 } },
      ],
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: segments.map(segment => segment.map(event).join('')).join('<!--BASELINE-GATE-->') });
  });
  await submit(page);
  const preview = page.getByTestId('model-preview');
  const slider = preview.getByRole('slider', { name: '摄氏温度' });
  await expect(slider).toHaveValue('20');
  await expect(page.getByTestId('model-repair-status')).toHaveAttribute('data-status', 'pending');
  await slider.focus();
  for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('35');
  await slider.evaluate(el => { (window as any).__baselineSlider = el; });
  await page.evaluate(() => (window as any).__releaseBaselineTest(0));
  await expect(page.getByTestId('model-repair-status')).toHaveAttribute('data-status', 'rejected');
  await expect(slider).toHaveValue('35');
  await expect(preview.getByText('后续独立说明')).toHaveCount(0);
  await expect(preview.locator('.iui-value')).toHaveCount(0);
  await page.evaluate(() => (window as any).__releaseBaselineTest(1));
  await expect(page.getByTestId('model-status')).toHaveText('部分完成');
  await expect(preview.getByText('后续独立说明')).toBeVisible();
  await expect(slider).toHaveValue('35');
  expect(await slider.evaluate(el => el === (window as any).__baselineSlider)).toBe(true);
  await expect(page.getByTestId('model-repair-status')).toHaveAttribute('data-status', 'rejected');
  const record = await openRecord(page);
  await record.locator('summary').filter({ hasText: '运行时序' }).click();
  await record.getByRole('combobox', { name: '筛选步骤' }).click();
  await page.getByRole('option', { name: '修复与外观恢复' }).click();
  const timeline = record.getByRole('list', { name: '运行时序' });
  await expect(timeline.getByText('修复试算未通过')).toBeVisible();
  const baselineRow = timeline.getByRole('listitem').filter({ hasText: '独立程序' });
  await expect(baselineRow).toContainText('已提交');
  await expect(page.getByRole('tab', { name: '有效源码' })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await record.getByRole('button', { name: '导出脱敏摘要' }).click();
  const summaryPath = info.outputPath('baseline-summary.json');
  await (await download).saveAs(summaryPath);
  const summary = JSON.parse(await readFile(summaryPath, 'utf8'));
  expect(summary).toMatchObject({ phase: 'partial', repairBatches: [{ status: 'rejected' }],
    mainUsage: { inputTokens: 20, outputTokens: 5 } });
  await record.getByRole('button', { name: '导出本地回放' }).click();
  const replayDownload = page.waitForEvent('download');
  await page.getByRole('dialog', { name: '本地回放导出确认' }).getByRole('button', { name: '确认导出' }).click();
  const replayPath = info.outputPath('baseline-replay.json');
  await (await replayDownload).saveAs(replayPath);
  const replay = JSON.parse(await readFile(replayPath, 'utf8'));
  expect(replay.phase).toBe('partial');
  const baselineSteps = replay.steps.filter((step: any) => step.message?.type === 'repair.baseline');
  expect(baselineSteps).toHaveLength(1);
  expect(baselineSteps[0].result).toMatchObject({ status: 'committed', preserveVisible: true });
  expect(replay.steps.at(-1).message.type).toBe('answer.complete');
  expect(JSON.stringify(baselineSteps)).not.toContain('10000');
  expect(JSON.stringify(replay)).toContain(originalSource.split('\n').find(line => line.includes('后续独立说明')));
  await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles(replayPath);
  const replayPreview = page.getByTestId('experiment-replay');
  await expect(replayPreview).toContainText('回放完成', { timeout: 30000 });
  await expect(page.getByTestId('replay-preview').getByText('后续独立说明')).toBeVisible();
  await expect(page.getByTestId('replay-preview').getByRole('slider', { name: '摄氏温度' })).toHaveValue('35');
  await page.screenshot({ path: info.outputPath('baseline-replay.png'), fullPage: true, animations: 'disabled' });
  expect(requests).toEqual(['/api/answer']);
  expect(forbidden).toEqual([]);
});
