import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepairConfig } from '../config';
import { canRequestRepair, requestRepair, type RepairInput } from './provider';

const config: RepairConfig = { model: 'offline-repair', maxTargets: 3 };
const apiKey = 'fake-unit-auth-canary';
const question = '补全这个合成的登记界面。';
const usage = { input_tokens: 18, output_tokens: 7 };
const unit = {
  id: 'unit-1234-5678', kind: 'unit', source: '<Input label="备注" value="" onChange={setCount} />',
  available: [], required: [], problem: '文本输入与已有状态的类型不一致。',
  scope: { language: 'jsx', components: ['Input'], states: [{ name: 'count', setter: 'setCount', type: 'number' }],
    canDeclare: true, feedback: '前次建议未绑定独立的可编辑状态。' },
} satisfies RepairInput;
const js = {
  ...unit, id: 'unit-9000-9220', source: 'const computed = count + absent;', available: ['count'], required: ['count'],
  scope: { language: 'js', components: [], states: unit.scope.states, canDeclare: false },
} satisfies RepairInput;
const expression: RepairInput = {
  id: 'expression-1-2', kind: 'expression', source: 'count +', available: ['count'], required: ['count'], problem: '缺少操作数。',
};
const replacement = '<Input label="备注" value={remark} onChange={setRemark} />';
const setup = 'const [remark, setRemark] = useState("");';
const fetchMock = vi.fn<typeof fetch>();

function respond(text: string) {
  fetchMock.mockResolvedValueOnce(Response.json({
    status: 'completed', error: null, usage,
    output: [{ id: 'offline', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }],
  }));
}

function request(targets: readonly RepairInput[]) {
  return requestRepair(config, apiKey, question, targets, new AbortController().signal);
}

function repair(replacement: string | null, setup: string | null, id = 'unit') {
  return JSON.stringify({ repairs: [{ id, replacement, setup }] });
}

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new Error('offline SDK replacement was not configured'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

it('只发送授权单元、相关组件契约及静态绑定描述，回执恢复内部目标 ID', async () => {
  const internal = { ...unit, start: 1234, end: 5678, answerSource: apiKey, userState: { count: 123 },
    scope: { ...unit.scope, values: { count: apiKey }, states: [{ ...unit.scope.states[0], value: apiKey }] } };
  respond(repair(replacement, setup));
  expect(canRequestRepair(config, apiKey, question, [internal])).toBe(true);
  await expect(request([internal])).resolves.toEqual({ repairs: [{ id: unit.id, replacement, setup }], usage });
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(body.input)).toEqual({ question, targets: [{ ...unit, id: 'unit' }] });
  expect(body.instructions).toContain('Input [叶节点]');
  expect(body.instructions).not.toContain('Row [容器]');
  expect(body.instructions).not.toContain('Box [容器]');
  expect(body.instructions).toContain('useState(literal)');
  expect(body.instructions).toContain('只读名不能写入');
  expect(body.instructions).toContain('派生值');
  expect(body.instructions).toContain('诊断可能不全');
  expect(body.instructions).toContain('类型匹配');
  expect(body.instructions).not.toContain('DatePicker [叶节点]');
  expect(JSON.stringify(body)).not.toMatch(/1234|5678|answerSource|userState|fake-unit-auth-canary/);
  expect(body.text.format).toMatchObject({ type: 'json_schema', strict: true, schema: { additionalProperties: false,
    properties: { repairs: { minItems: 1, maxItems: 1, items: {
      additionalProperties: false, required: ['id', 'replacement', 'setup'], properties: {
        id: { enum: ['unit'] }, replacement: { type: ['string', 'null'], minLength: 1, maxLength: 6000 },
        setup: { type: ['string', 'null'], minLength: 1, maxLength: 1200 },
      },
    } } },
  } });
});

it('修复请求只列受保护的控件字段，不能附带原状态或表达式副本', async () => {
  const fixedProps = [{ type: 'Input', props: ['onChange'], state: apiKey, text: '不应出现的表达式' }];
  const target = { ...unit, scope: { ...unit.scope, fixedProps } };
  respond(repair(null, null));
  await request([target]);
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(JSON.parse(body.input).targets[0].scope.fixedProps).toEqual([{ type: 'Input', props: ['onChange'] }]);
  expect(body.instructions).toContain('scope.fixedProps');
  expect(body.instructions).toContain('原样');
  expect(JSON.stringify(body)).not.toMatch(/fake-unit-auth-canary|不应出现的表达式/);
});

it('JS 单元没有组件目录或声明权限，仍可返回完整计算或整组放弃', async () => {
  for (const replacement of ['const computed = count * 2;', null]) {
    respond(repair(replacement, null));
    await expect(request([js])).resolves.toEqual({ repairs: [{ id: js.id, replacement, setup: null }], usage });
    const body = await new Request(...fetchMock.mock.calls.at(-1)!).json();
    expect(body.instructions).not.toContain('Row [容器]');
    expect(body.text.format.schema.properties.repairs.items.properties.setup).toEqual({ type: 'null' });
  }
});

it('叶节点可作为不附带声明的整单元提议，目录区分容器与叶节点', async () => {
  const leaf: RepairInput = { ...unit, source: '<Tooltip label="详情" content="备注"><Icon name="info" /></Tooltip>',
    scope: { language: 'jsx', components: ['Tooltip', 'Icon', 'Row'], states: [], canDeclare: false,
      requiredLeaves: { Tooltip: 1 } } };
  const fixed = '<Row><Tooltip label="详情" content="备注" /><Icon name="info" /></Row>';
  respond(repair(fixed, null));
  await expect(request([leaf])).resolves.toMatchObject({ repairs: [{ id: leaf.id, replacement: fixed, setup: null }] });
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(body.instructions).toContain('Tooltip [叶节点]');
  expect(body.instructions).toContain('Icon [叶节点]');
  expect(body.instructions).toContain('Row [容器]');
  expect(body.instructions).not.toContain('Box [容器]');
  expect(body.instructions).toContain('requiredLeaves');
  expect(body.instructions).not.toContain('scope.states');
  expect(JSON.parse(body.input).targets[0].scope.requiredLeaves).toEqual({ Tooltip: 1 });
  expect(body.instructions).not.toContain('Input [叶节点]');
  expect(body.instructions).not.toContain(fixed);
});

it('未识别 JSX 可在只提供基础容器时放弃', async () => {
  const target: RepairInput = { ...unit, source: '<Unrecognized />', scope: { language: 'jsx', components: ['Row'], states: [], canDeclare: false } };
  respond(repair(null, null));
  await expect(request([target])).resolves.toEqual({ repairs: [{ id: unit.id, replacement: null, setup: null }], usage });
  const body = await new Request(...fetchMock.mock.calls[0]).json();
  expect(body.instructions).toContain('Row [容器]');
  expect(body.instructions).not.toContain('Input [叶节点]');
});

it('接受共享长度边界并保留本次请求的内部 ID 和声明授权', async () => {
  const target: RepairInput = { ...unit, source: unit.source.padEnd(6000), scope: { ...unit.scope, feedback: '字'.repeat(300) } };
  const ordinary = replacement.padEnd(6000);
  const declarations = setup.padEnd(1200);
  fetchMock.mockImplementationOnce(async () => {
    target.id = 'changed-during-request';
    target.scope!.canDeclare = false;
    return Response.json({ status: 'completed', usage, output: [{
      type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: JSON.stringify({ repairs: [{ setup: declarations, replacement: ordinary, id: 'unit' }] }) }],
    }] });
  });
  expect(canRequestRepair(config, apiKey, question, [target])).toBe(true);
  await expect(request([target])).resolves.toEqual({ repairs: [{ id: unit.id, replacement: ordinary, setup: declarations }], usage });
});

it.each([
  [unit, expression], [unit, js], [{ ...unit, scope: undefined }], [{ ...unit, required: ['unknown'] }],
  [{ ...unit, source: unit.source.padEnd(6001) }], [{ ...unit, source: unit.source.replace('备注', apiKey) }],
  [{ ...unit, scope: { ...unit.scope, components: [] } }],
  [{ ...unit, scope: { ...unit.scope, fixedProps: [] } }],
  [{ ...unit, scope: { ...unit.scope, fixedProps: [{ type: 'Input', props: [] }] } }],
  [{ ...unit, scope: { ...unit.scope, fixedProps: [{ type: 'Input', props: ['checked'] }] } }],
  [{ ...unit, scope: { ...unit.scope, fixedProps: [{ type: 'Input', props: ['value', 'value'] }] } }],
  [{ ...unit, scope: { ...unit.scope, fixedProps: [{ type: 'Input', props: [apiKey] }] } }],
  [{ ...unit, scope: { ...unit.scope, fixedProps: [{ type: 'Switch', props: ['checked'] }] } }],
  [{ ...js, scope: { ...js.scope, fixedProps: [{ type: 'Input', props: ['value'] }] } }],
  [{ ...unit, scope: { ...unit.scope, requiredLeaves: { Image: 1 } } }],
  [{ ...unit, scope: { ...unit.scope, requiredLeaves: { Input: 0 } } }],
  [{ ...unit, scope: { ...unit.scope, requiredLeaves: { Input: 1.5 } } }],
  [{ ...unit, scope: { ...unit.scope, components: ['Box'], requiredLeaves: { Box: 1 } } }],
  [{ ...unit, scope: { ...unit.scope, components: ['constructor'] } }],
  [{ ...unit, scope: { ...unit.scope, components: ['Input', 'Input'] } }],
  [{ ...unit, scope: { ...unit.scope, states: [{ name: 'count', setter: 'object.setCount', type: 'number' }] } }],
  [{ ...unit, scope: { ...unit.scope, states: [{ name: 'count', setter: 'setCount', type: 'secret' }] } }],
  [{ ...unit, scope: { ...unit.scope, feedback: '字'.repeat(301) } }],
  [{ ...unit, scope: { ...unit.scope, feedback: apiKey } }],
  [{ ...js, scope: { ...js.scope, canDeclare: true } }], [{ ...js, source: unit.source }],
] satisfies RepairInput[][])('预检和发送均拒绝混批、错误作用域或敏感上下文 %#', async (...batch) => {
  expect(canRequestRepair(config, apiKey, question, batch)).toBe(false);
  await expect(request(batch)).rejects.toMatchObject({ kind: 'invalidInput' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  repair(replacement, null, unit.id), repair(replacement, null, 'unexpected'), repair(null, setup),
  repair(replacement, setup.replace('""', JSON.stringify(apiKey))), repair(replacement, setup.padEnd(1201)),
  repair(replacement.padEnd(6001), null),
  repair(`\`\`\`jsx\n${replacement}\n\`\`\``, null), repair(replacement, ' '), repair('const value = count;', null),
  String.raw`{"repairs":[{"id":"unit","replacement":null,"setup":null,"\u0073etup":null}]}`,
  '{"repairs":[{"id":"unit","replacement":null}]}',
  '{"repairs":[{"id":"unit","replacement":null,"setup":null,"start":1234}]}',
  '{"repairs":[{"id":"unit","replacement":null,"setup":null},{"id":"unit","replacement":null,"setup":null}]}',
])('拒绝错误目标、超限内容、多余字段及不完整的原子建议 %#', async text => {
  respond(text);
  await expect(request([unit])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
});

it('收到 JS 或无插入权限 JSX 的 setup 时丢弃整个响应', async () => {
  for (const [target, code] of [[js, 'const computed = count + 1;'], [{ ...unit, scope: { ...unit.scope, canDeclare: false } }, replacement]] as const) {
    respond(repair(code, setup));
    await expect(request([target])).rejects.toMatchObject({ kind: 'invalidOutput', usage });
  }
});
