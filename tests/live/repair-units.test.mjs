import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { runUnitsBatch } from './repair-units.mjs';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);
const ids = ['TOOLTIP', 'OWNER', 'STEPPER', 'TOOLTIP_UNLABELED', 'CHECKBOX', 'PACKING'];

function batch(t) {
  const name = `repair-unit-test-${randomUUID()}`;
  const path = resolve(workspace, 'test-results', 'runs', name);
  t.after(() => {
    if (!existsSync(path)) return;
    for (const file of readdirSync(path)) {
      assert.match(file, /^(?:[ABC]-(?:TOOLTIP(?:_UNLABELED)?|OWNER|STEPPER|CHECKBOX|PACKING)\.ndjson|report\.json)$/u);
      unlinkSync(resolve(path, file));
    }
    rmdirSync(path);
  });
  return name;
}

function trace(result) {
  const raw = readFileSync(result.trace, 'utf8');
  assert.doesNotMatch(raw, /repair-unit-fixture-only|Bearer /u);
  return raw.trimEnd().split('\n').map(line => JSON.parse(line));
}

test('A/B/C 的六个合成错误各通过一次局部请求、受保护试算和实际交互', async t => {
  const deny = 'data:text/javascript,globalThis.fetch=()=>{throw%20Error("unexpected-upstream")};';
  const { stdout } = await run(process.execPath, ['--import', deny, 'tests/live/repair-units.mjs', '--offline', batch(t), ...ids],
    { cwd: workspace, windowsHide: true });
  const report = JSON.parse(stdout);
  assert.deepEqual(report.cases.map(({ letter, id }) => `${letter}-${id}`), ['A', 'B', 'C']
    .flatMap(letter => ids.map(id => `${letter}-${id}`)));
  for (const result of report.cases) {
    assert.equal(result.pass, true);
    assert.equal(result.mainCalls, 0);
    assert.equal(result.repairCalls, 1);
    assert.equal(result.usage.total_tokens, 146);
    const rows = trace(result);
    const row = kind => rows.find(entry => entry.kind === kind);
    assert.equal(row('open-unit').data.calls, 0);
    assert.ok(rows.indexOf(row('open-unit')) < rows.indexOf(row('request')));
    assert.ok(rows.indexOf(row('pending-tail')) < rows.indexOf(row('response-release')));
    const target = row('request').data.target;
    assert.equal(target.id, 'unit');
    const language = result.id === 'PACKING' ? 'js' : 'jsx';
    const declares = ['OWNER', 'CHECKBOX'].includes(result.id);
    assert.equal(target.scope.language, language);
    assert.equal(target.scope.canDeclare, declares);
    assert.doesNotMatch(JSON.stringify(target), /合成等待备注|合成预先备注|合成初始备注|setNote/u);
    const edit = row('edit').data.repairs.find(edit => edit.method === 'model');
    assert.equal(edit.code, `model.${language}`);
    assert.equal(!!edit.setup, declares);
    assert.deepEqual(row('verified').data.observed, row('verified').data.replayed);
    if (result.id === 'OWNER') assert.deepEqual(row('verified').data.observed,
      { owner: '合成负责人乙', group: '访客', note: '合成等待备注🧪' });
    if (result.id === 'STEPPER') assert.equal(row('verified').data.observed.total, 63);
    if (result.id === 'CHECKBOX') assert.deepEqual(row('verified').data.observed, { checked: true, unchecked: false, boxes: 8 });
    if (result.id === 'PACKING') assert.deepEqual(row('verified').data.observed, { first: 14, second: 18 });
  }
});

function denyNetwork(t) {
  const network = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('unexpected-upstream'); };
  t.after(() => { globalThis.fetch = network; });
}

test('放弃、声明冲突、越界绑定和无效回调均保留旧输入', async t => {
  denyNetwork(t);
  const options = [
    [{ replacement: null, setup: null }, ['declined']],
    [{ replacement: '<Input label="现场负责人" value={group} onChange={setGroup} />',
      setup: 'const [group, setGroup] = useState("不得覆盖客群");' }, ['validation']],
    [{ replacement: '<Input label="现场负责人" value={note} onChange={setNote} />', setup: null }, ['validation']],
    [{ replacement: '<Input label="现场负责人" value={owner} onChange={() => setOwner(owner)} />',
      setup: 'const [owner, setOwner] = useState("待填写");' }, ['validation', 'trial-rejected']],
  ];
  for (const [proposal, outcomes] of options) {
    const { cases: [result] } = await runUnitsBatch('--offline', batch(t), { letters: ['C'], cases: ['OWNER'], proposal });
    assert.equal(result.pass, false);
    assert.equal(result.repairCalls, 1);
    assert.ok(outcomes.includes(result.outcome), JSON.stringify(result));
    assert.deepEqual(result.last.state, { group: '访客', note: '合成等待备注🧪' });
    const rows = trace(result);
    assert.ok(!rows.some(row => row.kind === 'trial' && row.data.proposed && row.data.result.status === 'committed'));
    assert.equal(rows.find(row => row.kind === 'output').data.suggestion.replacement, proposal.replacement);
  }
});

test('拒绝丢失提示、图标、类型和依赖的建议，独立识别算式业务错误', async t => {
  denyNetwork(t);
  for (const [id, proposal, outcome, state] of [
    ['TOOLTIP', { replacement: '<Tooltip label="报名说明" content="仅登记当天到场人员" />', setup: null },
      'validation', { slots: 5 }],
    ['TOOLTIP_UNLABELED', { replacement: '<Box />', setup: null }, 'validation', { slots: 5 }],
    ['CHECKBOX', { replacement: '<Checkbox label="确认备货" checked={confirmed} onChange={setConfirmed} />',
      setup: 'const [confirmed, setConfirmed] = useState(0);' }, 'validation', { boxes: 8 }],
    ['PACKING', { replacement: 'const requiredBoxes = 14;', setup: null }, 'validation', { units: 8 }],
    ['PACKING', { replacement: 'const requiredBoxes = Math.ceil(units * 7 / 5) + 4;', setup: null }, 'behavior', { units: 8 }],
  ]) {
    const { cases: [result] } = await runUnitsBatch('--offline', batch(t), { letters: ['C'], cases: [id], proposal });
    assert.equal(result.pass, false);
    assert.equal(result.repairCalls, 1);
    assert.equal(result.outcome, outcome, JSON.stringify(result));
    assert.deepEqual(result.last.state, state);
    assert.equal(trace(result).some(row => row.kind === 'trial' && row.data.proposed && row.data.result.status === 'committed'),
      outcome === 'behavior');
  }
});
