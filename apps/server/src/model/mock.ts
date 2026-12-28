import { setTimeout as delay } from 'node:timers/promises';
import type { ModelProtocol, ModelRequest } from '@iui/protocol';
import type OpenAI from 'openai';
import type { ClientOptions } from 'openai';
import { cartSource, proseSource, splitSource, temperatureParts } from '../../../../fixtures/source';
import { encodeCfgBlock, encodeExample, encodeJsonBlock, renderToolName, type OutputBlock } from './formats';
import { agentSections } from './mock-agent';

type Scenario = Extract<ModelRequest, { mode: 'mock' }>['scenario'];
type ExistingScenario = Exclude<Scenario, 'agent'>;
type Fetch = NonNullable<ClientOptions['fetch']>;
type Event = OmitSequence<OpenAI.Responses.ResponseStreamEvent>;
type OmitSequence<T> = T extends OpenAI.Responses.ResponseStreamEvent ? Omit<T, 'sequence_number'> : never;

const itemId = 'msg_iui_offline';
const toolItemId = 'ctc_iui_offline';
const encoder = new TextEncoder();

function response(status: 'in_progress' | 'completed', output: OpenAI.Responses.ResponseOutputItem[]): OpenAI.Responses.Response {
  return {
    id: 'resp_iui_offline', object: 'response', created_at: 0, status, output,
    access_programs: null,
    output_text: output.flatMap(item => item.type === 'message'
      ? item.content.flatMap(part => part.type === 'output_text' ? [part.text] : [])
      : []).join(''),
    model: 'iui-offline', error: null, incomplete_details: null, instructions: null, metadata: {},
    parallel_tool_calls: false, temperature: null, tool_choice: 'none', tools: [], top_p: null,
  };
}

function legacyScenarioParts(scenario: ExistingScenario): readonly string[] {
  switch (scenario) {
    case 'temperature': return temperatureParts;
    case 'cart': return [cartSource.slice(0, cartSource.indexOf('<Card>')), cartSource.slice(cartSource.indexOf('<Card>'))];
    case 'prose': return [...splitSource(proseSource, 'random')];
    case 'refusal': return ['模拟拒答。'];
    case 'interrupt': return [...temperatureParts.slice(0, 2), '```js live\nconst fahrenheit = s1 *'];
    case 'invalid': return [...temperatureParts.slice(0, 2), '<Unsupported />\n', ...temperatureParts.slice(2)];
  }
}

// Extract typed blocks from the fixed source fixtures, keeping all three
// protocols on the same scenario content.
const liveFence = /```(?:js live)?\n/u;
const [temperatureIntro, temperatureState, temperatureControl, temperatureLogic, temperatureResult] =
  temperatureParts.join('').split(liveFence);
const [cartIntro, cartLogic, cartView] = cartSource.split(liveFence);

function explicitScenarioParts(scenario: ExistingScenario, protocol: Exclude<ModelProtocol, 'legacy'>): readonly string[] {
  if (scenario === 'refusal') return legacyScenarioParts(scenario);
  if (scenario === 'prose') return [...splitSource(encodeExample(protocol, [{ kind: 'md', body: proseSource }]), 'random')];
  if (scenario === 'cart') return [...splitSource(encodeExample(protocol, [
    { kind: 'md', body: cartIntro },
    { kind: 'js', body: cartLogic },
    { kind: 'jsx', body: cartView },
  ]), 'random')];

  const json = protocol === 'json';
  const encodeNext = json ? (block: OutputBlock) => `,${encodeJsonBlock(block)}` : encodeCfgBlock;
  const introduction = { kind: 'md', body: temperatureIntro } as const;
  const prefix = json ? `{"blocks":[${encodeJsonBlock(introduction)}` : encodeCfgBlock(introduction);
  const state = encodeNext({ kind: 'js', body: temperatureState });
  const stateSplit = state.indexOf('20);');
  const control = encodeNext({ kind: 'jsx', body: temperatureControl });
  const logic = encodeNext({ kind: 'js', body: temperatureLogic });
  const result = encodeNext({ kind: 'jsx', body: temperatureResult });
  const initial = [prefix + state.slice(0, stateSplit), state.slice(stateSplit) + control];
  if (scenario === 'interrupt') return [...initial, logic.slice(0, logic.indexOf(' 1.8'))];
  const invalid = scenario === 'invalid' ? [encodeNext({ kind: 'jsx', body: '<Unsupported />' })] : [];
  return [...initial, ...invalid, logic, result + (json ? ']}' : '')];
}

async function* agentDeltas(protocol: ModelProtocol, signal: AbortSignal, interactionMs: number): AsyncGenerator<string> {
  for (const [index, section] of agentSections.entries()) {
    const last = index === agentSections.length - 1;
    const encoded = protocol === 'json'
      ? (index ? ',' : '{"blocks":[') + encodeJsonBlock(section) + (last ? ']}' : '')
      : encodeExample(protocol, [section]) + (protocol === 'legacy' && !last ? '\n\n' : '');
    const size = Math.ceil(encoded.length / section.chunks);
    for (let start = 0; start < encoded.length; start += size) {
      if (interactionMs > 0) await delay(60, undefined, { signal });
      yield encoded.slice(start, start + size);
    }
    // 给用户留出一段可操作时间，再继续发送卡片与说明。
    if (section.interactionPoint && interactionMs > 0) await delay(Math.min(interactionMs, 2300), undefined, { signal });
  }
}

async function* scenarioDeltas(
  scenario: Scenario, protocol: ModelProtocol, signal: AbortSignal, interactionMs: number,
): AsyncGenerator<string> {
  if (scenario === 'agent') {
    yield* agentDeltas(protocol, signal, interactionMs);
    return;
  }
  const parts = protocol === 'legacy' ? legacyScenarioParts(scenario) : explicitScenarioParts(scenario, protocol);
  for (const [index, delta] of parts.entries()) {
    if (index === 2 && scenario !== 'prose') await delay(interactionMs, undefined, { signal });
    yield delta;
  }
}

async function* textEvents(
  scenario: Scenario, protocol: ModelProtocol, signal: AbortSignal, interactionMs: number,
): AsyncGenerator<Event> {
  const indices = { content_index: 0, output_index: 0, item_id: itemId };
  const item: OpenAI.Responses.ResponseOutputMessage = {
    id: itemId, role: 'assistant', type: 'message', status: 'in_progress', content: [],
  };
  const refusal = scenario === 'refusal';
  const makePart = (text: string): OpenAI.Responses.ResponseOutputText | OpenAI.Responses.ResponseOutputRefusal =>
    refusal ? { type: 'refusal', refusal: text } : { type: 'output_text', text, annotations: [], logprobs: [] };

  yield { type: 'response.output_item.added', output_index: 0, item };
  yield { type: 'response.content_part.added', ...indices, part: makePart('') };

  let text = '';
  for await (const delta of scenarioDeltas(scenario, protocol, signal, interactionMs)) {
    text += delta;
    if (refusal) yield { type: 'response.refusal.delta', ...indices, delta };
    else yield { type: 'response.output_text.delta', ...indices, delta, logprobs: [] };
  }
  if (scenario === 'interrupt') return;

  const part = makePart(text);
  if (refusal) yield { type: 'response.refusal.done', ...indices, refusal: text };
  else yield { type: 'response.output_text.done', ...indices, text, logprobs: [] };
  yield { type: 'response.content_part.done', ...indices, part };
  const finished: OpenAI.Responses.ResponseOutputMessage = { ...item, status: 'completed', content: [part] };
  yield { type: 'response.output_item.done', output_index: 0, item: finished };
  yield { type: 'response.completed', response: response('completed', [finished]) };
}

async function* toolEvents(scenario: Scenario, signal: AbortSignal, interactionMs: number): AsyncGenerator<Event> {
  const indices = { output_index: 0, item_id: toolItemId };
  const item: OpenAI.Responses.ResponseCustomToolCall = {
    id: toolItemId, call_id: 'call_iui_offline', type: 'custom_tool_call', name: renderToolName, input: '',
  };
  yield { type: 'response.output_item.added', output_index: 0, item };

  let input = '';
  for await (const delta of scenarioDeltas(scenario, 'cfg', signal, interactionMs)) {
    input += delta;
    yield { type: 'response.custom_tool_call_input.delta', ...indices, delta };
  }
  if (scenario === 'interrupt') return;

  const finished = { ...item, input };
  yield { type: 'response.custom_tool_call_input.done', ...indices, input };
  yield { type: 'response.output_item.done', output_index: 0, item: finished };
  yield { type: 'response.completed', response: response('completed', [finished]) };
}

async function* events(
  scenario: Scenario, protocol: ModelProtocol, signal: AbortSignal, interactionMs: number,
): AsyncGenerator<Event> {
  yield { type: 'response.created', response: response('in_progress', []) };
  yield { type: 'response.in_progress', response: response('in_progress', []) };
  if (protocol === 'cfg' && scenario !== 'refusal') yield* toolEvents(scenario, signal, interactionMs);
  else yield* textEvents(scenario, protocol, signal, interactionMs);
}

async function* frames(
  scenario: Scenario, protocol: ModelProtocol, signal: AbortSignal, interactionMs: number,
): AsyncGenerator<Uint8Array> {
  let sequence_number = 0;
  for await (const event of events(scenario, protocol, signal, interactionMs)) {
    const bytes = encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number: sequence_number++ })}\n\n`);
    const splitUtf8At = bytes.findIndex(byte => byte >= 0xc0) + 1;
    for (let start = 0; start < bytes.length;) {
      signal.throwIfAborted();
      const end = Math.min(start + 37, splitUtf8At > start ? splitUtf8At : bytes.length);
      yield bytes.subarray(start, end);
      start = end;
    }
  }
}

export function createMockFetch(scenario: Scenario, protocol: ModelProtocol, interactionMs = 3200): Fetch {
  return async (_input, init) => {
    const abort = new AbortController();
    const signal = init?.signal ? AbortSignal.any([init.signal, abort.signal]) : abort.signal;
    const bytes = frames(scenario, protocol, signal, interactionMs);
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await bytes.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      async cancel() {
        abort.abort();
        await bytes.return(undefined);
      },
    });
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  };
}
