import type { UINode } from '@iui/protocol';
import { useEffect, useRef } from 'react';

type Props = Extract<UINode, { type: 'Formula' }>['props'];

export function Formula({ expression, inline = false, size, color }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = ref.current!;
    let active = true;
    host.textContent = expression;
    // 仅按需加载本地排版器。解析失败保留纯文本，禁用链接、媒体和可信 HTML 扩展。
    void Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([{ default: katex }]) => {
      if (!active || expression.length > 2048) return;
      katex.render(expression, host, {
        displayMode: !inline, trust: false, throwOnError: true, maxExpand: 200, maxSize: 8,
        // 中文等文本可直接作为分子、分母或标签。其他严格模式错误仍回退到原文。
        strict: code => code === 'unicodeTextInMathMode' ? 'ignore' : 'error',
      });
    }).catch(() => {
      if (active) host.textContent = expression;
    });
    return () => { active = false; };
  }, [expression, inline]);

  return <span className="iui-formula" data-inline={inline} data-size={size} data-color={color} ref={ref} />;
}
