import { componentMetadata } from './component-metadata';
import type { UINode } from './types';

export function targetKind(node: UINode, prop: string) {
  if (node.type === 'Value' && node.props.source !== undefined && prop === 'value') return undefined;
  const { fields } = componentMetadata[node.type];
  return Object.hasOwn(fields, prop) ? fields[prop].target : undefined;
}

export function controlTarget(node: UINode) {
  const { control } = componentMetadata[node.type];
  if (control?.event === 'onChange' && 'onChange' in node.props) {
    return { eventId: node.props.onChange, prop: control.prop, kind: control.kind };
  }
  if (control?.event === 'onClick' && 'onClick' in node.props) return { eventId: node.props.onClick };
}
