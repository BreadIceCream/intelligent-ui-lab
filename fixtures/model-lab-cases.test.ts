import { expect, it } from 'vitest';
import standard from '../tests/live/cases.json';
import dynamic from '../tests/live/dynamic.json';
import foundations from '../tests/live/foundations.json';
import natural from '../tests/live/natural.json';
import temperature from '../tests/live/temperature.json';

// 仅向客户端发布已公开的题目。题库变动时用 -u 同步，避免打包其他评测题。
const titles = {
  TEMP: '温度换算',
  FILTER: '库存筛选',
  LAB: 'Agent Evaluation Lab',
  QUOTE: '印刷报价',
  OPS: '多仓补货',
  POWER: '露营电源',
  CAFE: '咖啡店点单',
  PLAN: '展会排期',
  DYNORDER: '文具采购单',
  DYNTASK: '搬家检查表',
  DYNFILTER: '借阅筛选',
  LABEL: '轮播时长',
  WINDOW: '工作坊筛选',
  PANELS: '阅览室预约',
  PLOTS: '观测记录',
  LAYER: '活动报名',
  CART: '行内多选',
};

it('keeps each public lab input identical to its registered evaluation question', async () => {
  const all = [temperature, ...standard, ...natural, ...dynamic, ...foundations];
  const cases = Object.entries(titles).map(([id, title]) => {
    const matches = all.filter(item => item.id === id);
    expect(matches).toHaveLength(1);
    const [{ question, expected }] = matches;
    expect(question).toBe(question.trim());
    expect(question.length).toBeGreaterThan(0);
    expect(question.length).toBeLessThanOrEqual(500);
    return { id, title, question, expected };
  });
  await expect(JSON.stringify(cases, null, 2) + '\n').toMatchFileSnapshot('./model-lab-cases.json');
});
