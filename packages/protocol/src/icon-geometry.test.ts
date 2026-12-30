// @vitest-environment node

import { expect, test } from 'vitest';
import { checkIconGeometry } from './icon-geometry';

const site = { path: '$.props', nodeId: 'symbol' };
const path = 'M2 2L8 8Z';

function expectField(props: Parameters<typeof checkIconGeometry>[0], field: string, message: string) {
  expect(() => checkIconGeometry(props, site)).toThrow(expect.objectContaining({
    diagnostic: { path: `$.props.${field}`, nodeId: site.nodeId, message: expect.stringContaining(message) },
  }));
}

test.each([
  'M2 2L8 8Z',
  'm.5-.5 h+2 v2.25 l-1 -1',
  'M1e1 2E+1 Q3 4 5 6 T8 9 C10 1 11 2 12 3 S1 2 3 4',
  'M2 3 A4 6 45 1 0 16 8z\n M4,6 a2 3 0 011 1z',
  'M0 0 10 10 20 0Z',
  'M0 000L1 2',
  'M8191 -8192h1 M0 0V1',
  'M8192 8192 L0 0 Z l-1-1',
])('接受 SVG 规范路径 %s 并保留字符串', d => {
  const props = Object.freeze({ d, viewBox: '-2.5, 0 24, 1e2', fill: 'currentColor' });
  expect(checkIconGeometry(props, site)).toBeUndefined();
  expect(props.d).toBe(d);
});

test.each([
  '',
  '  ',
  null,
  true,
  2,
  '<path d="M0 0L1 1" />',
  'https://example.org/geometry',
  'javascript:alert(1)',
  'M0 0L1 1</path>',
  'M0 0L1 1 --',
  'M0 0L1',
  'M00 L1 2',
  'M0 0L1 1Z 2',
  'M0 0L1 1 Z 2M2 2',
  'M0 0L1 1,',
  'L1 1',
  'M0 0',
  'M0 0Z',
  'M0 0M2 2',
  'M0 0 A2 3 0 2 0 1 1',
  'M0 0 A-1 2 0 0 0 9 9',
  'M0 0\u00a0L1 1',
])('拒绝无效路径 %j，并用固定消息诊断 d', d => {
  expectField({ d }, 'd', 'SVG 路径');
});

test.each([
  'M0 0L8193 0',
  'M0 0L-8193 0',
  'M0 0L1e309 0',
  'M0 0A8193 1 0 0 0 1 1',
  'M0 0A1 1 8193 0 0 1 1',
  'M-8192 0l8193 0',
  'M8192 0h1',
  'M0 -8192v-1',
  'M8192 0c1 0 0 0 0 0',
  'M-8192 0s-1 0 0 0',
  'M8192 0q1 0 0 0',
  'M8192 0a1 1 0 0 0 1 0',
  'M8192 0L0 0Z l1 0',
  'M8192 0L0 0Z m1 0 h-1',
])('拒绝路径超限数值 %s', d => {
  expectField({ d }, 'd', '8192');
});

test('限制路径长度和解析后的命令数，隐含重复命令也计数', () => {
  const short = `M0 0 L${'1 1 '.repeat(255)}`;
  const exactLength = short.padEnd(4096);
  expect(() => checkIconGeometry({ d: exactLength }, site)).not.toThrow();
  expectField({ d: exactLength + ' ' }, 'd', '4096');
  expectField({ d: short + '1 1' }, 'd', '256');
});

test.each([
  '0 0 24 24',
  '-8192, 8192 1, 8192',
  '+1.5\t.5\r\n1.e2 2.4e1',
])('接受合法视口 %s', viewBox => {
  expect(() => checkIconGeometry({ d: path, viewBox }, site)).not.toThrow();
});

test.each([
  null,
  ['0', '0', '24', '24'],
  '',
  '0 0 24',
  '0 0 24 24 0',
  ',0 0 24 24',
  '0 0 24 24,',
  '0,,0 24 24',
  '0\u00a00 24 24',
  '0 0 24px 24',
  '0 0 0x18 24',
  '0 0 NaN 24',
  '0 0 1e309 24',
  '0 0 0.99 24',
  '0 0 24 -1',
  '0 0 24 8193',
  '8193 0 24 24',
  '0 -8193 24 24',
  '0 0 24 24'.padEnd(129),
])('拒绝无效视口 %j', viewBox => {
  expectField({ d: path, viewBox }, 'viewBox', 'viewBox');
});

test('仅自绘图标可声明视口和填充', () => {
  expect(checkIconGeometry({}, site)).toBeUndefined();
  expectField({ viewBox: '0 0 24 24' }, 'viewBox', 'd');
  expectField({ fill: 'none' }, 'fill', 'd');
});
