import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

// Resolve from this server module, even when Vite starts inside apps/client.
const projectFile = new URL('../../../../.env', import.meta.url);

export const maxRepairTargets = 3;

const maxTimerMs = 2_147_483_647;

export type RepairConfig = {
  model: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  maxTargets: number;
  maxRequests?: number;
};

export type ModelConfig =
  | { enabled: false; reason?: 'invalidLimit' | 'invalidTimeout' }
  | { enabled: true; model: string; apiKey: string; maxOutputTokens?: number; timeoutMs?: number; repair?: RepairConfig };

function optionalPositiveInteger(raw: string | undefined, max = Number.MAX_SAFE_INTEGER) {
  const value = raw?.trim();
  if (!value) return undefined;
  const number = Number(value);
  return /^\d+$/u.test(value) && Number.isSafeInteger(number) && number > 0 && number <= max ? number : null;
}

function readRepairConfig(values: NodeJS.Dict<string>, mainModel: string): RepairConfig | undefined {
  if (values.IUI_ENABLE_MODEL_REPAIR !== '1') return;
  const model = values.IUI_REPAIR_MODEL?.trim() || mainModel;
  const timeoutMs = optionalPositiveInteger(values.IUI_REPAIR_TIMEOUT_MS, maxTimerMs);
  const maxOutputTokens = optionalPositiveInteger(values.IUI_REPAIR_MAX_OUTPUT_TOKENS);
  const maxTargets = optionalPositiveInteger(values.IUI_REPAIR_MAX_TARGETS, maxRepairTargets);
  const maxRequests = optionalPositiveInteger(values.IUI_REPAIR_MAX_REQUESTS);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(model) || timeoutMs === null
      || maxOutputTokens === null || maxTargets === null || maxRequests === null) return;
  return { model, timeoutMs, maxOutputTokens, maxTargets: maxTargets ?? maxRepairTargets, maxRequests: maxRequests ?? 1 };
}

export async function readModelConfig(file: URL = projectFile): Promise<ModelConfig> {
  try {
    const values = parseEnv(await readFile(file, 'utf8'));
    if (values.IUI_ENABLE_LIVE !== '1') return { enabled: false };
    const maxOutputTokens = optionalPositiveInteger(values.OPENAI_MAX_OUTPUT_TOKENS);
    if (maxOutputTokens === null) return { enabled: false, reason: 'invalidLimit' };
    // Larger delays overflow Node's signed 32-bit timers.
    const timeoutMs = optionalPositiveInteger(values.OPENAI_TIMEOUT_MS, maxTimerMs);
    if (timeoutMs === null) return { enabled: false, reason: 'invalidTimeout' };
    const model = values.OPENAI_MODEL?.trim() ?? '';
    const repair = readRepairConfig(values, model);
    return {
      enabled: true,
      apiKey: values.OPENAI_API_KEY?.trim() ?? '',
      model,
      maxOutputTokens,
      timeoutMs,
      ...(repair && { repair }),
    };
  } catch {
    // Missing or unreadable local settings must never enable a paid request.
    return { enabled: false };
  }
}
