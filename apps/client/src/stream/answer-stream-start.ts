import { ComponentLookups, type StreamMessage } from '@iui/protocol';

export class AnswerStreamStart {
  private phase: 'waiting' | 'lookup' | 'answer' = 'waiting';
  private readonly lookups = new ComponentLookups();
  private pending = false;

  constructor(private readonly live: boolean) {}

  get started(): boolean {
    return this.phase !== 'waiting';
  }

  get knownComponents(): ReadonlySet<string> {
    return this.lookups.known;
  }

  check(message: StreamMessage): string | undefined {
    if (message.type === 'answer.start') {
      if (this.started) return '流消息顺序无效。';
      this.phase = 'lookup';
    } else if (!this.started) {
      return '流消息顺序无效。';
    } else if (message.type === 'model.lookup.start' || message.type === 'model.lookup') {
      if (!this.live) return '当前来源不接受组件文档查阅。';
      if (this.phase !== 'lookup') return '组件文档查阅顺序无效。';
      if (!this.lookups.available) return '组件文档查阅已结束。';
      if (message.type === 'model.lookup.start') {
        if (this.pending) return '已有组件文档查阅在进行中。';
        this.pending = true;
      } else {
        if (!this.lookups.add(message.components)) return '组件文档查阅无效。';
        this.pending = false;
      }
    } else {
      if (this.pending && message.type !== 'answer.error') return '组件文档查阅尚未结束。';
      this.pending = false;
      this.phase = 'answer';
    }
  }
}
