import { Markdown } from '@iui/components';
import type { RuntimeController } from '@iui/runtime';
import { memo, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import './stream-preview.css';

const CommittedAnswer = memo(RuntimeTree);
const Draft = memo(function Draft({ text }: { text: string }) {
  return <div className="model-draft"><Markdown content={text} /></div>;
});

// 只给新到达的一小段正文着色。Range 不会给每个字包 span，也不会改变复制内容。
function revealTail(element: HTMLElement, count: number) {
  if (!count || !window.CSS?.highlights || typeof Highlight === 'undefined') return;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const last = walker.lastChild();
  if (!last) return;
  const range = document.createRange();
  range.setEnd(last, last.textContent!.length);
  let node: Node | null = last;
  let remaining = count;
  while (node) {
    const length = node.textContent!.length;
    range.setStart(node, Math.max(0, length - remaining));
    remaining -= length;
    if (remaining <= 0) break;
    node = walker.previousNode();
  }

  const ink = new Highlight(range);
  CSS.highlights.set('iui-arriving', ink);
  const animation = element.animate(
    [{ '--iui-ink': '22%' }, { '--iui-ink': '100%' }], { duration: 185, easing: 'ease-out' },
  );
  const release = () => {
    if (CSS.highlights.get('iui-arriving') === ink) CSS.highlights.delete('iui-arriving');
  };
  animation.onfinish = release;
  return () => { animation.cancel(); release(); };
}

function useAnswerReveal(running: boolean, version: number, draft: string) {
  const container = useRef<HTMLDivElement>(null);
  const seen = useRef(new WeakSet<Element>());
  const previous = useRef({ preview: '', committed: '', version: 0 });

  useLayoutEffect(() => {
    const el = container.current;
    if (!el || !running || !el.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const old = previous.current;
    const changed = version !== old.version;
    const root = el.querySelector(':scope > .iui-box');
    const pending = el.querySelector<HTMLElement>('.model-draft > .iui-markdown');
    const last = root?.lastElementChild;
    const markdown = last instanceof HTMLElement && last.matches('.iui-markdown') ? last : null;
    const shown = pending?.textContent ?? '';
    const committed = changed ? markdown?.textContent ?? '' : old.committed;
    const wasKnown = !!markdown && seen.current.has(markdown);
    previous.current = { preview: shown, committed, version };

    if (changed && root) {
      let order = 0;
      for (const item of root.children) {
        if (seen.current.has(item)) continue;
        seen.current.add(item);
        // 正式正文接替同一段预览时，已经读过的内容不能再次入场。
        if (item.matches('.iui-markdown') && old.preview) continue;
        const cells = item.matches('.iui-grid') ? Array.from(item.children) : [item];
        for (const cell of cells) {
          if (order >= 12) break;
          const control = cell.matches('button, input') || !!cell.querySelector('input, button, textarea');
          cell.animate([{ opacity: control ? 0.7 : 0.18 }, { opacity: 1 }],
            { duration: 210, delay: control ? 0 : Math.min(order * 42, 126), easing: 'ease-out', fill: 'backwards' });
          order++;
        }
      }
    }

    if (pending && shown.length > old.preview.length && shown.startsWith(old.preview)) {
      return revealTail(pending, shown.length - old.preview.length);
    }
    if (changed && markdown && (old.preview || wasKnown)) {
      const priorText = old.preview || old.committed;
      if (committed.startsWith(priorText)) return revealTail(markdown, committed.length - priorText.length);
    }
  }, [version, draft, running]);

  return container;
}

type Props = {
  controller: RuntimeController;
  running: boolean;
  error: string | null;
  preview: { text: string; version: number } | null;
};

export const StreamPreview = memo(function StreamPreview({ controller, running, error, preview }: Props) {
  // 与 RuntimeTree 读取同一版号。控制器一提交就隐藏旧尾段，无需等下个网络帧。
  const version = useSyncExternalStore(controller.subscribe, () => controller.getSnapshot().version);
  const draft = running && preview?.version === version ? preview.text : '';
  const root = useAnswerReveal(running, version, draft);
  const waiting = version === 0 && !draft.trim() && !error;
  return (
    <div className="model-flow" ref={root}>
      <CommittedAnswer controller={controller} />
      {draft.trim() && <Draft text={draft} />}
      {waiting && (running
        ? <p className="model-waiting" aria-hidden="true">正在生成</p>
        : <p className="stream-empty">尚未收到可显示的内容。</p>)}
    </div>
  );
});
