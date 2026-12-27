type Decimal = { mantissa: bigint; exponent: number };

function asDecimal(value: number): Decimal {
  const [coefficient, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  return { mantissa: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function aligns(value: bigint, minimum: bigint, step: bigint): boolean {
  const remainder = (value - minimum) % step;
  const distance = remainder < step - remainder ? remainder : step - remainder;
  const magnitude = [absolute(value), absolute(minimum), step].reduce((largest, item) => item > largest ? item : largest);
  // 容许数个浮点舍入单位，同时把误差限制在步长的百万分之一内。
  return distance * (1n << 49n) <= magnitude && distance * 1_000_000n <= step;
}

// 根据操作前的范围和端点推导，不能用候选输入将整数滑轨切换成任意步长。
export function effectiveSliderStep(min: number, max: number, value: number | readonly number[], step?: number) {
  if (step !== undefined) return step;
  const endpoints = typeof value === 'number' ? [value] : value;
  return Number.isInteger(min) && Number.isInteger(max) && endpoints.every(Number.isInteger) ? 1 : undefined;
}

export function sliderStepAlignment(min: number, max: number, value: number, step: number) {
  if (![min, max, value, step].every(Number.isFinite) || min >= max || step <= 0) {
    return { max: false, value: false };
  }
  const decimals = [min, max, value, step].map(asDecimal);
  const commonExponent = Math.min(...decimals.map((decimal) => decimal.exponent));
  // 在十进制定点域计算，避免极小步长和跨零范围在浮点除法中溢出或丢失余数。
  const [minimum, maximum, current, interval] = decimals.map(({ mantissa, exponent }) =>
    mantissa * 10n ** BigInt(exponent - commonExponent),
  );
  return { max: aligns(maximum, minimum, interval), value: value >= min && value <= max && aligns(current, minimum, interval) };
}
