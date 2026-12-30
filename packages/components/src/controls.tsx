import { effectiveSliderStep, type UINode } from '@iui/protocol';
import { formatNumber } from './format-number';
import { useCopyEntryRef, useCopyNumberRef } from './copy-scope';
import type { CSSProperties } from 'react';
import { IconGlyph } from './content';
import { ControlDescription, useControlDescription } from './control-description';
import './control-variants.css';

type SliderAppearance = Pick<Extract<UINode, { type: 'Slider' }>['props'],
  'size' | 'tone' | 'step' | 'prefix' | 'unit' | 'showBounds' | 'description'>;
type ControlSize = SliderAppearance['size'];

type SliderProps = SliderAppearance & {
  label: string;
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
};

export function Slider({ label, min, max, value, size, tone, step, prefix, unit, showBounds = true, disabled, description, onChange }: SliderProps) {
  const { id, descriptionId } = useControlDescription(description);
  const copyRef = useCopyNumberRef<HTMLOutputElement>(value, undefined, unit, prefix);
  const span = max - min;
  const progress = Number.isFinite(span)
    ? (value - min) / span
    : (value / 2 - min / 2) / (max / 2 - min / 2);
  // 有小数时允许任意步长，避免原生滑块舍入已校验的值。
  const inputStep = effectiveSliderStep(min, max, value, step) ?? 'any';
  const displayValue = `${prefix ?? ''}${formatNumber(value)}${unit ? ` ${unit}` : ''}`;
  const style = { '--iui-slider-ratio': progress } as CSSProperties;

  return (
    <div className="iui-slider" data-size={size} data-tone={tone} data-disabled={disabled}>
      <div className="iui-slider-header">
        <label htmlFor={id}>{label}</label>
        <output ref={copyRef} className="iui-slider-value" htmlFor={id} aria-live="off">{displayValue}</output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={inputStep}
        value={value}
        aria-describedby={descriptionId}
        aria-valuetext={prefix || unit || !Number.isInteger(value) ? displayValue : undefined}
        disabled={disabled}
        style={style}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.valueAsNumber);
        }}
      />
      {showBounds && (
        <div className="iui-slider-range" aria-hidden="true">
          <span>{formatNumber(min)}</span>
          <span>{formatNumber(max)}</span>
        </div>
      )}
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
    </div>
  );
}

type ButtonAppearance = Pick<Extract<UINode, { type: 'Button' }>['props'], 'size' | 'variant' | 'icon' | 'fullWidth' | 'tone' | 'radius'>;

type ButtonProps = ButtonAppearance & {
  label: string;
  disabled?: boolean;
  onClick: () => void;
};

export function Button({ label, size, variant, icon, fullWidth, tone, radius, disabled, onClick }: ButtonProps) {
  return (
    <button
      type="button"
      className="iui-button"
      data-size={size}
      data-variant={variant}
      data-icon={icon}
      data-full-width={fullWidth}
      data-tone={tone}
      data-radius={radius}
      disabled={disabled}
      onClick={() => onClick()}
    >
      {icon && <IconGlyph name={icon} />}{label}
    </button>
  );
}

type InputProps = Pick<Extract<UINode, { type: 'Input' }>['props'], 'description' | 'inputMode' | 'radius'> & {
  label: string;
  value: string;
  size?: ControlSize;
  placeholder?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

export function Input({ label, value, size, placeholder, disabled, description, inputMode, radius, onChange }: InputProps) {
  const { id, descriptionId } = useControlDescription(description);
  const copyRef = useCopyEntryRef<HTMLInputElement>(value);

  return (
    <div className="iui-field" data-size={size} data-disabled={disabled}>
      <label htmlFor={id}>{label}</label>
      <input
        ref={copyRef}
        className="iui-input"
        id={id}
        type="text"
        inputMode={inputMode}
        data-radius={radius}
        aria-describedby={descriptionId}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.value);
        }}
      />
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
    </div>
  );
}

type CheckboxProps = Pick<Extract<UINode, { type: 'Checkbox' }>['props'], 'description' | 'strikeThrough'> & {
  label: string;
  checked: boolean;
  size?: ControlSize;
  disabled?: boolean;
  onChange: (value: boolean) => void;
};

export function Checkbox({ label, checked, size, disabled, onChange, description, strikeThrough }: CheckboxProps) {
  const { id, descriptionId } = useControlDescription(description);
  const labelId = `${id}-label`;

  return (
    <label className="iui-checkbox" data-size={size} data-disabled={disabled} data-strike-through={strikeThrough}>
      <span className="iui-checkbox-control">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          onChange={(event) => {
            if (!disabled) onChange(event.currentTarget.checked);
          }}
        />
        <IconGlyph name="check" />
      </span>
      <span className="iui-checkbox-copy">
        <span id={labelId}>{label}</span>
        {description && <span className="iui-checkbox-description" id={descriptionId}>{description}</span>}
      </span>
    </label>
  );
}

export { Select } from './Select';
