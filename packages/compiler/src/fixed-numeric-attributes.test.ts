import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { expect, it } from 'vitest';
import { RuntimeController } from '../../runtime/src/controller';
import { createQuickJSEngine } from '../../runtime/src/quickjs';
import { compileSource } from './index';

const answerId = 'fixed-numeric-attributes';
const js = 'const [durationMinutes, setDurationMinutes] = useState(120);';

function encode(protocol: ModelProtocol, jsx: string) {
  if (protocol === 'json') return JSON.stringify({ blocks: [{ js }, { jsx }] });
  if (protocol === 'cfg') return `@@js\n${js}\n@@end\n@@jsx\n${jsx}\n@@end\n`;
  return `\`\`\`js live\n${js}\n\`\`\`\n${jsx}\n`;
}

it.each(modelProtocols)('%s 固定与动态 JSX 共用有限的数值常量算式', async protocol => {
  const jsx = [
    '<Box>',
    '  <Slider label="时长" value={durationMinutes} onChange={setDurationMinutes} min={1*0} max={12*30} step={120/12} />',
    '  <Value value={durationMinutes} scale={1/60} precision={1} unit=" 小时" />',
    '  {[0].map(i => <Value key={i} value={durationMinutes + i} scale={+(2**2)/(5*48)} offset={-(3%2)} unit=" 小时" />)}',
    '</Box>',
  ].join('\n');
  const program = compileSource(encode(protocol, jsx), answerId, protocol);
  expect(program.sites.filter(site => site.fields.includes('value')).map(site => site.type)).toEqual(['Slider', 'Value']);
  expect(program.regions[0].sites).toMatchObject([{ type: 'Value', fields: ['value'] }]);

  const engine = await createQuickJSEngine();
  const runtime = new RuntimeController(answerId, engine);
  try {
    const constants = await engine.evaluate('return { scale: 1/60, offset: -(3%2) };', {}, ['scale', 'offset']);
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    const [slider] = runtime.getSnapshot().tree!.children![0].children!;
    if (slider.type !== 'Slider') throw new Error('缺少时长控件');
    expect(slider.props).toMatchObject({ min: 0, max: 360, step: 10 });
    const values = () => runtime.getSnapshot().tree?.children?.[0].children?.slice(1).map((node, index) => {
      if (node.type !== 'Value' || node.props.value === undefined) throw new Error('缺少时长读数');
      expect(node.props.scale).toBe(constants.scale);
      expect(node.props.offset).toBe(index === 0 ? 0 : constants.offset);
      return node.props.value * node.props.scale + node.props.offset;
    });
    expect(values()).toEqual([2, 1]);
    expect(await runtime.dispatch({ type: 'change', nodeId: slider.id, eventId: slider.props.onChange, value: 180 }, program.version))
      .toEqual({ status: 'committed' });
    expect(values()).toEqual([3, 2]);
  } finally { runtime.dispose(); }
});

it.each([
  'durationMinutes / 60', 'Math.pow(1, 60)', 'Number("60")', '({minutes:60}).minutes',
  '(durationMinutes === 120 ? 1 : 2)', '(1, 2)', '1n + 2n', '"1" + 2', '1 < 2',
  '1 / 0', '0 / 0', '2 ** 1024', '1e309 / 2',
])('固定数值属性拒绝非有限数值或范围以外的语法 %s', expression => {
  const value = `<Value value={durationMinutes} scale={${expression}} />`;
  expect(() => compileSource(encode('cfg', value), answerId, 'cfg')).toThrow(/scale 不允许动态绑定|必须是有限数值/);
  expect(() => compileSource(encode('cfg', `<Box>{[0].map(i => ${value})}</Box>`), answerId, 'cfg'))
    .toThrow(/scale 不允许动态绑定|必须是有限数值/);
});

it('普通可绑定属性和数字枚举继续输出动态值', async () => {
  const jsx = '<Grid columns={1+1}><Value value={durationMinutes} precision={1+1} /></Grid>';
  const program = compileSource(encode('cfg', jsx), answerId, 'cfg');
  expect(program.sites).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'Grid', fields: ['columns'] }),
    expect.objectContaining({ type: 'Value', fields: expect.arrayContaining(['precision']) }),
  ]));
  const runtime = new RuntimeController(answerId, await createQuickJSEngine());
  try {
    expect(await runtime.apply(program)).toEqual({ status: 'committed' });
    expect(runtime.getSnapshot().tree?.children).toMatchObject([
      { type: 'Grid', props: { columns: 2 }, children: [{ type: 'Value', props: { precision: 2 } }] },
    ]);
  } finally { runtime.dispose(); }
});

it('静态数值算式在求值前受嵌套深度和节点数量限制', () => {
  const jsx = (expression: string) => `<Value value={durationMinutes} scale={${expression}} />`;
  const deep = '1+'.repeat(66) + '1';
  let wide = '1';
  for (let depth = 0; depth < 12; depth++) wide = `(${wide}+${wide})`;
  expect(() => compileSource(encode('cfg', jsx(deep)), answerId, 'cfg')).toThrow(/64 层/);
  expect(() => compileSource(encode('cfg', jsx(`${wide}+1`)), answerId, 'cfg')).toThrow(/8192 个节点/);
});

it('分别小于上限的静态数值算式也共享程序节点预算', () => {
  let expression = '1';
  for (let depth = 0; depth < 11; depth++) expression = `(${expression}+${expression})`;
  const value = `<Value value={durationMinutes} scale={${expression}} />`;
  expect(() => compileSource(encode('cfg', value), answerId, 'cfg')).not.toThrow();
  expect(() => compileSource(encode('cfg', `<Box>${value}${value}</Box>`), answerId, 'cfg')).toThrow(/8192 个节点/);
});
