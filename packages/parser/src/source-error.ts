export const sourceProtocolMessages = {
  'protocol.cfg-opening': 'CFG 内容块必须以 @@md、@@js 或 @@jsx 开始，标记后需要换行',
  'protocol.cfg-closing': 'CFG 内容块需要以换行、@@end 和换行结束',
  'protocol.cfg-empty': 'CFG 输出至少需要一个内容块',
  'protocol.json-root': 'JSON 输出必须是只含 blocks 数组的对象',
  'protocol.json-block': 'JSON 内容块必须只含一个 md、js 或 jsx 字符串字段',
  'protocol.json-string': 'JSON 字符串没有正确闭合或含无效转义',
  'protocol.json-block-list': 'JSON blocks 数组需要非空的内容块，块之间用逗号分隔',
  'protocol.json-trailing-content': 'JSON 对象后不允许附加内容',
  'protocol.empty-body': '内容块正文不能为空',
} as const;

export type SourceProtocolCode = keyof typeof sourceProtocolMessages;
export type SourceDiagnosticCode = SourceProtocolCode |
  'parse.unclosed-fence' | 'parse.jsx-newline' | 'parse.jsx-unclosed' | 'parse.syntax-limit';

export class SourceError extends Error {
  override readonly name: string = 'SourceError';

  constructor(readonly line: number, message: string, readonly column?: number, readonly offset?: number,
    readonly code?: SourceDiagnosticCode) {
    super(message);
  }
}

export class SourceProtocolError extends SourceError {
  override readonly name = 'SourceProtocolError';

  constructor(line: number, code: SourceProtocolCode, column?: number, offset?: number) {
    super(line, sourceProtocolMessages[code], column, offset, code);
  }
}
