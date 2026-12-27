import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { readModelConfig } from './config';

vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }));

it('reads optional positive integers and treats whitespace as absent', async () => {
  vi.mocked(readFile)
    .mockResolvedValueOnce('IUI_ENABLE_LIVE=1\nOPENAI_MAX_OUTPUT_TOKENS=8000\nOPENAI_TIMEOUT_MS=60000')
    .mockResolvedValueOnce('IUI_ENABLE_LIVE=1\nOPENAI_MAX_OUTPUT_TOKENS=\nOPENAI_TIMEOUT_MS="   "');
  expect(await readModelConfig()).toMatchObject({ maxOutputTokens: 8000, timeoutMs: 60000 });
  expect(await readModelConfig()).toMatchObject({ maxOutputTokens: undefined, timeoutMs: undefined });
});

it('resolves the project file independently of the client working directory', async () => {
  vi.mocked(readFile).mockResolvedValueOnce(
    'IUI_ENABLE_LIVE=1\r\nOPENAI_API_KEY=local-canary\r\nOPENAI_MODEL="model-a"\r\nVITE_OTHER=ignored',
  );
  expect(await readModelConfig()).toEqual({ enabled: true, apiKey: 'local-canary', model: 'model-a' });
  const [file] = vi.mocked(readFile).mock.calls[0];
  expect(fileURLToPath(file as URL)).toBe(resolve(import.meta.dirname, '../../../../.env'));
  vi.mocked(readFile).mockRejectedValueOnce(new Error('private filesystem error'));
  expect(await readModelConfig()).toEqual({ enabled: false });
});

const live = 'IUI_ENABLE_LIVE=1\nOPENAI_MODEL=model-a\nOPENAI_API_KEY=local-canary';
const repair = live + '\nIUI_ENABLE_MODEL_REPAIR=1';

it('keeps the optional repair configuration off unless both switches are enabled', async () => {
  vi.mocked(readFile)
    .mockResolvedValueOnce(live)
    .mockResolvedValueOnce(live + '\nIUI_ENABLE_MODEL_REPAIR=0\nIUI_REPAIR_MODEL=model-b')
    .mockResolvedValueOnce('IUI_ENABLE_LIVE=0\nIUI_ENABLE_MODEL_REPAIR=1');
  expect(await readModelConfig()).not.toHaveProperty('repair');
  expect(await readModelConfig()).not.toHaveProperty('repair');
  expect(await readModelConfig()).toEqual({ enabled: false });
});

it('reads separate repair budgets and inherits the main model when the repair model is blank', async () => {
  vi.mocked(readFile)
    .mockResolvedValueOnce(`${repair}\nIUI_REPAIR_MODEL="  "\nIUI_REPAIR_TIMEOUT_MS="  "`)
    .mockResolvedValueOnce(`${repair}\nIUI_REPAIR_MODEL=model-b\nIUI_REPAIR_TIMEOUT_MS=9000\nIUI_REPAIR_MAX_OUTPUT_TOKENS=512\nIUI_REPAIR_MAX_TARGETS=2`);
  expect(await readModelConfig()).toMatchObject({
    enabled: true, model: 'model-a', timeoutMs: undefined, maxOutputTokens: undefined,
    repair: { model: 'model-a', timeoutMs: undefined, maxOutputTokens: undefined, maxTargets: 3 },
  });
  expect(await readModelConfig()).toMatchObject({
    enabled: true, model: 'model-a', repair: { model: 'model-b', timeoutMs: 9000, maxOutputTokens: 512, maxTargets: 2 },
  });
});

it.each([
  ['', undefined, undefined],
  ['IUI_REPAIR_TIMEOUT_MS=\nIUI_REPAIR_MAX_OUTPUT_TOKENS=', undefined, undefined],
  ['IUI_REPAIR_TIMEOUT_MS=800', 800, undefined],
  ['IUI_REPAIR_MAX_OUTPUT_TOKENS=700', undefined, 700],
] as const)('keeps optional repair limits independent of generation limits: %s', async (options, timeoutMs, maxOutputTokens) => {
  vi.mocked(readFile).mockResolvedValueOnce(`${repair}\nOPENAI_TIMEOUT_MS=60000\nOPENAI_MAX_OUTPUT_TOKENS=1024\n${options}`);
  expect(await readModelConfig()).toMatchObject({ repair: { timeoutMs, maxOutputTokens, maxTargets: 3 } });
});

it.each([['', 1], ['1', 1], ['2', 2], ['3', 3], ['4', 4], ['1000000', 1000000]] as const)('loads the independent request cap %s', async (value, maxRequests) => {
  vi.mocked(readFile).mockResolvedValueOnce(`${repair}\nIUI_REPAIR_MAX_REQUESTS=${value}\nIUI_REPAIR_MAX_TARGETS=2`);
  expect(await readModelConfig()).toMatchObject({ repair: { maxTargets: 2, maxRequests } });
});

it.each([
  'IUI_REPAIR_MAX_REQUESTS=0', 'IUI_REPAIR_MAX_REQUESTS=bad', 'IUI_REPAIR_MAX_REQUESTS=2.5',
  'IUI_REPAIR_MODEL="bad model"', 'IUI_REPAIR_TIMEOUT_MS=2147483648', 'IUI_REPAIR_TIMEOUT_MS=0',
  'IUI_REPAIR_MAX_OUTPUT_TOKENS=48e1', 'IUI_REPAIR_MAX_OUTPUT_TOKENS=0', 'IUI_REPAIR_MAX_TARGETS=4',
  'IUI_REPAIR_MAX_TARGETS=-1', 'IUI_REPAIR_MAX_TARGETS=1.5',
])('only disables repair for invalid %s', async option => {
  vi.mocked(readFile).mockResolvedValueOnce(`${repair}\n${option}\nOPENAI_TIMEOUT_MS=60000\nOPENAI_MAX_OUTPUT_TOKENS=1024`);
  const result = await readModelConfig();
  expect(result).toMatchObject({ enabled: true, model: 'model-a', timeoutMs: 60_000, maxOutputTokens: 1024 });
  expect(result).not.toHaveProperty('repair');
});
