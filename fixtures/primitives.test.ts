import { describe, expect, test } from 'vitest';
import { choiceOptions, componentTypes, validateProgram, validateTree, type UINode } from '../packages/protocol/src/index';
import { brewExperiment as authoredBrewExperiment } from './brew-experiment';
import brewExperiment from './brew-experiment.json';
import markdown from './markdown.json';
import { customPrimitive, customPrimitiveProps, primitives } from './primitives';
import recipe from './recipe.json';
import temperature from './temperature.json';
import trip from './trip.json';

function valueNodes(node: UINode): UINode[] {
  return node.type === 'Value' ? [node] : (node.children ?? []).flatMap(valueNodes);
}

describe('基础组件样本', () => {
  test('目录覆盖全部已注册类型', () => {
    expect(Object.keys(primitives).sort()).toEqual([...componentTypes].sort());
    expect(primitives.Markdown).toBe(markdown);
  });

  test.each(componentTypes)('%s 可在源码编辑器中往返并独立通过校验', (type) => {
    const input: unknown = JSON.parse(JSON.stringify(primitives[type]));

    expect(validateTree(input)).toMatchObject({ ok: true, tree: { type } });
  });

  test.each(componentTypes)('%s 自定义样本独立可校验并保留默认样本内容', (type) => {
    const defaults = primitives[type];
    const overrides = customPrimitiveProps[type];
    const customized = customPrimitive(type);

    for (const field of Object.keys(overrides)) {
      expect(defaults.props).not.toHaveProperty(field);
    }
    expect(customized).toMatchObject(defaults);
    expect(validateTree(JSON.parse(JSON.stringify(customized)))).toMatchObject({
      ok: true,
      tree: { type, props: overrides },
    });
  });

  test('图片默认样本使用协议的宽高比与填充行为', () => {
    expect(primitives.Image.props).toEqual({ asset: 'coast', alt: '海岸线与海面' });
  });

  test('卡片预览通过标题属性显示分组名称，子项不重复同一个标题', () => {
    expect(primitives.Card.props.title).toBe('海岸手冲');
    expect(customPrimitive('Card').props).toHaveProperty('title', '海岸手冲');
    expect(primitives.Card.children).not.toContainEqual(expect.objectContaining({ type: 'Heading' }));
  });

  test('原有选择器样本改用选项记录后，仍保留展示文字和提交值', () => {
    const original = {
      Select: ['细研磨', '中研磨', '粗研磨'],
      RadioGroup: ['漂白滤纸', '原色滤纸'],
      SegmentedControl: ['热饮', '冰饮'],
    };
    for (const type of ['Select', 'RadioGroup', 'SegmentedControl'] as const) {
      const { options } = primitives[type].props;
      expect(options).toEqual(original[type].map(label => ({ label, value: label })));
      expect(choiceOptions(options)).toEqual(choiceOptions(original[type]));
    }
  });
});

describe('组合示例', () => {
  test('保持手冲实验快照与手写样本一致', async () => {
    await expect(JSON.stringify(authoredBrewExperiment)).toMatchFileSnapshot('./brew-experiment.json');
  });

  test('手冲实验的程序快照可在检查器中往返并通过校验', () => {
    const result = validateProgram(JSON.parse(JSON.stringify(brewExperiment)));
    expect(result).toMatchObject({ ok: true, program: { answerId: 'brew-experiment', states: brewExperiment.states } });
  });

  test('出行预算的明细与总费用共享人数来源', () => {
    const result = validateTree(trip);
    expect(result).toMatchObject({
      ok: true,
      tree: {
        children: expect.arrayContaining([
          { id: 'travelers', type: 'Stepper', props: { label: '出行人数', min: 1, max: 8, value: 2, onChange: 'update_travelers', disabled: false } },
          expect.objectContaining({ id: 'breakdown', type: 'Disclosure', props: { label: '费用明细', defaultOpen: false } }),
        ]),
      },
    });
    if (!result.ok) throw new Error(result.error.message);

    expect(valueNodes(result.tree)).toMatchObject([80, 38, 50, 168].map((scale) => ({
      type: 'Value', props: { source: 'travelers', scale, unit: '元' },
    })));
  });

  test('温度用默认范围的滑块作为华氏读数的来源', () => {
    expect(validateTree(temperature)).toMatchObject({
      ok: true,
      tree: {
        children: [
          { type: 'Heading', props: { content: '温度调节器' } },
          { type: 'Text' },
          { id: 'n2', type: 'Slider', props: { min: 0, max: 100, value: 20, onChange: 'event_1' } },
          { type: 'Divider' },
          {
            type: 'Row',
            children: [
              { type: 'Text', props: { content: '华氏温度' } },
              { type: 'Value', props: { source: 'n2', scale: 1.8, offset: 32, unit: '°F' } },
            ],
          },
        ],
      },
    });
  });

  test('食谱按原配方的每份用量绑定全部干料和湿料', () => {
    const groups = [
      {
        title: '干料',
        ingredients: [
          { name: '普通面粉', amount: 150, unit: '克' },
          { name: '泡打粉', amount: 6, unit: '克' },
          { name: '细砂糖', amount: 15, unit: '克' },
          { name: '盐', amount: 1, unit: '克' },
        ],
      },
      {
        title: '湿料',
        ingredients: [
          { name: '牛奶', amount: 180, unit: '毫升' },
          { name: '鸡蛋', amount: 1, unit: '个' },
          { name: '融化的无盐黄油', amount: 20, unit: '克' },
        ],
      },
    ];

    expect(validateTree(recipe)).toMatchObject({
      ok: true,
      tree: {
        children: [
          { type: 'Heading', props: { content: '松饼食谱' } },
          { type: 'Text' },
          { id: 'servings', type: 'Slider', props: { min: 1, max: 12, value: 3, onChange: 'event_servings' } },
          { type: 'Divider' },
          {
            type: 'Grid',
            children: groups.map(({ title, ingredients }) => ({
              type: 'Box',
              children: [
                { type: 'Heading', props: { content: title } },
                ...ingredients.map(({ name, amount, unit }) => ({
                  type: 'Row',
                  children: [
                    { type: 'Text', props: { content: name } },
                    { type: 'Value', props: { source: 'servings', scale: amount / 3, offset: 0, unit } },
                  ],
                })),
              ],
            })),
          },
        ],
      },
    });
  });
});
