/** 生成读数和报告共用的十进制文本，可在 QuickJS 中运行。 */
export function formatNumber(value: number, precision?: number): string {
  if (!Number.isFinite(value)) throw new TypeError('读数必须是有限数值');
  const digits = precision === undefined ? (Number.isInteger(value) ? 0 : 2) : precision;
  if (!Number.isInteger(digits) || digits < 0 || digits > 6) throw new RangeError('读数精度必须是 0 到 6 的整数');

  // 在最短十进制表示上舍入，避免乘法或 toFixed 的二进制中点偏差。
  const [mantissa, exponent = '0'] = Math.abs(value).toString().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const coefficient = whole + fraction;
  const cutoff = whole.length + Number(exponent) + digits;
  const kept = cutoff > 0 ? coefficient.slice(0, cutoff).padEnd(cutoff, '0') : '0';
  const rounded = cutoff >= 0 && coefficient.charAt(cutoff) >= '5' ? (BigInt(kept) + 1n).toString() : kept;
  const padded = rounded.padStart(digits + 1, '0');
  const decimalPoint = padded.length - digits;
  const integer = padded.slice(0, decimalPoint).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  const sign = value < 0 && /[1-9]/.test(rounded) ? '-' : '';
  return sign + integer + (digits ? '.' + padded.slice(decimalPoint) : '');
}

// 同一函数也会作为受信引导代码安装在 QuickJS 内。函数体须保持自包含。
export const formatNumberSource = formatNumber.toString();
