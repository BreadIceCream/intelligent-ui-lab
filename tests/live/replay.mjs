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
// Natural cases are opt-in by explicit ID; the existing default set stays unchanged.
const naturalCases = JSON.parse(await readFile(resolve('tests/live/natural.json'), 'utf8'));
cases.push(...naturalCases.filter(item => selected.includes(item.id)));
const dynamicCases = JSON.parse(await readFile(resolve('tests/live/dynamic.json'), 'utf8'));
cases.push(...dynamicCases.filter(item => selected.includes(item.id)));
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
      await page.getByRole('button', { name: '打开模型响应' }).click();
      const raw = page.getByTestId('model-raw');
      const actual = await raw.count() ? await raw.textContent() : '';
      await page.getByRole('button', { name: '关闭模型响应' }).click();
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
          if (!Number.isInteger(presses) || presses < 0 || (presses > 120 && target !== bounds.max) || target > bounds.max) throw new Error('目标超出可安全操作的范围');
          await control.focus();
          if (target === bounds.max) await page.keyboard.press('End');
          else {
            await page.keyboard.press('Home');
            for (let i = 0; i < presses; i++) await page.keyboard.press('ArrowRight');
          }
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
        TEMP: [[/摄氏|温度/, 30, 'target-celsius-30']],
        BAR: [[/当前|转化|比例|数值/, 80, 'target-80']],
        LINE: [[/倍率|倍数/, 2, 'target-multiplier-2']],
        DONUT: [[/餐费|餐饮/, 60, 'target-food-60']],
        FILTER: [[/门槛|最低|库存/, 8, 'target-threshold-8']],
        Q19: [[/用水|水量|吨/, 10, 'target-water-10'], [/用水|水量|吨/, 11, 'target-water-11']],
      };
      for (const [label, value, stepName] of targets[id] ?? []) await setSlider(label, value, stepName);
      if (id === 'TEMP') {
        const initial = item.steps.find(step => step.step === 'initial');
        const at30 = item.steps.find(step => step.step === 'target-celsius-30');
        item.checks.initial20And68 = !!initial && /20\s*℃/.test(initial.text) && /68(?:[.]0+)?\s*°F/.test(initial.text);
        item.checks.at30And86 = at30 ? /30\s*℃/.test(at30.text) && /86(?:[.]0+)?\s*°F/.test(at30.text) : null;
        item.checks.largeAccentSlider = !!initial && /data-size="lg"/.test(initial.html) && /data-tone="accent"/.test(initial.html);
      }
      if (id === 'FILTER') {
        const target = item.steps.find(step => step.step === 'target-threshold-8');
        item.checks.threshold8Rows = target ? /梨/.test(target.text) && /桃/.test(target.text) && !/苹果/.test(target.text) && /2\s*种/.test(target.text) : null;
      }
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
      if (id === 'DYNORDER') {
        const names = () => preview.getByRole('textbox', { name: /品名|商品名称|商品名/ });
        const itemContainer = input => input.locator('xpath=ancestor::*[(contains(concat(" ", normalize-space(@class), " "), " iui-row ") or contains(concat(" ", normalize-space(@class), " "), " iui-card ")) and .//button[contains(., "删除")]][1]');
        const numberField = (row, label) => row.getByRole('spinbutton', { name: label }).or(row.getByRole('textbox', { name: label }));
        item.observations.orderInitialInputs = await names().evaluateAll(els => els.map(el => el.value));
        await tryAction('order-edit-pencil', async () => {
          const pencil = names();
          const index = (await pencil.evaluateAll(els => els.map(el => el.value))).indexOf('铅笔');
          if (index < 0) throw new Error('无法唯一识别铅笔品名输入框');
          await pencil.nth(index).fill('彩色铅笔');
          await page.waitForTimeout(350);
          if (await pencil.nth(index).inputValue() !== '彩色铅笔') throw new Error('品名未保留');
        });
        await tryAction('order-add', async () => {
          const add = preview.getByRole('button', { name: /新增|添加/ });
          if (await add.count() !== 1) throw new Error('无法唯一识别新增按钮');
          await add.click();
          await page.waitForTimeout(350);
        });
        item.checks.orderAdded = (await names().evaluateAll(els => els.map(el => el.value))).includes('新商品');
        await tryAction('order-edit-new', async () => {
          const input = names();
          const index = (await input.evaluateAll(els => els.map(el => el.value))).indexOf('新商品');
          if (index < 0) throw new Error('未找到新商品');
          const row = itemContainer(input.nth(index));
          const quantity = numberField(row, /数量/);
          const price = numberField(row, /单价/);
          if (await quantity.count() !== 1 || await price.count() !== 1) throw new Error('无法唯一识别数量与单价输入框');
          await input.nth(index).fill('直尺');
          await quantity.fill('3');
          await price.fill('5');
          await page.waitForTimeout(350);
        });
        const edited = item.steps.find(step => step.step === 'order-edit-new');
        item.checks.orderEditedTotal = edited ? /25(?:\.0+)?\s*元/.test(edited.text) : null;
        await tryAction('order-move-up', async () => {
          const input = names();
          const index = (await input.evaluateAll(els => els.map(el => el.value))).indexOf('直尺');
          if (index < 1) throw new Error('未找到可上移的直尺');
          const row = itemContainer(input.nth(index));
          const button = row.getByRole('button', { name: /上移|上一行/ });
          if (await button.count() !== 1) throw new Error('无法唯一识别该行上移按钮');
          await button.click();
          await page.waitForTimeout(350);
          const values = await input.evaluateAll(els => els.map(el => el.value));
          item.checks.orderMoved = values.indexOf('直尺') === index - 1 && values.includes('彩色铅笔');
        });
        await tryAction('order-edit-moved', async () => {
          const input = names();
          const index = (await input.evaluateAll(els => els.map(el => el.value))).indexOf('直尺');
          if (index < 0) throw new Error('未找到直尺');
          const row = itemContainer(input.nth(index));
          const quantity = numberField(row, /数量/);
          if (await quantity.count() !== 1) throw new Error('无法唯一识别直尺数量');
          await quantity.fill('4');
          await page.waitForTimeout(350);
        });
        const moved = item.steps.find(step => step.step === 'order-edit-moved');
        item.checks.orderMovedTotal = moved ? /30(?:\.0+)?\s*元/.test(moved.text) : null;
        await tryAction('order-delete-eraser', async () => {
          const input = names();
          const index = (await input.evaluateAll(els => els.map(el => el.value))).indexOf('橡皮');
          if (index < 0) throw new Error('未找到橡皮');
          const row = itemContainer(input.nth(index));
          const button = row.getByRole('button', { name: /删除/ });
          if (await button.count() !== 1) throw new Error('无法唯一识别该行删除按钮');
          await button.click();
          await page.waitForTimeout(350);
          item.checks.orderDeleted = !(await input.evaluateAll(els => els.map(el => el.value))).includes('橡皮');
        });
        const deleted = item.steps.find(step => step.step === 'order-delete-eraser');
        item.checks.orderDeletedTotal = deleted ? /26(?:\.0+)?\s*元/.test(deleted.text) : null;
      }
      if (id === 'DYNTASK') {
        await tryAction('tasks-check-book', async () => {
          const check = preview.getByRole('checkbox', { name: /书籍/ });
          if (await check.count() !== 1) throw new Error('无法唯一识别书籍复选框');
          await check.check();
          await page.waitForTimeout(350);
          item.checks.taskBookChecked = await check.isChecked();
        });
        await tryAction('tasks-check-meter', async () => {
          const check = preview.getByRole('checkbox', { name: /抄电表/ });
          if (await check.count() !== 1) throw new Error('无法唯一识别抄电表复选框');
          await check.check();
          await page.waitForTimeout(350);
          item.checks.taskMeterChecked = await check.isChecked();
        });
        const bothChecked = item.steps.find(step => step.step === 'tasks-check-meter');
        item.checks.taskBothCounts = bothChecked ? /全表完成[：:]?\s*2\s*\/\s*4/.test(bothChecked.text) && /打包组\s*(?:已完成\s*)?1\s*\/\s*2/.test(bothChecked.text) && /交接组\s*(?:已完成\s*)?1\s*\/\s*2/.test(bothChecked.text) : null;
        await tryAction('tasks-uncheck-book', async () => {
          const check = preview.getByRole('checkbox', { name: /书籍/ });
          if (await check.count() !== 1) throw new Error('无法唯一识别书籍复选框');
          await check.uncheck();
          await page.waitForTimeout(350);
          item.checks.taskBookUnchecked = !await check.isChecked();
        });
        const unchecked = item.steps.find(step => step.step === 'tasks-uncheck-book');
        item.checks.taskUncheckCounts = unchecked ? /全表完成[：:]?\s*1\s*\/\s*4/.test(unchecked.text) && /打包组\s*(?:已完成\s*)?0\s*\/\s*2/.test(unchecked.text) && /交接组\s*(?:已完成\s*)?1\s*\/\s*2/.test(unchecked.text) : null;
        for (const name of ['抄电表', '还钥匙']) {
          await tryAction(`tasks-delete-${name}`, async () => {
            const check = preview.getByRole('checkbox', { name: new RegExp(name) });
            if (await check.count() !== 1) throw new Error('无法唯一识别任务');
            const row = check.locator('xpath=ancestor::*[contains(@class,"iui-row")][1]');
            const button = row.getByRole('button', { name: /删除/ });
            if (await button.count() !== 1) throw new Error('无法唯一识别任务删除按钮');
            await button.click();
            await page.waitForTimeout(350);
          });
        }
        const taskEmpty = item.steps.find(step => step.step === 'tasks-delete-还钥匙');
        const taskDeleted = item.steps.find(step => step.step === 'tasks-delete-抄电表');
        item.checks.taskDeletedCounts = taskDeleted ? /全表完成[：:]?\s*0\s*\/\s*3/.test(taskDeleted.text) && /交接组\s*(?:已完成\s*)?0\s*\/\s*1/.test(taskDeleted.text) : null;
        item.checks.taskEmptyGroup = taskEmpty ? /交接/.test(taskEmpty.text) && /本组暂无任务/.test(taskEmpty.text) : null;
      }
      if (id === 'DYNFILTER') {
        await tryAction('filter-search', async () => {
          const search = preview.getByRole('textbox', { name: /搜索|书名/ });
          if (await search.count() !== 1) throw new Error('无法唯一识别搜索框');
          await search.fill('卡夫卡');
          await page.waitForTimeout(350);
        });
        const searched = item.steps.find(step => step.step === 'filter-search');
        item.checks.filterSearch = searched ? /海边的卡夫卡/.test(searched.text) && !/小王子/.test(searched.text) && !/月亮与六便士/.test(searched.text) : null;
        await tryAction('filter-unreturned', async () => {
          const choice = preview.getByRole('checkbox', { name: /只看未还|未还/ }).or(preview.getByRole('switch', { name: /只看未还|未还/ })).or(preview.getByRole('radio', { name: /^(?:只看)?未还$/ }));
          if (await choice.count() !== 1) throw new Error('无法唯一识别未还筛选');
          await choice.check();
          await page.waitForTimeout(350);
        });
        const filtered = item.steps.find(step => step.step === 'filter-unreturned');
        item.checks.filterCombined = filtered ? /没有匹配的图书/.test(filtered.text) && !/海边的卡夫卡/.test(filtered.text) : null;
        await tryAction('filter-empty', async () => {
          const search = preview.getByRole('textbox', { name: /搜索|书名/ });
          if (await search.count() !== 1) throw new Error('无法唯一识别搜索框');
          await search.fill('不存在的书');
          await page.waitForTimeout(350);
        });
        const empty = item.steps.find(step => step.step === 'filter-empty');
        item.checks.filterEmpty = empty ? /没有匹配的图书/.test(empty.text) : null;
        await tryAction('filter-reset', async () => {
          const reset = preview.getByRole('button', { name: /清空筛选/ });
          if (await reset.count() !== 1) throw new Error('无法唯一识别清空筛选按钮');
          await reset.click();
          await page.waitForTimeout(350);
        });
        const reset = item.steps.find(step => step.step === 'filter-reset');
        item.checks.filterReset = reset ? /小王子/.test(reset.text) && /海边的卡夫卡/.test(reset.text) && /月亮与六便士/.test(reset.text) : null;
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
          const box = preview.getByRole('checkbox', { name: /确认评估目标与成功标准|确认实验输入与名称|确认智能体与基准集|运行环境已配置/ });
          if (await box.count() !== 1) throw new Error('无法唯一识别清单项');
          await box.check();
        });
        item.checks.labChecklistCountUpdated = /1\s*\/\s*4/.test(await preview.innerText());
        await tryAction('copy-configuration', async () => {
          const copy = preview.getByRole('button', { name: /复制/ });
          if (await copy.count() !== 1) throw new Error('无法唯一识别复制按钮');
          await copy.click();
        });
        const labCopied = item.steps.find(step => step.step === 'copy-configuration');
        item.checks.labCopyIncludesCurrentTaskAndCost = labCopied ? labCopied.clipboard.some(text => /110/.test(text) && /18[.]48/.test(text)) : null;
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
      // These checks describe what the recorded response actually rendered. A missing
      // control or result is kept as unresolved/false, never filled in from the prompt.
      const naturalIds = ['QUOTE', 'OPS', 'POWER', 'CAFE', 'PLAN', 'GROUP', 'SCHEDULE', 'RANGE'];
      if (naturalIds.includes(id)) {
        const numericEvidence = (step, numbers) => {
          const state = item.steps.find(entry => entry.step === step);
          if (!state) return null;
          const normalized = state.text.replace(/[,，]/g, '');
          return numbers.every(number => {
            const rendered = String(number);
            const pattern = rendered.replace('.', '\\.') + (rendered.includes('.') ? '0*' : '([.]0+)?');
            return new RegExp(`(^|[^0-9.])${pattern}([^0-9.]|$)`).test(normalized);
          });
        };
        const naturalCheck = (name, step, numbers) => {
          item.checks[name] = numericEvidence(step, numbers);
        };
        async function naturalChoice(name, role, label) {
          await tryAction(name, async () => {
            let choice = preview.getByRole(role, { name: label });
            if (role === 'checkbox' && await choice.count() === 0) choice = preview.getByRole('switch', { name: label });
            if (await choice.count() !== 1) throw new Error('无法唯一识别目标控件');
            if (role === 'checkbox' || role === 'radio') await choice.check();
            else await choice.click();
            await page.waitForTimeout(350);
          });
        }
        async function naturalNumber(label, value, name) {
          if (await preview.getByRole('slider', { name: label }).count() === 1) return setSlider(label, value, name);
          if (await preview.getByRole('group', { name: label }).count() === 1) return setStepper(label, value, name);
          if (id === 'CAFE') {
            await tryAction(name, async () => {
              const product = String(label).includes('拿铁') ? '拿铁' : String(label).includes('茶') ? '茶' : '';
              if (!product) throw new Error('无法确定饮品');
              const row = preview.locator('.iui-row').filter({ hasText: new RegExp(`^\\s*${product}\\s*[￥¥]`) });
              if (await row.count() !== 1) throw new Error('无法唯一识别饮品行');
              const current = row.locator('.iui-value');
              if (await current.count() !== 1) throw new Error('无法唯一识别饮品数量');
              const before = Number((await current.innerText()).match(/\d+/)?.[0]);
              if (!Number.isInteger(before) || Math.abs(value - before) > 20) throw new Error('饮品数量不可安全调整');
              const button = row.getByRole('button', { name: value >= before ? '+' : '−', exact: true });
              if (await button.count() !== 1) throw new Error('无法唯一识别加减按钮');
              for (let i = 0; i < Math.abs(value - before); i++) { await button.click(); await page.waitForTimeout(250); }
              if (Number((await current.innerText()).match(/\d+/)?.[0]) !== value) throw new Error('饮品数量未达到目标值');
            });
            return;
          }
          await tryAction(name, async () => {
            const field = preview.getByRole('spinbutton', { name: label });
            if (await field.count() !== 1) throw new Error('无法唯一识别数字控件');
            await field.fill(String(value));
            await field.blur();
            await page.waitForTimeout(250);
            if (Number(await field.inputValue()) !== value) throw new Error('数字控件未达到目标值');
          });
        }
        async function naturalSelect(name, label, option) {
          await tryAction(name, async () => {
            const select = preview.getByRole('combobox', { name: label });
            if (await select.count() !== 1) throw new Error('无法唯一识别选择器');
            await select.click();
            const choice = page.getByRole('option', { name: option });
            if (await choice.count() !== 1) throw new Error('无法唯一识别选项');
            await choice.click();
            await page.waitForTimeout(250);
          });
        }
        async function naturalButton(name, label) {
          await tryAction(name, async () => {
            const button = preview.getByRole('button', { name: label });
            if (await button.count() !== 1 || !await button.isEnabled()) throw new Error('无法唯一识别可用按钮');
            await button.click();
            await page.waitForTimeout(250);
          });
        }
        if (id === 'GROUP') {
          naturalCheck('groupInitialContains190And5And3', 'initial', [190, 5, 3]);
          const initialRows = await preview.locator('table tbody tr').allTextContents();
          item.observations.groupInitialRows = initialRows;
          item.checks.groupInitialRows = initialRows.length === 3 && /上海/.test(initialRows[0]) && /85/.test(initialRows[0]) && /杭州/.test(initialRows[1]) && /55/.test(initialRows[1]) && /苏州/.test(initialRows[2]) && /50/.test(initialRows[2]);
          await naturalNumber(/最低.*(?:金额|单笔)|门槛/, 30, 'group-threshold-30');
          naturalCheck('group30Contains150And3And2', 'group-threshold-30', [150, 3, 2]);
          const rows30 = await preview.locator('table tbody tr').allTextContents();
          item.observations.groupRows30 = rows30;
          item.checks.groupRows30 = rows30.length === 3 && /上海/.test(rows30[0]) && /60/.test(rows30[0]) && /苏州/.test(rows30[1]) && /50/.test(rows30[1]) && /杭州/.test(rows30[2]) && /40/.test(rows30[2]);
          await naturalNumber(/最低.*(?:金额|单笔)|门槛/, 70, 'group-threshold-70');
          const empty = item.steps.find(entry => entry.step === 'group-threshold-70');
          item.checks.groupEmptyMessage = empty ? /没有|无匹配|暂无|空/.test(empty.text) : null;
          item.checks.groupEmptyNoRows = empty ? await preview.locator('table tbody tr').count() === 0 : null;
          await naturalButton('group-reset', /恢复默认|重置/);
          naturalCheck('groupResetContains190And5And3', 'group-reset', [190, 5, 3]);
        }
        if (id === 'SCHEDULE') {
          naturalCheck('scheduleInitialContains20And19And1', 'initial', [20, 19, 1]);
          const machineCount = /机器.*(?:数|台)|(?:机器数|机器|台数)/;
          if (await preview.getByRole('combobox', { name: machineCount }).count() === 1)
            await naturalSelect('schedule-machines-3', machineCount, /^(?:3|3台|3 台)$/);
          else await naturalNumber(machineCount, 3, 'schedule-machines-3');
          naturalCheck('schedule3Contains13And0', 'schedule-machines-3', [13, 0]);
          if (await preview.getByRole('combobox', { name: machineCount }).count() === 1)
            await naturalSelect('schedule-machines-1', machineCount, /^(?:1|1台|1 台)$/);
          else await naturalNumber(machineCount, 1, 'schedule-machines-1');
          naturalCheck('schedule1Contains39', 'schedule-machines-1', [39]);
        }
        if (id === 'RANGE') {
          naturalCheck('rangeInitialContains6And8_83And9_5', 'initial', [6, 8.83, 9.5]);
          await naturalChoice('range-deduplicate', 'checkbox', /去重|移除重复/);
          naturalCheck('rangeDedupContains5And8_2And7', 'range-deduplicate', [5, 8.2, 7]);
          const readings = () => preview.getByRole('textbox', { name: /读数|输入|文本|数据|数字/ });
          await tryAction('range-input-9-x-1', async () => {
            const input = readings();
            if (await input.count() !== 1) throw new Error('无法唯一识别读数输入框');
            await input.fill('9,x,,1');
            await page.waitForTimeout(250);
          });
          naturalCheck('rangeInputContains2And5', 'range-input-9-x-1', [2, 5]);
          await tryAction('range-input-empty', async () => {
            const input = readings();
            if (await input.count() !== 1) throw new Error('无法唯一识别读数输入框');
            await input.fill('x,,');
            await page.waitForTimeout(250);
          });
          const empty = item.steps.find(entry => entry.step === 'range-input-empty');
          item.checks.rangeEmptyMessage = empty ? /重新输入|没有有效|无有效|请输入/.test(empty.text) : null;
          await naturalButton('range-reset', /恢复默认|重置/);
          naturalCheck('rangeResetContains6And8_83And9_5', 'range-reset', [6, 8.83, 9.5]);
        }
        if (id === 'QUOTE') {
          async function quoteHeadline(stage) {
            const amounts = await preview.locator('.iui-card').evaluateAll(cards => {
              const result = {};
              for (const card of cards) {
                const title = [...card.children].find(child => child.matches('p, h2, h3'))?.textContent?.trim();
                const value = [...card.children].find(child => child.matches('.iui-value'))?.textContent?.trim();
                if (title && value && /应付|单本均价|距免运|免运费/.test(title)) result[title] = value;
              }
              return result;
            });
            item.observations[`quoteHeadline_${stage}`] = amounts;
            return Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, value.replace(/[,，\s¥￥]/g, '')]));
          }
          const initialHeadline = await quoteHeadline('initial');
          item.checks.quoteInitialPayTwoDecimals = Object.entries(initialHeadline).some(([label, value]) => /应付/.test(label) && value === '1580.00');
          naturalCheck('initialContains1580', 'initial', [1580]);
          if (await preview.getByRole('button', { name: '+10 本', exact: true }).count() === 1) {
            await tryAction('quote-200', async () => {
              const plus = preview.getByRole('button', { name: '+10 本', exact: true });
              for (let i = 0; i < 10; i++) await plus.click();
              await page.waitForTimeout(250);
            });
          } else await naturalNumber(/印量|数量|本数/, 200, 'quote-200');
          naturalCheck('quote200Contains2780And300', 'quote-200', [2780, 300]);
          await naturalChoice('quote-hardcover', 'checkbox', /精装/);
          naturalCheck('hardcoverContains3240And16_2', 'quote-hardcover', [3240, 16.2]);
          const hardcoverHeadline = await quoteHeadline('hardcover');
          item.checks.quoteHardcoverPayTwoDecimals = Object.entries(hardcoverHeadline).some(([label, value]) => /应付/.test(label) && value === '3240.00');
          item.checks.quoteHardcoverUnitTwoDecimals = Object.entries(hardcoverHeadline).some(([label, value]) => /单本均价/.test(label) && value === '16.20');
          await naturalButton('quote-copy', /复制/);
          const copied = item.steps.find(entry => entry.step === 'quote-copy');
          item.checks.quoteCopyContains3240 = copied ? copied.clipboard.some(text => /3240|3,240/.test(text)) : null;
          await naturalButton('quote-reset', /恢复默认|重置/);
          naturalCheck('quoteResetContains1580And100', 'quote-reset', [1580, 100]);
          const resetHeadline = await quoteHeadline('reset');
          item.checks.quoteResetPayTwoDecimals = Object.entries(resetHeadline).some(([label, value]) => /应付/.test(label) && value === '1580.00');
        }
        if (id === 'OPS') {
          naturalCheck('initialContains4And30', 'initial', [4, 30]);
          await naturalNumber(/目标.*天|天数/, 7, 'ops-days-7');
          naturalCheck('days7Contains52', 'ops-days-7', [52]);
          await naturalSelect('ops-shanghai', /仓库/, /上海/);
          naturalCheck('shanghaiContains46', 'ops-shanghai', [46]);
          await tryAction('ops-search-tea', async () => {
            const search = preview.getByRole('textbox', { name: /搜索|商品/ });
            if (await search.count() !== 1) throw new Error('无法唯一识别搜索框');
            await search.fill('茶');
            await page.waitForTimeout(250);
          });
          naturalCheck('teaContains16', 'ops-search-tea', [16]);
          await tryAction('ops-search-empty', async () => {
            const search = preview.getByRole('textbox', { name: /搜索|商品/ });
            if (await search.count() !== 1) throw new Error('无法唯一识别搜索框');
            await search.fill('不存在的商品');
            await page.waitForTimeout(500);
            item.observations.opsEmptySearchInput = await search.inputValue();
          });
          const empty = item.steps.find(entry => entry.step === 'ops-search-empty');
          item.checks.opsEmptySearchRetained = empty ? item.observations.opsEmptySearchInput === '不存在的商品' : null;
          item.checks.opsEmptyMessage = empty ? /没有匹配|无匹配|暂无/.test(empty.text) : null;
          item.checks.opsEmptyStats = empty ? /匹配行数\s*0(?:\D|$)/.test(empty.text) && /总建议补货量\s*0(?:\D|$)/.test(empty.text) : null;
          item.checks.opsEmptyNoRows = empty ? await preview.locator('table tbody tr').count() === 0 : null;
          await tryAction('ops-clear-filters', async () => {
            const buttons = preview.getByRole('button', { name: /清空筛选/ });
            if (await buttons.count() < 1) throw new Error('未找到清空筛选按钮');
            await buttons.first().click();
            await page.waitForTimeout(250);
          });
          const cleared = item.steps.find(entry => entry.step === 'ops-clear-filters');
          const days = preview.getByRole('slider', { name: /目标.*天|天数/ });
          const currentDays = await days.count() === 1 ? Number(await days.inputValue()) : null;
          const search = preview.getByRole('textbox', { name: /搜索|商品/ });
          const clearedInput = await search.count() === 1 ? await search.inputValue() : null;
          const expectedTotal = currentDays === 5 ? 30 : currentDays === 7 ? 52 : null;
          item.observations.opsClearDays = currentDays;
          item.checks.opsClearRestores = cleared && expectedTotal !== null && clearedInput !== null
            ? /匹配行数\s*4(?:\D|$)/.test(cleared.text) && new RegExp(`总建议补货量\\s*${expectedTotal}\\s*件`).test(cleared.text) && clearedInput === '' : null;
        }
        if (id === 'POWER') {
          naturalCheck('initialContains80And10', 'initial', [80, 10]);
          await naturalSelect('power-time-8', /预测.*时|时点/, /^8$/);
          naturalCheck('time8Contains160', 'power-time-8', [160]);
          await naturalChoice('power-fan', 'checkbox', /风扇/);
          naturalCheck('fanTime8Contains0', 'power-fan', [0]);
          await naturalNumber(/太阳能|输入功率/, 150, 'power-solar-150');
          const sustainable = item.steps.find(entry => entry.step === 'power-solar-150');
          item.checks.solarSustainable = sustainable ? /可持续/.test(sustainable.text) : null;
          naturalCheck('solarContains1000', 'power-solar-150', [1000]);
          await naturalButton('power-reset', /恢复默认|重置/);
          naturalCheck('powerResetContains80And10', 'power-reset', [80, 10]);
        }
        if (id === 'CAFE') {
          naturalCheck('initialContains48', 'initial', [48]);
          await naturalChoice('cafe-member', 'checkbox', /会员/);
          await naturalChoice('cafe-delivery', 'radio', /配送/);
          naturalCheck('memberDeliveryContains49_2', 'cafe-delivery', [49.2]);
          await naturalNumber(/茶/, 1, 'cafe-tea-1');
          naturalCheck('teaContains65_4', 'cafe-tea-1', [65.4]);
          await naturalNumber(/拿铁/, 2, 'cafe-latte-2');
          naturalCheck('latteContains84_6', 'cafe-latte-2', [84.6]);
          await tryAction('cafe-note', async () => {
            const note = preview.getByRole('textbox', { name: /备注/ });
            if (await note.count() !== 1) throw new Error('无法唯一识别备注框');
            await note.fill('少冰验收');
          });
          await naturalButton('cafe-checkout', /结算/);
          await naturalButton('cafe-copy', /复制/);
          const copied = item.steps.find(entry => entry.step === 'cafe-copy');
          item.checks.cafeCopyContainsNoteAnd84_6 = copied ? copied.clipboard.some(text => /少冰验收/.test(text) && /84[.]6/.test(text)) : null;
          await naturalNumber(/茶/, 2, 'cafe-tea-2-after-checkout');
          await naturalButton('cafe-copy-after-change', /复制/);
          const updatedCopy = item.steps.find(entry => entry.step === 'cafe-copy-after-change');
          item.observations.cafeLastCopy = updatedCopy?.clipboard.at(-1) ?? null;
          item.checks.cafeCopyUpdatesAfterChange = updatedCopy ? /100[.]8/.test(updatedCopy.clipboard.at(-1) ?? '') : null;
          await naturalButton('cafe-clear', /清空/);
          const checkout = preview.getByRole('button', { name: /结算/ });
          item.checks.cafeEmptyCheckoutDisabled = await checkout.count() === 1 ? await checkout.isDisabled() : null;
          const empty = item.steps.find(entry => entry.step === 'cafe-clear');
          item.checks.cafeEmptyMessage = empty ? /未点单|未选择|购物车为空|暂无商品|空购物车/.test(empty.text) : null;
        }
        if (id === 'PLAN') {
          naturalCheck('initialContains6', 'initial', [6]);
          await naturalNumber(/场地确认|场地/, 8, 'plan-venue-8');
          naturalCheck('venue8Contains9', 'plan-venue-8', [9]);
          const taskRow = name => preview.locator('.iui-row').filter({ hasText: new RegExp(`^\\s*${name}\\s*(?:未完成|已完成|标记完成|撤销完成)`) });
          const printRow = taskRow('印刷'), designRow = taskRow('物料设计');
          const dynamicPrint = preview.getByRole('button', { name: /印刷.*(?:标记完成|已完成)/ });
          const dynamicDesign = preview.getByRole('button', { name: /物料设计.*(?:标记完成|已完成)/ });
          const dynamic = await dynamicPrint.count() === 1 && await dynamicDesign.count() === 1;
          const printButton = dynamic ? dynamicPrint : printRow.getByRole('button');
          item.observations.planDynamicButtons = dynamic;
          item.checks.printInitiallyDisabled = await printButton.count() === 1 ? await printButton.isDisabled() : null;
          await tryAction('plan-design-complete', async () => {
            const button = dynamic ? dynamicDesign : designRow.getByRole('button', { name: /^(?:勾选完成|标记完成)$/ });
            if (await button.count() !== 1 || !await button.isEnabled()) throw new Error('无法唯一识别可用设计任务按钮');
            await button.click();
            await page.waitForTimeout(250);
          });
          await tryAction('plan-print-complete', async () => {
            const button = dynamic ? dynamicPrint : printRow.getByRole('button', { name: /^(?:勾选完成|标记完成)$/ });
            if (await button.count() !== 1 || !await button.isEnabled()) throw new Error('印刷任务无法勾选');
            await button.click();
            await page.waitForTimeout(250);
          });
          item.checks.printCompletedAfterDesign = await printButton.count() === 1
            ? dynamic ? /已完成/.test(await printButton.innerText()) : /已完成|撤销完成/.test(await printRow.innerText()) : null;
          await tryAction('plan-design-uncheck', async () => {
            const button = dynamic ? dynamicDesign : designRow.getByRole('button', { name: /^(?:取消完成|撤销完成)$/ });
            if (await button.count() !== 1 || !await button.isEnabled()) throw new Error('无法唯一识别设计任务取消按钮');
            await button.click();
            await page.waitForTimeout(250);
          });
          item.checks.printClearedAfterDesign = await printButton.count() === 1
            ? (dynamic ? /标记完成/.test(await printButton.innerText()) : /未完成|标记完成|勾选完成/.test(await printRow.innerText())) && await printButton.isDisabled() : null;
          await naturalButton('plan-copy', /复制/);
          await naturalButton('plan-reset', /恢复默认|重置/);
        }
        item.observations.numericChecks = '数值检查仅确认该步可见文本包含数字；对应字段和计算关系仍需结合截图与步骤核对。';
        await save(id);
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
