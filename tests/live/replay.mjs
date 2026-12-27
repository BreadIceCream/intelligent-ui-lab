import { chromium } from '@playwright/test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const { createServer } = createRequire(resolve('apps/client/package.json'))('vite');

// Only locally captured downstream SSE is replayed; no API request leaves the browser.
const [batch, ...selected] = process.argv.slice(2);
if (!batch || !/^[A-Za-z0-9_-]+$/.test(batch)) throw new Error('Usage: node tests/live/replay.mjs <batch> [case ID ...]');
const root = resolve('test-results', batch);
const output = resolve(root, 'browser-replay');
await mkdir(output, { recursive: true });
const cases = JSON.parse(await readFile(resolve('tests/live/cases.json'), 'utf8'));
cases.push(JSON.parse(await readFile(resolve('tests/live/temperature.json'), 'utf8')));
const protocolLabels = { cfg: 'C · Custom Tools + CFG', legacy: 'A · 现有 Markdown', json: 'B · Structured Outputs' };
const chosen = selected.length ? cases.filter(item => selected.includes(item.id)) : cases;
if (chosen.length !== (selected.length || cases.length)) throw new Error('Unknown or duplicate case ID');
const server = await createServer({ root: 'apps/client', envDir: false, cacheDir: 'node_modules/.vite-playwright', server: { host: '127.0.0.1', port: 4173, strictPort: true } });
let browser;
const report = await readFile(resolve(output, 'report.json'), 'utf8').then(JSON.parse, () => ({}));
const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
let caseOutput;
async function save(id) {
  await writeFile(resolve(caseOutput, 'report.json'), JSON.stringify(report[id], null, 2), 'utf8');
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
}
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const testCase of chosen) {
    const { id, expected } = testCase;
    caseOutput = resolve(output, id, runId);
    await mkdir(caseOutput, { recursive: true });
    const item = report[id] = { runId, expected, checks: {}, observations: {}, steps: [], attempts: [], blocked: [], errors: [] };
    let context, page;
    try {
      const record = JSON.parse(await readFile(resolve(root, `${id}.json`), 'utf8'));
      if (!Array.isArray(record.events)) throw new Error('Missing events array');
      const protocol = record.meta.protocol;
      if (!Object.hasOwn(protocolLabels, protocol)) throw new Error('记录缺少有效协议标识');
      const messages = record.events.map(event => event.message);
      const original = messages.filter(message => message.type === 'model.delta').map(message => message.delta).join('');
      item.observations.captureMeta = record.meta;
      item.observations.streamDiagnostics = messages.filter(message => message.type === 'diagnostic');
      item.observations.streamTerminal = messages.filter(message => /^answer\.(complete|error)$/.test(message.type));
      await save(id);
      context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce', serviceWorkers: 'block' });
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      await context.addInitScript(() => {
        const writes = [];
        window.__replayClipboard = writes;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { writes.push(text); } } });
      });
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://127.0.0.1:4173') {
          item.blocked.push({ origin: url.origin, path: url.pathname });
          return route.abort();
        }
        if (url.pathname === '/api/answer') {
          const request = route.request().postDataJSON();
          if (request.mode !== 'live' || request.protocol !== protocol) { item.errors.push('本次提交与采集协议不符'); return route.abort(); }
          const body = messages.map(originalMessage => {
            const message = structuredClone(originalMessage);
            message.answerId = request.answerId;
            if (message.type === 'program.snapshot') message.program.answerId = request.answerId;
            return `data: ${JSON.stringify(message)}\n\n`;
          }).join('');
          return route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body });
        }
        if (url.pathname.startsWith('/api/')) { item.blocked.push({ origin: url.origin, path: url.pathname }); return route.abort(); }
        return route.continue();
      });
      page = await context.newPage();
      page.on('pageerror', error => { item.errors.push(`pageerror: ${error.message}`); });
      await page.goto('http://127.0.0.1:4173/#model');
      await page.getByRole('combobox', { name: '回答来源' }).click();
      await page.getByRole('option', { name: '真实模式', exact: true }).click();
      await page.getByRole('combobox', { name: '输出协议' }).click();
      await page.getByRole('option', { name: protocolLabels[protocol], exact: true }).click();
      await page.getByRole('textbox', { name: '问题' }).fill(`离线回放 ${id}`);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await page.waitForFunction(() => /^(已完成|部分完成|生成失败|已中断)$/.test(document.querySelector('[data-testid="model-status"]')?.textContent?.trim() ?? ''), null, { timeout: 90000 });
      const preview = page.getByTestId('model-preview');
      const raw = page.getByTestId('model-raw');
      const actual = await raw.count() ? await raw.textContent() : '';
      item.checks.rawEqualsDeltas = actual === original;
      item.observations.rawLength = actual?.length ?? 0;
      item.observations.expectedRawLength = original.length;
      item.observations.status = await page.getByTestId('model-status').innerText();
      item.observations.errors = await page.getByTestId('model-error').allTextContents();
      item.observations.diagnostics = await page.getByTestId('model-diagnostic-entry').allTextContents();
      async function capture(step) {
        const state = {
          step,
          text: await preview.innerText(),
          html: await preview.innerHTML(),
          controls: await preview.locator('input, textarea, select, button, [role="slider"], [role="checkbox"], [role="combobox"]').evaluateAll(els => els.map(el => ({
            tag: el.tagName, role: el.getAttribute('role'), type: el.getAttribute('type'), label: el.getAttribute('aria-label'),
            text: el.textContent?.trim(), value: 'value' in el ? el.value : null,
            checked: 'checked' in el ? el.checked : el.getAttribute('aria-checked'), disabled: 'disabled' in el ? el.disabled : null,
          }))),
          clipboard: await page.evaluate(() => window.__replayClipboard),
        };
        item.steps.push(state);
        await save(id);
        await page.screenshot({ path: resolve(caseOutput, `${step}.png`), fullPage: true, animations: 'disabled' });
      }
      await capture('initial');
      // A missing or differently named control is recorded as an unresolved path,
      // not as a conclusion about whether the generated answer is correct.
      async function setSlider(label, target, stepName) {
        const attempt = { action: stepName, target, outcome: 'unresolved' };
        item.attempts.push(attempt);
        try {
          let control = preview.getByRole('slider', { name: label });
          if (await control.count() !== 1) {
            const all = preview.getByRole('slider');
            if (['Q21', 'TABLE'].includes(id) || await all.count() !== 1) throw new Error('无法唯一识别滑块');
            control = all;
          }
          const bounds = await control.evaluate(el => ({ min: Number(el.min || 0), max: Number(el.max || 100), step: Number(el.step || 1) }));
          const presses = (target - bounds.min) / bounds.step;
          if (!Number.isInteger(presses) || presses < 0 || presses > 120 || target > bounds.max) throw new Error('目标超出可安全操作的范围');
          await control.focus();
          await page.keyboard.press('Home');
          for (let i = 0; i < presses; i++) await page.keyboard.press('ArrowRight');
          await page.waitForTimeout(250);
          attempt.actual = await control.inputValue();
          attempt.outcome = Number(attempt.actual) === target ? 'reached' : 'not-reached';
          await capture(stepName);
        } catch (error) {
          attempt.detail = error instanceof Error ? error.message : String(error);
          await capture(`${stepName}-unresolved`).catch(() => {});
        }
        await save(id);
      }
      const targets = {
        BAR: [[/当前|转化|比例|数值/, 80, 'target-80']],
        LINE: [[/倍率|倍数/, 2, 'target-multiplier-2']],
        DONUT: [[/餐费|餐饮/, 60, 'target-food-60']],
        FILTER: [[/门槛|最低|库存/, 8, 'target-threshold-8']],
        Q19: [[/用水|水量|吨/, 10, 'target-water-10'], [/用水|水量|吨/, 11, 'target-water-11']],
      };
      for (const [label, value, stepName] of targets[id] ?? []) await setSlider(label, value, stepName);
      async function setStepper(label, target, stepName) {
        const attempt = { action: stepName, target, outcome: 'unresolved' };
        item.attempts.push(attempt);
        try {
          const group = preview.getByRole('group', { name: label });
          if (await group.count() !== 1) throw new Error('无法唯一识别步进控件');
          const output = group.locator('output');
          const value = Number(await output.innerText());
          if (!Number.isInteger(value) || Math.abs(target - value) > 100) throw new Error('步进值无法安全操作');
          const button = group.getByRole('button', { name: target >= value ? /增加/ : /减少/ });
          for (let i = 0; i < Math.abs(target - value); i++) await button.click();
          await page.waitForTimeout(250);
          attempt.actual = await output.innerText();
          attempt.outcome = Number(attempt.actual) === target ? 'reached' : 'not-reached';
          await capture(stepName);
        } catch (error) {
          attempt.detail = error instanceof Error ? error.message : String(error);
          await capture(`${stepName}-unresolved`).catch(() => {});
        }
        await save(id);
      }
      if (id === 'TABLE') await setStepper(/笔记本/, 3, 'target-notebook-3');
      if (id === 'Q21') {
        await setStepper(/纸张|张数/, 7, 'target-paper-7');
        await setSlider(/售价|单价|价格/, 3, 'target-price-3');
        await setStepper(/纸张|张数/, 5, 'target-paper-5');
        await setSlider(/售价|单价|价格/, 2, 'target-price-2');
      }
      if (id === 'LAB') {
        if (await preview.getByRole('slider', { name: /任务数/ }).count() === 1) {
          await setSlider(/任务数/, 110, 'target-tasks-110');
        } else {
          const attempt = { action: '任务数加十', outcome: 'unresolved' };
          item.attempts.push(attempt);
          try {
            const plus = preview.getByRole('button', { name: /增加任务数/ });
            if (await plus.count() !== 1) throw new Error('无法唯一识别任务数增加按钮');
            for (let i = 0; i < 10; i++) await plus.click();
            attempt.outcome = 'performed';
            await capture('target-tasks-plus-10');
          } catch (error) {
            attempt.detail = error instanceof Error ? error.message : String(error);
            await capture('target-tasks-plus-10-unresolved').catch(() => {});
          }
          await save(id);
        }
      }
      async function tryAction(name, action) {
        const attempt = { action: name, outcome: 'unresolved' };
        item.attempts.push(attempt);
        try {
          await action();
          attempt.outcome = 'performed';
          await capture(name);
        } catch (error) {
          attempt.detail = error instanceof Error ? error.message : String(error);
          await capture(`${name}-unresolved`).catch(() => {});
        }
        await save(id);
      }
      if (id === 'LAB') {
        for (const [name, label] of [['analysis-cost', /费用占比/], ['analysis-flow', /任务流/]]) {
          await tryAction(name, async () => {
            const radio = preview.getByRole('radio', { name: label });
            if (await radio.count() !== 1) throw new Error('无法唯一识别分析视图');
            await radio.check();
          });
        }
        await tryAction('checklist-one', async () => {
          const box = preview.getByRole('checkbox', { name: /确认智能体与基准集|运行环境已配置/ });
          if (await box.count() !== 1) throw new Error('无法唯一识别清单项');
          await box.check();
        });
        await tryAction('copy-configuration', async () => {
          const copy = preview.getByRole('button', { name: /复制/ });
          if (await copy.count() !== 1) throw new Error('无法唯一识别复制按钮');
          await copy.click();
        });
        await tryAction('reset-defaults', async () => {
          const reset = preview.getByRole('button', { name: /恢复默认|重置/ });
          if (await reset.count() !== 1) throw new Error('无法唯一识别重置按钮');
          await reset.click();
          await page.waitForTimeout(250);
        });
      }
      if (id === 'DATE') {
        await tryAction('select-date-13', async () => {
          const opener = preview.getByRole('button', { name: /出发|日期/ });
          if (await opener.count() !== 1) throw new Error('无法唯一识别日期控件');
          await opener.click();
          const day = page.getByRole('button', { name: '2027年5月13日', exact: true });
          if (await day.count() !== 1) throw new Error('无法唯一识别目标日期');
          await day.click();
        });
        await tryAction('pickup', async () => {
          const check = preview.getByRole('checkbox', { name: /接送/ });
          if (await check.count() !== 1) throw new Error('无法唯一识别接送选项');
          await check.check();
        });
        await tryAction('copy-summary', async () => {
          const copy = preview.getByRole('button', { name: /复制.*摘要|复制/ });
          if (await copy.count() !== 1) throw new Error('无法唯一识别复制按钮');
          await copy.click();
        });
      }
      if (id === 'GEO') await tryAction('carousel-next', async () => {
        const next = preview.getByRole('button', { name: /下一项|下一页/ });
        if (await next.count() !== 1) throw new Error('无法唯一识别翻页按钮');
        await next.click();
        await page.waitForTimeout(1000);
        item.observations.carousel = await preview.locator('.iui-carousel').evaluateAll(els => els.map(el => {
          const track = el.querySelector('[role="list"]');
          if (!track) return null;
          const viewport = track.getBoundingClientRect();
          return { scrollLeft: track.scrollLeft, width: track.clientWidth, scrollWidth: track.scrollWidth,
            items: [...track.children].map(child => { const rect = child.getBoundingClientRect(); return { text: child.textContent?.trim(), left: rect.left, right: rect.right, viewportLeft: viewport.left, viewportRight: viewport.right }; }) };
        }));
        item.observations.links = await preview.locator('a').evaluateAll(els => els.map(el => ({ href: el.href, target: el.target, rel: el.rel })));
        await preview.locator('.iui-carousel').first().screenshot({ path: resolve(caseOutput, 'carousel-next-detail.png'), animations: 'disabled' });
      });
      if (id === 'DATA') {
        await page.waitForTimeout(7000);
        item.observations.formula = await preview.locator('.iui-formula').evaluateAll(els => els.map(el => ({
          text: el.textContent, katex: !!el.querySelector('.katex'), fractions: el.querySelectorAll('.katex .mfrac').length,
        })));
        await capture('formula-settled');
      }
      const controls = preview.locator('input:not([type="hidden"]), textarea, select');
      const count = await controls.count();
      for (let i = 0; i < Math.min(count, 12); i++) {
        const control = controls.nth(i);
        try {
          if (!await control.isVisible() || !await control.isEnabled()) continue;
          const type = await control.getAttribute('type');
          const tag = await control.evaluate(el => el.tagName.toLowerCase());
          if (type === 'range') {
            await control.focus();
            await page.keyboard.press('ArrowRight');
          } else if (type === 'checkbox') await control.click();
          else if (tag === 'select') {
            const choices = await control.locator('option:not([disabled])').count();
            if (choices < 2) continue;
            await control.selectOption({ index: 1 });
          } else if (tag === 'textarea' || ['text', 'number', null].includes(type)) {
            const value = await control.inputValue();
            await control.fill(type === 'number' ? String((Number(value) || 0) + 1) : `${value} 测试`);
          } else continue;
          await page.waitForTimeout(250);
          await capture(`control-${i + 1}`);
        } catch (error) {
          item.attempts.push({ action: `control-${i + 1}`, outcome: 'unresolved', detail: error instanceof Error ? error.message : String(error) });
          await capture(`control-${i + 1}-unresolved`).catch(() => {});
          await save(id);
        }
      }
      item.checks.noExternalRequests = item.blocked.length === 0;
      item.checks.noPageErrors = !item.errors.some(error => error.startsWith('pageerror:'));
      await save(id);
    } catch (error) {
      item.errors.push(error instanceof Error ? error.message : String(error));
      await save(id);
      if (page) await page.screenshot({ path: resolve(caseOutput, 'error.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
    } finally {
      if (context) {
        await context.tracing.stop({ path: resolve(caseOutput, 'trace.zip') }).catch(error => item.errors.push(`trace: ${error.message}`));
        await context.close();
      }
      await save(id);
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
