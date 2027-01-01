import type { UINode } from '@iui/protocol';

// 仅比较已校验的有界纯数据。数组顺序和 -0 均影响显示。
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || !a || typeof b !== 'object' || !b) return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((value, index) => sameData(value, b[index]));
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && sameData(left[key], right[key]));
}

function reuseProps(previous: UINode['props'], draft: UINode['props']): UINode['props'] {
  const before = previous as Record<string, unknown>;
  const after = draft as Record<string, unknown>;
  const keys = Object.keys(after);
  let changed = Object.keys(before).length !== keys.length;
  for (const key of keys) {
    if (!Object.hasOwn(before, key)) {
      changed = true;
      continue;
    }
    const value = after[key];
    const prior = before[key];
    if (Object.is(value, prior)) continue;
    if (sameData(value, prior)) after[key] = prior;
    else changed = true;
  }
  return changed ? draft : previous;
}

/** 只在通过整树校验后调用。previous 是已冻结的版本，draft 尚未发布。 */
export function reuseTree(previous: UINode | null, draft: UINode): UINode {
  if (!previous || previous.id !== draft.id || previous.type !== draft.type) return draft;
  const before = previous.children;
  const after = draft.children;
  let childrenChanged = before?.length !== after?.length;
  if (before && after) {
    let index: Map<string, UINode> | undefined;
    for (let i = 0; i < after.length; i++) {
      const child = after[i];
      let prior: UINode | undefined = before[i];
      if (prior?.id !== child.id) {
        // 仅在实际插入、移动、删除时构建同层索引。
        index ??= new Map(before.map(node => [node.id, node]));
        prior = index.get(child.id);
      }
      if (prior) after[i] = reuseTree(prior, child);
      if (after[i] !== before[i]) childrenChanged = true;
    }
  }

  const props = reuseProps(previous.props, draft.props);
  if (!childrenChanged && props === previous.props) return previous;
  draft.props = props;
  if (!childrenChanged && before) draft.children = before;
  return draft;
}
