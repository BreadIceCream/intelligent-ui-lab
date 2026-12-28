import { respondToSettingsRead } from './settings-read-mock';
import { expect, test, type Page } from '@playwright/test';
import { SourceCompiler } from '../../packages/compiler/src';

const question = '展示可编辑的动态列表。';
const block = (kind: 'js' | 'jsx', content: string) => `@@${kind}\n${content}\n@@end\n`;
const prefix = [
  block('js', 'const [items, setItems] = useState([{ id: "a", name: "甲" }, { id: "b", name: "乙" }]);'),
  block('jsx', `<Box>
    <Button label="添加" onClick={() => setItems(prev => [...prev, { id: "c", name: "丙" }])} />
    <Button label="重排" onClick={() => setItems(prev => [...prev].reverse())} />
    {items.length === 0 ? <Text content="暂无项目" /> : <Box>{items.map(item => <Row key={item.id}><Input label="名称" value={item.name} onChange={v => setItems(prev => prev.map(x => x.id === item.id ? { ...x, name: v } : x))} /><Button label="删除" onClick={() => setItems(prev => prev.filter(x => x.id !== item.id))} /></Row>)}</Box>}
  </Box>`),
].join('');
const suffix = block('jsx', '<Text content="后续内容" />');
const preview = (page: Page) => page.getByTestId('model-preview');

test.use({ trace: 'on' });

async function installStream(page: Page) {
  const blocked: string[] = [];
  const requests: string[] = [];
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let release: (() => void) | undefined;
    (window as any).__releaseDynamic = () => release?.();
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== '/api/answer') return response;
      const parts = (await response.text()).split('<!--DYNAMIC-GATE-->');
      if (parts.length !== 2) throw new Error('Expected two local SSE segments');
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
    const body = route.request().postDataJSON() as { answerId: string; mode: string; protocol: string; question: string };
    requests.push(new URL(route.request().url()).pathname);
    expect(body).toMatchObject({ mode: 'live', protocol: 'cfg', question });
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
    await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: `${first}<!--DYNAMIC-GATE-->${second}` });
  });
  return { blocked, requests };
}

for (const width of [1280, 375]) {
  test(`动态列表在 ${width}px 增删重排并跨快照保留编辑`, async ({ page }, testInfo) => {
    const network = await installStream(page);
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#model');
    await page.getByRole('combobox', { name: '回答来源' }).click();
    await page.getByRole('option', { name: '真实模式', exact: true }).click();
    await page.getByRole('textbox', { name: '问题' }).fill(question);
    await page.getByRole('button', { name: '提交问题', exact: true }).click();
    const fields = preview(page).getByRole('textbox', { name: '名称' });
    await expect(fields).toHaveCount(2);
    await expect(page.getByTestId('model-status')).toHaveText('正在生成');
    await fields.nth(1).fill('乙编辑');
    await fields.nth(1).focus();
    await fields.nth(1).evaluate(el => { const input = el as HTMLInputElement; input.setSelectionRange(1, 2); (window as any).__dynamicInput = input; });
    await page.evaluate(() => (window as any).__releaseDynamic());
    await expect(page.getByTestId('model-status')).toHaveText('已完成');
    await expect(preview(page)).toContainText('后续内容');
    await expect(fields.nth(1)).toHaveValue('乙编辑');
    expect(await fields.nth(1).evaluate(el => ({ same: el === (window as any).__dynamicInput, focused: document.activeElement === el, start: (el as HTMLInputElement).selectionStart, end: (el as HTMLInputElement).selectionEnd }))).toEqual({ same: true, focused: true, start: 1, end: 2 });
    await preview(page).getByRole('button', { name: '添加', exact: true }).click();
    await expect(fields).toHaveCount(3);
    await preview(page).getByRole('button', { name: '重排', exact: true }).click();
    await expect(fields.nth(0)).toHaveValue('丙');
    await expect(fields.nth(1)).toHaveValue('乙编辑');
    await expect(fields.nth(2)).toHaveValue('甲');
    expect(await fields.nth(1).evaluate(el => el === (window as any).__dynamicInput)).toBe(true);
    await fields.nth(1).fill('乙重排后');
    await expect(fields.nth(0)).toHaveValue('丙');
    await expect(fields.nth(2)).toHaveValue('甲');
    await page.screenshot({ path: testInfo.outputPath(`dynamic-${width}.png`), fullPage: true });
    await preview(page).getByRole('button', { name: '删除', exact: true }).nth(1).click();
    await expect(fields).toHaveCount(2);
    await expect(fields.nth(0)).toHaveValue('丙');
    await expect(fields.nth(1)).toHaveValue('甲');
    await preview(page).getByRole('button', { name: '删除', exact: true }).first().click();
    await expect(fields).toHaveCount(1);
    await preview(page).getByRole('button', { name: '删除', exact: true }).first().click();
    await expect(fields).toHaveCount(0);
    await expect(preview(page).getByText('暂无项目', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(network.requests).toEqual(['/api/answer']);
    expect(network.blocked).toEqual([]);
    expect(workers.length).toBeGreaterThan(0);
  });
}
