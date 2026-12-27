import { readFileSync } from 'node:fs';
import { compileSource } from '../packages/compiler/src';
import { expect, it } from 'vitest';

it('keeps the offline evaluation preview in sync with its model-facing JSX source', async () => {
  const source = readFileSync(new URL('./evaluation.md', import.meta.url), 'utf8').replaceAll('\r', '');
  const result = compileSource(source, 'evaluation', 'legacy');
  await expect(JSON.stringify(result)).toMatchFileSnapshot('./evaluation.json');
});
