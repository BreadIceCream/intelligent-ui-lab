import { compileSource } from '@iui/compiler';
import { componentGroups, componentTopics, componentTypes, modelProtocols } from '@iui/protocol';
import { expect, it } from 'vitest';
import { renderTestProgram } from '../render-test-program';
import { componentExample, expandedCatalog } from './catalog';
import { buildGenerationInstructions, generationFormat, lookupContent, lookupToolName, parseLookup } from './discovery';
import { encodeExample, renderToolName, requestFormat } from './formats';

it('expands mixed targets in request order without repeating shared members', () => {
  expect(parseLookup(JSON.stringify({ targets: ['Slider', '数值输入', 'Value', '布局排列', 'Divider'] }))).toEqual([
    'Slider', 'RangeSlider', 'Stepper', 'NumberInput', 'Value', 'Box', 'Row', 'Grid', 'Stack', 'Spacer', 'Divider',
  ]);
  expect(parseLookup(String.raw` {"\u0074argets":["Slid\u0065r"]} `)).toEqual(['Slider']);
});

it.each([
  '', 'null', '[]', '{}', '{"targets":[]}', '{"targets":"Slider"}', '{"components":["Slider"]}',
  '{"targets":["Slider","Slider"]}', '{"targets":["数值输入","数值输入"]}', '{"targets":["slider"]}',
  '{"targets":[" Slider "]}', '{"targets":["__proto__"]}', '{"targets":["constructor"]}', '{"targets":[1]}',
  '{"targets":[["Slider"]]}', '{"targets":["Slider",]}', '{"targets":["Slider"],"other":true}',
  '{"targets":["Slider"],"targets":["Value"]}', String.raw`{"targets":["Slider"],"\u0074argets":["Value"]}`,
  '{"targets":["Slider"]}' + ' '.repeat(4096),
])('rejects malformed, duplicate or out-of-scope targets %#', input => {
  expect(parseLookup(input)).toBeUndefined();
});

it('lists each registered component in exactly one topic and preserves the page hierarchy', () => {
  const topics = Object.entries(componentTopics);
  expect(topics.length).toBeGreaterThanOrEqual(10);
  expect(topics.length).toBeLessThanOrEqual(15);
  expect(Object.keys(componentGroups)).toEqual(['布局与容器', '内容与媒体', '数据展示', '输入与操作', '反馈与浮层']);
  expect(componentGroups.输入与操作).toEqual(['Button', 'Slider', 'RangeSlider', 'Stepper', 'NumberInput', 'Input', 'Textarea',
    'Checkbox', 'Switch', 'Select', 'Combobox', 'MultiSelect', 'RadioGroup', 'SegmentedControl', 'DatePicker', 'CopyButton', 'Link']);
  for (const [topic, members] of topics) expect(parseLookup(JSON.stringify({ targets: [topic] }))).toEqual(members);
  expect(topics.flatMap(([, members]) => members).sort()).toEqual([...componentTypes].sort());
});

it.each(modelProtocols)('keeps %s final format and adds one strict lookup action only when enabled', protocol => {
  expect(generationFormat(protocol, false)).toEqual(requestFormat(protocol));
  const format = generationFormat(protocol);
  const [lookup, ...final] = format.tools ?? [];
  expect(lookup).toMatchObject({ type: 'function', name: lookupToolName, strict: true, parameters: {
    type: 'object', additionalProperties: false, required: ['targets'], properties: {
      targets: { type: 'array', minItems: 1, items: { type: 'string', enum: [...componentTypes, ...Object.keys(componentTopics)] } },
    },
  } });
  expect(final).toEqual(requestFormat(protocol).tools ?? []);
  expect(format.text).toEqual(requestFormat(protocol).text);
  expect(format.tool_choice).toBe(protocol === 'cfg' ? 'required' : 'auto');
  expect(format.parallel_tool_calls).toBe(false);
  if (protocol === 'cfg') expect(generationFormat(protocol, false).tool_choice).toEqual({ type: 'custom', name: renderToolName });
  expect(buildGenerationInstructions(protocol)).toContain(`用 ${lookupToolName} 成批查阅`);
  expect(buildGenerationInstructions(protocol, false)).not.toContain(lookupToolName);
});

it.each(modelProtocols)('同组 %s 示例组合时，各控件的顶层状态和事件不冲突', async protocol => {
  for (const components of Object.values(componentTopics)) {
    const blocks = components.flatMap(componentExample);
    const program = compileSource(encodeExample(protocol, blocks), 'topic-examples', protocol);
    expect((await renderTestProgram(program)).children?.map(node => node.type)).toEqual(components);
    const controls = blocks.filter(block => block.kind === 'js').length;
    expect(Object.keys(program.states)).toHaveLength(controls);
    expect(program.bindings).toHaveLength(controls);
  }
});

it.each(modelProtocols)('returns complete %s new contracts and only names for earlier results', async protocol => {
  const selected = ['Slider', 'MultiSelect', 'ScatterChart', 'Icon'];
  const document = JSON.parse(lookupContent(selected, protocol, new Set(['Slider', 'Table'])));
  const rows = expandedCatalog();
  expect(document.version).toBe('v19');
  expect(document.guide).toContain('示例仅供参考');
  expect(document.alreadyProvided).toEqual(['Slider']);
  expect(document.contracts).toEqual(selected.slice(1).map(component => ({
    component, contract: rows.find(row => row.startsWith(`${component} `)),
  })));
  expect(document.guide).toContain('Text 的 content 可用纯文本或表达式子内容代替');
  expect(document.examples.map(({ component }: { component: string }) => component)).toEqual(['MultiSelect', 'Icon', 'ScatterChart']);
  for (const { component, source } of document.examples) {
    const program = compileSource(source, 'discovery-example', protocol);
    expect((await renderTestProgram(program)).children?.[0]?.type).toBe(component);
  }
  const cached = JSON.parse(lookupContent(selected, protocol, new Set(selected)));
  expect(cached.contracts).toEqual([]);
  expect(cached.examples).toEqual([]);
  expect(cached.alreadyProvided).toEqual(selected);
  expect(cached.instruction).toContain('直接按本轮协议提交最终回答');
});
