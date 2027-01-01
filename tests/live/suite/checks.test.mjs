import assert from 'node:assert/strict';
import test from 'node:test';
import { checkStep } from './checks.mjs';

const sum = (value, tolerance) => ({ metrics: [{ label: '合计', value, unit: '元', tolerance }] });
const visible = (text, extras) => ({ text, iconPath: false, charts: [], ...extras });

test('能核对独立标签、读数及单位，兼容窄屏换行、规范数字格式和同一行多个字段', () => {
  for (const text of ['合计 1,200 元', '合计：\n１，２００．００\n元', '合计\n1200\n元',
    '合计（元） = 1,200.00', '合计 1,200.00（元）', '合计为 1,200 元，余额为 250 元。']) {
    assert.deepEqual(checkStep(sum(1200), visible(text)), { pass: true, issues: [] }, text);
  }
  assert.equal(checkStep({ metrics: [{ label: '等待时间', value: 1.5, unit: '秒' }] }, visible('等待时间：1.50 秒')).pass, true);
  assert.equal(checkStep({ metrics: [{ label: '平均速度', value: 25, unit: '米/秒' }] }, visible('平均速度\n25 米 / 秒')).pass, true);
});

test('要求精确标签和单位，错误字段同数值、错位单位及子串均不能通过', () => {
  for (const text of ['1200 元', '其他合计 1200 元', '合计上限：1200 元', '小计 1200 元',
    '合计：1000 元；余额：1200 元', '合计：1200 克；余额：1200 元', '合计\n余额 1200 元',
    '合计：1200 元/人', '合计：1200 元\n/人', '合计：1200 元每人', '合计：1200', '合计（元）1200 分',
    '合计：12000 元', '合计：12,00 元', '合计：1200 元？']) {
    const result = checkStep(sum(1200), visible(text));
    assert.notEqual(result.pass, true, text);
    assert.equal(result.issues.length, 1, text);
  }
  const metrics = [{ label: '面粉', value: 120, unit: '克' }, { label: '糖', value: 50, unit: '克' }];
  assert.equal(checkStep({ metrics }, visible('面粉：50 克；糖：120 克')).issues.length, 2);
  assert.equal(checkStep({ metrics }, visible('面粉：120 克；糖：50 克')).pass, true);
});

test('核对正负号与明确登记的容差，不按整数或浮点前缀计分', () => {
  assert.equal(checkStep(sum(-1200), visible('合计：−1,200 元')).pass, true);
  assert.equal(checkStep(sum(1200), visible('合计：+1,200 元')).pass, true);
  assert.equal(checkStep(sum(1200), visible('合计：−1,200 元')).pass, false);
  assert.equal(checkStep(sum(1200), visible('合计：±1,200 元')).pass, null);
  assert.equal(checkStep(sum(0), visible('合计：-0 元')).pass, false);
  assert.equal(checkStep(sum(1.1, 0.1), visible('合计：1.2 元')).pass, true);
  assert.equal(checkStep(sum(1.1, 0.1), visible('合计：1.21 元')).pass, false);
  assert.equal(checkStep(sum(1), visible('合计：1.01 元')).pass, false);
});

test('静态枚举和动态读数按同一规则核对多个检查点', () => {
  const values = [45, 60, 15, 45];
  for (const value of values) {
    assert.equal(checkStep(sum(value), visible(`合计：${value} 元\n独立说明`)).pass, true);
    assert.equal(checkStep(sum(value), visible(`输入状态：${value}\n合计：45 元；合计：60 元；合计：15 元`)).pass, null);
  }
  for (const text of ['合计：45 元，60 元，15 元', '合计\n45 元\n60 元\n15 元',
    '合计：45 元 / 60 元', '合计：45 元；合计：45 克', '合计：45 元\n合计：45 元']) {
    assert.equal(checkStep(sum(45), visible(text)).pass, null, text);
  }
  const output = visible('', { inputValues: ['合计 45 元'], buttonText: '合计 45 元' });
  assert.equal(checkStep(sum(45), output).pass, null);
});

test('先识别直接给出的量，再用标签核对唯一性。说明与未求值的算式不是第二个读数', () => {
  const direct = '合计 120 元';
  for (const detail of ['合计 = 单价乘数量', '合计 = (30 + 10) × 3', '合计：包含运费']) {
    assert.equal(checkStep(sum(120), visible(detail)).pass, null);
    for (const text of [direct + '\n' + detail, detail + '；' + direct]) {
      assert.equal(checkStep(sum(120), visible(text)).pass, true, text);
    }
  }
  for (const conflict of ['合计 20 元', '合计 120 克', '合计（克）120', '合计：120', '合计 -120 元']) {
    assert.equal(checkStep(sum(120), visible(direct + '\n' + conflict)).pass, null, conflict);
  }
  const duration = { metrics: [{ label: '时长', value: 3.25, unit: '小时' }] };
  assert.equal(checkStep(duration, visible('时长 = 路程除以速度。时长\n3.25\n小时')).pass, true);
  assert.notEqual(checkStep(duration, visible('时长 = 路程除以速度。时长\n3.25\n分钟')).pass, true);
});

test('可见与消失文字按独立短语核对，不能借更长的文字通过', () => {
  const expect = { has: ['谱中没有该节拍', '蒲纹', 'Good morning'], absent: ['青纹'] };
  assert.equal(checkStep(expect, visible('谱中没有该节拍。\n（蒲纹）\n“Good\nmorning”')).pass, true);
  assert.equal(checkStep(expect, visible('谱中有该节拍。\n新蒲纹\nGood mornington')).issues.length, 3);
  assert.equal(checkStep({ absent: ['青纹'] }, visible('剩余名单：青纹、蒲纹')).pass, false);
  assert.equal(checkStep({ absent: ['青纹'] }, visible('')).pass, true);
  assert.equal(checkStep({ absent: ['青纹'] }, {}).pass, null);
  assert.equal(checkStep({ has: ['A14'] }, visible('代号：AX-A14')).pass, null);
});

test('纯文字按完整可见正文核对，只容许排版空白、标点宽度和一个末尾句号的差异', () => {
  const expect = { exactText: '登记结果\n印章、证件\n位置：左格' };
  for (const text of ['登记结果\n印章、证件\n位置：左格', '登记结果印章、证件位置:左格。',
    '  登记结果\r\n印章 ､\n证 件\n位 置 : 左格｡  ', '登记结果 印章、证件 位置: 左格.']) {
    assert.deepEqual(checkStep(expect, visible(text)), { pass: true, issues: [] }, text);
  }
  for (const text of ['登记结果\n印章、证件\n位置：不在左格', '登记结果\n印章、证件\n位置：左格？',
    '登记结果\n证件、印章\n位置：左格', '登记结果\n印章和证件\n位置：左格',
    '登记结果\n印章、证件\n位置：左格。印章和证件其实都在右格。',
    '登记结果\n印章、证件\n位置：左格！', '登记结果\n印章、证件\n位置：左格。。',
    '（登记结果）\n印章、证件\n位置：左格', '登记结果\n印章、证件\n位置：左格…']) {
    assert.equal(checkStep(expect, visible(text)).pass, false, text);
  }
  assert.equal(checkStep({ exactText: 'Open file A-14' }, visible('Open\nfile A-14.')).pass, true);
  assert.equal(checkStep({ exactText: 'Open file A-14' }, visible('Openfile A14.')).pass, false);
  assert.equal(checkStep({ exactText: '14' }, visible('1 4')).pass, false);
  assert.equal(checkStep({ exactText: '' }, visible('')).pass, null);
});

test('图表须唯一且保有完整、同序的标签和值，自绘路径也须有观察证据', () => {
  const chart = { labels: ['周一', '周三'], values: [10, 20] };
  const expect = { chart, iconPath: true };
  assert.deepEqual(checkStep(expect, visible('', { charts: [chart], iconPath: true })), { pass: true, issues: [] });
  const unrelated = { labels: ['库存'], values: [50] };
  assert.equal(checkStep(expect, visible('', { charts: [chart, unrelated], iconPath: true })).pass, true);
  for (const charts of [[], [chart, chart], [chart, { ...chart, values: [20, 10] }], [{ ...chart, values: ['10', '20'] }],
    [{ ...chart, labels: ['周一', '周三', '周五'], values: [10, 20, 0] }],
    [{ labels: ['周三', '周一'], values: [20, 10] }], [{ ...chart, values: [10] }]]) {
    assert.notEqual(checkStep(expect, visible('周一 10，周三 20', { charts, iconPath: true })).pass, true);
  }
  assert.equal(checkStep(expect, visible('', { charts: [chart] })).pass, null);
  assert.equal(checkStep({ chart }, visible('', { charts: [{ ...chart, values: [20, 10] }] })).pass, false);
  assert.equal(checkStep({ chart }, visible('', { charts: [{ labels: ['周三', '周一'], values: [20, 10] }] })).pass, false);
});

test('证据缺失、未匹配的同义表述和空判据留为未确认', () => {
  assert.equal(checkStep({}, visible('正文')).pass, null);
  const result = checkStep({ ...sum(1200), iconPath: true, chart: { labels: ['甲'], values: [10] } }, undefined);
  assert.equal(result.pass, null);
  assert.equal(result.issues.length, 3);
  assert.equal(checkStep({ has: ['此处尚无拓片'] }, visible('这个地点还没有发现拓片。')).pass, null);
  assert.equal(checkStep(sum(1200), visible('总共是 1200 元')).pass, null);
  assert.equal(checkStep(sum(1200), visible('合计：1200 元（含运费）')).pass, null);
});

test('明确的错误读数和禁止出现的文字优先于未确认的判据', () => {
  const expect = { ...sum(1200), has: ['费用汇总'], iconPath: true };
  const incorrect = checkStep(expect, visible('应付明细\n合计：1000 元'));
  assert.equal(incorrect.pass, false);
  assert.equal(incorrect.issues.length, 3);
  assert.equal(checkStep(sum(1200), visible('合计：1200 元\n/人')).pass, false);
  assert.equal(checkStep({ has: ['成功'], absent: ['失败'] }, visible('失败')).pass, false);
});
