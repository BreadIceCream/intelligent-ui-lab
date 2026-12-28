// 只读采集、自动审计与可选人工核对，报告总是写到新路径。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { batchFile, createBatchOutput, readBatch } from '../batch-paths.mjs';
import { generalizationCases } from './cases.mjs';
import { summarize } from './summary.mjs';

const [batch, auditFolder, browserFolder, review] = process.argv.slice(2);
assert(batch && auditFolder && browserFolder, '用法：node tests/live/generalization/report.mjs <批次> <audit目录> <browser目录> [review.json]');
const dir = readBatch(batch);
const read = (...parts) => JSON.parse(readFileSync(batchFile(dir, ...parts), 'utf8'));
const samples = Object.fromEntries(generalizationCases.filter(({ id }) => existsSync(batchFile(dir, `${id}.json`)))
  .map(({ id }) => [id, read(id + '.json')]));
const summary = summarize(samples, read(auditFolder, 'report.json'), read(browserFolder, 'report.json'), review ? read(review) : {});
const output = createBatchOutput(dir, 'summary');
writeFileSync(resolve(output, 'report.json'), JSON.stringify(summary, null, 2), { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ folder: basename(output), complete: summary.completeBatch, all: summary.groups.all, holdout: summary.groups.holdout,
  classifications: summary.classifications, main: summary.calls.main, repair: summary.calls.repair, latency: summary.latency,
  needsReview: summary.rows.filter(row => !row.functional || !row.browser || !row.firstPass).map(row => row.id) }, null, 2));
