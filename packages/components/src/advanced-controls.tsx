import { Combobox as BaseCombobox } from '@base-ui/react/combobox';
import { NumberField } from '@base-ui/react/number-field';
import { Slider as BaseSlider } from '@base-ui/react/slider';
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import { choiceOptions, effectiveSliderStep, sliderStepAlignment, type ChoiceOption, type UINode } from '@iui/protocol';
import { Check, ChevronDown, Minus, Plus, Search, X } from 'lucide-react';
import { useMemo, type ReactElement } from 'react';
import { useLayerContainer } from './layer-container';
import { formatNumber } from './format-number';
import { useCopyEntryRef } from './copy-scope';
import { ControlDescription, useControlDescription } from './control-description';
import './advanced-controls.css';

type NodeProps<Type extends UINode['type']> = Extract<UINode, { type: Type }>['props'];
type ChoiceList = readonly string[] | readonly ChoiceOption[];
type ControlProps<Type extends UINode['type'], Value> = Omit<NodeProps<Type>, 'disabled' | 'onChange'> & {
  disabled?: boolean;
  onChange: (value: Value) => void;
};
type NumberInputProps = ControlProps<'NumberInput', number>;
type RangeSliderProps = Omit<ControlProps<'RangeSlider', [number, number]>, 'value'> & { value: readonly number[] };
type ComboboxProps = Omit<ControlProps<'Combobox', string>, 'options'> & { options: ChoiceList };
type MultiSelectProps = Omit<ControlProps<'MultiSelect', string[]>, 'options' | 'value'> & {
  options: ChoiceList;
  value: readonly string[];
};
type TabsProps = Omit<ControlProps<'Tabs', string>, 'options'> & { options: ChoiceList; children: ReactElement[] };

const numberEntryFormat = { useGrouping: false, maximumSignificantDigits: 21 } as const;
const exactNumberDisplay = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 21 });

function numericLabel(value: number, prefix?: string, unit?: string) {
  return `${prefix ?? ''}${exactNumberDisplay.format(Object.is(value, -0) ? 0 : value)}${unit ? ` ${unit}` : ''}`;
}

function isAllowedNumber(value: number, min: number, max: number, step?: number) {
  return Number.isFinite(value) && value >= min && value <= max &&
    (step === undefined || sliderStepAlignment(min, max, value, step).value);
}

export function NumberInput(props: NumberInputProps) {
  return <NumberInputField {...props} />;
}

function NumberInputField({ label, value, size, disabled, onChange, min, max, step, unit, prefix,
  description, describedBy, radius }: NumberInputProps & { describedBy?: string }) {
  const { id, descriptionId } = useControlDescription(description);
  const copyRef = useCopyEntryRef<HTMLInputElement>(value);
  const largeStep = step === undefined || !Number.isFinite(step * 10) ? step : step * 10;
  return (
    <NumberField.Root id={id} className="iui-advanced-control iui-number-input" data-size={size}
      value={value} min={min} max={max} disabled={disabled} step={step ?? 'any'} smallStep={step} largeStep={largeStep}
      allowOutOfRange snapOnStep={step !== undefined} format={numberEntryFormat}
      onValueChange={next => {
        if (!disabled && next !== null && !Object.is(next, value) && isAllowedNumber(next, min, max, step)) onChange(next);
      }}>
      <label className="iui-advanced-label" htmlFor={id}>{label}</label>
      <NumberField.Group className="iui-number-group" data-radius={radius}>
        <NumberField.Decrement className="iui-number-step" aria-label={`减少${label}`}>
          <Minus aria-hidden="true" />
        </NumberField.Decrement>
        <div className="iui-number-entry">
          {prefix && <span aria-hidden="true">{prefix}</span>}
          <NumberField.Input ref={copyRef} className="iui-number-entry-field" role="spinbutton" aria-roledescription="数值输入"
            aria-describedby={descriptionId ?? describedBy}
            aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
            aria-valuetext={unit || prefix ? numericLabel(value, prefix, unit) : undefined} />
          {unit && <span aria-hidden="true">{unit}</span>}
        </div>
        <NumberField.Increment className="iui-number-step" aria-label={`增加${label}`}>
          <Plus aria-hidden="true" />
        </NumberField.Increment>
      </NumberField.Group>
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
    </NumberField.Root>
  );
}

function decimalPlaces(value: number) {
  const [coefficient, exponent = '0'] = value.toString().split('e');
  return (coefficient.split('.')[1]?.length ?? 0) - Number(exponent);
}

export function RangeSlider({ label, value, size, disabled, onChange, min, max, step, unit, prefix,
  tone, description, showBounds = true }: RangeSliderProps) {
  const { id, descriptionId } = useControlDescription(description);
  const [low, high] = value;
  const readings = useMemo(() => [{ value: low, unit, prefix }, { value: high, unit, prefix }], [low, high, unit, prefix]);
  const copyRef = useCopyEntryRef<HTMLOutputElement>(readings);
  const bounds = [min, max, low, high];
  const precision = Math.max(0, ...bounds.map(decimalPlaces));
  const inputStep = effectiveSliderStep(min, max, value, step);
  const sliderStep = inputStep ?? 10 ** -Math.max(2, precision);
  const span = max - min;
  // Base UI 的位置和步进计算使用普通浮点数。超出其数值范围时仍允许键入准确端点。
  const sliderSupported = Number.isFinite(span / sliderStep) && Math.max(precision, decimalPlaces(sliderStep)) <= 100;
  const describeValue = (_formatted: string, amount: number) => numericLabel(amount, prefix, unit);

  return (
    <div className="iui-advanced-control iui-range-control" role="group" aria-labelledby={id} aria-describedby={descriptionId}
      data-size={size} data-tone={tone} data-disabled={disabled}>
      <div className="iui-range-heading">
        <span id={id} className="iui-advanced-label">{label}</span>
        <output ref={copyRef} aria-live="off" className="iui-range-display">
          <span>{prefix}{formatNumber(low)}–{prefix}{formatNumber(high)}</span>
          {unit && <span className="iui-range-unit">{` ${unit}`}</span>}
        </output>
      </div>
      {sliderSupported ? (
        <BaseSlider.Root min={min} max={max} value={value} step={sliderStep} disabled={disabled}
          thumbCollisionBehavior="none"
          onValueChange={next => {
            const [start, end] = next;
            if (!disabled && start <= end && isAllowedNumber(start, min, max, inputStep) && isAllowedNumber(end, min, max, inputStep)) {
              if (!Object.is(start, low) || !Object.is(end, high)) onChange([start, end]);
            }
          }}>
          <BaseSlider.Control className="iui-range-track-control">
            <BaseSlider.Track className="iui-range-track">
              <BaseSlider.Indicator className="iui-range-indicator" />
              <BaseSlider.Thumb className="iui-range-thumb" index={0} aria-label={`${label}下限`}
                aria-describedby={descriptionId} getAriaValueText={describeValue} />
              <BaseSlider.Thumb className="iui-range-thumb" index={1} aria-label={`${label}上限`}
                aria-describedby={descriptionId} getAriaValueText={describeValue} />
            </BaseSlider.Track>
          </BaseSlider.Control>
        </BaseSlider.Root>
      ) : (
        <div className="iui-range-entries">
          <NumberInputField label={`${label}下限`} value={low} min={min} max={high} step={inputStep} {...{ disabled, size, unit, prefix }}
            describedBy={descriptionId}
            onChange={next => onChange([next, high])} />
          <NumberInputField label={`${label}上限`} value={high} min={low} max={max} step={inputStep} {...{ disabled, size, unit, prefix }}
            describedBy={descriptionId}
            onChange={next => onChange([low, next])} />
        </div>
      )}
      {showBounds && (
        <div className="iui-range-bounds" aria-hidden="true"><span>{formatNumber(min)}</span><span>{formatNumber(max)}</span></div>
      )}
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
    </div>
  );
}

function usePickerOptions(options: ChoiceList) {
  return useMemo(() => {
    const choices = choiceOptions(options);
    const labels = new Map(choices.map(option => [option.value, option.label]));
    const items = BaseCombobox.createItems(choices, {
      getLabel: option => option.label,
      getValue: option => option.value,
    });
    return { items, labels };
  }, [options]);
}

function ChoiceTrigger({ label }: { label: string }) {
  return (
    <BaseCombobox.Trigger className="iui-combobox-trigger" aria-label={`展开${label}选项`}>
      <ChevronDown aria-hidden="true" />
    </BaseCombobox.Trigger>
  );
}

const dismissClosedPicker: NonNullable<BaseCombobox.Input.Props['onKeyDown']> = event => {
  // 关闭的选择器保留选择，并让 Escape 交给外层浮层。
  if (event.key === 'Escape' && event.currentTarget.getAttribute('aria-expanded') === 'false') event.preventBaseUIHandler();
};

const keepPickerOpenOnInputPress: NonNullable<BaseCombobox.Input.Props['onMouseDown']> = event => {
  // 展开后再次点按仍可编辑，同时阻止 Base UI 安排迟到的打开动作。
  if (event.currentTarget.getAttribute('aria-expanded') === 'true') event.preventBaseUIHandler();
};

function ChoicePopup({ label, size, container }: {
  label: string;
  size?: ComboboxProps['size'];
  container: HTMLElement | ShadowRoot | undefined;
}) {
  return (
    <BaseCombobox.Portal container={container} data-iui-layer-scope="">
      <BaseCombobox.Positioner className="iui-combobox-positioner" positionMethod="fixed" align="start" sideOffset={4} collisionPadding={8}>
        <BaseCombobox.Popup className="iui-combobox-popup" data-size={size}>
          <BaseCombobox.Empty className="iui-combobox-empty">没有匹配的选项。</BaseCombobox.Empty>
          <BaseCombobox.List className="iui-combobox-list" aria-label={label}>
            {(option: ChoiceOption) => (
              <BaseCombobox.Item className="iui-combobox-option" key={option.value} value={option.value}>
                <BaseCombobox.ItemIndicator className="iui-combobox-indicator" aria-hidden="true">
                  <Check />
                </BaseCombobox.ItemIndicator>
                <span>{option.label}</span>
              </BaseCombobox.Item>
            )}
          </BaseCombobox.List>
        </BaseCombobox.Popup>
      </BaseCombobox.Positioner>
    </BaseCombobox.Portal>
  );
}

export function Combobox({ label, value, options, placeholder, size, disabled, description, radius, onChange }: ComboboxProps) {
  const { id, descriptionId } = useControlDescription(description);
  const { items, labels } = usePickerOptions(options);
  const { container, attachTrigger } = useLayerContainer();
  return (
    <BaseCombobox.Root items={items} value={value} disabled={disabled} highlightItemOnHover={false}
      onValueChange={next => {
        if (!disabled && next !== null && next !== value && labels.has(next)) onChange(next);
      }}>
      <div className="iui-advanced-control iui-combobox" data-size={size} data-disabled={disabled}>
        <label className="iui-advanced-label" htmlFor={id}>{label}</label>
        <BaseCombobox.InputGroup className="iui-combobox-group" data-radius={radius}>
          <Search className="iui-combobox-search" aria-hidden="true" />
          <BaseCombobox.Input ref={attachTrigger} className="iui-combobox-input" id={id} placeholder={placeholder ?? '搜索选项'}
            aria-describedby={descriptionId}
            onMouseDown={keepPickerOpenOnInputPress} onKeyDown={dismissClosedPicker} />
          <ChoiceTrigger label={label} />
        </BaseCombobox.InputGroup>
        <ControlDescription id={descriptionId}>{description}</ControlDescription>
      </div>
      <ChoicePopup label={label} size={size} container={container} />
    </BaseCombobox.Root>
  );
}

export function MultiSelect({ label, value, options, placeholder, size, disabled, description, radius, onChange }: MultiSelectProps) {
  const { id, descriptionId } = useControlDescription(description);
  const instructions = value.length ? `已选 ${value.length} 项。从输入开头按向左键可操作已选项。` : undefined;
  const instructionsId = descriptionId && instructions ? `${id}-instructions` : undefined;
  const describedBy = instructionsId ? `${descriptionId} ${instructionsId}` : descriptionId;
  const { items, labels } = usePickerOptions(options);
  const { container, attachTrigger } = useLayerContainer();
  return (
    <BaseCombobox.Root items={items} multiple value={value} disabled={disabled} highlightItemOnHover={false}
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'item-press') details.cancel();
      }}
      onValueChange={next => { if (!disabled) onChange(next); }}>
      <div className="iui-advanced-control iui-combobox" data-size={size} data-disabled={disabled}>
        <label className="iui-advanced-label" htmlFor={id}>{label}</label>
        <BaseCombobox.InputGroup className="iui-combobox-group" data-radius={radius}>
          <BaseCombobox.Chips className="iui-combobox-chips" aria-label={`已选${label}`}>
            {value.map(selected => {
              const optionLabel = labels.get(selected) ?? selected;
              return (
                <BaseCombobox.Chip key={selected} className="iui-combobox-chip" aria-label={optionLabel}
                  aria-description="按退格键或删除键移除">
                  <span>{optionLabel}</span>
                  <BaseCombobox.ChipRemove className="iui-combobox-remove" aria-label={`移除${optionLabel}`}>
                    <X aria-hidden="true" />
                  </BaseCombobox.ChipRemove>
                </BaseCombobox.Chip>
              );
            })}
            <BaseCombobox.Input ref={attachTrigger} className="iui-combobox-input" id={id} placeholder={placeholder ?? '搜索选项'}
              onMouseDown={keepPickerOpenOnInputPress} onKeyDown={dismissClosedPicker}
              aria-describedby={describedBy} aria-description={descriptionId ? undefined : instructions} />
          </BaseCombobox.Chips>
          <ChoiceTrigger label={label} />
        </BaseCombobox.InputGroup>
        <ControlDescription id={descriptionId}>{description}</ControlDescription>
        {instructionsId && <span id={instructionsId} hidden>{instructions}</span>}
      </div>
      <ChoicePopup label={label} size={size} container={container} />
    </BaseCombobox.Root>
  );
}

export function Tabs({ label, value, options, children, size, disabled, description, fullWidth, onChange, variant = 'line' }: TabsProps) {
  const { id, descriptionId } = useControlDescription(description);
  const choices = choiceOptions(options);
  const index = choices.findIndex(option => option.value === value);
  return (
    <BaseTabs.Root className="iui-advanced-control iui-tabs" value={value} data-size={size} data-variant={variant}
      data-full-width={fullWidth}
      onValueChange={(next, details) => {
        if (!disabled && details.reason === 'none' && typeof next === 'string' && next !== value) onChange(next);
      }}>
      <span className="iui-advanced-label" id={id}>{label}</span>
      <ControlDescription id={descriptionId}>{description}</ControlDescription>
      <BaseTabs.List className="iui-tabs-list" aria-labelledby={id} aria-describedby={descriptionId}>
        {choices.map(option => (
          <BaseTabs.Tab className="iui-tab" key={option.value} value={option.value} disabled={disabled}>{option.label}</BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {index >= 0 && <BaseTabs.Panel className="iui-tab-panel" key={value} value={value}>{children[index]}</BaseTabs.Panel>}
    </BaseTabs.Root>
  );
}
