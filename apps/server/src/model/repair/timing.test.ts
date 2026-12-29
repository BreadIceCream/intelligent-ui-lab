import { expect, it } from 'vitest';
import { RepairTiming } from './coordinator';

it('主流还未结束或未调用修复时不估算等待时间', () => {
  const idle = new RepairTiming();
  idle.endMain(100);
  expect(idle.waitMs).toBeUndefined();
  const interrupted = new RepairTiming();
  expect(interrupted.receipt(10, 30)).toBe(20);
  expect(interrupted.waitMs).toBeUndefined();
});

it('完全并行的修复有请求耗时，等待明确为零', () => {
  const clock = new RepairTiming();
  expect(clock.receipt(3, 88)).toBe(85);
  clock.endMain(100);
  expect(clock.waitMs).toBe(0);
});

it('只累计收尾后仍在请求的区间，排除两次网络调用之间的等待', () => {
  const clock = new RepairTiming();
  clock.receipt(10, 50);
  clock.endMain(100);
  expect(clock.receipt(60, 123)).toBe(63);
  expect(clock.waitMs).toBe(23);
  expect(clock.receipt(143, 228)).toBe(85);
  expect(clock.waitMs).toBe(108);
});
