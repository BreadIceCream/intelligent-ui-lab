import type { Scalar } from '@iui/protocol';
import { CompileError } from './diagnostic';

type ScalarKind = 'number' | 'string' | 'boolean';
type Expression = { code: string; kind: ScalarKind };
type Operator = { precedence: number; operand: ScalarKind | 'same'; result: ScalarKind };

const operators = new Map<string, Operator>();
for (const [symbols, precedence, operand, result] of [
  [['||'], 1, 'boolean', 'boolean'],
  [['&&'], 2, 'boolean', 'boolean'],
  [['===', '!=='], 3, 'same', 'boolean'],
  [['<', '<=', '>', '>='], 4, 'number', 'boolean'],
  [['+', '-'], 5, 'number', 'number'],
  [['*', '/', '%'], 6, 'number', 'number'],
] as const) {
  for (const symbol of symbols) operators.set(symbol, { precedence, operand, result });
}

export function compileExpression(
  source: string, line: number, states: ReadonlyMap<string, Scalar>,
): Expression {
  const fail = (message: string): never => { throw new CompileError('compile', line, message); };
  const input = source.trim();
  const tokenPattern = /\s*([A-Za-z_][A-Za-z0-9_]*|(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|"(?:[^"\\]|\\.)*"|===|!==|[<>]=|&&|\|\||\+\+|--|[!+*\/%()?:.<>-])/uy;
  let position = 0;
  let tokens = 0;

  function scan(): string {
    if (position === input.length) return '';
    if (++tokens > 256) fail('派生表达式最多允许 256 个记号');
    tokenPattern.lastIndex = position;
    const match = tokenPattern.exec(input) ?? fail('派生表达式包含不支持的语法');
    position = tokenPattern.lastIndex;
    return match[1];
  }

  let token = scan();
  function take(): string {
    const previous = token;
    token = scan();
    return previous;
  }

  function expect(symbol: string): void {
    if (take() !== symbol) fail(`派生表达式缺少 ${symbol}`);
  }

  function readAtom(depth: number): Expression {
    if (depth > 64) fail('派生表达式最多允许 64 层嵌套');
    const atom = take();
    switch (atom) {
      case '(': {
        const value = readExpression(0, depth + 1);
        expect(')');
        return value;
      }
      case '!':
      case '-':
      case '+': {
        const value = readAtom(depth + 1);
        const kind = atom === '!' ? 'boolean' : 'number';
        if (value.kind !== kind) fail(`运算符 ${atom} 的操作数类型不兼容`);
        return { code: `(${atom} ${value.code})`, kind };
      }
      case 'true':
      case 'false':
        return { code: atom, kind: 'boolean' };
      case 'state': {
        expect('.');
        const name = take();
        const value = states.get(name) ?? fail(`引用的状态未声明 ${name}`);
        return { code: `state[${JSON.stringify(name)}]`, kind: typeof value as ScalarKind };
      }
    }

    if (/^[0-9]/u.test(atom)) {
      const value = Number(atom);
      if (!Number.isFinite(value)) fail('派生表达式中的数值必须有限');
      return { code: String(value), kind: 'number' };
    }
    if (atom.startsWith('"')) {
      let value: string;
      try {
        value = JSON.parse(atom);
      } catch {
        return fail('派生表达式中的字符串必须是 JSON 字符串');
      }
      return { code: JSON.stringify(value), kind: 'string' };
    }
    return fail('派生表达式只接受字面量、状态读取或受支持的运算');
  }

  function readExpression(minPrecedence: number, depth: number): Expression {
    let left = readAtom(depth);
    while (true) {
      const operator = operators.get(token);
      if (operator === undefined || operator.precedence < minPrecedence) break;
      const symbol = take();
      const right = readExpression(operator.precedence + 1, depth + 1);
      const operand = operator.operand === 'same' ? left.kind : operator.operand;
      if (left.kind !== operand || right.kind !== operand) fail(`运算符 ${symbol} 的操作数类型不兼容`);
      left = { code: `(${left.code} ${symbol} ${right.code})`, kind: operator.result };
    }
    if (minPrecedence === 0 && token === '?') {
      take();
      if (left.kind !== 'boolean') fail('条件表达式的条件必须是布尔值');
      const whenTrue = readExpression(0, depth + 1);
      expect(':');
      const whenFalse = readExpression(0, depth + 1);
      if (whenTrue.kind !== whenFalse.kind) fail('条件表达式的两个分支必须是同一种类型');
      return { code: `(${left.code} ? ${whenTrue.code} : ${whenFalse.code})`, kind: whenTrue.kind };
    }
    return left;
  }

  const result = readExpression(0, 1);
  if (token !== '') fail('派生表达式包含额外内容');
  return result;
}
