import { readFileSync } from 'node:fs';
import { isReasoningEffort } from '../../packages/protocol/src/reasoning.ts';
import { isMap, isScalar, parseDocument } from 'yaml';

const configFile = new URL('./config.yaml', import.meta.url);
const roles = ['generation', 'repair', 'judge'];
const fields = ['model', 'effort'];

export function validModel(value) {
  return typeof value === 'string' && !/^sk-/i.test(value) && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);
}

export { isReasoningEffort };

function exactMapping(node, keys) {
  return isMap(node) && node.items.length === keys.length && node.items.every(({ key }) =>
    isScalar(key) && keys.includes(key.value));
}

export function parseEvaluationConfig(source) {
  if (typeof source !== 'string') throw new Error('评测配置必须是 YAML 文本。');
  let document;
  try { document = parseDocument(source, { uniqueKeys: true, prettyErrors: false }); }
  catch { throw new Error('无法解析评测 YAML 配置。'); }
  if (document.errors.some(error => error.code === 'DUPLICATE_KEY')) throw new Error('评测 YAML 配置含重复键。');
  if (document.errors.length || document.warnings.length) throw new Error('评测配置必须是一份有效的 YAML 文档。');

  // 直接核对映射与标量，避免展开别名或合并映射。
  const root = document.contents;
  if (!exactMapping(root, roles)) throw new Error('评测配置只允许 generation、repair 和 judge 三个角色，且须全部填写。');
  const config = {};
  for (const role of roles) {
    const section = root.get(role, true);
    if (!exactMapping(section, fields)) throw new Error(`${role} 须且仅须填写 model 和 effort。`);
    const model = section.get('model', true);
    if (!isScalar(model) || !validModel(model.value)) throw new Error(`${role} 的 model 须为有效的模型 ID。`);
    const effort = section.get('effort', true);
    if (!isScalar(effort) || !isReasoningEffort(effort.value)) {
      throw new Error(`${role} 的 effort 须为 low、medium、high、xhigh 或 max。`);
    }
    config[role] = { model: model.value, effort: effort.value };
  }
  return config;
}

export function loadEvaluationConfig() {
  let source;
  try { source = readFileSync(configFile, 'utf8'); }
  catch { throw new Error('无法读取评测配置 tests/evaluation/config.yaml。'); }
  return parseEvaluationConfig(source);
}
