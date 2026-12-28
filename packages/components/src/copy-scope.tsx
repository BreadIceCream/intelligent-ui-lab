import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { formatBusinessCopy, type DisplayNumber } from './copy-numbers';

type CopyEntry = string | number | readonly DisplayNumber[];
const CopyEntries = createContext<Map<HTMLElement, CopyEntry> | null>(null);

export function BusinessCopyScope({ children }: { children: ReactNode }) {
  const [entries] = useState(() => new Map<HTMLElement, CopyEntry>());
  return <CopyEntries.Provider value={entries}>{children}</CopyEntries.Provider>;
}

export function useCopyEntryRef<ElementType extends HTMLElement>(entry: CopyEntry) {
  const entries = useContext(CopyEntries);
  const attach = useCallback((element: ElementType | null) => {
    if (!entries || !element) return;
    entries.set(element, entry);
    return () => { entries.delete(element); };
  }, [entries, entry]);
  return entries ? attach : undefined;
}

export function useCopyNumberRef<ElementType extends HTMLElement>(value: number, precision?: number, unit?: string, prefix?: string) {
  const readings = useMemo(() => [{ value, precision, unit, prefix }], [value, precision, unit, prefix]);
  return useCopyEntryRef<ElementType>(readings);
}

function isDisplayed(element: HTMLElement): boolean {
  const hasVisibilityCheck = typeof element.checkVisibility === 'function';
  if (hasVisibilityCheck && !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;

  // 未展开的 details 内容会保留在 DOM 中。沿登记节点的祖先确认，不查询其他节点。
  let child: HTMLElement | undefined;
  for (let node: HTMLElement | null = element; node; child = node, node = node.parentElement) {
    if (node.hasAttribute('hidden') || (node.tagName === 'DETAILS' && !node.hasAttribute('open') && child?.tagName !== 'SUMMARY')) return false;
    if (!hasVisibilityCheck) {
      const style = node.ownerDocument.defaultView?.getComputedStyle(node);
      if (style?.display === 'none' || style?.contentVisibility === 'hidden' || style?.opacity === '0') return false;
      if (node === element && (style?.visibility === 'hidden' || style?.visibility === 'collapse')) return false;
    }
  }
  return true;
}

export function useBusinessCopy() {
  const entries = useContext(CopyEntries);
  return (text: string) => {
    if (!entries) return text;
    const readings: DisplayNumber[] = [];
    const inputs: (string | number)[] = [];
    for (const [element, entry] of entries) {
      if (!element.isConnected) continue;
      if (typeof entry === 'string' || typeof entry === 'number') inputs.push(entry);
      else if (isDisplayed(element)) readings.push(...entry);
    }
    return formatBusinessCopy(text, readings, inputs);
  };
}
