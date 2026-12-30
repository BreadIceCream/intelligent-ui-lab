import { reasoningEfforts, type ReasoningEffort } from '@iui/protocol';
import { Sparkles } from 'lucide-react';
import type { CSSProperties } from 'react';
import { effortHint } from './reasoning';
import './reasoning-control.css';

type Props = {
  label: string;
  model: string;
  value?: ReasoningEffort;
  onChange: (effort?: ReasoningEffort) => void;
  disabled?: boolean;
};

const count = reasoningEfforts.length;
const middle = Math.ceil(count / 2);

function EffortGauge({ level }: { level: number }) {
  const angle = -120 + 240 * (level - 1) / (count - 1);
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeWidth="1.8" aria-hidden="true">
      <path d="M4.21 16.5a9 9 0 1 1 15.58 0" opacity=".55" />
      <path d="M12 12V5.8" transform={`rotate(${angle} 12 12)`} />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

// 默认值由提供方决定。中间的中性手柄仅作起点，不会把默认值解释为 high。
export function ReasoningControl({ label, model, value, onChange, disabled }: Props) {
  const level = value ? reasoningEfforts.indexOf(value) + 1 : middle;
  const style = { '--level': (level - 1) / (count - 1) } as CSSProperties;
  const hint = value ? effortHint(value) : '模型默认';
  const choose = (input: HTMLInputElement) => {
    const choice = reasoningEfforts[input.valueAsNumber - 1];
    if (!disabled && model && choice && choice !== value) onChange(choice);
  };

  return (
    <div className="reasoning-control" data-auto={value === undefined} style={style}>
      <input type="range" min={1} max={count} step={1} value={level} aria-label={label} aria-valuetext={hint}
        title={hint} disabled={disabled || !model}
        onChange={event => choose(event.currentTarget)}
        // 原生滑杆点中起始位置不会派发 change。用户主动确认当前位置也应选中这一档。
        onPointerUp={event => {
          if (!value && event.button === 0 && event.isPrimary) choose(event.currentTarget);
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          choose(event.currentTarget);
        }} />
      <div className="reasoning-track" aria-hidden="true">
        <div className="reasoning-fill" />
        <div className="reasoning-stops">
          {reasoningEfforts.map(option => <i key={option} />)}
        </div>
        <div className="reasoning-thumb">
          {value ? <EffortGauge level={level} /> : <Sparkles size={18} strokeWidth={1.7} />}
        </div>
      </div>
    </div>
  );
}
