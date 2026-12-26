import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

// Resolve from this server module, even when Vite starts inside apps/client.
const projectFile = new URL('../../../../.env', import.meta.url);

export type ModelConfig =
  | { enabled: false; reason?: 'invalidLimit' | 'invalidTimeout' }
  | { enabled: true; model: string; apiKey: string; maxOutputTokens?: number; timeoutMs?: number };

function optionalPositiveInteger(raw: string | undefined, max = Number.MAX_SAFE_INTEGER) {
  const value = raw?.trim();
  if (!value) return undefined;
  const number = Number(value);
  return /^\d+$/u.test(value) && Number.isSafeInteger(number) && number > 0 && number <= max ? number : null;
}

export async function readModelConfig(file: URL = projectFile): Promise<ModelConfig> {
  try {
    const values = parseEnv(await readFile(file, 'utf8'));
    if (values.IUI_ENABLE_LIVE !== '1') return { enabled: false };
    const maxOutputTokens = optionalPositiveInteger(values.OPENAI_MAX_OUTPUT_TOKENS);
    if (maxOutputTokens === null) return { enabled: false, reason: 'invalidLimit' };
    // Larger delays overflow Node's signed 32-bit timers.
    const timeoutMs = optionalPositiveInteger(values.OPENAI_TIMEOUT_MS, 2_147_483_647);
    if (timeoutMs === null) return { enabled: false, reason: 'invalidTimeout' };
    return {
      enabled: true,
      apiKey: values.OPENAI_API_KEY?.trim() ?? '',
      model: values.OPENAI_MODEL?.trim() ?? '',
      maxOutputTokens,
      timeoutMs,
    };
  } catch {
    // Missing or unreadable local settings must never enable a paid request.
    return { enabled: false };
  }
}
