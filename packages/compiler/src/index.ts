import { isDeepStrictEqual } from 'node:util';
import type { ProgramSnapshot } from '@iui/protocol';
import { CompileError, type CompileDiagnostic } from './diagnostic';
import { checkSourceSize, compileItems, parse } from './program';

export { CompileError, type CompileDiagnostic } from './diagnostic';

export function compileSource(source: string, answerId: string): ProgramSnapshot {
  checkSourceSize(source);
  return compileItems(parse(source, true), answerId, true);
}

export type CompileResult = { snapshot?: ProgramSnapshot; diagnostic?: CompileDiagnostic };

export class SourceCompiler {
  #source = '';
  #version = 0;
  #lastPublished?: ProgramSnapshot;

  constructor(private readonly answerId: string) {}

  get source(): string {
    return this.#source;
  }

  append(text: string): CompileResult {
    if (text === '') return {};
    return this.replace(this.#source + text);
  }

  finish(): CompileResult {
    return this.replace(this.#source, true);
  }

  replace(fullText: string, final = false): CompileResult {
    try {
      checkSourceSize(fullText);
      this.#source = fullText;
      const items = parse(fullText, final);
      if (!final && items.length === 0 && this.#version === 0) return {};

      const program = compileItems(items, this.answerId, final);
      if (isDeepStrictEqual(program, this.#lastPublished)) return {};

      this.#lastPublished = structuredClone(program);
      return { snapshot: { ...program, version: ++this.#version } };
    } catch (error) {
      if (error instanceof CompileError) {
        return { diagnostic: { stage: error.stage, line: error.line, message: error.message } };
      }
      throw error;
    }
  }
}
