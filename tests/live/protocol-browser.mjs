import { settingsRead } from './settings-read.mjs';
import { chromium, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { meetsLabTarget, readLabMetrics } from './lab-evidence.mjs';
import { captureModelInspector } from './model-inspector.mjs';
import { changeAndMeasure, readNumberTarget, recordPreviewErrors, setNumberTarget, waitForControls } from './replay-controls.mjs';
import { withAnswerId } from './program-frames.mjs';

const { createServer } = createRequire(resolve('apps/client/package.json'))('vite');
const labels = { cfg: 'C · Custom Tools + CFG', legacy: 'A · 现有 Markdown', json: 'B · Structured Outputs' };
const targets = {
  TEMP: { name: /摄氏|温度/u, value: 30 },
  FILTER: { name: /门槛|最低|库存/u, value: 8 },
  LAB: { name: /任务数|任务量|(?:测试|评估)任务/u, value: 110 },
};
const terminalPhases = ['complete', 'partial', 'failed', 'interrupted', 'cancelled'];
const controlTimeout = 5000;

function numberCandidates(preview, page, name) {
  return preview.getByRole('slider', { name }).or(preview.getByRole('spinbutton', { name }))
    .or(preview.getByRole('group', { name }).filter({ has: page.locator('.iui-stepper-control') }))
    .filter({ visible: true });
}

async function numberName(preview, page, id) {
  const { name } = targets[id];
  if (id === 'LAB' || await numberCandidates(preview, page, name).count()) return name;
  const sliders = preview.getByRole('slider').filter({ visible: true });
  return await sliders.count() === 1 && await numberCandidates(preview, page, /.*/u).count() === 1 ? /.*/u : name;
}

async function readTerminalSource(page, caseDir, result) {
  try {
    Object.assign(result, await captureModelInspector(page, { timeout: controlTimeout,
      onSource: () => page.screenshot({ path: resolve(caseDir, 'inspection.png'), fullPage: true, animations: 'disabled' })
        .catch(error => result.errors.push(`inspection screenshot: ${error.message}`)),
    }));
    result.sourceRead = result.raw === null ? 'unobserved' : 'observed';
  } catch (error) {
    result.errors.push(`inspection: ${error.message}`);
    result.sourceRead = 'failed';
  }
}

// The upstream is a caller-owned local capture endpoint. No retry is performed.
export async function createProtocolBrowser(dir) {
  const output = resolve(dir);
  await mkdir(output, { recursive: true });
  let active;
  // 协议代理额外注入插件，预构建指纹不同。独用缓存，避免与常规回放并行时使对方的模块 URL 失效。
  const server = await createServer({ root: 'apps/client', envDir: false, cacheDir: 'node_modules/.vite-protocol-browser', server: { host: '127.0.0.1', port: 0 }, plugins: [{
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
          const selection = JSON.parse(incoming);
          const { answerId } = selection;
          if (typeof answerId !== 'string') throw new Error('Missing browser answerId');
          if (run.body.mode === 'live' && run.body.model &&
              (selection.mode !== 'live' || selection.model !== run.body.model || selection.reasoningEffort !== run.body.reasoningEffort)) {
            throw new Error('Browser model or reasoning selection does not match capture');
          }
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
              if (message.type === 'answer.complete' || message.type === 'answer.error') {
                run.terminalAt ??= performance.now();
                run.boundary.resolve();
              }
              return `data: ${JSON.stringify(withAnswerId(message, answerId))}`;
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
        } finally {
          run.closedAt = performance.now();
          run.boundary.resolve();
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
    await mkdir(caseDir);
    const run = active = { url: target.href, body, submit, used: false, started: null, terminalAt: null, closedAt: null, errors: [], boundary: Promise.withResolvers() };
    const result = { id, protocol, firstInteractionMs: null, interaction: null, status: null, completedMs: null,
      businessTarget: null, raw: null, diagnostics: null, runErrors: null, uiErrors: [], errors: run.errors, blocked: [] };
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' });
    let page;
    try {
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      await context.route('**/*', route => {
        const requestUrl = new URL(route.request().url());
        if (requestUrl.origin === origin && requestUrl.pathname === '/api/settings') {
          if (body.mode === 'live' && body.model && route.request().method() === 'POST' && route.request().postDataJSON()?.action === 'read') {
            return route.fulfill({ json: { models: [body.model], hasApiKey: false, canImport: false, repairEnabled: false,
              repairMaxRequests: 3, repairMaxTargets: 3 } });
          }
          return settingsRead(route);
        }
        if (requestUrl.origin !== origin || (requestUrl.pathname.startsWith('/api/') && requestUrl.pathname !== '/api/answer')) {
          result.blocked.push(requestUrl.href); return route.abort();
        }
        return route.continue();
      });
      page = await context.newPage();
      recordPreviewErrors(page, run.errors);
      await page.goto(`${origin}/#model`);
      await page.getByRole('combobox', { name: '回答来源' }).click();
      await page.getByRole('option', { name: '真实模式', exact: true }).click();
      if (body.mode === 'live' && body.model) {
        const model = page.getByRole('combobox', { name: '模型', exact: true });
        await model.click();
        const picker = page.getByRole('dialog', { name: '选择模型和推理强度' });
        const slider = picker.getByRole('slider', { name: '推理强度', exact: true });
        if (body.reasoningEffort !== undefined) {
          const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
          const index = levels.indexOf(body.reasoningEffort);
          if (index < 0) throw new Error('Invalid browser reasoning selection');
          await slider.focus();
          await slider.press('Home');
          for (let i = 0; i < index; i++) await slider.press('ArrowRight');
          await expect(slider).toHaveValue(String(index + 1));
          await expect(slider).toHaveAttribute('aria-valuetext', new RegExp(` · ${body.reasoningEffort}$`));
        } else await expect(slider).toHaveAttribute('aria-valuetext', '模型默认');
        await page.keyboard.press('Escape');
      }
      await page.getByRole('combobox', { name: '输出协议' }).click();
      await page.getByRole('option', { name: labels[protocol], exact: true }).click();
      await page.getByRole('textbox', { name: '问题' }).fill(question);
      await page.getByRole('button', { name: '提交问题', exact: true }).click();
      await expect.poll(() => run.used, { timeout: controlTimeout, message: 'Browser did not submit an answer request' }).toBe(true);
      const preview = page.getByTestId('model-preview');
      const status = page.getByTestId('model-status');
      const terminal = status.and(page.locator(terminalPhases.map(phase => `[data-phase="${phase}"]`).join(',')));
      const terminalVisible = terminal.waitFor({ state: 'visible', timeout: body.mode === 'live' ? 0 : 150000 }).then(() => {
        result.completedMs = run.started === null ? null : Math.round(performance.now() - run.started);
        return true;
      }, () => false);
      const terminalObserved = body.mode !== 'live' ? terminalVisible : Promise.race([
        terminalVisible,
        run.boundary.promise.then(() => terminal.waitFor({ state: 'visible', timeout: controlTimeout }).then(() => {
          result.completedMs = run.started === null ? null : Math.round(performance.now() - run.started);
          return true;
        }, () => false)),
      ]);
      const target = targets[id];
      const preferred = numberCandidates(preview, page, target.name);
      const candidates = id === 'LAB' ? preferred : preferred.or(preview.getByRole('slider').filter({ visible: true }));
      const phase = () => status.getAttribute('data-phase', { timeout: controlTimeout });
      const isGenerating = async () => await phase() === 'running' && run.terminalAt === null && run.closedAt === null;
      async function firstReadback(observation, probe) {
        if (result.firstInteraction) return;
        const observedAt = performance.now();
        const observedPhase = await phase();
        const duringGeneration = probe && observedPhase === 'running' && run.terminalAt === null && run.closedAt === null;
        result.firstInteractionMs = run.started === null ? null : Math.round(observedAt - run.started);
        result.firstInteraction = { ...observation, phase: observedPhase, duringGeneration };
      }

      result.generationProbe = { state: 'unobserved', reason: 'terminal-before-readback' };
      try {
        await Promise.race([candidates.or(terminal).first().waitFor({ state: 'visible', timeout: body.mode === 'live' ? 0 : 150000 }), terminalObserved]);
        if (await isGenerating()) {
          const name = await numberName(preview, page, id);
          const initial = await readNumberTarget(preview, name);
          result.generationProbe = { state: 'unobserved', reason: initial.actual === target.value ? 'already-at-target' : 'no-change' };
          if (initial.actual !== target.value && await isGenerating()) {
            const direction = Math.sign(target.value - initial.actual);
            if (initial.kind === 'slider') {
              const slider = preview.getByRole('slider', { name }).filter({ visible: true });
              await slider.press(direction > 0 ? 'ArrowRight' : 'ArrowLeft', { timeout: controlTimeout });
              await expect.poll(async () => {
                const next = await readNumberTarget(preview, name);
                if (next.actual !== initial.actual) await firstReadback({ ...next, initial: initial.actual }, true);
                return next.actual;
              }, { timeout: 800 }).not.toBe(initial.actual);
            } else {
              const point = initial.kind === 'stepper' ? initial.actual + direction : target.value;
              await setNumberTarget(preview, name, point, { onFirstChange: observation => firstReadback(observation, true) });
            }
          }
        }
      } catch (error) {
        result.generationProbe = { state: 'unobserved', reason: 'probe-not-confirmed', detail: error.message };
      }
      if (result.firstInteraction?.duringGeneration) {
        result.generationProbe = { state: 'observed', ...result.firstInteraction, ms: result.firstInteractionMs };
      } else if (result.firstInteraction) {
        result.generationProbe = { state: 'unobserved', reason: 'readback-after-generation', observation: result.firstInteraction };
      }

      const finished = await terminalObserved;
      result.status = (await status.innerText({ timeout: controlTimeout })).trim();
      result.streamTerminalMs = run.terminalAt === null || run.started === null ? null : Math.round(run.terminalAt - run.started);
      result.businessCheck = { state: 'unobserved', reason: 'terminal-not-observed' };
      if (finished) {
        try {
          if (!await preferred.count()) {
            await waitForControls(preview, controlTimeout).catch(error => { result.controlReadiness = error.message; });
          }
          const name = await numberName(preview, page, id);
          const readback = await readNumberTarget(preview, name);
          const during = result.firstInteraction?.duringGeneration ? result.firstInteraction : null;
          if (during) {
            result.retention = { expected: during.actual, actual: readback.actual,
              state: readback.kind !== during.kind ? 'unobserved' : readback.actual === during.actual ? 'retained' : 'lost' };
          }
          if (result.retention && result.retention.state !== 'retained') {
            result.businessCheck = { state: 'unobserved', reason: result.retention.state === 'lost'
              ? 'generation-input-not-retained' : 'generation-control-not-comparable' };
          } else {
            const before = await preview.innerText({ timeout: controlTimeout });
            const alreadyAtTarget = readback.actual === target.value;
            const observed = alreadyAtTarget ? { ...readback, initial: readback.actual }
              : await changeAndMeasure(preview, name, target.value, { onFirstChange: observation => firstReadback(observation, false) });
            const reached = observed.actual === target.value;
            const action = !alreadyAtTarget ? 'terminal-input'
              : !during && result.firstInteraction?.actual === target.value ? 'probe-readback-after-generation' : 'readback';
            result.interaction = { target: target.value, ...observed, before, after: await preview.innerText({ timeout: controlTimeout }),
              duringGeneration: !!during && alreadyAtTarget, action, outcome: reached ? 'reached' : 'failed' };
            const confirmedAction = !alreadyAtTarget || result.firstInteraction?.actual === target.value;
            result.businessCheck = reached && confirmedAction ? { state: 'observed' }
              : { state: 'unobserved', reason: reached ? 'no-change-to-target-observed' : 'target-not-reached' };
            await page.screenshot({ path: resolve(caseDir, 'interaction.png'), fullPage: true, animations: 'disabled' })
              .catch(error => run.errors.push(`interaction screenshot: ${error.message}`));
          }
          if (id === 'TEMP' && readback.kind === 'slider') {
            result.sliderStyle = await preview.getByRole('slider', { name }).filter({ visible: true }).evaluate(el => ({
              className: el.className, outerHTML: el.outerHTML, color: getComputedStyle(el).color, accentColor: getComputedStyle(el).accentColor,
              thumbSize: getComputedStyle(el).getPropertyValue('--iui-slider-thumb-size'), parentText: el.parentElement?.innerText,
            }), undefined, { timeout: controlTimeout }).catch(error => { run.errors.push(`slider style: ${error.message}`); });
          }
        } catch (error) {
          if (result.generationProbe.state === 'observed' && !result.retention) {
            result.retention = { state: 'unobserved', expected: result.generationProbe.actual, actual: null };
          }
          result.businessCheck = { state: 'unobserved', reason: 'control-not-verified', detail: error.message };
        }
      }
      result.preview = await preview.innerText({ timeout: controlTimeout });
      if (id === 'FILTER') result.visibleRows = await preview.getByRole('row').filter({ visible: true }).allTextContents();
      if (result.businessCheck.state === 'observed') {
        if (id === 'LAB') {
          result.businessMetrics = readLabMetrics(result.preview);
          result.businessTarget = meetsLabTarget(result.businessMetrics);
        } else if (id === 'TEMP') {
          const readouts = await preview.locator('.iui-value').filter({ visible: true }).allInnerTexts();
          const text = readouts.length ? readouts.join('\n') : result.preview;
          const readings = new Set(Array.from(text.matchAll(/(?<![\d.])(-?\d+(?:\.\d+)?)\s*°?\s*F\b/giu), ([, value]) => Number(value)));
          result.businessTarget = readings.size === 1 ? readings.has(86) : null;
        } else {
          const rows = result.visibleRows.length ? result.visibleRows.join('\n') : result.preview;
          result.businessTarget = /苹果|梨|桃/u.test(rows) ? /梨/u.test(rows) && /桃/u.test(rows) && !/苹果/u.test(rows) : null;
        }
        result.businessCheck = result.businessTarget === null ? { state: 'unobserved', reason: 'business-values-not-observed' }
          : { state: result.businessTarget ? 'passed' : 'failed' };
      }
      if (finished) await readTerminalSource(page, caseDir, result);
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
