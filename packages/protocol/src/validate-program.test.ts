import { describe, expect, it } from 'vitest';
import { validateProgram, type ProgramSnapshot } from './index';

const program: ProgramSnapshot = {
  answerId: 'sample', schemaVersion: 2, version: 1,
  states: { n: 1 }, outputs: [], collections: {},
  source: 'return { $ui:{id:"id", type:"Slider",props:{label:"数量", value:state.n,onChange:"move"}} };',
  sites: [{ id: 'id', type: 'Slider', fields: ['value'], read: 'n' }],
  bindings: [{ nodeId: 'id', eventId: 'move', state: 'n' }],
  regions: [{ id: 'rows', sites: [{ type: 'Button', fields: ['label'], writes: ['n'] }] }],
};

describe('只接受可执行的第二版界面程序', () => {
  it('从纯数据复制权限清单，保留程序体且不执行', () => {
    const input = { ...program, source: 'throw new Error("仅在客体执行");' };
    const result = validateProgram(input);
    expect(result).toEqual({ ok: true, program: input });
    if (result.ok) expect(result.program.sites).not.toBe(input.sites);
  });

  it.each([
    { schemaVersion: 1 }, { version: 1.1 }, { answerId: '' }, { source: '' },
    { source: '界'.repeat(90000) }, { root: {} }, { targets: [] }, { views: [] }, { render: 'return 1' },
    { outputs: ['$ui'] }, { outputs: ['x', 'x'] }, { collections: { x: 'number[]' } },
    { outputs: ['x'], collections: { x: 'ui' } }, { bindings: [] },
    { states: { n: '错误类型' } }, { sites: [...program.sites, ...program.sites] },
    { sites: [{ ...program.sites[0], read: 'unknown' }] },
    { sites: [{ ...program.sites[0], fields: ['onChange'] }] },
    { bindings: [{ ...program.bindings[0], action: { source: 'return {}', writes: ['unknown'] } }] },
    { regions: [{ id: 'rows', sites: [{ type: 'Text', fields: [], writes: ['n'] }] }] },
    { regions: [{ id: 'rows', sites: [{ type: 'Button', fields: [], writes: ['other'] }] }] },
    { regions: [{ id: 'rows', sites: [{ type: 'Button', fields: [] }] }] },
    { regions: [{ id: 'rows', sites: [{ type: 'Untrusted', fields: [] }] }] },
  ])('拒绝旧格式、结构或权限异常 %#', patch => {
    expect(validateProgram({ ...program, ...patch }).ok).toBe(false);
  });

  it('拒绝访问器和自引用，不能靠赋值触发 getter', () => {
    let touched = false;
    expect(validateProgram({ ...program, get source() { touched = true; return '1'; } }).ok).toBe(false);
    expect(touched).toBe(false);
    const data: unknown[] = [];
    data.push(data);
    expect(validateProgram({ ...program, sites: data }).ok).toBe(false);
  });
});
