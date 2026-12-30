import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertBatchName, batchFile, createBatchOutput, readBatch, writeBatch } from '../live/batch-paths.mjs';
import { EvaluationFailure, hasEvidence } from '../live/evidence.mjs';
import { loadEvaluationConfig } from '../evaluation/config.mjs';

const usage = '用法：pnpm eval:harness [--plan | --live 批次 [--resume] | --report 批次] [--with-index]';
export function parseRun(args) {
  if (!args.length) return { mode: 'offline' };
  const [mode, ...rest] = args;
  const name = mode === '--plan' ? undefined : rest.shift();
  if (!['--plan', '--live', '--report'].includes(mode) || rest.length !== new Set(rest).size ||
    rest.some(flag => flag !== '--with-index' && !(flag === '--resume' && mode === '--live'))) throw new EvaluationFailure(usage);
  if (mode !== '--plan') {
    assertBatchName(name);
    assertBatchName(name + '-lookup');
  }
  return { mode, name, includeIndex: rest.includes('--with-index'), resume: rest.includes('--resume') };
}

function runSlot(batch, arm, id, resume) {
  const args = ['tests/live/run.mjs', '--live', batch, '--context', arm, ...(resume ? ['--resume'] : []), id];
  const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (child.status !== 0) throw new EvaluationFailure('对照已暂停。保留首次记录，排查后可加 --resume 继续未提交项。');
}

export async function execute(options, { workspace = process.cwd(), submit = runSlot } = {}) {
  const { mode, name, includeIndex, resume } = options;
  if (mode === 'offline') return (await import('./engineering.mjs')).runEngineering();
  const { cases, order } = await import('./plan.mjs');
  const jobs = order(includeIndex);
  if (mode === '--plan') {
    const { generation } = loadEvaluationConfig();
    console.log(JSON.stringify({ generation, protocol: 'cfg', modelRepair: false, judge: false,
      submissions: jobs.length, questions: cases.map(({ id, question }) => ({ id, question })), jobs }, null, 2));
    return true;
  }
  if (mode === '--live') {
    const dirs = new Map();
    for (const arm of new Set(jobs.map(job => job.arm))) {
      const batch = name + '-' + arm;
      dirs.set(arm, resume ? readBatch(batch, workspace) : writeBatch(batch, { workspace, exclusive: true }));
    }
    for (const { arm, id } of jobs) {
      const dir = dirs.get(arm);
      if (hasEvidence(batchFile(dir, id))) continue;
      console.log('评测', id, arm);
      await submit(name + '-' + arm, arm, id, existsSync(batchFile(dir, 'manifest.json')));
    }
  }
  const { buildReport } = await import('./report.mjs');
  const report = await buildReport(name, { includeIndex, workspace });
  const { complete, arms, pairs, matchedUsage } = report;
  const summary = { complete, arms, pairs, matchedUsage };
  // 首次请求可能在写清单前中断，不能将空的采集目录写成不可续跑的状态。
  const root = readBatch(name + '-full', workspace);
  if (!existsSync(batchFile(root, 'manifest.json'))) {
    console.log(JSON.stringify({ ...summary, complete: false }, null, 2));
    return false;
  }
  const out = createBatchOutput(root, 'comparison');
  const path = batchFile(out, 'report.json');
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ ...summary, path }, null, 2));
  return report.complete;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = parseRun(process.argv.slice(2));
    if (!await execute(options)) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof EvaluationFailure ? error.message : '评测未完成。请检查本机配置与批次证据。');
    process.exitCode = 1;
  }
}
