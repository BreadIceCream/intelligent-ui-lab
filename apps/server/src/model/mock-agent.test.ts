import type { StreamMessage, UINode } from '@iui/protocol';
import { expect, it, vi } from 'vitest';
import { RuntimeController } from '../../../../packages/runtime/src/controller';
import { createQuickJSEngine } from '../../../../packages/runtime/src/quickjs';
import { runAnswer } from './answer';
import { createMockFetch } from './mock';

vi.mock('./mock', async original => {
  const mock = await original<typeof import('./mock')>();
  return { createMockFetch: vi.fn<typeof mock.createMockFetch>()
    .mockImplementation((scenario, protocol) => mock.createMockFetch(scenario, protocol, 0)) };
});

function* descendants(node: UINode | null): Generator<UINode> {
  if (!node) return;
  yield node;
  for (const child of node.children ?? []) yield* descendants(child);
}

it.each(['cfg', 'legacy', 'json'] as const)('%s 智能体示例可在生成中执行，并保留步骤到回答结束', async protocol => {
  vi.mocked(createMockFetch).mockClear();
  const upstream = vi.fn(() => { throw Error('offline scenario contacted upstream'); });
  vi.stubGlobal('fetch', upstream);
  const request = { mode: 'mock', scenario: 'agent', protocol, answerId: 'agent-demo', question: '智能体怎样处理改期？' } as const;
  const log: StreamMessage[] = [];
  const runtime = new RuntimeController(request.answerId, await createQuickJSEngine());
  const nodes = () => [...descendants(runtime.getSnapshot().tree)];
  const button = (label: string) => nodes().find((node): node is Extract<UINode, { type: 'Button' }> =>
    node.type === 'Button' && node.props.label === label);
  const phase = () => nodes().flatMap(node => node.type === 'Badge' && node.props.dot ? [node.props.content] : []);
  const progress = () => nodes().find(node => node.type === 'Progress')?.props.value;
  const draftVisible = () => nodes().find(node => node.type === 'Show')?.props.when ?? false;
  const cardTitles = () => nodes().filter(node => node.type === 'Card').map(node => node.props.title);
  const click = async (label: string) => {
    const control = button(label);
    if (!control) throw Error(`missing control: ${label}`);
    const state = runtime.getSnapshot();
    expect(await runtime.dispatch({ type: 'click', nodeId: control.id, eventId: control.props.onClick }, state.version))
      .toMatchObject({ status: 'committed' });
  };
  let firstControl: { id: string; version: number } | undefined;

  try {
    const connection = new AbortController();
    const end = vi.fn();
    await runAnswer(request, {
      signal: connection.signal,
      end,
      async send(message) {
        log.push(message);
        if (message.type !== 'program.snapshot') return;
        expect(await runtime.apply(message.program)).toMatchObject({ status: 'committed' });
        const next = button('执行下一步');
        if (!next || !button('重置') || firstControl) return;
        firstControl = { id: next.id, version: message.program.version };
        expect(cardTitles()).toEqual(['目标：改期例会', '工作步骤']);
        expect([phase(), progress(), draftVisible()]).toEqual([['观察'], 0, false]);
        expect(nodes().some(node => node.type === 'Markdown' && node.props.content.includes('改期邮件为例'))).toBe(true);
        await click('执行下一步');
        expect([phase(), progress(), draftVisible()]).toEqual([['决策'], 33, false]);
        await click('重置');
        expect([phase(), progress(), draftVisible()]).toEqual([['观察'], 0, false]);
        await click('执行下一步');
      },
    });

    expect(createMockFetch).toHaveBeenCalledExactlyOnceWith('agent', protocol);
    expect(upstream).not.toHaveBeenCalled();
    expect(log.filter(message => message.type === 'diagnostic')).toEqual([]);
    expect(log.at(-1)).toMatchObject({ type: 'answer.complete' });
    expect(end).toHaveBeenCalledOnce();
    if (!firstControl) throw Error('no control during generation');
    expect(runtime.getSnapshot().version).toBeGreaterThan(firstControl.version);
    expect(button('执行下一步')?.id).toBe(firstControl.id);
    expect(cardTitles()).toEqual(['目标：改期例会', '工作步骤', '记忆', '推理', '工具']);
    expect(nodes().filter(node => node.type === 'Icon').map(node => node.props.name)).toEqual(['book', 'target', 'mail']);
    expect(nodes().at(-1)).toMatchObject({ type: 'Markdown', props: { content: expect.stringContaining('写进日历') } });
    expect([phase(), progress(), draftVisible()]).toEqual([['决策'], 33, false]);
    await click('执行下一步');
    expect([phase(), progress(), draftVisible()]).toEqual([['执行'], 67, false]);
    await click('执行下一步');
    expect([phase(), progress(), draftVisible()]).toEqual([['完成'], 100, true]);
    expect(button('执行下一步')?.props.disabled).toBe(true);
    expect(nodes().some(node => node.type === 'Text' && node.props.content.includes('周四上午您方便几点开始'))).toBe(true);
    await click('重置');
    expect([phase(), progress(), draftVisible()]).toEqual([['观察'], 0, false]);
    expect(button('执行下一步')?.props.disabled).toBe(false);
  } finally {
    runtime.dispose();
    vi.unstubAllGlobals();
  }
});
