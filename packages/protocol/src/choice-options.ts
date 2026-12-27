import type { ChoiceOption, ChoiceOptions } from './types';
import { ValidationError, atField, atIndex, checkFields, fail, readArray, readNonEmptyString, readObject, type Site } from './validation-data';

/** Converts already validated options to the labels and values used by controls. */
export function choiceOptions(options: readonly string[] | readonly ChoiceOption[]): ChoiceOption[] {
  return options.map(option => typeof option === 'string' ? { label: option, value: option } : option);
}

export function readChoiceOptions(value: unknown, site: Site): ChoiceOptions {
  const input = readArray(value, site);
  if (!input.length) fail(site, '选项数组至少要有一项');
  const seen = new Set<string>();
  function unique(option: string, item: Site): string {
    if (seen.has(option)) fail(item, '选项不能重复');
    seen.add(option);
    return option;
  }
  if (typeof input[0] === 'string') {
    return input.map((option, index) => {
      const itemSite = atIndex(site, index);
      return unique(readNonEmptyString(option, itemSite), itemSite);
    });
  }
  return input.map((option, index) => {
    const itemSite = atIndex(site, index);
    const record = readObject(option, itemSite);
    checkFields(record, ['label', 'value'], itemSite);
    const valueSite = atField(itemSite, 'value');
    return { label: readNonEmptyString(record.label, atField(itemSite, 'label')),
      value: unique(readNonEmptyString(record.value, valueSite), valueSite) };
  });
}

export function isChoiceOptions(value: unknown): value is ChoiceOptions {
  try {
    readChoiceOptions(value, { path: '$' });
    return true;
  } catch (error) {
    if (error instanceof ValidationError) return false;
    throw error;
  }
}
