import * as t from '@babel/types';

type LocalEvaluation = 'read' | 'missing' | 'unknown';

// 只证明本地读取和新建普通数据。遇到执行、隐式转换、成员访问或展开时保留未知。
// 必然失败的读取只用于证明其后的操作尚未发生，不检查函数体，不推断调用效果。
export function localEvaluation(node: t.Node, missing: ReadonlySet<t.Identifier>, intrinsic: (name: string) => boolean,
  scalar: (site: t.Identifier) => boolean): LocalEvaluation {
  const primitive = (value: t.Node) => primitiveLiteral(value) || (t.isIdentifier(value) && scalar(value));
  function sequence(nodes: readonly (t.Node | null | undefined)[]) {
    for (const part of nodes) {
      if (!part) continue;
      const result = localEvaluation(part, missing, intrinsic, scalar);
      if (result !== 'read') return result;
    }
    return 'read';
  }

  if (t.isFunctionDeclaration(node) || t.isFunctionExpression(node) || t.isArrowFunctionExpression(node) ||
      primitiveLiteral(node) || t.isRegExpLiteral(node) || t.isEmptyStatement(node)) return 'read';
  if (t.isIdentifier(node)) return missing.has(node) ? 'missing' : 'read';
  if (t.isVariableDeclarator(node)) {
    const result = sequence([node.init]);
    return t.isIdentifier(node.id) || result === 'missing' ? result : 'unknown';
  }
  if (t.isArrayExpression(node)) return sequence(node.elements);
  if (t.isObjectExpression(node)) return sequence(node.properties);
  if (t.isObjectProperty(node) && !node.computed) return sequence([node.value]);
  if (t.isObjectMethod(node) && !node.computed) return 'read';
  if (t.isSequenceExpression(node)) return sequence(node.expressions);
  if (t.isBinaryExpression(node)) {
    const result = sequence([node.left, node.right]);
    if (result !== 'read' || node.operator === '===' || node.operator === '!==' ||
        (primitive(node.left) && primitive(node.right))) return result;
  }
  if (t.isUnaryExpression(node) && node.operator !== 'delete') {
    const result = sequence([node.argument]);
    if (node.operator === 'typeof' && t.isIdentifier(node.argument)) return 'read';
    if (result !== 'read' || node.operator === '!' || node.operator === 'void' || node.operator === 'typeof' ||
        primitiveLiteral(node.argument)) return result;
  }
  if (t.isLogicalExpression(node) || t.isConditionalExpression(node)) {
    const test = sequence([t.isLogicalExpression(node) ? node.left : node.test]);
    if (test !== 'read') return test;
    const branches = t.isLogicalExpression(node) ? [node.right] : [node.consequent, node.alternate];
    const results = branches.map(branch => localEvaluation(branch, missing, intrinsic, scalar));
    if (results.every(result => result === 'missing') && t.isConditionalExpression(node)) return 'missing';
    if (results.every(result => result !== 'unknown')) return 'read';
  }
  if (t.isCallExpression(node) || t.isNewExpression(node)) {
    const result = sequence([node.callee, ...node.arguments]);
    if (result === 'missing') return result;
  }
  if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.object) && intrinsic(node.object.name)) {
    // QuickJS 冻结原生全局和原型。读取静态成员不会调用用户定义的访问器。
    return 'read';
  }
  return 'unknown';
}

export function primitiveLiteral(node: t.Node | null | undefined): boolean {
  return t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) ||
    t.isNullLiteral(node) || t.isBigIntLiteral(node);
}
