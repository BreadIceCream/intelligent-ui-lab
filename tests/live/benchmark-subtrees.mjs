// 同源大容器的离线编译、运行与回放验证。不访问模型或网络。
// node tests/live/benchmark-subtrees.mjs [--children 400]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = new URL('../../', import.meta.url);
const { runnerImport } = createRequire(new URL('apps/client/package.json', root))('vite');
const load = async path => (await runnerImport(fileURLToPath(new URL(path, root)), { configFile: false })).module;
const [{ SourceCompiler, compileSource }, { RuntimeController }, { createQuickJSEngine },
  { ExperimentJournal, serializeReplay }, { parseExperiment, readReplaySource, replayExperiment }, { maxModelSourceBytes }, { sameData }] =
  await Promise.all([
    load('packages/compiler/src/index.ts'), load('packages/runtime/src/controller.ts'), load('packages/runtime/src/quickjs.ts'),
    load('apps/client/src/experiment/journal.ts'), load('apps/client/src/experiment/replay.ts'), load('packages/protocol/src/index.ts'),
    load('packages/runtime/src/reuse-tree.ts'),
  ]);

const initialValue = 20;
const changedValue = 37;
const script = `const [qty, setQty] = useState(${initialValue});`;
const text = '固定测试文本确保每个子项的编译和回放规模相近';
const rowContent = index => `第 ${index + 1} 项 ${text}`;
const row = index => `<Text content="${rowContent(index)}" />\n`;
const protocols = ['legacy', 'json', 'cfg'];

function validateChildren(children) {
  assert(Number.isSafeInteger(children) && children > 0, '子项数量必须是正安全整数。');
  assert(children <= Math.floor(maxModelSourceBytes / Buffer.byteLength(row(0))), '子项数量超过原文预算。');
}

function fixture(protocol, children) {
  const view = [
    '<Box>\n<Slider label="数量" min={0} max={100} value={qty} onChange={setQty} />\n',
    ...Array.from({ length: children }, (_, index) => row(index)),
    '<Value value={qty * 3} unit="份" />\n',
  ];
  if (protocol === 'legacy') return ['```js live\n' + script + '\n```\n', ...view, '</Box>\n'];
  if (protocol === 'cfg') return [`@@js\n${script}\n@@end\n@@jsx\n`, ...view, '</Box>\n@@end\n'];
  const escape = chunk => JSON.stringify(chunk).slice(1, -1);
  return [`{"blocks":[${JSON.stringify({ js: script })},{"jsx":"`, ...view.map(escape), '</Box>"}]}'];
}

const ms = value => Math.round(value * 100) / 100;
const items = snapshot => snapshot.tree?.children?.[0]?.children ?? [];

async function benchmark(metrics, mode, evidence) {
  const { protocol, children } = metrics;
  const answerId = `subtree-benchmark-${protocol}`;
  const envelope = { schemaVersion: 1, answerId };
  const chunks = fixture(protocol, children);
  const source = chunks.join('');
  metrics.sourceBytes = Buffer.byteLength(source);
  metrics.sourceChunks = chunks.length;
  assert(metrics.sourceBytes <= maxModelSourceBytes, '原文超过模型大小限制。');

  const compiler = new SourceCompiler(answerId, { protocol, recover: true });
  const journal = new ExperimentJournal({ answerId, protocol, mode: 'live' });
  const runtime = new RuntimeController(answerId, await createQuickJSEngine(), {
    onInteraction: (event, version, result, snapshot, durationMs) => journal.input(event, version, { result, snapshot, durationMs }),
  });
  const started = performance.now();
  let compileMs = 0;
  let applyMs = 0;
  let suppliedBytes = 0;
  let firstSlider;
  const requireEvidence = (condition, message) => { if (!condition) metrics.failures.push(message); };

  async function compile(action, chunk) {
    const before = performance.now();
    const result = action();
    compileMs += performance.now() - before;
    assert(!result.diagnostic && !result.diagnostics?.length, '合法样本出现编译诊断。');
    assert(!result.repairs?.length, '合法样本不需要恢复。');
    if (!result.snapshot) return;

    const program = result.snapshot;
    const frame = { ...envelope, type: 'program.snapshot', program };
    assert.equal(program.version, ++metrics.programFrames, '程序版本必须连续。');
    metrics.programFrameBytes += Buffer.byteLength(JSON.stringify(frame));
    const applying = performance.now();
    const outcome = await runtime.apply(program);
    const durationMs = performance.now() - applying;
    applyMs += durationMs;
    const snapshot = runtime.getSnapshot();
    journal.stream(frame, { result: outcome, snapshot, durationMs });
    assert.deepEqual(outcome, { status: 'committed' }, '合法快照应通过运行时校验。');

    const [slider] = items(snapshot);
    if (slider?.type !== 'Slider') {
      assert(!firstSlider, '已显示的滑块从后续快照消失。');
      return;
    }
    if (!firstSlider) {
      firstSlider = { nodeId: slider.id, eventId: slider.props.onChange };
      evidence.displayChunk = chunk;
      metrics.firstDisplay = { ms: ms(performance.now() - started), sourceBytes: suppliedBytes,
        version: program.version, beforeClose: chunk < chunks.length };
    } else {
      assert.equal(slider.id, firstSlider.nodeId, '后续快照改变了滑块身份。');
      assert.equal(slider.props.onChange, firstSlider.eventId, '后续快照改变了滑块事件绑定。');
    }
    assert.equal(slider.props.value, metrics.interaction ? changedValue : initialValue, '后续快照改变了滑块当前值。');
  }

  async function interact(chunk) {
    if (!firstSlider) return;
    const { version } = runtime.getSnapshot();
    const result = await runtime.dispatch({ type: 'change', ...firstSlider, value: changedValue }, version);
    assert.deepEqual(result, { status: 'committed' }, '滑块操作应真实生效。');
    const snapshot = runtime.getSnapshot();
    assert.equal(snapshot.state.qty, changedValue, '滑块事件没有写入状态。');
    assert.equal(items(snapshot)[0].props.value, changedValue);
    evidence.inputChunk = chunk;
    metrics.interaction = { ms: ms(performance.now() - started), sourceBytes: suppliedBytes, version, value: changedValue };
  }

  try {
    journal.stream({ ...envelope, type: 'answer.start' });
    for (const [index, delta] of chunks.entries()) {
      suppliedBytes += Buffer.byteLength(delta);
      journal.stream({ ...envelope, type: 'model.delta', delta });
      if (mode === 'complete') continue;
      await compile(() => compiler.append(delta), index + 1);
      if (mode === 'first' ? evidence.inputChunk === null : index === 1 + Math.ceil(children / 2)) await interact(index + 1);
    }
    if (mode === 'complete') await compile(() => compiler.append(source), chunks.length);
    await compile(() => compiler.finish(), chunks.length);
    if (mode === 'complete') await interact(chunks.length);
    metrics.elapsedMs = ms(performance.now() - started);
    metrics.compileMs = ms(compileMs);
    metrics.applyMs = ms(applyMs);
    if (mode === 'complete') requireEvidence(evidence.inputChunk === chunks.length, '完整内容到齐后没有执行滑块操作。');
    else {
      requireEvidence(metrics.firstDisplay?.beforeClose, '外层容器闭合前没有显示滑块。');
      requireEvidence(evidence.inputChunk !== null && evidence.inputChunk < chunks.length, mode === 'midpoint'
        ? '传输至一半时没有执行滑块操作。' : '外层容器闭合前没有执行滑块操作。');
    }
    requireEvidence(!compiler.hasUnresolvedErrors, '完整合法源码仍存在未处理错误。');

    const final = runtime.getSnapshot();
    evidence.final = final;
    const expected = compileSource(source, answerId, protocol);
    metrics.strictMatch = isDeepStrictEqual({ ...final.program, version: expected.version }, expected);
    requireEvidence(metrics.strictMatch, '最终快照与同源严格编译不一致。');
    const finalItems = items(final);
    const value = finalItems.at(-1);
    metrics.tailValue = value?.type === 'Value' ? value.props.value : null;
    requireEvidence(finalItems.length === children + 2 && finalItems.slice(1, -1).every((node, index) =>
      node.type === 'Text' && node.props.content === rowContent(index)),
      '最终容器缺少子项或顺序发生变化。');
    requireEvidence(final.state.qty === changedValue && final.eventCount === 1 && metrics.tailValue === changedValue * 3,
      '最终状态或尾部派生读数未保留滑块输入。');

    journal.stream({ ...envelope, type: 'answer.complete' });
    journal.finish('complete');
    const record = journal.getSnapshot();
    metrics.recordSteps = record.steps.length;
    metrics.recordTruncated = record.truncated;
    if (record.truncated) throw new Error('完整回放记录已截断。');
    const serialized = serializeReplay(record);
    metrics.replayBytes = Buffer.byteLength(serialized);
    const parsed = parseExperiment(serialized);
    const read = readReplaySource(parsed);
    assert.equal(read.rawText, source, '回放没有保留逐字原文。');
    assert.equal(read.version, final.version, '回放中的最后提交版本不一致。');
    const replay = new RuntimeController(answerId, await createQuickJSEngine());
    try {
      const before = performance.now();
      const result = await replayExperiment(parsed, replay, new AbortController().signal);
      metrics.replay = { ...result, ms: ms(performance.now() - before) };
      const replayOperationsMatch = result.mismatches === 0 && result.operations === metrics.programFrames + Number(!!metrics.interaction);
      requireEvidence(replayOperationsMatch, '离线回放操作数量或重算结果不匹配。');
      const restored = replay.getSnapshot();
      const replayStateMatch = isDeepStrictEqual(restored.state, final.state) && isDeepStrictEqual(restored.tree, final.tree);
      requireEvidence(replayStateMatch, '离线回放恢复了不同的最终状态或界面。');
      evidence.replayMatch = replayOperationsMatch && replayStateMatch;
    } finally { replay.dispose(); }
  } finally { runtime.dispose(); }
}

async function measure(protocol, children, mode) {
  const metrics = { protocol, children, sourceBytes: null, sourceChunks: null,
    firstDisplay: null, interaction: null, programFrames: 0, programFrameBytes: 0,
    elapsedMs: null, compileMs: null, applyMs: null, strictMatch: null, tailValue: null,
    recordSteps: null, recordTruncated: null, replayBytes: null, replay: null, failures: [] };
  const evidence = { final: null, displayChunk: null, inputChunk: null, replayMatch: false };
  try { await benchmark(metrics, mode, evidence); }
  catch (error) { metrics.failures.push(error instanceof Error ? error.message : String(error)); }
  return { metrics, ...evidence };
}

function reportPath({ metrics, displayChunk, inputChunk, replayMatch }) {
  return { firstDisplayChunk: displayChunk ?? null, firstInputChunk: inputChunk ?? null,
    localElapsedMs: metrics.elapsedMs, strictMatch: metrics.strictMatch === true, tailValue: metrics.tailValue,
    replayMatch: replayMatch === true, failures: metrics.failures };
}

export async function runStream({ children = 40 } = {}) {
  validateChildren(children);
  const comparisons = [];
  for (const protocol of protocols) {
    const streamed = await measure(protocol, children, 'first');
    const complete = await measure(protocol, children, 'complete');
    // 程序提交与事件写入使用不同的状态对象原型，终态对照沿用运行时的纯数据比较。
    const terminalMatch = Boolean(streamed.final && complete.final && sameData(streamed.final.state, complete.final.state) &&
      sameData(streamed.final.tree, complete.final.tree));
    const inputAdvanceChunks = Number.isInteger(streamed.inputChunk) && Number.isInteger(complete.inputChunk)
      ? complete.inputChunk - streamed.inputChunk : null;
    comparisons.push({ protocol, sourceChunks: streamed.metrics.sourceChunks, terminalMatch, inputAdvanceChunks,
      streamed: reportPath(streamed), complete: reportPath(complete),
      pass: terminalMatch && inputAdvanceChunks > 0 && !streamed.metrics.failures.length && !complete.metrics.failures.length });
  }
  return { pass: comparisons.every(row => row.pass), children, comparisons };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [flag, count, ...rest] = process.argv.slice(2);
  assert(!flag || (flag === '--children' && /^[1-9]\d*$/u.test(count ?? '') && !rest.length),
    '用法：node tests/live/benchmark-subtrees.mjs [--children 400]');
  const children = flag ? Number(count) : 400;
  validateChildren(children);
  for (const protocol of protocols) {
    const { metrics } = await measure(protocol, children, 'midpoint');
    console.log(JSON.stringify(metrics));
    if (metrics.failures.length) process.exitCode = 1;
  }
}
