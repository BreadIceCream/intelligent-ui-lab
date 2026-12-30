import type OpenAI from 'openai';
import { lookupToolName, maxLookupArgumentsLength } from './discovery';
import { ModelOutputError, isToolIdentity, type IndexedOutput } from './output-items';

type ToolCall = OpenAI.Responses.ResponseFunctionToolCall;
type ToolEvent = (OpenAI.Responses.ResponseFunctionCallArgumentsDeltaEvent
  | OpenAI.Responses.ResponseFunctionCallArgumentsDoneEvent) & { name?: unknown; call_id?: unknown };

function invalid(): never { throw new ModelOutputError('protocol'); }

function isLookupCall(item: ToolCall) {
  return item.name === lookupToolName && item.namespace == null &&
    (item.async === undefined || item.async === false) && (item.caller == null || item.caller.type === 'direct');
}

export class LookupToolStream {
  private call?: { id: string; callId: string; outputIndex: number };
  private input = '';
  private inputDone = false;
  private outputDone = false;

  begin(item: ToolCall, outputIndex: number): void {
    if (this.call || !isLookupCall(item) || !isToolIdentity(item.id) || !isToolIdentity(item.call_id) ||
        item.arguments !== '' || (item.status !== undefined && item.status !== 'in_progress')) invalid();
    this.call = { id: item.id, callId: item.call_id, outputIndex };
  }

  push(event: ToolEvent): void {
    if (!this.call || this.inputDone || event.item_id !== this.call.id || event.output_index !== this.call.outputIndex ||
        (event.name !== undefined && event.name !== lookupToolName) ||
        (event.call_id !== undefined && event.call_id !== this.call.callId)) invalid();
    if (event.type === 'response.function_call_arguments.done') {
      if (!this.input || event.arguments !== this.input) invalid();
      this.inputDone = true;
      return;
    }
    if (typeof event.delta !== 'string' || event.delta.length > maxLookupArgumentsLength - this.input.length) invalid();
    this.input += event.delta;
  }

  end(item: ToolCall, outputIndex: number): void {
    if (!this.inputDone || this.outputDone || outputIndex !== this.call?.outputIndex || !this.matches(item)) invalid();
    this.outputDone = true;
  }

  complete(output: readonly IndexedOutput[]): { call: ToolCall & { id: string }; index: number } {
    const [entry] = output;
    const tracked = this.call;
    if (!tracked || !this.outputDone || output.length !== 1 || entry.item.type !== 'function_call' ||
        entry.index !== tracked.outputIndex || !this.matches(entry.item)) invalid();
    return {
      index: entry.index,
      call: { type: 'function_call', id: tracked.id, call_id: tracked.callId, name: lookupToolName, arguments: this.input },
    };
  }

  private matches(item: ToolCall): boolean {
    return isLookupCall(item) && item.id === this.call?.id && item.call_id === this.call?.callId &&
      (item.status === undefined || item.status === 'completed') && item.arguments === this.input;
  }
}
