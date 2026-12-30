import { expect, it } from 'vitest';
import { isReasoningEffort, reasoningEfforts } from './reasoning';
import { parseSettingsUpdate } from './settings';
import { parseModelRequest, parseStreamMessage } from './stream';

const model = 'gpt-6-luna';
const live = { answerId: 'reasoning', question: '调整数量', protocol: 'cfg', mode: 'live', model };
const config = { models: [model, 'gpt-5.1'], repairEnabled: true };

it.each(['gpt-6-luna', 'gpt-5.1', 'gpt-4.1', 'gpt-5.4-pro', 'custom-model', 'constructor'])(
  '主生成与修复对 %s 提供相同的五档，是否支持由上游判定', id => {
    expect(reasoningEfforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    for (const effort of reasoningEfforts) {
      const request = { ...live, model: id, reasoningEffort: effort };
      const settings = { ...config, models: [id], repairModel: id, repairReasoningEffort: effort };
      expect(isReasoningEffort(effort)).toBe(true);
      expect(parseModelRequest(request)).toEqual(request);
      expect(parseSettingsUpdate(settings)).toEqual(settings);
    }
  },
);

it('主生成和修复不能交叉传参，已选择修复模型但缺少档位的设置按高档读取', () => {
  expect(parseModelRequest(live)).toEqual(live);
  expect(parseSettingsUpdate(config)).toEqual(config);
  expect(parseSettingsUpdate({ ...config, repairModel: model })).toEqual({
    ...config, repairModel: model, repairReasoningEffort: 'high',
  });
  const { model: _, ...unselected } = live;
  expect(parseModelRequest({ ...unselected, reasoningEffort: 'max' })).toBeNull();
  expect(parseModelRequest({ ...unselected, mode: 'mock', scenario: 'temperature', reasoningEffort: 'max' })).toBeNull();
  expect(parseModelRequest({ ...live, repairReasoningEffort: 'low' })).toBeNull();
  expect(parseSettingsUpdate({ ...config, reasoningEffort: 'low' })).toBeNull();
  expect(parseSettingsUpdate({ ...config, repairReasoningEffort: 'high' })).toBeNull();
  for (const repairEnabled of [false, true]) {
    expect(parseSettingsUpdate({ ...config, repairEnabled, repairModel: 'unlisted' })).toBeNull();
  }
  for (const value of ['default', 'none', 'minimal', 'maximum', null, '', 0, {}, 'max ', '__proto__']) {
    expect(parseModelRequest({ ...live, reasoningEffort: value })).toBeNull();
    expect(parseSettingsUpdate({ ...config, repairModel: model, repairReasoningEffort: value })).toBeNull();
  }
});

it('修复档位被拒只发送位置和原因，不传上游详情', () => {
  const message = { schemaVersion: 1, answerId: 'a', type: 'repair.decision', reason: 'unsupported-effort', line: 2, column: 9 };
  expect(parseStreamMessage(message, 'a')).toEqual(message);
  expect(parseStreamMessage({ ...message, upstream: 'private' }, 'a')).toBeNull();
});
