import type { Node } from '@babel/types';
import { CompileError } from './diagnostic';

export function fail(node: Node, message: string, ErrorType = CompileError): never {
  const location = node.loc?.start;
  throw new ErrorType('compile', location?.line ?? 1, message, location && location.column + 1);
}
