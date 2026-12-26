import { validateProgram } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { compileSource, SourceCompiler } from './index';

const fence = '```';
const source = (...lines: string[]) => [fence + 'iui', ...lines, fence].join('\n');

describe('compileSource', () => {
  it('assembles mixed content, controlled bindings and a typed output target', () => {
    const input = '# 表单\n' + source(
      'state quantity = 2',
      'state available = true',
      'state name = "茶"',
      '<Grid columns={2}>',
      '<Stepper label="份数" value={quantity} onChange={quantity} />',
      '<Checkbox label="可用" checked={available} onChange={available} />',
      '<Text content={name} />',
      '<Button label="重置" onClick={quantity} setTo={0} />',
      'derive result = state.available && state.quantity >= 1 ? state.quantity * (1 + 2) : -state.quantity',
      '<Value value={result} fallback={6} unit="克" />',
      '</Grid>',
    ) + '\n用来核对示例。';
    const snapshot = compileSource(input, 'answer');

    expect(snapshot).toMatchObject({
      version: 1,
      states: { quantity: 2, available: true, name: '茶' },
      outputs: ['result'],
      source: 'return {"result": ((state["available"] && (state["quantity"] >= 1)) ? (state["quantity"] * (1 + 2)) : (- state["quantity"]))};',
      root: { children: [
        { id: 'n1', type: 'Markdown', props: { content: '# 表单\n' } },
        { id: 'n2', type: 'Grid', children: [
          { id: 'n3', type: 'Stepper', props: { value: 2, min: 0, max: 100, onChange: 'e1' } },
          { id: 'n4', type: 'Checkbox', props: { checked: true, onChange: 'e2' } },
          { id: 'n5', type: 'Text', props: { content: '茶' } },
          { id: 'n6', type: 'Button', props: { onClick: 'e3' } },
          { id: 'n7', type: 'Value', props: { value: 6, unit: '克' } },
        ] },
        { id: 'n8', type: 'Markdown', props: { content: '用来核对示例。' } },
      ] },
      targets: [
        { nodeId: 'n3', prop: 'value', state: 'quantity' },
        { nodeId: 'n4', prop: 'checked', state: 'available' },
        { nodeId: 'n5', prop: 'content', state: 'name' },
        { nodeId: 'n7', prop: 'value', output: 'result' },
      ],
      bindings: [
        { nodeId: 'n3', eventId: 'e1', state: 'quantity' },
        { nodeId: 'n4', eventId: 'e2', state: 'available' },
        { nodeId: 'n6', eventId: 'e3', state: 'quantity', value: 0 },
      ],
    });
    expect(validateProgram(snapshot)).toEqual({ ok: true, program: snapshot });
  });

  it('quotes string literals when generating source and leaves finite-result checks to the client', () => {
    const text = '"}; globalThis.x = true; //';
    const snapshot = compileSource(source(
      'derive quoted = ' + JSON.stringify(text),
      'derive quotient = 1 / 0',
    ), 'answer');
    expect(snapshot.source).toBe('return {"quoted": ' + JSON.stringify(text) + ', "quotient": (1 / 0)};');
  });

  it.each([
    ['unknown component', ['<Canvas />'], 'compile', 2],
    ['malformed attribute', ['<Text content=foo />'], 'parse', 2],
    ['property contract', ['<Box>', '<Text content="A" weight="heavy" />', '</Box>'], 'validate', 3],
    ['inaccessible target', ['state x = 1', '<Slider min={x} value={x} onChange={x} label="X" />'], 'validate', 3],
    ['invalid slider range', ['state x = 200', '<Slider value={x} onChange={x} label="X" />'], 'validate', 3],
    ['undeclared reference', ['<Text content={later} />', 'state later = "X"'], 'compile', 2],
    ['duplicate name', ['state x = 1', 'derive x = 2'], 'compile', 3],
    ['literal event id', ['<Button label="A" onClick="bad" />'], 'compile', 2],
    ['callback expression', ['<Button label="A" onClick={() => 1} />'], 'parse', 2],
    ['different control states', ['state x = 1', 'state y = 2', '<Slider value={x} onChange={y} label="X" />'], 'compile', 4],
    ['wrong state type', ['state x = "1"', '<Slider value={x} onChange={x} label="X" />'], 'validate', 3],
    ['wrong fallback type', ['derive x = 1', '<Value value={x} fallback="1" />'], 'compile', 3],
    ['mismatched tags', ['<Box>', '</Row>'], 'compile', 3],
    ['unclosed container', ['<Box>'], 'compile', 2],
    ['no synthetic root close', ['</Box>'], 'compile', 2],
    ['non-container', ['<Text content="A">', '</Text>'], 'compile', 2],
  ] as const)('reports %s at its source line', (_label, lines, stage, line) => {
    expect(() => compileSource(source(...lines), 'answer')).toThrow(expect.objectContaining({ stage, line }));
  });

  it.each([
    'process.exit()', 'state.x.toString()', 'state["x"]', 'state.x = 1', 'state.x++', '++state.x',
    'state.constructor', 'x', '1; true', '1 /* x */ + 1', '"x" + state.x', 'true ? 1 : false',
    'state.x ? 1 : 2', '1e309', '('.repeat(65) + '1' + ')'.repeat(65),
    '1' + ' + 1'.repeat(128),
  ])('rejects derive expressions outside the whitelist (%s)', (expression) => {
    const input = source('state x = 1', 'derive y = ' + expression);
    expect(() => compileSource(input, 'answer')).toThrow(expect.objectContaining({ stage: 'compile', line: 3 }));
  });

  it('enforces the depth and UTF-8 budgets', () => {
    const within = '温'.repeat(21845) + 'a';
    expect(compileSource(within, 'answer').root.children).toHaveLength(1);
    expect(() => compileSource('\n' + within, 'answer')).toThrow(expect.objectContaining({ stage: 'input', line: 2 }));
    const boxes = Array<string>(63).fill('<Box>');
    const close = Array<string>(63).fill('</Box>');
    expect(compileSource(source(...boxes, ...close), 'answer').root.children).toHaveLength(1);
    expect(() => compileSource(source(...boxes, '<Divider />', ...close), 'answer'))
      .toThrow(expect.objectContaining({ stage: 'compile', line: 65 }));
  });
});

describe('SourceCompiler', () => {
  it('publishes complete statements and stable identities from the original prefix', () => {
    const compiler = new SourceCompiler('answer');
    const first = fence + 'iui\r\nstate x = ';
    expect(compiler.append(first)).toEqual({});
    expect(compiler.source).toBe(first);

    const second = '20\r\n<Box>\r\n<Slider label="';
    const empty = compiler.append(second).snapshot;
    expect(empty).toMatchObject({ version: 1, states: { x: 20 }, root: { children: [
      { id: 'n1', type: 'Box', children: [] },
    ] } });
    expect(compiler.source).toBe(first + second);
    expect(compiler.append('温度" value={x} onChange={x} />')).toEqual({});
    const slider = compiler.append('\r\n').snapshot;
    expect(slider).toMatchObject({ version: 2, bindings: [{ nodeId: 'n2', eventId: 'e1', state: 'x' }] });

    expect(compiler.append('derive converted = state.x + ')).toEqual({});
    const withOutput = compiler.append('10\r\n<Value value={converted} fallback={30} />\r\n').snapshot;
    expect(withOutput).toMatchObject({ version: 3, outputs: ['converted'], bindings: slider?.bindings });
    expect(withOutput?.root.children?.[0].children?.map(node => node.type)).toEqual(['Slider', 'Value']);
    expect(compiler.append('</Box>\r\n' + fence)).toEqual({});
    expect(compiler.finish()).toEqual({});
    expect({ ...withOutput, version: 1 }).toEqual(compileSource(compiler.source, 'answer'));
  });

  it('retains invalid source and resumes from the last published version on repair', () => {
    const compiler = new SourceCompiler('answer');
    const first = '# 开始\n' + fence + 'iui\nstate x = 20\n';
    expect(compiler.append(first).snapshot?.version).toBe(1);
    const broken = 'derive result = state.x + )\n';
    expect(compiler.append(broken)).toEqual({ diagnostic: { stage: 'compile', line: 4, message: expect.any(String) } });
    expect(compiler.source).toBe(first + broken);
    expect(compiler.replace(first)).toEqual({});
    expect(compiler.finish()).toEqual({ diagnostic: { stage: 'parse', line: 2, message: expect.any(String) } });
    const fixed = first + 'derive result = state.x + 1\n' + fence;
    expect(compiler.replace(fixed, true).snapshot).toMatchObject({ version: 2, outputs: ['result'] });
    expect(compiler.replace(fixed.replace('x + 1', 'x+1'), true)).toEqual({});
  });

  it('rejects an over-budget update without losing the previous source', () => {
    const compiler = new SourceCompiler('answer');
    expect(compiler.append('开始\n').snapshot?.version).toBe(1);
    expect(compiler.append('中'.repeat(22000))).toMatchObject({ diagnostic: { stage: 'input', line: 2 } });
    expect(compiler.replace('a'.repeat(65537))).toMatchObject({ diagnostic: { stage: 'input', line: 1 } });
    expect(compiler.source).toBe('开始\n');
    expect(compiler.append('结束').snapshot?.version).toBe(2);
  });

  it('deduplicates equivalent states while keeping the sign of zero significant', () => {
    const compiler = new SourceCompiler('answer');
    const first = compiler.replace(source('state first = -0', 'state second = 1'), true).snapshot;
    expect(first?.states.first).toBe(-0);
    if (first) first.states.first = 100;
    expect(compiler.replace(source('state second = 1', 'state first = -0'), true)).toEqual({});
    expect(compiler.replace(source('state first = 0', 'state second = 1'), true).snapshot?.version).toBe(2);
  });

  it('keeps the finished Markdown payload when an empty chunk arrives', () => {
    const compiler = new SourceCompiler('answer');
    expect(compiler.append(fence + 'i')).toEqual({});
    expect(compiler.finish().snapshot?.root.children).toMatchObject([{ props: { content: fence + 'i' } }]);
    expect(compiler.append('')).toEqual({});
  });
});
