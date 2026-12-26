import { setTimeout as delay } from 'node:timers/promises';
import type { ModelRequest } from '@iui/protocol';
import type OpenAI from 'openai';
import type { ClientOptions } from 'openai';
import { cartSource, proseSource, splitSource, temperatureParts } from '../../../../fixtures/source';

type Scenario = Extract<ModelRequest, { mode: 'mock' }>['scenario'];
type Fetch = NonNullable<ClientOptions['fetch']>;
type Event = OmitSequence<OpenAI.Responses.ResponseStreamEvent>;
type OmitSequence<T> = T extends OpenAI.Responses.ResponseStreamEvent ? Omit<T, 'sequence_number'> : never;

const itemId = 'msg_iui_offline';
const encoder = new TextEncoder();

function response(status: 'in_progress' | 'completed', output: OpenAI.Responses.ResponseOutputMessage[]): OpenAI.Responses.Response {
  return {
    id: 'resp_iui_offline', object: 'response', created_at: 0, status, output,
    access_programs: null,
    output_text: output.flatMap(item => item.content.flatMap(part => part.type === 'output_text' ? [part.text] : [])).join(''),
    model: 'iui-offline', error: null, incomplete_details: null, instructions: null, metadata: {},
    parallel_tool_calls: false, temperature: null, tool_choice: 'none', tools: [], top_p: null,
  };
}

function scenarioParts(scenario: Scenario): readonly string[] {
  switch (scenario) {
    case 'temperature': return temperatureParts;
    case 'cart': return [cartSource.slice(0, cartSource.indexOf('<Card>')), cartSource.slice(cartSource.indexOf('<Card>'))];
    case 'prose': return [...splitSource(proseSource, 'random')];
    case 'refusal': return ['模拟拒答。'];
    case 'interrupt': return [...temperatureParts.slice(0, 2), '```js live\nconst fahrenheit = s1 *'];
    case 'invalid': return [...temperatureParts.slice(0, 2), '<Unsupported />\n'];
  }
}

async function* events(scenario: Scenario, signal: AbortSignal, interactionMs: number): AsyncGenerator<Event> {
  const indices = { content_index: 0, output_index: 0, item_id: itemId };
  const item: OpenAI.Responses.ResponseOutputMessage = {
    id: itemId, role: 'assistant', type: 'message', status: 'in_progress', content: [],
  };
  const refusal = scenario === 'refusal';
  const makePart = (text: string): OpenAI.Responses.ResponseOutputText | OpenAI.Responses.ResponseOutputRefusal =>
    refusal ? { type: 'refusal', refusal: text } : { type: 'output_text', text, annotations: [], logprobs: [] };

  yield { type: 'response.created', response: response('in_progress', []) };
  yield { type: 'response.in_progress', response: response('in_progress', []) };
  yield { type: 'response.output_item.added', output_index: 0, item };
  yield { type: 'response.content_part.added', ...indices, part: makePart('') };

  let text = '';
  for (const [index, delta] of scenarioParts(scenario).entries()) {
    if (index === 2 && scenario !== 'prose') await delay(interactionMs, undefined, { signal });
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

async function* frames(scenario: Scenario, signal: AbortSignal, interactionMs: number): AsyncGenerator<Uint8Array> {
  let sequence_number = 0;
  for await (const event of events(scenario, signal, interactionMs)) {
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

export function createMockFetch(scenario: Scenario, interactionMs = 3200): Fetch {
  return async (_input, init) => {
    const abort = new AbortController();
    const signal = init?.signal ? AbortSignal.any([init.signal, abort.signal]) : abort.signal;
    const bytes = frames(scenario, signal, interactionMs);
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
