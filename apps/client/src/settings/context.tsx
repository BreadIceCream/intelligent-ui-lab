import { defaultModelSettings, type PublicSettings, type SettingsUpdate } from '@iui/protocol';
import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

const SettingsDialog = lazy(async () => ({ default: (await import('./SettingsDialog')).SettingsDialog }));
const empty: PublicSettings = { ...defaultModelSettings(), hasApiKey: false, canImport: false };
const Context = createContext({
  settings: empty,
  openSettings: (): void => {},
  refreshSettings: async (): Promise<void> => {},
});
export const useSettings = () => useContext(Context);

type Action = { action: 'read' | 'import' } | { action: 'save'; value: SettingsUpdate } |
  { action: 'test'; model: string; apiKey?: string; baseURL?: string };

async function request(action: Action, signal?: AbortSignal) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) throw Error('请使用本机地址打开设置。');
  const response = await fetch('/api/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    cache: 'no-store', mode: 'same-origin', redirect: 'error',
    body: JSON.stringify(action), signal,
  }).catch(() => { throw Error('无法连接本机服务。'); });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.error ?? '本机设置不可用，请稍后重试。');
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
      onSave={async value => { await update({ action: 'save', value }); }}
      onImport={async () => { await update({ action: 'import' }); }}
      onTest={async (connection, signal) => {
        if ((await request({ action: 'test', ...connection }, signal)).ok !== true) throw Error('未能确认模型访问权限。');
      }} /></Suspense>}
  </Context.Provider>;
}
