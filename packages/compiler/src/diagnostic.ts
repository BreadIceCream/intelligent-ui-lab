import type { JSXElement } from '@babel/types';
import type { SourceDiagnosticCode } from '@iui/parser';
import type { ValidationDiagnosticReason } from '@iui/protocol';

export type CompileDiagnosticReason = ValidationDiagnosticReason
  | { code: 'compile.unsupported-property' | 'compile.dynamic-property'; property?: string }
  | { code: SourceDiagnosticCode | 'protocol.missing' | 'parse.isolated' |
      'compile.math-random' | 'compile.readonly-binding' | 'compile.internal-variable' | 'compile.forbidden-syntax' |
      'compile.synchronous-only' | 'compile.accessor' | 'compile.isolated-reference' | 'compile.script-recovery-limit' |
      'compile.suspended-reference' | 'compile.unsafe-isolation' | 'compile.masked-fence' | 'compile.reserved-field' |
      'compile.duplicate-declaration' | 'compile.array-hole' | 'compile.view-recovery-limit' | 'compile.unknown-component' |
      'compile.duplicate-property' | 'compile.empty-property' | 'compile.missing-property-value' | 'compile.event-binding' |
      'compile.missing-state-binding' | 'compile.unresolved-reference' | 'compile.complexity-limit' };

export type CompileDiagnostic = {
  stage: 'input' | 'protocol' | 'parse' | 'compile' | 'validate';
  line: number;
  column?: number;
  message: string;
  reason?: CompileDiagnosticReason;
};

export class CompileError extends Error implements CompileDiagnostic {
  // 仅编译器内部使用该节点恢复，绝不将 AST 序列化到诊断消息。
  element?: JSXElement;
  viewOffset?: number;
  viewSite?: { node: JSXElement; locals: ReadonlySet<string> };
  /** 内部校验路径对应的字段，授权判断不依赖对用户展示的诊断措辞。 */
  attribute?: string;

  constructor(readonly stage: CompileDiagnostic['stage'], readonly line: number, message: string, readonly column?: number,
    readonly reason?: CompileDiagnosticReason) {
    super(message);
    this.name = 'CompileError';
  }
}

export class CompileLimitError extends CompileError {}

/** 后续脚本中的声明与已发布前缀冲突。位置来自已完成权限审计的 Babel 绑定。 */
export class DeclarationConflictError extends CompileError {
  constructor(readonly start: number, readonly end: number, line: number, column: number) {
    super('compile', line, '同一作用域不能重复声明变量', column, { code: 'compile.duplicate-declaration' });
  }
}

/** 仅供编译器关联声明与受阻视图。公开诊断只提供位置和固定消息。 */
export class UnresolvedReferenceError extends CompileError {
  constructor(readonly reference: string, line: number, column?: number) {
    super('compile', line, '该引用必须是已声明的值或允许的原生能力', column, { code: 'compile.unresolved-reference' });
  }
}
