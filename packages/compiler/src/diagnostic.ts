export type CompileDiagnostic = {
  stage: 'input' | 'parse' | 'compile' | 'validate';
  line: number;
  message: string;
};

export class CompileError extends Error implements CompileDiagnostic {
  constructor(readonly stage: CompileDiagnostic['stage'], readonly line: number, message: string) {
    super(message);
    this.name = 'CompileError';
  }
}
