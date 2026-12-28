import { choiceOptions, type ChoiceOption, type UINode } from '@iui/protocol';
import { formatNumber } from './format-number';
import { useCopyEntryRef, useCopyNumberRef } from './copy-scope';
import { Minus, Plus } from 'lucide-react';
import { useId } from 'react';
import './form-controls.css';

type ControlSize = Extract<UINode, { type: 'Switch' }>['props']['size'];
type ControlProps<Value> = { label: string; size?: ControlSize; disabled?: boolean; onChange: (value: Value) => void };

type SwitchProps = ControlProps<boolean> & { checked: boolean };

export function Switch({ label, checked, size, disabled, onChange }: SwitchProps) {
  return (
    <label className="iui-switch" data-size={size} data-disabled={disabled}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.checked);
        }}
      />
      <span className="iui-switch-track" aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

type TextareaProps = ControlProps<string> & Pick<Extract<UINode, { type: 'Textarea' }>['props'],
  'value' | 'placeholder' | 'rows' | 'monospace'>;

export function Textarea({ label, value, size, rows, placeholder, disabled, onChange, monospace }: TextareaProps) {
  const id = useId();
  const copyRef = useCopyEntryRef<HTMLTextAreaElement>(value);

  return (
    <div className="iui-field" data-size={size} data-disabled={disabled}>
      <label htmlFor={id}>{label}</label>
      <textarea
        ref={copyRef}
        className="iui-textarea"
        id={id}
        rows={rows ?? 3}
        data-rows={rows}
        data-monospace={monospace}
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

type ChoiceProps = ControlProps<string> & { value: string; options: readonly string[] | readonly ChoiceOption[] };
type RadioGroupProps = ChoiceProps & Pick<Extract<UINode, { type: 'RadioGroup' }>['props'], 'orientation'>;
type SegmentedControlProps = ChoiceProps & Pick<Extract<UINode, { type: 'SegmentedControl' }>['props'], 'fullWidth'>;
type ChoiceControlProps =
  | (RadioGroupProps & { segmented: false; fullWidth?: never })
  | (SegmentedControlProps & { segmented: true; orientation?: never });

function ChoiceControl({ label, value, options, size, disabled, onChange, segmented, orientation, fullWidth }: ChoiceControlProps) {
  const name = useId();

  return (
    <fieldset
      className="iui-choice"
      role="radiogroup"
      data-segmented={segmented}
      data-size={size}
      data-orientation={orientation}
      aria-orientation={orientation}
      data-full-width={fullWidth}
      disabled={disabled}
    >
      <legend>{label}</legend>
      <div className="iui-choice-options">
        {choiceOptions(options).map(({ label: optionLabel, value: option }) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={(event) => {
                if (!disabled && event.currentTarget.checked) onChange(option);
              }}
            />
            <span>{optionLabel}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function RadioGroup(props: RadioGroupProps) {
  return <ChoiceControl {...props} segmented={false} />;
}

export function SegmentedControl(props: SegmentedControlProps) {
  return <ChoiceControl {...props} segmented />;
}

type StepperProps = ControlProps<number> & { value: number; min: number; max: number };

export function Stepper({ label, value, min, max, size, disabled, onChange }: StepperProps) {
  const labelId = useId();
  const copyRef = useCopyNumberRef<HTMLOutputElement>(value);
  const atMinimum = value <= min;
  const atMaximum = value >= max;

  return (
    <div className="iui-stepper" role="group" aria-labelledby={labelId} data-size={size} data-disabled={disabled}>
      <span id={labelId}>{label}</span>
      <div className="iui-stepper-control">
        <button type="button" aria-label={`减少${label}`} disabled={disabled || atMinimum} onClick={() => onChange(value - 1)}>
          <Minus aria-hidden="true" focusable="false" />
        </button>
        <output ref={copyRef} aria-labelledby={labelId}>{formatNumber(value)}</output>
        <button type="button" aria-label={`增加${label}`} disabled={disabled || atMaximum} onClick={() => onChange(value + 1)}>
          <Plus aria-hidden="true" focusable="false" />
        </button>
      </div>
    </div>
  );
}
