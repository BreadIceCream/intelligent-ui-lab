import assert from 'node:assert/strict';
import test from 'node:test';
import { queryAllByRole, queryAllByTestId } from '@testing-library/dom';
import { JSDOM } from 'jsdom';
import { captureModelInspector } from './model-inspector.mjs';

function pageFixture({ mobile = false, open = false, tab = 'source', detailsOpen = false, number = 1,
  diagnostics = [], missingEntries = false } = {}) {
  const { window } = new JSDOM(`
    <button aria-controls="model-inspector"></button>
    <div class="model-chat">
      <p data-testid="model-error">连接在生成完成前中断。</p>
      <p data-testid="model-run-error" hidden>其他错误</p>
      <p data-testid="model-diagnostic-entry" hidden>不可用的旧诊断</p>
    </div>
    <${mobile ? 'dialog' : 'aside'} id="model-inspector"></${mobile ? 'dialog' : 'aside'}>
  `);
  const { document } = window;
  const toggle = document.querySelector('button');
  const inspector = document.getElementById('model-inspector');
  const actions = [];
  const state = { open, tab, detailsOpen, number };
  const pageCount = Math.ceil(diagnostics.length / 20);

  function render() {
    toggle.setAttribute('aria-expanded', String(state.open));
    toggle.setAttribute('aria-label', state.open && !mobile ? '关闭模型响应' : '打开模型响应');
    toggle.hidden = mobile && state.open;
    inspector.dataset.open = String(state.open);
    inspector.toggleAttribute('open', mobile && state.open);
    inspector.toggleAttribute('hidden', !state.open);
    document.querySelector('.model-chat').toggleAttribute('inert', mobile && state.open);
    const source = '<div><button role="tab" aria-selected="true">有效源码</button><pre data-testid="model-raw" hidden>原始文本</pre></div>';
    const next = state.number < pageCount ? '' : 'disabled';
    const previous = state.number > 1 ? '' : 'disabled';
    const pager = pageCount > 1 ? `<div role="group" aria-label="生成诊断分页">
      <button aria-label="上一页" ${previous}></button><input aria-label="生成诊断页码" value="${state.number}">
      <button aria-label="下一页" ${next}></button></div>` : '';
    const rows = missingEntries ? '' : diagnostics.slice((state.number - 1) * 20, state.number * 20)
      .map(text => `<li data-testid="model-diagnostic-entry">${text}</li>`).join('');
    const disclosure = diagnostics.length ? `<details ${state.detailsOpen ? 'open' : ''}>
      <summary>生成诊断<span>${diagnostics.length} 条</span></summary>
      ${state.detailsOpen ? `<ul>${rows}</ul>${pager}` : ''}</details>` : '';
    const run = `<section aria-label="运行记录"><p data-testid="model-run-error">部分组件无法显示。</p>
      ${disclosure}<details><summary>运行时序</summary></details></section>`;
    inspector.innerHTML = `${mobile ? '<button aria-label="关闭模型响应"></button>' : ''}
      <button aria-pressed="${state.tab === 'source'}">源码</button>
      <button aria-pressed="${state.tab === 'run'}">运行记录</button>${state.tab === 'source' ? source : run}`;
  }

  function click(element) {
    const label = element.getAttribute('aria-label') ?? element.textContent;
    actions.push(label);
    if (element === toggle || label === '关闭模型响应') state.open = !state.open;
    if (label === '源码' || label === '运行记录') {
      state.tab = label === '源码' ? 'source' : 'run';
      state.detailsOpen = false;
      state.number = 1;
    }
    if (element.localName === 'summary') state.detailsOpen = !state.detailsOpen;
    if (label === '上一页') state.number--;
    if (label === '下一页') state.number++;
    render();
  }

  function visible(element) {
    return !element.closest('[hidden], dialog:not([open])');
  }

  function locator(find) {
    const all = () => find(document);
    const one = () => {
      assert.equal(all().length, 1);
      return all()[0];
    };
    const within = query => locator(scope => find(scope).flatMap(query));
    return {
      find,
      locator: selector => within(root => [...root.querySelectorAll(selector)]),
      getByRole: (role, options) => within(root => queryAllByRole(root, role, options)),
      getByTestId: id => within(root => queryAllByTestId(root, id)),
      filter: options => locator(scope => find(scope).filter(element =>
        (!options.visible || visible(element)) && (!options.hasText || options.hasText.test(element.textContent)) &&
        (!options.has || options.has.find(element).length > 0))),
      first: () => locator(scope => find(scope).slice(0, 1)),
      count: async () => all().length,
      getAttribute: async name => one().getAttribute(name),
      allTextContents: async () => all().map(element => element.textContent),
      textContent: async () => one().textContent,
      inputValue: async () => one().value,
      isEnabled: async () => !one().disabled,
      click: async () => { assert.ok(visible(one()) && !one().disabled); click(one()); },
      fill: async value => { one().value = value; },
      press: async key => { assert.equal(key, 'Enter'); state.number = Number(one().value); render(); },
      waitFor: async ({ state }) => assert.equal(all().some(visible), state === 'visible', `定位未达到 ${state}`),
    };
  }

  render();
  return { page: locator(scope => [scope]), state, actions, document };
}

const diagnostics = Array.from({ length: 43 }, (_, i) => `诊断 ${i + 1}`);

test('桌面检查器取回全部诊断页并区分聊天错误和运行记录错误', async () => {
  const { page, state, actions, document } = pageFixture({ diagnostics });
  const result = await captureModelInspector(page, { onSource: () => {
    assert.equal(state.tab, 'source');
    assert.equal(document.querySelector('[role="tab"][aria-selected="true"]').textContent, '有效源码');
  } });
  assert.deepEqual(result, { raw: '原始文本', diagnostics, uiErrors: ['连接在生成完成前中断。'], runErrors: ['部分组件无法显示。'] });
  assert.deepEqual(actions, ['打开模型响应', '运行记录', '生成诊断43 条', '下一页', '下一页', '源码', '关闭模型响应']);
  assert.equal(state.open, false);
  assert.equal(state.tab, 'source');
});

test('窄屏取证保留原来打开的遮罩、运行记录和诊断页码', async () => {
  const initial = { open: true, tab: 'run', detailsOpen: true, number: 2 };
  const { page, state, document } = pageFixture({ mobile: true, diagnostics, ...initial });
  assert.deepEqual((await captureModelInspector(page)).diagnostics, diagnostics);
  assert.deepEqual(state, initial);
  assert.ok(document.querySelector('#model-inspector[open]'));
  assert.ok(document.querySelector('.model-chat[inert]'));
});

test('没有生成诊断时返回空记录，窄屏采集结束后关闭遮罩', async () => {
  const { page, actions, document } = pageFixture({ mobile: true });
  assert.deepEqual((await captureModelInspector(page)).diagnostics, []);
  assert.deepEqual(actions, ['打开模型响应', '运行记录', '源码', '关闭模型响应']);
  assert.equal(document.querySelector('.model-chat[inert]'), null);
});

test('已有生成诊断入口却读不到条目时报告失败并恢复窄屏遮罩', async () => {
  const { page, state, document } = pageFixture({ mobile: true, diagnostics, missingEntries: true });
  await assert.rejects(captureModelInspector(page), /定位未达到 visible/u);
  assert.equal(state.open, false);
  assert.equal(state.tab, 'source');
  assert.equal(document.querySelector('.model-chat[inert]'), null);
});
