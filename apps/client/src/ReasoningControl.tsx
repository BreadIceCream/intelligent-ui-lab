import { reasoningEfforts, type ReasoningEffort } from '@iui/protocol';
import { useId, useRef } from 'react';
import { effortHint, effortLabel } from './reasoning';
import './reasoning-control.css';

type Props = {
  label: string;
  model?: string;
  value?: ReasoningEffort;
  onChange: (effort?: ReasoningEffort) => void;
  disabled?: boolean;
  name?: string;
};

export function ReasoningControl({ label, model, value, onChange, disabled, name }: Props) {
  const id = useId();
  const inactive = disabled || !model;
  const selected = useRef<HTMLInputElement>(null);

  function reset() {
    // 重置按钮随选择清除而消失。把键盘焦点还给刚才的单选项。
    selected.current?.focus({ preventScroll: true });
    onChange(undefined);
  }

  return (
    <div className="reasoning-control" role="radiogroup" aria-labelledby={id}>
      <div className="reasoning-heading">
        <strong id={id}>{label}</strong>
        {value ? (
          <button type="button" disabled={inactive} onClick={reset}>恢复默认</button>
        ) : <span>{model ? '模型默认' : '请先选择模型'}</span>}
      </div>
      <div className="reasoning-options">
        {reasoningEfforts.map(option => (
          <label key={option} title={effortHint(option)}>
            <input type="radio" ref={option === value ? selected : undefined} name={name ?? `${id}-effort`} value={option}
              disabled={inactive} checked={value === option} onChange={() => onChange(option)} />
            <span>{effortLabel(option)}<small aria-hidden="true">{option}</small></span>
          </label>
        ))}
      </div>
    </div>
  );
}
