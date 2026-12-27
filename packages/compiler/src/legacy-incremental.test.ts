import { expect, it } from 'vitest';
import { compileSource, SourceCompiler } from './index';

it('publishes changes when a dynamic expression closes or earlier source is replaced', () => {
  const compiler = new SourceCompiler('legacy-incremental', { protocol: 'legacy', recover: true });
  const setup = '```js live\nconst rows = [{ id: "a", label: "甲" }];\n```\n';
  const first = compiler.append(setup + '<Box>\n<Text content="原文" />\n');
  expect(first.snapshot).toMatchObject({ version: 1 });
  expect(compiler.append('{rows.map(row => ')).toEqual({});
  expect(compiler.append('<Text key={row.id} ')).toEqual({});

  const next = compiler.append('content={row.label} />)}\n');
  expect(next.snapshot).toMatchObject({ version: 2, views: [{ index: 1 }] });
  expect(compiler.append('</Box>\n')).toEqual({});
  expect(compiler.finish()).toEqual({});

  const changed = compiler.source.replace('原文', '修订');
  expect(compiler.replace(changed, true).snapshot).toEqual({
    ...compileSource(changed, 'legacy-incremental', 'legacy'), version: 3,
  });
});

it('continues to report attribute repairs while a legacy tail is incomplete', () => {
  const compiler = new SourceCompiler('legacy-repair', { protocol: 'legacy', recover: true });
  const first = compiler.append('<Box>\n<Text content="原文" size="large" />\n');
  expect(first.repairs).toHaveLength(1);
  expect(compiler.append('{rows.map(row => ')).toEqual({ repairs: first.repairs });
});
