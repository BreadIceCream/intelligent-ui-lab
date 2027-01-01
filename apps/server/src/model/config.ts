import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defaultBaseURL, defaultReasoningEffort, isApiKey, isModelId, maxRepairTargets, type ReasoningEffort, type SettingsUpdate } from '@iui/protocol';
import type { KeyReuse } from '@iui/protocol';
import { createSettingsStore, mayUseStoredKey, SettingsInputError, type SettingsStoreOptions } from './settings-store';

export { maxRepairTargets } from '@iui/protocol';

export type RepairConfig = {
  model: string;
  baseURL?: string;
  reasoningEffort?: ReasoningEffort;
  timeoutMs?: number;
  maxOutputTokens?: number;
  maxTargets: number;
  maxRequests?: number;
};

export type ModelConfig =
  | { enabled: false; reason?: 'invalidLimit' | 'invalidTimeout' }
  | { enabled: true; model: string; apiKey: string; baseURL?: string; maxOutputTokens?: number; timeoutMs?: number; repair?: RepairConfig };

function legacyInteger(raw: string | undefined) {
  const value = raw?.trim();
  if (!value) return undefined;
  return /^\d+$/u.test(value) ? Number(value) : NaN;
}

function importLegacy(source: string): SettingsUpdate {
  const values = parseEnv(source);
  const model = values.OPENAI_MODEL?.trim();
  const apiKey = values.OPENAI_API_KEY?.trim() || undefined;
  const repairModel = values.IUI_REPAIR_MODEL?.trim() || undefined;
  if (repairModel !== undefined && (!isModelId(repairModel) || repairModel === apiKey)) {
    throw new SettingsInputError({ field: 'repairModel', message: '旧设置中的修复模型 ID 无效，请检查旧配置。' });
  }
  const models = model ? [model] : [];
  if (model && repairModel && repairModel !== model) models.push(repairModel);
  return {
    models,
    baseURL: values.OPENAI_BASE_URL?.trim() || undefined,
    apiKey,
    maxOutputTokens: legacyInteger(values.OPENAI_MAX_OUTPUT_TOKENS),
    timeoutMs: legacyInteger(values.OPENAI_TIMEOUT_MS),
    repairEnabled: values.IUI_ENABLE_MODEL_REPAIR === '1' && (!repairModel || !!model),
    repairModel: model ? repairModel : undefined,
    repairMaxRequests: legacyInteger(values.IUI_REPAIR_MAX_REQUESTS),
    repairMaxTargets: legacyInteger(values.IUI_REPAIR_MAX_TARGETS),
    repairTimeoutMs: legacyInteger(values.IUI_REPAIR_TIMEOUT_MS),
    repairMaxOutputTokens: legacyInteger(values.IUI_REPAIR_MAX_OUTPUT_TOKENS),
  };
}

export function createModelConfigStore(options: SettingsStoreOptions) {
  const store = createSettingsStore(options);
  return {
    readSettings: store.readSettings,
    saveSettings: store.saveSettings,
    importSettings: () => store.importSettings(importLegacy),
    async readStoredApiKey(baseURL = defaultBaseURL, reuse?: KeyReuse) {
      try {
        const saved = await store.read();
        if (!mayUseStoredKey(saved, baseURL, reuse)) return undefined;
        const key = await store.readSecret(saved);
        return isApiKey(key) ? key : undefined;
      } catch {
        return undefined;
      }
    },
    async readModelConfig(model?: string): Promise<ModelConfig> {
      try {
        const saved = await store.read();
        if (!saved) return { enabled: false };
        const selected = model ?? saved.settings.models[0];
        if (!selected || !(saved.legacySettings ?? saved.settings).models.includes(selected)) return { enabled: false };
        const apiKey = await store.readSecret(saved);
        if (!isApiKey(apiKey)) return { enabled: false };
        const settings = store.projectSettings(saved, apiKey);
        if (selected === apiKey || !settings.models.includes(selected)) return { enabled: false };
        return {
          enabled: true,
          apiKey,
          model: selected,
          baseURL: settings.baseURL,
          maxOutputTokens: settings.maxOutputTokens,
          timeoutMs: settings.timeoutMs,
          ...(settings.repairEnabled && {
            repair: {
              model: settings.repairModel ?? selected,
              baseURL: settings.baseURL,
              reasoningEffort: settings.repairReasoningEffort ?? defaultReasoningEffort,
              timeoutMs: settings.repairTimeoutMs,
              maxOutputTokens: settings.repairMaxOutputTokens,
              maxTargets: settings.repairMaxTargets ?? maxRepairTargets,
              maxRequests: settings.repairMaxRequests ?? 1,
            },
          }),
        };
      } catch {
        return { enabled: false };
      }
    },
  };
}

function localUserSettingsRoot() {
  if (process.platform === 'win32') return process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return join(homedir(), '.config');
}

// Anchor the migration to this workspace even when Vite starts inside apps/client.
const projectRoot = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)));
const projectIdentity = process.platform === 'win32' ? projectRoot.toLowerCase() : projectRoot;
const projectId = createHash('sha256').update(projectIdentity).digest('hex').slice(0, 24);
export const { readModelConfig, readStoredApiKey, readSettings, saveSettings, importSettings } = createModelConfigStore({
  projectRoot,
  directory: join(localUserSettingsRoot(), 'intelligent-ui-lab', projectId),
  legacyFile: join(projectRoot, '.env'),
});
