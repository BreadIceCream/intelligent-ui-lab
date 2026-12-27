import type { UIEvent, UINode } from '@iui/protocol';
import { TreeRenderer } from '@iui/renderer-react';
import type { RuntimeController } from '@iui/runtime';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';

type EditEvent = Exclude<UIEvent, { type: 'click' }>;
type PendingEdit = { controller: RuntimeController; version: number; event: EditEvent };

function collectEditedNumbers(node: UINode, edits: ReadonlyMap<string, EditEvent>, numbers: Map<string, number>) {
  if ((node.type === 'Slider' || node.type === 'Stepper' || node.type === 'NumberInput') && edits.has(node.id)) {
    numbers.set(node.id, node.props.value);
  }
  node.children?.forEach((child) => collectEditedNumbers(child, edits, numbers));
}

function withEdits(node: UINode, edits: ReadonlyMap<string, EditEvent>, numbers: ReadonlyMap<string, number>): UINode {
  if (node.children) {
    // Tabs 切换会改变允许接收输入的面板，等控制器提交成功后再切换。
    let children: UINode[] | undefined;
    for (const [index, child] of node.children.entries()) {
      const edited = withEdits(child, edits, numbers);
      if (edited !== child) {
        children ??= node.children.slice();
        children[index] = edited;
      }
    }
    return children ? { ...node, children } : node;
  }

  // Value.source 继续读取已提交的数值，只有来源控件临时回显输入。
  if (node.type === 'Value' && node.props.source !== undefined) {
    const committed = numbers.get(node.props.source);
    return committed === undefined ? node : { ...node, props: { ...node.props, source: undefined, value: committed } };
  }

  const event = edits.get(node.id);
  if (!event || !('onChange' in node.props) || node.props.disabled || node.props.onChange !== event.eventId) return node;

  switch (event.type) {
    case 'change':
      return node.type === 'Slider' || node.type === 'Stepper' || node.type === 'NumberInput'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'input':
      return node.type === 'Input' || node.type === 'Textarea' || node.type === 'DatePicker'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'check':
      return node.type === 'Checkbox' || node.type === 'Switch'
        ? { ...node, props: { ...node.props, checked: event.value } }
        : node;
    case 'select':
      return node.type === 'Select' || node.type === 'RadioGroup' || node.type === 'SegmentedControl' || node.type === 'Combobox'
        ? { ...node, props: { ...node.props, value: event.value } }
        : node;
    case 'range':
      return node.type === 'RangeSlider' ? { ...node, props: { ...node.props, value: event.value } } : node;
    case 'multiSelect':
      return node.type === 'MultiSelect' ? { ...node, props: { ...node.props, value: event.value } } : node;
  }
}

export function RuntimeTree({ controller }: { controller: RuntimeController }) {
  const { tree, version } = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [pending, setPending] = useState<ReadonlyMap<string, PendingEdit>>(() => new Map());

  const receiveEvent = useCallback((event: UIEvent) => {
    if (controller.getSnapshot().version !== version) return;
    if (event.type === 'click') {
      void controller.dispatch(event, version);
      return;
    }

    const edit = { controller, version, event };
    setPending((current) => new Map(current).set(event.nodeId, edit));

    function settle() {
      setPending((current) => {
        if (current.get(event.nodeId) !== edit) return current;
        const next = new Map(current);
        next.delete(event.nodeId);
        return next;
      });
    }

    void controller.dispatch(event, version).then(settle, settle);
  }, [controller, version]);

  const displayTree = useMemo(() => {
    if (!tree || pending.size === 0) return tree;

    const edits = new Map<string, EditEvent>();
    let hasNumericEdit = false;
    for (const [nodeId, entry] of pending) {
      if (entry.controller !== controller || entry.version !== version) continue;
      edits.set(nodeId, entry.event);
      hasNumericEdit ||= entry.event.type === 'change';
    }
    if (edits.size === 0) return tree;

    const numbers = new Map<string, number>();
    if (hasNumericEdit) collectEditedNumbers(tree, edits, numbers);
    return withEdits(tree, edits, numbers);
  }, [controller, pending, tree, version]);

  return displayTree ? <TreeRenderer tree={displayTree} onEvent={receiveEvent} /> : null;
}
