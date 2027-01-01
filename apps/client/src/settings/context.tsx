import { defaultModelSettings, invalidSettingsRequest, type KeyReuse, type PublicSettings, type SettingsUpdate } from '@iui/protocol';
import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { SettingsRequestError, settingsIssueFields } from './request-error';

const SettingsDialog = lazy(async () => ({ default: (await import('./SettingsDialog')).SettingsDialog }));
const empty: PublicSettings = { ...defaultModelSettings(), hasApiKey: false, canImport: false };
const Context = createContext({
  settings: empty,
  openSettings: (): void => {},
  refreshSettings: async (): Promise<void> => {},
});
export const useSettings = () => useContext(Context);

type Action = { action: 'read' | 'import' } | { action: 'save'; value: SettingsUpdate; reuseKey?: KeyReuse } |
  { action: 'test'; model: string; apiKey?: string; baseURL?: string; reuseKey?: KeyReuse };

async function request(action: Action, signal?: AbortSignal) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) throw Error('请使用本机地址打开设置。');
  const response = await fetch('/api/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    cache: 'no-store', mode: 'same-origin', redirect: 'error',
    body: JSON.stringify(action), signal,
  }).catch(() => { throw Error('无法连接本机服务。'); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const field: unknown = data?.field;
    if (typeof field === 'string' && (settingsIssueFields.has(field) || field === 'request' && response.status !== 400) &&
        typeof data?.error === 'string') {
      const index = field === 'models' && Number.isSafeInteger(data.index) && data.index >= 0 ? data.index : undefined;
      throw new SettingsRequestError(data.error, field, index);
    }
    if (field !== undefined || [400, 404, 405].includes(response.status)) throw Error(invalidSettingsRequest.message);
    if (action.action === 'test') {
      if (response.status === 401) throw new SettingsRequestError('密钥验证失败，请检查 API 密钥。', 'apiKey');
      if (response.status === 403) throw new SettingsRequestError('无法读取模型信息，请检查模型 ID 和密钥的读取权限。', 'model');
      if (response.status === 429) throw Error('请求受限，请稍后重试。');
      if (response.status === 502) throw Error('无法连接模型服务，请检查 API 根地址和网络后重试。');
    }
    if (response.status === 503) throw Error('本机服务暂不可用，请稍后重试。');
    if (response.status === 500 && action.action === 'import') throw Error('无法导入，请检查旧配置是否完整有效。');
    if (response.status === 500) throw Error('无法读写本机设置，请检查当前用户的文件权限。');
    throw Error('本机设置不可用，请稍后重试。');
  }
  return data;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(empty);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const version = useRef(0);
  const trigger = useRef<HTMLElement | null>(null);

  const update = useCallback(async (action: Exclude<Action, { action: 'test' }>) => {
    const current = ++version.current;
    const result = await request(action);
    if (!Array.isArray(result.models) || typeof result.hasApiKey !== 'boolean') throw Error('设置响应无效。');
    if (current === version.current) setSettings(result);
    return current === version.current;
  }, []);

  const refreshSettings = useCallback(async () => {
    try { await update({ action: 'read' }); } catch { /* 离线界面仍然可用，打开设置时再提示。 */ }
  }, [update]);
  const openSettings = useCallback(() => {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError('');
    void update({ action: 'read' }).then(current => {
      if (current) setOpen(true);
    }, e => setError(e.message));
  }, [update]);
  const context = useMemo(() => ({ settings, openSettings, refreshSettings }), [settings, openSettings, refreshSettings]);
  return <Context.Provider value={context}>
    {children}
    {error && <div role="alert" className="lab-settings-error">{error}
      <button type="button" onClick={() => setError('')}>关闭</button></div>}
    {open && <Suspense fallback={null}><SettingsDialog settings={settings}
      onClose={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }}
      onSave={async (value, reuseKey) => { await update({ action: 'save', value, reuseKey }); }}
      onImport={async () => { await update({ action: 'import' }); }}
      onTest={async (connection, signal) => {
        if ((await request({ action: 'test', ...connection }, signal)).ok !== true) throw Error('未能确认模型访问权限。');
      }} /></Suspense>}
  </Context.Provider>;
}
