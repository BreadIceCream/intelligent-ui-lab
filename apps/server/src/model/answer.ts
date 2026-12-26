import { SourceCompiler, type CompileResult } from '@iui/compiler';
import { maxModelSourceBytes, type ModelRequest } from '@iui/protocol';
import type { openSse } from '../sse';
import { readModelConfig } from './config';
import { ModelError, streamModel } from './provider';

class OutputError extends Error {}

export async function runAnswer(
  request: ModelRequest,
  channel: ReturnType<typeof openSse>,
  timeoutMs = 45_000,
) {
  const { answerId } = request;
  const envelope = { schemaVersion: 1, answerId } as const;
  const compiler = new SourceCompiler(answerId);
  const stop = new AbortController();
  const signal = AbortSignal.any([channel.signal, stop.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hasContent = false;

  async function publish(result: CompileResult) {
    if (result.diagnostic) {
      const { stage, line } = result.diagnostic;
      // Model-generated identifiers and strings may echo the user's question.
      await channel.send({ ...envelope, type: 'diagnostic', stage, line, message: '请检查该行的语法和组件属性。' });
      throw new OutputError('模型输出未通过编译。');
    }
    if (result.snapshot) {
      hasContent = !!result.snapshot.root.children?.length;
      await channel.send({ ...envelope, type: 'program.snapshot', program: result.snapshot });
    }
  }

  try {
    await channel.send({ ...envelope, type: 'answer.start' });
    const settings = request.mode === 'live' ? await readModelConfig() : undefined;
    const deadline = settings?.enabled ? settings.timeoutMs ?? timeoutMs : timeoutMs;
    timer = setTimeout(() => stop.abort(), deadline);
    for await (const delta of streamModel(request, signal, settings)) {
      signal.throwIfAborted();
      // Over-limit text still goes to the compiler for its input diagnostic.
      if (request.mode === 'live' && delta && Buffer.byteLength(compiler.source + delta) <= maxModelSourceBytes) {
        await channel.send({ ...envelope, type: 'model.delta', delta });
        signal.throwIfAborted();
      }
      await publish(compiler.append(delta));
    }
    signal.throwIfAborted();
    if (!compiler.source.trim()) throw new OutputError('模型未返回可显示的内容。');
    await publish(compiler.finish());
    if (!hasContent) throw new OutputError('模型未返回可显示的内容。');
    await channel.send({ ...envelope, type: 'answer.complete' });
  } catch (error) {
    if (!channel.signal.aborted) {
      const message = stop.signal.aborted ? '模型请求超时。'
        : error instanceof ModelError || error instanceof OutputError ? error.message : '模型生成失败。';
      await channel.send({ ...envelope, type: 'answer.error', message });
    }
  } finally {
    clearTimeout(timer);
    stop.abort();
    channel.end();
  }
}
