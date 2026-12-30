import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);

for (const [protocol, kind] of [['legacy', 'message'], ['cfg', 'custom_tool_call']]) {
  test(`离线 ${protocol} 输出边界只出现在脱敏采集日志`, async t => {
    const batch = `output-boundary-${randomUUID()}`;
    const directory = resolve(workspace, 'test-results', 'runs', batch);
    const ndjson = resolve(directory, 'TEMP.ndjson');
    const json = resolve(directory, 'TEMP.json');
    t.after(() => {
      for (const file of [ndjson, json]) if (existsSync(file)) unlinkSync(file);
      if (existsSync(directory)) rmdirSync(directory);
    });

    await run(process.execPath, ['tests/live/run.mjs', '--offline', batch, '--protocol', protocol, 'TEMP'],
      { cwd: workspace, windowsHide: true });

    const trace = readFileSync(ndjson, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    const boundaries = trace.filter(entry => entry.kind === 'output-boundary');
    assert.deepEqual(boundaries.map(entry => entry.data), [
      { round: 1, event: 'added', index: 0, kind, phase: 'unspecified' },
      { round: 1, event: 'done', index: 0, kind, phase: 'unspecified' },
    ]);
    assert.ok(trace.findIndex(entry => entry.kind === 'start') < trace.indexOf(boundaries[0]));
    assert.ok(trace.indexOf(boundaries[1]) < trace.findIndex(entry => entry.kind === 'terminal'));
    const { events, meta } = JSON.parse(readFileSync(json, 'utf8'));
    assert.equal(meta.calls, 0);
    assert.equal(meta.usage, null);
    assert.equal(events[0].message.type, 'answer.start');
    assert.equal(events.at(-1).message.type, 'answer.complete');
    assert.ok(events.some(entry => entry.message.type === 'program.snapshot'));
    assert.deepEqual(events.map(entry => entry.message), trace.filter(entry => entry.kind === 'event').map(entry => entry.data));
    assert.ok(!events.some(entry => entry.message.type === 'output-boundary'));
  });
}
