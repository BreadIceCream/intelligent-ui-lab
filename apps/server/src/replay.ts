import { setTimeout as delay } from 'node:timers/promises';
import { safeDiagnosticMessage, SourceCompiler, type CompileResult } from '@iui/compiler';
import type { ProgramSnapshot, ReplayRequest, StreamMessage } from '@iui/protocol';
import { splitSource, temperatureParts } from '../../../fixtures/source';
import type { openSse } from './sse';

const inputParts = [
  '# 录入备注\n\n```js live\nconst [note, setNote] = useState(',
  '"温度回放笔记");\n```\n<Input label="备注" value={note} onChange={setNote} />\n',
  '<Text>已追加说明</Text>\n',
] as const;
const brokenDerive = '```js live\nconst fahrenheit = s1 + missing;\n```\n';
const nonfiniteDerive = '```js live\nconst fahrenheit = s1 / 0;\n```\n<Value value={fahrenheit} />\n';
const incompleteDerive = '```js live\nconst fahrenheit = s1 *';
const stageDelayMs = 350;

export type ReplaySession = { resume?: () => void };

type ReplayMessage = OmitMessageEnvelope<StreamMessage>;
type OmitMessageEnvelope<T> = T extends StreamMessage ? Omit<T, 'schemaVersion' | 'answerId'> : never;

export async function runReplay(
  request: ReplayRequest,
  session: ReplaySession,
  channel: ReturnType<typeof openSse>,
  pauseTimeoutMs: number,
) {
  const { answerId, scenario, mode } = request;
  const { signal } = channel;
  const compiler = new SourceCompiler(answerId, { protocol: 'legacy' });
  let version = 0;
  const send = (message: ReplayMessage) => channel.send({ ...message, schemaVersion: 1, answerId });
  const waitStage = () => delay(stageDelayMs, undefined, { signal });

  function appendPart(part: string): CompileResult {
    let latest: CompileResult = {};
    for (const chunk of splitSource(part, mode)) {
      const result = compiler.append(chunk);
      if (result.snapshot || result.diagnostic) latest = result;
    }
    return latest;
  }

  async function publish({ snapshot, diagnostic }: CompileResult): Promise<ProgramSnapshot | undefined> {
    if (diagnostic) {
      const { stage, line, column } = diagnostic;
      await send({ type: 'diagnostic', stage, line, ...(column === undefined ? {} : { column }),
        message: safeDiagnosticMessage(diagnostic) });
    }
    if (!snapshot) return;
    // 同一源文阶段的发布版本与内部切分次数无关。
    const program = { ...snapshot, version: ++version };
    await send({ type: 'program.snapshot', program });
    return program;
  }

  async function pause() {
    const timer = new AbortController();
    const pauseSignal = AbortSignal.any([signal, timer.signal]);
    const resumed = new Promise<true>(resolve => { session.resume = () => resolve(true); });
    try {
      await send({ type: 'answer.paused' });
      const didResume = await Promise.race([resumed, delay(pauseTimeoutMs, false, { signal: pauseSignal })]);
      if (!didResume) await send({ type: 'answer.error', message: '等待继续超时。' });
      return didResume;
    } finally {
      delete session.resume;
      timer.abort();
    }
  }

  try {
    const parts = scenario === 'input' ? inputParts : temperatureParts;
    await send({ type: 'answer.start' });
    const first = await publish(appendPart(parts[0]));
    await waitStage();
    const second = await publish(appendPart(parts[1]));
    if (!await pause()) return;

    if (scenario === 'interrupt') {
      await publish(appendPart(incompleteDerive));
      return;
    }

    if (scenario === 'temperature' && first && second) {
      await send({ type: 'program.snapshot', program: second });
      await send({ type: 'program.snapshot', program: first });
      await waitStage();
    }

    if (scenario === 'repair') {
      await publish(appendPart(brokenDerive));
      if (!await pause()) return;
      const prefix = temperatureParts.slice(0, 2).join('');
      compiler.replace(prefix);
      await publish(appendPart(nonfiniteDerive));
      await waitStage();
      compiler.replace(prefix);
      await publish(appendPart(temperatureParts.slice(2).join('')));
    } else {
      await publish(appendPart(parts[2]));
      if (scenario === 'temperature') {
        await waitStage();
        await publish(appendPart(temperatureParts[3]));
      }
    }

    await publish(compiler.finish());
    await send({ type: 'answer.complete' });
  } catch {
    if (!signal.aborted) await send({ type: 'answer.error', message: '回放流发生错误。' });
  } finally {
    channel.end();
  }
}
