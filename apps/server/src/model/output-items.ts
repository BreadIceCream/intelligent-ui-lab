import { maxModelSourceBytes, Utf8ByteCounter } from '@iui/protocol';
import type OpenAI from 'openai';

export type ModelOutputBoundary = {
  event: 'added' | 'done';
  index: number;
  kind: 'message' | 'custom_tool_call' | 'function_call' | 'reasoning' | 'other';
  phase: 'commentary' | 'final_answer' | 'unspecified';
};

export type IndexedOutput = { item: OpenAI.Responses.ResponseOutputItem; index: number };
type OutputItem = IndexedOutput['item'];
type IndexedReasoning = { item: OpenAI.Responses.ResponseReasoningItem; index: number };
type Phase = ModelOutputBoundary['phase'];
type ItemBoundary = OpenAI.Responses.ResponseOutputItemAddedEvent | OpenAI.Responses.ResponseOutputItemDoneEvent;
type ItemAddress = { item_id: string; output_index: number };
type TextAddress = ItemAddress & { content_index: number };
type ContentPartEvent = OpenAI.Responses.ResponseContentPartAddedEvent | OpenAI.Responses.ResponseContentPartDoneEvent;
type ItemIdentity = { type: string; id: string | undefined; phase: Phase; done: boolean; text?: MessageText; encrypted?: string };
const maxOutputItems = 256;
const maxTextParts = 256;
const maxEncryptedLength = 1024 * 1024;

export class ModelOutputError extends Error {
  constructor(readonly kind: 'protocol' | 'refusal' | 'sourceLimit') { super(kind); }
}

function invalid(): never { throw new ModelOutputError('protocol'); }

export function isToolIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && !!value.trim() && !/[\x00-\x1f\x7f]/u.test(value);
}

function readEncrypted(value: unknown): string | undefined {
  if (value == null) return;
  if (typeof value !== 'string' || !value || value.length > maxEncryptedLength) invalid();
  return value;
}

function hasRefusal(item: OutputItem): boolean {
  return item?.type === 'message' && Array.isArray(item.content) && item.content.some(part => part?.type === 'refusal');
}

function outputPhase(item: OutputItem): Phase {
  if (!item || typeof item !== 'object' || typeof item.type !== 'string') invalid();
  if (item.type !== 'message') {
    if ('phase' in item && item.phase != null) invalid();
    return 'unspecified';
  }
  if (!Array.isArray(item.content) || (item.role !== undefined && item.role !== 'assistant')) invalid();
  if (item.phase == null) return 'unspecified';
  if (item.phase === 'commentary' || item.phase === 'final_answer') return item.phase;
  return invalid();
}

export function completedOutput(output: OutputItem[]): (IndexedOutput & { phase: Phase })[] {
  if (!Array.isArray(output) || output.length > maxOutputItems) invalid();
  if (output.some(hasRefusal)) throw new ModelOutputError('refusal');
  return output.map((item, index) => ({ item, index, phase: outputPhase(item) }));
}

class MessageText {
  private readonly parts: { text: string; ended: boolean }[] = [];
  private readonly counter = new Utf8ByteCounter();
  bytes = 0;

  append(index: number, delta: string, remaining: number): number {
    const part = this.part(index);
    if (part.ended || index !== this.parts.length - 1) invalid();
    if (delta.length > remaining) throw new ModelOutputError('sourceLimit');
    const bytes = this.counter.append(delta);
    const added = bytes - this.bytes;
    if (added > remaining) throw new ModelOutputError('sourceLimit');
    this.bytes = bytes;
    part.text += delta;
    return added;
  }

  begin(index: number, text: string): void {
    if (text !== '' || index !== this.parts.length) invalid();
    this.part(index);
  }

  end(index: number, text: string): void {
    const part = this.part(index);
    if (text !== part.text) invalid();
    part.ended = true;
  }

  verify(content: OpenAI.Responses.ResponseOutputMessage['content']): void {
    if (content.length > maxTextParts || this.parts.length > content.length) invalid();
    for (const [index, part] of content.entries()) {
      if (part?.type !== 'output_text' || part.text !== (this.parts[index]?.text ?? '')) invalid();
    }
  }

  body(): string {
    return this.parts.map(part => part.text).join('');
  }

  private part(index: number): { text: string; ended: boolean } {
    if (!Number.isSafeInteger(index) || index < 0 || index >= maxTextParts || index > this.parts.length) invalid();
    return this.parts[index] ?? (this.parts[index] = { text: '', ended: false });
  }
}

export class ModelOutputItems {
  private readonly items = new Map<number, ItemIdentity>();
  private readonly ids = new Set<string>();
  private body?: number | 'anonymous';
  private seenCommentary = false;
  private retainedBytes = 0;
  private encryptedLength = 0;

  constructor(private readonly live: boolean, private readonly allowsText: boolean,
    private readonly onBoundary?: (boundary: ModelOutputBoundary) => void,
    private readonly onBody?: () => void, private readonly canContinue = false) {}

  boundary({ type, output_index: index, item }: ItemBoundary): { phase: Phase; pending: boolean; text?: string } {
    const event = type === 'response.output_item.added' ? 'added' : 'done';
    const previous = this.items.get(index);
    if (hasRefusal(item)) throw new ModelOutputError('refusal');
    if (previous?.done || (previous && event === 'added')) invalid();
    const wasPending = previous !== undefined && this.pending(previous);
    const observed = this.observe(index, item, outputPhase(item));
    if (item.type === 'message' && observed.id === undefined) invalid();
    const pending = event === 'added' && this.pending(observed);
    observed.done = event === 'done';
    const kind = item.type === 'message' || item.type === 'custom_tool_call' || item.type === 'function_call' ||
      item.type === 'reasoning' ? item.type : 'other';
    const { phase } = observed;
    this.onBoundary?.({ event, index, kind, phase });
    if (this.canContinue && event === 'done' && item.type === 'reasoning') {
      if (item.status !== undefined && item.status !== 'completed') invalid();
      observed.encrypted = readEncrypted(item.encrypted_content);
      this.encryptedLength += observed.encrypted?.length ?? 0;
      if (this.encryptedLength > maxEncryptedLength) invalid();
    }
    let text: string | undefined;
    if (item.type === 'message') {
      if (this.body === 'anonymous') invalid();
      if (phase === 'commentary') {
        this.seenCommentary = true;
        this.retainedBytes -= observed.text?.bytes ?? 0;
        observed.text = undefined;
      } else if (!pending) {
        this.claimBody(index);
        if (event === 'done') {
          const observedText = observed.text ??= new MessageText();
          observedText.verify(item.content);
          if (wasPending && this.allowsText) text = observedText.body();
        }
      }
    }
    return { phase, pending, text };
  }

  delta(event: OpenAI.Responses.ResponseTextDeltaEvent): string | undefined {
    const message = this.message(event);
    if (!message) return event.delta;
    if (message.phase === 'commentary') return;
    const text = message.text ??= new MessageText();
    this.retainedBytes += text.append(event.content_index, event.delta, maxModelSourceBytes - this.retainedBytes);
    if (!this.pending(message)) return event.delta;
  }

  textDone(event: OpenAI.Responses.ResponseTextDoneEvent): void {
    this.finishText(event, event.text);
  }

  part(event: ContentPartEvent): void {
    if (event.part?.type === 'refusal') throw new ModelOutputError('refusal');
    if (event.part?.type === 'reasoning_text') {
      this.addressedItem(event, 'reasoning');
      return;
    }
    if (event.part?.type !== 'output_text') invalid();
    if (event.type === 'response.content_part.done') {
      this.finishText(event, event.part.text);
      return;
    }
    const message = this.message(event);
    if (message && message.phase !== 'commentary') (message.text ??= new MessageText()).begin(event.content_index, event.part.text);
  }

  complete(output: OutputItem[], outputText?: string): IndexedOutput[] {
    const main: IndexedOutput[] = [];
    let hasMessage = false;
    for (const { item, index, phase: suppliedPhase } of completedOutput(output)) {
      const previous = this.items.get(index);
      if (previous && this.pending(previous)) invalid();
      const { phase, text } = this.observe(index, item, suppliedPhase);
      if (item.type === 'reasoning') continue;
      if (phase === 'commentary') {
        if (this.body === 'anonymous') invalid();
        this.seenCommentary = true;
        continue;
      }
      if (item.type === 'message') {
        if (hasMessage || (typeof this.body === 'number' && this.body !== index)) invalid();
        hasMessage = true;
        if (this.body !== 'anonymous') (text ?? new MessageText()).verify(item.content);
      }
      main.push({ item, index });
    }
    if (output.length !== this.items.size) invalid();
    // 只对明确属于单条已追踪正文的汇总字段做校验。
    if (outputText !== undefined && typeof this.body === 'number' && !this.seenCommentary
      && outputText !== (this.items.get(this.body)?.text?.body() ?? '')) invalid();
    return main;
  }

  continuation(output: OutputItem[], outputText: string | undefined): IndexedReasoning[] {
    if (outputText !== undefined && (typeof outputText !== 'string' || (!this.seenCommentary && outputText))) invalid();
    const items: IndexedReasoning[] = [];
    for (const [index, item] of output.entries()) {
      if (item.type !== 'reasoning') continue;
      const observed = this.items.get(index);
      const encrypted = readEncrypted(item.encrypted_content);
      if (!observed?.done || !isToolIdentity(item.id) || observed.id !== item.id || observed.encrypted !== encrypted ||
          (item.status !== undefined && item.status !== 'completed')) invalid();
      // 只续传已核验的密文，摘要和明文都不进入下一轮。
      if (encrypted !== undefined) {
        items.push({ index, item: { type: 'reasoning', id: item.id, encrypted_content: encrypted, summary: [] } });
      }
    }
    return items;
  }

  private finishText(event: TextAddress, text: string): void {
    const message = this.message(event);
    if (message && message.phase !== 'commentary') (message.text ??= new MessageText()).end(event.content_index, text);
  }

  private pending(item: ItemIdentity): boolean {
    return this.live && item.type === 'message' && item.phase === 'unspecified' && !item.done;
  }

  private message(address: ItemAddress): ItemIdentity | undefined {
    // 没有输出项元数据的历史流只走单一文本通道。
    if (address.item_id === undefined && address.output_index === undefined && !this.seenCommentary) {
      if (!this.allowsText || [...this.items.values()].some(item => item.type === 'message')) invalid();
      this.claimBody('anonymous');
      return;
    }
    const message = this.addressedItem(address, 'message');
    if (!this.allowsText && message.phase !== 'commentary' && !this.pending(message)) invalid();
    return message;
  }

  private claimBody(index: number | 'anonymous'): void {
    if (this.body !== undefined && this.body !== index) invalid();
    if (this.body === undefined) this.onBody?.();
    this.body = index;
  }

  private addressedItem({ item_id, output_index }: ItemAddress, type: 'message' | 'reasoning'): ItemIdentity {
    const item = this.items.get(output_index);
    if (typeof item_id !== 'string' || !item || item.type !== type || item.done || item.id !== item_id) return invalid();
    return item;
  }

  private observe(index: number, item: OutputItem, phase: Phase): ItemIdentity {
    if (!Number.isSafeInteger(index) || index < 0 || index >= maxOutputItems) invalid();
    const id = 'id' in item && item.id != null ? item.id : undefined;
    if (id !== undefined && !isToolIdentity(id)) invalid();
    const previous = this.items.get(index);
    if (previous) {
      if (previous.type !== item.type || previous.id !== id) invalid();
      if (phase !== 'unspecified') {
        if ((previous.phase !== 'unspecified' && phase !== previous.phase) || (phase === 'commentary' && this.body === index)) invalid();
        previous.phase = phase;
      }
      return previous;
    }
    if (id !== undefined) {
      if (this.ids.has(id)) invalid();
      this.ids.add(id);
    }
    const observed = { type: item.type, id, phase, done: false };
    this.items.set(index, observed);
    return observed;
  }
}
