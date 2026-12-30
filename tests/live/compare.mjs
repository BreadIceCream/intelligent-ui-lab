// 只读取本机记录。保留缺失数据，避免把重复采样或缺失用量当成成功/零消耗。
import { readFileSync } from 'node:fs';
import { batchFile, readBatch } from './batch-paths.mjs';
import { comparisonUsage } from './evidence.mjs';

const batches = process.argv.slice(2, 5);
const cases = ['TEMP', 'FILTER', 'LAB'];
const optional = process.argv.slice(5);
if (batches.length !== 3 || (optional.length && (optional.length !== 2 ||
    optional[0] !== '--case' || !cases.includes(optional[1])))) {
  throw Error('用法：node tests/live/compare.mjs <C批次> <A批次> <B批次> [--case TEMP|FILTER|LAB]');
}
const rows = [];
const byCase = new Map();
const formats = ['cfg', 'legacy', 'json'];
let baseline;
for (const [index, batch] of batches.entries()) {
  const protocol = formats[index];
  const folder = readBatch(batch);
  const read = (...parts) => JSON.parse(readFileSync(batchFile(folder, ...parts), 'utf8'));
  for (const id of optional.length ? [optional[1]] : cases) {
    const { meta } = read(id + '.json');
    const browser = read(`${id}-${protocol}`, 'report.json');
    if (meta.mode !== '--live' || meta.id !== id || meta.protocol !== protocol ||
        browser.id !== id || browser.protocol !== protocol) throw Error(batch + '/' + id + ' 的来源或协议不一致');
    const usage = comparisonUsage(meta);
    const conditions = JSON.stringify([meta.model, meta.components, meta.fingerprint, meta.timeoutMs, meta.config?.reasoningEffort,
      meta.config?.maxOutputTokens, meta.config?.repair]);
    baseline ??= conditions;
    if (baseline !== conditions) throw Error('不同模型、代码、目录或时限的批次不可合并');
    if (!byCase.has(id)) byCase.set(id, [meta.question, meta.expected]);
    if (JSON.stringify(byCase.get(id)) !== JSON.stringify([meta.question, meta.expected])) throw Error('题目或判据变化');
    const style = meta.style && Object.values(meta.style);
    const complete = meta.end === 'answer.complete';
    const usable = complete && meta.strictCompiled && meta.exact && meta.rejected === 0 && meta.rawMatches;
    const reached = meta.interaction && Number(meta.interaction.actual) === meta.interaction.target;
    const target = reached && typeof browser.businessTarget === 'boolean' ? browser.businessTarget : null;
    const retention = browser.retention?.state ?? null;
    rows.push({
      protocol, id, terminal: meta.end, envelope: meta.protocolValid, strict: meta.strictCompiled ?? null,
      runtimeRejects: meta.rejected, raw: meta.rawMatches, ...usage, interactMs: meta.firstInteractionMs,
      generationMs: browser.generationProbe?.state === 'observed' ? browser.generationProbe.ms : null,
      endMs: meta.elapsed, target, retention,
      style: style ? style.filter(Boolean).length + '/' + style.length : null,
      review: retention === 'lost' ? '生成中输入未保留' : !usable ? '未完整通过'
        : target === null || browser.errors?.length ? '检查脚本' : '核对业务与截图',
    });
  }
}
console.table(rows);
