// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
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
        ...envelope, version: 1, states: {}, source: 'return {};', outputs: [], bindings: [], targets: [],
        root: { id: 'root', type: 'Box', props: {}, children: [] },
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
const value = (label: string) => within(timing()).getByText(label, { exact: true }).nextElementSibling?.textContent;
const marker = () => timing().querySelector<HTMLElement>('.experiment-timing-marker');

afterEach(cleanup);

it('marks the measured first commit in proportion to the same elapsed time as the export', () => {
  const measured = record();
  render(<ExperimentInspector record={measured} readOnly />);
  expect(value('首段响应耗时')).toBe('—');

  expect(value('首个界面就绪')).toBe('250 ms');
  expect(value('生成耗时')).toBe('1,000 ms');
  expect(marker()?.style.insetInlineStart).toBe('25%');
  expect(marker()?.closest('[aria-hidden="true"]')).not.toBeNull();
  expect(JSON.parse(serializeSummary(measured))).toMatchObject({ firstCommitMs: 250, elapsedMs: 1000 });
});

it('preserves measured zero and does not draw a ratio with a zero denominator', () => {
  const { rerender } = render(<ExperimentInspector record={record({ steps: [opening, commit(0), completed(1000)] })} />);
  expect(value('首个界面就绪')).toBe('0 ms');
  expect(marker()?.style.insetInlineStart).toBe('0%');

  rerender(<ExperimentInspector record={record({ steps: [opening, commit(0), completed(0)], elapsedMs: 0 })} />);
  expect(value('首个界面就绪')).toBe('0 ms');
  expect(value('生成耗时')).toBe('0 ms');
  expect(marker()).toBeNull();
});

it('keeps missing, running, and truncated timing distinct from a measured comparison', () => {
  const { rerender } = render(<ExperimentInspector record={record({ phase: 'running', steps: [], elapsedMs: 0 })} />);
  expect(value('首个界面就绪')).toBe('等待界面');
  expect(value('生成耗时')).toBe('待记录');
  expect(marker()).toBeNull();

  rerender(<ExperimentInspector record={record({ phase: 'running', elapsedMs: 300, steps: [opening, commit(250)] })} />);
  expect(value('首个界面就绪')).toBe('250 ms');
  expect(value('生成耗时')).toBe('300 ms');
  expect(within(timing()).getByText('正在生成，耗时截至最近一条记录。')).toBeDefined();
  expect(marker()).toBeNull();

  rerender(<ExperimentInspector record={record({ truncated: true })} />);
  expect(value('生成耗时')).toBe('1,000 ms');
  expect(marker()).toBeNull();
});

it('keeps the first nonempty response chunk separate from a committed snapshot', () => {
  const delta = (atMs: number, delta: string): ExperimentStep => ({
    kind: 'stream', atMs, message: { ...envelope, type: 'model.delta', delta },
  });
  const { rerender } = render(<ExperimentInspector record={record({ mode: 'live' })} />);
  expect(value('首段响应耗时')).toBe('未收到');
  for (const atMs of [120, 0]) {
    rerender(<ExperimentInspector record={record({ mode: 'live', steps: [
      opening, delta(0, ''), delta(atMs, '@@'), commit(250), completed(1000),
    ] })} />);
    expect(value('首段响应耗时')).toBe(`${atMs} ms`);
    expect(value('首个界面就绪')).toBe('250 ms');
    expect(value('生成耗时')).toBe('1,000 ms');
  }
});
