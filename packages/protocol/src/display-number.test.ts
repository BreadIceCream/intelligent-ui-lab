import { expect, it } from 'vitest';
import { formatNumber } from './display-number';

it.each<[number, number | undefined, string]>([
  [1.005, undefined, '1.01'],
  [-1.005, 2, '-1.01'],
  [2.5555, 3, '2.556'],
  [2.5555, 1, '2.6'],
  [0.015, 2, '0.02'],
  [-0.0001, 2, '0.00'],
  [0.0000005, 6, '0.000001'],
  [-Number.MIN_VALUE, 6, '0.000000'],
  [18.479999999999997, 2, '18.48'],
  [999.995, 2, '1,000.00'],
  [1000, undefined, '1,000'],
  [1000, 2, '1,000.00'],
  [1e21, 0, '1,000,000,000,000,000,000,000'],
])('将 %s 按精度 %s 格式化为 %s', (value, precision, expected) => {
  expect(formatNumber(value, precision)).toBe(expected);
});

it('拒绝非有限读数与超出范围或包含小数的精度', () => {
  expect(() => formatNumber(Infinity, 2)).toThrow(TypeError);
  expect(() => formatNumber(NaN)).toThrow(TypeError);
  for (const precision of [-1, 7, 2.5, Infinity]) {
    expect(() => formatNumber(1, precision)).toThrow(RangeError);
  }
});
