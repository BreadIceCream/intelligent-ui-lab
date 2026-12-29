import { componentMetadata, componentTypes, type ComponentDefinition, type ComponentField } from '@iui/protocol';

type Parameter = { name: string; label: string; detail: string };
const componentSpecificFields = new Set(['tone', 'variant', 'weight', 'value', 'onChange', 'title']);

const changeHandler = (prop: string) => `与 ${prop} 对应的 setter`;

function describeParameter(
  name: string, field: ComponentField, control: ComponentDefinition['control'],
): Parameter {
  if (name === control?.event) {
    return { name, label: name, detail: control.event === 'onChange' ? changeHandler(control.prop) : 'setter 回调' };
  }
  const optional = !field.required;
  const details = [field.rule];
  if (field.defaultValue !== undefined) details.push(`默认 ${JSON.stringify(field.defaultValue)}`);
  const notes = details.filter(Boolean).join('，');
  return {
    name, label: `${name}${optional ? '?' : ''}${field.target ? '*' : ''}`,
    detail: `${field.description}${notes ? `（${notes}）` : ''}`,
  };
}

const entries = componentTypes.map(component => {
  const { use, container, control, jsxFields } = componentMetadata[component];
  const parameters = Object.entries(jsxFields)
    .map(([name, field]) => describeParameter(name, field, control));
  return { component, parameters, use, container };
});

const describe = ({ label, detail }: Parameter) => `${label} ${detail}`;

function expandedEntry({ component, container, parameters, use }: typeof entries[number]): string {
  return `${component} [${container ? '容器' : '叶节点'}] ${parameters.map(describe).join('，')}。 ${use}`;
}

export function expandedCatalog(): string[] {
  return entries.map(expandedEntry);
}

export function scopedCatalog(components: readonly string[]): string[] {
  const selected = new Set(components);
  return entries.filter(({ component }) => selected.has(component)).map(expandedEntry);
}

// 词典只复用同名字段的相同类型与约束。每个组件行保留所有属性名、可选性和绑定标记。
export function compactCatalog(): string[] {
  const attributes = new Map<string, Map<string, number>>();
  for (const { parameters } of entries) {
    for (const { name, detail } of parameters) {
      if (componentSpecificFields.has(name)) continue;
      let variants = attributes.get(name);
      if (!variants) attributes.set(name, variants = new Map());
      variants.set(detail, (variants.get(detail) ?? 0) + 1);
    }
  }

  // 词典只复用类型。每个 onChange 仍在行内标明对应的受控属性。
  const icons = componentMetadata.Icon.jsxFields.name.description;
  const date = describeParameter('value', componentMetadata.DatePicker.jsxFields.value, undefined).detail;
  const types = new Map([[icons, '图标名'], [date, '日期']]);
  for (const { control } of Object.values(componentMetadata)) {
    if (control?.event === 'onChange') types.set(changeHandler(control.prop), `${control.prop} setter`);
  }
  const short = (detail: string) => types.get(detail) ?? detail;
  const lookup = new Map<string, string>();
  const definitions = new Map<string, string[]>();
  for (const [name, variants] of attributes) {
    const [detail, count] = [...variants].sort((a, b) => b[1] - a[1])[0];
    if (count < 2) continue;
    lookup.set(name, detail);
    const names = definitions.get(detail);
    if (names) names.push(name);
    else definitions.set(detail, [name]);
  }

  return [
    `容器 = ${entries.filter(entry => entry.container).map(entry => entry.component).join(' ')}`,
    '其余为叶节点。字段词典只解释类型，不授予属性。行内定义优先。',
    '类型',
    ...Array.from(types, ([detail, name]) => `${name} = ${detail}`),
    '字段词典',
    ...Array.from(definitions, ([detail, names]) => `${names.join(' ')} = ${short(detail)}`),
    '组件与属性',
    ...entries.map(({ component, parameters, use }) => {
      const fields = parameters.map(({ name, label, detail }) =>
        lookup.get(name) === detail ? label : `${label} ${short(detail)}`);
      return `${component} ${fields.join(',')}。 ${use}`;
    }),
  ];
}
