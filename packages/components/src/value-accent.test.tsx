// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Value } from './index';

afterEach(cleanup);

it('强调数值使用主题令牌并保留精度和单位', () => {
  const styles = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'styles.css'), 'utf8');
  const { container } = render(
    <>
      <style>{styles}</style>
      <Value value={7} precision={1} unit="天" size="lg" emphasis tone="accent" />
    </>,
  );
  const reading = container.querySelector('.iui-value')!;
  expect(getComputedStyle(reading).color).toBe('var(--iui-accent)');
  expect(reading.textContent).toBe('7.0 天');
});
