// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExperimentInspector } from './ExperimentInspector';
import { serializeSummary } from './journal';
import { experimentFormat, type ExperimentRecord, type ExperimentStep } from './types';

const envelope = { schemaVersion: 1, answerId: 'measured-timing' } as const;
const opening: ExperimentStep = { kind: 'stream', atMs: 0, message: { ...envelope, type: 'answer.start' } };
const completed = (atMs: number): ExperimentStep => ({ kind: 'stream', atMs, message: { ...envelope, type: 'answer.complete' } });

function commit(atMs: number): ExperimentStep {
  return {
    kind: 'stream', atMs,
    message: {
      ...envelope,
      type: 'program.snapshot',
      program: {
        ...envelope, schemaVersion: 2, version: 1, states: {}, outputs: [], bindings: [], collections: {}, regions: [],
        source: 'return { $ui: { id: "root", type: "Box", props: {}, children: [] } };',
        sites: [{ id: 'root', type: 'Box', fields: [] }],
      },
    },
    result: {
      status: 'committed', durationMs: 0, stateRevision: 1, eventCount: 0,
      changes: {}, removed: [], visualRecoveryCount: 0, visualRecoveries: [],
    },
  };
}

function record(overrides: Partial<ExperimentRecord> = {}): ExperimentRecord {
  return {
    format: experimentFormat, answerId: envelope.answerId, mode: 'mock', protocol: 'cfg',
    phase: 'complete', elapsedMs: 1000, truncated: false,
    steps: [opening, commit(250), completed(1000)],
    ...overrides,
  };
}

const timing = () => screen.getByRole('region', { name: '生成时间' });
const value = (label: string) => within(timing()).getByText(label, { exact: true }).closest('dt')?.nextElementSibling?.textContent;
function readinessHint() {
  const button = within(timing()).getByRole('button', { name: '说明：界面就绪' });
  fireEvent.focus(button);
  const detail = within(timing()).getByRole('tooltip').textContent;
  fireEvent.blur(button);
  return detail;
}

afterEach(cleanup);

it('就绪时间与导出一致，仅在说明中显示已用时间比例', () => {
  const measured = record();
  render(<ExperimentInspector record={measured} readOnly />);
  expect(value('首段响应')).toBe('—');

  expect(value('界面就绪')).toBe('250 ms');
  expect(value('总耗时')).toBe('1,000 ms');
  expect(value('修复耗时')).toBe('—');
  expect(value('额外等待')).toBe('—');
  expect(timing().querySelector('.experiment-timing-track')).toBeNull();
  expect(timing().textContent).not.toContain('25%');
  expect(readinessHint()).toContain('25%');
  expect(JSON.parse(serializeSummary(measured))).toMatchObject({ firstCommitMs: 250, elapsedMs: 1000 });
});

it('preserves measured zero and does not draw a ratio with a zero denominator', () => {
  const { rerender } = render(<ExperimentInspector record={record({ steps: [opening, commit(0), completed(1000)] })} />);
  expect(value('界面就绪')).toBe('0 ms');
  expect(readinessHint()).toContain('0%');

  rerender(<ExperimentInspector record={record({ steps: [opening, commit(0), completed(0)], elapsedMs: 0 })} />);
  expect(value('界面就绪')).toBe('0 ms');
  expect(value('总耗时')).toBe('0 ms');
  expect(readinessHint()).not.toContain('%');
});

it('keeps missing, running, and truncated timing distinct from a measured comparison', () => {
  const { rerender } = render(<ExperimentInspector record={record({ phase: 'running', steps: [], elapsedMs: 0 })} />);
  expect(value('界面就绪')).toBe('等待界面');
  expect(value('总耗时')).toBe('待记录');
  expect(readinessHint()).not.toContain('%');

  rerender(<ExperimentInspector record={record({ phase: 'running', elapsedMs: 300, steps: [opening, commit(250)] })} />);
  expect(value('界面就绪')).toBe('250 ms');
  expect(value('总耗时')).toBe('300 ms');
  expect(within(timing()).getByText('正在生成，耗时截至最近一条记录。')).toBeDefined();
  expect(readinessHint()).not.toContain('%');

  rerender(<ExperimentInspector record={record({ truncated: true })} />);
  expect(value('总耗时')).toBe('1,000 ms');
  expect(readinessHint()).not.toContain('%');
});

it('keeps the first nonempty response chunk separate from a committed snapshot', () => {
  const delta = (atMs: number, delta: string): ExperimentStep => ({
    kind: 'stream', atMs, message: { ...envelope, type: 'model.delta', delta },
  });
  const { rerender } = render(<ExperimentInspector record={record({ mode: 'live' })} />);
  expect(value('首段响应')).toBe('未收到');
  for (const atMs of [120, 0]) {
    rerender(<ExperimentInspector record={record({ mode: 'live', steps: [
      opening, delta(0, ''), delta(atMs, '@@'), commit(250), completed(1000),
    ] })} />);
    expect(value('首段响应')).toBe(`${atMs} ms`);
    expect(value('界面就绪')).toBe('250 ms');
    expect(value('总耗时')).toBe('1,000 ms');
  }
});

it('两批未生效修复照计请求耗时，额外等待只读实测字段', () => {
  const repair = (atMs: number, status: 'pending' | 'failed' | 'rejected', elapsedMs: number): ExperimentStep => ({
    kind: 'stream', atMs, message: { ...envelope, type: 'repair.status', status, count: 1, elapsedMs },
  });
  const steps = [opening, commit(100), repair(200, 'pending', 0), repair(450, 'failed', 250),
    repair(500, 'pending', 0), repair(800, 'rejected', 300)];
  const measured = record({ mode: 'live', steps: [...steps, {
    kind: 'stream', atMs: 1000, message: { ...envelope, type: 'answer.complete', repairWaitMs: 0 },
  }] });
  const { rerender } = render(<ExperimentInspector record={measured} readOnly />);
  expect(value('修复耗时')).toBe('550 ms');
  expect(value('额外等待')).toBe('0 ms');
  expect(value('总耗时')).toBe('1,000 ms');
  expect(JSON.parse(serializeSummary(measured))).toMatchObject({ repairElapsedMs: 550, repairWaitMs: 0, elapsedMs: 1000 });
  rerender(<ExperimentInspector record={record({ mode: 'live', steps: [...steps, completed(1000)] })} readOnly />);
  expect(value('修复耗时')).toBe('550 ms');
  expect(value('额外等待')).toBe('—');
  rerender(<ExperimentInspector record={record({ mode: 'live', phase: 'interrupted', steps: [...steps, repair(900, 'pending', 0)] })} />);
  expect(value('修复耗时')).toBe('—');
});

it('计量提示支持悬停、焦点、点按与 Escape，不将 Escape 递给检查器', async () => {
  render(<ExperimentInspector record={record()} />);
  const trigger = screen.getByRole('button', { name: '说明：额外等待' });
  fireEvent.pointerOver(trigger, { pointerType: 'mouse' });
  expect(screen.getByRole('tooltip').textContent).toContain('主生成结束后');
  fireEvent.pointerOut(trigger, { pointerType: 'mouse' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.focus(trigger);
  expect(screen.getByRole('tooltip')).toBeDefined();
  const ancestor = vi.fn();
  document.addEventListener('keydown', ancestor);
  try {
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(ancestor).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('keydown', ancestor);
  }
  fireEvent.click(trigger);
  expect(screen.getByRole('tooltip')).toBeDefined();
  fireEvent.pointerDown(screen.getByRole('heading', { name: '运行记录' }));
  expect(screen.queryByRole('tooltip')).toBeNull();
});
