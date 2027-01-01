import { Select } from '@iui/components';
import {
  defaultBaseURL, defaultReasoningEffort, isModelId, isReasoningEffort, maxRepairTargets, normalizeBaseURL,
  reasoningEfforts, validateSettingsTest, validateSettingsUpdate,
  type KeyReuse, type ModelSettings, type PublicSettings, type ReasoningEffort, type SettingsIssue, type SettingsUpdate,
} from '@iui/protocol';
import { ArrowDownToLine, Asterisk, CircleAlert, CircleCheck, LoaderCircle, Plus, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { MetricHint } from '../MetricHint';
import { effortHint } from '../reasoning';
import { SettingsRequestError, settingsIssueFields } from './request-error';
import './settings-dialog.css';

type Props = {
  settings: PublicSettings;
  onClose: () => void;
  onSave: (value: SettingsUpdate, reuseKey?: KeyReuse) => Promise<void>;
  onTest: (connection: { model: string; apiKey?: string; baseURL?: string; reuseKey?: KeyReuse }, signal: AbortSignal) => Promise<void>;
  onImport: () => Promise<void>;
};

const requestFields = [
  { name: 'maxOutputTokens', label: '最大输出 Token', hint: '模型默认',
    detail: '留空使用主模型默认值。填写后，每轮查阅和最终生成请求分别应用这一输出上限。' },
  { name: 'timeoutMs', label: '请求超时', unit: '毫秒', hint: '不设总时限',
    detail: '留空时本项目不设总时限。填写后，查阅组件、生成正文和等待修复共用这段时间。' },
] as const;

const repairFields = [
  { name: 'repairMaxRequests', label: '最多修复请求', hint: '默认 1 次',
    detail: '留空时最多额外发起 1 次修复请求，避免意外增加费用。' },
  { name: 'repairMaxTargets', label: '每批修复目标', hint: '默认 3 个', max: maxRepairTargets,
    detail: '每批最多修复 3 个目标。留空时使用这个上限。' },
  { name: 'repairMaxOutputTokens', label: '修复最大输出 Token', hint: '模型默认',
    detail: '留空使用修复模型默认值。填写后，每批修复分别应用这一输出上限。' },
  { name: 'repairTimeoutMs', label: '修复超时', unit: '毫秒', hint: '不单独限时',
    detail: '留空时不单独限制修复请求时长。设置了总时限时，修复仍受剩余时间约束。' },
] as const;

const numberFields = [...requestFields, ...repairFields];
const modelLimit = 64;
const storedKeyPlaceholder = '••••••••';
const repairEffortOptions = reasoningEfforts.map(value => ({ value, label: effortHint(value) }));

type NumberField = (typeof numberFields)[number];
type NumberName = NumberField['name'];
type ModelRow = { id: number; value: string };
type Draft = {
  baseURL: string;
  models: ModelRow[];
  limits: Record<NumberName, string>;
  repairEnabled: boolean;
  repairModel?: string;
  repairReasoningEffort?: ReasoningEffort;
};
type Notice = { kind: 'success' | 'error'; text: string; field?: string };
type TestNotice = { state: 'pending' } | ({ state: 'settled' } & Notice);
type Action = 'save' | 'import';

function validModels(rows: readonly ModelRow[]): string[] {
  return [...new Set(rows.map(({ value }) => value.trim()).filter(isModelId))];
}

function withRepairSelection(draft: Draft): Draft {
  const models = validModels(draft.models);
  const repairModel = draft.repairModel && models.includes(draft.repairModel)
    ? draft.repairModel : draft.repairEnabled ? models[0] : undefined;
  const effort = draft.repairReasoningEffort;
  const retainedEffort = repairModel === draft.repairModel && isReasoningEffort(effort)
    ? effort : defaultReasoningEffort;
  return { ...draft, repairModel, repairReasoningEffort: repairModel ? retainedEffort : undefined };
}

function createDraft(settings: ModelSettings): Draft {
  return withRepairSelection({
    baseURL: settings.baseURL ?? '',
    models: (settings.models.length ? settings.models : ['']).map((value, id) => ({ id, value })),
    limits: Object.fromEntries(numberFields.map(({ name }) => [name, String(settings[name] ?? '')])) as Draft['limits'],
    repairEnabled: settings.repairEnabled,
    repairModel: settings.repairModel,
    repairReasoningEffort: settings.repairReasoningEffort,
  });
}

function sameSettings(left: PublicSettings, right: PublicSettings) {
  return left === right || left.hasApiKey === right.hasApiKey && left.repairEnabled === right.repairEnabled &&
    left.baseURL === right.baseURL && left.keyRevision === right.keyRevision &&
    left.repairModel === right.repairModel && left.repairReasoningEffort === right.repairReasoningEffort &&
    left.models.length === right.models.length &&
    left.models.every((model, index) => model === right.models[index]) &&
    numberFields.every(({ name }) => left[name] === right[name]);
}

function errorText(error: unknown, fallback: string, apiKey?: string) {
  const message = error instanceof Error ? error.message.trim() : '';
  if (!message) return fallback;
  return apiKey ? message.replaceAll(apiKey, '••••••••') : message;
}

function Feedback({ notice }: { notice: Notice }) {
  const Icon = notice.kind === 'error' ? CircleAlert : CircleCheck;
  return (
    <p className="settings-feedback" data-kind={notice.kind} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden="true" />
      <span>{notice.text}</span>
    </p>
  );
}

function RequiredMark() {
  return <span className="settings-required-mark" aria-hidden="true"><Asterisk size={13} strokeWidth={2.5} /></span>;
}

function ConnectionButton({ result, onTest, disabled }: {
  result?: TestNotice;
  onTest: () => void;
  disabled: boolean;
}) {
  const description = useId();
  const phase = result?.state === 'settled' ? result.kind : result?.state;
  const detail = result?.state === 'settled' ? result.text : '正在测试连接';
  const failureLabel = detail.includes('密钥验证') ? '查密钥'
    : detail.includes('权限') ? '无权限' : detail.includes('受限') ? '请稍候' : '未连通';
  const detailRole = phase !== 'error' ? 'status' : result?.state === 'settled' && !result.field ? 'alert' : undefined;
  const Icon = phase === 'pending' ? LoaderCircle : phase === 'success' ? CircleCheck : CircleAlert;
  return (
    <button className="settings-button settings-test" type="button" aria-label="测试连通"
      disabled={disabled || phase === 'pending'} data-state={phase} aria-describedby={result ? description : undefined}
      title={result?.state === 'settled' ? detail + ' 点击重试。' : undefined} onClick={onTest}>
      {phase ? <>
        <Icon size={15} strokeWidth={2} aria-hidden="true" />
        <span aria-hidden="true">{phase === 'pending' ? '检测中' : phase === 'success' ? '已连通' : failureLabel}</span>
        <span className="settings-test-detail" role={detailRole} id={description}>{detail}</span>
      </> : '测试连通'}
    </button>
  );
}

type Confirmation = { from: string; to: string; row?: ModelRow };

function ConfirmKeyReuse({ change, onDecide }: {
  change: Confirmation;
  onDecide: (choice: 'cancel' | 'replace' | 'reuse') => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="key-confirm" aria-labelledby={title} onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      onDecide('cancel');
    }}>
      <h3 id={title}>继续使用当前 API 密钥？</h3>
      <p>{change.row ? '测试连通会立即将密钥发送至新地址。' : '保存后，后续请求会将密钥发送至新地址。'}请确认你信任该服务。</p>
      <dl>
        <dt>原地址</dt><dd dir="ltr">{change.from}</dd>
        <dt>新地址</dt><dd dir="ltr">{change.to}</dd>
      </dl>
      <div className="key-confirm-actions">
        <button type="button" className="settings-button" data-kind="quiet" onClick={() => onDecide('cancel')}>取消</button>
        <button type="button" className="settings-button" onClick={() => {
          ref.current?.close();
          onDecide('replace');
        }}>重新填写</button>
        <button type="button" className="settings-button" data-kind="primary" onClick={() => onDecide('reuse')}>继续使用</button>
      </div>
    </dialog>
  );
}

export function SettingsDialog({ settings, onClose, onSave, onTest, onImport }: Props) {
  const scope = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const typedFor = useRef<string | undefined>(undefined);
  const approvedTarget = useRef<string | undefined>(undefined);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const latestSettings = useRef(settings);
  const mounted = useRef(false);
  const activeAction = useRef<Action | null>(null);
  const nextModel = useRef(Math.max(settings.models.length, 1));
  const focusAfterEdit = useRef<string | null>(null);
  const [draft, setDraft] = useState(() => createDraft(settings));
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [tests, setTests] = useState<Record<number, TestNotice | undefined>>({});
  function setTest(id: number, result?: TestNotice) {
    setTests(previous => ({ ...previous, [id]: result }));
  }
  // 配置写入独占表单，连通测试只占用当前模型行。
  const inFlight = useRef(new Map<number, AbortController>());
  function cancelRow(id: number) {
    const prior = inFlight.current.get(id);
    inFlight.current.delete(id);
    prior?.abort();
    setTest(id);
  }
  function cancelTests() {
    for (const check of inFlight.current.values()) check.abort();
    inFlight.current.clear();
    setTests({});
  }
  const changingSettings = action !== null;
  const repairModels = validModels(draft.models);
  const baseURL = normalizeBaseURL(draft.baseURL);
  const invalidBaseURL = Boolean(draft.baseURL.trim()) && !baseURL;
  const destination = baseURL ?? defaultBaseURL;
  const original = settings.baseURL ?? defaultBaseURL;

  useLayoutEffect(() => {
    const checks = inFlight.current;
    const element = dialog.current!;
    const previous = document.activeElement;
    mounted.current = true;
    element.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => {
      mounted.current = false;
      for (const check of checks.values()) check.abort();
      checks.clear();
      const focused = document.activeElement;
      if (element.open) element.close();
      if (previous instanceof HTMLElement && previous.isConnected &&
          (focused === document.body || element.contains(focused))) previous.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const previous = latestSettings.current;
    latestSettings.current = settings;
    if (sameSettings(previous, settings)) return;
    setConfirmation(null);
    approvedTarget.current = typedFor.current = undefined;
    nextModel.current = Math.max(settings.models.length, 1);
    setDraft(createDraft(settings));
    cancelTests();
    if (keyInput.current) keyInput.current.value = '';
  }, [settings]);

  useLayoutEffect(() => {
    const field = focusAfterEdit.current;
    if (!field) return;
    focusAfterEdit.current = null;
    const control = form.current?.elements.namedItem(field);
    if (control instanceof HTMLElement) control.focus();
  }, [draft.models]);

  useLayoutEffect(() => {
    const field = notice?.field;
    if (action || !field) return;
    if (field === 'repairReasoningEffort') {
      form.current?.querySelector<HTMLButtonElement>('.settings-repair-effort [role="combobox"]')?.focus();
      return;
    }
    const control = form.current?.elements.namedItem(field);
    if (control instanceof HTMLElement) control.focus();
    else if (control instanceof RadioNodeList) {
      const selected = Array.from(control).find(item => item instanceof HTMLInputElement && item.checked) ?? control.item(0);
      if (selected instanceof HTMLInputElement) selected.focus();
    }
  }, [action, notice]);

  function dismiss() {
    if (!activeAction.current) onClose();
  }

  function begin(next: Action) {
    if (activeAction.current) return false;
    cancelTests();
    activeAction.current = next;
    setAction(next);
    setNotice(null);
    return true;
  }

  function finish() {
    activeAction.current = null;
    if (mounted.current) setAction(null);
  }

  function invalid(text: string, field?: string) {
    setNotice({ kind: 'error', text, field });
  }

  function issueField(field: string, index: number | undefined, rows: readonly ModelRow[]) {
    if (field === 'model' || field === 'models') {
      const row = field === 'model' ? rows[0] : index === undefined ? undefined : rows[index];
      return row ? `model-${row.id}` : 'add-model';
    }
    if (field === 'repairModel' || field === 'repairReasoningEffort') {
      if (!draft.repairEnabled) return 'repairEnabled';
      if (repairModels.length === 0) return 'add-model';
    }
    if (!draft.repairEnabled && repairFields.some(item => item.name === field)) return 'repairEnabled';
    if (settingsIssueFields.has(field)) return field;
  }

  function invalidIssue({ field, message, index }: SettingsIssue, rows: readonly ModelRow[]) {
    invalid(message, issueField(field, index, rows));
  }

  function clearFields(...fields: string[]) {
    setNotice(previous => previous?.field && fields.includes(previous.field) ? null : previous);
  }

  function addModel() {
    if (draft.models.length >= modelLimit) return;
    const id = nextModel.current++;
    focusAfterEdit.current = `model-${id}`;
    clearFields('add-model');
    setDraft(previous => ({ ...previous, models: [...previous.models, { id, value: '' }] }));
  }

  function removeModel(id: number, index: number) {
    const neighbor = draft.models[index + 1] ?? draft.models[index - 1];
    focusAfterEdit.current = neighbor ? `model-${neighbor.id}` : 'add-model';
    clearFields(`model-${id}`, 'repairModel', 'repairReasoningEffort');
    setDraft(previous => withRepairSelection({ ...previous, models: previous.models.filter(row => row.id !== id) }));
    cancelRow(id);
  }

  function changeModel(id: number, value: string) {
    clearFields(`model-${id}`, 'repairModel', 'repairReasoningEffort', 'add-model');
    cancelRow(id);
    setDraft(previous => withRepairSelection({
      ...previous, models: previous.models.map(row => row.id === id ? { id, value } : row),
    }));
  }

  function changeBaseURL(value: string) {
    approvedTarget.current = undefined;
    clearFields('baseURL', 'apiKey');
    cancelTests();
    setDraft(previous => ({ ...previous, baseURL: value }));
  }

  // 两个操作都在点击时读取当前草稿。仅完全留空时才允许沿用已保存的密钥。
  function readConnection() {
    const raw = keyInput.current?.value ?? '';
    return { baseURL: draft.baseURL, ...(raw && { apiKey: raw.trim() }) };
  }

  function authorize(apiKey: string | undefined, row?: ModelRow): KeyReuse | false | undefined {
    if (!apiKey && !settings.hasApiKey) return;
    const from = apiKey ? typedFor.current ?? original : original;
    if (from === destination) return;
    if (approvedTarget.current !== destination) {
      setConfirmation({ from, to: destination, row });
      return false;
    }
    if (apiKey) return;
    if (!settings.keyRevision) {
      invalid('请重新打开设置以确认当前密钥。', 'apiKey');
      return false;
    }
    return { from, to: destination, revision: settings.keyRevision };
  }

  async function testModel(row: ModelRow) {
    const { id, value } = row;
    if (activeAction.current || inFlight.current.has(id)) return;
    const checked = validateSettingsTest({ action: 'test', model: value.trim(), ...readConnection() });
    if (!checked.ok) return invalidIssue(checked.issue, [row]);
    const { action: _action, ...connection } = checked.value;
    const { apiKey } = connection;
    if (!apiKey && !settings.hasApiKey) return invalid('请先输入 API 密钥，再测试连接。', 'apiKey');
    const reuseKey = authorize(apiKey, row);
    if (reuseKey === false) return;
    const check = new AbortController();
    inFlight.current.set(id, check);
    setNotice(null);
    setTest(id, { state: 'pending' });
    try {
      await onTest({ ...connection, ...(reuseKey && { reuseKey }) }, check.signal);
      if (inFlight.current.get(id) === check) setTest(id, {
        state: 'settled', kind: 'success', text: '连接成功，可读取模型信息。生成能力需以实际响应为准。',
      });
    } catch (error) {
      if (inFlight.current.get(id) === check) {
        const field = error instanceof SettingsRequestError && error.field ? issueField(error.field, error.index, [row]) : undefined;
        const text = errorText(error, '连接失败，请检查模型 ID 和 API 密钥。', apiKey);
        if (field) invalid(text, field);
        setTest(id, { state: 'settled', kind: 'error', text, field });
      }
    } finally {
      if (inFlight.current.get(id) === check) inFlight.current.delete(id);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeAction.current) return;
    const rows = draft.models.filter(row => row.value.trim());
    const { repairModel, repairReasoningEffort } = draft;
    const limits: Partial<Pick<ModelSettings, NumberName>> = {};
    for (const field of numberFields) {
      if (!draft.repairEnabled && field.name.startsWith('repair')) {
        const value = settings[field.name];
        if (value !== undefined) limits[field.name] = value;
        continue;
      }
      const raw = draft.limits[field.name];
      const input = form.current?.elements.namedItem(field.name);
      if (input instanceof HTMLInputElement && input.validity.badInput) limits[field.name] = Number.NaN;
      else if (raw) limits[field.name] = /^\d+$/u.test(raw) ? Number(raw) : Number.NaN;
    }
    const checked = validateSettingsUpdate({ models: rows.map(row => row.value.trim()), repairEnabled: draft.repairEnabled, ...limits,
      ...(repairModel && { repairModel }), ...(repairReasoningEffort && { repairReasoningEffort }),
      ...readConnection() });
    if (!checked.ok) return invalidIssue(checked.issue, rows);
    if (draft.repairEnabled && !repairModel) return invalid('启用自动修复需要至少一个有效的模型 ID。', 'add-model');
    const update = checked.value;
    const reuseKey = authorize(update.apiKey ?? undefined);
    if (reuseKey === false) return;
    if (!begin('save')) return;
    try {
      if (reuseKey) await onSave(update, reuseKey);
      else await onSave(update);
      if (mounted.current) {
        if (keyInput.current) keyInput.current.value = '';
        onClose();
      }
    } catch (error) {
      if (mounted.current) {
        const field = error instanceof SettingsRequestError && error.field ? issueField(error.field, error.index, rows) : undefined;
        invalid(errorText(error, '保存失败，请重试。', update.apiKey ?? undefined), field);
      }
    } finally {
      finish();
    }
  }

  async function importSettings() {
    if (!begin('import')) return;
    try {
      await onImport();
      if (mounted.current) {
        const current = latestSettings.current;
        nextModel.current = Math.max(current.models.length, 1);
        setDraft(createDraft(current));
        cancelTests();
        if (keyInput.current) keyInput.current.value = '';
        setNotice({ kind: 'success', text: '已导入旧设置。' });
      }
    } catch (error) {
      if (mounted.current) setNotice({ kind: 'error', text: errorText(error, '无法导入旧设置，请重试。', keyInput.current?.value.trim()) });
    } finally {
      finish();
    }
  }

  function numericField(field: NumberField) {
    const id = `${scope}-${field.name}`;
    return (
      <div key={field.name} className="settings-field" data-hint-anchor="">
        <div className="settings-number-label">
          <label htmlFor={id}>{field.label}</label>
          <MetricHint label={field.label} iconOnly>{field.detail}</MetricHint>
        </div>
        <div className="settings-number">
          <input id={id} name={field.name} type="number" min={1} max={'max' in field ? field.max : undefined} step={1}
            inputMode="numeric" placeholder={field.hint} value={draft.limits[field.name]}
            aria-describedby={'unit' in field ? `${id}-unit` : undefined}
            aria-invalid={notice?.field === field.name || undefined}
            onChange={event => {
              const value = event.currentTarget.value;
              clearFields(field.name);
              setDraft(previous => ({ ...previous, limits: { ...previous.limits, [field.name]: value } }));
            }} />
          {'unit' in field && <span id={`${id}-unit`}>{field.unit}</span>}
        </div>
      </div>
    );
  }

  return (
    <dialog className="settings-dialog" ref={dialog} aria-labelledby={`${scope}-title`} onCancel={event => {
      event.preventDefault();
      dismiss();
    }}>
      <form className="settings-form" ref={form} onSubmit={save} noValidate autoComplete="off">
        <header className="settings-header">
          <h2 id={`${scope}-title`} ref={heading} tabIndex={-1}>模型设置</h2>
          <button className="settings-icon settings-close" type="button" aria-label="关闭设置" disabled={changingSettings} onClick={dismiss}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="settings-body">
          <fieldset className="settings-fields" disabled={action !== null}>
            <section className="settings-section" aria-labelledby={`${scope}-models`}>
              <div className="settings-section-heading">
                <h3 id={`${scope}-models`}>模型与密钥</h3>
                <p className="settings-help settings-required-key" id={`${scope}-real-required`}>
                  <RequiredMark /> 真实模式必填
                </p>
              </div>
              <div className="settings-section-content">
                <div className="settings-field">
                  <label htmlFor={`${scope}-base-url`}>API 根地址</label>
                  <input id={`${scope}-base-url`} name="baseURL" type="url" autoComplete="off"
                    autoCapitalize="none" spellCheck={false} placeholder="https://api.example.com/v1"
                    value={draft.baseURL} aria-describedby={`${scope}-base-url-help`}
                    aria-invalid={notice?.field === 'baseURL' || undefined}
                    onChange={event => changeBaseURL(event.currentTarget.value)} />
                  <p className="settings-help" id={`${scope}-base-url-help`}>
                    留空使用 OpenAI 官方接口。第三方服务需兼容 Responses API。
                  </p>
                </div>
                <div className="settings-field">
                  <label className="settings-required-label" htmlFor={`${scope}-key`}>API 密钥<RequiredMark /></label>
                  <input id={`${scope}-key`} ref={keyInput} name="apiKey" type="password" autoComplete="new-password"
                    autoCapitalize="none" spellCheck={false} maxLength={2048}
                    aria-describedby={`${scope}-real-required ${scope}-key-help`} aria-invalid={notice?.field === 'apiKey' || undefined}
                    placeholder={settings.hasApiKey ? storedKeyPlaceholder : '输入 API 密钥'}
                    onChange={() => {
                      typedFor.current = invalidBaseURL ? '输入密钥时地址无效' : destination;
                      approvedTarget.current = undefined;
                      clearFields('apiKey');
                      cancelTests();
                    }} />
                  <p className="settings-help" id={`${scope}-key-help`}>
                    {!settings.hasApiKey ? '密钥仅存本机，可稍后填写。'
                      : original === destination ? '输入新密钥即可测试，保存后替换原密钥。' : '输入新密钥，或留空并确认沿用原密钥。'}
                  </p>
                </div>
                <div className="settings-model-list">
                  <div className="settings-model-list-header">
                    <span className="settings-required-label">模型 ID<RequiredMark /></span>
                    <button className="settings-button" data-kind="quiet" name="add-model" type="button"
                      disabled={draft.models.length >= modelLimit} onClick={addModel}>
                      <Plus size={16} aria-hidden="true" /> 添加模型
                    </button>
                  </div>
                  <p className="settings-help" id={`${scope}-model-help`}>至少填写一个，首个为默认模型。</p>
                  {draft.models.map((row, index) => (
                    <div key={row.id} className="settings-model-row">
                      <div className="settings-model-controls">
                        <input name={`model-${row.id}`} aria-label={`模型 ID ${index + 1}`} type="text" maxLength={128}
                          autoCapitalize="none" spellCheck={false} placeholder="输入模型 ID" value={row.value}
                          aria-describedby={`${scope}-model-help`}
                          aria-invalid={notice?.field === `model-${row.id}` || undefined}
                          onChange={event => changeModel(row.id, event.currentTarget.value)} />
                        <ConnectionButton result={tests[row.id]} disabled={!row.value.trim()}
                          onTest={() => { void testModel(row); }} />
                        <button className="settings-icon" type="button" aria-label={`移除模型 ${index + 1}`}
                          onClick={() => removeModel(row.id, index)}>
                          <X size={17} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {draft.models.length > 0 && <p className="settings-help">连通测试只检查模型信息读取权限。</p>}
                </div>
              </div>
            </section>
            <section className="settings-section" aria-labelledby={`${scope}-request`}>
              <h3 id={`${scope}-request`}>请求限制</h3>
              <div className="settings-section-content settings-number-grid">
                {requestFields.map(numericField)}
              </div>
            </section>
            <section className="settings-section" aria-labelledby={`${scope}-repair`}>
              <h3 id={`${scope}-repair`}>自动修复</h3>
              <div className="settings-section-content">
                <label className="settings-switch">
                  <span>启用自动修复</span>
                  <input type="checkbox" role="switch" name="repairEnabled" checked={draft.repairEnabled}
                    aria-invalid={notice?.field === 'repairEnabled' || undefined}
                    aria-describedby={`${scope}-repair-help`} onChange={event => {
                      const repairEnabled = event.currentTarget.checked;
                      setDraft(previous => withRepairSelection({ ...previous, repairEnabled }));
                      setNotice(null);
                    }} />
                </label>
                <p className="settings-help" id={`${scope}-repair-help`}>出错时可再次调用模型，可能产生额外费用。</p>
                {draft.repairEnabled && (
                  <div className="settings-repair-fields">
                    <fieldset className="settings-repair-model" role="radiogroup" aria-labelledby={`${scope}-repair-model`}
                      aria-describedby={`${scope}-repair-model-help`} aria-invalid={notice?.field === 'repairModel' || undefined}>
                      <legend id={`${scope}-repair-model`}>修复模型 ID</legend>
                      {repairModels.length > 0 && <div className="settings-repair-options">
                        {repairModels.map(model => (
                          <label className="settings-repair-option" key={model}>
                            <input type="radio" name="repairModel" value={model} checked={draft.repairModel === model}
                              onChange={() => {
                                clearFields('repairModel', 'repairReasoningEffort');
                                setDraft(previous => ({ ...previous, repairModel: model, repairReasoningEffort: defaultReasoningEffort }));
                              }} />
                            <span>{model}</span>
                          </label>
                        ))}
                      </div>}
                      <p className="settings-help" id={`${scope}-repair-model-help`}>
                        {repairModels.length ? '从上方已添加的模型中选择。' : '请先在上方添加有效的模型 ID。'}
                      </p>
                    </fieldset>
                    <div className="settings-repair-effort" aria-invalid={notice?.field === 'repairReasoningEffort' || undefined}>
                      <Select label="修复推理强度" description="修复请求单独使用此档位。"
                        options={repairEffortOptions} value={draft.repairReasoningEffort ?? defaultReasoningEffort}
                        disabled={!draft.repairModel || changingSettings} onChange={value => {
                          if (!isReasoningEffort(value)) return;
                          clearFields('repairReasoningEffort');
                          setDraft(previous => ({ ...previous, repairReasoningEffort: value }));
                        }} />
                    </div>
                    <div className="settings-number-grid">{repairFields.map(numericField)}</div>
                  </div>
                )}
              </div>
            </section>
          </fieldset>
        </div>
        <footer className="settings-footer">
          {notice && <Feedback notice={notice} />}
          <div className="settings-footer-actions">
            {settings.canImport && (
              <button className="settings-button settings-import" data-kind="quiet" type="button" disabled={action !== null}
                onClick={() => { void importSettings(); }}>
                <ArrowDownToLine size={16} aria-hidden="true" /> {action === 'import' ? '正在导入…' : '导入旧设置'}
              </button>
            )}
            <div className="settings-footer-primary">
              <button className="settings-button" type="button" disabled={changingSettings} onClick={dismiss}>取消</button>
              <button className="settings-button" data-kind="primary" type="submit" disabled={action !== null}>
                {action === 'save' ? '正在保存…' : '保存设置'}
              </button>
            </div>
          </div>
        </footer>
      </form>
      {confirmation && <ConfirmKeyReuse change={confirmation} onDecide={choice => {
        setConfirmation(null);
        if (choice === 'replace') {
          approvedTarget.current = undefined;
          keyInput.current?.focus();
          keyInput.current?.select();
        } else if (choice === 'reuse' && confirmation.to === destination) {
          approvedTarget.current = destination;
          if (confirmation.row) void testModel(confirmation.row);
          else form.current?.requestSubmit();
        }
      }} />}
    </dialog>
  );
}
