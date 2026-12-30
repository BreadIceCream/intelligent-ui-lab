import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generalizationCases } from '../generalization/cases.mjs';
import { casesFor, suiteCases } from './cases.mjs';
import { checkStep } from './checks.mjs';

const testIds = Array.from({ length: 15 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`);
const validationIds = Array.from({ length: 9 }, (_, i) => `V${String(i + 1).padStart(2, '0')}`);
const plainIds = ['T14', 'T15', 'V09'];
const actionTypes = { number: 'number', check: 'boolean', choice: 'string', input: 'string' };
const expectationKeys = ['metrics', 'has', 'absent', 'iconPath', 'chart'];
const plainKeys = ['exactText'];
const normalize = text => text.normalize('NFKC').replace(/[\p{P}\p{Z}\s\d]/gu, '').toLowerCase();

function assertRegistration(entries) {
  assert.deepEqual(entries.map(({ id }) => id), [...testIds, ...validationIds]);
  assert.equal(new Set(entries.map(({ question }) => normalize(question))).size, entries.length, '题干重复');
  assert.deepEqual(JSON.parse(JSON.stringify(entries)), entries);
  for (const entry of entries) {
    const { id, question, interactive, steps } = entry;
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'interactive', 'question', 'steps']);
    assert.equal(interactive, !plainIds.includes(id), id);
    assert.equal(question.trim(), question, id);
    assert(question.length > 0 && question.length <= 500, id);
    assert(!question.includes(id), id);
    assert.doesNotMatch(question, /\b(?:NumberInput|Checkbox|Select|BarChart|SVG|JSX|API)\b/u);
    assert(interactive ? steps.length >= 3 && steps.length <= 6 : steps.length === 1, id);
    const controlLabels = steps.slice(1).map(({ action }) => action?.label);
    for (const [index, step] of steps.entries()) {
      const { action, expect } = step;
      const at = `${id} 第 ${index} 步`;
      const allowed = interactive ? expectationKeys : plainKeys;
      assert.deepEqual(Object.keys(step).sort(), index === 0 ? ['expect'] : ['action', 'expect'], at);
      assert(Object.keys(expect).length > 0 && Object.keys(expect).every(key => allowed.includes(key)), at);
      if (action) {
        assert(question.includes(`「${action.label}」`), `${at} 未声明控件`);
        if (action.kind === 'click') {
          const keys = Object.hasOwn(action, 'allowDisabled') ? ['allowDisabled', 'kind', 'label'] : ['kind', 'label'];
          assert.deepEqual(Object.keys(action).sort(), keys, at);
          if (Object.hasOwn(action, 'allowDisabled')) assert.equal(action.allowDisabled, true, at);
        } else {
          assert.deepEqual(Object.keys(action).sort(), ['kind', 'label', 'value'], at);
          assert(Object.hasOwn(actionTypes, action.kind), at);
          assert.equal(typeof action.value, actionTypes[action.kind], at);
        }
        if (action.kind === 'choice') assert(question.includes(`「${action.value}」`), `${at} 未声明选项`);
        if (action.allowDisabled) {
          assert.deepEqual(expect, steps[index - 1].expect, `${at} 越界操作应保持结果`);
        } else {
          assert.notDeepEqual(expect, steps[index - 1].expect, `${at} 无独立结果变化`);
        }
      }
      const labels = new Set();
      for (const { label, value, unit, tolerance } of expect.metrics ?? []) {
        assert(Number.isFinite(value), at);
        if (tolerance !== undefined) assert(Number.isFinite(tolerance) && tolerance >= 0, at);
        assert(!labels.has(label) && !controlLabels.includes(label), `${at} 输出标签重复或与控件同名`);
        assert(question.includes(`「${label} … ${unit}」`), `${at} 缺少明确输出和单位`);
        labels.add(label);
      }
      for (const key of ['has', 'absent']) {
        if (!Object.hasOwn(expect, key)) continue;
        assert(Array.isArray(expect[key]) && expect[key].length > 0, at);
        assert(expect[key].every(text => typeof text === 'string' && text.length && text === text.trim()), at);
        assert.equal(new Set(expect[key]).size, expect[key].length, at);
      }
      assert(!(expect.has ?? []).some(text => expect.absent?.includes(text)), at);
      if (Object.hasOwn(expect, 'iconPath')) assert.equal(expect.iconPath, true, at);
      if (!interactive) {
        assert.equal(typeof expect.exactText, 'string', at);
        assert(expect.exactText.trim().length > 0 && !question.includes(expect.exactText), at);
      }
      if (expect.chart) {
        const { labels, values } = expect.chart;
        assert(labels.length > 1 && labels.length === values.length && values.every(Number.isFinite), at);
        assert(labels.every(label => question.includes(`「${label}」`)), at);
        assert(expect.metrics?.length > 0, at);
      }
    }
  }
}

test('两组完整有序、互不重复，与既有题库独立', () => {
  assertRegistration(suiteCases);
  assert.deepEqual(casesFor('test').map(({ id }) => id), testIds);
  assert.deepEqual(casesFor('validation').map(({ id }) => id), validationIds);
  assert.deepEqual([...casesFor('test'), ...casesFor('validation')], suiteCases);
  assert.equal(casesFor('test').filter(entry => entry.interactive).length, 13);
  assert.equal(casesFor('validation').filter(entry => entry.interactive).length, 8);
  for (const invalid of [undefined, null, 'TEST', 'holdout', 'all', ['test']]) {
    assert.throws(() => casesFor(invalid), TypeError);
  }

  const legacy = [...generalizationCases];
  for (const file of ['cases', 'dynamic', 'festival', 'foundations', 'natural', 'temperature']) {
    const data = JSON.parse(readFileSync(new URL(`../${file}.json`, import.meta.url), 'utf8'));
    legacy.push(...[data].flat());
  }
  const legacyQuestions = new Set(legacy.map(({ question }) => normalize(question)));
  assert(suiteCases.every(({ question }) => !legacyQuestions.has(normalize(question))));
});

test('拒绝跨组重复、缺失动作、控件回显标签及未声明的单位', () => {
  const duplicate = structuredClone(suiteCases);
  duplicate[15].question = duplicate[0].question;
  assert.throws(() => assertRegistration(duplicate), /题干重复/);

  const missing = structuredClone(suiteCases);
  delete missing[0].steps[1].action;
  assert.throws(() => assertRegistration(missing), /T01/);

  const echo = structuredClone(suiteCases);
  echo[0].steps[1].expect.metrics[0].label = '片段编号';
  assert.throws(() => assertRegistration(echo), /控件同名/);

  const wrongUnit = structuredClone(suiteCases);
  wrongUnit[0].steps[1].expect.metrics[0].unit = '分钟';
  assert.throws(() => assertRegistration(wrongUnit), /明确输出和单位/);

  const noEffect = structuredClone(suiteCases);
  noEffect[0].steps[1].expect = noEffect[0].steps[0].expect;
  assert.throws(() => assertRegistration(noEffect), /无独立结果变化/);

  const unmarkedBoundary = structuredClone(suiteCases);
  delete unmarkedBoundary.find(({ id }) => id === 'T07').steps.at(-1).action.allowDisabled;
  assert.throws(() => assertRegistration(unmarkedBoundary), /T07.*无独立结果变化/);
});

function verifyMetrics(id, initial, calculate, apply = (state, action) => { state[action.label] = action.value; }) {
  const { steps } = suiteCases.find(entry => entry.id === id);
  const state = { ...initial };
  for (const [index, { action, expect }] of steps.entries()) {
    if (action) apply(state, action);
    assert.deepEqual(expect.metrics?.map(({ value }) => value), calculate(state), `${id} 第 ${index} 步`);
  }
}

test('逐步复算测试集读数，包含变号、计数回退、共享开场和重叠边界', () => {
  verifyMetrics('T01', { 片段编号: 3 }, state => [45 * (state.片段编号 - 1), 45 * state.片段编号]);
  verifyMetrics('T02', { 展开右纱: false }, state => {
    const hidden = 18 + (state.展开右纱 ? 27 : 0);
    return [240 - hidden, hidden];
  });
  verifyMetrics('T03', { 采样地: '河口' }, state => [{ 河口: 2, 石滩: 1, 断崖: 0 }[state.采样地]]);
  verifyMetrics('T05', { 筛分记录: '甲网' }, state => [state.筛分记录 === '甲网' ? 6 - 7 : 13 - 3]);
  verifyMetrics('T06', { 原始代号: 'R-18' }, state => [Array.from(state.原始代号).filter(char => /[a-z0-9]/i.test(char)).length]);
  verifyMetrics('T07', { sealed: 0 }, state => [6 - state.sealed, state.sealed], (state, action) => {
    state.sealed = action.label === '封存一枚' ? Math.min(6, state.sealed + 1) : Math.max(0, state.sealed - 1);
  });
  verifyMetrics('T08', { 钟声讲解: false, 工艺讲解: false }, state => {
    const intro = state.钟声讲解 || state.工艺讲解 ? 3 : 0;
    const talk = intro + (state.钟声讲解 ? 4 : 0) + (state.工艺讲解 ? 6 : 0);
    return [talk, talk + 4];
  });
  verifyMetrics('T09', { 起始格: 8, 顺转格数: 6 }, state => {
    const total = state.起始格 + state.顺转格数;
    return [total % 11, Math.floor(total / 11)];
  });
  verifyMetrics('T10', { 支持张数: 4, 反对张数: 2 }, state => [state.支持张数 + state.反对张数]);
  verifyMetrics('T11', { 朱红份额: 25 }, state => {
    const weighted = (red, blue) => (state.朱红份额 * red + (100 - state.朱红份额) * blue) / 100;
    return [weighted(200, 20), weighted(40, 200)];
  });
  const kites = [[14, 90], [28, 120], [36, 120], [41, 70]];
  verifyMetrics('T12', { kites, descending: false }, state => {
    const sorted = state.kites.toSorted((a, b) => state.descending ? b[1] - a[1] : a[1] - b[1]);
    return [sorted[0]?.[0] ?? 0, sorted[1]?.[0] ?? 0, sorted.length];
  }, (state, action) => {
    if (action.kind === 'choice') state.descending = action.value === '宽翼优先';
    if (action.label === '复原卡片') state.kites = kites;
    if (action.label === '取下首张') {
      const widths = state.kites.map(([, width]) => width);
      const width = state.descending ? Math.max(...widths) : Math.min(...widths);
      const index = widths.indexOf(width);
      state.kites = state.kites.filter((_, i) => i !== index);
    }
  });
  verifyMetrics('T13', { 第二块起点: 3 }, state => {
    const first = new Set([0, 1, 2, 3, 4]);
    const second = Array.from({ length: 4 }, (_, i) => i + state.第二块起点);
    return [3 * second.filter(x => first.has(x)).length, 3 * new Set([...first, ...second]).size];
  });
});

test('逐步复算验证集读数，包含冲突、重叠命中、取整和零值状态', () => {
  verifyMetrics('V01', { 扫描宽度: 240, 像素存储: '灰阶' }, state => {
    const pixels = state.扫描宽度 * 25 * (state.像素存储 === '彩色' ? 3 : 1);
    return [pixels, pixels + 40];
  });
  verifyMetrics('V02', { 右侧距离: 3 }, state => [state.右侧距离 * 8]);
  verifyMetrics('V03', { 开篇作品: '潮池', 结尾作品: '野芒' }, state => {
    const pages = { 潮池: 3, 野芒: 5, 云洞: 7 };
    return [state.开篇作品 === state.结尾作品 ? 0 : pages[state.开篇作品] + pages[state.结尾作品]];
  });
  verifyMetrics('V04', { 横向间距: 3, 纵向间距: 4 }, state => [
    Number(Math.hypot(state.横向间距, state.纵向间距).toFixed(2)), state.横向间距 + state.纵向间距,
  ]);
  verifyMetrics('V05', { beats: 0 }, state => [state.beats], (state, action) => {
    state.beats = action.label === '回到起拍' ? 0 : state.beats + 1;
  });
  verifyMetrics('V06', { 查找节拍: '咚咔咚' }, state => {
    const strip = '咚咔咚咔咚';
    if (!state.查找节拍) return [0];
    const found = [...strip].map((_, i) => i).filter(i => strip.startsWith(state.查找节拍, i));
    return found.length ? [found.length, found[0] + 1] : [0];
  });
  verifyMetrics('V07', { 样片行数: 3, 样片列数: 5, 左上为深色: false }, state => {
    const total = state.样片行数 * state.样片列数;
    const dark = state.左上为深色 ? Math.ceil(total / 2) : Math.floor(total / 2);
    return [dark, total - dark];
  });
  verifyMetrics('V08', { 红笔间隔: 4, 蓝笔间隔: 6 }, state => {
    const hits = Array.from({ length: 24 }, (_, i) => i + 1)
      .filter(cell => cell % state.红笔间隔 === 0 && cell % state.蓝笔间隔 === 0);
    return hits.length ? [hits.length, hits[0]] : [0];
  });
});

test('图表、路径图标、空态、纯文字结果及动作种类有登记', () => {
  const find = id => suiteCases.find(entry => entry.id === id);
  const chart = find('T05').steps.map(({ expect }) => expect.chart);
  assert.deepEqual(chart.map(({ labels }) => labels), Array(3).fill(['细粒', '中粒', '粗粒']));
  assert.deepEqual(chart.map(({ values }) => values), [[7, 11, 6], [3, 8, 13], [7, 11, 6]]);
  assert(find('T04').steps.every(({ expect }) => expect.iconPath));
  assert.deepEqual(find('T03').steps[1].expect.absent, ['蒲纹', '壳痕', '涡纹']);
  assert.deepEqual(find('V06').steps[3].expect.has, ['请输入查找节拍']);
  assert.equal(find('T14').steps[0].expect.exactText, '钥匙在蓝箱');
  assert.deepEqual(find('T07').steps.at(-1).action, { kind: 'click', label: '撤回封存', allowDisabled: true });
  assert.deepEqual(new Set(suiteCases.flatMap(({ steps }) => steps.slice(1).map(({ action }) => action.kind))),
    new Set(['number', 'check', 'choice', 'input', 'click']));
});

test('用实际判分核对动态柱图和三道纯文字任务', () => {
  const chart = suiteCases.find(entry => entry.id === 'T05');
  const first = { text: '粗细差 -1 克', charts: [{ labels: ['细粒', '中粒', '粗粒'], values: [7, 11, 6] }] };
  const second = { text: '粗细差 10 克', charts: [{ labels: ['细粒', '中粒', '粗粒'], values: [3, 8, 13] }] };
  assert(checkStep(chart.steps[0].expect, first).pass);
  assert(checkStep(chart.steps[1].expect, second).pass);
  assert(!checkStep(chart.steps[1].expect, first).pass);
  assert(!checkStep(chart.steps[1].expect, { ...second, text: '粗细差 10 千克' }).pass);

  const [{ expect }] = suiteCases.find(entry => entry.id === 'T14').steps;
  assert(checkStep(expect, { text: '钥匙在蓝箱。' }).pass);
  assert(!checkStep(expect, { text: '钥匙在灰箱。' }).pass);
  assert(!checkStep(expect, { text: '钥匙在蓝箱。灰箱标签是假话。' }).pass);

  const [{ expect: droplets }] = suiteCases.find(entry => entry.id === 'T15').steps;
  assert(checkStep(droplets, { text: '空气、凝结。' }).pass);
  assert(!checkStep(droplets, { text: '空气、蒸发' }).pass);
  assert(!checkStep(droplets, { text: '水珠来自杯内。空气里的水蒸气不会凝结。' }).pass);

  const [{ expect: notice }] = casesFor('validation').find(entry => entry.id === 'V09').steps;
  assert(checkStep(notice, { text: '失物招领\n绿色直柄伞、米色帆布袋\n认领地点:邻里大厅' }).pass);
  assert(!checkStep(notice, { text: '失物招领\n米色帆布袋、绿色直柄伞\n认领地点：邻里大厅' }).pass);
  assert(!checkStep(notice, { text: '失物招领\n白色围巾、绿色直柄伞、米色帆布袋\n认领地点：邻里大厅' }).pass);
  assert(!checkStep(notice, { text: '失物招领\n绿色直柄伞与米色帆布袋，请勿到邻里大厅认领。' }).pass);
});
