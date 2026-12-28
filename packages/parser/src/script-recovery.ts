import type { ParseError } from '@babel/parser';
import type { Node, Statement } from '@babel/types';
import { SourceError } from './source-error';

const maxTemplateProbeUnits = 64 * 1024;

function lastDataValue(initializer: Node | null | undefined) {
  let node = initializer;
  while (node?.type === 'ArrayExpression' || node?.type === 'ObjectExpression') {
    if (node.type === 'ArrayExpression') {
      node = node.elements.at(-1);
    } else {
      const property = node.properties.at(-1);
      node = property?.type === 'ObjectProperty' && !property.computed ? property.value : undefined;
    }
  }
  return node;
}

export function repairTemplateDelimiter(
  source: string,
  start: number,
  error: unknown,
  parseStrict: (source: string) => Statement[],
) {
  if (!(error instanceof SyntaxError) || source.length > maxTemplateProbeUnits) return;
  const failure = error as ParseError;
  if (failure.code !== 'BABEL_PARSER_SYNTAX_ERROR' || failure.reasonCode !== 'UnterminatedTemplate') return;

  // 只探测一个末尾引号。引号之后只允许结构闭合符、空白和结尾分号。
  const match = /['"][\s)\]}]*$/u.exec(source.trimEnd().replace(/;$/u, ''));
  if (!match || match.index < failure.pos) return;
  const offset = start + match.index;

  let body: Statement[];
  try {
    body = parseStrict(source.slice(0, match.index) + '`' + source.slice(match.index + 1));
  } catch (candidateError) {
    if (candidateError instanceof SyntaxError || candidateError instanceof RangeError || candidateError instanceof SourceError) return;
    throw candidateError;
  }
  const statement = body.at(-1);
  if (statement?.type !== 'VariableDeclaration' || statement.kind !== 'const') return;
  const declaration = statement.declarations.at(-1);
  if (declaration?.id.type !== 'Identifier') return;
  const template = lastDataValue(declaration.init);
  if (template?.type !== 'TemplateLiteral' || !template.expressions.length || template.end !== offset + 1) return;

  // Babel 报错偏移相对脚本，AST 范围则包含解析时传入的 startIndex。
  const tail = template.quasis.at(-1);
  if (!tail?.tail || !tail.loc || tail.start !== start + failure.pos || tail.end !== offset || /['"]/u.test(tail.value.raw)) return;
  const { line, column } = tail.loc.end;
  return { body, repairPosition: { index: offset, line, column } };
}
