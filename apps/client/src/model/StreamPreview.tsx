import { Markdown } from '@iui/components';
import type { RuntimeController } from '@iui/runtime';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { RuntimeTree } from '../runtime/RuntimeTree';
import type { AnswerPhase } from '../stream/use-answer-stream';
import './stream-preview.css';

const CommittedAnswer = memo(RuntimeTree);
const Draft = memo(function Draft({ text }: { text: string }) {
  return <div className="model-draft"><Markdown content={text} /></div>;
});

const controls = 'a[href], button, input, textarea, select, summary, [role="slider"], [tabindex], [contenteditable]';
const motionPreference = '(prefers-reduced-motion: reduce)';
const decorated = 'img, svg, canvas, input, meter, progress, hr, [aria-label]';
const divider = 'hr, [role="separator"]';

function programRoot(flow: HTMLElement) {
  return flow.querySelector<HTMLElement>(':scope > :not(.model-draft, .model-waiting, .stream-empty)');
}

function hasVisibleContent(element: Element): boolean {
  if (element.hasAttribute('hidden')) return false;
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  if (element.matches(decorated)) return true;
  if (element.matches('details:not([open])')) {
    const summary = element.querySelector(':scope > summary');
    return summary !== null && hasVisibleContent(summary);
  }
  return Array.from(element.childNodes).some(child =>
    child instanceof Element ? hasVisibleContent(child) : child.nodeType === Node.TEXT_NODE && !!child.textContent?.trim());
}

function isLayoutShell(element: HTMLElement) {
  if (element.matches(`${controls}, [role], [aria-label]`)) return false;
  const style = getComputedStyle(element);
  const grouped = style.display === 'grid' || style.display === 'contents' ||
    (style.display === 'flex' && style.flexDirection.startsWith('column'));
  return grouped &&
    (!style.backgroundImage || style.backgroundImage === 'none') &&
    (!style.backgroundColor || style.backgroundColor === 'transparent' || style.backgroundColor === 'rgba(0, 0, 0, 0)') &&
    ![style.borderTopStyle, style.borderRightStyle, style.borderBottomStyle, style.borderLeftStyle].some(border =>
      border && border !== 'none' && border !== 'hidden');
}

function newGroups(root: HTMLElement, seen: WeakSet<Element>) {
  const groups: HTMLElement[] = [];
  function visit(element: HTMLElement, insideNewGroup: boolean) {
    const fresh = !seen.has(element);
    seen.add(element);
    if (fresh && !insideNewGroup) groups.push(element);
    // 正文内部的追加继续由原有文字着色呈现。
    if (element.matches('.iui-markdown')) return;
    for (const child of element.children) {
      if (child instanceof HTMLElement) visit(child, insideNewGroup || fresh);
    }
  }
  if (isLayoutShell(root)) seen.add(root);
  visit(root, false);
  return groups;
}

function* sections(group: HTMLElement) {
  // 透明布局按直接分组呈现，有边界的内容表面整体进入。
  let wrapper = group;
  while (isLayoutShell(wrapper) && wrapper.childElementCount === 1 &&
      wrapper.firstElementChild instanceof HTMLElement && isLayoutShell(wrapper.firstElementChild)) {
    wrapper = wrapper.firstElementChild;
  }
  const groups = isLayoutShell(wrapper) && wrapper.childElementCount > 1 ? Array.from(wrapper.children) : [group];
  for (const child of groups) {
    if (child instanceof HTMLElement && !child.matches(divider) &&
        (child.checkVisibility?.({ visibilityProperty: true }) ?? true) && hasVisibleContent(child)) yield child;
  }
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

function useAnswerReveal(controller: RuntimeController, phase: AnswerPhase, visible: boolean, version: number, draft: string) {
  const container = useRef<HTMLDivElement>(null);
  const seen = useRef(new WeakSet<Element>());
  const firstArrival = useRef<HTMLElement>(null);
  const playing = useRef(new Set<Animation>());
  const previous = useRef({ preview: '', committed: '', version: 0 });
  const [arrived, setArrived] = useState(false);
  const hadContent = useRef(false);
  const recordVisibleContent = useCallback((flow: HTMLElement, root: HTMLElement | null) => {
    if (hadContent.current || flow.closest('[hidden]')) return;
    const pending = flow.querySelector(':scope > .model-draft');
    if ((root && hasVisibleContent(root)) || (pending && hasVisibleContent(pending))) {
      hadContent.current = true;
      setArrived(true);
    }
  }, []);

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
    const flow = container.current;
    if (!flow || typeof MutationObserver === 'undefined') return;
    const mutations = new MutationObserver(records => {
      // 延迟加载与控件内部的变动不属于新程序版本。
      if (controller.getSnapshot().version !== previous.current.version) return;
      const root = programRoot(flow);
      function mark(element: HTMLElement) {
        if (seen.current.has(element)) return;
        seen.current.add(element);
        for (const child of element.children) if (child instanceof HTMLElement) mark(child);
      }
      if (root) {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node instanceof HTMLElement && root.contains(node)) mark(node);
          }
        }
      }
      recordVisibleContent(flow, root);
    });
    mutations.observe(flow, { childList: true, characterData: true, subtree: true });
    return () => mutations.disconnect();
  }, [controller, recordVisibleContent]);

  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const old = previous.current;
    const changed = version !== old.version;
    const root = programRoot(el);
    const pending = el.querySelector<HTMLElement>('.model-draft > .iui-markdown');
    const last = root?.lastElementChild;
    const markdown = last instanceof HTMLElement && last.matches('.iui-markdown') ? last : null;
    const shown = pending?.textContent ?? '';
    const committed = changed ? markdown?.textContent ?? '' : old.committed;
    const wasKnown = !!markdown && seen.current.has(markdown);
    previous.current = { preview: shown, committed, version };

    recordVisibleContent(el, root);
    const running = phase === 'running';
    const canAnimate = visible && (running || phase === 'complete' || phase === 'partial') &&
      typeof el.animate === 'function' && !window.matchMedia?.(motionPreference).matches;
    if (!canAnimate) for (const animation of playing.current) animation.cancel();

    if (changed) {
      const added = root ? newGroups(root, seen.current) : [];
      firstArrival.current?.removeAttribute('data-model-arrival');
      firstArrival.current = null;
      let promotion = !!old.preview;
      let order = 0;
      for (const item of added) {
        if (firstArrival.current && (!canAnimate || playing.current.size >= 12)) break;
        // 正式正文接替预览时，阅读起点与入场都从后续新内容开始。
        if (promotion && item.parentElement === root && item.matches('.iui-markdown')) {
          promotion = false;
          continue;
        }
        for (const group of sections(item)) {
          if (!firstArrival.current) {
            firstArrival.current = group;
            group.setAttribute('data-model-arrival', '');
          }
          if (!canAnimate || playing.current.size >= 12) break;
          const interactive = group.matches(controls) || !!group.querySelector(controls);
          const frames = interactive
            ? [{ opacity: 0.48 }, { opacity: 1 }]
            : [{ opacity: 0.32, translate: '0 3px' }, { opacity: 1, translate: 'none' }];
          const animation = group.animate(frames, {
            duration: 250, delay: interactive ? 0 : Math.min(order * 32, 128), easing: 'ease-out', fill: 'backwards',
          });
          playing.current.add(animation);
          const release = () => playing.current.delete(animation);
          animation.onfinish = release;
          animation.oncancel = release;
          order++;
          if (playing.current.size >= 12) break;
        }
      }
    }

    if (!running || !canAnimate) return;
    if (pending && shown.length > old.preview.length && shown.startsWith(old.preview)) {
      return revealTail(pending, shown.length - old.preview.length, playing.current);
    }
    if (changed && markdown && (old.preview || wasKnown)) {
      const priorText = old.preview || old.committed;
      if (committed.startsWith(priorText)) return revealTail(markdown, committed.length - priorText.length, playing.current);
    }
  }, [version, draft, phase, visible, recordVisibleContent]);

  return { container, arrived };
}

type Props = {
  controller: RuntimeController;
  phase: AnswerPhase;
  lookingUp?: boolean;
  afterLookup?: boolean;
  receiving?: boolean;
  visible: boolean;
  error: string | null;
  preview: { text: string; version: number } | null;
};

// 只在查阅完成至第一段可见回答之间计时，避免逐秒刷新整棵回答树。
function PendingAnswer({ receiving }: { receiving: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <p className="model-waiting" role="status">
      {receiving ? '已收到源码，正在准备界面' : '正在生成回答'}
      {seconds >= 3 && <span aria-hidden="true"> · {seconds} 秒</span>}
    </p>
  );
}

export const StreamPreview = memo(function StreamPreview({
  controller, phase, visible, error, preview, lookingUp, afterLookup, receiving,
}: Props) {
  const running = phase === 'running';
  // 与 RuntimeTree 读取同一版号。控制器一提交就隐藏旧尾段，无需等下个网络帧。
  const version = useSyncExternalStore(controller.subscribe, () => controller.getSnapshot().version);
  const draft = running && preview?.version === version ? preview.text : '';
  const hasDraft = !!draft.trim();
  const { container, arrived } = useAnswerReveal(controller, phase, visible, version, draft);
  const waiting = !arrived && !error && !lookingUp;
  return (
    <div className="model-flow" data-model-program={version} ref={container}>
      <CommittedAnswer controller={controller} />
      {hasDraft && <Draft text={draft} />}
      {waiting && (running
        ? afterLookup
          ? <PendingAnswer receiving={!!receiving} />
          : <p className="model-waiting" aria-hidden="true">正在生成</p>
        : <p className="stream-empty">尚未收到可显示的内容。</p>)}
    </div>
  );
});
