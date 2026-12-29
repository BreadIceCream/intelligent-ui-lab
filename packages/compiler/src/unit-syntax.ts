import { parse, parseExpression, type ParseError } from '@babel/parser';
import * as t from '@babel/types';
import {
  isReservedStateName, isStateValue, maxUnitSetupLength, maxUnitSourceLength,
  type ModelProtocol, type RepairRecord, type StateValue,
} from '@iui/protocol';
import { CompileError } from './diagnostic';
import { stateLiteral } from './expression-rules';
import { deniedNativeReferences, nativeGlobals } from './native-policy';

export type UnitState = { name: string; setter: string; initial: StateValue };

export function rangeAt(source: string, start: number, end: number): Pick<RepairRecord, 'start' | 'end' | 'line' | 'column'> {
  let line = 1;
  let lineStart = 0;
  for (const match of source.slice(0, start).matchAll(/\r\n|[\r\n\u2028\u2029]/gu)) {
    line++;
    lineStart = match.index + match[0].length;
  }
  return { start, end, line, column: start - lineStart + 1 };
}

export function decodeUnit(source: string, start: number, end: number, protocol: ModelProtocol): string | undefined {
  if (start < 0 || end <= start || end > source.length || end - start > maxUnitSourceLength * 6) return;
  const fragment = source.slice(start, end);
  try {
    return protocol === 'json' ? JSON.parse(`"${fragment}"`) as string : fragment;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

export function unitText(text: string, max = maxUnitSourceLength): boolean {
  return text.length <= max && !!text.trim() &&
    !/[\u0000\p{Cf}\uD800-\uDFFF]/u.test(text) &&
    !/^[ \t]*(?:\x60{3,}|~{3,}|@@(?:md|js|jsx|end)\b)/mu.test(text);
}

function parseJs(text: string, recover: boolean) {
  const { program, comments } = parse(text, { sourceType: 'module', errorRecovery: recover });
  if (!program.interpreter && !program.directives.length && !comments?.length) return program.body;
}

type UnitDeclaration = t.VariableDeclaration & {
  declarations: [t.VariableDeclarator & { id: t.Identifier; init: t.Expression }];
};

function singleConst(body: readonly t.Statement[] | undefined): UnitDeclaration | undefined {
  const statement = body?.[0];
  if (body?.length !== 1 || !t.isVariableDeclaration(statement, { kind: 'const' }) ||
      statement.declarations.length !== 1) return;
  const [{ id, init }] = statement.declarations;
  if (t.isIdentifier(id) && allowedName(id.name) && t.isExpression(init)) return statement as UnitDeclaration;
}

function jsx(text: string, recover: boolean) {
  if (!text.startsWith('<')) return;
  const root = parseExpression(text, { plugins: ['jsx'], errorRecovery: recover });
  const parsed = root as t.Expression & { comments?: unknown[] };
  if (t.isJSXElement(root) && root.start === 0 && root.end === text.length && !parsed.comments?.length &&
      (root.openingElement.selfClosing || root.closingElement)) return root;
}

function readBoundedUnit<T>(text: string, read: (text: string, recover: boolean) => T | undefined, recover: boolean) {
  if (!unitText(text)) return;
  const value = text.trim();
  try {
    return read(value, recover);
  } catch (error) {
    if (error instanceof RangeError) return;
    if (!(error instanceof SyntaxError)) throw error;
    const point = (error as ParseError).pos;
    // 仅在完整块内试探一个缺失值。保留原有标记、所有绑定和语句边界。
    if (!recover || point == null || !/^(?:[;,)\]}]|$)/u.test(value.slice(point).trimStart())) return;
    try {
      return read(value.slice(0, point) + ' 0 ' + value.slice(point), false);
    } catch (probeError) {
      if (!(probeError instanceof SyntaxError || probeError instanceof RangeError)) throw probeError;
    }
  }
}

export function readUnitDeclaration(text: string, recover = false) {
  return readBoundedUnit(text, (value, tolerant) => singleConst(parseJs(value, tolerant)), recover);
}

export function readUnitJsx(text: string, recover = false) {
  return readBoundedUnit(text, jsx, recover);
}

export function allowedName(name: string): boolean {
  return name.length <= 64 && !isReservedStateName(name) && !name.startsWith('$iui') &&
    !deniedNativeReferences.has(name) && !nativeGlobals.has(name);
}

export function readUnitState(declaration: t.VariableDeclarator): UnitState | undefined {
  const { id, init } = declaration;
  if (!t.isArrayPattern(id) || id.elements.length !== 2 || !t.isCallExpression(init) ||
      !t.isIdentifier(init.callee, { name: 'useState' }) || init.arguments.length !== 1) return;
  const [state, setter] = id.elements;
  if (!t.isIdentifier(state) || !t.isIdentifier(setter) || state.name === setter.name ||
      !allowedName(state.name) || !allowedName(setter.name)) return;
  try {
    const initial = stateLiteral(init.arguments[0], init);
    if (isStateValue(initial)) return { name: state.name, setter: setter.name, initial };
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
  }
}

export function readUnitSetup(text: string) {
  if (!unitText(text, maxUnitSetupLength)) return;
  try {
    const body = parseJs(text, false);
    if (!body?.length || body.length > 24) return;
    const states: UnitState[] = [];
    for (const statement of body) {
      if (!t.isVariableDeclaration(statement, { kind: 'const' }) || statement.declarations.length !== 1) return;
      const state = readUnitState(statement.declarations[0]);
      if (!state) return;
      states.push(state);
    }
    return { body, states };
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error;
  }
}
