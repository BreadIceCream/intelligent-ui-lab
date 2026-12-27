import type { ComponentField } from './component-metadata';
import type { Scalar } from './types';

type VisualValueRecovery =
  | { code: 'visual.omit'; value?: never }
  | { code: 'visual.alias' | 'visual.literal'; value: Scalar };

// 合法值和恢复范围外的值交由调用方按原契约处理。
export function normalizeVisualValue(field: ComponentField, value: Scalar | null): VisualValueRecovery | undefined {
  const rule = field.recovery;
  if (!rule || field.required || (typeof value === 'number' && !Number.isFinite(value))) return;
  if (rule.kind === 'boolean') {
    if (typeof value === 'boolean') return;
    if (value === 'true' || value === 'false') return { code: 'visual.literal', value: value === 'true' };
  } else {
    if ((typeof value === 'number' || typeof value === 'string') && field.values?.includes(value)) return;
    if (rule.kind === 'iconName' && (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]*$/u.test(value))) return;
    if (typeof value === 'string') {
      if (rule.kind === 'choice' && rule.aliases && Object.hasOwn(rule.aliases, value)) {
        const alias = rule.aliases[value];
        if (field.values?.includes(alias)) return { code: 'visual.alias', value: alias };
      }
      if (rule.kind === 'numberChoice') {
        const number = Number(value);
        if (String(number) === value && field.values?.includes(number)) return { code: 'visual.literal', value: number };
      }
    }
  }
  return { code: 'visual.omit' };
}
