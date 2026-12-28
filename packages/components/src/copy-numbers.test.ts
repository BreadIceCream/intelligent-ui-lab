import { describe, expect, it } from 'vitest';
import { formatBusinessCopy } from './copy-numbers';

describe('业务结果复制', () => {
  it('复用默认舍入与显式精度，保留 JSON 类型、缩进、键和字符串转义', () => {
    const raw = String.raw`{
  "1.005": [1.005, 1234.56789, 0.3333333333333333, -0.0001],
  "a": {"note": "cache \"1.005\" \\n", "code": "001.005", "id": 9007199254740993}
}`;
    const readings = [
      { value: 1.005 }, { value: 1234.56789, precision: 3 },
      { value: 1 / 3, precision: 4 }, { value: -0.0001 },
    ];
    const result = formatBusinessCopy(raw, readings, []);
    expect(result).toBe(raw.replace('[1.005, 1234.56789, 0.3333333333333333, -0.0001]', '[1.01, 1234.568, 0.3333, 0.00]'));
    expect(JSON.parse(result)['1.005']).toEqual([1.01, 1234.568, 0.3333, 0]);
  });

  it('显示金额和百分比按原单位处理，不把比例或精确输入换算成另一数值', () => {
    const readings = [{ value: 61.596, precision: 2, unit: '%' }, { value: 1234.567, prefix: '$' }];
    expect(formatBusinessCopy('进度 61.596% · 费用 $1234.567', readings, []))
      .toBe('进度 61.60% · 费用 $1,234.57');
    expect(formatBusinessCopy('[0.61596, 61.596, 1234.567]', readings, [1234.567]))
      .toBe('[0.61596, 61.60, 1234.567]');
  });

  it('未声明的数值仅消除浮点尾差，保留微小量、整数、编号、高精度和重复键', () => {
    const raw = '{"result":0.30000000000000004,"v":[1e-13,42,0.123456789,15.0],"v":1.234567890123456789}';
    expect(formatBusinessCopy(raw, [], [])).toBe(raw.replace('0.30000000000000004', '0.30'));
    expect(formatBusinessCopy('[1.234567890123456789]', [{ value: 1.2345678901234567 }], []))
      .toBe('[1.234567890123456789]');
    expect(formatBusinessCopy('[1.23456]', [{ value: 1.23456, precision: 0 }, { value: 1.23456, precision: 3 }], []))
      .toBe('[1.23456]');
  });

  it('不处理网址、版本、代码、原始录入、日期、非完整 JSON 和普通文本片段', () => {
    const readings = [{ value: 1.005, prefix: '$' }];
    for (const s of ['https://example.org/path?v=1.005', 'v1.005', 'v2.1.005', 'a_1.005', '2026-12-28',
      'const n = 1.005;', '编号 AB-1.005', '原话“费用 $1.005”', '{"n": 1.005', '1.005.4']) {
      expect(formatBusinessCopy(s, readings, ['费用 $1.005'])).toBe(s);
    }
    const input = '{"fee":1.005}';
    expect(formatBusinessCopy(input, readings, [input])).toBe(input);
  });
});

it('优先匹配单位，保留没有唯一精度的数字和业务文字外的原始内容', () => {
  const list = [{ value: 2.5555, unit: 'kg', precision: 3 }, { value: 2.5555, unit: '米', precision: 1 }];
  expect(formatBusinessCopy('重量 2.5555kg，长度 2.5555 米', list, [])).toBe('重量 2.556kg，长度 2.6 米');
  expect(formatBusinessCopy('{"n":2.5555}', list, [])).toBe('{"n":2.5555}');
  expect(formatBusinessCopy('温度：2.5555°C', list, [])).toBe('温度：2.5555°C');
  const rate = [{ value: 0.3333333333333333, precision: 6 }];
  expect(formatBusinessCopy('比例：0.3333333333333333', rate, [])).toBe('比例：0.333333');
  expect(formatBusinessCopy('粘贴 https://example.test/v?rate=0.3333333333333333', rate, []))
    .toBe('粘贴 https://example.test/v?rate=0.3333333333333333');
});
