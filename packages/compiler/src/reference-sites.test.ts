import { modelProtocols, type ModelProtocol } from '@iui/protocol';
import { describe, expect, it } from 'vitest';
import { SourceCompiler } from './index';

function inspect(protocol: ModelProtocol, expression: string) {
  const prelude = 'const [memory,setMemory]=useState(true); const [other,setOther]=useState(false);';
  const script = 'const config = ' + expression + '; const dependent = config;';
  const raw = protocol === 'json'
    ? JSON.stringify({ blocks: [{ js: prelude }, { js: script }] }).replaceAll('记忆', '\\u8bb0\\u5fc6')
    : protocol === 'cfg' ? [prelude, script].map(line => '@@js\n' + line + '\n@@end\n').join('')
    : [prelude, script].map(line => '```js live\r\n' + line + '\r\n```\r\n').join('');
  const compiler = new SourceCompiler('sites', { protocol, recover: true });
  compiler.replace(raw, true);
  return { raw, compiler, sites: compiler.issues[0]?.sites };
}

describe.each(modelProtocols)('%s missing read sites', protocol => {
  it.each([
    '{记忆}', 'JSON.stringify({记忆})', '[{记忆}]', 'memory ? {记忆} : {}',
    'JSON.stringify([{note: "😀", nested: {记忆}}])',
  ])('captures the exact read inside %s, separate from blocked dependents', expression => {
    const { raw, compiler, sites } = inspect(protocol, expression);
    expect(compiler.issues.map(x => x.kind)).toEqual(['missing', 'blocked']);
    expect(compiler.issues[1].sites).toBeUndefined();
    expect(sites).toMatchObject([{ name: '记忆', role: 'field', deferred: false, available: ['memory', 'other'] }]);
    const [{ start, end, line, column }] = sites!;
    expect(raw.slice(start, end)).toBe(protocol === 'json' ? '\\u8bb0\\u5fc6' : '记忆');
    expect(raw.split('\n')[line - 1].slice(column - 1)).toMatch(protocol === 'json' ? /^\\u8bb0/ : /^记忆/);
  });

  it('uses the lexical binding at each callback and ignores a valid local binding', () => {
    const { sites } = inspect(protocol, '[true].map(memory => ({valid: memory, 记忆}))');
    expect(sites).toMatchObject([{ name: '记忆', role: 'field', deferred: true, available: ['other'] }]);
    expect(inspect(protocol, '[true].map(记忆 => ({记忆}))').sites).toBeUndefined();
    expect(inspect(protocol, '({记忆: memory})').sites).toBeUndefined();
  });

  it('tracks deferred execution through nested callbacks and instance fields', () => {
    expect(inspect(protocol, '[1].map(x => { const f = () => ({记忆}); return f(); })').sites)
      .toMatchObject([{ role: 'field', deferred: true }]);
    expect(inspect(protocol, 'class { value = {记忆} }').sites).toMatchObject([{ deferred: true }]);
    expect(inspect(protocol, 'class { static value = {记忆} }').sites).toMatchObject([{ deferred: false }]);
  });

  it('does not collapse repeated references or mistake a property name for a read', () => {
    const { sites } = inspect(protocol, '[{a: 记忆}, {b: 记忆}, memory.记忆]');
    expect(sites?.map(s => s.name)).toEqual(['记忆', '记忆']);
    expect(sites![0].start).toBeLessThan(sites![1].start);
  });
});
