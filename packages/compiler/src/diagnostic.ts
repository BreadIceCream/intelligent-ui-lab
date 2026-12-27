import type { JSXElement } from '@babel/types';

export type CompileDiagnostic = {
  stage: 'input' | 'protocol' | 'parse' | 'compile' | 'validate';
  line: number;
  column?: number;
  message: string;
};

export class CompileError extends Error implements CompileDiagnostic {
  // 仅编译器内部使用该节点恢复，绝不将 AST 序列化到诊断消息。
  element?: JSXElement;
  viewOffset?: number;

  constructor(readonly stage: CompileDiagnostic['stage'], readonly line: number, message: string, readonly column?: number) {
    super(message);
    this.name = 'CompileError';
  }
}

export class CompileLimitError extends CompileError {}
