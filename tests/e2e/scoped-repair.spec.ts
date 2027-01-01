import { closeRecord, openModelSource, expectRepair } from './model-inspector-helpers';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { SourceCompiler } from '../../packages/compiler/src';
import { applyRepairRecords } from '../../packages/protocol/src/stream';
import { RepairSession } from '../../apps/server/src/model/repair/session';
import { respondToSettingsRead } from './settings-read-mock';

const question = 'PRIVATE_SCOPED 局部修复浏览器验收';
const block = (kind: 'md' | 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = block('md', '🧪 PRIVATE_SOURCE 交互实验') +
  block('js', 'const [amount, setAmount] = useState(20);') +
  block('jsx', '<Slider label="原有数量" value={amount} onChange={setAmount} />');
const broken = '<Input label="负责人" value="原始固定值" />';
const raw = prefix + block('jsx', broken);
const replacement = '<Input label="负责人" value={owner} onChange={setOwner} />';
const invalidHandler = '<Input label="负责人" value={owner} onChange={() => setOwner(42)} />';
const setup = 'const [owner, setOwner] = useState("私有初值");';
const marker = '<!--SCOPED-GATE-->';

test.use({ acceptDownloads: true });

async function stream(page: Page, invalidWrite = false) {
  const requests: string[] = [];
  const forbidden: string[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseScoped = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--SCOPED-GATE-->');
      if (parts.length !== 2) throw new Error('Expected two controlled SSE segments');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(parts[0]));
          await new Promise<void>(resolve => { release = resolve; });
          controller.enqueue(encoder.encode(parts[1]));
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
    const request = route.request().postDataJSON() as { answerId: string; question: string; mode: 'live'; protocol: 'cfg' };
    requests.push('/api/answer');
    expect(request).toMatchObject({ question, mode: 'live', protocol: 'cfg' });
    const session = new RepairSession(request);
    const initial = session.compile(prefix).snapshot;
    const incomplete = session.compile(raw, true);
    expect(initial).toBeDefined();
    const targets = session.targets(1);
    expect(targets).toHaveLength(1);
    expect(targets[0].input).toMatchObject({ kind: 'unit', source: broken });
    const accepted = session.accept(targets, [{ id: targets[0].input.id, replacement, setup }], initial);
    expect(accepted?.count).toBe(1);
    const record = accepted!.result.repairs!.find(item => item.code === 'model.jsx')!;
    expect(record).toMatchObject({ start: raw.indexOf(broken), end: raw.indexOf(broken) + broken.length, replacement });
    expect(record.setup?.text).toContain(setup);
    expect(record.setup?.at).toBe(raw.lastIndexOf('@@jsx'));
    const chosen = invalidWrite ? { ...record, replacement: invalidHandler } : record;
    const effective = applyRepairRecords(raw, [chosen]);
    let candidate = accepted!.result.snapshot!;
    if (invalidWrite) {
      const at = effective.indexOf(invalidHandler);
      const compiler = new SourceCompiler(request.answerId, { protocol: 'cfg', recover: true,
        repairIdentities: [{ start: at, end: at + invalidHandler.length, originalStart: record.start, reserved: { nodes: 1, events: 1 } }] });
      candidate = compiler.replace(effective, true).snapshot!;
    }
    expect(candidate).toBeDefined();
    candidate = { ...candidate, version: initial!.version + 1 };
    expect(candidate.bindings.some(binding => binding.nodeId === `ru${record.start}_0`)).toBe(true);
    expect(candidate.bindings).toEqual(expect.arrayContaining(initial!.bindings));
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: request.answerId, ...message })}\n\n`;
    const first = [
      { type: 'answer.start' }, { type: 'model.delta', delta: prefix },
      { type: 'program.snapshot', program: initial }, { type: 'model.delta', delta: raw.slice(prefix.length) },
      ...(incomplete.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'repair.status', status: 'pending', count: 1, elapsedMs: 0 },
    ];
    const last = [
      { type: 'repair.status', status: 'candidate', count: 1, elapsedMs: 320, inputTokens: 12, outputTokens: 3 },
      { type: 'repair.records', version: candidate.version, repairs: [chosen] },
      { type: 'program.snapshot', program: candidate }, { type: 'answer.complete' },
    ];
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: first.map(event).join('') + marker + last.map(event).join('') });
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

for (const width of [1280, 375]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`局部修复保留旧控件，新增可编辑输入并可回放 ${width}px ${colorScheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    const network = await stream(page);
    await submit(page);
    const preview = page.getByTestId('model-preview');
    const slider = preview.getByRole('slider', { name: '原有数量' });
    await expectRepair(page, 'pending');
    await closeRecord(page);
    await slider.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('25');
    await slider.evaluate(element => { (window as any).__originalSlider = element; });
    await page.evaluate(() => (window as any).__releaseScoped());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(slider).toHaveValue('25');
    await expect(slider).toBeFocused();
    expect(await slider.evaluate(element => element === (window as any).__originalSlider)).toBe(true);
    await expectRepair(page, 'applied');
    await closeRecord(page);
    const input = preview.getByRole('textbox', { name: '负责人' });
    await expect(input).toHaveValue('私有初值');
    await input.fill('实际操作的私有负责人');
    await expect(input).toHaveValue('实际操作的私有负责人');
    await page.screenshot({ path: info.outputPath('scoped-preview.png'), fullPage: true, animations: 'disabled' });
    await openModelSource(page);
    await page.getByRole('tab', { name: '原文' }).click();
    await expect(page.getByTestId('model-raw')).toHaveText(raw);
    await page.getByRole('tab', { name: '有效源码' }).click();
    await expect(page.getByTestId('model-effective-source')).toContainText(setup);
    await expect(page.getByTestId('model-effective-source')).toContainText(replacement);
    await page.getByRole('tab', { name: '修复记录' }).click();
    const entry = page.getByTestId('model-repair-entry').filter({ hasText: '附带声明' });
    await expect(entry).toContainText(broken);
    await expect(entry).toContainText(replacement);
    await expect(entry).toContainText(setup);
    await expect(entry.getByRole('button', { name: /定位到附带声明插入点/ })).toBeVisible();
    await page.screenshot({ path: info.outputPath('scoped-record.png'), fullPage: true, animations: 'disabled' });
    await entry.getByRole('button', { name: /定位到附带声明插入点/ }).click();
    await expect(page.getByTestId('model-raw')).toBeFocused();
    await expect(page.getByTestId('model-raw')).toHaveText(raw);
    await page.getByRole('button', { name: '运行记录', exact: true }).click();
    const record = page.getByRole('region', { name: '运行记录' });
    await record.getByRole('button', { name: '导出本地回放' }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('dialog', { name: '本地回放导出确认' }).getByRole('button', { name: '确认导出' }).click();
    const replayPath = info.outputPath('private-replay.json');
    await (await download).saveAs(replayPath);
    const replay = JSON.parse(await readFile(replayPath, 'utf8'));
    expect(JSON.stringify(replay)).toContain('实际操作的私有负责人');
    const repairStep = replay.steps.find((step: any) => step.message?.type === 'repair.records');
    expect(repairStep.message.repairs[0].setup.text).toContain(setup);
    expect(replay.steps.filter((step: any) => step.kind === 'input').length).toBeGreaterThanOrEqual(2);
    expect(replay.steps.some((step: any) => step.message?.type === 'program.snapshot' &&
      step.result?.status === 'committed' && step.result?.preserveVisible === true)).toBe(true);
    if (width === 375) await page.getByRole('button', { name: '关闭模型响应' }).click();
    await page.locator('input[type="file"][aria-label="导入本地回放"]').setInputFiles(replayPath);
    await expect(page.getByTestId('experiment-replay')).toContainText('回放完成', { timeout: 30000 });
    const replayPreview = page.getByTestId('replay-preview');
    await expect(replayPreview.getByRole('slider', { name: '原有数量' })).toHaveValue('25');
    await expect(replayPreview.getByRole('textbox', { name: '负责人' })).toHaveValue('实际操作的私有负责人');
    await page.screenshot({ path: info.outputPath('scoped-replay.png'), fullPage: true, animations: 'disabled' });
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.forbidden).toEqual([]);
  });
}

test('修复输入试算实际写入错误类型时拒绝候选且保留旧状态', async ({ page }, info) => {
  const network = await stream(page, true);
  await submit(page);
  const preview = page.getByTestId('model-preview');
  const slider = preview.getByRole('slider', { name: '原有数量' });
  await expectRepair(page, 'pending');
  await closeRecord(page);
  await slider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('25');
  await slider.evaluate(element => { (window as any).__originalSlider = element; });
  await page.evaluate(() => (window as any).__releaseScoped());
  await expect(page.getByTestId('model-status')).toHaveText('部分完成');
  await expect(slider).toBeFocused();
  await expectRepair(page, 'rejected');
  await closeRecord(page);
  await expect(slider).toHaveValue('25');
  expect(await slider.evaluate(element => element === (window as any).__originalSlider)).toBe(true);
  await slider.focus();
  await expect(preview.getByRole('textbox', { name: '负责人' })).toHaveCount(0);
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('26');
  await openModelSource(page);
  await expect(page.getByTestId('model-raw')).toHaveText(raw);
  await expect(page.getByRole('tab', { name: '有效源码' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('scoped-rejected.png'), fullPage: true, animations: 'disabled' });
  expect(network.requests).toEqual(['/api/answer']);
  expect(network.forbidden).toEqual([]);
});
