import type { ProgramSnapshot } from './types';
import { validateProgram } from './validate-program';

export const replayScenarios = ['temperature', 'input', 'repair', 'interrupt'] as const;
export const replayModes = ['unit', 'character', 'random', 'byte'] as const;
export const modelScenarios = ['temperature', 'cart', 'prose', 'refusal', 'interrupt', 'invalid'] as const;
export const maxModelSourceBytes = 64 * 1024;
const sourceEncoder = new TextEncoder();

export const modelProtocols = ['cfg', 'legacy', 'json'] as const;
export type ModelProtocol = typeof modelProtocols[number];
export type ModelRequest = { answerId: string; question: string; protocol: ModelProtocol } & (
  | { mode: 'mock'; scenario: typeof modelScenarios[number] }
  | { mode: 'live' }
);

export type ReplayRequest = {
  answerId: string;
  scenario: typeof replayScenarios[number];
  mode: typeof replayModes[number];
};

export type StreamMessage = { schemaVersion: 1; answerId: string } & (
  | { type: 'answer.start' }
  | { type: 'model.delta'; delta: string }
  | { type: 'program.snapshot'; program: ProgramSnapshot }
  | { type: 'diagnostic'; stage: string; line: number; message: string; column?: number; recoverable?: boolean }
  | { type: 'answer.paused' }
  | { type: 'answer.complete' }
  | { type: 'answer.error'; message: string; partial?: boolean }
);

export function isAnswerId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);
}

// The wire format is JSON. Only consume own data properties, never accessors.
function record(input: unknown): input is Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const prototype = Object.getPrototypeOf(input);
  return (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(input).every(key => {
      const d = Object.getOwnPropertyDescriptor(input, key);
      return typeof key === 'string' && !!d?.enumerable && Object.hasOwn(d, 'value');
    });
}

function exact(input: Record<string, unknown>, ...keys: string[]) {
  return Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input, key));
}

function member<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && list.some(choice => choice === value);
}

export function parseReplayRequest(input: unknown): ReplayRequest | null {
  if (!record(input) || !exact(input, 'answerId', 'scenario', 'mode')) return null;
  const { answerId, scenario, mode } = input;
  if (!isAnswerId(answerId) || !member(replayScenarios, scenario) || !member(replayModes, mode)) return null;
  return { answerId, scenario, mode };
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !!value.trim();
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseModelRequest(input: unknown): ModelRequest | null {
  if (!record(input)) return null;
  const { answerId, question, mode, scenario, protocol } = input;
  if (!isAnswerId(answerId) || !text(question, 500) || !member(modelProtocols, protocol)) return null;
  const keys = ['answerId', 'question', 'mode', 'protocol'];
  const base = { answerId, question: question.trim(), protocol };
  if (mode === 'live' && exact(input, ...keys)) return { ...base, mode };
  if (mode === 'mock' && member(modelScenarios, scenario) &&
      exact(input, ...keys, 'scenario')) return { ...base, mode, scenario };
  return null;
}

export function parseStreamMessage(input: unknown, answerId: string): StreamMessage | null {
  if (!record(input) || !isAnswerId(answerId) || input.schemaVersion !== 1 || input.answerId !== answerId) return null;
  const base = { schemaVersion: 1, answerId } as const;
  const fields = (...rest: string[]) => exact(input, 'schemaVersion', 'answerId', 'type', ...rest);
  const { type } = input;
  switch (type) {
    case 'answer.start':
    case 'answer.paused':
    case 'answer.complete':
      return fields() ? { ...base, type } : null;
    case 'model.delta': {
      const { delta } = input;
      return fields('delta') && typeof delta === 'string' && delta.length > 0 &&
        delta.length <= maxModelSourceBytes && sourceEncoder.encode(delta).byteLength <= maxModelSourceBytes
        ? { ...base, type, delta } : null;
    }
    case 'program.snapshot': {
      if (!fields('program')) return null;
      const result = validateProgram(input.program);
      return result.ok && result.program.answerId === answerId ? { ...base, type, program: result.program } : null;
    }
    case 'diagnostic': {
      const { stage, line, message, column, recoverable } = input;
      const location = positiveInteger(column) ? { column } : {};
      const recovery = typeof recoverable === 'boolean' ? { recoverable } : {};
      return fields('stage', 'line', 'message', ...Object.keys(location), ...Object.keys(recovery)) &&
        text(stage, 64) && text(message, 1024) && positiveInteger(line)
        ? { ...base, type, stage, line, message, ...location, ...recovery } : null;
    }
    case 'answer.error': {
      const { message, partial } = input;
      const completion = typeof partial === 'boolean' ? { partial } : {};
      return fields('message', ...Object.keys(completion)) && text(message, 1024)
        ? { ...base, type, message, ...completion } : null;
    }
    default:
      return null;
  }
}
