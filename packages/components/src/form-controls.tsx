import { choiceOptions, type ChoiceOption, type UINode } from '@iui/protocol';
import { formatNumber } from './format-number';
import { useCopyEntryRef, useCopyNumberRef } from './copy-scope';
import { ControlDescription, useControlDescription } from './control-description';
import { Minus, Plus } from 'lucide-react';
import './form-controls.css';

type ControlProps<Value> = Pick<Extract<UINode, { type: 'Switch' }>['props'], 'label' | 'size' | 'description'> & {
  disabled?: boolean;
  onChange: (value: Value) => void;
};

type SwitchProps = ControlProps<boolean> & { checked: boolean };

export function Switch({ label, checked, size, disabled, description, onChange }: SwitchProps) {
  const { id, descriptionId } = useControlDescription(description);
  return (
    <label className="iui-switch" data-size={size} data-disabled={disabled}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-labelledby={id}
        aria-describedby={descriptionId}
        onChange={(event) => {
          if (!disabled) onChange(event.currentTarget.checked);
        }}
      />
      <span className="iui-switch-track" aria-hidden="true" />
      <span className="iui-switch-copy">
        <span id={id}>{label}</span>
        <ControlDescription id={descriptionId}>{description}</ControlDescription>
      </span>
    </label>
  );
}

type TextareaProps = ControlProps<string> & Pick<Extract<UINode, { type: 'Textarea' }>['props'],
  'value' | 'placeholder' | 'rows' | 'monospace' | 'inputMode' | 'radius'>;

export function Textarea({ label, value, size, rows, placeholder, disabled, description, inputMode, radius, onChange, monospace }: TextareaProps) {
  const { id, descriptionId } = useControlDescription(description);
  const copyRef = useCopyEntryRef<HTMLTextAreaElement>(value);

  return (
    <div className="iui-field" data-size={size} data-disabled={disabled}>
      <label htmlFor={id}>{label}</label>
      <textarea
        ref={copyRef}
        className="iui-textarea"
        id={id}
        inputMode={inputMode}
        aria-describedby={descriptionId}
        rows={rows ?? 3}
        data-radius={radius}
        data-rows={rows}
        data-monospace={monospace}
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

type ChoiceProps = ControlProps<string> & { value: string; options: readonly string[] | readonly ChoiceOption[] };
type RadioGroupProps = ChoiceProps & Pick<Extract<UINode, { type: 'RadioGroup' }>['props'], 'orientation'>;
type SegmentedControlProps = ChoiceProps & Pick<Extract<UINode, { type: 'SegmentedControl' }>['props'], 'fullWidth'>;
type ChoiceControlProps =
  | (RadioGroupProps & { segmented: false; fullWidth?: never })
  | (SegmentedControlProps & { segmented: true; orientation?: never });

function ChoiceControl({ label, value, options, size, disabled, description, onChange, segmented, orientation, fullWidth }: ChoiceControlProps) {
  const { id, descriptionId } = useControlDescription(description);

  return (
    <fieldset
      className="iui-choice"
      role="radiogroup"
      data-segmented={segmented}
      data-size={size}
      data-orientation={orientation}
      aria-orientation={orientation}
      aria-describedby={descriptionId}
      data-full-width={fullWidth}
      disabled={disabled}
    >
      <legend>{label}</legend>
      <div className="iui-choice-options">
        {choiceOptions(options).map(({ label: optionLabel, value: option }) => (
          <label key={option}>
            <input
              type="radio"
              name={id}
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
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
    </fieldset>
  );
}

export function RadioGroup(props: RadioGroupProps) {
  return <ChoiceControl {...props} segmented={false} />;
}

export function SegmentedControl(props: SegmentedControlProps) {
  return <ChoiceControl {...props} segmented />;
}

type StepperProps = ControlProps<number> & Pick<Extract<UINode, { type: 'Stepper' }>['props'], 'value' | 'min' | 'max' | 'radius'>;

export function Stepper({ label, value, min, max, size, disabled, description, radius, onChange }: StepperProps) {
  const { id, descriptionId } = useControlDescription(description);
  const copyRef = useCopyNumberRef<HTMLOutputElement>(value);
  const atMinimum = value <= min;
  const atMaximum = value >= max;

  return (
    <div className="iui-stepper" role="group" aria-labelledby={id} aria-describedby={descriptionId} data-size={size} data-disabled={disabled}>
      <span id={id}>{label}</span>
      <div className="iui-stepper-control" data-radius={radius}>
        <button type="button" aria-label={`减少${label}`} disabled={disabled || atMinimum} onClick={() => onChange(value - 1)}>
          <Minus aria-hidden="true" focusable="false" />
        </button>
        <output ref={copyRef} aria-labelledby={id}>{formatNumber(value)}</output>
        <button type="button" aria-label={`增加${label}`} disabled={disabled || atMaximum} onClick={() => onChange(value + 1)}>
          <Plus aria-hidden="true" focusable="false" />
        </button>
      </div>
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
    </div>
  );
}
