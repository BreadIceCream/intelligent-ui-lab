// 只测量 instructions。可选 --tokens 需要本机 Python + tiktoken 的 o200k_base 分词表。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
const { module: { buildGenerationInstructions, buildInstructions } } = await runnerImport(resolve('apps/server/src/model/prompt.ts'));
const { module: { modelProtocols } } = await runnerImport(resolve('packages/protocol/src/index.ts'));
const rows = modelProtocols.flatMap(protocol => [
  { protocol, style: 'expanded', text: buildInstructions(protocol, 'expanded') },
  { protocol, style: 'compact', text: buildInstructions(protocol) },
  { protocol, style: 'index', text: buildGenerationInstructions(protocol) },
]);
const counts = process.argv.includes('--tokens')
  ? JSON.parse(execFileSync('python', ['-c', [
    'import json,sys,tiktoken',
    'encoding=tiktoken.get_encoding("o200k_base")',
    'prompts=json.loads(sys.stdin.buffer.read())',
    'print(json.dumps([len(encoding.encode_ordinary(text)) for text in prompts]))',
  ].join('\n')], { input: JSON.stringify(rows.map(row => row.text)), encoding: 'utf8' }))
  : null;

const metrics = rows.map(({ protocol, style, text }, i) => ({
  protocol, style, version: text.split('\n', 1)[0],
  utf8Bytes: Buffer.byteLength(text), utf16Units: text.length,
  ...(counts && { o200kBase: counts[i] }),
  sha256: createHash('sha256').update(text).digest('hex'),
}));
console.log(JSON.stringify(metrics, null, 2));
for (let i = 0; i < metrics.length; i += 3) {
  const [expanded, compact, index] = metrics.slice(i, i + 3);
  assert(compact.utf8Bytes < expanded.utf8Bytes, `${compact.protocol} 新目录体积未下降`);
  assert(index.utf8Bytes < compact.utf8Bytes, `${index.protocol} 首轮索引体积未下降`);
  if (counts) assert(compact.o200kBase < expanded.o200kBase, `${compact.protocol} 新目录 Token 未减少`);
  if (counts) assert(index.o200kBase < compact.o200kBase, `${index.protocol} 首轮索引 Token 未减少`);
}
