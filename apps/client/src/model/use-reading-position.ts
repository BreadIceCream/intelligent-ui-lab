import { useCallback, useLayoutEffect, useRef, useState } from 'react';

// 程序版本并不能代表页面高度。正文分片、字体和延迟加载的控件均可能改变可见区域。
export function useReadingPosition(answer: object | null) {
  const thread = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastAnswer = useRef<object | null>(null);
  const resetMeasurement = useRef<(() => void) | null>(null);
  const [showJump, setShowJump] = useState(false);
  const jump = useCallback(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    resetMeasurement.current?.();
    setShowJump(false);
  }, []);

  useLayoutEffect(() => {
    const el = thread.current;
    const content = el?.firstElementChild;
    if (!el || !content || !answer) return;
    if (answer !== lastAnswer.current || following.current) jump();
    lastAnswer.current = answer;
    let frame = 0;
    let lastTop = el.scrollTop;
    let touching = false;
    let stoppedAtArrival = false;
    const distance = () => el.scrollHeight - el.clientHeight - el.scrollTop;
    const layout = () => ({
      flow: content.querySelector<HTMLElement>('.model-flow'),
      content: content.getBoundingClientRect(),
      viewport: el.getBoundingClientRect(),
    });
    const initial = layout();
    let width = initial.viewport.width;
    let height = initial.content.height;
    let version = initial.flow?.dataset.modelProgram;
    resetMeasurement.current = () => {
      const measured = layout();
      width = measured.viewport.width;
      height = measured.content.height;
      version = measured.flow?.dataset.modelProgram;
      stoppedAtArrival = false;
      lastTop = el.scrollTop;
    };
    const cancel = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    const stop = () => {
      following.current = false;
      cancel();
      setShowJump(distance() > (stoppedAtArrival ? 4 : 48));
    };
    const reading = () => {
      const selection = document.getSelection();
      return touching || el.contains(document.activeElement) ||
        !!(selection && !selection.isCollapsed && selection.containsNode(content, true));
    };
    const follow = () => {
      frame = 0;
      const measured = layout();
      const nextVersion = measured.flow?.dataset.modelProgram;
      const priorHeight = height;
      // 侧栏的宽度变化会重排旧文字。只把同宽的正式提交视为一次新内容增长。
      const largeArrival = nextVersion !== undefined && nextVersion !== '0' && nextVersion !== version &&
        Math.abs(measured.viewport.width - width) < 1 && measured.content.height - height > el.clientHeight;
      width = measured.viewport.width;
      height = measured.content.height;
      version = nextVersion;
      const remaining = distance();
      if (remaining < 1 && !largeArrival) {
        setShowJump(false);
        return;
      }
      if (!following.current || reading()) {
        stop();
        return;
      }
      if (largeArrival) {
        const first = measured.flow?.querySelector('[data-model-arrival]');
        const start = first?.getBoundingClientRect().top ?? (measured.content.top + priorHeight);
        const context = Math.min(72, el.clientHeight * 0.14);
        el.scrollTop = Math.max(0, el.scrollTop + start - measured.viewport.top - context);
        lastTop = el.scrollTop;
        stoppedAtArrival = true;
        stop();
        return;
      }
      const instant = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      // 连续内容到达时始终追随最新位置，不堆积一串 smooth scroll。
      if (instant || remaining < 4 || remaining > el.clientHeight) el.scrollTop = el.scrollHeight;
      else {
        el.scrollTop += Math.ceil(remaining * 0.32);
        frame = requestAnimationFrame(follow);
      }
      lastTop = el.scrollTop;
      setShowJump(false);
    };
    const resized = () => {
      if (!frame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(follow);
    };
    function track() {
      const top = el!.scrollTop;
      const gap = distance();
      if (top + 1 < lastTop && gap > 4) stop();
      else if (gap <= 4) {
        following.current = true;
        stoppedAtArrival = false;
      }
      lastTop = top;
      setShowJump(!following.current && gap > (stoppedAtArrival ? 4 : 48));
    }
    const wheel = (event: WheelEvent) => { if (event.deltaY < 0) stop(); };
    const touch = () => { touching = true; if (frame) stop(); };
    const touchEnd = (event: TouchEvent) => { touching = event.touches.length > 0; };
    const selection = () => { if (following.current && reading()) stop(); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;
    const commits = typeof MutationObserver === 'function' ? new MutationObserver(resized) : null;
    observer?.observe(el);
    observer?.observe(content);
    commits?.observe(content, { subtree: true, attributes: true, attributeFilter: ['data-model-program'] });
    el.addEventListener('scroll', track, { passive: true });
    el.addEventListener('wheel', wheel, { passive: true });
    el.addEventListener('touchstart', touch, { passive: true });
    el.addEventListener('touchend', touchEnd, { passive: true });
    el.addEventListener('touchcancel', touchEnd, { passive: true });
    document.addEventListener('selectionchange', selection);
    return () => {
      cancel();
      resetMeasurement.current = null;
      observer?.disconnect();
      commits?.disconnect();
      el.removeEventListener('scroll', track);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', touch);
      el.removeEventListener('touchend', touchEnd);
      el.removeEventListener('touchcancel', touchEnd);
      document.removeEventListener('selectionchange', selection);
    };
  }, [answer, jump]);

  return { thread, showJump, jump };
}
