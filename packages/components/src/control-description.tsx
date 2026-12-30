import { useId } from 'react';

export function useControlDescription(description?: string) {
  const id = useId();
  return { id, descriptionId: description ? `${id}-description` : undefined };
}

export function ControlDescription({ id, children }: { id?: string; children?: string }) {
  return id && children ? <span className="iui-control-description" id={id}>{children}</span> : null;
}
