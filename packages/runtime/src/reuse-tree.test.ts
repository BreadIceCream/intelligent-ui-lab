import type { UINode } from '@iui/protocol';
import { expect, it } from 'vitest';
import { reuseTree } from './reuse-tree';

type Box = Extract<UINode, { type: 'Box' }>;

function box(id: string, children: UINode[]): Box {
  return { id, type: 'Box', props: { gap: 'sm' }, children };
}

function text(id: string, content: string): UINode {
  return { id, type: 'Text', props: { content } };
}

it('同层换序保留稳定节点，局部编辑保留未变属性和后代', () => {
  const changing = box('a', [text('message', '修改前'), text('label', '说明')]);
  const unchanged = box('b', [text('body', '保持')]);
  const replacement = box('replace', [text('replacement-text', '文本')]);
  const previous = box('root', [changing, unchanged, box('removed', []), replacement]);
  const draft = box('root', [
    structuredClone(unchanged),
    box('a', [text('message', '修改后'), text('label', '说明')]),
    { ...structuredClone(replacement), type: 'Row' },
  ]);
  const expected = structuredClone(draft);
  const updated = reuseTree(previous, draft);

  expect(updated).toEqual(expected);
  expect(updated.props).toBe(previous.props);
  expect(updated.children?.[0]).toBe(unchanged);
  expect(updated.children?.[1]?.props).toBe(changing.props);
  expect(updated.children?.[1]?.children?.[1]).toBe(changing.children[1]);
  expect(updated.children?.[2]?.children?.[0]).not.toBe(replacement.children[0]);
  expect(previous.children.map(node => node.id)).toEqual(['a', 'b', 'removed', 'replace']);
});

it('容器仅更新属性时保留子项数组', () => {
  const previous = box('root', [text('label', '说明')]);
  const draft = structuredClone(previous);
  draft.props.gap = 'lg';

  const updated = reuseTree(previous, draft);

  expect(updated.props).toEqual({ gap: 'lg' });
  expect(updated.children).toBe(previous.children);
});

it('单个属性更新和删除时保留相等的复合属性', () => {
  const previous: Extract<UINode, { type: 'Select' }> = {
    id: 'choice', type: 'Select',
    props: {
      label: '选择', value: 'a', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }],
      description: '旧说明', disabled: false, onChange: 'change',
    },
  };
  const draft = structuredClone(previous);
  draft.props.value = 'b';
  delete draft.props.description;
  const expected = structuredClone(draft);

  const updated = reuseTree(previous, draft);

  expect(updated).toEqual(expected);
  expect(updated.type === 'Select' && updated.props.options).toBe(previous.props.options);
  expect(previous.props.description).toBe('旧说明');
});

it('节点移到不同父级时建立新身份', () => {
  const moved = text('moved', '跨父级');
  const previous = box('root', [box('left', [moved]), box('right', [])]);
  const draft = box('root', [box('left', []), box('right', [structuredClone(moved)])]);

  const updated = reuseTree(previous, draft);

  expect(updated.children?.[0]?.children).toEqual([]);
  expect(updated.children?.[1]?.children?.[0]).toEqual(moved);
  expect(updated.children?.[1]?.children?.[0]).not.toBe(moved);
});
