// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Icon, IconGlyph } from './content';

afterEach(cleanup);

const pathData = 'M4 12C4 7 8 4 12 4S20 7 20 12 16 20 12 20 4 17 4 12ZM9 12A3 3 0 1 0 15 12A3 3 0 1 0 9 12Z';

it('用一个以主题颜色描边的 SVG 路径呈现多段曲线，沿用图标的名称和尺寸', () => {
  const { container } = render(<Icon d={pathData} label="评估范围" size="lg" color="info" tile />);
  const icon = screen.getByRole('img', { name: '评估范围' });
  expect(icon.getAttribute('data-size')).toBe('lg');
  expect(icon.getAttribute('data-color')).toBe('info');
  expect(icon.getAttribute('data-tile')).toBe('true');
  expect(screen.getAllByRole('img')).toEqual([icon]);
  expect(container.querySelector('[tabindex], [href], [src]')).toBeNull();

  const svg = icon.querySelector('svg')!;
  const path = svg.querySelector('path')!;
  expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('focusable')).toBe('false');
  expect(svg.children).toHaveLength(1);
  expect(path.getAttribute('d')).toBe(pathData);
  expect(path.getAttribute('fill')).toBe('none');
  expect(path.getAttribute('fill-rule')).toBe('evenodd');
  expect(path.getAttribute('stroke')).toBe('currentColor');
  expect(path.getAttribute('stroke-width')).toBe('1.75');
  expect(path.getAttribute('stroke-linecap')).toBe('round');
  expect(path.getAttribute('stroke-linejoin')).toBe('round');
});

it('填充图案保留自定义坐标系，显式线宽启用描边', () => {
  const { rerender } = render(<Icon d={pathData} label="评估范围" viewBox="0 0 32 28" fill="currentColor" />);
  const icon = screen.getByRole('img', { name: '评估范围' });
  const svg = icon.querySelector('svg')!;
  const path = svg.querySelector('path')!;
  expect(svg.getAttribute('viewBox')).toBe('0 0 32 28');
  expect(path.getAttribute('fill')).toBe('currentColor');
  expect(path.getAttribute('stroke')).toBe('none');

  rerender(<Icon d={pathData} label="评估范围" viewBox="0 0 32 28" fill="currentColor" strokeWidth={2.5} />);
  expect(path.getAttribute('fill')).toBe('currentColor');
  expect(path.getAttribute('stroke')).toBe('currentColor');
  expect(path.getAttribute('stroke-width')).toBe('2.5');
});

it('预置图标接收线宽覆盖，按钮图案沿用预置默认值', () => {
  render(
    <>
      <Icon name="check" label="检测通过" strokeWidth={3} />
      <Icon name="check" label="初审通过" />
      <button type="button"><IconGlyph name="check" />确认</button>
    </>,
  );
  const customWidth = screen.getByRole('img', { name: '检测通过' }).querySelector('svg');
  const defaultWidth = screen.getByRole('img', { name: '初审通过' }).querySelector('svg');
  const button = screen.getByRole('button', { name: '确认' });
  expect(customWidth?.getAttribute('stroke-width')).toBe('3');
  expect(defaultWidth?.getAttribute('stroke-width')).toBe('1.75');
  expect(button.querySelector('svg')?.getAttribute('stroke-width')).toBe('1.75');
  expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});
