// 只格式化展示文本。Intl 默认按 halfExpand 舍入，避免二进制乘法或 toFixed 的十进制边界误差。
const formats = new Map<number, Intl.NumberFormat>();

export function formatNumber(value: number, precision?: number): string {
  const digits = precision ?? (Number.isInteger(value) ? 0 : 2);
  let format = formats.get(digits);
  if (!format) {
    format = new Intl.NumberFormat('zh-CN', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formats.set(digits, format);
  }
  const text = format.format(value);
  return /^-0(?:\.0+)?$/.test(text) ? text.slice(1) : text;
}
