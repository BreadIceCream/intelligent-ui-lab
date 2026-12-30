import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadEvaluationConfig, parseEvaluationConfig } from './config.mjs';

const yaml = `generation: { model: model-a, effort: low }
repair: { model: 'ft:model-b', effort: medium }
judge: { model: model-c, effort: xhigh }
`;

test('读取开发 YAML 默认值并保留三个角色各自的设置', () => {
  assert.deepEqual(loadEvaluationConfig(), {
    generation: { model: 'gpt-6-luna', effort: 'max' },
    repair: { model: 'gpt-6-luna', effort: 'max' },
    judge: { model: 'gpt-6.1-terra', effort: 'max' },
  });
  assert.deepEqual(parseEvaluationConfig(yaml), {
    generation: { model: 'model-a', effort: 'low' },
    repair: { model: 'ft:model-b', effort: 'medium' },
    judge: { model: 'model-c', effort: 'xhigh' },
  });
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(parseEvaluationConfig(yaml.replace('xhigh', effort)).judge.effort, effort);
  }
});

test('拒绝缺失项、未知项、重复键、列表和多份文档', () => {
  for (const source of ['', '[]', 'null', {}, yaml.replace(/judge:.+\n/u, ''), yaml + 'extra: true\n',
    yaml.replace('effort: low', 'extra: low'), yaml.replace('effort: low', 'effort: low, effort: max'),
    yaml + 'judge: null\n', yaml.replace('{ model: model-a, effort: low }', '[model-a, low]'), yaml + '---\n' + yaml]) {
    assert.throws(() => parseEvaluationConfig(source));
  }
  assert.throws(() => parseEvaluationConfig(yaml.replace('effort: low', 'effort: low, effort: max')), /重复键/u);
});

test('拒绝通过别名、合并键、额外字段和自定义标签得到配置值', () => {
  for (const source of [
    yaml.replace('generation: {', 'generation: &shared {').replace("{ model: 'ft:model-b', effort: medium }", '*shared'),
    yaml.replace('model: model-a', 'model: &m model-a').replace('model: model-c', 'model: *m'),
    yaml.replace('generation: {', 'generation: &shared {').replace("model: 'ft:model-b'", '<<: *shared'),
    yaml.replace('effort: low', 'effort: low, apiKey: withheld'),
    yaml.replace('model: model-c', 'model: !custom model-c'),
  ]) {
    assert.throws(() => parseEvaluationConfig(source));
  }
});

test('拒绝类型错误、空值、危险模型 ID 和非法档位，错误不回显源文', () => {
  const sensitive = 'synthetic-config-canary';
  for (const value of ['null', '123', 'true', "''", '[]', 'model/other', '../model', '"model\n  other"',
    `sk-${sensitive}`, `"Bearer ${sensitive}"`]) {
    assert.throws(() => parseEvaluationConfig(yaml.replace('model-c', value)), /judge 的 model/u);
  }
  for (const value of ['null', '1', 'false', "''", '[]', 'MAX', sensitive]) {
    assert.throws(() => parseEvaluationConfig(yaml.replace('xhigh', value)), /judge 的 effort/u);
  }
  for (const source of [yaml + `apiKey: ${sensitive}\n`, yaml + `judge: ${sensitive}\n`,
    yaml.replace('xhigh', sensitive), yaml.replace('model-c', `sk-${sensitive}`), `${sensitive}: [`]) {
    assert.throws(() => parseEvaluationConfig(source), error => !String(error).includes(sensitive));
  }
});
