import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';
import { respondToSettingsRead } from './settings-read-mock';
import { closeRecord, expectChatClean, openRunRecord } from './model-inspector-helpers';

const question = '派生选择与本地决策验收';
const block = (kind: 'js' | 'jsx', text: string) => `@@${kind}\n${text}\n@@end\n`;
const derivedSource = block('js', [
  'const [mode, setMode] = useState("市集");',
  'const [choice, setChoice] = useState("午间市集");',
  'const [budget, setBudget] = useState(3000);',
  'const options = mode === "市集" ? ["晨间市集", "午间市集"] : ["手冲入门", "风味探索"];',
  'const visibleChoice = options.includes(choice) ? choice : options[0];',
  'const summary = JSON.stringify({ mode, choice, visibleChoice, budget });',
].join('\n')) + block('jsx', [
  '<Box>',
  '  <Select label="运营模式" value={mode} options={["市集", "工作坊"]} onChange={setMode}/>',
  '  <Select label="活动场次" value={visibleChoice} options={options} onChange={v => setChoice(v)}/>',
  '  <NumberInput label="活动预算" value={budget} onChange={setBudget} min={1000} max={9000} step={100}/>',
  '  <CopyButton label="复制当前摘要" text={summary}/>',
  '</Box>',
].join('\n'));
const decisionSource = block('js', 'const [value, setValue] = useState(20);') +
  block('jsx', '<Slider label="原有读数" value={value} onChange={setValue} />');
const decisionOffset = decisionSource.indexOf('<Slider');
const before = decisionSource.slice(0, decisionOffset);
const position = { line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
const blockers = [
  { blocker: 'authority', label: '无法核定事件或宿主权限' },
  { blocker: 'effects', label: '修改可能影响其他数据' },
  { blocker: undefined, label: '没有可安全编辑的范围' },
] as const;

test.use({ acceptDownloads: true });

async function install(page: Page, kind: 'derived' | 'decision', blocker?: 'authority' | 'effects', enabled = true) {
  const requests: string[] = [];
  const blocked: string[] = [];
  await page.addInitScript(() => {
    const copies: string[] = [];
    (window as any).__derivedCopies = copies;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copies.push(text); } } });
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://127.0.0.1:4173' && url.pathname === '/api/settings' && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      if (body?.action !== 'read') { blocked.push(url.pathname); return route.abort(); }
      return route.fulfill({ json: { models: [], hasApiKey: false, canImport: false, repairEnabled: enabled, repairMaxRequests: 3, repairMaxTargets: 3 } });
    }
    if (await respondToSettingsRead(route)) return;
    if (url.origin !== 'http://127.0.0.1:4173' || url.pathname.startsWith('/api/')) {
      blocked.push(url.href); return route.abort();
    }
    await route.continue();
  });
  await page.route('**/api/answer', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const request = route.request().postDataJSON() as { answerId: string; mode: string; protocol: string; question: string };
    expect(request).toMatchObject({ question, mode: 'live', protocol: 'cfg' });
    requests.push(url.pathname);
    const source = kind === 'derived' ? derivedSource : decisionSource;
    const compiler = new SourceCompiler(request.answerId, { protocol: 'cfg', recover: true });
    const result = compiler.replace(source, true);
    expect(result.snapshot).toBeDefined();
    const messages = [
      { type: 'answer.start' }, { type: 'model.delta', delta: source },
      ...(result.diagnostics ?? []).map(diagnostic => ({ type: 'diagnostic', ...diagnostic, recoverable: true })),
      { type: 'program.snapshot', program: result.snapshot },
      ...(kind === 'decision' ? [{ type: 'repair.decision', reason: 'no-safe-edit', ...position, ...(blocker ? { blocker } : {}) }] : []),
      { type: 'answer.complete' },
    ];
    const body = messages.map(message => `data: ${JSON.stringify({ schemaVersion: 1, answerId: request.answerId, ...message })}\n\n`).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body });
  });
  return { requests, blocked };
}

async function submit(page: Page) {
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
}

async function select(page: Page, name: string, option: string) {
  await page.getByTestId('model-preview').getByRole('combobox', { name }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function copied(page: Page) {
  const before = await page.evaluate(() => (window as any).__derivedCopies.length as number);
  await page.getByTestId('model-preview').getByRole('button', { name: '复制当前摘要' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__derivedCopies.length as number)).toBe(before + 1);
  return JSON.parse(await page.evaluate(() => (window as any).__derivedCopies.at(-1) as string));
}

for (const width of [1280, 375]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`派生选项回退不改原选择且不额外请求 ${width}px ${colorScheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    const network = await install(page, 'derived', undefined, colorScheme === 'light');
    await submit(page);
    const preview = page.getByTestId('model-preview');
    const choice = preview.getByRole('combobox', { name: '活动场次' });
    await expect(choice).toContainText('午间市集');
    expect(await copied(page)).toEqual({ mode: '市集', choice: '午间市集', visibleChoice: '午间市集', budget: 3000 });
    await select(page, '运营模式', '工作坊');
    await expect(choice).toContainText('手冲入门');
    expect(await copied(page)).toEqual({ mode: '工作坊', choice: '午间市集', visibleChoice: '手冲入门', budget: 3000 });
    await select(page, '运营模式', '市集');
    await expect(choice).toContainText('午间市集');
    await select(page, '运营模式', '工作坊');
    await select(page, '活动场次', '风味探索');
    await expect(choice).toContainText('风味探索');
    const budget = preview.getByRole('spinbutton', { name: '活动预算' });
    await budget.fill('4000');
    await budget.press('Tab');
    await expect.poll(() => budget.inputValue()).toBe('4000');
    await expect.poll(() => copied(page)).toEqual({ mode: '工作坊', choice: '风味探索', visibleChoice: '风味探索', budget: 4000 });
    await expectChatClean(page);
    await page.screenshot({ path: info.outputPath('derived-preview.png'), fullPage: true, animations: 'disabled' });
    const record = await openRunRecord(page);
    await expect(record.locator('.experiment-overview')).toContainText(/模型修复\s*0\s*批/);
    await expect(record.locator('summary').filter({ hasText: '修复决策' })).toHaveCount(0);
    await closeRecord(page);
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
  });

  for (const item of blockers) test(`安全决策 ${item.blocker ?? 'legacy'} 只显示在记录 ${width}px ${colorScheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    const network = await install(page, 'decision', item.blocker);
    await submit(page);
    await expectChatClean(page);
    await expect(page.locator('.model-chat')).not.toContainText(item.label);
    const slider = page.getByTestId('model-preview').getByRole('slider', { name: '原有读数' });
    await expect(slider).toHaveValue('20');
    const record = await openRunRecord(page);
    await expect(record.locator('.experiment-overview')).toContainText(/模型修复\s*0\s*批/);
    const section = record.locator('details').filter({ has: page.locator('summary').filter({ hasText: '修复决策' }) });
    await section.locator('summary').click();
    const entry = section.getByRole('list', { name: '修复决策列表' }).getByRole('listitem');
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText(item.label);
    await expect(entry).toContainText('未调用');
    await page.screenshot({ path: info.outputPath('decision-record.png'), fullPage: true, animations: 'disabled' });
    await entry.getByRole('button', { name: `定位到第 ${position.line} 行第 ${position.column} 列` }).click();
    await expect(page.getByTestId('model-raw')).toBeFocused();
    await expect(page.getByTestId('model-raw')).toHaveText(decisionSource);
    await closeRecord(page);
    await slider.focus();
    await slider.press('ArrowRight');
    await expect(slider).toHaveValue('21');
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
  });
}
