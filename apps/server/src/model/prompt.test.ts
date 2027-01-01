import { compileSource, inspectPlan, nativeGlobals } from '@iui/compiler';
import { componentGroups, componentMetadata, componentTopics, componentTypes, iconNames, imageAssets, modelProtocols, type UINode } from '@iui/protocol';
import { expect, it, vi } from 'vitest';
import dynamicCases from '../../../../tests/live/dynamic.json';
import foundationCases from '../../../../tests/live/foundations.json';
import { renderTestProgram } from '../render-test-program';
import { componentExample } from './catalog';
import { encodeExample } from './formats';
import { buildGenerationInstructions, buildInstructions } from './prompt';

const fence = '```';
const exampleHeading = /\n\n(?:通用交互示例|集合派生示例|动态视图示例|选择与区间示例)\n/u;
const components = {
  DatePicker: '<DatePicker label="计划执行日期" min="2026-01-01" value={day} onChange={setDay} />',
  Show: '<Show when={flag}><Text content={day} /></Show>',
  CopyButton: '<CopyButton text={day} label="复制日期" />',
  Link: '<Link label="资料" href="https://example.org/" />',
  Formula: '<Formula expression="x^2" inline />',
  Diagram: '<Diagram label="处理" levels={[["开始"],["结束"]]} edges={[["开始","结束"]]} />',
  DonutChart: '<DonutChart label="构成" labels={["图","文"]} values={[1,2]} />',
  GeoMap: '<GeoMap label="位置" labels={["巴黎"]} latitudes={[48.86]} longitudes={[2.35]} />',
  Carousel: '<Carousel label="图集"><Text>第一项</Text></Carousel>',
  Box: '<Box gap="sm" />',
  Text: '<Text content={flag ? "已开启" : "已关闭"} color={flag ? "primary" : "secondary"} />',
  Markdown: '<Markdown content={"正文\\n\\n- 条目"} density="compact" />',
  Slider: '<Slider label="比例" value={n} onChange={setN} step={2} />',
  Button: '<Button label="重置" onClick={() => setN(2)} variant="secondary" />',
  Row: '<Row justify="between" wrap={true} />',
  Grid: '<Grid columns={2} />',
  Heading: '<Heading content="标题" level={2} />',
  Divider: '<Divider variant="dashed" />',
  Progress: '<Progress label="进展" value={n} tone="accent" />',
  Input: '<Input label="名称" value={text} onChange={setText} />',
  Checkbox: '<Checkbox label="预览" checked={flag} onChange={setFlag} />',
  Select: '<Select label="方向" options={["左","右"]} value={selection} onChange={setSelection} />',
  Value: '<Value value={total} precision={0} />',
  Card: '<Card title={selection} surface="subtle" />',
  List: '<List ordered={true} marker="none" />',
  Disclosure: '<Disclosure label="更多" variant="card" />',
  Image: `<Image asset="${imageAssets[0]}" alt="配图" width="half" />`,
  Icon: `<Icon name="${iconNames[0]}" label="图标" />`,
  Avatar: '<Avatar name="小林" shape="square" />',
  Badge: '<Badge content="就绪" tone="success" />',
  CodeBlock: '<CodeBlock code="echo hello" language="shell" wrap={true} />',
  Table: '<Table caption="对照" columns={["方向"]} rows={[["左"],["右"]]} striped={true} />',
  BarChart: '<BarChart label="数量" labels={["甲","乙"]} values={[1,2]} showGrid={false} />',
  LineChart: '<LineChart label="变化" labels={["甲","乙"]} values={[1,2]} unit="点" compareName="对照" compareValues={[2,3]} />',
  Switch: '<Switch label="开关" checked={flag} onChange={setFlag} />',
  Textarea: '<Textarea label="备注" value={text} onChange={setText} rows={5} />',
  RadioGroup: '<RadioGroup label="方向" options={["左","右"]} value={selection} onChange={setSelection} orientation="horizontal" />',
  SegmentedControl: '<SegmentedControl label="方向" options={["左","右"]} value={selection} onChange={setSelection} fullWidth={true} />',
  Stepper: '<Stepper label="数量" value={quantity} onChange={setQuantity} />',
  Stack: '<Stack direction="row" wrap><Text>对比</Text></Stack>',
  Spacer: '<Spacer size="lg" />',
  ScrollArea: '<ScrollArea label="记录"><Text>记录内容</Text></ScrollArea>',
  AspectRatio: '<AspectRatio ratio="4:3"><Text>投影</Text></AspectRatio>',
  NumberInput: '<NumberInput label="长度" value={n} onChange={setN} />',
  RangeSlider: '<RangeSlider label="范围" value={span} onChange={setSpan} />',
  MultiSelect: '<MultiSelect label="分类" options={["甲","乙"]} value={tags} onChange={setTags} />',
  Combobox: '<Combobox label="偏好" options={[{label:"左侧",value:"左"},{label:"右侧",value:"右"}]} value={selection} onChange={setSelection} />',
  Tabs: '<Tabs label="面板" options={["左","右"]} value={selection} onChange={setSelection}><Box/><Box/></Tabs>',
  Tooltip: '<Tooltip label="解释" content="附加说明" />',
  Popover: '<Popover label="阅读"><Text>详细内容</Text></Popover>',
  Dialog: '<Dialog label="打开" title="调整偏好"><Text>内容</Text></Dialog>',
  Spinner: '<Spinner label="加载中" />',
  Skeleton: '<Skeleton label="准备详情" lines={2} />',
  Alert: '<Alert tone="warning" content="请确认输入" />',
  AreaChart: '<AreaChart label="趋势" labels={["甲","乙"]} values={[1,2]} />',
  ScatterChart: '<ScatterChart label="位置" labels={["甲","乙"]} xValues={[2,3]} yValues={[1,2]} />',
} satisfies Record<UINode['type'], string>;

it('lists the full shared registry exactly once and documents compilable properties', () => {
  const prompt = buildInstructions('legacy', 'expanded');
  const entries = Array.from(prompt.matchAll(/^(\w+) \[(容器|叶节点)\] (.*)$/gmu));
  expect(entries.map(([, name]) => name)).toEqual(componentTypes);
  const source = [
    fence + 'js live',
    'const [n, setN] = useState(2);',
    'const [text, setText] = useState("");',
    'const [selection, setSelection] = useState("左");',
    'const [flag, setFlag] = useState(false);',
    'const [quantity, setQuantity] = useState(2);',
    'const [day, setDay] = useState("2026-12-26");',
    'const [span, setSpan] = useState([1, 2]);',
    'const [tags, setTags] = useState(["甲"]);',
    'const total = [1, 2].filter(item => item <= n).map(item => item * 2).reduce((sum, item) => sum + item, 0);',
    fence,
    ...componentTypes.map(name => components[name]),
  ].join('\n');
  const snapshot = compileSource(source, 'prompt-contract', 'legacy');
  const root = inspectPlan(snapshot).root;
  expect(root.children?.map(node => node.type)).toEqual(componentTypes);
  expect(snapshot.bindings).toHaveLength(16);
  const text = root.children?.find(node => node.type === 'Text');
  expect(snapshot.sites.find(site => site.id === text?.id)?.fields).toEqual(['content', 'color']);
  for (const [index, node] of (root.children ?? []).entries()) {
    const [, , shape, description] = entries[index];
    expect(shape).toBe(node.children ? '容器' : '叶节点');
    for (const field of Object.keys(node.props)) {
      expect(description).toMatch(new RegExp(`(?:^|，)${field}\\??\\*? `, 'u'));
    }
  }
});

it('includes shared defaults, allowed values and the distinction between event and property binding', () => {
  const prompt = buildInstructions('legacy', 'expanded');
  expect(prompt).toMatch(/^Slider .*value\* 数值，min\? 数值（默认 0），max\? 数值（默认 100）/mu);
  expect(prompt).toMatch(/^Image .*aspectRatio\?\* 16:9\/4:3\/1:1\/3:2\/2:3\/3:4\/9:16（默认 "16:9"），fit\?\* cover\/contain（默认 "cover"）/mu);
  expect(prompt).toMatch(/^Badge .*tone\?\* neutral\/success\/warning\/info\/danger\/accent（默认 "neutral"）/mu);
  expect(prompt).toMatch(/^Button .*onClick 无参同步回调，disabled\?\* 布尔（默认 false）/mu);
  expect(prompt).toMatch(/^Checkbox .*onChange 与 checked 对应的 setter 或同步回调/mu);
  expect(prompt).toMatch(/^Value .*scale\? 数值（默认 1），offset\? 数值（默认 0），precision\?\* .*默认 2/mu);
  expect(prompt).toContain('onChange 接收新值，可绑定匹配的 setter 或同步回调');
  expect(prompt).toContain('onClick 为无参回调');
  expect(prompt).not.toMatch(/\bfallback\b|\bsetTo\b/u);
});

it.each(modelProtocols)('expands every compact %s field back to the shared contract', protocol => {
  const instructions = buildInstructions(protocol);
  const expanded = buildInstructions(protocol, 'expanded');
  const [catalog, ...examples] = instructions.split(exampleHeading);
  const [, ...expandedExamples] = expanded.split(exampleHeading);
  expect(examples).toHaveLength(4);
  expect(examples).toEqual(expandedExamples);
  expect(catalog).toContain('禁止外部模块、网络、异步任务、动态执行、原型反射、随机数和宿主接口');
  expect(catalog).toContain('禁用未登记和重复属性、JSX 属性展开、id、source、className、style');
  expect(catalog).toContain('数组及对象展开');
  expect(catalog).toContain('源文至多 64 KiB UTF-8');

  const containers = /^容器 = (.+)$/mu.exec(catalog)![1].split(' ');
  expect(containers).toEqual(componentTypes.filter(type => componentMetadata[type].container));
  expect(catalog).toContain('每个组件只允许自己这一行列出的属性，未列出就不能用');
  expect(catalog).not.toContain('公共属性');
  expect(catalog).toContain('动态列表项根需稳定的 key');
  const [, typeAndEntries] = catalog.split('\n类型\n');
  const [typeText, commonAndEntries] = typeAndEntries.split('\n字段词典\n');
  const types = new Map(typeText.split('\n').map(line => {
    const [name, description] = line.split(' = ');
    expect(description).toBeTruthy();
    return [name, description] as const;
  }));
  expect(types.get('图标名')).toBe(iconNames.join('/'));
  expect(types.get('日期')).toContain('YYYY-MM-DD');
  const [commonText, entriesText] = commonAndEntries.split('\n组件与属性\n');
  const common = new Map<string, string>();
  for (const line of commonText.split('\n')) {
    const [names, detail] = line.split(' = ');
    expect(detail).toBeTruthy();
    for (const name of names.split(' ')) {
      expect(name).toMatch(/^\w+$/u);
      expect(common.has(name)).toBe(false);
      expect(['tone', 'variant', 'weight', 'value', 'onChange', 'title']).not.toContain(name);
      common.set(name, detail);
    }
  }

  const rows = Array.from(entriesText.matchAll(/^(\w+) (.+?)。 (.+)$/gmu));
  expect(rows.map(([, name]) => name)).toEqual(componentTypes);
  expect(rows).toHaveLength(entriesText.trimEnd().split('\n').length);
  const referenced = new Set<string>();
  for (const [index, [, name, parameters, use]] of rows.entries()) {
    const { fields, control, use: intendedUse } = componentMetadata[componentTypes[index]];
    expect(use).toBe(intendedUse);
    const actual = parameters.split(/,(?=\w)/u).map(parameter => {
      const [, label, field, literal] = /^((\w+)\??\*?)(?: (.+))?$/u.exec(parameter)!;
      if (!literal) referenced.add(field);
      const detail = literal ?? common.get(field);
      expect(detail, `${name}.${field}`).toBeTruthy();
      return [label, types.get(detail!) ?? detail];
    });
    const expected = Object.entries(fields).filter(([field]) => field !== 'source').map(([field, definition]) => {
      if (field === control?.event) {
        expect(definition.required).toBe(true);
        expect(definition.target).toBeUndefined();
        return [field, control.event === 'onClick' ? '无参同步回调' : `与 ${control.prop} 对应的 setter 或同步回调`];
      }
      const requiresValue = name === 'Value' && field === 'value';
      const label = `${field}${definition.required || requiresValue ? '' : '?'}${definition.target === undefined ? '' : '*'}`;
      const notes = [requiresValue ? undefined : definition.rule,
        definition.defaultValue === undefined ? undefined : `默认 ${JSON.stringify(definition.defaultValue)}`].filter(Boolean);
      const detail = definition.values ? definition.values.join('/') : definition.description;
      return [label, detail + (notes.length ? `（${notes.join('，')}）` : '')];
    });
    expect(actual, name).toEqual(expected);
  }
  expect(referenced).toEqual(new Set(common.keys()));
});

it.each(modelProtocols)('%s scopes optional fields to their owners even when types are reused', protocol => {
  const instructions = buildInstructions(protocol);
  const catalog = instructions.split('\n组件与属性\n')[1].split(exampleHeading)[0];
  const row = (name: string) => catalog.split('\n').find(line => line.startsWith(name + ' '))!;
  expect(row('Card')).toContain('title?* 非空字符串');
  expect(row('Box')).not.toContain('title');
  expect(row('Dialog')).toContain('title* 非空字符串');
  expect(row('Alert')).toContain('title?* 非空字符串');
  expect(row('Avatar')).toContain('name* 非空字符串');
  expect(row('Icon')).toContain('name?* 图标名');
  expect(row('Icon')).toContain('d? 非空字符串');
  expect(row('Icon')).toContain('name 与 d 二选一');
  expect(instructions.match(new RegExp(iconNames.join('/'), 'gu'))).toHaveLength(1);
  expect(instructions).toContain('字段词典只解释类型，不授予属性');
});

it.each(modelProtocols)('%s names the state property next to each change handler', protocol => {
  const prompt = buildInstructions(protocol);
  const catalog = prompt.split('\n组件与属性\n')[1].split(exampleHeading)[0];
  for (const type of componentTypes) {
    const control = componentMetadata[type].control;
    if (control?.event !== 'onChange') continue;
    const row = catalog.split('\n').find(line => line.startsWith(type + ' '));
    expect(row).toContain(`onChange ${control.prop} 事件`);
    expect(prompt).toContain(`${control.prop} 事件 = 与 ${control.prop} 对应的 setter 或同步回调`);
  }
});

it.each(modelProtocols)('%s distinguishes a themed icon tile from an explicit foreground color', protocol => {
  for (const style of ['compact', 'expanded'] as const) {
    const icon = buildInstructions(protocol, style).split('\n').find(line => line.startsWith('Icon '));
    expect(icon).toContain(componentMetadata.Icon.use);
    expect(icon).toMatch(/tile.*省略 color.*浅色.*蓝底白图/u);
    expect(icon).toMatch(/指定 color.*前景.*primary.*正文色/u);
  }
});

it.each(modelProtocols)('%s explains how to publish a usable first section without splitting a layout', protocol => {
  for (const style of ['compact', 'expanded'] as const) {
    const guidance = buildInstructions(protocol, style).split('每个组件只允许')[0];
    expect(guidance).toContain('依赖就绪的完整组件或分组可在外层闭合前预览');
    expect(guidance).toMatch(/长界面.*先.*控件.*结果/u);
    expect(guidance).toContain('容器子项支持条件、列表和返回 JSX 的函数');
    expect(guidance).toContain('最终闭合所有标签及执行边界');
    expect(guidance).toContain('初值、重置值须匹配选项字符串或 value');
    expect(guidance).toContain('复制与显示同单位、同精度');
    expect(guidance).not.toMatch(/Agent Evaluation|评估台|烧瓶/u);
  }
});

it.each(modelProtocols)('%s keeps numeric input bounds on the control and captions the readout separately', async protocol => {
  const prompt = buildInstructions(protocol);
  for (const { question, expected } of foundationCases) {
    expect(prompt).not.toContain(question);
    expect(prompt).not.toContain(expected);
  }
  const selection = prompt.split(exampleHeading)[4];
  const program = compileSource(selection, 'prompt-readout', protocol);
  const [marks, range, result] = (await renderTestProgram(program)).children!;
  expect(marks.type).toBe('MultiSelect');
  expect(range).toMatchObject({ type: 'RangeSlider', props: { label: expect.any(String), min: 0, max: 10 } });
  expect(result.type).toBe('Row');
  const [name, output] = result.children!;
  expect(name).toMatchObject({ type: 'Text', props: { content: expect.stringMatching(/\S/u) } });
  expect(output).toMatchObject({ type: 'Value', props: { value: 4 } });
  expect(program.sites).toContainEqual({ id: output.id, type: 'Value', fields: ['value'] });
  expect(program.outputs).toHaveLength(1);
  for (const prop of ['label', 'min', 'max', 'onChange']) expect(output.props).not.toHaveProperty(prop);
  for (const property of ['label', 'min', 'max']) {
    const value = property === 'label' ? "'说明'" : '1';
    const wrong = selection.replace('<Value ', `<Value ${property}={${value}} `);
    expect(() => compileSource(wrong, 'prompt-readout', protocol)).toThrow(`不支持的属性 ${property}`);
  }
});

it('compiles the actual mixed-source example in the SDK instructions', async () => {
  const prompt = buildInstructions('legacy');
  const [, example] = prompt.split(exampleHeading);
  expect(example).toBeDefined();
  const snapshot = compileSource(example, 'prompt-example', 'legacy');
  const root = await renderTestProgram(snapshot);
  expect(root.children?.map(node => node.type)).toEqual(['Markdown', 'Checkbox', 'Box']);
  const children = root.children?.[2].children;
  expect(children?.map(node => node.type)).toEqual(['Text', 'Text', 'Button']);
  expect(children?.[0].props).toMatchObject({ content: '预览状态' });
  expect(children?.[1].props).toMatchObject({ content: '已关闭' });
  expect(snapshot.states).toEqual({ show: false });
  expect(snapshot.outputs).toEqual(['status']);
  expect(snapshot.sites).toContainEqual({ id: children?.[1].id, type: 'Text', fields: ['content'] });
  expect(snapshot.bindings).toMatchObject([
    { nodeId: root.children?.[1].id, state: 'show' },
    { nodeId: children?.[2].id, state: 'show' },
  ]);
});

it('compiles the chart and table collection example in the SDK instructions', async () => {
  const [, , example] = buildInstructions('legacy').split(exampleHeading);
  expect(example).toBeDefined();
  const snapshot = compileSource(example, 'prompt-collection', 'legacy');
  const children = (await renderTestProgram(snapshot)).children ?? [];
  const [slider, chart, table] = children;
  expect(children.map(node => node.type)).toEqual(['Slider', 'BarChart', 'Table']);
  expect(snapshot.states).toEqual({ n: 2 });
  expect(snapshot.sites).toEqual(expect.arrayContaining([
    { id: slider.id, type: 'Slider', fields: ['value'], read: 'n' },
    { id: chart.id, type: 'BarChart', fields: ['labels', 'values'] },
    { id: table.id, type: 'Table', fields: ['rows'] },
  ]));
  expect(snapshot.outputs).toEqual(expect.arrayContaining(['labels', 'rows']));
  expect(chart.props).toMatchObject({ labels: ['基准', '当前'], values: [4, 2] });
  expect(table.props).toMatchObject({ rows: [['基准', '4'], ['当前', '2']] });
});

it.each(['cfg', 'legacy', 'json'] as const)('compiles the keyed dynamic view example in %s', async protocol => {
  const prompt = buildInstructions(protocol);
  const [, , , example] = prompt.split(exampleHeading);
  expect(example).toBeDefined();
  const snapshot = compileSource(example, 'prompt-dynamic-view', protocol);
  expect(snapshot.states).toEqual({ items: [{ id: 'a', name: '样本' }], preview: false });
  const children = (await renderTestProgram(snapshot)).children;
  expect(children?.map(node => node.type)).toEqual(['Box']);
  expect(children?.[0].children).toMatchObject([
    { type: 'Checkbox' }, { type: 'Row', children: [{ type: 'Input', props: { value: '样本' } }] },
  ]);
  expect(snapshot.regions).toHaveLength(1);
  expect(snapshot.regions[0].sites).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'Row' }),
    expect.objectContaining({ type: 'Input' }),
    expect.objectContaining({ type: 'Text' }),
  ]));
  for (const { question, expected } of dynamicCases) {
    expect(prompt).not.toContain(question);
    expect(prompt).not.toContain(expected);
  }
});

it.each(['js', 'jsx', 'JSX', 'iui', 'text'])('keeps ordinary %s fenced code as prose', async language => {
  const prose = [
    fence + language,
    'const [show, setShow] = useState(false);',
    '<Checkbox label="仅示例" checked={show} onChange={setShow} />',
    fence,
  ].join('\n');
  const snapshot = compileSource(prose, 'prompt-prose', 'legacy');
  expect((await renderTestProgram(snapshot)).children).toMatchObject([{ type: 'Markdown', props: { content: prose } }]);
  expect(snapshot.states).toEqual({});
  expect(snapshot.bindings).toEqual([]);
  expect(snapshot.outputs).toEqual([]);
});

it.each(['cfg', 'legacy', 'json'] as const)('describes enabled data operations in %s', protocol => {
  const prompt = buildInstructions(protocol);
  expect(prompt).toContain([...nativeGlobals].join('、'));
  expect(prompt).toContain('标准同步 JavaScript');
  expect(prompt).not.toContain('toSorted');
  expect(nativeGlobals.has('Boolean')).toBe(true);
  expect(nativeGlobals.has('fetch')).toBe(false);
});

it.each([
  ['expanded', 'Intelligent UI 输出指令 v20-expanded'],
  ['compact', 'Intelligent UI 输出指令 v20'],
] as const)('builds versioned %s instructions without SDK settings, secrets or evaluation topics', (layout, heading) => {
  const instructions = () => layout === 'expanded' ? buildInstructions('legacy', 'expanded') : buildInstructions('legacy');
  const baseline = instructions();
  try {
    vi.stubEnv('OPENAI_API_KEY', 'test-model-secret-marker');
    vi.stubEnv('OPENAI_MODEL', 'test-model-name-marker');
    vi.stubEnv('OPENAI_BASE_URL', 'https://example.test/prompt-marker');
    const prompt = instructions();
    expect(prompt).toBe(baseline);
    expect(prompt.startsWith(`${heading}\n`)).toBe(true);
    expect(prompt).toMatch(/派生读值.*onChange.*新值.*反向换算/u);
    expect(prompt).not.toMatch(/OPENAI_|test-model-|https?:\/\/|温度|摄氏|华氏|松饼|食谱|配料|阶梯|计价|留出题/u);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('covers the same component registry in the page groups and production topics', () => {
  expect(Object.values(componentGroups).flat().sort()).toEqual([...componentTypes].sort());
  expect(Object.values(componentTopics).flat().sort()).toEqual([...componentTypes].sort());
  const prompt = buildGenerationInstructions('legacy', false);
  for (const [topic, members] of Object.entries(componentTopics)) {
    expect(prompt.split('\n')).toContain(`${topic} ${members.join('、')}`);
  }
});

it.each(modelProtocols)('compiles the %s initial example and all generated component examples', async protocol => {
  const prompt = buildGenerationInstructions(protocol, false);
  expect(prompt.startsWith('Intelligent UI 输出指令 v20\n')).toBe(true);
  expect(Buffer.byteLength(prompt)).toBeLessThan(Buffer.byteLength(buildInstructions(protocol)));
  expect(prompt).toContain('静态内容可用 Markdown');
  expect(prompt).toContain('空数组和空字符串是否适用于某字段，以该字段契约为准');
  expect(prompt).toContain('始终沿用本轮协议');
  const example = prompt.split('\n最小交互示例\n')[1];
  const generated = compileSource(example, 'prompt-initial', protocol);
  expect((await renderTestProgram(generated)).children?.map(node => node.type)).toEqual(['Markdown', 'Slider', 'Value']);
  expect(generated.bindings).toHaveLength(1);
  for (const component of componentTypes) {
    const document = compileSource(encodeExample(protocol, componentExample(component)), 'prompt-lookup', protocol);
    expect((await renderTestProgram(document)).children?.[0].type, component).toBe(component);
  }
});

it.each(['cfg', 'json'] as const)('gives %s its own format and keeps the shared component registry', protocol => {
  const prompt = buildInstructions(protocol);
  const entries = (value: string) => value.match(/^\w+ \[(?:容器|叶节点)\].*$/gmu);
  expect(entries(buildInstructions(protocol, 'expanded'))).toEqual(entries(buildInstructions('legacy', 'expanded')));
  expect(prompt).not.toMatch(/```|围栏/u);
  expect(prompt).toContain('每个 jsx 块可含一个或多个并列的顶层组件');
  const [, interaction, collection, dynamicView] = prompt.split(exampleHeading);
  if (protocol === 'cfg') {
    expect(prompt).toContain('一次 render_ui 工具调用');
    expect(Array.from(interaction.matchAll(/^@@(md|js|jsx)$/gmu), ([, kind]) => kind))
      .toEqual(['md', 'js', 'jsx', 'js', 'jsx']);
    expect(Array.from(collection.matchAll(/^@@(md|js|jsx)$/gmu), ([, kind]) => kind))
      .toEqual(['js', 'jsx', 'js', 'jsx', 'jsx']);
    expect(collection).toMatch(/<Table [^\n]+\n@@end\n$/u);
    expect(Array.from(dynamicView.matchAll(/^@@(md|js|jsx)$/gmu), ([, kind]) => kind))
      .toEqual(['js', 'jsx']);
  } else {
    const interactionBlocks = JSON.parse(interaction).blocks;
    const collectionBlocks = JSON.parse(collection).blocks;
    expect(interactionBlocks.map(Object.keys)).toEqual([['md'], ['js'], ['jsx'], ['js'], ['jsx']]);
    expect(collectionBlocks.map(Object.keys)).toEqual([['js'], ['jsx'], ['js'], ['jsx'], ['jsx']]);
    expect(collectionBlocks[4].jsx).toContain('<Table');
    expect(JSON.parse(dynamicView).blocks.map(Object.keys)).toEqual([['js'], ['jsx']]);
  }
});

it.each(modelProtocols)('%s 实际各轮指令说明可选能力，示例不指定实现方式', protocol => {
  for (const lookup of [true, false]) {
    const prompt = buildGenerationInstructions(protocol, lookup);
    const guidance = prompt.split('组件索引')[0];
    expect(guidance).toContain('示例仅供参考');
    expect(guidance).toContain('具名回调');
    expect(guidance).toContain('回调工厂');
    expect(guidance).toContain('formatNumber(value, precision)');
    expect(guidance).not.toContain('不可转交');
    expect(guidance).toContain('key 是单独的身份标识');
    if (!lookup) expect(guidance).toContain('无法确认必填项或约束时，改用已知合法的组件或 Markdown');
    if (protocol === 'legacy') expect(guidance).toContain('JSX 表达式可求值，事件回调在触发时执行');
    if (protocol === 'cfg') expect(guidance).not.toContain('改选 B');
    expect(guidance).toContain('事件是唯一的状态写入口');
    expect(guidance).not.toMatch(/推荐用 setX|必须用 map|\.map\(|onClick=|行内回调按 ID|条件和列表表达式只放在静态容器/u);
    expect(guidance).toContain('始终沿用本轮协议');
  }
});
