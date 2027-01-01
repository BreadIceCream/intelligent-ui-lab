import { settingsRead } from '../settings-read.mjs';
import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { batchFile, createBatchOutput, readBatch } from '../batch-paths.mjs';
import { captureModelInspector } from '../model-inspector.mjs';
import { readResults, recordPreviewErrors, waitForControls } from '../replay-controls.mjs';
import { generalizationCases } from './cases.mjs';
import { isProgramFrame, withAnswerId } from '../program-frames.mjs';

// 仅重放已有的下游消息，任何非本地请求均被拦截。
const [batch, ...ids] = process.argv.slice(2);
if (!batch) throw new Error('用法：node tests/live/generalization/browser.mjs <batch> [G01R1 ...]');
const suite = ids[0] === '--suite';
if (suite) ids.shift();
const foundations = ids[0] === '--foundations';
if (foundations) ids.shift();
const batchRoot = readBatch(batch);
const manifest = suite ? JSON.parse(await readFile(batchFile(batchRoot, 'manifest.json'), 'utf8')) : null;
if (suite && (!['test', 'validation'].includes(manifest.split) || ids.length)) throw new Error('套件回放要求清单中的有效分组和完整登记题目');
const suiteRegistry = suite ? await import('../suite/cases.mjs') : null;
const registered = suite ? suiteRegistry.casesFor(manifest.split).map((item, index) => ({ ...item, index: index + 1, round: 1 })) : foundations
  ? JSON.parse(await readFile(new URL('../foundations.json', import.meta.url), 'utf8'))
    .map(item => ({ ...item, interactive: true, holdout: false }))
  : generalizationCases;
if (suite && (manifest.kind !== 'independent-evaluation' || manifest.protocol !== 'cfg' ||
    manifest.casesHash !== createHash('sha256').update(JSON.stringify(suiteRegistry.suiteCases)).digest('hex') ||
    JSON.stringify(manifest.slots) !== JSON.stringify(registered.map(item => item.id)))) throw new Error('套件清单与登记不一致');
const known = new Map(registered.map(item => [item.id, item]));
if (new Set(ids).size !== ids.length || ids.some(id => !known.has(id))) throw new Error('题号未知或重复');
const cases = ids.length ? ids.map(id => known.get(id)) : registered;
const output = createBatchOutput(batchRoot, 'browser');
const labels = { cfg: 'C · Custom Tools + CFG', legacy: 'A · 现有 Markdown', json: 'B · Structured Outputs' };
const { createServer } = createRequire(resolve('apps/client/package.json'))('vite');
const server = await createServer({ root: 'apps/client', envDir: false, cacheDir: 'node_modules/.vite-playwright', server: { host: '127.0.0.1', port: 4173, strictPort: true } });
const report = {};
let browser;
const save = async () => writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

try {
  await server.listen();
  const channel = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined;
  browser = await chromium.launch({ channel, headless: true });
  for (const item of cases) {
    const { id, index, round, interactive, holdout } = item;
    const caseRoot = resolve(output, id);
    await mkdir(caseRoot);
    const result = report[id] = {
      id, index, round, interactive, holdout, rawEqualsDeltas: false, hasUI: false,
      terminal: null, attempts: [], controls: [], observations: {}, errors: [], blocked: [],
      ...(suite && { lookupMatches: false, recordHash: null }),
    };
    let context, page;
    try {
      const recordBytes = await readFile(batchFile(batchRoot, `${id}.json`));
      if (suite) result.recordHash = createHash('sha256').update(recordBytes).digest('hex');
      const record = JSON.parse(recordBytes.toString('utf8'));
      if (!record.meta || !Array.isArray(record.events)) throw new Error('记录缺少 meta 或 events 数组');
      if (record.meta.id !== id || record.meta.question !== item.question) throw new Error('记录题号或题干与预登记不一致');
      const protocol = record.meta.protocol;
      if (!Object.hasOwn(labels, protocol)) throw new Error('记录缺少有效协议');
      const messages = record.events.map(event => event.message);
      if (messages.some(message => !message || typeof message.type !== 'string')) throw new Error('记录包含无效消息');
      const capturedAnswerId = messages[0]?.answerId;
      if (typeof capturedAnswerId !== 'string' || messages.some(message => message.answerId !== capturedAnswerId ||
        (isProgramFrame(message) && message.program?.answerId !== capturedAnswerId))) throw new Error('记录中的回答归属不一致');
      const original = messages.filter(message => message.type === 'model.delta').map(message => message.delta).join('');
      result.observations.protocol = protocol;
      result.observations.smokeSynthetic = record.meta.smokeSynthetic === true;
      result.observations.captureEnd = record.meta.end ?? null;
      result.observations.originalLength = original.length;
      result.observations.streamTerminal = messages.filter(message => /^answer\.(?:complete|error)$/.test(message.type)).map(message => ({ type: message.type, partial: message.partial ?? null }));
      result.observations.streamDiagnosticCount = messages.filter(message => message.type === 'diagnostic').length;
      context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce', serviceWorkers: 'block' });
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      await context.addInitScript(() => {
        const writes = [];
        window.__generalizationClipboard = writes;
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { writes.push(text); } } });
      });
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://127.0.0.1:4173') {
          result.blocked.push({ origin: url.origin, path: url.pathname });
          return route.abort();
        }
        if (url.pathname === '/api/settings') return settingsRead(route);
        if (url.pathname === '/api/answer') {
          const request = route.request().postDataJSON();
          result.observations.answerRequests = (result.observations.answerRequests ?? 0) + 1;
          if (request.mode !== 'live' || request.protocol !== protocol || result.observations.answerRequests !== 1) {
            result.errors.push('本地提交与记录协议不符或重复提交');
            return route.abort();
          }
          const body = messages.map(message => `data: ${JSON.stringify(withAnswerId(message, request.answerId))}\n\n`).join('');
          return route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body });
        }
        if (url.pathname.startsWith('/api/')) {
          result.blocked.push({ origin: url.origin, path: url.pathname });
          return route.abort();
        }
        return route.continue();
      });
      page = await context.newPage();
      recordPreviewErrors(page, result.errors);
      page.on('worker', worker => { (result.observations.workers ??= []).push(worker.url()); });
      await page.goto('http://127.0.0.1:4173/#model');
      await page.getByRole('combobox', { name: '回答来源' }).click();
      await page.getByRole('option', { name: '真实模式', exact: true }).click();
      await page.getByRole('combobox', { name: '输出协议' }).click();
      await page.getByRole('option', { name: labels[protocol], exact: true }).click();
      await page.getByRole('textbox', { name: '问题' }).fill(`离线回放 ${id}`);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await page.waitForFunction(() => /^(已完成|部分完成|生成失败|已中断|已取消)$/.test(document.querySelector('[data-testid="model-status"]')?.textContent?.trim() ?? ''), null, { timeout: 90_000 });
      result.terminal = (await page.getByTestId('model-status').innerText()).trim();
      const preview = page.getByTestId('model-preview');
      if (suite) {
        const { verifyLookup } = await import('../suite/browser-checks.mjs');
        result.lookupMatches = await verifyLookup(page, messages);
      }
      const { raw, diagnostics, uiErrors, runErrors } = await captureModelInspector(page).catch(error => {
        result.errors.push(`检查回答失败：${error.message}`);
        return { raw: null, diagnostics: null, uiErrors: null, runErrors: null };
      });
      result.rawEqualsDeltas = raw !== null && raw === original;
      Object.assign(result.observations, { renderedRawLength: raw?.length ?? null, modelErrors: uiErrors, diagnostics, runErrors });
      const snapshot = async stage => {
        await waitForControls(preview);
        const info = await preview.evaluate(root => {
          const visible = element => {
            const style = getComputedStyle(element);
            return style.visibility !== 'hidden' && style.display !== 'none' && element.getClientRects().length > 0;
          };
          const componentNames = [...new Set([...root.querySelectorAll('[class*="iui-"]')].filter(visible).flatMap(element => [...element.classList].filter(name => name.startsWith('iui-'))))].sort();
          const controls = [...root.querySelectorAll('input, textarea, select, button, [role="slider"], [role="checkbox"], [role="switch"], [role="combobox"], [role="radio"]')].filter(visible).map(element => ({
            tag: element.tagName.toLowerCase(), role: element.getAttribute('role'), type: element.getAttribute('type'),
            label: element.getAttribute('aria-label') ?? (element.labels ? [...element.labels].map(label => label.textContent?.trim()).join(' ') : null),
            text: element.textContent?.trim() ?? '', value: 'value' in element ? element.value : null,
            checked: 'checked' in element ? element.checked : element.getAttribute('aria-checked'),
            disabled: 'disabled' in element ? element.disabled : element.getAttribute('aria-disabled') === 'true',
          }));
          return { text: root.innerText, html: root.innerHTML, componentNames, controls };
        });
        await writeFile(resolve(caseRoot, `${stage}.html`), info.html, 'utf8');
        await writeFile(resolve(caseRoot, `${stage}.json`), JSON.stringify(info, null, 2), 'utf8');
        await page.screenshot({ path: resolve(caseRoot, `${stage}.png`), fullPage: true, animations: 'disabled' });
        return info;
      };
      const initial = await snapshot('initial');
      if (suite) {
        // 编译器总会生成根 Box；只有 Markdown 子节点时这层不是额外界面。
        const program = messages.filter(isProgramFrame).at(-1)?.program;
        const markdownOnly = program?.sites[0]?.type === 'Box' && program.regions.length === 0 &&
          program.sites.slice(1).every(site => site.type === 'Markdown');
        result.hasUI = !markdownOnly && await preview.locator('[class*="iui-"]:not(.iui-markdown):not(.iui-markdown *)').count() > 0;
      } else result.hasUI = initial.componentNames.length > 0;
      result.controls = initial.controls;
      result.observations.initialText = initial.text;
      result.observations.componentNames = initial.componentNames;
      result.observations.visibleControlCount = initial.controls.length;
      if (suite) {
        const { evaluateSuite } = await import('../suite/browser-checks.mjs');
        result.suite = await evaluateSuite(page, item, async index => snapshot(`step-${index}`),
          async index => page.screenshot({ path: resolve(caseRoot, `step-${index}-unobserved.png`), fullPage: true, animations: 'disabled' }));
      } else if (interactive) {
        const candidates = [
          ['slider', 'input[type="range"]'],
          ['number', 'input[type="number"], input[role="spinbutton"]'],
          ['check', 'input[type="checkbox"], input[type="radio"]'],
          ['text', 'input[type="text"]:not([role]), input:not([type]):not([role]), textarea'],
          ['select', 'select'],
          ['combobox', '[role="combobox"]'],
          ['button', 'button'],
        ];
        let changedReadout = false;
        for (const [kind, selector] of candidates) {
          if (changedReadout || result.attempts.length >= 12) break;
          const elements = preview.locator(selector);
          const count = Math.min(await elements.count(), 8);
          for (let i = 0; i < count && !changedReadout && result.attempts.length < 12; i++) {
            const element = elements.nth(i);
            if (!await element.isVisible().catch(() => false) || !await element.isEnabled().catch(() => false)) continue;
            const detail = await element.evaluate(el => ({
              tag: el.tagName.toLowerCase(), type: el.getAttribute('type'), role: el.getAttribute('role'),
              label: el.getAttribute('aria-label') ?? (el.labels ? [...el.labels].map(label => label.textContent?.trim()).join(' ') : ''),
              text: el.textContent?.trim() ?? '', value: 'value' in el ? el.value : null,
              checked: 'checked' in el ? el.checked : null,
            }));
            if (kind === 'button' && !/^(?:\+|−|-|增加(?:.+)?|减少(?:.+)?|加一|减一|下一项|下一页)$/.test(detail.text || detail.label || '')) continue;
            if (kind === 'check' && detail.type === 'radio' && detail.checked) continue;
            const attempt = { kind, control: detail, outcome: 'unresolved' };
            result.attempts.push(attempt);
            try {
              const before = await preview.innerText();
              const beforeReadouts = await readResults(preview);
              if (kind === 'slider') {
                const bounds = await element.evaluate(el => ({ min: Number(el.min || 0), max: Number(el.max || 100), value: Number(el.value) }));
                if (!Number.isFinite(bounds.value) || bounds.min >= bounds.max) throw new Error('滑块范围无可用改变');
                await element.focus();
                await page.keyboard.press(bounds.value < bounds.max ? 'ArrowRight' : 'ArrowLeft');
              } else if (kind === 'number') {
                const bounds = await element.evaluate(el => ({ min: el.min === '' ? -Infinity : Number(el.min), max: el.max === '' ? Infinity : Number(el.max), step: Number(el.step) || 1, value: Number(el.value) }));
                if (![bounds.value, bounds.step].every(Number.isFinite) || bounds.step <= 0) throw new Error('数字控件无可用改变');
                const next = bounds.value + bounds.step <= bounds.max ? bounds.value + bounds.step : bounds.value - bounds.step;
                if (next < bounds.min || next > bounds.max) throw new Error('数字控件已达边界');
                await element.fill(String(Number(next.toPrecision(12))));
                await element.blur();
              } else if (kind === 'check') {
                await element.click();
              } else if (kind === 'text') {
                if (await element.getAttribute('readonly') !== null) throw new Error('输入框只读');
                const old = await element.inputValue();
                const next = old.trim() !== '' && Number.isFinite(Number(old)) ? String(Number(old) + 1) : `${old}测试`;
                await element.fill(next);
              } else if (kind === 'select') {
                const current = await element.inputValue();
                const options = await element.locator('option:not([disabled])').evaluateAll(nodes => nodes.map(node => ({ value: node.value, text: node.textContent?.trim() })));
                const next = options.find(option => option.value !== current);
                if (!next) throw new Error('没有其他可选项');
                await element.selectOption(next.value);
              } else if (kind === 'combobox') {
                const current = detail.tag === 'input' ? await element.inputValue() : (await element.innerText()).trim();
                await element.click();
                const options = page.getByRole('option');
                await options.first().waitFor({ state: 'visible', timeout: 2_000 });
                const n = await options.count();
                let chosen = false;
                for (let j = 0; j < n; j++) {
                  const option = options.nth(j);
                  if (await option.isVisible() && await option.isEnabled() && (await option.innerText()).trim() !== current) {
                    await option.click(); chosen = true; break;
                  }
                }
                if (!chosen) { await page.keyboard.press('Escape'); throw new Error('没有其他可见选项'); }
              } else await element.click();
              const afterReadouts = await readResults(preview, beforeReadouts);
              const after = await preview.innerText();
              const afterControl = await element.evaluate(el => ({ value: 'value' in el ? el.value : null, checked: 'checked' in el ? el.checked : null })).catch(() => null);
              attempt.controlAfter = afterControl;
              attempt.visibleTextChanged = before !== after;
              attempt.readoutBefore = beforeReadouts;
              attempt.readoutAfter = afterReadouts;
              attempt.readoutChanged = (beforeReadouts.length > 0 || afterReadouts.length > 0) && JSON.stringify(beforeReadouts) !== JSON.stringify(afterReadouts);
              attempt.outcome = attempt.readoutChanged ? 'readout-change' : before !== after ? 'visible-change-unconfirmed' : 'no-visible-text-change';
              changedReadout = attempt.readoutChanged;
              if (changedReadout) await snapshot('after-action');
            } catch (error) {
              attempt.detail = error instanceof Error ? error.message : String(error);
              await page.keyboard.press('Escape').catch(() => {});
            }
          }
        }
        result.observations.interaction = changedReadout ? '已观察到读数或结果展示变化，业务结果仍需独立核验' : '未观察到可确认的读数变化，需人工复核控件与操作';
        if (!changedReadout && result.attempts.some(attempt => attempt.visibleTextChanged)) await snapshot('after-actions-unconfirmed');
      } else result.observations.interaction = '题目未登记为交互题，保留初始界面供人工复核';
      result.observations.noExternalRequests = result.blocked.length === 0;
      result.observations.noPageErrors = !result.errors.some(error => /^(?:pageerror|asset):/.test(error));
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
      if (suite && !result.suite) result.suite = { pass: null, steps: [], reason: 'evidence-unavailable' };
      if (page) await page.screenshot({ path: resolve(caseRoot, 'error.png'), fullPage: true, animations: 'disabled' }).catch(() => {});
      else result.observations.evidenceUnavailable = '记录无法读取或校验，未创建浏览器页面，因此没有截图、DOM 或轨迹。';
    } finally {
      if (context) {
        await context.tracing.stop({ path: resolve(caseRoot, 'trace.zip') }).catch(error => result.errors.push(`trace: ${error.message}`));
        await context.close();
      }
      await writeFile(resolve(caseRoot, 'report.json'), JSON.stringify(result, null, 2), 'utf8');
      await save();
      console.log(suite && manifest.split === 'validation' ? `${id}: 已处理` : `${id}: ${result.terminal ?? '未完成'}，原文${result.rawEqualsDeltas ? '一致' : '未确认'}，${result.observations.interaction ?? '已完成界面检查'}`);
    }
  }
} finally {
  await browser?.close();
  await server.close();
  await save();
}
