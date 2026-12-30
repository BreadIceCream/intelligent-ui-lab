import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { batchFile, createBatchOutput, readBatch } from '../batch-paths.mjs';
import { EvaluationFailure } from '../evidence.mjs';
import { evaluateBatch } from './seal.mjs';

try {
  const [batch, browser, ...options] = process.argv.slice(2);
  if (!batch || !browser || (options.length && (options.length !== 2 || options[0] !== '--freeze'))) {
    throw new EvaluationFailure('用法：node tests/live/suite/report.mjs <批次> <浏览器目录名> [--freeze <验证批次>]');
  }
  const report = evaluateBatch(batch, browser, { freeze: options[1] });
  const dir = createBatchOutput(readBatch(batch), 'score');
  writeFileSync(batchFile(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const { rows, ...summary } = report;
  console.log(JSON.stringify({ folder: basename(dir), ...summary,
    ...(rows && { inspect: rows.filter(row => !row.firstPass).map(row => row.id) }) }, null, 2));
  if (!report.complete) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof EvaluationFailure ? error.message : '无法核对评测证据，请检查本机采集与回放文件。');
  process.exitCode = 1;
}
