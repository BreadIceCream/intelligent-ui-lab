// Each boundary is a deliberate pause in the source, not a precompiled program.
export const temperatureParts = [
  '# 温度换算\n\n调整摄氏温度，查看对应的华氏温度。\n\n```js live\nconst [s1, setS1] = useState(',
  '20);\n```\n<Slider label="摄氏温度" value={s1} onChange={setS1} />\n',
  '```js live\nconst fahrenheit = s1 * 1.8 + 32;\n```\n<Box>\n',
  '<Value value={fahrenheit} unit="°F" />\n</Box>\n',
] as const;

export const recipeSource = [
  '# 松饼备料',
  '```js live',
  'const [servings, setServings] = useState(3);',
  '```',
  '<Slider label="份数" min={1} max={12} value={servings} onChange={setServings} />',
  '```js live',
  'const flour = servings * 50;',
  'const milk = servings * 60;',
  '```',
  '<Box>',
  '  <Text>普通面粉</Text>',
  '  <Value value={flour} unit="克" />',
  '  <Text>牛奶</Text>',
  '  <Value value={milk} unit="毫升" />',
  '</Box>',
  '将干料过筛，再分次加入牛奶。',
].join('\n');

export const cartSource = [
  '# 野餐采购',
  '每份含 10 元的三明治和 5 元的果汁，不计入未选的野餐垫。',
  '```js live',
  'const [count, setCount] = useState(2);',
  'const [changed, setChanged] = useState(false);',
  'const items = [{ price: 10, chosen: true }, { price: 90, chosen: false }, { price: 5, chosen: true }];',
  'function subtotal(rows) {',
  '  return rows.filter(row => row.chosen).map(row => row.price).reduce((sum, price) => sum + price, 0);',
  '}',
  'const total = subtotal(items) * count;',
  '```',
  '<Card>',
  '  <Slider label="数量" value={count} onChange={setCount} />',
  '  <Text color={changed ? "primary" : "secondary"}>数量 {count}</Text>',
  '  <Value value={total} unit="元" />',
  '  <Button disabled={count >= 100} onClick={() => { setCount(prev => prev + 1); setChanged(true); }}>再加一份</Button>',
  '</Card>',
].join('\n');

export const proseSource = [
  '# 学习笔记 📖', '', '- 先读示例', '- 再动手', '',
  '```jsx', 'const s1 = 20;', '<Slider label="示例" />', '```',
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
