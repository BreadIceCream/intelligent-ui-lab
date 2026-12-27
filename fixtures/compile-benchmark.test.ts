import { expect, it } from 'vitest';
import { compileSource } from '../packages/compiler/src';
import { temperatureParts } from './source';

it('measures warmed compilation of 5 KB', () => {
  const source = temperatureParts.join('') + '\n' + '编译测量段落。'.repeat(230);
  const run = () => compileSource(source, 'benchmark', 'legacy');
  for (let i = 0; i < 20; i++) run();
  const samples: number[] = [];
  let failures = 0;
  for (let i = 0; i < 120; i++) {
    const start = performance.now();
    try {
      run();
      samples.push(performance.now() - start);
    } catch {
      failures++;
    }
  }
  samples.sort((a, b) => a - b);
  const percentile = (p: number) => samples[Math.ceil(samples.length * p) - 1];
  console.log({ bytes: Buffer.byteLength(source), count: samples.length, failures,
    p50ms: percentile(0.5), p95ms: percentile(0.95) });
  expect(failures).toBe(0);
  expect(samples.length).toBeGreaterThanOrEqual(100);
});
