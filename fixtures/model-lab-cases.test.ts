import { expect, it } from 'vitest';
import standard from '../tests/live/cases.json';
import dynamic from '../tests/live/dynamic.json';
import festival from '../tests/live/festival.json';
import foundations from '../tests/live/foundations.json';
import natural from '../tests/live/natural.json';
import temperature from '../tests/live/temperature.json';

// 仅向客户端发布已公开的题目。题库变动时用 -u 同步，避免打包其他评测题。
const publicCases = {
  TEMP: { title: '温度换算', complexity: '入门' },
  FILTER: { title: '库存筛选', complexity: '入门' },
  LAB: { title: 'Agent Evaluation Lab', complexity: '综合' },
  QUOTE: { title: '印刷报价', complexity: '进阶' },
  OPS: { title: '多仓补货', complexity: '综合' },
  POWER: { title: '露营电源', complexity: '综合' },
  CAFE: { title: '咖啡店点单', complexity: '综合' },
  PLAN: { title: '展会排期', complexity: '综合' },
  DYNORDER: { title: '文具采购单', complexity: '进阶' },
  DYNTASK: { title: '搬家检查表', complexity: '进阶' },
  DYNFILTER: { title: '借阅筛选', complexity: '进阶' },
  LABEL: { title: '轮播时长', complexity: '入门' },
  WINDOW: { title: '工作坊筛选', complexity: '进阶' },
  PANELS: { title: '阅览室预约', complexity: '进阶' },
  PLOTS: { title: '观测记录', complexity: '进阶' },
  LAYER: { title: '活动报名', complexity: '入门' },
  CART: { title: '行内多选', complexity: '进阶' },
  FESTIVAL: { title: '山野咖啡节运营工作台', complexity: '综合' },
} satisfies Record<string, { title: string; complexity: '入门' | '进阶' | '综合' }>;

it('keeps each public lab input identical to its registered evaluation question', async () => {
  const all = [temperature, festival, ...standard, ...natural, ...dynamic, ...foundations];
  const cases = Object.entries(publicCases).map(([id, data]) => {
    const matches = all.filter(item => item.id === id);
    expect(matches).toHaveLength(1);
    const [{ question, expected }] = matches;
    expect(question).toBe(question.trim());
    expect(question.length).toBeGreaterThan(0);
    expect(question.length).toBeLessThanOrEqual(500);
    return { id, ...data, question, expected };
  });
  expect(new Set(cases.map(item => item.title)).size).toBe(cases.length);
  await expect(JSON.stringify(cases, null, 2) + '\n').toMatchFileSnapshot('./model-lab-cases.json');
});
