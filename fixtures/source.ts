// Each boundary is a deliberate pause in the source, not a precompiled program.
export const temperatureParts = [
  '# 温度换算\n\n调整摄氏温度，查看对应的华氏温度。\n\n```iui\nstate s1 = ',
  '20\n<Slider label="摄氏温度" value={s1} onChange={s1} />\n',
  'derive fahrenheit = state.s1 * 1.8 + 32\n<Box>\n',
  '<Value value={fahrenheit} fallback={68} unit="°F" />\n</Box>\n```\n',
] as const;

export const recipeSource = [
  '# 松饼备料',
  '```iui',
  'state servings = 3',
  '<Slider label="份数" min={1} max={12} value={servings} onChange={servings} />',
  'derive flour = state.servings * 50',
  'derive milk = state.servings * 60',
  '<Box>',
  '<Text content="普通面粉" />',
  '<Value value={flour} fallback={150} unit="克" />',
  '<Text content="牛奶" />',
  '<Value value={milk} fallback={180} unit="毫升" />',
  '</Box>',
  '```',
  '将干料过筛，再分次加入牛奶。',
].join('\n');

export const proseSource = [
  '# 学习笔记 📖', '', '- 先读示例', '- 再动手', '',
  '```jsx', 'state s1 = 20', '<Slider label="示例" />', '```',
].join('\n');

export type SplitMode = 'unit' | 'character' | 'random' | 'byte';

export function* splitSource(text: string, mode: SplitMode): Generator<string> {
  if (mode === 'character') yield* text;
  else if (mode === 'byte') {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (const byte of new TextEncoder().encode(text)) {
      const part = decoder.decode(Uint8Array.of(byte), { stream: true });
      if (part) yield part;
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } else if (mode === 'random') {
    let seed = 42;
    const chars = Array.from(text);
    for (let i = 0; i < chars.length;) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const end = i + 1 + seed % 17;
      yield chars.slice(i, end).join('');
      i = end;
    }
  } else yield text;
}
