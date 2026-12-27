import { useCallback, useState } from 'react';

export function useLayerContainer() {
  const [container, setContainer] = useState<HTMLElement | ShadowRoot>();
  const attachTrigger = useCallback((trigger: HTMLElement | null) => {
    if (!trigger) return;
    const scope = trigger.closest<HTMLElement>('[data-iui-layer-scope], dialog');
    const root = trigger.getRootNode();
    const ShadowRootType = trigger.ownerDocument.defaultView?.ShadowRoot;
    // 原生对话框顶层和 Shadow DOM 内的内容保留各自的门户。
    if (scope) setContainer(scope);
    else if (ShadowRootType && root instanceof ShadowRootType) setContainer(root);
    else if (trigger.ownerDocument !== globalThis.document) setContainer(trigger.ownerDocument.body);
    else setContainer(undefined);
  }, []);
  return { container, attachTrigger };
}
