import { useCallback, useLayoutEffect, useRef, useState } from 'react';

// 程序版本并不能代表页面高度。正文分片、字体和延迟加载的控件均可能改变可见区域。
export function useReadingPosition(answer: object | null) {
  const thread = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const jump = useCallback(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    setShowJump(false);
  }, []);

  useLayoutEffect(() => {
    const el = thread.current;
    const content = el?.firstElementChild;
    if (!el || !content || !answer) return;
    jump();
    let frame = 0;
    let lastTop = el.scrollTop;
    const distance = () => el.scrollHeight - el.clientHeight - el.scrollTop;
    const cancel = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    const stop = () => {
      following.current = false;
      cancel();
      setShowJump(distance() > 48);
    };
    const reading = () => {
      const selection = document.getSelection();
      return el.contains(document.activeElement) ||
        !!(selection && !selection.isCollapsed && selection.containsNode(content, true));
    };
    const follow = () => {
      frame = 0;
      const remaining = distance();
      if (remaining < 1) {
        setShowJump(false);
        return;
      }
      if (!following.current || reading()) {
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
      if (!frame) frame = requestAnimationFrame(follow);
    };
    function track() {
      const top = el!.scrollTop;
      const gap = distance();
      if (top + 1 < lastTop && gap > 4) stop();
      else if (gap <= 4) following.current = true;
      lastTop = top;
      setShowJump(!following.current && gap > 48);
    }
    const wheel = (event: WheelEvent) => { if (event.deltaY < 0) stop(); };
    const touch = () => { if (frame) stop(); };
    const selection = () => { if (following.current && reading()) stop(); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;
    observer?.observe(el);
    observer?.observe(content);
    el.addEventListener('scroll', track, { passive: true });
    el.addEventListener('wheel', wheel, { passive: true });
    el.addEventListener('touchstart', touch, { passive: true });
    document.addEventListener('selectionchange', selection);
    return () => {
      cancel();
      observer?.disconnect();
      el.removeEventListener('scroll', track);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', touch);
      document.removeEventListener('selectionchange', selection);
    };
  }, [answer, jump]);

  return { thread, showJump, jump };
}
