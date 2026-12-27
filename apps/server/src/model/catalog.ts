import { componentMetadata, componentTypes, type ComponentDefinition, type ComponentField, type UINode } from '@iui/protocol';

type Parameter = { name: string; label: string; detail: string };
const componentSpecificFields = new Set(['tone', 'variant', 'weight', 'value', 'onChange']);

function describeParameter(
  component: UINode['type'], name: string, field: ComponentField, control: ComponentDefinition['control'],
): Parameter {
  if (name === control?.event) {
    return { name, label: name, detail: control.event === 'onChange' ? `与 ${control.prop} 对应的 setter` : 'setter 回调' };
  }
  const usesExplicitValue = component === 'Value' && name === 'value';
  const optional = !field.required && !usesExplicitValue;
  const details = usesExplicitValue ? [] : [field.rule];
  if (field.defaultValue !== undefined) details.push(`默认 ${JSON.stringify(field.defaultValue)}`);
  const notes = details.filter(Boolean).join('，');
  return {
    name, label: `${name}${optional ? '?' : ''}${field.target ? '*' : ''}`,
    detail: `${field.description}${notes ? `（${notes}）` : ''}`,
  };
}

const entries = componentTypes.map(component => {
  const { fields, use, container, control } = componentMetadata[component];
  const parameters = Object.entries(fields)
    .filter(([name]) => name !== 'source')
    .map(([name, field]) => describeParameter(component, name, field, control));
  return { component, parameters, use, container };
});

const describe = ({ label, detail }: Parameter) => `${label} ${detail}`;

export function expandedCatalog(): string[] {
  return entries.map(({ component, container, parameters, use }) =>
    `${component} [${container ? '容器' : '叶节点'}] ${parameters.map(describe).join('，')}。 ${use}`);
}

export function compactCatalog(): string[] {
  const attributes = new Map<string, Map<string, { parameter: Parameter; count: number }>>();
  for (const { parameters } of entries) {
    for (const parameter of parameters) {
      const { name } = parameter;
      if (componentSpecificFields.has(name)) continue;
      let variants = attributes.get(name);
      if (!variants) attributes.set(name, variants = new Map());
      const definition = describe(parameter);
      const variant = variants.get(definition);
      if (variant) variant.count++;
      else variants.set(definition, { parameter, count: 1 });
    }
  }

  const common = new Map<string, string[]>();
  const commonDefinitions = new Set<string>();
  for (const variants of attributes.values()) {
    const [{ parameter, count }] = [...variants.values()].sort((left, right) => right.count - left.count);
    if (count < 2) continue;
    const { label, detail } = parameter;
    commonDefinitions.add(describe(parameter));
    const labels = common.get(detail);
    if (labels) labels.push(label);
    else common.set(detail, [label]);
  }

  return [
    `容器 = ${entries.filter(entry => entry.container).map(entry => entry.component).join(' ')}`,
    '其余为叶节点。仅列字段名时查公共属性。行内说明优先。',
    '公共属性',
    ...Array.from(common, ([detail, labels]) => `${labels.join(' ')} = ${detail}`),
    '组件与属性',
    ...entries.map(({ component, parameters, use }) => {
      const fields = parameters.map(parameter => {
        const definition = describe(parameter);
        return commonDefinitions.has(definition) ? parameter.name : definition;
      });
      return `${component} ${fields.join(',')}。 ${use}`;
    }),
  ];
}
