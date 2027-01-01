import { expect, test } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';
import { respondToSettingsRead } from './settings-read-mock';

const question = '展示函数生成的列表。';
const block = (kind: 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = block('js', [
  'const [items, setItems] = useState([{ id: "a", label: "甲", note: "" }, { id: "b", label: "乙", note: "" }]);',
  'function renderRow(item) { return <Row key={item.id}>',
  '  <Text content={item.label} />',
  '  <Input label={item.label + "备注"} value={item.note}',
  '    onChange={v => setItems(prev => prev.map(x => x.id === item.id ? {...x,note:v} : x))} />',
  '</Row>; }',
].join('\n')) + block('jsx', '<Box><Button label="反向" onClick={() => setItems(prev => [...prev].reverse())}/>{items.map(renderRow)}</Box>');
const suffix = block('jsx', '<Box><Text content="追加完成" /><Text content={items[1].label + "：" + items[1].note} /></Box>');

test('函数返回带 key 的 JSX，流式追加后保留输入状态', async ({ page }, testInfo) => {
  const blocked: string[] = [];
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseRows = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--ROWS-GATE-->');
      if (parts.length !== 2) throw new Error('Expected gated local stream');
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
      blocked.push(url.href);
      await route.abort();
    } else await route.continue();
  });
  await page.route('**/api/answer', async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4173' || route.request().method() !== 'POST') return route.abort();
    const body = route.request().postDataJSON() as { answerId: string; question: string };
    expect(body.question).toBe(question);
    const compiler = new SourceCompiler(body.answerId, { protocol: 'cfg' });
    const initial = compiler.append(prefix);
    const continued = compiler.append(suffix);
    const finished = compiler.finish();
    expect(initial.diagnostic).toBeUndefined();
    expect(initial.snapshot).toBeDefined();
    expect(continued.diagnostic).toBeUndefined();
    expect(continued.snapshot).toBeDefined();
    expect(finished.diagnostic).toBeUndefined();
    const event = (message: object) => `data: ${JSON.stringify({ schemaVersion: 1, answerId: body.answerId, ...message })}\n\n`;
    const first = [{ type: 'answer.start' }, { type: 'model.delta', delta: prefix }, { type: 'program.snapshot', program: initial.snapshot }].map(event).join('');
    const second = [{ type: 'model.delta', delta: suffix }, { type: 'program.snapshot', program: continued.snapshot }, ...(finished.snapshot ? [{ type: 'program.snapshot', program: finished.snapshot }] : []), { type: 'answer.complete' }].map(event).join('');
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${first}<!--ROWS-GATE-->${second}` });
  });
  await page.goto('/#model');
  await page.getByRole('combobox', { name: '回答来源' }).click();
  await page.getByRole('option', { name: '真实模式', exact: true }).click();
  await page.getByRole('textbox', { name: '问题' }).fill(question);
  await page.getByRole('button', { name: '提交问题', exact: true }).click();
  const preview = page.getByTestId('model-preview');
  const input = preview.getByRole('textbox', { name: '甲备注' });
  await expect(preview.getByText('甲', { exact: true })).toBeVisible();
  await expect(preview.getByText('乙', { exact: true })).toBeVisible();
  await input.fill('用户输入');
  await input.evaluate(el => { (window as any).__rowsInput = el; });
  await preview.getByRole('button', { name: '反向' }).click();
  await expect(preview.getByRole('textbox').first()).toHaveAccessibleName('乙备注');
  await expect(input).toHaveValue('用户输入');
  await page.evaluate(() => (window as any).__releaseRows());
  await expect(page.getByTestId('model-status')).toHaveText('已完成');
  await expect(preview.getByText('追加完成', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('用户输入');
  expect(await input.evaluate(el => el === (window as any).__rowsInput)).toBe(true);
  await expect(preview.getByText('甲', { exact: true })).toBeVisible();
  await expect(preview.getByText('乙', { exact: true })).toBeVisible();
  await expect(preview.getByText('甲：用户输入', { exact: true })).toBeVisible();
  expect(workers.length).toBeGreaterThan(0);
  expect(blocked).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('function-keyed-rows.png'), fullPage: true, animations: 'disabled' });
});
