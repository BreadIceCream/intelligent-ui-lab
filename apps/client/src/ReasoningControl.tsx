import { reasoningEfforts, type ReasoningEffort } from '@iui/protocol';
import type { CSSProperties } from 'react';
import { effortHint } from './reasoning';
import './reasoning-control.css';

type Props = {
  label: string;
  value: ReasoningEffort;
  onChange: (effort: ReasoningEffort) => void;
};

const count = reasoningEfforts.length;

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

export function ReasoningControl({ label, value, onChange }: Props) {
  const level = reasoningEfforts.indexOf(value) + 1;
  const style = { '--level': (level - 1) / (count - 1) } as CSSProperties;

  return (
    <div className="reasoning-control" style={style}>
      <input type="range" min={1} max={count} step={1} value={level} aria-label={label} aria-valuetext={effortHint(value)}
        onChange={event => {
          const next = reasoningEfforts[event.currentTarget.valueAsNumber - 1];
          if (next && next !== value) onChange(next);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') event.preventDefault();
        }} />
      <div className="reasoning-track" aria-hidden="true">
        <div className="reasoning-fill" />
        <div className="reasoning-stops">
          {reasoningEfforts.map(option => <i key={option} />)}
        </div>
        <div className="reasoning-thumb"><EffortGauge level={level} /></div>
      </div>
    </div>
  );
}
