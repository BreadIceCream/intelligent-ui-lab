import { sourceProtocolMessages } from '@iui/parser';
import { componentMetadata } from '@iui/protocol';
import type { CompileDiagnostic, CompileDiagnosticReason } from './diagnostic';

const componentFields = Object.values(componentMetadata).flatMap(component => Object.entries(component.fields));
const propertyNames = new Set(componentFields.map(([name]) => name));
const enumChoices = componentFields.flatMap(([, field]) => field.values ? [field.values] : []);

const fallbackMessages: Record<CompileDiagnostic['stage'], string> = {
  input: '原文超过 64 KiB 的 UTF-8 大小上限',
  protocol: '模型输出不符合所选协议',
  parse: 'JavaScript 或 JSX 语法无效',
  compile: '组件内容或计算表达式不符合编译规则',
  validate: '组件属性值或程序绑定不符合约束',
};

type FormattedReason = Extract<CompileDiagnosticReason, { property?: string } | { choices: unknown }>['code'];
const fixedMessages: Record<Exclude<CompileDiagnosticReason['code'], FormattedReason>, string> = {
  ...sourceProtocolMessages,
  'protocol.missing': '需要明确指定 cfg、legacy 或 json 协议',
  'parse.isolated': '完整代码块语法无效，已隔离',
  'parse.unclosed-fence': '执行块缺少结束围栏',
  'parse.jsx-newline': 'JSX 组件结束后需要换行',
  'parse.jsx-unclosed': 'JSX 标签未正确闭合',
  'parse.syntax-limit': '语法超出嵌套或扫描上限',
  'compile.math-random': '禁止使用 Math.random',
  'compile.readonly-binding': '不能改写外部或只读绑定',
  'compile.internal-variable': '不能访问保留的内部变量',
  'compile.forbidden-syntax': '不允许模块、宿主或动态界面语法',
  'compile.synchronous-only': '只允许同步计算',
  'compile.accessor': '禁止声明访问器',
  'compile.isolated-reference': '计算引用了未声明的值，已隔离',
  'compile.script-recovery-limit': '局部脚本错误超过恢复上限',
  'compile.suspended-reference': '计算引用了未声明的值，已暂停发布相关内容',
  'compile.unsafe-isolation': '无法安全隔离可能改写其他计算的代码',
  'compile.masked-fence': '普通代码围栏内的 js live 不会执行，请检查围栏配对',
  'compile.reserved-field': '禁止读取或声明保留字段',
  'compile.duplicate-declaration': '同一作用域不能重复声明变量',
  'compile.array-hole': '数组不能含空项',
  'compile.view-recovery-limit': '局部组件错误超过恢复上限',
  'compile.unknown-component': '组件名称未注册',
  'compile.duplicate-property': '同一组件的属性不能重复',
  'compile.empty-property': '属性表达式不能为空',
  'compile.missing-property-value': '该属性需要显式赋值',
  'compile.event-binding': '控件的事件绑定不符合要求',
  'compile.missing-state-binding': '控件属性必须绑定已声明状态或派生输出',
  'compile.unresolved-reference': '表达式引用了未声明的值',
  'compile.complexity-limit': '模板或计算超出编译上限',
  'validate.string': '必须是字符串',
  'validate.nonempty-string': '必须是非空字符串',
  'validate.boolean': '必须是布尔值',
  'validate.finite-number': '必须是有限数值',
  'validate.safe-integer': '必须是安全整数',
  'validate.array': '必须是普通数组',
  'validate.nonnegative-number': '必须是非负数值',
  'validate.nonempty-array': '数组至少要有一项',
  'validate.series-length': '数值的数量必须与数据标签一致',
  'validate.table-row-length': '每行的单元格数量必须与列标题数量一致',
  'validate.tab-panel-count': '面板数必须与选项数一致',
  'validate.bound-order': '最小值必须小于最大值',
  'validate.percent-range': '当前值必须在 0 到 100 之间',
  'validate.value-range': '当前值超出属性声明的范围',
  'validate.choice-value': '当前值必须与一个选项匹配',
  'validate.positive-step': '步长必须大于 0',
  'validate.date': '必须是 0001–9999 年内格式为 YYYY-MM-DD 的有效公历日期',
  'validate.date-range': '当前日期超出属性声明的范围',
  'validate.program-limit': fallbackMessages.validate,
};

/** 公开提示只由来源类别和已登记的组件契约生成。 */
export function safeDiagnosticMessage({ stage, reason }: Pick<CompileDiagnostic, 'stage' | 'reason'>): string {
  if (!reason) return `${fallbackMessages[stage]}。`;
  switch (reason.code) {
    case 'compile.unsupported-property':
      return reason.property && propertyNames.has(reason.property)
        ? `当前组件不支持 ${reason.property} 属性。` : '组件使用了不受支持的属性。';
    case 'compile.dynamic-property':
      return reason.property && propertyNames.has(reason.property)
        ? `${reason.property} 属性不支持动态绑定。` : '此属性不支持动态绑定。';
    case 'validate.enum': {
      const values = enumChoices.find(choices => choices.length === reason.choices.length &&
        choices.every((choice, index) => choice === reason.choices[index]));
      return values ? `必须是 ${values.join(' 或 ')} 中的一项。` : `${fallbackMessages[stage]}。`;
    }
    default:
      return `${fixedMessages[reason.code]}。`;
  }
}
