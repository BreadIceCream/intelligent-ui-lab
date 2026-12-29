import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { optionEntries, visibleChildren } from './audit-checks.mjs';
import { createProgramApplier, evaluatedTerminal, isProgramFrame } from '../program-frames.mjs';

const workerKind = 'iui-early-interaction';
const maxSnapshots = 1024;
const deadlineMs = 20_000;

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise(done => { timer = setTimeout(() => done(null), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

function visibleNodes(root) {
  const nodes = new Map();
  function visit(node) {
    if (node.type === 'Show' && !node.props.when) return;
    nodes.set(node.id, node);
    const children = visibleChildren(node);
    for (const child of node.type === 'Carousel' ? children.slice(0, node.props.columns ?? 3) : children) visit(child);
  }
  if (root) visit(root);
  return nodes;
}

function numberSample(node) {
  const { value, min, max } = node.props;
  const step = node.type === 'Stepper' ? 1 : node.props.step ??
    (node.type === 'Slider' && [min, max, value].every(Number.isInteger) ? 1 : undefined);
  const candidates = step
    ? [value + step, value - step, ...(node.type === 'Slider' ? [min, max] : [])]
    : [value / 2 + max / 2, value / 2 + min / 2, min, max];
  return candidates.find(next => Number.isFinite(next) && next >= min && next <= max && next !== value);
}

function rangeSample({ value: [low, high], min, max, step }) {
  const bounds = [low, high, min, max];
  const precision = Math.max(0, ...bounds.map(value => {
    const [coefficient, exponent = '0'] = value.toString().split('e');
    return (coefficient.split('.')[1]?.length ?? 0) - Number(exponent);
  }));
  // 区间控件没有显式步长时，也给拖柄选取与其显示精度一致的候选步长。
  const increment = step ?? (precision ? 10 ** -Math.max(2, precision) : 1);
  return [[low - increment, high], [low, high + increment], [low + increment, high], [low, high - increment],
    [min, high], [low, max], [high, high], [low, low]]
    .find(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && start >= min && end <= max &&
      start <= end && (low !== start || high !== end));
}

function dateSample({ value, min, max }) {
  for (const offset of [1, -1]) {
    const date = new Date(value + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    const next = date.toISOString().split('T')[0];
    if (/^(?!0000)\d{4}-\d\d-\d\d$/u.test(next) && (!min || next >= min) && (!max || next <= max)) return next;
  }
}

function controlSample(node) {
  const { id: nodeId, type, props } = node;
  if (props.disabled) return;
  const change = (type, value, field = 'value') => value === undefined || !props.onChange ? undefined
    : { event: { type, nodeId, eventId: props.onChange, value }, component: node.type, field, before: props[field] };
  switch (type) {
    case 'Slider':
    case 'Stepper':
    case 'NumberInput':
      return change('change', numberSample(node));
    case 'RangeSlider':
      return change('range', rangeSample(props));
    case 'Switch':
    case 'Checkbox':
      return change('check', !props.checked, 'checked');
    case 'Select':
    case 'RadioGroup':
    case 'SegmentedControl':
    case 'Combobox':
    case 'Tabs':
      return change('select', optionEntries(props.options).find(option => option.value !== props.value)?.value);
    case 'MultiSelect': {
      const next = optionEntries(props.options).find(option => !props.value.includes(option.value));
      return change('multiSelect', next ? [...props.value, next.value] : props.value.slice(1));
    }
    case 'Input':
    case 'Textarea': {
      const number = props.value.trim() && Number(props.value);
      const alternative = typeof number === 'number' && Number.isFinite(number) && number + 1 !== number
        ? String(number + 1) : props.value === '测试' ? '测试二' : '测试';
      return change('input', alternative);
    }
    case 'DatePicker':
      return change('input', dateSample(props));
    case 'Button':
      if (props.onClick) return { event: { type: 'click', nodeId, eventId: props.onClick }, component: type };
  }
}

function firstCandidate(tree) {
  let button;
  for (const node of visibleNodes(tree).values()) {
    const candidate = controlSample(node);
    if (candidate?.field) return candidate;
    button ??= candidate;
  }
  return button;
}

function display(node) {
  if (!node) return undefined;
  if (node.type === 'Dialog' || node.type === 'Popover') return { type: node.type, props: { label: node.props.label } };
  const { onClick, onChange, ...props } = node.props;
  return { type: node.type, props };
}

function displayChanges(before, after) {
  const changes = new Map();
  const previous = visibleNodes(before);
  const current = visibleNodes(after);
  for (const id of new Set([...previous.keys(), ...current.keys()])) {
    const next = display(current.get(id));
    if (!isDeepStrictEqual(display(previous.get(id)), next)) changes.set(id, next);
  }
  return changes;
}

function changedStates(before, after) {
  const changed = new Map();
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const next = stateField(after, key);
    if (!isDeepStrictEqual(stateField(before, key), next)) changed.set(key, next);
  }
  return changed;
}

function stateField(state, key) {
  return Object.hasOwn(state, key) ? state[key] : undefined;
}

function matches(expected, actual) {
  for (const [key, value] of expected) {
    if (!isDeepStrictEqual(value, actual(key))) return false;
  }
  return true;
}

async function runProbeWorker(answerId) {
  const require = createRequire(new URL('../../../apps/client/package.json', import.meta.url));
  const { runnerImport } = require('vite');
  const load = async path => (await runnerImport(fileURLToPath(new URL(path, import.meta.url)), { configFile: false })).module;
  // 使用与模型实验相同的隔离引擎和事务校验，在独立线程中执行。
  const [{ RuntimeController }, { createQuickJSEngine }] = await Promise.all([
    load('../../../packages/runtime/src/controller.ts'),
    load('../../../packages/runtime/src/quickjs.ts'),
  ]);
  const runtime = new RuntimeController(answerId, await createQuickJSEngine(), { recoverAppearance: true });
  const applier = createProgramApplier(runtime);
  let tail = Promise.resolve();
  let pending;
  let tried = false;
  let firstCommitted = false;
  let attemptedVersion = null;
  let latestVersion = 0;
  let retainedThroughVersion = null;
  let retentionLostVersion = null;
  let retained;

  async function observe(message) {
    const outcome = await applier.apply(message);
    if (!outcome?.attempted) return;
    const { frame, result: applied, preserveVisible } = outcome;
    const { program } = frame;
    latestVersion = Math.max(latestVersion, program.version);
    if (applied.status !== 'committed') {
      parentPort.postMessage({ kind: 'rejected-program', version: program.version, status: applied.status,
        frame: frame.type, preserveVisible,
        diagnostic: applied.status === 'rejected' ? applied.diagnostic.phase : null });
      return;
    }
    const before = runtime.getSnapshot();
    if (!firstCommitted) {
      firstCommitted = true;
      parentPort.postMessage({ kind: 'committed', version: before.version });
    }
    if (retained) {
      if (retentionLostVersion === null && retained(before)) retainedThroughVersion = before.version;
      else retentionLostVersion ??= before.version;
    }
    if (tried) return;
    const candidate = firstCandidate(before.tree);
    if (!candidate) return;
    tried = true;
    pending = deferred();
    parentPort.postMessage({ kind: 'ready', version: before.version, ...candidate });
    const allowed = await pending.promise;
    pending = undefined;
    if (!allowed) return;

    attemptedVersion = before.version;
    const result = await runtime.dispatch(candidate.event, before.version);
    const after = runtime.getSnapshot();
    const changes = changedStates(before.state, after.state);
    const actual = candidate.field ? visibleNodes(after.tree).get(candidate.event.nodeId)?.props[candidate.field] : undefined;
    const visible = candidate.field ? isDeepStrictEqual(actual, candidate.event.value) : undefined;
    const visuals = candidate.field ? undefined : displayChanges(before.tree, after.tree);
    const effective = result.status === 'committed' && changes.size > 0 && (visible ?? visuals.size > 0);
    if (effective) {
      retainedThroughVersion = before.version;
      retained = snapshot => {
        if (!matches(changes, key => stateField(snapshot.state, key))) return false;
        const nodes = visibleNodes(snapshot.tree);
        if (!candidate.field) return matches(visuals, key => display(nodes.get(key)));
        const control = nodes.get(candidate.event.nodeId);
        return control?.type === candidate.component && isDeepStrictEqual(control.props[candidate.field], candidate.event.value);
      };
    }
    parentPort.postMessage({ kind: 'attempt', version: before.version, status: result.status,
      diagnostic: result.status === 'rejected' ? result.diagnostic.phase : null,
      effective, actual: actual ?? null, changedStates: changes.size });
  }

  parentPort.on('message', message => {
    if (message.kind === 'frame') {
      tail = tail.then(() => observe(message.frame)).catch(() => {
        parentPort.postMessage({ kind: 'fault' });
      });
    } else if (message.kind === 'permit') {
      pending?.resolve(message.allowed);
    } else if (message.kind === 'finish') {
      void tail.then(() => {
        const { version: finalVersion, tree } = runtime.getSnapshot();
        const runtimeTerminal = applier.unresolvedRepair ? evaluatedTerminal('complete', true, tree) : undefined;
        runtime.dispose();
        parentPort.postMessage({ kind: 'finished', finalVersion, latestVersion, attemptedVersion,
          retainedThroughVersion, retentionLostVersion, runtimeTerminal });
      });
    }
  });
  parentPort.postMessage({ kind: 'started' });
}

function inactive(reason) {
  return { push() {}, upstreamDone() {}, async finish() { return { success: false, reason, atMs: null }; } };
}

export async function createEarlyProbe({ answerId, now, interactive, record }) {
  if (!interactive) return inactive('not-applicable');
  let worker;
  try {
    worker = new Worker(new URL(import.meta.url), { workerData: { kind: workerKind, answerId } });
  } catch {
    return inactive('probe-error');
  }
  const started = deferred();
  const done = deferred();
  let fault = null;
  let ending = false;
  let stopped = false;
  let snapshots = 0;
  let firstProgramMs = null;
  let firstCommittedMs = null;
  let readyMs = null;
  let actionMs = null;
  let completedMs = null;
  let upstreamDoneMs = null;
  let terminal = null;
  let expectingTerminal = false;
  let candidate = null;
  let attempt = null;
  let finishing;

  function write(kind, data) {
    try { record(kind, data); } catch { /* 留证失败不会中断生成。 */ }
  }

  function fail(reason) {
    fault ??= reason;
    started.resolve(false);
    done.resolve(null);
  }

  function send(message) {
    try { worker.postMessage(message); } catch { fail('probe-error'); }
  }

  function upstreamDone(atMs) {
    if (typeof atMs !== 'number' || !Number.isFinite(atMs) || atMs < 0) return;
    upstreamDoneMs = upstreamDoneMs === null ? atMs : Math.min(upstreamDoneMs, atMs);
  }

  worker.on('error', () => fail('probe-error'));
  worker.on('exit', () => { if (!stopped) fail('probe-error'); });
  worker.on('message', message => {
    switch (message.kind) {
      case 'started':
        started.resolve(true);
        break;
      case 'committed':
        firstCommittedMs = now();
        break;
      case 'ready': {
        readyMs = now();
        candidate = { version: message.version, component: message.component, event: message.event, before: message.before ?? null };
        write('early-ready', { ...candidate, readyMs });
        // 记证和跨线程调度也会耗时，只有临派发前仍未观察到上游完成才授权。
        const atMs = now();
        const allowed = !ending && !fault && !terminal && upstreamDoneMs === null;
        if (allowed) actionMs = atMs;
        send({ kind: 'permit', allowed });
        break;
      }
      case 'attempt':
        completedMs = now();
        attempt = { status: message.status, effective: message.effective, actual: message.actual,
          diagnostic: message.diagnostic, changedStates: message.changedStates };
        write('early-attempt', { ...candidate, ...attempt, actionMs, completedMs });
        break;
      case 'rejected-program':
        write('early-program', { version: message.version, status: message.status, diagnostic: message.diagnostic,
          frame: message.frame, preserveVisible: message.preserveVisible });
        break;
      case 'finished':
        done.resolve(message);
        break;
      case 'fault':
        fail('probe-error');
        break;
    }
  });

  const loaded = await within(started.promise, deadlineMs);
  if (!loaded) {
    ending = true;
    stopped = true;
    await worker.terminate().catch(() => {});
    return inactive(fault ?? 'probe-timeout');
  }

  function push(message) {
    if (ending || fault || message.answerId !== answerId) return;
    const isTerminal = message.type === 'answer.complete' || message.type === 'answer.error';
    if (expectingTerminal && !isTerminal) return fail('probe-error');
    if (message.type === 'repair.baseline') expectingTerminal = true;
    if (isTerminal) {
      terminal = message.type === 'answer.complete' ? 'complete' : message.partial ? 'partial' : 'error';
    }
    if (message.type === 'program.snapshot') firstProgramMs ??= now();
    if (isProgramFrame(message) && ++snapshots > maxSnapshots) return fail('probe-limit');
    if (isProgramFrame(message) || message.type === 'repair.records' || isTerminal) send({ kind: 'frame', frame: message });
  }

  function finish(atMs) {
    if (finishing) return finishing;
    upstreamDone(atMs);
    ending = true;
    finishing = (async () => {
      if (!fault) send({ kind: 'finish' });
      const final = await within(done.promise, deadlineMs);
      stopped = true;
      await worker.terminate().catch(() => {});
      let reason = fault;
      if (!reason && !final) reason = 'probe-timeout';
      if (!reason && readyMs === null) reason = upstreamDoneMs === null ? 'upstream-unverified' : 'no-usable-control';
      if (!reason && actionMs === null) {
        reason = upstreamDoneMs === null ? 'upstream-unverified'
          : candidate.version === final.finalVersion && final.latestVersion === final.finalVersion
            ? 'final-version-only' : 'ready-after-upstream';
      }
      if (!reason && attempt?.status === 'rejected') reason = 'operation-rejected';
      if (!reason && attempt?.status === 'ignored') reason = 'operation-ignored';
      if (!reason && !attempt?.effective) reason = 'unchanged-or-not-visible';
      if (!reason && upstreamDoneMs === null) reason = 'upstream-unverified';
      if (!reason && (actionMs >= upstreamDoneMs || completedMs >= upstreamDoneMs)) reason = 'operation-after-upstream';
      if (!reason && final.retentionLostVersion !== null) reason = 'retention-lost';
      const runtimeTerminal = terminal && final?.runtimeTerminal;
      if (!reason && (final.latestVersion > final.finalVersion || !['complete', 'partial'].includes(runtimeTerminal ?? terminal))) {
        reason = 'terminal-unverified';
      }
      const result = {
        success: reason === null, reason: reason ?? 'success', atMs: attempt?.effective ? completedMs : null,
        firstProgramMs, firstCommittedMs, readyMs, actionMs, completedMs, upstreamDoneMs,
        readyVersion: candidate?.version ?? null, attemptedVersion: final?.attemptedVersion ?? null, terminal,
        ...(runtimeTerminal && { runtimeTerminal }),
        finalVersion: final?.finalVersion ?? null, retainedThroughVersion: final?.retainedThroughVersion ?? null,
        retentionLostVersion: final?.retentionLostVersion ?? null,
      };
      write('early-result', result);
      return result;
    })();
    return finishing;
  }

  return { push, upstreamDone, finish };
}

if (!isMainThread && workerData?.kind === workerKind) {
  await runProbeWorker(workerData.answerId);
}
