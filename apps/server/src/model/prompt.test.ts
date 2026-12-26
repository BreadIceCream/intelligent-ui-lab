import { compileSource } from '@iui/compiler';
import { componentTypes, iconNames, imageAssets, type UINode } from '@iui/protocol';
import { expect, it, vi } from 'vitest';
import { buildInstructions } from './prompt';

const fence = '```';
const components = {
  Box: '<Box gap="sm" />',
  Text: '<Text content="说明" color="secondary" />',
  Markdown: '<Markdown content="正文\\n\\n- 条目" density="compact" />',
  Slider: '<Slider label="比例" value={n} onChange={n} step={2} />',
  Button: '<Button label="重置" onClick={n} setTo={2} variant="secondary" />',
  Row: '<Row justify="between" wrap={true} />',
  Grid: '<Grid columns={2} />',
  Heading: '<Heading content="标题" level={2} />',
  Divider: '<Divider variant="dashed" />',
  Progress: '<Progress label="进展" value={n} tone="accent" />',
  Input: '<Input label="名称" value={text} onChange={text} />',
  Checkbox: '<Checkbox label="预览" checked={flag} onChange={flag} />',
  Select: '<Select label="方向" options={["左","右"]} value={text} onChange={text} />',
  Value: '<Value value={total} fallback={4} precision={0} />',
  Card: '<Card surface="subtle" />',
  List: '<List ordered={true} marker="none" />',
  Disclosure: '<Disclosure label="更多" variant="card" />',
  Image: `<Image asset="${imageAssets[0]}" alt="配图" width="half" />`,
  Icon: `<Icon name="${iconNames[0]}" label="图标" />`,
  Avatar: '<Avatar name="小林" shape="square" />',
  Badge: '<Badge content="就绪" tone="success" />',
  CodeBlock: '<CodeBlock code="echo hello" language="shell" wrap={true} />',
  Table: '<Table caption="对照" columns={["方向"]} rows={[["左"],["右"]]} striped={true} />',
  BarChart: '<BarChart label="数量" labels={["甲","乙"]} values={[1,2]} showGrid={false} />',
  LineChart: '<LineChart label="变化" labels={["甲","乙"]} values={[1,2]} unit="点" />',
  Switch: '<Switch label="开关" checked={flag} onChange={flag} />',
  Textarea: '<Textarea label="备注" value={text} onChange={text} rows={5} />',
  RadioGroup: '<RadioGroup label="方向" options={["左","右"]} value={text} onChange={text} orientation="horizontal" />',
  SegmentedControl: '<SegmentedControl label="方向" options={["左","右"]} value={text} onChange={text} fullWidth={true} />',
  Stepper: '<Stepper label="数量" value={n} onChange={n} />',
} satisfies Record<UINode['type'], string>;

it('lists the full shared registry exactly once and documents compilable properties', () => {
  const prompt = buildInstructions();
  const entries = Array.from(prompt.matchAll(/^(\w+) \[(容器|叶节点)\] (.*)$/gmu));
  expect(entries.map(([, name]) => name)).toEqual(componentTypes);
  const source = [
    fence + 'iui',
    'state n = 2',
    'state text = "左"',
    'state flag = false',
    'derive total = state.n * 2',
    ...componentTypes.map(name => components[name]),
    fence,
  ].join('\n');
  const snapshot = compileSource(source, 'prompt-contract');
  expect(snapshot.root.children?.map(node => node.type)).toEqual(componentTypes);
  expect(snapshot.bindings).toHaveLength(10);
  for (const [index, node] of (snapshot.root.children ?? []).entries()) {
    const [, , shape, description] = entries[index];
    expect(shape).toBe(node.children ? '容器' : '叶节点');
    for (const field of Object.keys(node.props)) {
      expect(description).toMatch(new RegExp(`(?:^|，)${field}\\??\\*? `, 'u'));
    }
  }
});

it('includes shared defaults, allowed values and the distinction between event and property binding', () => {
  const prompt = buildInstructions();
  expect(prompt).toMatch(/^Slider .*value\* 数值，min\? 数值（默认 0），max\? 数值（默认 100）/mu);
  expect(prompt).toMatch(/^Image .*aspectRatio\?\* 16:9\/4:3\/1:1（默认 "16:9"），fit\?\* cover\/contain（默认 "cover"）/mu);
  expect(prompt).toMatch(/^Badge .*tone\?\* neutral\/success\/warning（默认 "neutral"）/mu);
  expect(prompt).toMatch(/^Button .*onClick 状态引用，disabled\?\* 布尔（默认 false）/mu);
  expect(prompt).toMatch(/^Value .*scale\? 数值（默认 1），offset\? 数值（默认 0），precision\?\* .*默认 2/mu);
  expect(prompt).toContain('和 onChange 引用同一已声明状态');
  expect(prompt).toContain('onClick={状态名} setTo={同类型 JSON 标量}');
});

it('compiles the actual example in the SDK instructions and keeps ordinary fenced code as prose', () => {
  const prompt = buildInstructions();
  const [example] = prompt.match(/^```iui\n[\s\S]*?^```$/gmu) ?? [];
  expect(example).toBeDefined();
  const snapshot = compileSource('勾选后显示状态。\n' + example, 'prompt-example');
  expect(snapshot.root.children?.map(node => node.type)).toEqual(['Markdown', 'Checkbox', 'Text', 'Button']);
  expect(snapshot.outputs).toEqual(['status']);
  expect(snapshot.targets).toContainEqual({ nodeId: 'n3', prop: 'content', output: 'status' });
  expect(snapshot.bindings[1]).toMatchObject({ state: 'show', value: false });

  const prose = [fence + 'text', 'state show = false', '<Checkbox label="仅示例" />', fence].join('\n');
  expect(compileSource(prose, 'prompt-prose')).toMatchObject({
    root: { children: [{ type: 'Markdown', props: { content: prose } }] },
    bindings: [], outputs: [],
  });
});

it('builds versioned instructions without SDK settings, secrets or evaluation topics', () => {
  const baseline = buildInstructions();
  try {
    vi.stubEnv('OPENAI_API_KEY', 'test-model-secret-marker');
    vi.stubEnv('OPENAI_MODEL', 'test-model-name-marker');
    vi.stubEnv('OPENAI_BASE_URL', 'https://example.test/prompt-marker');
    const prompt = buildInstructions();
    expect(prompt).toBe(baseline);
    expect(prompt).toMatch(/^Intelligent UI 输出指令 v1\n/u);
    expect(prompt).not.toMatch(/OPENAI_|test-model-|https?:\/\/|温度|摄氏|华氏|松饼|食谱|配料|阶梯|计价|留出题/u);
  } finally {
    vi.unstubAllEnvs();
  }
});
