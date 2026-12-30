import { componentTopics, componentTypes, parseLookupComponents, type ModelProtocol, type UINode } from '@iui/protocol';
import { componentContract, componentExample } from './catalog';
import { encodeExample } from './formats';
import { fieldGuidance } from './prompt';

export { generationFormat, lookupToolName } from './formats';
export { buildGenerationInstructions } from './prompt';

export const maxLookupArgumentsLength = 4096;
const componentNames = new Set<string>(componentTypes);
const examplePriority = ['MultiSelect', 'Tabs', 'Icon', 'ScatterChart', 'LineChart'] satisfies UINode['type'][];

// 参数只能是含一个键的对象，值为扁平数组。先保留原始键边界，防止 JSON.parse 吞并重复字段。
const lookupShape = /^[ \t\r\n]*\{[ \t\r\n]*("(?:[^"\\]|\\.)*")[ \t\r\n]*:[ \t\r\n]*(\[[^\[\]]*\])[ \t\r\n]*\}[ \t\r\n]*$/u;

export function parseLookup(input: string): UINode['type'][] | undefined {
  if (input.length > maxLookupArgumentsLength) return;
  const match = lookupShape.exec(input);
  if (!match) return;
  let targets: unknown;
  try {
    if (JSON.parse(match[1]) !== 'targets') return;
    targets = JSON.parse(match[2]);
  } catch { return; }
  if (!Array.isArray(targets) || targets.length === 0 || targets.length > componentTypes.length + Object.keys(componentTopics).length) return;

  const names = new Set<string>();
  const expanded = new Set<string>();
  for (const target of targets as unknown[]) {
    if (typeof target !== 'string' || names.has(target)) return;
    names.add(target);
    if (componentNames.has(target)) expanded.add(target);
    else if (Object.hasOwn(componentTopics, target)) {
      for (const component of componentTopics[target]) expanded.add(component);
    } else return;
  }
  return parseLookupComponents([...expanded]);
}

export function lookupContent(components: readonly string[], protocol: ModelProtocol, known?: ReadonlySet<string>): string {
  const selected = parseLookupComponents(components) ?? [];
  const fresh = selected.filter(component => !known?.has(component));
  const alreadyProvided = selected.filter(component => known?.has(component));
  const selections = new Set(fresh);
  const examples = [...examplePriority.filter(component => selections.has(component)), ...fresh];
  return JSON.stringify({
    version: 'v18',
    ...(fresh.length ? { guide: `${fieldGuidance} onChange 使用已声明 setter 或接收新值的同步回调，onClick 使用调用 setter 的回调。` }
      : { instruction: '这些契约已在此前提供。请用已查文档直接按本轮协议提交最终回答。' }),
    contracts: fresh.map(component => ({ component, contract: componentContract(component) })),
    examples: [...new Set(examples)].slice(0, 3).map(component => ({ component, source: encodeExample(protocol, componentExample(component)) })),
    alreadyProvided,
  });
}
