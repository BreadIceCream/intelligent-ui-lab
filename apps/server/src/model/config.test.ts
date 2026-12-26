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
