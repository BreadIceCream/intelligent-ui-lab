import { describe, expect, it } from 'vitest';
import { componentMetadata, type ComponentDefinition, type ComponentField } from './component-metadata';
import {
  badgeTones, badgeVariants, disclosureVariants, dividerVariants, dividerWeights, iconNames, linkVariants,
  progressTones, sizes, valueTones, type UINode,
} from './types';

type Component = UINode['type'];
type Catalog = Readonly<Record<string, ComponentDefinition>>;
type FieldUse = { component: string; field: ComponentField };
type Domain = Pick<ComponentField, 'kind' | 'values' | 'description'>;
type SemanticFamily = {
  components: readonly Component[];
  reason: string;
  kind?: ComponentField['kind'];
  values?: ComponentField['values'];
};

const boundFamilies = [
  { components: ['Stepper'], kind: 'number', reason: '整步控件的数值上下界必须是安全整数。' },
  { components: ['DatePicker'], kind: 'string', reason: '日期上下界按 ISO 格式的有效公历日期比较。' },
] as const satisfies readonly SemanticFamily[];

// 未列出的组件始终进入默认家族，包括今后新增的组件。例外只说明词义和受影响的字段。
const semanticFamilies: Readonly<Record<string, readonly SemanticFamily[]>> = {
  weight: [{ components: ['Divider'], values: dividerWeights, reason: '分隔线按笔画宽度选择，文字按字重选择。' }],
  value: [
    { components: ['Slider'], kind: 'number', reason: '可交互数值受滑块上下界及步长约束。' },
    { components: ['Stepper'], kind: 'number', reason: '整步输入只接受安全整数。' },
    { components: ['Progress'], kind: 'number', reason: '进度值表示 0–100 的百分比。' },
    { components: ['Value'], kind: 'number', reason: '只读数值与源控件引用二选一。' },
    { components: ['DatePicker'], kind: 'string', reason: '日期输入使用有效公历日期字符串。' },
    { components: ['Select', 'RadioGroup', 'SegmentedControl'], kind: 'string', reason: '选中项必须属于当前选项；文本框接收自由输入。' },
  ],
  min: boundFamilies,
  max: boundFamilies,
  tone: [
    { components: ['Progress'], values: progressTones, reason: '进度可展示成功、警告及紫色色阶。' },
    { components: ['Value'], values: valueTones, reason: '数值读数支持重点及成功、警告状态。' },
    { components: ['Badge'], values: badgeTones, reason: '状态徽标有信息色，缺省为中性。' },
  ],
  variant: [
    { components: ['Divider'], values: dividerVariants, reason: '分隔线区分实线和虚线。' },
    { components: ['Disclosure'], values: disclosureVariants, reason: '折叠说明区分普通和卡片布局。' },
    { components: ['Badge'], values: badgeVariants, reason: '徽标区分浅底和描边。' },
    { components: ['Link'], values: linkVariants, reason: '链接区分普通文字和描边外观。' },
  ],
  columns: [{ components: ['Table'], kind: 'string[]', reason: '表格定义表头文字；网格和轮播指定展示列数。' }],
  name: [{ components: ['Icon'], values: iconNames, reason: '图标使用本地注册名；头像使用人的姓名。' }],
  rows: [{ components: ['Textarea'], kind: 'number', reason: '多行输入指定可见高度行数；表格使用二维数据行。' }],
};

const comparedFields = ['kind', 'values', 'description', 'rule', 'target', 'required', 'defaultValue', 'recovery'] as const;
const declarationVariations: readonly {
  component: Component; prop: string; field: 'required' | 'defaultValue'; value: ComponentField['defaultValue']; reason: string;
}[] = [
  { component: 'CopyButton', prop: 'label', field: 'required', value: false, reason: '标签可省略，由复制控件提供默认文案。' },
  { component: 'CopyButton', prop: 'disabled', field: 'defaultValue', value: undefined, reason: '省略时按可用绘制，校验器无需补出 false。' },
  { component: 'Carousel', prop: 'columns', field: 'defaultValue', value: 3, reason: '轮播显式默认三列，网格的缺省列数由布局决定。' },
];

function byName(catalog: Catalog): Map<string, FieldUse[]> {
  const uses = new Map<string, FieldUse[]>();
  for (const [component, { fields }] of Object.entries(catalog)) {
    for (const [prop, field] of Object.entries(fields)) {
      const group = uses.get(prop) ?? [];
      group.push({ component, field });
      uses.set(prop, group);
    }
  }
  return uses;
}

function compareDeclarations(prop: string, group: FieldUse[], issues: string[]): void {
  for (const field of comparedFields) {
    const exceptions = declarationVariations.filter(variation => variation.prop === prop && variation.field === field);
    const normal = group.filter(use => !exceptions.some(variation => variation.component === use.component));
    const [reference, ...others] = normal;
    if (!reference) continue;
    const matches = (use: FieldUse) => field === 'recovery'
      ? JSON.stringify(use.field[field]) === JSON.stringify(reference.field[field])
      : Object.is(use.field[field], reference.field[field]);
    for (const use of others) {
      if (!matches(use)) issues.push(`${use.component}.${prop} 与 ${reference.component}.${prop} 的 ${field} 不一致`);
    }
    for (const use of group) {
      if (normal.includes(use) || !matches(use)) continue;
      issues.push(`${use.component}.${prop} 的 ${field} 已对齐，需删除对应例外`);
    }
  }
}

function inconsistencies(catalog: Catalog): string[] {
  const fields = byName(catalog);
  const issues: string[] = [];
  for (const [prop, families] of Object.entries(semanticFamilies)) {
    const specified = new Set<string>();
    const registered = fields.get(prop) ?? [];
    for (const family of families) {
      const uses: FieldUse[] = [];
      for (const component of family.components) {
        const use = registered.find(entry => entry.component === component);
        if (!use || specified.has(component)) {
          issues.push(`${component}.${prop} 的语义分类缺失或重复`);
          continue;
        }
        specified.add(component);
        uses.push(use);
        const kind = family.kind ?? (family.values ? typeof family.values[0] : undefined);
        if (kind !== undefined && use.field.kind !== kind) {
          issues.push(`${component}.${prop} 的 kind 与语义分类不一致。${family.reason}`);
        }
        if (family.values !== undefined && use.field.values !== family.values) {
          issues.push(`${component}.${prop} 未使用登记的 values`);
        }
        if (family.values !== undefined && use.field.description !== family.values.join('/')) {
          issues.push(`${component}.${prop} 的 description 与登记的 values 不一致`);
        }
      }
      compareDeclarations(prop, uses, issues);
    }
    fields.set(prop, registered.filter(use => !specified.has(use.component)));
  }
  for (const [prop, normal] of fields) {
    if (normal.length > 1) compareDeclarations(prop, normal, issues);
  }
  for (const variation of declarationVariations) {
    const { component, prop, field, value, reason } = variation;
    const declaration = catalog[component]?.fields[prop];
    if (!declaration) {
      issues.push(`${component}.${prop} 的声明已删除，需删除对应例外`);
    } else if (!Object.is(declaration[field], value)) {
      issues.push(`${component}.${prop} 的 ${field} 与登记的例外不一致。${reason}`);
    }
  }
  return issues;
}

function metadataWith(component: Component, prop: string, patch: Partial<ComponentField>): Catalog {
  const definition = componentMetadata[component];
  return {
    ...componentMetadata,
    [component]: { ...definition, fields: { ...definition.fields, [prop]: { ...definition.fields[prop], ...patch } } },
  };
}

function domainOf({ kind, values, description }: ComponentField): Domain {
  return { kind, values, description };
}

describe('同名组件属性', () => {
  it('检查注册表当前声明，保留已说明的语义和缺省值差异', () => {
    expect(inconsistencies(componentMetadata)).toEqual([]);
    for (const use of byName(componentMetadata).get('size') ?? []) expect(use.field.values).toBe(sizes);

    const { Slider, Stepper, DatePicker } = componentMetadata;
    for (const { fields } of [Slider, Stepper, DatePicker]) {
      expect(domainOf(fields.min)).toEqual(domainOf(fields.value));
      expect(domainOf(fields.max)).toEqual(domainOf(fields.value));
    }
    expect(DatePicker.fields.min.rule).toBe(DatePicker.fields.value.rule);
    expect(DatePicker.fields.max.rule).toBe(DatePicker.fields.value.rule);
  });

  it('自动发现新组件接入后未声明的同名属性差异', () => {
    expect(inconsistencies({ ...componentMetadata, NewDivider: componentMetadata.Divider }))
      .toContain('NewDivider.weight 与 Text.weight 的 values 不一致');
    expect(inconsistencies({ ...componentMetadata, NewInput: componentMetadata.Input })).toEqual([]);
  });

  it.each([
    ['values', 'Avatar', 'size', { values: [...sizes] }, 'Avatar.size'],
    ['description', 'Icon', 'color', { description: '不同的色彩语义' }, 'Icon.color'],
    ['rule', 'GeoMap', 'labels', { rule: '允许空标签' }, 'GeoMap.labels'],
    ['kind', 'Carousel', 'columns', { kind: 'string' }, 'Carousel.columns'],
    ['target', 'CopyButton', 'label', { target: undefined }, 'CopyButton.label'],
  ] as const)('拒绝 %s 漂移，即使属性另有已登记差异', (field, component, prop, patch, fieldId) => {
    const issues = inconsistencies(metadataWith(component, prop, patch));
    expect(issues).toEqual([expect.stringMatching(new RegExp(`${fieldId}.*${field}`))]);
  });

  it('明确分类的枚举仍须使用登记的取值定义', () => {
    expect(inconsistencies(metadataWith('Divider', 'weight', { values: ['normal', 'medium', 'semibold'] })))
      .toEqual(['Divider.weight 未使用登记的 values']);
  });

  it('已登记的默认值和词义提示出现变化后仍需复核', () => {
    expect(inconsistencies(metadataWith('Carousel', 'columns', { defaultValue: 2 })))
      .toEqual([expect.stringContaining('Carousel.columns 的 defaultValue 与登记的例外不一致')]);
    expect(inconsistencies(metadataWith('Divider', 'weight', { description: '文字字重' })))
      .toEqual(['Divider.weight 的 description 与登记的 values 不一致']);
  });
});
