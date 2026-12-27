export class SourceError extends Error {
  override readonly name: string = 'SourceError';

  constructor(readonly line: number, message: string, readonly column?: number, readonly offset?: number) {
    super(message);
  }
}

export class SourceProtocolError extends SourceError {
  override readonly name = 'SourceProtocolError';
}
