// @vitest-environment jsdom

import { defaultModelSettings, type PublicSettings } from '@iui/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsDialog } from './SettingsDialog';

type Props = ComponentProps<typeof SettingsDialog>;
const nativeShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const nativeClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) {
    this.open = true;
  } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    this.open = false;
  } });
});

afterEach(() => {
  cleanup();
  if (nativeShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', nativeShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (nativeClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', nativeClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const change = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const settings = (overrides: Partial<PublicSettings> = {}): PublicSettings => ({
  ...defaultModelSettings(), hasApiKey: false, canImport: false, ...overrides,
});

function mount(overrides: Partial<Props> = {}) {
  const onClose = vi.fn();
  const onSave = vi.fn(async () => {});
  const onTest = vi.fn(async () => {});
  const onImport = vi.fn(async () => {});
  const { unmount } = render(<SettingsDialog settings={settings()} onClose={onClose} onSave={onSave} onTest={onTest} onImport={onImport} {...overrides} />);
  return { onClose, onSave, onTest, onImport, unmount };
}

it('已保存的空修复预算再次打开时仍为空，保存不会无意增加调用次数', async () => {
  const { onSave } = mount({ settings: settings({ models: ['demo'], repairEnabled: true, repairMaxRequests: undefined }) });
  expect(input('最多修复请求').value).toBe('');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
  expect(vi.mocked(onSave).mock.calls.flat()[0]).not.toHaveProperty('repairMaxRequests');
});

it('标记真实模式的密钥和模型要求，仍允许保存部分设置', async () => {
  const { onSave, onClose } = mount();
  const key = screen.getByLabelText<HTMLInputElement>('API 密钥', { exact: true });
  const description = key.getAttribute('aria-describedby')?.split(' ')
    .map(id => document.getElementById(id)?.textContent?.trim()).join(' ');
  expect(description).toContain('真实模式必填');
  expect(description).toContain('密钥仅存本机，可稍后填写。');
  expect(key.labels?.item(0)?.querySelector('.settings-required-mark')?.getAttribute('aria-hidden')).toBe('true');
  expect(key.required).toBe(false);
  fireEvent.click(button('添加模型'));
  const model = screen.getByRole<HTMLInputElement>('textbox', { name: '模型 ID 2',
    description: '至少填写一个，首个为默认模型。' });
  expect(screen.getByText('模型 ID').querySelector('.settings-required-mark')?.getAttribute('aria-hidden')).toBe('true');
  expect(model.required).toBe(false);
  expect(input('最大输出 Token').getAttribute('aria-describedby')).toBeNull();
  fireEvent.change(model, { target: { value: 'example-alternate' } });
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-alternate'] });
});

it('打开原生设置弹窗并在 Escape 关闭后恢复焦点', () => {
  function Workspace() {
    const [open, setOpen] = useState(false);
    return <>
      <button type="button" onClick={() => setOpen(true)}>设置</button>
      {open && <SettingsDialog settings={settings()} onClose={() => setOpen(false)}
        onSave={async () => {}} onTest={async () => {}} onImport={async () => {}} />}
    </>;
  }
  render(<Workspace />);
  const opener = button('设置');
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: '模型设置' });
  expect(dialog.open).toBe(true);
  expect(document.activeElement).toBe(within(dialog).getByRole('heading', { name: '模型设置' }));
  const cancel = new Event('cancel', { cancelable: true });
  fireEvent(dialog, cancel);
  expect(cancel.defaultPrevented).toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it('保留已保存密钥的占位而不回显，并仅在提交时发送替换值', async () => {
  const { onSave, onTest, onClose } = mount({ settings: settings({ models: ['example-main'], hasApiKey: true }) });
  const key = input('API 密钥');
  expect(key.type).toBe('password');
  expect(key.value).toBe('');
  expect(key.placeholder).toBe('••••••••');
  expect(screen.queryByRole('button', { name: '导入旧设置' })).toBeNull();

  change('模型 ID 1', 'example-draft');
  fireEvent.click(button('测试连通'));
  await waitFor(() => expect(onTest).toHaveBeenLastCalledWith('example-draft', undefined, expect.any(AbortSignal)));
  expect(await screen.findByRole('status')).toHaveProperty('textContent', '连接成功，可读取模型信息。');
  change('API 密钥', 'sk-unit-placeholder');
  fireEvent.click(button('测试连通'));
  await waitFor(() => expect(onTest).toHaveBeenLastCalledWith('example-draft', 'sk-unit-placeholder', expect.any(AbortSignal)));
  await screen.findByText('连接成功，可读取模型信息。');
  expect(onSave).not.toHaveBeenCalled();

  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-draft'], apiKey: 'sk-unit-placeholder' });
  expect(key.value).toBe('');
});

it('保存时区分省略和移除密钥，并拒绝使用正在移除的密钥测试', async () => {
  const initial = settings({ models: ['example-main'], hasApiKey: true });
  const first = mount({ settings: initial });
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(first.onClose).toHaveBeenCalledTimes(1));
  expect(first.onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-main'] });
  cleanup();

  const { onSave, onTest, onClose } = mount({ settings: initial });
  fireEvent.click(button('移除密钥'));
  expect(input('API 密钥').readOnly).toBe(true);
  expect(input('API 密钥').value).toBe('');
  fireEvent.click(button('测试连通'));
  expect(screen.getByRole('alert').textContent).toMatch(/撤销移除/);
  expect(onTest).not.toHaveBeenCalled();
  fireEvent.click(button('撤销移除'));
  expect(input('API 密钥').readOnly).toBe(false);
  fireEvent.click(button('移除密钥'));
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-main'], apiKey: null });
});

it('管理多个模型并校验重复模型和单批修复目标', async () => {
  const { onSave, onClose } = mount();
  expect(screen.queryByLabelText('修复模型 ID')).toBeNull();
  change('模型 ID 1', 'example-main');
  fireEvent.click(button('添加模型'));
  expect(document.activeElement).toBe(input('模型 ID 2'));
  change('模型 ID 2', 'example-main');
  fireEvent.click(button('保存设置'));
  expect(screen.getByRole('alert').textContent).toMatch(/已在列表/);
  expect(onSave).not.toHaveBeenCalled();
  change('模型 ID 2', 'example-alternate');
  fireEvent.click(button('移除模型 1'));
  expect(input('模型 ID 1').value).toBe('example-alternate');
  expect(document.activeElement).toBe(input('模型 ID 1'));

  fireEvent.click(screen.getByRole('switch', { name: '启用自动修复' }));
  expect(input('最多修复请求').value).toBe('3');
  expect(input('每批修复目标').value).toBe('3');
  change('每批修复目标', '4');
  fireEvent.click(button('保存设置'));
  expect(screen.getByRole('alert').textContent).toMatch(/1 至 3/);
  expect(onSave).not.toHaveBeenCalled();
  change('每批修复目标', '2');
  change('请求超时', '12000');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ models: ['example-alternate'], timeoutMs: 12000,
    repairEnabled: true, repairMaxRequests: 3, repairMaxTargets: 2 });
});

it('缺少密钥时不检测，异步失败后保留表单并隐藏意外回传的草稿密钥', async () => {
  const onTest = vi.fn(async () => { throw new Error('连接被拒绝 sk-unit-placeholder'); });
  const onSave = vi.fn(async () => { throw new Error('本机设置不可写'); });
  const { onClose } = mount({ settings: settings({ models: ['example-main'] }), onTest, onSave });
  fireEvent.click(button('测试连通'));
  expect(screen.getByRole('alert').textContent).toMatch(/先输入 API 密钥/);
  expect(onTest).not.toHaveBeenCalled();
  change('API 密钥', 'sk-unit-placeholder');
  fireEvent.click(button('测试连通'));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '连接被拒绝 ••••••••');
  fireEvent.click(button('保存设置'));
  expect(await screen.findByText('本机设置不可写')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  expect(input('API 密钥').value).toBe('sk-unit-placeholder');
});

it('显式导入后按公开设置刷新表单和导入入口', async () => {
  const imported = settings({ models: ['example-imported'], hasApiKey: true, timeoutMs: 14000 });
  const onClose = vi.fn();
  const onSave = vi.fn(async () => {});
  const onImport = vi.fn();
  function Workspace() {
    const [value, setValue] = useState(settings({ canImport: true }));
    return <SettingsDialog settings={value} onClose={onClose} onSave={onSave} onTest={async () => {}}
      onImport={async () => { onImport(); setValue(imported); }} />;
  }
  render(<Workspace />);
  change('API 密钥', 'sk-unit-placeholder');
  change('模型 ID 1', 'example-draft');
  fireEvent.click(button('导入旧设置'));
  expect(await screen.findByRole('status')).toHaveProperty('textContent', '已导入旧设置。');
  expect(onImport).toHaveBeenCalledTimes(1);
  expect(onSave).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(input('API 密钥').value).toBe('');
  expect(input('API 密钥').placeholder).toBe('••••••••');
  expect(input('模型 ID 1').value).toBe('example-imported');
  expect(input('请求超时').value).toBe('14000');
  expect(screen.queryByRole('button', { name: '导入旧设置' })).toBeNull();
});

it('模型行各自保留行内结果，更改密钥后全部失效', async () => {
  const onTest = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('无读取权限'));
  mount({ settings: settings({ hasApiKey: true, models: ['model-a', 'model-b'] }), onTest });
  const [first, second] = screen.getAllByRole('button', { name: '测试连通' });
  fireEvent.click(first);
  expect(await within(first).findByText('已连通')).toBeDefined();
  fireEvent.click(second);
  expect(await within(second).findByText('无权限')).toBeDefined();
  expect(first.dataset.state).toBe('success');
  expect(second.dataset.state).toBe('error');
  change('模型 ID 2', 'model-c');
  expect(first.dataset.state).toBe('success');
  expect(second.dataset.state).toBeUndefined();
  change('API 密钥', 'new-secret');
  expect(first.dataset.state).toBeUndefined();
});

function delayedChecks() {
  const pending: { signal: AbortSignal; done: () => void; fail: () => void }[] = [];
  const hooks = mount({
    settings: settings({ models: ['first', 'second'], hasApiKey: true }),
    onTest: (_id, _key, signal) => new Promise<void>((resolve, reject) => {
      pending.push({ signal, done: resolve, fail: () => reject(new Error('旧结果')) });
    }),
  });
  const [first, second] = screen.getAllByRole<HTMLButtonElement>('button', { name: '测试连通' });
  return { ...hooks, first, second, pending };
}

it('每行独立检测，其他输入和保存保持可用', async () => {
  const { first, second, pending, onSave } = delayedChecks();
  fireEvent.click(first);
  expect(first.disabled).toBe(true);
  fireEvent.click(first);
  expect(pending).toHaveLength(1);
  expect(second.disabled).toBe(false);
  expect(input('请求超时').matches(':disabled')).toBe(false);
  change('请求超时', '23000');
  fireEvent.click(screen.getByRole('switch'));
  change('修复模型 ID', 'repair');
  fireEvent.click(second);
  expect(pending).toHaveLength(2);
  await act(async () => pending[1].done());
  expect(first.dataset.state).toBe('pending');
  expect(second.dataset.state).toBe('success');
  fireEvent.click(button('保存设置'));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 23000, repairEnabled: true, repairModel: 'repair' }));
  expect(pending[0].signal.aborted).toBe(true);
  await act(async () => pending[0].fail());
  expect(screen.queryByText('旧结果')).toBeNull();
});

it('编辑模型、替换密钥或移除行会取消相应测试，旧响应不覆盖新结果', async () => {
  const { first, second, pending, unmount } = delayedChecks();
  fireEvent.click(first);
  fireEvent.click(second);
  change('模型 ID 1', 'new-model');
  expect(pending[0].signal.aborted).toBe(true);
  expect(pending[1].signal.aborted).toBe(false);
  fireEvent.click(first);
  await act(async () => pending[0].fail());
  expect(first.dataset.state).toBe('pending');
  await act(async () => pending[2].done());
  expect(first.dataset.state).toBe('success');
  change('API 密钥', 'new-key');
  expect(pending[1].signal.aborted).toBe(true);
  await act(async () => pending[1].done());
  expect(first.dataset.state).toBeUndefined();
  expect(second.dataset.state).toBeUndefined();
  fireEvent.click(second);
  fireEvent.click(button('移除模型 2'));
  expect(pending[3].signal.aborted).toBe(true);
  fireEvent.click(first);
  unmount();
  expect(pending[4].signal.aborted).toBe(true);
});
