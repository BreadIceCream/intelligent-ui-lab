import { formatNumber } from './format-number';

export type DisplayNumber = {
  value: number;
  precision?: number;
  unit?: string;
  prefix?: string;
};

// JSON 由原生解析器验证。只替换未加引号的数值词元，不重排字段、解码字符串或改写长整数。
const jsonToken = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gu;
const decimal = /(?<![\w./+-])-?\d+\.\d+(?:[eE][+-]?\d+)?(?![\d_./])/gu;

function presented(value: number, readings: readonly DisplayNumber[]) {
  const choices = new Set(readings.map(item => formatNumber(value, item.precision)));
  if (choices.size === 1) return choices.values().next().value;
  if (choices.size > 1) return;

  // 没有明确的显示精度时，仅收敛距离两位小数几个浮点间隔的尾差。
  const rounded = formatNumber(value);
  const difference = Math.abs(value - Number(rounded.replaceAll(',', '')));
  if (difference > 0 && difference <= Math.abs(value) * Number.EPSILON * 4) return rounded;
}

export function formatBusinessCopy(text: string, readings: readonly DisplayNumber[], inputs: readonly (string | number)[]) {
  if (!text || inputs.includes(text)) return text;
  const byValue = new Map<number, DisplayNumber[]>();
  for (const reading of readings) {
    const group = byValue.get(reading.value);
    if (group) group.push(reading);
    else byValue.set(reading.value, [reading]);
  }
  const exact = new Set(inputs.filter(input => typeof input === 'number'));
  const isData = /^\s*(?:\[|\{)/u.test(text);
  if (isData) {
    try { JSON.parse(text); } catch { return text; }
  }

  // 用户文本可被拼入普通报告的一段，不能仅凭数字相同就改变这段原话。
  const protectedText = isData ? [] : inputs.filter((input): input is string => typeof input === 'string' && input.includes('.'));
  function replace(token: string, index: number) {
    if (token.startsWith('"')) return token;
    const value = Number(token);
    if (!Number.isFinite(value) || Number.isInteger(value) || exact.has(value) || String(value) !== token) return token;
    const candidates = byValue.get(value) ?? [];
    if (isData) return presented(value, candidates)?.replaceAll(',', '') ?? token;

    const left = text.slice(0, index);
    const right = text.slice(index + token.length);
    if (/(?:\/\/|[?&])\S*$/u.test(left)) return token;
    const matched = candidates.filter(({ prefix, unit }) =>
      (prefix && left.trimEnd().endsWith(prefix)) || (unit && right.trimStart().startsWith(unit)));
    // 无单位的单独数值或“标签：值”也可以沿用已知读数。其余片段需要对应的单位或前缀。
    const labeled = /[:：]\s*$/u.test(left) && /^(?:\s*(?:[；;,，。\n]|$))/u.test(right);
    if (!matched.length && !(labeled && candidates.length) && (left.trim() || right.trim())) return token;
    for (const input of protectedText) {
      const start = text.lastIndexOf(input, index);
      if (start >= 0 && start + input.length >= index + token.length &&
          (start === 0 || !/[\p{L}\p{N}]/u.test(text[start - 1]))) return token;
    }
    return presented(value, matched.length ? matched : candidates) ?? token;
  }

  return text.replace(isData ? jsonToken : decimal, replace);
}
