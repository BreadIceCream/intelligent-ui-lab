import { expect, test } from '@playwright/test';
import { recordPreviewErrors, waitForControls, setNumberTarget, selectAnalysis, checkOnePreparation, changeAndMeasure, readResults } from '../live/replay-controls.mjs';

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => route.abort());
});

async function mount(page, html, script = '') {
  await page.setContent(`<!doctype html><meta charset="utf-8"><main data-testid="preview">${html}</main><script>${script}</script>`);
  return page.getByTestId('preview');
}

test('等待真实可见占位消失，超时不继续操作', async ({ page }) => {
  const root = await mount(page,
    '<span class="iui-control-pending">正在加载</span><button disabled>尚未就绪</button>',
    `setTimeout(() => { document.querySelector('.iui-control-pending').remove(); document.querySelector('button').disabled = false; window.mounted = true; }, 150);`);
  await waitForControls(root, 2000);
  expect(await page.evaluate(() => window.mounted)).toBe(true);
  await expect(root.getByRole('button')).toBeEnabled();
  await page.setContent('<main data-testid="preview"><span class="iui-control-pending">仍在加载</span></main>');
  await expect(waitForControls(page.getByTestId('preview'), 150)).rejects.toThrow();
});

for (const [kind, html, script] of [
  ['slider', '<label for="n">任务数</label><input id="n" type="range" min="0" max="200" step="1" value="100"><output for="n">100</output>',
    `const n=document.querySelector('#n'); n.addEventListener('input',()=>document.querySelector('output').textContent=n.value);`],
  ['spinbutton', '<label for="n">任务数</label><input id="n" role="spinbutton" type="text" inputmode="decimal" aria-valuemin="0" aria-valuemax="200" aria-valuenow="100" value="100"><output for="n">100</output>',
    `const n=document.querySelector('#n'); n.addEventListener('input',()=>{ n.setAttribute('aria-valuenow',n.value); document.querySelector('output').textContent=n.value; });`],
  ['stepper', '<div class="iui-stepper" role="group" aria-labelledby="task"><span id="task">任务数</span><div class="iui-stepper-control"><button type="button" aria-label="减少任务数">−</button><output aria-labelledby="task">100</output><button type="button" aria-label="增加任务数">+</button></div></div>',
    `const output=document.querySelector('output'); document.querySelector('[aria-label="增加任务数"]').onclick=()=>output.textContent=String(Number(output.textContent)+1); document.querySelector('[aria-label="减少任务数"]').onclick=()=>output.textContent=String(Number(output.textContent)-1);`],
]) {
  test(`${kind} 达到并读回目标值`, async ({ page }) => {
    const root = await mount(page, html, script);
    const result = await setNumberTarget(root, /任务数/, 110);
    expect(result.kind).toBe(kind);
    expect(Number(result.initial)).toBe(100);
    expect(Number(result.actual)).toBe(110);
    await expect(root.locator('output')).toHaveText('110');
  });
}

test('数字目标重名或禁用时拒绝且不改变值', async ({ page }) => {
  let root = await mount(page, '<label>任务数<input type="range" min="0" max="200" value="100"></label><label>任务数<input type="range" min="0" max="200" value="80"></label>');
  await expect(setNumberTarget(root, /任务数/, 110)).rejects.toThrow();
  await expect(root.getByRole('slider').nth(0)).toHaveValue('100');
  await expect(root.getByRole('slider').nth(1)).toHaveValue('80');
  root = await mount(page, '<label>任务数<input type="range" min="0" max="200" value="100" disabled></label>');
  await expect(setNumberTarget(root, /任务数/, 110)).rejects.toThrow();
  await expect(root.getByRole('slider')).toHaveValue('100');
  root = await mount(page, '<label>任务数<input type="range" min="0" max="200" value="100"></label><label>任务数<input type="range" min="0" max="200" value="80" disabled></label>');
  const unique = await setNumberTarget(root, /任务数/, 110);
  expect(unique.actual).toBe(110);
  await expect(root.getByRole('slider').nth(0)).toHaveValue('110');
  await expect(root.getByRole('slider').nth(1)).toHaveValue('80');
  root = await mount(page, '<label>任务数<input type="range" min="0" max="105" value="100"></label>');
  const bounded = await setNumberTarget(root, /任务数/, 110);
  expect(bounded.actual).toBe(105);
  expect(bounded.actual).not.toBe(110);
  await expect(root.getByRole('slider')).toHaveValue('105');
});

for (const kind of ['tab', 'radio']) {
  test(`分析视图通过 ${kind} 切换并检查选中状态`, async ({ page }) => {
    const html = kind === 'tab'
      ? '<div role="tablist" aria-label="分析视图"><button role="tab" aria-selected="true">方案对比</button><button role="tab" aria-selected="false">费用占比</button><button role="tab" aria-selected="false">任务流转</button></div>'
      : '<fieldset class="iui-choice" role="radiogroup"><legend>分析视图</legend><label><input type="radio" name="analysis" checked>方案对比</label><label><input type="radio" name="analysis">费用占比</label><label><input type="radio" name="analysis">任务流转</label></fieldset>';
    const script = kind === 'tab' ? `document.querySelectorAll('[role=tab]').forEach(b=>b.onclick=()=>document.querySelectorAll('[role=tab]').forEach(x=>x.setAttribute('aria-selected',String(x===b))));` : '';
    const root = await mount(page, html, script);
    await selectAnalysis(root, /费用占比/);
    if (kind === 'tab') await expect(root.getByRole('tab', { name: '费用占比' })).toHaveAttribute('aria-selected', 'true');
    else await expect(root.getByRole('radio', { name: '费用占比' })).toBeChecked();
  });
}

test('重名和禁用的分析选项不能误切换', async ({ page }) => {
  let root = await mount(page, '<div role="tablist"><button role="tab" aria-selected="true">原视图</button><button role="tab" aria-selected="false">费用占比</button><button role="tab" aria-selected="false">费用占比</button></div>');
  await expect(selectAnalysis(root, /费用占比/)).rejects.toThrow();
  await expect(root.getByRole('tab', { name: '原视图' })).toHaveAttribute('aria-selected', 'true');
  root = await mount(page, '<div role="tablist"><button role="tab" aria-selected="true">原视图</button><button role="tab" aria-selected="false" disabled>费用占比</button></div>');
  await expect(selectAnalysis(root, /费用占比/)).rejects.toThrow();
  await expect(root.getByRole('tab', { name: '原视图' })).toHaveAttribute('aria-selected', 'true');
});

function checklist({ wrongProgress = false, wrongCount = false } = {}) {
  const options = ['确认评估范围', '检查样本质量', '验证工具权限', '评审预算'];
  return {
    html: `<section><h2>能力增强</h2><label><input type="checkbox" checked>启用记忆</label><label><input type="checkbox">启用验证</label></section>
      <section class="iui-box" aria-label="准备清单"><h2>准备清单</h2><span id="count">0 / 4 已完成</span>
        <div class="iui-progress"><label for="progress">准备进度</label><progress id="progress" max="100" value="0"></progress></div>
        ${options.map((label, i) => `<label class="iui-checkbox"><input type="checkbox" data-item="${i}"><span class="iui-checkbox-copy"><span>${label}</span></span></label>`).join('')}</section>`,
    script: `document.querySelectorAll('[data-item]').forEach(input=>input.addEventListener('change',()=>{const count=document.querySelectorAll('[data-item]:checked').length;document.querySelector('#progress').value=${wrongProgress ? '0' : 'count*25'};document.querySelector('#count').textContent=(${wrongCount ? '0' : 'count'})+' / 4 已完成';}));`,
  };
}

test('只勾选四项准备清单，进度与显示数同步', async ({ page }) => {
  const data = checklist(), root = await mount(page, data.html, data.script);
  const result = await checkOnePreparation(root);
  expect(result).toMatchObject({ before: 0, after: 1, progress: 25, count: 1 });
  await expect(root.getByRole('checkbox', { name: '确认评估范围' })).toBeChecked();
  await expect(root.getByRole('checkbox', { name: '启用记忆' })).toBeChecked();
  await expect(root.getByRole('checkbox', { name: '启用验证' })).not.toBeChecked();
  await expect(root.getByRole('progressbar', { name: '准备进度' })).toHaveAttribute('value', '25');
  await expect(root.locator('#count')).toHaveText('1 / 4 已完成');
});

test('并列标题、进度和四项 Grid 也能区分相邻能力选项', async ({ page }) => {
  const data = checklist();
  const html = data.html.replace('<section class="iui-box" aria-label="准备清单">', '<div class="iui-box">')
    .replace('<label class="iui-checkbox">', '<div class="iui-grid"><label class="iui-checkbox">')
    .replace(/<\/label><\/section>\s*$/, '</label></div></div>');
  const root = await mount(page, html, data.script);
  const result = await checkOnePreparation(root);
  expect(result).toMatchObject({ before: 0, after: 1, progress: 25, count: 1 });
  await expect(root.getByRole('checkbox', { name: '启用记忆' })).toBeChecked();
  await expect(root.getByRole('checkbox', { name: '启用验证' })).not.toBeChecked();
});

test('扁平回答中的清单与能力分组隔离，不把选项文案当成完成数', async ({ page }) => {
  const data = checklist();
  const html = `<div class="iui-box"><section><h2>能力增强</h2><label><input type="checkbox" checked>启用记忆</label><label><input type="checkbox">启用验证</label></section><hr>
    <h2>准备清单</h2><span id="count">0 / 4 已完成</span><div class="iui-progress"><label for="progress">准备进度</label><progress id="progress" max="100" value="0"></progress></div>
    <div class="iui-grid"><label class="iui-checkbox"><input type="checkbox" data-item="0">确认范围</label><label class="iui-checkbox"><input type="checkbox" data-item="1">检查第 2/4 批样本</label><label class="iui-checkbox"><input type="checkbox" data-item="2">核对权限</label><label class="iui-checkbox"><input type="checkbox" data-item="3">记录预算</label></div><hr><h2>其他信息</h2></div>`;
  const root = await mount(page, html, data.script);
  const result = await checkOnePreparation(root);
  expect(result).toMatchObject({ before: 0, after: 1, progress: 25, count: 1 });
  await expect(root.getByRole('checkbox', { name: '启用记忆' })).toBeChecked();
  await expect(root.getByRole('checkbox', { name: '启用验证' })).not.toBeChecked();
});

for (const [name, broken] of [['进度', { wrongProgress: true }], ['显示数', { wrongCount: true }]]) {
  test(`准备清单${name}错误时不能报告成功`, async ({ page }) => {
    const data = checklist(broken), root = await mount(page, data.html, data.script);
    const result = await checkOnePreparation(root);
    expect(result.before).toBe(0);
    expect(result.after).toBe(1);
    expect(result.progress).toBe(broken.wrongProgress ? 0 : 25);
    expect(result.count).toBe(broken.wrongCount ? 0 : 1);
    expect(result).not.toMatchObject({ before: 0, after: 1, progress: 25, count: 1 });
    await expect(root.getByRole('checkbox', { name: '启用验证' })).not.toBeChecked();
  });
}

test('先回显输入再生成结果时，读取独立结果，不把错误费用改写成期望值', async ({ page }) => {
  const root = await mount(page,
    '<label>任务数<input role="spinbutton" value="100" aria-valuenow="100"></label><span class="iui-value">$16.80</span>',
    `const field = document.querySelector('input');
    field.oninput = () => {
      field.setAttribute('aria-valuenow', field.value);
      setTimeout(() => {document.querySelector('.iui-value').textContent = '$18.47';}, 250);
    };`);
  const result = await changeAndMeasure(root, /任务数/, 110);
  expect(result).toMatchObject({ actual: 110, inputEcho: 110, readoutChanged: true });
  expect(await root.locator('.iui-value').textContent()).toBe('$18.47');
});

test('控件自身的回显不能充当联动，等不到变化时返回旧读数供断言', async ({ page }) => {
  const root = await mount(page, '<div class="iui-stepper"><output>100</output></div><span class="iui-value">16.8</span>');
  const before = await readResults(root);
  expect(before).toEqual([{ text: '16.8', value: null }]);
  await root.locator('output').evaluate(node => { node.value = '110'; });
  expect(await readResults(root, before, 100)).toEqual(before);
});

test('延迟模块返回 504 时即使页面捕获异常也记录资源故障，去掉查询参数', async ({ page }) => {
  const errors = [];
  recordPreviewErrors(page, errors);
  await page.route('http://127.0.0.1:4173/module.js*', route => route.fulfill({ status: 504, body: '' }));
  await page.setContent('<script src="http://127.0.0.1:4173/module.js?v=old" onerror="void 0"></script>');
  expect(errors).toEqual(['asset: HTTP 504 /module.js']);
});
