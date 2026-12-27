import { describe, expect, it } from 'vitest';
import { componentMetadata, normalizeVisualValue, validateTree } from './index';

describe('视觉属性恢复', () => {
  const { Text, Badge, Card, Grid, Button, Link } = componentMetadata;

  it('保留合法值，仅接受目录中的别名和精确字面量', () => {
    expect(normalizeVisualValue(Text.fields.size, 'lg')).toBeUndefined();
    expect(normalizeVisualValue(Text.fields.size, 'large')).toEqual({ code: 'visual.alias', value: 'lg' });
    expect(normalizeVisualValue(Text.fields.size, 'toString')).toEqual({ code: 'visual.omit' });
    expect(normalizeVisualValue(Grid.fields.columns, '2')).toEqual({ code: 'visual.literal', value: 2 });
    expect(normalizeVisualValue(Grid.fields.columns, '02')).toEqual({ code: 'visual.omit' });
    expect(normalizeVisualValue(Card.fields.border, 'false')).toEqual({ code: 'visual.literal', value: false });
    expect(normalizeVisualValue(Card.fields.border, false)).toBeUndefined();
    expect(normalizeVisualValue(Card.fields.border, null)).toEqual({ code: 'visual.omit' });
  });

  it('省略未登记的图标名，资源地址仍由严格校验拒绝', () => {
    expect(normalizeVisualValue(Button.fields.icon, 'copy')).toBeUndefined();
    expect(normalizeVisualValue(Button.fields.icon, 'not-an-icon')).toEqual({ code: 'visual.omit' });
    expect(normalizeVisualValue(Button.fields.icon, 'https://example.invalid/icon.svg')).toBeUndefined();
    expect(normalizeVisualValue(Button.fields.icon, '../icon.svg')).toBeUndefined();
    expect(normalizeVisualValue(Button.fields.icon, 'icon.svg')).toBeUndefined();
  });

  it('省略非法色调后由目录提供默认值，严格校验拒绝原值', () => {
    const badge = { id: 'badge', type: 'Badge', props: { content: '天气', tone: 'unknown' } };
    expect(normalizeVisualValue(Badge.fields.tone, badge.props.tone)).toEqual({ code: 'visual.omit' });
    expect(validateTree(badge).ok).toBe(false);
    expect(validateTree({ ...badge, props: { content: badge.props.content } })).toEqual({
      ok: true, tree: { ...badge, props: { ...badge.props, tone: 'neutral' } },
    });
  });

  it('将必填字段、行为、资源和非有限数值留给严格校验', () => {
    expect(normalizeVisualValue({ ...Text.fields.size, required: true }, 'large')).toBeUndefined();
    expect(normalizeVisualValue(Button.fields.disabled, 'false')).toBeUndefined();
    expect(normalizeVisualValue(Button.fields.onClick, null)).toBeUndefined();
    expect(normalizeVisualValue(Link.fields.href, 'javascript:alert(1)')).toBeUndefined();
    expect(normalizeVisualValue(Grid.fields.columns, Infinity)).toBeUndefined();
    expect(normalizeVisualValue(Grid.fields.columns, NaN)).toBeUndefined();
  });
});
