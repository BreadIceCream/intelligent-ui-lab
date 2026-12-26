import type { UINode } from '@iui/protocol';
import { useId, type CSSProperties } from 'react';
import { IconGlyph } from './content';
import './control-variants.css';

type SliderAppearance = Pick<Extract<UINode, { type: 'Slider' }>['props'], 'size' | 'tone' | 'step'>;
type ControlSize = SliderAppearance['size'];

type SliderProps = SliderAppearance & {
  label: string;
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
};

export function Slider({ label, min, max, value, size, tone, step, disabled, onChange }: SliderProps) {
  const id = useId();
  const span = max - min;
  const progress = Number.isFinite(span)
    ? (value - min) / span
    : (value / 2 - min / 2) / (max / 2 - min / 2);
  // 有小数时允许任意步长，避免原生滑块舍入已校验的值。
  const inputStep = step ?? ([min, max, value].every(Number.isInteger) ? 1 : 'any');
  const style = { '--iui-slider-progress': `${progress * 100}%` } as CSSProperties;

  return (
    <div className="iui-slider" data-size={size} data-tone={tone} data-disabled={disabled}>
      <div className="iui-slider-header">
        <label htmlFor={id}>{label}</label>
        <output className="iui-slider-value" htmlFor={id} aria-live="off">{value}</output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={inputStep}
        value={value}
        disabled={disabled}
        style={style}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.valueAsNumber);
        }}
      />
      <div className="iui-slider-range" aria-hidden="true">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}

type ButtonAppearance = Pick<Extract<UINode, { type: 'Button' }>['props'], 'size' | 'variant' | 'icon' | 'fullWidth'>;

type ButtonProps = ButtonAppearance & {
  label: string;
  disabled?: boolean;
  onClick: () => void;
};

export function Button({ label, size, variant, icon, fullWidth, disabled, onClick }: ButtonProps) {
  return (
    <button
      type="button"
      className="iui-button"
      data-size={size}
      data-variant={variant}
      data-icon={icon}
      data-full-width={fullWidth}
      disabled={disabled}
      onClick={() => onClick()}
    >
      {icon ? <><IconGlyph name={icon} /><span>{label}</span></> : label}
    </button>
  );
}

type InputProps = {
  label: string;
  value: string;
  size?: ControlSize;
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

export function Input({ label, value, size, placeholder, disabled, onChange }: InputProps) {
  const id = useId();

  return (
    <div className="iui-field" data-size={size} data-disabled={disabled}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.value);
        }}
      />
    </div>
  );
}

type CheckboxProps = {
  label: string;
  checked: boolean;
  size?: ControlSize;
  disabled?: boolean;
  onChange: (value: boolean) => void;
};

export function Checkbox({ label, checked, size, disabled, onChange }: CheckboxProps) {
  return (
    <label className="iui-checkbox" data-size={size} data-disabled={disabled}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.checked);
        }}
      />
      <span>{label}</span>
    </label>
  );
}

export { Select } from './Select';
