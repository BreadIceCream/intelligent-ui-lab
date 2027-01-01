// @vitest-environment jsdom

import { defaultModelSettings, invalidSettingsRequest, type PublicSettings } from '@iui/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsDialog } from './SettingsDialog';
import { SettingsProvider, useSettings } from './context';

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
  vi.unstubAllGlobals();
  if (nativeShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', nativeShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (nativeClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', nativeClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const change = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
const group = (name: string) => within(screen.getByRole('radiogroup', { name }));
const radio = (name: string, option: string) => group(name).getByRole<HTMLInputElement>('radio', { name: option });
const choose = (name: string, option: string) => fireEvent.click(radio(name, option));
const effortName = '修复推理强度';
const initialEffort = '高 · high';
const successfulConnection = '连接成功，可读取模型信息。生成能力需以实际响应为准。';
const effortChoices = [['低 · low', 'low'], ['中 · medium', 'medium'], ['高 · high', 'high'],
  ['超高 · xhigh', 'xhigh'], ['最高 · max', 'max']] as const;
const effortTrigger = () => screen.getByRole<HTMLButtonElement>('combobox', { name: effortName });
const effortMenu = () => screen.getByRole('listbox', { name: effortName });
function chooseEffort(label: string) {
  fireEvent.click(effortTrigger());
  fireEvent.click(within(effortMenu()).getByRole('option', { name: label }));
}
function expectEffort(selected = initialEffort, disabled = false) {
  expect(effortTrigger().textContent?.trim()).toBe(selected);
  expect(effortTrigger().disabled).toBe(disabled);
  expect(screen.queryByRole('listbox', { name: effortName })).toBeNull();
}
function expectEffortChoices(selected = initialEffort) {
  expectEffort(selected);
  const trigger = effortTrigger();
  fireEvent.click(trigger);
  const menu = within(effortMenu());
  expect(menu.getAllByRole('option').map(option => option.textContent?.trim()))
    .toEqual(effortChoices.map(([label]) => label));
  expect(menu.getAllByRole('option', { selected: true })).toEqual([menu.getByRole('option', { name: selected })]);
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expectEffort(selected);
}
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

it('修复预算留空保持省略，旧设置未选强度时显示并保存高档', async () => {
  const { onSave } = mount({ settings: settings({ models: ['demo'], repairEnabled: true, repairMaxRequests: undefined }) });
  expect(input('最多修复请求').value).toBe('');
  expect(radio('修复模型 ID', 'demo').checked).toBe(true);
  expectEffortChoices();
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
  expect(vi.mocked(onSave).mock.calls.flat()[0]).not.toHaveProperty('repairMaxRequests');
  expect(onSave.mock.calls.flat()[0]).toMatchObject({ repairModel: 'demo', repairReasoningEffort: 'high' });
});

it('清空已保存的请求限制仍保留明确选择的强度', async () => {
  const { onSave } = mount({ settings: settings({
    models: ['demo'], maxOutputTokens: 200, timeoutMs: 120_000,
    repairEnabled: true, repairModel: 'demo', repairReasoningEffort: 'max',
    repairTimeoutMs: 5400, repairMaxOutputTokens: 100, repairMaxRequests: 2, repairMaxTargets: 2,
  }) });
  for (const name of ['请求超时', '最大输出 Token', '修复超时', '修复最大输出 Token', '最多修复请求', '每批修复目标']) {
    expect(input(name).value).not.toBe('');
    change(name, '');
  }
  expect(input('请求超时').placeholder).toBe('不设总时限');
  expect(input('修复超时').placeholder).toBe('不单独限时');
  expect(input('最多修复请求').placeholder).toBe('默认 1 次');
  expectEffort('最高 · max');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
  expect(onSave.mock.calls.flat()[0]).toStrictEqual({
    models: ['demo'], repairEnabled: true, repairModel: 'demo', repairReasoningEffort: 'max',
  });
});

it('无悬停设备上布局变化产生的指针进入不会打开说明或拦截弹窗 Escape', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(any-hover: none)' }));
  try {
    mount({ settings: settings({ models: ['demo'] }) });
    const trigger = button('说明：最大输出 Token');
    fireEvent.pointerOver(trigger, { pointerType: 'mouse' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(fireEvent.keyDown(document, { key: 'Escape' })).toBe(true);
    fireEvent.click(trigger);
    expect(screen.getByRole('tooltip')).toBeDefined();
    expect(fireEvent.keyDown(trigger, { key: 'Escape' })).toBe(false);
    expect(screen.queryByRole('tooltip')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('每项请求限制提供独立说明，点按或聚焦可打开且 Escape 仅关闭说明', () => {
  const { onClose, onSave } = mount({ settings: settings({ models: ['demo'], repairEnabled: true }) });
  const dialog = screen.getByRole('dialog', { name: '模型设置' });
  const limits = [
    ['最大输出 Token', /主模型默认值.*每轮查阅和最终生成请求/],
    ['请求超时', /不设总时限.*查阅组件、生成正文和等待修复共用/],
    ['最多修复请求', /最多额外发起 1 次修复请求.*费用/],
    ['每批修复目标', /每批最多修复 3 个目标/],
    ['修复最大输出 Token', /修复模型默认值.*每批修复分别/],
    ['修复超时', /不单独限制修复请求时长.*剩余时间/],
  ] as const;
  for (const [label, explanation] of limits) {
    const trigger = button(`说明：${label}`);
    act(() => trigger.focus());
    const tooltip = within(dialog).getByRole('tooltip');
    expect(tooltip.parentElement).toBe(dialog);
    expect(tooltip.textContent).toMatch(explanation);
    expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id);
    expect(fireEvent.keyDown(trigger, { key: 'Escape' })).toBe(false);
    expect(within(dialog).queryByRole('tooltip')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  }

  const trigger = button('说明：请求超时');
  fireEvent.pointerOver(trigger, { pointerType: 'mouse' });
  expect(within(dialog).getByRole('tooltip').textContent).toContain('不设总时限');
  fireEvent.pointerOut(trigger, { pointerType: 'mouse' });
  expect(within(dialog).queryByRole('tooltip')).toBeNull();
  fireEvent.click(trigger);
  expect(within(dialog).getByRole('tooltip')).toBeDefined();
  fireEvent.pointerDown(input('请求超时'));
  expect(within(dialog).queryByRole('tooltip')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
});

it.each(effortChoices)('下拉档位 %s 保存对应的推理值', async (label, value) => {
  const { onSave } = mount({ settings: settings({ models: ['demo'], repairEnabled: true }) });
  chooseEffort(label);
  expectEffort(label);
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    repairModel: 'demo', repairReasoningEffort: value,
  })));
});

it('修复强度菜单留在设置弹窗内，键盘可以取消或确认', () => {
  const { onClose } = mount({ settings: settings({ models: ['demo'], repairEnabled: true }) });
  const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: '模型设置' });
  const trigger = effortTrigger();
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  expect(effortMenu().parentElement).toBe(dialog);
  fireEvent.keyDown(trigger, { key: 'End' });
  expect(trigger.getAttribute('aria-activedescendant')).toBe(within(effortMenu()).getByRole('option', { name: '最高 · max' }).id);
  expect(fireEvent.keyDown(trigger, { key: 'Escape' })).toBe(false);
  expectEffort();
  expect(dialog.open).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);

  fireEvent.keyDown(trigger, { key: 'End' });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  expectEffort('最高 · max');
  expect(document.activeElement).toBe(trigger);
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
  await waitFor(() => expect(onTest).toHaveBeenLastCalledWith({ model: 'example-draft' }, expect.any(AbortSignal)));
  expect(await screen.findByRole('status')).toHaveProperty('textContent', successfulConnection);
  change('API 密钥', 'sk-unit-placeholder');
  fireEvent.click(button('测试连通'));
  await waitFor(() => expect(onTest).toHaveBeenLastCalledWith(
    { model: 'example-draft', apiKey: 'sk-unit-placeholder' }, expect.any(AbortSignal),
  ));
  await screen.findByText(successfulConnection);
  expect(onSave).not.toHaveBeenCalled();

  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-draft'], apiKey: 'sk-unit-placeholder' });
  expect(key.value).toBe('');
});

it('自定义根地址需要相应密钥，可测试和保存带命名空间的模型', async () => {
  const { onSave, onTest } = mount({ settings: settings({ models: ['example-main'], hasApiKey: true }) });
  expect(input('API 根地址').value).toBe('');
  change('API 密钥', 'sk-old-draft');
  change('API 根地址', 'https://provider.example/v1/');
  change('模型 ID 1', 'provider/chat-model');
  expect(input('API 密钥').value).toBe('sk-old-draft');
  const prompt = () => within(screen.getByRole('dialog', { name: '继续使用当前 API 密钥？' }));
  fireEvent.click(button('测试连通'));
  expect(onTest).not.toHaveBeenCalled();
  fireEvent.click(prompt().getByRole('button', { name: '取消' }));
  expect(input('API 密钥').value).toBe('sk-old-draft');
  fireEvent.click(button('保存设置'));
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(prompt().getByRole('button', { name: '重新填写' }));
  expect(document.activeElement).toBe(input('API 密钥'));

  change('API 密钥', 'sk-new-draft');
  fireEvent.click(button('测试连通'));
  const connection = { model: 'provider/chat-model', baseURL: 'https://provider.example/v1', apiKey: 'sk-new-draft' };
  await waitFor(() => expect(onTest).toHaveBeenCalledWith(connection, expect.any(AbortSignal)));
  await screen.findByText(successfulConnection);
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(),
    models: [connection.model], baseURL: connection.baseURL, apiKey: connection.apiKey,
  }));
});

it('拒绝无效根地址，取消在途测试，填写新密钥后可恢复官方地址', async () => {
  const baseURL = 'https://provider.example/v1';
  const onTest = vi.fn<Props['onTest']>(() => new Promise(() => {}));
  const { onSave } = mount({ settings: settings({ baseURL, models: ['provider/chat-model'], hasApiKey: true }), onTest });
  expect(input('API 根地址').value).toBe(baseURL);
  fireEvent.click(button('测试连通'));
  expect(onTest).toHaveBeenCalledWith({ model: 'provider/chat-model', baseURL }, expect.any(AbortSignal));
  const signal = onTest.mock.calls[0][1];

  change('API 根地址', 'http://provider.example/v1?key=invalid');
  expect(signal.aborted).toBe(true);
  expect(button('测试连通').dataset.state).toBeUndefined();
  fireEvent.click(button('测试连通'));
  expect(onTest).toHaveBeenCalledOnce();
  fireEvent.click(button('保存设置'));
  expect(onSave).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input('API 根地址'));
  expect(screen.getByRole('alert').textContent).toMatch(/不能包含查询参数或片段/);
  expect(screen.getByRole('alert').textContent).not.toContain('key=invalid');

  change('API 根地址', '');
  fireEvent.click(button('保存设置'));
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog', { name: '继续使用当前 API 密钥？' })).getByRole('button', { name: '取消' }));
  change('API 密钥', 'synthetic-official-key');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(),
    models: ['provider/chat-model'], apiKey: 'synthetic-official-key',
  }));
});

it('显式填写官方根地址时仍可使用官方密钥', async () => {
  const { onTest, onSave } = mount({ settings: settings({ models: ['example-main'], hasApiKey: true }) });
  change('API 根地址', 'https://api.openai.com/v1/');
  expect(input('API 密钥').placeholder).toBe('••••••••');
  fireEvent.click(button('测试连通'));
  await waitFor(() => expect(onTest).toHaveBeenCalledWith(
    { model: 'example-main', baseURL: 'https://api.openai.com/v1' }, expect.any(AbortSignal),
  ));
  await screen.findByText(successfulConnection);
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(),
    models: ['example-main'], baseURL: 'https://api.openai.com/v1',
  }));
});

it('密钥留空保留原值，试连使用最新草稿，保存直接替换', async () => {
  const initial = settings({ models: ['example-main'], hasApiKey: true });
  const first = mount({ settings: initial });
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(first.onClose).toHaveBeenCalledTimes(1));
  expect(first.onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-main'] });
  cleanup();

  const { onSave, onTest, onClose } = mount({ settings: initial });
  expect(screen.queryByRole('button', { name: /移除密钥|撤销移除/ })).toBeNull();
  expect(input('API 密钥').readOnly).toBe(false);
  change('API 密钥', '   ');
  fireEvent.click(button('测试连通'));
  expect(onTest).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
  for (const version of ['v1', 'v2']) {
    const baseURL = 'https://provider.example/' + version;
    const apiKey = 'synthetic-' + version;
    change('API 根地址', baseURL + '/');
    change('API 密钥', apiKey);
    fireEvent.click(button('测试连通'));
    expect(onTest).toHaveBeenLastCalledWith({ model: 'example-main', baseURL, apiKey }, expect.any(AbortSignal));
    await screen.findByText(successfulConnection);
  }
  expect(onSave).not.toHaveBeenCalled();
  change('API 密钥', 'synthetic-final');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['example-main'],
    baseURL: 'https://provider.example/v2', apiKey: 'synthetic-final' });
});

it('管理多个模型并校验重复模型和单批修复目标', async () => {
  const { onSave, onClose } = mount();
  expect(screen.queryByRole('radiogroup', { name: '修复模型 ID' })).toBeNull();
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
  expect(document.activeElement).toBe(input('每批修复目标'));
  expect(input('每批修复目标').getAttribute('aria-invalid')).toBe('true');
  expect(onSave).not.toHaveBeenCalled();
  change('每批修复目标', '2');
  change('请求超时', '12000');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSave).toHaveBeenCalledWith({ models: ['example-alternate'], timeoutMs: 12000,
    repairEnabled: true, repairModel: 'example-alternate', repairReasoningEffort: 'high', repairMaxRequests: 3, repairMaxTargets: 2 });
});

it('共享校验将重复模型定位到提交列表跳过空行后的输入框', () => {
  const { onSave } = mount({ settings: settings({ models: ['example-main'] }) });
  fireEvent.click(button('添加模型'));
  fireEvent.click(button('添加模型'));
  change('模型 ID 3', 'example-main');
  fireEvent.click(button('保存设置'));

  expect(onSave).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toMatch(/模型 ID 已在列表中/);
  expect(input('模型 ID 2').getAttribute('aria-invalid')).toBeNull();
  expect(input('模型 ID 3').getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(input('模型 ID 3'));
});

it('API 错误定位到当前草稿，未知字段改用版本提示', async () => {
  const replied = settings({ models: ['example-first', 'example-second'], hasApiKey: true });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(replied))
    .mockResolvedValueOnce(Response.json({ error: '模型 ID 已在列表中，请删除或修改这一行。', field: 'models', index: 1 }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ error: 'secret-value', field: 'secret-field' }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ error: '密钥验证失败，请检查 API 密钥。', field: 'apiKey' }, { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  function Launcher() {
    const { openSettings } = useSettings();
    return <button type="button" onClick={openSettings}>设置</button>;
  }
  render(<SettingsProvider><Launcher /></SettingsProvider>);
  fireEvent.click(button('设置'));
  await screen.findByRole('dialog', { name: '模型设置' });

  change('模型 ID 1', '');
  fireEvent.click(button('添加模型'));
  change('模型 ID 3', 'example-third');
  change('API 密钥', 'sk-synthetic-draft');
  fireEvent.click(button('保存设置'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/模型 ID 已在列表中/);
  expect(document.activeElement).toBe(input('模型 ID 3'));
  expect(input('模型 ID 3').value).toBe('example-third');
  expect(input('API 密钥').value).toBe('sk-synthetic-draft');
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body)).value.models).toEqual(['example-second', 'example-third']);

  fireEvent.click(button('保存设置'));
  expect(await screen.findByText(invalidSettingsRequest.message)).toBeTruthy();
  expect(screen.queryByText(/secret-(value|field)/)).toBeNull();

  const test = screen.getAllByRole('button', { name: '测试连通' })[2];
  fireEvent.click(test);
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toMatch(/密钥验证失败/);
  expect(document.activeElement).toBe(input('API 密钥'));
  expect(test.dataset.state).toBe('error');
});

it('修复限选已添加模型，保留开关前的选择，切换模型后重新选择强度', async () => {
  const { onSave, onClose } = mount({ settings: settings({ models: ['gpt-6-luna', 'gpt-4o', 'unverified-model'] }) });
  const toggle = screen.getByRole('switch', { name: '启用自动修复' });
  fireEvent.click(toggle);
  expect(group('修复模型 ID').getAllByRole<HTMLInputElement>('radio').map(option => option.value))
    .toEqual(['gpt-6-luna', 'gpt-4o', 'unverified-model']);
  expect(group('修复模型 ID').queryByRole('radio', { name: 'outside-list' })).toBeNull();
  expect(radio('修复模型 ID', 'gpt-6-luna').checked).toBe(true);
  expectEffortChoices();
  chooseEffort('最高 · max');
  choose('修复模型 ID', 'gpt-6-luna');
  expectEffort('最高 · max');

  fireEvent.click(toggle);
  expect(screen.queryByRole('combobox', { name: effortName })).toBeNull();
  fireEvent.click(toggle);
  expect(radio('修复模型 ID', 'gpt-6-luna').checked).toBe(true);
  expectEffort('最高 · max');

  choose('修复模型 ID', 'gpt-4o');
  expectEffortChoices();
  chooseEffort('最高 · max');
  expectEffortChoices('最高 · max');
  choose('修复模型 ID', 'unverified-model');
  expectEffortChoices();
  chooseEffort('低 · low');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    repairEnabled: true, repairModel: 'unverified-model', repairReasoningEffort: 'low',
  }));
});

it('保存禁用状态后再次开启时保留选中的有效模型和强度', async () => {
  const initial = settings({ models: ['first', 'second'], repairEnabled: true, repairModel: 'second', repairReasoningEffort: 'xhigh' });
  const onSave = vi.fn<Props['onSave']>(async () => {});
  mount({ settings: initial, onSave });
  fireEvent.click(screen.getByRole('switch', { name: '启用自动修复' }));
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
  const saved = onSave.mock.calls[0][0];
  expect(saved).toMatchObject({ repairEnabled: false, repairModel: 'second', repairReasoningEffort: 'xhigh' });

  cleanup();
  mount({ settings: settings(saved) });
  fireEvent.click(screen.getByRole('switch', { name: '启用自动修复' }));
  expect(radio('修复模型 ID', 'second').checked).toBe(true);
  expectEffort('超高 · xhigh');
});

it('无可用模型时提示修复配置不完整，填入有效 ID 后可保存', async () => {
  const { onSave } = mount();
  fireEvent.click(screen.getByRole('switch', { name: '启用自动修复' }));
  change('模型 ID 1', 'invalid id');
  expect(group('修复模型 ID').queryAllByRole('radio')).toHaveLength(0);
  expectEffort(initialEffort, true);
  fireEvent.click(effortTrigger());
  expect(screen.queryByRole('listbox', { name: effortName })).toBeNull();
  expect(screen.getByText('请先在上方添加有效的模型 ID。')).toBeDefined();

  change('模型 ID 1', '');
  fireEvent.click(button('保存设置'));
  expect(screen.getByRole('alert').textContent).toMatch(/需要至少一个有效的模型 ID/);
  expect(onSave).not.toHaveBeenCalled();

  change('模型 ID 1', 'usable-model');
  expect(radio('修复模型 ID', 'usable-model').checked).toBe(true);
  expectEffortChoices();
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
    repairEnabled: true, models: ['usable-model'], repairModel: 'usable-model', repairReasoningEffort: 'high',
  })));
});

it('改名或删除所选模型时重置强度，关闭修复后删除会一起清除模型与强度', async () => {
  const { onSave } = mount({ settings: settings({
    models: ['first', 'second', 'third'], repairEnabled: true, repairModel: 'second', repairReasoningEffort: 'max',
  }) });
  expectEffort('最高 · max');
  change('模型 ID 2', 'renamed');
  expect(radio('修复模型 ID', 'first').checked).toBe(true);
  expectEffortChoices();
  expect(group('修复模型 ID').queryByRole('radio', { name: 'second' })).toBeNull();
  choose('修复模型 ID', 'renamed');
  chooseEffort('低 · low');
  fireEvent.click(button('移除模型 2'));
  expect(radio('修复模型 ID', 'first').checked).toBe(true);
  expectEffort();

  choose('修复模型 ID', 'third');
  chooseEffort('最高 · max');
  fireEvent.click(screen.getByRole('switch', { name: '启用自动修复' }));
  fireEvent.click(button('移除模型 2'));
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(), models: ['first'] }));
});

it('旧设置的列表外修复模型可打开，保存时选实际模型且不覆盖已保存密钥', async () => {
  const { onSave } = mount({ settings: settings({
    hasApiKey: true, models: ['current'], repairEnabled: true, repairModel: 'legacy-repair', repairReasoningEffort: 'low',
  }) });
  expect(group('修复模型 ID').getAllByRole<HTMLInputElement>('radio').map(option => option.value)).toEqual(['current']);
  expectEffortChoices();
  expect(input('API 密钥').placeholder).toBe('••••••••');
  fireEvent.click(button('保存设置'));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...defaultModelSettings(),
    repairEnabled: true, models: ['current'], repairModel: 'current', repairReasoningEffort: 'high',
  }));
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
  const imported = settings({ baseURL: 'https://provider.example/v1', models: ['example-imported'], hasApiKey: true, timeoutMs: 14000 });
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
  expect(input('API 根地址').value).toBe(imported.baseURL);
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
    onTest: (_connection, signal) => new Promise<void>((resolve, reject) => {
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
  choose('修复模型 ID', 'second');
  fireEvent.click(second);
  expect(pending).toHaveLength(2);
  await act(async () => pending[1].done());
  expect(first.dataset.state).toBe('pending');
  expect(second.dataset.state).toBe('success');
  fireEvent.click(button('保存设置'));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 23000, repairEnabled: true, repairModel: 'second' }));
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
