// @vitest-environment node

import { expect, test, vi } from 'vitest';
import { componentMetadata } from './component-metadata';
import { componentTypes, type UINode } from './types';
import { validateTemplateTree, validateTree } from './validate-tree';
import { normalizeVisualValue } from './visual-recovery';

function sampleNode(type: UINode['type']) {
  const { fields, container } = componentMetadata[type];
  const props = Object.fromEntries(Object.entries(fields)
    .filter(([, field]) => field.required)
    .map(([key, field]) => [key, field.sample]));
  const sources = componentMetadata[type].sources;
  if (sources) props[sources[0]] = fields[sources[0]].sample;
  const children = type === 'Tabs' ? [{ id: 'panel', type: 'Box', props: {}, children: [] }] : [];
  return { id: type, type, props, ...(container && { children }) };
}

test.each(componentTypes)('%s 按目录读取所有已登记的可选标量', type => {
  const node = sampleNode(type);
  const base = validateTree(node);
  expect(base.ok).toBe(true);
  if (!base.ok) return;

  for (const [key, field] of Object.entries(componentMetadata[type].fields)) {
    if (field.required || Array.isArray(field.sample)) continue;
    if (type === 'Value' && key === 'source') continue;
    if (!Object.hasOwn(node.props, key)) {
      if (field.defaultValue === undefined) expect(base.tree.props, key).not.toHaveProperty(key);
      else expect(base.tree.props, key).toHaveProperty(key, field.defaultValue);
    }

    const companion = type === 'LineChart' && key === 'compareName'
      ? { compareValues: componentMetadata.LineChart.fields.compareValues.sample } : {};
    // 路径专属字段必须与路径一起测，不能同时给出预置图标名。
    const path = type === 'Icon' && ['d', 'viewBox', 'fill'].includes(key);
    const props: Record<string, unknown> = { ...node.props, ...companion, [key]: field.sample };
    if (path) {
      delete props.name;
      props.d = componentMetadata.Icon.fields.d.sample;
    }
    expect(validateTree({ ...node, props }), key).toStrictEqual({
      ok: true, tree: { ...node, props: path ? props : { ...base.tree.props, ...companion, [key]: field.sample } },
    });
    expect(validateTree({ ...node, props: { ...props, [key]: undefined } }), key).toMatchObject({
      ok: false, error: { path: `$.props.${key}`, nodeId: type },
    });
  }
});

test('静态树和模板树都执行输入模式、事件及字段白名单校验', () => {
  const input = {
    id: 'amount', type: 'Input',
    props: { label: '金额', value: '', onChange: 'edit', inputMode: 'decimal', description: '含税金额' },
  };
  const projected = new Map([[input.id, new Set(['value'])]]);
  for (const validate of [validateTree, (node: unknown) => validateTemplateTree(node, projected)]) {
    expect(validate(input)).toStrictEqual({
      ok: true, tree: { ...input, props: { ...input.props, disabled: false } },
    });
    for (const [key, value, reason] of [
      ['style', { color: 'red' }, '未声明的字段'],
      ['inputMode', 'password', '必须是 text 或 numeric'],
      ['onChange', 'on change', '事件 ID'],
      ['value', false, '必须是字符串'],
    ] as const) {
      expect(validate({ ...input, props: { ...input.props, [key]: value } })).toMatchObject({
        ok: false, error: { path: `$.props.${key}`, nodeId: input.id, message: expect.stringContaining(reason) },
      });
    }
  }

  const get = vi.fn(() => 'decimal');
  const props = Object.defineProperty({ ...input.props }, 'inputMode', { get, enumerable: true });
  expect(validateTemplateTree({ ...input, props }, projected)).toEqual({
    ok: false, error: { path: '$.props.inputMode', nodeId: input.id, message: '必须是可枚举的数据属性' },
  });
  expect(get).not.toHaveBeenCalled();
});

test('表格和选项数组通过校验后与调用方数据分离', () => {
  const input = {
    id: 'root', type: 'Box', props: { paddingX: 'xl', grow: false },
    children: [
      { id: 'table', type: 'Table', props: { caption: '帐目', columns: ['费用'], rows: [['100']], columnAligns: ['end'] } },
      { id: 'currency', type: 'Select', props: { label: '币种', value: 'cny', options: [{ label: '人民币', value: 'cny' }], onChange: 'select' } },
    ],
  };
  const result = validateTree(input);
  expect(result.ok).toBe(true);
  if (!result.ok || result.tree.type !== 'Box') return;

  const [table, currency] = result.tree.children;
  expect(table.type).toBe('Table');
  expect(currency.type).toBe('Select');
  if (table.type !== 'Table' || currency.type !== 'Select' || typeof currency.props.options[0] === 'string') return;
  table.props.rows[0][0] = '200';
  currency.props.options[0].label = '元';

  expect(input.children[0].props.rows).toEqual([['100']]);
  expect(input.children[1].props.options).toEqual([{ label: '人民币', value: 'cny' }]);
});

test('省略可恢复的外观值后仍校验滑块的固定边界', () => {
  const input = {
    id: 'amount', type: 'Slider',
    props: { label: '金额', value: 4, min: 0, max: 9, step: 2, onChange: 'edit', tone: 'chartreuse' },
  };
  expect(validateTree({ ...input, props: { ...input.props, max: 10 } })).toMatchObject({
    ok: false, error: { path: '$.props.tone', nodeId: input.id },
  });

  const { tone, ...props } = input.props;
  expect(normalizeVisualValue(componentMetadata.Slider.fields.tone, tone)).toEqual({ code: 'visual.omit' });
  expect(validateTree({ ...input, props })).toEqual({
    ok: false, error: { path: '$.props.max', nodeId: input.id, message: '最大值必须能从最小值按步长到达' },
  });
});
