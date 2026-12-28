import { Markdown } from '@iui/components';
import type { RuntimeController } from '@iui/runtime';
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import './stream-preview.css';

const CommittedAnswer = memo(RuntimeTree);
const Draft = memo(function Draft({ text }: { text: string }) {
  return <div className="model-draft"><Markdown content={text} /></div>;
});

const layout = '.iui-box, .iui-grid, .iui-row, .iui-stack';
const controls = 'button, input, textarea, select, [role="slider"]';
const motionPreference = '(prefers-reduced-motion: reduce)';
const waitDelayMs = 600;

function newGroups(root: Element, seen: WeakSet<Element>) {
  const groups: HTMLElement[] = [];
  function visit(parent: Element, insideNewGroup: boolean) {
    for (const element of parent.children) {
      if (!(element instanceof HTMLElement)) continue;
      const fresh = !seen.has(element);
      seen.add(element);
      if (fresh && !insideNewGroup) groups.push(element);
      if (element.matches(layout)) visit(element, insideNewGroup || fresh);
    }
  }
  visit(root, false);
  return groups;
}

function sections(group: HTMLElement) {
  // 展开答案外层的单子布局，再按直接分组呈现。行内控件一起出现。
  let wrapper = group;
  while (wrapper.matches(layout) && wrapper.childElementCount === 1 &&
      wrapper.firstElementChild instanceof HTMLElement && wrapper.firstElementChild.matches(layout)) {
    wrapper = wrapper.firstElementChild;
  }
  if (wrapper.matches('.iui-box, .iui-grid, .iui-stack') && wrapper.childElementCount > 1) {
    return Array.from(wrapper.children).filter(child => !child.matches('.iui-divider'));
  }
  return group.matches('.iui-divider') ? [] : [group];
}

// 只给新到达的一小段正文着色。Range 不会给每个字包 span，也不会改变复制内容。
function revealTail(element: HTMLElement, count: number, playing: Set<Animation>) {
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
  playing.add(animation);
  const release = () => {
    playing.delete(animation);
    if (CSS.highlights.get('iui-arriving') === ink) CSS.highlights.delete('iui-arriving');
  };
  animation.onfinish = release;
  animation.oncancel = release;
  return () => { animation.cancel(); release(); };
}

function useAnswerReveal(running: boolean, version: number, stateRevision: number, draft: string) {
  const container = useRef<HTMLDivElement>(null);
  const seen = useRef(new WeakSet<Element>());
  const firstArrival = useRef<HTMLElement>(null);
  const playing = useRef(new Set<Animation>());
  const previous = useRef({ preview: '', committed: '', version: 0, stateRevision: 0 });

  useEffect(() => {
    const animations = playing.current;
    const preference = window.matchMedia?.(motionPreference);
    const cancel = () => { for (const animation of animations) animation.cancel(); };
    const change = () => { if (preference?.matches) cancel(); };
    preference?.addEventListener?.('change', change);
    return () => {
      preference?.removeEventListener?.('change', change);
      cancel();
    };
  }, []);

  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const old = previous.current;
    const changed = version !== old.version;
    const root = el.querySelector(':scope > .iui-box');
    const pending = el.querySelector<HTMLElement>('.model-draft > .iui-markdown');
    const last = root?.lastElementChild;
    const markdown = last instanceof HTMLElement && last.matches('.iui-markdown') ? last : null;
    const shown = pending?.textContent ?? '';
    const committed = changed ? markdown?.textContent ?? '' : old.committed;
    const wasKnown = !!markdown && seen.current.has(markdown);
    previous.current = { preview: shown, committed, version, stateRevision };

    const canAnimate = running && typeof el.animate === 'function' && !window.matchMedia?.(motionPreference).matches;
    if (!canAnimate) for (const animation of playing.current) animation.cancel();

    // 也记下交互产生的节点，下一次提交只会渐显真正新增的部分。
    const added = root && (changed || (running && stateRevision !== old.stateRevision)) ? newGroups(root, seen.current) : [];
    if (changed) {
      firstArrival.current?.removeAttribute('data-model-arrival');
      firstArrival.current = null;
      let promotion = !!old.preview;
      let order = 0;
      for (const item of added) {
        // 正式正文接替预览时，阅读起点与入场都从后续新内容开始。
        if (promotion && item.parentElement === root && item.matches('.iui-markdown')) {
          promotion = false;
          continue;
        }
        if (!firstArrival.current && !item.matches('.iui-divider')) {
          firstArrival.current = item;
          item.setAttribute('data-model-arrival', '');
        }
        if (!canAnimate || playing.current.size >= 12) continue;
        for (const group of sections(item)) {
          if (playing.current.size >= 12) break;
          const interactive = group.matches(controls) || !!group.querySelector(controls);
          const animation = group.animate([{ opacity: interactive ? 0.75 : 0.46 }, { opacity: 1 }], {
            duration: 190, delay: interactive ? 0 : Math.min(order * 32, 128), easing: 'ease-out', fill: 'backwards',
          });
          playing.current.add(animation);
          const release = () => playing.current.delete(animation);
          animation.onfinish = release;
          animation.oncancel = release;
          order++;
        }
      }
    }

    if (!canAnimate) return;
    if (pending && shown.length > old.preview.length && shown.startsWith(old.preview)) {
      return revealTail(pending, shown.length - old.preview.length, playing.current);
    }
    if (changed && markdown && (old.preview || wasKnown)) {
      const priorText = old.preview || old.committed;
      if (committed.startsWith(priorText)) return revealTail(markdown, committed.length - priorText.length, playing.current);
    }
  }, [version, stateRevision, draft, running]);

  return container;
}

function useWaitingTail(active: boolean, version: number, draft: string) {
  const [quiet, setQuiet] = useState<{ version: number; draft: string }>();
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setQuiet({ version, draft }), waitDelayMs);
    return () => clearTimeout(timer);
  }, [active, version, draft]);
  return active && quiet?.version === version && quiet.draft === draft;
}

type Props = {
  controller: RuntimeController;
  running: boolean;
  error: string | null;
  preview: { text: string; version: number } | null;
};

export const StreamPreview = memo(function StreamPreview({ controller, running, error, preview }: Props) {
  // 与 RuntimeTree 读取同一版号。控制器一提交就隐藏旧尾段，无需等下个网络帧。
  const snapshot = useSyncExternalStore(controller.subscribe, () => {
    const current = controller.getSnapshot();
    return running ? current : current.version;
  });
  const version = typeof snapshot === 'number' ? snapshot : snapshot.version;
  const stateRevision = typeof snapshot === 'number' ? 0 : snapshot.stateRevision;
  const hasCommittedContent = typeof snapshot !== 'number' && !!snapshot.tree?.children?.length;
  const draft = running && preview?.version === version ? preview.text : '';
  const hasDraft = !!draft.trim();
  const root = useAnswerReveal(running, version, stateRevision, draft);
  const waiting = version === 0 && !hasDraft && !error;
  const waitingTail = useWaitingTail(running && !error && (hasCommittedContent || hasDraft), version, draft);
  return (
    <div className="model-flow" data-model-program={version} ref={root}>
      <CommittedAnswer controller={controller} />
      {hasDraft && <Draft text={draft} />}
      {waitingTail && <span className="model-waiting-tail" aria-hidden="true" />}
      {waiting && (running
        ? <p className="model-waiting" aria-hidden="true">正在生成</p>
        : <p className="stream-empty">尚未收到可显示的内容。</p>)}
    </div>
  );
});
