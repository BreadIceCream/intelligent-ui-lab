import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const { createServer } = createRequire(resolve('apps/client/package.json'))('vite');
const labels = { cfg: 'C · Custom Tools + CFG', legacy: 'A · 现有 Markdown', json: 'B · Structured Outputs' };

// The upstream is a caller-owned local capture endpoint. No retry is performed.
export async function createProtocolBrowser(dir) {
  const output = resolve(dir);
  await mkdir(output, { recursive: true });
  let active;
  const server = await createServer({ root: 'apps/client', envDir: false, cacheDir: 'node_modules/.vite-playwright', server: { host: '127.0.0.1', port: 0 }, plugins: [{
    name: 'protocol-stream-proxy',
    enforce: 'pre',
    configureServer(vite) {
      vite.middlewares.use('/api/answer', async (req, res) => {
        if (!active || req.method !== 'POST' || active.used) { res.writeHead(403).end(); return; }
        active.used = true;
        const run = active;
        try {
          let incoming = '';
          for await (const part of req) incoming += part;
          const { answerId } = JSON.parse(incoming);
          if (typeof answerId !== 'string') throw new Error('Missing browser answerId');
          run.started = performance.now();
          const response = await run.submit(run.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(run.body), redirect: 'error' });
          if (!response.ok || !response.body) throw new Error(`Upstream HTTP ${response.status}`);
          res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
          const decoder = new TextDecoder();
          let buffer = '';
          const forward = frame => {
            const lines = frame.split('\n').map(line => {
              if (!line.startsWith('data:')) return line;
              const message = JSON.parse(line.slice(5).trim());
              message.answerId = answerId;
              if (message.type === 'program.snapshot' && message.program) message.program.answerId = answerId;
              return `data: ${JSON.stringify(message)}`;
            });
            res.write(lines.join('\n') + '\n\n');
          };
          for await (const chunk of response.body) {
            buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
            let end;
            while ((end = buffer.indexOf('\n\n')) !== -1) { forward(buffer.slice(0, end)); buffer = buffer.slice(end + 2); }
          }
          buffer += decoder.decode();
          if (buffer.trim()) forward(buffer);
          res.end();
        } catch (error) {
          run.errors.push(`proxy: ${error.message}`);
          if (!res.headersSent) res.writeHead(502);
          res.end();
        }
      });
    },
  }] });
  await server.listen();
  const address = server.httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;
  let browser;
  try { browser = await chromium.launch({ channel: 'chrome', headless: true }); }
  catch (error) { await server.close(); throw error; }

  async function start({ id, protocol, question, url, body, submit = fetch }) {
    if (active) throw new Error('A browser case is already active');
    if (!['TEMP', 'FILTER', 'LAB'].includes(id) || !labels[protocol]) throw new Error('Invalid case or protocol');
    const target = new URL(url);
    if (target.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) || target.username || target.password) throw new Error('Capture endpoint must be local HTTP');
    const caseDir = resolve(output, `${id}-${protocol}`);
    await mkdir(caseDir, { recursive: true });
    const run = active = { url: target.href, body, submit, used: false, started: null, errors: [] };
    const result = { id, protocol, firstInteractionMs: null, interaction: null, status: null, errors: run.errors, blocked: [] };
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' });
    let page;
    try {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      await context.route('**/*', route => {
        const requestUrl = new URL(route.request().url());
        if (requestUrl.origin !== origin || (requestUrl.pathname.startsWith('/api/') && requestUrl.pathname !== '/api/answer')) {
          result.blocked.push(requestUrl.href); return route.abort();
        }
        return route.continue();
      });
      page = await context.newPage();
      page.on('pageerror', error => run.errors.push(`page: ${error.message}`));
      await page.goto(`${origin}/#model`);
      await page.getByRole('combobox', { name: '回答来源' }).click();
      await page.getByRole('option', { name: '真实模式', exact: true }).click();
      await page.getByRole('combobox', { name: '输出协议' }).click();
      await page.getByRole('option', { name: labels[protocol], exact: true }).click();
      await page.getByRole('textbox', { name: '问题' }).fill(question);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      const preview = page.getByTestId('model-preview');
      const deadline = Date.now() + 150000;
      let attempted = false;
      while (Date.now() < deadline) {
        result.status = (await page.getByTestId('model-status').innerText()).trim();
        if (!attempted) {
          const sliders = preview.getByRole('slider');
          const preferred = preview.getByRole('slider', { name: id === 'TEMP' ? /摄氏|温度/ : id === 'FILTER' ? /门槛|最低|库存/ : /任务数/ });
          const control = await preferred.count() === 1 ? preferred : id !== 'LAB' && await sliders.count() === 1 ? sliders : null;
          if (control && await control.isVisible() && await control.isEnabled()) {
            const targetValue = id === 'TEMP' ? 30 : id === 'FILTER' ? 8 : 110;
            const bounds = await control.evaluate(el => ({ min: Number(el.min || 0), max: Number(el.max || 100), step: Number(el.step || 1), initial: el.value }));
            const delta = (targetValue - Number(bounds.initial)) / bounds.step;
            if (Number.isInteger(delta) && Math.abs(delta) <= 150 && targetValue >= bounds.min && targetValue <= bounds.max) {
              attempted = true;
              const before = await preview.innerText();
              await control.focus();
              const key = delta < 0 ? 'ArrowLeft' : 'ArrowRight';
              if (delta !== 0) {
                await page.keyboard.press(key);
                await page.waitForTimeout(150);
                const firstValue = await control.inputValue();
                if (Number(firstValue) === Number(bounds.initial) + Math.sign(delta) * bounds.step && run.started !== null) {
                  result.firstInteractionMs = Math.round(performance.now() - run.started);
                  result.firstInteraction = { initial: bounds.initial, actual: firstValue, duringGeneration: result.status === '正在生成' };
                }
              }
              for (let i = 1; i < Math.abs(delta); i++) await page.keyboard.press(key);
              await page.waitForTimeout(150);
              const after = await preview.innerText();
              const actual = await control.inputValue();
              result.interaction = { target: targetValue, initial: bounds.initial, actual, before, after, duringGeneration: result.status === '正在生成' };
              if (id === 'TEMP') result.sliderStyle = await control.evaluate(el => ({ className: el.className, outerHTML: el.outerHTML, color: getComputedStyle(el).color, accentColor: getComputedStyle(el).accentColor, thumbSize: getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size'), parentText: el.parentElement?.innerText }));
              await page.screenshot({ path: resolve(caseDir, 'interaction.png'), fullPage: true, animations: 'disabled' });
            }
          }
          if (!attempted && id === 'LAB') {
            const group = preview.getByRole('group', { name: /任务数/ });
            const plus = preview.getByRole('button', { name: /增加任务数/ });
            if (await group.count() === 1 && await plus.count() === 1 && await plus.isVisible()) {
              const output = group.locator('output');
              const initial = Number(await output.innerText());
              if (Number.isInteger(initial) && initial < 110 && 110 - initial <= 100) {
                attempted = true;
                const before = await preview.innerText();
                await plus.click();
                await page.waitForTimeout(150);
                const firstValue = Number(await output.innerText());
                if (firstValue === initial + 1 && run.started !== null) {
                  result.firstInteractionMs = Math.round(performance.now() - run.started);
                  result.firstInteraction = { initial, actual: firstValue, duringGeneration: result.status === '正在生成' };
                }
                for (let i = 1; i < 110 - initial; i++) await plus.click();
                await page.waitForTimeout(150);
                result.interaction = { target: 110, initial, actual: await output.innerText(), before, after: await preview.innerText(), duringGeneration: result.status === '正在生成' };
                await page.screenshot({ path: resolve(caseDir, 'interaction.png'), fullPage: true, animations: 'disabled' });
              }
            }
          }
        }
        if (/^(已完成|部分完成|生成失败|已中断|已取消)$/.test(result.status)) break;
        await page.waitForTimeout(200);
      }
      result.completedMs = run.started === null ? null : Math.round(performance.now() - run.started);
      result.preview = await preview.innerText();
      result.businessTarget = id === 'TEMP' ? /86\s*°?F/i.test(result.preview) : id === 'FILTER' ? /梨/.test(result.preview) && /桃/.test(result.preview) && !/苹果/.test(result.preview) : /18\.48/.test(result.preview) && /82\.5/.test(result.preview);
      if (id === 'FILTER') result.visibleRows = await preview.getByRole('row').allTextContents();
      const raw = page.getByTestId('model-raw');
      result.raw = await raw.count() ? await raw.textContent() : null;
      result.diagnostics = await page.getByTestId('model-diagnostic-entry').allTextContents();
      result.uiErrors = await page.getByTestId('model-error').allTextContents();
      await page.screenshot({ path: resolve(caseDir, 'terminal.png'), fullPage: true, animations: 'disabled' });
    } catch (error) {
      run.errors.push(error.message);
      await page?.screenshot({ path: resolve(caseDir, 'error.png'), fullPage: true }).catch(() => {});
    } finally {
      await context.tracing.stop({ path: resolve(caseDir, 'trace.zip') }).catch(error => run.errors.push(`trace: ${error.message}`));
      await context.close();
      await writeFile(resolve(caseDir, 'report.json'), JSON.stringify(result, null, 2));
      active = undefined;
    }
    return result;
  }
  return { start, close: async () => { await browser.close(); await server.close(); } };
}
