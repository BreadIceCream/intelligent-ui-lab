import * as t from '@babel/types';
import type { SourceFault, SourceItem } from '@iui/parser';
import {
  componentMetadata, maxUnitSetupLength, maxUnitSourceLength,
  type ModelProtocol, type RepairRecord, type RepairTargetInput, type UINode,
} from '@iui/protocol';
import type { DependencyIssue } from './dependencies';
import { CompileError, type CompileDiagnostic } from './diagnostic';
import { compileItems } from './program';
import type { RepairSkip, RepairTarget } from './repair-targets';
import { staticKey } from './reference-sites';
import { inspectUnit, preservesUnit, unitNames, type UnitEnvironment } from './unit-contract';
import {
  allowedName, decodeUnit, rangeAt, readUnitDeclaration, readUnitJsx, readUnitSetup, readUnitState, unitText, type UnitState,
} from './unit-syntax';

export type UnitFault = { node: t.JSXElement; diagnostic: CompileDiagnostic; attribute?: string };
type UnitTarget = Extract<RepairTarget, { kind: 'unit' }>;
type Inspection = NonNullable<ReturnType<typeof inspectUnit>>;
type UnitScope = NonNullable<RepairTargetInput['scope']>;
type Range = Pick<RepairRecord, 'start' | 'end'>;
export type UnitContract = {
  environment: UnitEnvironment;
  occupied: ReadonlySet<string>;
  original: Inspection;
  declaration?: { name: string; initializer: t.Expression };
};

type IndexedBinding = { name: string; end: number; scalar?: boolean; state?: UnitState };

function scalarState(state: UnitState): boolean {
  return typeof state.initial !== 'object';
}

function indexBindings(items: SourceItem[], issues: readonly DependencyIssue[]) {
  const bindings = new Map<string, IndexedBinding>();
  const occupied = new Set<string>();
  const unavailable = new Set(issues.flatMap(issue => issue.provides));
  for (const item of items) {
    if (item.kind !== 'script' || !item.body.length) continue;
    for (const name of unitNames(item.body).declared) occupied.add(name);
    for (const statement of item.body) {
      if (!t.isVariableDeclaration(statement, { kind: 'const' })) continue;
      for (const declaration of statement.declarations) {
        const end = declaration.end;
        if (end == null) continue;
        const state = readUnitState(declaration);
        if (state && !unavailable.has(state.name) && !unavailable.has(state.setter)) {
          bindings.set(state.name, { name: state.name, end, state, scalar: scalarState(state) });
        } else if (t.isIdentifier(declaration.id) && allowedName(declaration.id.name) &&
            !unavailable.has(declaration.id.name)) {
          const name = declaration.id.name;
          const { init } = declaration;
          const scalar = t.isStringLiteral(init) || t.isNumericLiteral(init) || t.isBooleanLiteral(init) ||
            t.isNullLiteral(init) || t.isUnaryExpression(init) || t.isBinaryExpression(init) || t.isTemplateLiteral(init);
          bindings.set(name, { name, end, scalar });
        }
      }
    }
  }
  for (const issue of issues) for (const name of issue.provides) occupied.add(name);
  return { bindings, occupied };
}

function environmentAt(index: ReturnType<typeof indexBindings>, start: number): UnitEnvironment {
  const names = new Set<string>();
  const states = new Map<string, UnitState>();
  const scalars = new Set<string>();
  for (const { name, end, state, scalar } of index.bindings.values()) {
    if (end > start) continue;
    names.add(name);
    if (state) states.set(name, state);
    if (scalar) scalars.add(name);
  }
  return { names, states, scalars };
}

function overlaps(left: Range, right: Range): boolean {
  return left.start < right.end && right.start < left.end;
}

function hasAffectedWrite(issue: DependencyIssue, issues: readonly DependencyIssue[]) {
  const affected = new Set(issue.provides);
  let size: number;
  do {
    size = affected.size;
    for (const dependent of issues) {
      if (dependent !== issue && !dependent.reads.some(name => affected.has(name))) continue;
      if (dependent.writesExistingData) return true;
      for (const name of dependent.provides) affected.add(name);
    }
  } while (size !== affected.size);
  return false;
}

function stateType({ initial }: UnitState): string {
  return Array.isArray(initial) ? 'array' : typeof initial;
}

function scopeFor(language: UnitScope['language'], original: Inspection, states: ReadonlyMap<string, UnitState>, canDeclare: boolean) {
  const components: string[] = [...original.components];
  if (language === 'jsx' && (original.unnamedRoot || original.reserved.nodes > 1) && !components.includes('Box')) components.push('Box');
  if (original.unnamedRoot && !components.includes('Text')) components.push('Text');
  const involvedStates = [...states.values()].filter(state =>
    original.mentioned.has(state.name) || original.mentioned.has(state.setter));
  if (involvedStates.length > 24) return;
  return {
    language, components, canDeclare,
    ...(language === 'jsx' && original.reserved.nodes > 1 && original.preserved.size > 0 &&
      { requiredLeaves: Object.fromEntries(original.preserved) }),
    states: involvedStates.map(state => ({ name: state.name, setter: state.setter, type: stateType(state) })),
  };
}

function setupPosition(item: Pick<SourceFault, 'blockStart'>, start: number): number | undefined {
  const at = item.blockStart;
  if (at !== undefined && Number.isInteger(at) && at >= 0 && at <= start) return at;
}

function protectedOptionFault({ node, diagnostic, attribute }: UnitFault): boolean {
  const { name } = node.openingElement;
  if (diagnostic.stage !== 'validate' || !t.isJSXIdentifier(name) || !Object.hasOwn(componentMetadata, name.name)) return false;
  const { control, jsxFields: fields } = componentMetadata[name.name as UINode['type']];
  return control?.event === 'onChange' && fields.value?.kind === 'string' && fields.options?.kind === 'option[]' &&
    (attribute === control.prop || attribute === 'options');
}

/** 已有精确目标和等待声明的范围优先。通用授权只从隔离根因重新建立。 */
export function findUnitTargets(
  items: SourceItem[], issues: readonly DependencyIssue[], faults: Iterable<UnitFault>, source: string,
  protocol: ModelProtocol, final: boolean, precise: readonly RepairTarget[], skipped: readonly RepairSkip[],
): RepairTarget[] {
  const candidates: UnitTarget[] = [];
  const index = indexBindings(items, issues);
  const occupied = new Set(index.occupied);
  const waiting = skipped.filter(entry => entry.reason === 'waiting');
  const scriptFaults = items.flatMap(item => item.kind === 'script' && item.fault ? [item.fault] : []);
  const recoverableDeclarations = new Map<SourceFault, NonNullable<ReturnType<typeof readUnitDeclaration>>['declarations'][0]>();
  const conflictingDeclarations = new Set<string>();
  for (const fault of scriptFaults) {
    if (fault.kind !== 'js') continue;
    const declaration = readUnitDeclaration(fault.content, true)?.declarations[0];
    if (!declaration) continue;
    recoverableDeclarations.set(fault, declaration);
    const { name } = declaration.id;
    if (occupied.has(name)) conflictingDeclarations.add(name);
    occupied.add(name);
  }

  function add(
    range: Range, body: string, language: UnitScope['language'], expression: t.Expression, problem: string,
    options: { declaration?: string; missing?: string[]; setupAt?: number; jsxOffset?: number; rawJsx?: boolean } = {},
  ) {
    if ([...precise, ...waiting].some(reserved => overlaps(reserved, range))) return;
    if (language === 'js' && t.isFunction(expression)) return;
    if (!unitText(body)) return;
    // 视图使用所有已闭合声明，独立 JS 初始化仍按源码顺序。两者都排除已被隔离的绑定。
    const env = environmentAt(index, language === 'jsx' ? Infinity : range.start);
    const original = inspectUnit(expression, { ...env, missing: new Set(options.missing) }, true);
    if (!original || original.reads.size > 16) return;
    const required = [...original.reads];
    const available = new Set(required);
    for (const name of env.names) {
      if (available.size >= 32) break;
      if (language === 'js' || original.mentioned.has(name)) available.add(name);
    }
    const states = new Map([...env.states].filter(([name, state]) =>
      available.has(name) || original.mentioned.has(state.setter)));
    const needsSetup = original.controls.some(control => control.setup);
    if ((needsSetup && options.setupAt === undefined) ||
        original.controls.some(control => !control.setup &&
          (control.event === 'onChange' ? !control.state || !control.writes.has(control.state) : !control.writes.size))) return;
    const scope = scopeFor(language, original, states, needsSetup);
    if (!scope || scope.components.length > 16) return;
    const { declaration, jsxOffset } = options;
    candidates.push({
      ...rangeAt(source, range.start, range.end), kind: 'unit', jsxOffset,
      ...(needsSetup && { setupAt: options.setupAt }),
      reserved: options.rawJsx ? { nodes: 0, events: 0 } : original.reserved,
      contract: {
        environment: { names: available, states, scalars: env.scalars }, occupied, original,
        declaration: declaration === undefined ? undefined : { name: declaration, initializer: expression },
      },
      input: {
        id: `unit-${range.start}-${range.end}`, kind: 'unit', source: body, available: [...available], required, scope,
        problem: problem.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 200),
      },
    });
  }

  for (const fault of faults) {
    const { node, diagnostic } = fault;
    const { start, end } = node;
    if (start == null || end == null || (!node.openingElement.selfClosing && !node.closingElement)) continue;
    // 单选标识的归属已有更精确的授权。失败或等待时不退到整棵子树。
    if (protectedOptionFault(fault)) continue;
    const host = items.find(item => item.kind === 'jsx' && item.node.start != null && item.node.end != null &&
      item.node.start <= start && end <= item.node.end);
    if (host?.kind !== 'jsx' || host.blockStart === undefined) continue;
    const body = decodeUnit(source, start, end, protocol);
    if (body && readUnitJsx(body)) add({ start, end }, body, 'jsx', node, diagnostic.message,
      { setupAt: setupPosition(host, start), jsxOffset: start });
  }
  for (const issue of issues) {
    if (issue.kind === 'blocked' || hasAffectedWrite(issue, issues)) continue;
    if (issue.kind === 'missing') {
      // 已登记的字段消歧和能力位置有自己的授权，不重写其外层计算。
      if (!final || !issue.initializer || issue.provides.length !== 1 || !issue.sites?.length ||
          issue.sites.some(site => site.role !== 'read' || site.deferred) ||
          issue.missing.some(name => !issue.sites!.some(site => site.name === name))) continue;
      const declaration = readUnitDeclaration(issue.source);
      if (declaration?.declarations[0].id.name !== issue.provides[0]) continue;
      add(issue, issue.source, 'js', declaration.declarations[0].init, '独立 const 计算读取了未声明名称。',
        { declaration: issue.provides[0], missing: issue.missing });
      continue;
    }
    const fault = scriptFaults.find(entry => entry.start === issue.start && entry.end === issue.end);
    if (!fault) continue;
    if (fault.kind === 'js') {
      const declaration = recoverableDeclarations.get(fault);
      if (declaration && !conflictingDeclarations.has(declaration.id.name)) {
        add(fault, fault.content, 'js', declaration.init, '已闭合代码块中的独立 const 有语法错误。',
          { declaration: declaration.id.name });
      }
    } else if (fault.blockStart !== undefined) {
      const expression = readUnitJsx(fault.content, true);
      if (expression) add(fault, fault.content, 'jsx', expression, '已闭合的独立 JSX 块有语法错误。',
        { setupAt: setupPosition(fault, fault.start), jsxOffset: fault.start, rawJsx: true });
    }
  }

  const result: UnitTarget[] = [];
  candidates.sort((left, right) => (left.end - left.start) - (right.end - right.start));
  for (const candidate of candidates) {
    if (!result.some(target => overlaps(target, candidate))) result.push(candidate);
  }
  // 只有允许插入声明的单元需要这次检查。新名字不可悄悄绑定其它语句或视图中的自由引用。
  // 这些名字只用于本地授权，不扩大修复模型看到的上下文。JS 重用已隔离依赖，JSX 由 Babel 处理局部作用域。
  if (result.some(target => target.setupAt !== undefined)) {
    for (const issue of issues) for (const name of issue.missing) occupied.add(name);
    const views = items.flatMap(item => item.kind === 'jsx' ? [t.expressionStatement(item.node)] : []);
    for (const name of unitNames(views).free) occupied.add(name);
  }
  return result.sort((left, right) => left.start - right.start);
}

function testScript(environment: UnitEnvironment): t.Statement[] {
  const readings = [...environment.names].filter(name => !environment.states.has(name));
  const constants = readings.map(name => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.nullLiteral())]));
  const states = [...environment.states.values()].map(({ name, setter, initial }) => t.variableDeclaration('const', [
    t.variableDeclarator(t.arrayPattern([t.identifier(name), t.identifier(setter)]),
      t.callExpression(t.identifier('useState'), [t.valueToNode(initial)])),
  ]));
  return [...constants, ...states];
}

function sameDeclarationShape(original: t.Expression, candidate: t.Expression): boolean {
  if (t.isFunction(candidate)) return false;
  if (t.isArrayExpression(original)) return t.isArrayExpression(candidate);
  if (!t.isObjectExpression(original)) return true;
  if (!t.isObjectExpression(candidate) || candidate.properties.length !== original.properties.length) return false;
  const seen = new Set<string>();
  return original.properties.every((property, index) => {
    const next = candidate.properties[index];
    if (!t.isObjectProperty(property) || !t.isObjectProperty(next)) return false;
    const key = staticKey(property);
    if (key === undefined || seen.has(key) || key !== staticKey(next)) return false;
    seen.add(key);
    return true;
  });
}

type UnitRepair = { record: RepairRecord; states: string[] };
export type UnitRepairReview = { repair: UnitRepair } | { feedback?: string };

export function reviewUnitRepair(
  target: UnitTarget, replacement: string, setup: string | null | undefined, protocol: ModelProtocol,
): UnitRepairReview {
  if (!unitText(replacement, maxUnitSourceLength)) return {};
  const { contract, input, start, end, line, column, setupAt } = target;
  const value = replacement.trim();
  const environment = {
    names: new Set(contract.environment.names), states: new Map(contract.environment.states),
    scalars: new Set(contract.environment.scalars),
  };
  const added = new Set<string>();
  let insert: RepairRecord['setup'];
  if (setup != null) {
    if (setupAt === undefined || !unitText(setup, maxUnitSetupLength)) return {};
    const declarations = readUnitSetup(setup);
    if (!declarations) return { feedback: '状态区只允许独立的 const [状态, setter] = useState(字面量) 声明。' };
    const newBindings = new Set<string>();
    for (const state of declarations.states) {
      for (const name of [state.name, state.setter]) {
        if (contract.occupied.has(name) || newBindings.has(name)) return {};
        newBindings.add(name);
      }
      added.add(state.name);
      environment.names.add(state.name);
      environment.states.set(state.name, state);
      if (scalarState(state)) environment.scalars.add(state.name);
    }
    insert = { at: setupAt, text: setup.trim() };
  }

  let candidate: SourceItem;
  let expression: t.Expression;
  if (input.scope?.language === 'js') {
    const declaration = readUnitDeclaration(value);
    if (!declaration) return { feedback: '替换必须是完整的独立 const 声明。' };
    expression = declaration.declarations[0].init;
    if (!contract.declaration || declaration.declarations[0].id.name !== contract.declaration.name || insert ||
        !sameDeclarationShape(contract.declaration.initializer, expression)) return {};
    candidate = { kind: 'script', body: [declaration], line: 1 };
  } else {
    const node = readUnitJsx(value);
    if (!node) return { feedback: '替换必须是一个完整、独立的 JSX 元素。' };
    expression = node;
    candidate = { kind: 'jsx', node, line: 1 };
  }
  const inspected = inspectUnit(expression, environment, false);
  const { scope } = input;
  if (!inspected || !scope || [...inspected.components].some(type => !scope.components.includes(type)) ||
      !preservesUnit(contract.original, inspected, added)) return {};
  try {
    compileItems([{ kind: 'script', body: testScript(environment), line: 1 }, candidate], 'unit-review');
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { feedback: '候选未满足组件属性、结构或状态契约。只调整目标内的代码。' };
  }
  const leading = /^\s*/u.exec(input.source)![0];
  const trailing = /\s*$/u.exec(input.source)![0];
  const terminator = input.scope?.language === 'js' && !value.endsWith(';') ? ';' : '';
  const text = `${leading}${value}${terminator}${trailing}`;
  return {
    repair: {
      record: {
        method: 'model', code: input.scope?.language === 'js' ? 'model.js' : 'model.jsx', start, end, line, column,
        replacement: protocol === 'json' ? JSON.stringify(text).slice(1, -1) : text,
        ...(insert && { setup: insert }),
      },
      states: [...added],
    },
  };
}

export function makeUnitRepair(
  target: UnitTarget, replacement: string, setup: string | null | undefined, protocol: ModelProtocol,
): UnitRepair | undefined {
  const result = reviewUnitRepair(target, replacement, setup, protocol);
  if ('repair' in result) return result.repair;
}
