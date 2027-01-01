import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { observe, evaluateSuite } from './browser-checks.mjs';

test('脱网可见业务结果、控件回显、图表和自绘图标', async () => {
  const channel = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined;
  const browser = await chromium.launch({ channel, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.setContent(`<main data-testid="model-preview">
      <label>数量<input type="number" value="2" oninput="document.querySelector('output').textContent=Number(this.value)*3+' 元'"></label>
      <span>总价</span><output>6 元</output>
      <span class="iui-icon"><svg class="lucide"><path d="M1 1"/></svg></span>
      <figure class="iui-chart" data-kind="bar"><svg><rect class="iui-chart-bar"/><rect class="iui-chart-bar"/></svg>
        <dl class="iui-chart-data"><div><dt>甲</dt><dd>2</dd></div><div><dt>乙</dt><dd>4</dd></div></dl></figure>
    </main>`);
    const preview = page.getByTestId('model-preview');
    const first = await observe(preview);
    assert.equal(first.iconPath, false);
    assert.deepEqual(first.charts, [{ labels: ['甲', '乙'], values: [2, 4] }]);
    assert.ok(first.text.includes('总价') && first.text.includes('6 元'));
    assert.ok(!first.text.includes('数量'));
    await page.locator('.iui-icon').evaluate(el => { el.innerHTML = '<svg><path d="M1 1L2 2"/></svg>'; });
    assert.equal((await observe(preview)).iconPath, true);
    const checked = await evaluateSuite(page, { steps: [
      { expect: { metrics: [{ label: '总价', value: 6, unit: '元' }] } },
      { action: { kind: 'number', label: '数量', value: 4 }, expect: { metrics: [{ label: '总价', value: 12, unit: '元' }] } },
    ] }, async () => {});
    assert.equal(checked.pass, true);
    assert.equal(checked.steps[1].acted, true);
    const unconfirmed = await evaluateSuite(page, { steps: [
      { expect: { has: ['总金额'] } },
      { expect: { metrics: [{ label: '总价', value: 12, unit: '元' }] } },
    ] }, async () => {});
    assert.equal(unconfirmed.pass, null);
    assert.deepEqual(unconfirmed.steps.map(step => step.pass), [null, true]);
    const wrong = await evaluateSuite(page, { steps: [
      { expect: { has: ['总金额'] } },
      { expect: { metrics: [{ label: '总价', value: 11, unit: '元' }] } },
    ] }, async () => {});
    assert.equal(wrong.pass, false);
    assert.deepEqual(wrong.steps.map(step => step.pass), [null, false]);
    const missing = await evaluateSuite(page, { steps: [{ action: { kind: 'number', label: '不存在', value: 1 }, expect: {} }] }, async () => {});
    assert.equal(missing.pass, null);
    await page.setContent(`<main data-testid="model-preview">
      <div role="radiogroup" aria-label="模式"><button role="radio" aria-checked="false" onclick="this.setAttribute('aria-checked','true');document.querySelector('output').textContent='已切换'">乙</button></div>
      <div role="tablist" aria-label="页面"><button role="tab" aria-selected="false" onclick="this.setAttribute('aria-selected','true');document.querySelector('output').textContent='已切页'">详情</button></div>
      <div role="group" aria-label="方式"><button aria-pressed="false" onclick="this.setAttribute('aria-pressed','true');document.querySelector('output').textContent='已选方式'">手动</button></div>
      <label>地点<select onchange="document.querySelector('output').textContent='已选地点'"><option>甲</option><option>乙</option></select></label>
      <label>开关<input type="checkbox" role="switch" onchange="document.querySelector('output').textContent=this.checked?'已开启':'已关闭'"></label>
      <label>复选<input type="checkbox" onchange="document.querySelector('output').textContent=this.checked?'已勾选':'未勾选'"></label>
      <label>备注<input type="text" value="初始" oninput="document.querySelector('output').textContent=this.value?'有备注':'无备注'"></label>
      <output>初始结果</output>
    </main>`);
    const semantic = await evaluateSuite(page, { steps: [
      { action: { kind: 'choice', label: '模式', value: '乙' }, expect: { has: ['已切换'] } },
      { action: { kind: 'choice', label: '页面', value: '详情' }, expect: { has: ['已切页'] } },
      { action: { kind: 'choice', label: '方式', value: '手动' }, expect: { has: ['已选方式'] } },
      { action: { kind: 'choice', label: '地点', value: '乙' }, expect: { has: ['已选地点'] } },
      { action: { kind: 'check', label: '开关', value: true }, expect: { has: ['已开启'] } },
      { action: { kind: 'check', label: '复选', value: true }, expect: { has: ['已勾选'] } },
      { action: { kind: 'input', label: '备注', value: '' }, expect: { has: ['无备注'] } },
    ] }, async () => {});
    assert.equal(semantic.pass, true);
    await page.setContent(`<main data-testid="model-preview"><label>数量<input type="number" value="2"></label><span>总价</span><output>6 元</output></main>`);
    const fixed = await evaluateSuite(page, { steps: [
      { expect: { metrics: [{ label: '总价', value: 6, unit: '元' }] } },
      { action: { kind: 'number', label: '数量', value: 4 }, expect: { metrics: [{ label: '总价', value: 12, unit: '元' }] } },
    ] }, async () => {});
    assert.equal(fixed.pass, false);
    await page.setContent(`<main data-testid="model-preview"><label>开关<input type="checkbox"></label><label>开关<input type="checkbox"></label></main>`);
    const ambiguous = await evaluateSuite(page, { steps: [{ action: { kind: 'check', label: '开关', value: true }, expect: {} }] }, async () => {});
    assert.equal(ambiguous.pass, null);
    await page.setContent('<main data-testid="model-preview"><label>数量<input type="range" value="2"></label><span>总价</span><output>6 元</output></main>');
    const sliderOnly = await evaluateSuite(page, { steps: [{ action: { kind: 'number', label: '数量', value: 4 }, expect: { metrics: [{ label: '总价', value: 6, unit: '元' }] } }] }, async () => {});
    assert.equal(sliderOnly.pass, null);
    await page.setContent('<main data-testid="model-preview"><button disabled>减少</button><span>余量</span><output>0 个</output></main>');
    const boundary = await evaluateSuite(page, { steps: [{ action: { kind: 'click', label: '减少', allowDisabled: true }, expect: { metrics: [{ label: '余量', value: 0, unit: '个' }] } }] }, async () => {});
    assert.equal(boundary.pass, true);
    assert.equal(boundary.steps[0].acted, false);
    assert.equal(boundary.steps[0].blocked, true);
    await page.setContent('<main data-testid="model-preview"><div class="iui-markdown"><p class="iui-code">纯文字</p></div></main>');
    assert.equal(await page.getByTestId('model-preview').locator('[class*="iui-"]:not(.iui-markdown):not(.iui-markdown *)').count(), 0);
  } finally { await browser.close(); }
});

test('原生单选和括号说明的主名称唯一匹配，拒绝歧义与错误选项', async () => {
  const channel = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined;
  const browser = await chromium.launch({ channel, headless: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.setContent(`<main data-testid="model-preview">
      <fieldset role="radiogroup"><legend>排队规则</legend>
        <label><input name="rule" type="radio" checked value="窄" onchange="document.querySelector('output').textContent='窄翼结果'">窄翼优先</label>
        <label><input name="rule" type="radio" value="宽" onchange="document.querySelector('output').textContent='宽翼结果'">宽翼优先</label>
      </fieldset><label>钟声讲解（7分钟，含3分钟开场）<input type="checkbox" onchange="document.querySelector('output').textContent=this.checked?'已选讲解':'窄翼结果'"></label>
      <output>窄翼结果</output></main>`);
    const suite = await evaluateSuite(page, { steps: [
      { expect: { has: ['窄翼结果'] } },
      { action: { kind: 'choice', label: '排队规则', value: '宽翼优先' }, expect: { has: ['宽翼结果'] } },
      { action: { kind: 'check', label: '钟声讲解', value: true }, expect: { has: ['已选讲解'] } },
    ] }, async () => {});
    assert.equal(suite.pass, true);
    const first = page.getByRole('radio', { name: '窄翼优先' });
    await first.focus(); await page.keyboard.press('Space'); assert.equal(await first.isChecked(), true);
    await page.getByRole('radio', { name: '宽翼优先' }).click();
    assert.equal(await page.getByRole('radio', { name: '宽翼优先' }).isChecked(), true);
    const wrong = await evaluateSuite(page, { steps: [{ action: { kind: 'choice', label: '排队规则', value: '宽翼' }, expect: { has: ['宽翼结果'] } }] }, async () => {});
    assert.equal(wrong.pass, null);
    await page.setContent('<main data-testid="model-preview"><label>钟声讲解（甲）<input type="checkbox"></label><label>钟声讲解（乙）<input type="checkbox"></label></main>');
    const duplicate = await evaluateSuite(page, { steps: [{ action: { kind: 'check', label: '钟声讲解', value: true }, expect: { has: ['结果'] } }] }, async () => {});
    assert.equal(duplicate.pass, null);
    await page.setContent('<main data-testid="model-preview"><label>钟声讲解额外<input type="checkbox"></label></main>');
    const substring = await evaluateSuite(page, { steps: [{ action: { kind: 'check', label: '钟声讲解', value: true }, expect: { has: ['结果'] } }] }, async () => {});
    assert.equal(substring.pass, null);
  } finally { await browser.close(); }
});
