import { expect, it } from 'vitest';
import { safeDiagnosticMessage, SourceCompiler, type CompileDiagnostic } from './index';

it.each([
  ['@@secret\n', 'protocol.cfg-opening', 'CFG 内容块必须以 @@md、@@js 或 @@jsx 开始，标记后需要换行。'],
  ['@@jsx\n<PrivateOpening></PrivateClosing>\n@@end\n', 'parse.jsx-unclosed', 'JSX 标签未正确闭合。'],
  ['@@jsx\n<PrivateType />\n@@end\n', 'compile.unknown-component', '组件名称未注册。'],
  ['@@jsx\n<Progress label="进度" value={101} />\n@@end\n', 'validate.percent-range', '当前值必须在 0 到 100 之间。'],
])('keeps the source category and public hint when internal wording changes (%#)', (source, code, expected) => {
  const compiler = new SourceCompiler('answer', { protocol: 'cfg' });
  const { diagnostic } = compiler.replace(source, true);
  expect(diagnostic?.reason?.code).toBe(code);
  expect(safeDiagnosticMessage(diagnostic!)).toBe(expected);
  const rephrased = { ...diagnostic!, reason: diagnostic!.reason, message: '重新措辞，包含私密源码 sk-secret' };
  expect(safeDiagnosticMessage(rephrased)).toBe(expected);
});

it('uses the stage fallback for unclassified text that resembles a known diagnostic', () => {
  const diagnostic: CompileDiagnostic = { stage: 'compile', line: 7, message: '未知组件 PrivateType' };
  expect(safeDiagnosticMessage(diagnostic)).toBe('组件内容或计算表达式不符合编译规则。');
  expect(safeDiagnosticMessage({ ...diagnostic, stage: 'protocol' })).toBe('模型输出不符合所选协议。');
});

it('uses catalog entries for public attributes and enum choices', () => {
  expect(safeDiagnosticMessage({ stage: 'compile', reason: { code: 'compile.unsupported-property', property: 'title' } }))
    .toBe('当前组件不支持 title 属性。');
  expect(safeDiagnosticMessage({ stage: 'compile', reason: { code: 'compile.unsupported-property', property: 'privateOption' } }))
    .toBe('组件使用了不受支持的属性。');
  expect(safeDiagnosticMessage({ stage: 'validate', reason: { code: 'validate.enum', choices: ['privateChoice'] } }))
    .toBe('组件属性值或程序绑定不符合约束。');
});
