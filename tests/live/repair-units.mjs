// 固定合成夹具。真实模式只转发经过逐字段检查的局部修复请求。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertBatchName, batchFile, writeBatch } from './batch-paths.mjs';
import { EvaluationFailure, transportCode } from './evidence.mjs';
import { createProgramApplier } from './program-frames.mjs';

const protocols = { A: 'legacy', B: 'json', C: 'cfg' };
const defaultCases = ['TOOLTIP', 'OWNER', 'STEPPER'];
const tail = '合成后文与局部组件独立。';
const activeNote = '合成等待备注🧪';
const mockUsage = { input_tokens: 110, output_tokens: 36, total_tokens: 146 };
const suspicious = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|-----BEGIN [A-Z ]*PRIVATE KEY-----|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu;
const computerPath = /(?:^|[\s"'`=])(?:[A-Za-z]:[\\/]|\/(?:Users|home)\/)[^\s"'<>]+/u;
const usage = '用法：node tests/live/repair-units.mjs --offline|--live <独立批次名> [TOOLTIP OWNER STEPPER TOOLTIP_UNLABELED CHECKBOX PACKING SCALE SWITCH_INVERSE SELECT_DERIVED SIZE_MODE]';

function check(condition, message) {
  if (!condition) throw new EvaluationFailure(message);
}

function redactor(apiKey) {
  return (key, value) => typeof value === 'string' && (value.includes(apiKey) || suspicious.test(value) ||
      (!['trace', 'report'].includes(key) && computerPath.test(value))) ? '[脱敏]' : value;
}

const tooltipBase = {
  declarations: 'const [slots, setSlots] = useState(2);',
  prior: ['<Slider label="报名场次" min={1} max={8} value={slots} onChange={setSlots} />'],
  originalError: /子内容/u,
  components: ['Tooltip', 'Icon'], states: [],
  before: [['Slider', '报名场次', 'change', 3]], during: [['Slider', '报名场次', 'change', 5]],
};

const projectionNote = {
  declaration: 'const [note, setNote] = useState("合成初始备注🧪");',
  view: '<Textarea label="巡查备注" value={note} onChange={setNote} />',
  before: ['Textarea', '巡查备注', 'input', '合成预先备注'],
  during: ['Textarea', '巡查备注', 'input', activeNote],
};

const fixtures = {
  TOOLTIP: {
    ...tooltipBase,
    requiredLeaves: { Tooltip: 1, Icon: 1 },
    question: '做一个报名页。报名场次用独立滑块调整。用信息图标和名称为“报名说明”的提示，告诉读者仅登记当天到场人员。',
    unit: '<Tooltip label="报名说明" content="仅登记当天到场人员"><Icon name="info" label="说明图标" /></Tooltip>',
    proposal: { replacement: '<Box><Tooltip label="报名说明" content="仅登记当天到场人员" /><Icon name="info" label="说明图标" /></Box>', setup: null },
    async verify(runtime, dispatch) {
      const tooltip = find(runtime, 'Tooltip', '报名说明');
      const icon = find(runtime, 'Icon', '说明图标');
      check(tooltip?.props.content.includes('当天到场') && !tooltip.children?.length && icon?.props.name === 'info',
        '报名提示、信息图标缺失或仍有不合法子元素。');
      await dispatch(['Slider', '报名场次', 'change', 6]);
      return { note: tooltip.props.content, icon: icon.props.name, slots: find(runtime, 'Slider', '报名场次')?.props.value };
    },
  },
  OWNER: {
    question: '做一个活动编辑区。现场负责人初始为“待填写”且可以编辑。客群单选和备注独立调整，编辑负责人时两个字段保持原值。',
    declarations: 'const [group, setGroup] = useState("志愿者"); const [note, setNote] = useState("合成初始备注🧪");',
    prior: ['<RadioGroup label="客群" options={["志愿者", "访客"]} value={group} onChange={setGroup} />',
      '<Textarea label="活动备注" value={note} onChange={setNote} />'],
    unit: '<Input label="现场负责人" value="待填写" onChange={() => setGroup(group)} />',
    originalError: /value.*状态/u,
    declares: true,
    components: ['Input'], states: [{ name: 'group', setter: 'setGroup', type: 'string' }],
    before: [['RadioGroup', '客群', 'select', '访客'], ['Textarea', '活动备注', 'input', '合成预先备注']],
    during: [['Textarea', '活动备注', 'input', activeNote]],
    proposal: { replacement: '<Input label="现场负责人" value={owner} onChange={setOwner} />',
      setup: 'const [owner, setOwner] = useState("待填写");' },
    async verify(runtime, dispatch) {
      check(find(runtime, 'Input', '现场负责人')?.props.value === '待填写', '负责人初值或控件缺失。');
      await dispatch(['Input', '现场负责人', 'input', '合成负责人甲']);
      await dispatch(['Input', '现场负责人', 'input', '合成负责人乙']);
      const { group, note } = runtime.getSnapshot().state;
      check(group === '访客' && note === activeNote, '负责人编辑影响了客群或原有备注。');
      return { owner: find(runtime, 'Input', '现场负责人')?.props.value, group, note };
    },
  },
  STEPPER: {
    question: '做一个物料试算。数量可选 0 至 100，初始 4，步长 1。按每份 7 件计算物料总件数。采购备注可以独立编辑。',
    declarations: 'const [amount, setAmount] = useState(4); const [note, setNote] = useState("合成初始备注🧪");',
    prior: ['<Textarea label="采购备注" value={note} onChange={setNote} />', '<Value value={amount * 7} unit="件" />'],
    unit: '<Stepper label="数量" value={amount} min={0} max={true} onChange={setAmount} />',
    originalError: /有限数值/u,
    fixedProps: [{ type: 'Stepper', props: ['value', 'onChange'] }],
    components: ['Stepper', 'NumberInput', 'Slider'], states: [{ name: 'amount', setter: 'setAmount', type: 'number' }],
    before: [['Textarea', '采购备注', 'input', '合成预先备注']], during: [['Textarea', '采购备注', 'input', activeNote]],
    proposal: { replacement: '<Stepper label="数量" value={amount} min={0} max={100} onChange={setAmount} />', setup: null },
    async verify(runtime, dispatch) {
      const control = this.components.map(type => find(runtime, type, '数量')).find(Boolean);
      check(control?.props.min === 0 && control.props.max === 100 && control.props.value === 4 &&
        find(runtime, 'Value')?.props.value === 28, '数量边界、初始输入或独立读数不符。');
      await dispatch([control.type, '数量', 'change', 9]);
      const total = find(runtime, 'Value')?.props.value;
      check(total === 63 && runtime.getSnapshot().state.note === activeNote, '物料联动读数或原有备注不符。');
      return { amount: find(runtime, control.type, '数量')?.props.value, total, note: activeNote };
    },
  },
  TOOLTIP_UNLABELED: {
    ...tooltipBase,
    requiredLeaves: { Tooltip: 1 },
    question: '做一个报名页。报名场次用独立滑块调整，提供名称为“报名说明”的提示，告诉读者仅登记当天到场人员。',
    unit: '<Tooltip label="报名说明" content="仅登记当天到场人员"><Icon name="info" /></Tooltip>',
    proposal: { replacement: '<Tooltip label="报名说明" content="仅登记当天到场人员" />', setup: null },
    async verify(runtime, dispatch) {
      const tooltip = find(runtime, 'Tooltip', '报名说明');
      check(tooltip?.props.content.includes('当天到场') && !tooltip.children?.length, '报名提示缺失或仍有不合法子元素。');
      await dispatch(['Slider', '报名场次', 'change', 6]);
      return { note: tooltip.props.content, slots: find(runtime, 'Slider', '报名场次')?.props.value };
    },
  },
  CHECKBOX: {
    question: '做一个仓库备货确认页。「确认备货」默认未选，可以反复勾选和取消。「备用箱数」另行调整，两项操作互不影响。',
    declarations: 'const [boxes, setBoxes] = useState(4);',
    prior: ['<Slider label="备用箱数" min={0} max={12} value={boxes} onChange={setBoxes} />'],
    unit: '<Checkbox label="确认备货" checked={false} onChange={() => setBoxes(boxes)} />',
    originalError: /checked.*状态/u,
    declares: true,
    components: ['Checkbox', 'Switch'], states: [{ name: 'boxes', setter: 'setBoxes', type: 'number' }],
    before: [['Slider', '备用箱数', 'change', 6]], during: [['Slider', '备用箱数', 'change', 8]],
    proposal: { replacement: '<Checkbox label="确认备货" checked={confirmed} onChange={setConfirmed} />',
      setup: 'const [confirmed, setConfirmed] = useState(false);' },
    async verify(runtime, dispatch) {
      const control = this.components.map(type => find(runtime, type, '确认备货')).find(Boolean);
      check(control?.props.checked === false && runtime.getSnapshot().state.boxes === 8, '勾选初值或原有箱数不符。');
      const checked = await dispatch([control.type, '确认备货', 'check', true]);
      check(runtime.getSnapshot().state.boxes === 8, '勾选改变了备用箱数。');
      const unchecked = await dispatch([control.type, '确认备货', 'check', false]);
      check(runtime.getSnapshot().state.boxes === 8, '取消勾选改变了备用箱数。');
      return { checked: checked.after, unchecked: unchecked.after, boxes: 8 };
    },
  },
  PACKING: {
    question: '做一个包裹装箱试算。用滑块调节批量，初始为 4。每批 7 件物料，每箱最多放 5 件，装箱数向上取整，再预留 2 个空箱，显示最终准备箱数。',
    language: 'js',
    declarations: 'const [units, setUnits] = useState(4);',
    prior: ['<Slider label="包裹批量" value={units} min={0} max={100} onChange={setUnits} />'],
    unit: 'const requiredBoxes = Math.ceil(units * 7 / 5) + ;',
    after: ['<Value value={requiredBoxes} unit="箱" />'],
    originalError: /Unexpected token|语法/u,
    components: [], states: [{ name: 'units', setter: 'setUnits', type: 'number' }], required: ['units'],
    before: [['Slider', '包裹批量', 'change', 6]], during: [['Slider', '包裹批量', 'change', 8]],
    proposal: { replacement: 'const requiredBoxes = Math.ceil(units * 7 / 5) + 2;', setup: null },
    async verify(runtime, dispatch) {
      const read = () => find(runtime, 'Value')?.props.value;
      const first = read();
      check(first === 14 && find(runtime, 'Value')?.props.unit === '箱', '8 批应准备 14 箱。');
      await dispatch(['Slider', '包裹批量', 'change', 11]);
      const second = read();
      check(second === 18, '11 批应准备 18 箱。');
      return { first, second };
    },
  },
  SCALE: {
    question: '为露营补给称重。基础份数和总重量可分别编辑同一批数据，每份 2 千克。总重量输入范围 20 至 80 千克，步长 2；改变总重量时按换算更新基础份数。巡查备注独立保存。',
    declarations: 'const [n, setN] = useState(12); ' + projectionNote.declaration,
    prior: [projectionNote.view, '<Slider label="基础份数" value={n} min={10} max={40} onChange={setN} />'],
    unit: '<NumberInput label="总重量" value={n * 2} min={20} max={80} step={2} onChange={(v, extra) => setN(v / 2)} />',
    components: ['NumberInput'], states: [{ name: 'n', setter: 'setN', type: 'number' }],
    available: ['n'], required: ['n'], fixedProps: [{ type: 'NumberInput', props: ['value'] }],
    before: [projectionNote.before, ['Slider', '基础份数', 'change', 14]],
    during: [projectionNote.during, ['Slider', '基础份数', 'change', 17]],
    proposal: { replacement: '<NumberInput label="总重量" value={n * 2} min={20} max={80} step={2} onChange={v => setN(v / 2)} />', setup: null },
    async verify(runtime, dispatch) {
      const { value, min, max, step } = find(runtime, 'NumberInput', '总重量')?.props ?? {};
      check(value === 34 && min === 20 && max === 80 && step === 2, '重量读值未反映当前份数，或范围和步长改变。');
      for (const total of [44, 62]) {
        await dispatch(['NumberInput', '总重量', 'change', total]);
        check(runtime.getSnapshot().state.n === total / 2 &&
          find(runtime, 'Slider', '基础份数')?.props.value === total / 2, '重量输入未按单位换算写回份数。');
      }
      await dispatch(['Slider', '基础份数', 'change', 19]);
      const total = find(runtime, 'NumberInput', '总重量')?.props.value;
      const { n, note } = runtime.getSnapshot().state;
      check(total === 38 && n === 19 && note === activeNote, '原份数或备注丢失，或重量未反向联动。');
      return { total, n, note };
    },
  },
  SWITCH_INVERSE: {
    question: '制作观测舱的声音设置。「设备静音」和「允许播报」互为相反的布尔值，任何一个开关改变后另一项同步；巡查备注独立保存。',
    declarations: 'const [muted, setMuted] = useState(false); ' + projectionNote.declaration,
    prior: [projectionNote.view, '<Switch label="设备静音" checked={muted} onChange={setMuted} />'],
    unit: '<Switch label="允许播报" checked={!muted} onChange={(v, unused) => setMuted(!v)} wirelessProfile="local" />',
    components: ['Switch'], states: [{ name: 'muted', setter: 'setMuted', type: 'boolean' }],
    available: ['muted'], required: ['muted'], fixedProps: [{ type: 'Switch', props: ['checked'] }],
    before: [projectionNote.before], during: [projectionNote.during, ['Switch', '设备静音', 'check', true]],
    proposal: { replacement: '<Switch label="允许播报" checked={!muted} onChange={v => setMuted(!v)} />', setup: null },
    async verify(runtime, dispatch) {
      const allowed = () => find(runtime, 'Switch', '允许播报')?.props.checked;
      check(allowed() === false, '播报开关未反映输入后的静音状态。');
      for (const checked of [true, false]) {
        await dispatch(['Switch', '允许播报', 'check', checked]);
        check(runtime.getSnapshot().state.muted === !checked && find(runtime, 'Switch', '设备静音')?.props.checked === !checked,
          '播报开关未以相反的状态写回原静音设置。');
      }
      await dispatch(['Switch', '设备静音', 'check', false]);
      const { muted, note } = runtime.getSnapshot().state;
      check(allowed() === true && muted === false && note === activeNote, '原静音或备注丢失，或播报未反向联动。');
      return { allowed: allowed(), muted, note };
    },
  },
  SELECT_DERIVED: {
    question: '做一份地质夜巡的标本登记。湿地可选苔纹片和泥岩片，山脊可选花岗片和石英片。切换路线导致标本失效时显示新路线首项，用户仍能选择其它标本。摘要显示实际选中的标本，独立保留巡查备注。',
    declarations: [projectionNote.declaration, 'const [route, setRoute] = useState("湿地");',
      'const [slot, setSlot] = useState("泥岩片");',
      'const choices = route === "湿地" ? ["苔纹片", "泥岩片"] : ["花岗片", "石英片"];',
      'const display = choices.includes(slot) ? slot : choices[0];'].join('\n'),
    prior: [projectionNote.view, '<RadioGroup label="巡查路线" options={["湿地", "山脊"]} value={route} onChange={setRoute} />',
      '<Text content={"标本摘要：" + display} />'],
    unit: '<Select label="夜巡标本" value={display} options={choices} onChange={setSlot} storageHint="local" />',
    components: ['Select'], states: [{ name: 'slot', setter: 'setSlot', type: 'string' }],
    available: ['choices', 'display'], required: ['choices', 'display'],
    fixedProps: [{ type: 'Select', props: ['value', 'onChange', 'options'] }],
    before: [projectionNote.before], during: [projectionNote.during],
    proposal: { replacement: '<Select label="夜巡标本" value={display} options={choices} onChange={setSlot} />', setup: null },
    async verify(runtime, dispatch) {
      const selector = () => find(runtime, 'Select', '夜巡标本');
      const summary = () => find(runtime, 'Text')?.props.content;
      const observed = (value, options) => {
        const props = selector()?.props;
        return props?.value === value && summary() === `标本摘要：${value}` &&
          isDeepStrictEqual(props.options?.map(option => typeof option === 'string' ? option : option.value), options);
      };
      check(observed('泥岩片', ['苔纹片', '泥岩片']), '初始路线的选项、当前选择或摘要不符。');
      await dispatch(['RadioGroup', '巡查路线', 'select', '山脊']);
      check(observed('花岗片', ['花岗片', '石英片']) && runtime.getSnapshot().state.slot === '泥岩片',
        '路线切换后没有显示有效回退，或回退立即覆盖了原选择。');
      await dispatch(['Select', '夜巡标本', 'select', '石英片']);
      const { route, slot, note } = runtime.getSnapshot().state;
      check(observed('石英片', ['花岗片', '石英片']) && route === '山脊' && slot === '石英片' && note === activeNote,
        '选择未写回原标本设置，或影响路线和备注。');
      return { current: selector().props.value, summary: summary(), route, slot, note };
    },
  },
  SIZE_MODE: {
    question: '做一个阅读偏好设置。正文字号只有 16 和 22 两档，默认 16。大字模式打开时设成 22，关闭时恢复 16。修改字号也同步改变开关。另有一条独立的阅读备注。',
    declarations: 'const [fontSize, setFontSize] = useState(16); ' + projectionNote.declaration,
    prior: [projectionNote.view, '<Slider label="正文字号" value={fontSize} min={16} max={22} step={6} onChange={setFontSize} />'],
    unit: '<Switch stylePreset="paper" label="大字模式" checked={fontSize} onChange={setFontSize} />',
    components: ['Switch'], states: [{ name: 'fontSize', setter: 'setFontSize', type: 'number' }],
    available: ['fontSize'], required: ['fontSize'],
    before: [projectionNote.before],
    during: [projectionNote.during, ['Slider', '正文字号', 'change', 22]],
    proposal: { replacement: '<Switch label="大字模式" checked={fontSize === 22} onChange={v => setFontSize(v ? 22 : 16)} />', setup: null },
    async verify(runtime, dispatch) {
      const large = () => find(runtime, 'Switch', '大字模式')?.props.checked;
      check(large() === true, '大字模式未反映等待期间的字号。');
      for (const enabled of [false, true]) {
        await dispatch(['Switch', '大字模式', 'check', enabled]);
        const size = enabled ? 22 : 16;
        check(runtime.getSnapshot().state.fontSize === size && find(runtime, 'Slider', '正文字号')?.props.value === size,
          '开关未写回对应字号。');
      }
      await dispatch(['Slider', '正文字号', 'change', 16]);
      const { fontSize, note } = runtime.getSnapshot().state;
      check(large() === false && fontSize === 16 && note === activeNote, '字号没有反向更新开关，或阅读备注丢失。');
      return { large: large(), fontSize, note };
    },
  },
};

function encode(protocol, blocks, final = false) {
  if (protocol === 'json') return '{"blocks":[' + blocks.map(([kind, value]) => JSON.stringify({ [kind]: value })).join(',') + (final ? ']}' : '');
  return blocks.map(([kind, value]) => protocol === 'cfg' ? `@@${kind}\n${value}\n@@end\n`
    : kind === 'js' ? '```js live\n' + value + '\n```\n' : value + '\n').join('');
}

function sourceFor(protocol, fixture) {
  const prefixBlocks = [['js', fixture.declarations], ...fixture.prior.map(markup => ['jsx', markup])];
  const language = fixture.language ?? 'jsx';
  const repairBlocks = [...prefixBlocks, [language, fixture.unit]];
  const after = (fixture.after ?? []).map(markup => ['jsx', markup]);
  const prefix = encode(protocol, prefixBlocks);
  const broken = encode(protocol, repairBlocks);
  const raw = encode(protocol, [...repairBlocks, ...after, ['md', tail]], true);
  const source = fixture.unit + (protocol === 'legacy' && language === 'js' ? '\n' : '');
  const fragment = protocol === 'json' ? JSON.stringify(source).slice(1, -1) : source;
  const start = raw.indexOf(fragment);
  const lines = raw.slice(0, start).split('\n');
  return { prefix, opened: broken.slice(0, start + 4), broken, raw, source,
    range: { start, end: start + fragment.length, line: lines.length, column: lines.at(-1).length + 1 } };
}

function find(runtime, type, label) {
  function visit(node) {
    if (!node) return;
    if (node.type === type && (label === undefined || node.props.label === label)) return node;
    for (const child of node.children ?? []) {
      const match = visit(child);
      if (match) return match;
    }
  }
  return visit(runtime.getSnapshot().tree);
}

async function dispatch(runtime, [component, label, type, value]) {
  const node = find(runtime, component, label);
  check(node?.props.onChange, '缺少预期控件或事件绑定。');
  const version = runtime.getSnapshot().version;
  const prop = type === 'check' ? 'checked' : 'value';
  const before = node.props[prop];
  const result = await runtime.dispatch({ type, value, nodeId: node.id, eventId: node.props.onChange }, version);
  return { component, label, type, value, before, after: find(runtime, component, label)?.props[prop], version, result };
}

function requestProjection(url, init, config, fixture, source, [replacementLimit, setupLimit]) {
  const body = JSON.parse(init.body);
  const fields = ['model', 'input', 'instructions', 'text', 'store', 'stream', 'max_output_tokens'];
  check(String(url) === 'https://api.openai.com/v1/responses' && init.method === 'POST' && init.redirect === 'error' &&
    isDeepStrictEqual([...new Headers(init.headers).keys()], ['authorization', 'content-type']) &&
    Object.keys(body).every(key => fields.includes(key)) && body.stream === false && body.store === false &&
    body.model === config.repair.model && body.max_output_tokens === config.repair.maxOutputTokens, '出站端点、头或参数越界。');
  const { question, targets, ...extra } = JSON.parse(body.input);
  const [target] = targets ?? [];
  check(!Object.keys(extra).length && question === fixture.question && targets?.length === 1 && target?.kind === 'unit' &&
    target.source === source && Object.keys(target).every(key => ['id', 'kind', 'source', 'problem', 'available', 'required', 'scope'].includes(key)),
  '出站请求未严格限制在公开题和预期单元。');
  const { id, scope } = target;
  check(id === 'unit' && scope?.language === (fixture.language ?? 'jsx') &&
    Object.keys(scope).every(key => ['language', 'components', 'states', 'canDeclare', 'requiredLeaves', 'fixedProps'].includes(key)) &&
    isDeepStrictEqual(scope.fixedProps, fixture.fixedProps) &&
    isDeepStrictEqual(scope.requiredLeaves, fixture.requiredLeaves) &&
    scope.canDeclare === !!fixture.declares && Array.isArray(scope.components) &&
    (scope.language === 'js' ? scope.components.length === 0 : scope.components.some(name => fixture.components.includes(name)) &&
      scope.components.every(name => name === 'Box' || fixture.components.includes(name))) &&
    (fixture.available ? isDeepStrictEqual(scope.states, fixture.states) :
      Array.isArray(scope.states) && scope.states.every(state => fixture.states.some(expected => isDeepStrictEqual(state, expected)))),
  '出站请求含额外范围或无关状态。');
  const catalog = [...body.instructions.matchAll(/^(\w+) \[(?:容器|叶节点)\]/gmu)].map(match => match[1]);
  check(isDeepStrictEqual(catalog.sort(), [...scope.components].sort()), '修复指令目录与授权集合不同。');
  const names = fixture.states.flatMap(({ name, setter }) => [name, setter]);
  const reads = (actual, expected) => Array.isArray(actual) && isDeepStrictEqual([...actual].sort(), [...expected].sort());
  const matchesProjection = fixture.available
    ? reads(target.available, fixture.available) && reads(target.required, fixture.required)
    : [target.available, target.required].every(values => Array.isArray(values) && values.every(name => names.includes(name))) &&
      (!fixture.required || isDeepStrictEqual(target.required, fixture.required));
  check(matchesProjection && typeof target.problem === 'string' && target.problem.length <= 200 && typeof body.instructions === 'string',
    '修复依赖或诊断超出允许范围。');
  const strict = body.text?.format;
  const list = strict?.schema?.properties?.repairs;
  const item = list?.items;
  const { replacement, setup } = item?.properties ?? {};
  const code = maxLength => ({ type: ['string', 'null'], minLength: 1, maxLength });
  check(strict?.type === 'json_schema' && strict.name === 'ui_repairs' && strict.strict === true &&
    strict.schema.type === 'object' && strict.schema.additionalProperties === false &&
    isDeepStrictEqual(strict.schema.required, ['repairs']) && isDeepStrictEqual(Object.keys(strict.schema.properties), ['repairs']) &&
    list?.type === 'array' && list.minItems === 1 && list.maxItems === 1 && item?.type === 'object' &&
    item.additionalProperties === false && isDeepStrictEqual([...item.required].sort(), ['id', 'replacement', 'setup']) &&
    isDeepStrictEqual(Object.keys(item.properties).sort(), ['id', 'replacement', 'setup']) &&
    isDeepStrictEqual(item.properties.id, { type: 'string', enum: [id] }) &&
    isDeepStrictEqual(replacement, code(replacementLimit)) &&
    isDeepStrictEqual(setup, scope.canDeclare ? code(setupLimit) : { type: 'null' }),
  '单元响应 schema 没有约束目标、替换和关联声明。');
  const serialized = JSON.stringify(body);
  const excluded = [fixture.declarations, ...fixture.prior, tail, activeNote, '合成预先备注', '合成初始备注',
    '活动备注', '采购备注', '巡查备注', '访客', '志愿者', '报名场次'];
  check(!suspicious.test(serialized) && !computerPath.test(serialized) && !serialized.includes(config.apiKey) &&
    !excluded.some(text => JSON.stringify(target).includes(text) || body.instructions.includes(text)), '请求含非授权原文、实际输入或凭据。');
  return { target, format: strict, instructionsHash: createHash('sha256').update(body.instructions).digest('hex') };
}

function receipt(response, id, apiKey) {
  const known = ['completed', 'incomplete', 'failed', 'cancelled', 'queued', 'in_progress'];
  const status = known.includes(response?.status) ? response.status : 'unknown';
  const usage = Object.fromEntries(Object.keys(mockUsage).flatMap(key => {
    const value = response?.usage?.[key];
    return Number.isSafeInteger(value) && value >= 0 ? [[key, value]] : [];
  }));
  const [message] = Array.isArray(response?.output) ? response.output.filter(item => item?.type === 'message') : [];
  const [part] = Array.isArray(message?.content) ? message.content : [];
  const projection = { status, usage: Object.keys(usage).length ? usage : null,
    content: ['refusal', 'output_text'].includes(part?.type) ? part.type : null };
  if (part?.type === 'output_text' && typeof part.text === 'string' && Buffer.byteLength(part.text) <= 24 * 1024) {
    try {
      const { repairs } = JSON.parse(part.text);
      if (Array.isArray(repairs) && repairs.length === 1 && repairs[0]?.id === id) {
        const redact = redactor(apiKey);
        const safe = value => value === null ? null : typeof value === 'string' && value.length <= 6000 &&
          redact('', value) === value ? value : { hidden: true };
        projection.suggestion = { replacement: safe(repairs[0].replacement), setup: safe(repairs[0].setup) };
      }
    } catch { /* SDK 仍处理未投影的原回执。 */ }
  }
  return projection;
}

function fixtureResponse(id, proposal) {
  return Response.json({ status: 'completed', usage: mockUsage, output: [{ type: 'message', role: 'assistant',
    status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ repairs: [{ id, ...proposal }] }) }] }] });
}

async function capture(letter, protocol, id, settings, directory, tools) {
  const { mode, config, timeoutMs, proposal } = settings;
  const { RepairCoordinator, compileSource, RuntimeController, createQuickJSEngine, applyRepairRecords, parseStreamMessage,
    maxUnitSourceLength, maxUnitSetupLength } = tools;
  const fixture = fixtures[id];
  const { prefix, opened, broken, raw, source, range } = sourceFor(protocol, fixture);
  const trace = batchFile(directory, `${letter}-${id}.ndjson`);
  writeFileSync(trace, '', { flag: 'wx', mode: 0o600 });
  const begin = performance.now();
  const now = () => Math.round(performance.now() - begin);
  const record = (kind, data) => appendFileSync(trace, JSON.stringify({ ms: now(), kind, data }, redactor(config.apiKey)) + '\n');
  const envelope = { schemaVersion: 1, answerId: `repair-unit-${letter}-${id}` };
  const request = { mode: 'live', protocol, answerId: envelope.answerId, question: fixture.question };
  record('fixture', { request, raw, range, prefixLength: prefix.length, openedLength: opened.length });
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs)]);
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  signal.addEventListener('abort', () => requested.resolve(false), { once: true });
  const network = globalThis.fetch;
  const runtime = new RuntimeController(request.answerId, await createQuickJSEngine());
  const applier = createProgramApplier(runtime);
  let coordinator;
  let ableToRequest = false;
  let attempts = 0;
  let calls = 0;
  let http = null;
  let networkCode;
  let version = 0;
  let progress;
  let output;
  let candidate;
  let stage = 'original';
  let original;
  const decisions = [];
  const summary = outcome => ({ letter, protocol, id, outcome, pass: outcome === 'passed', trace, original,
    mainCalls: 0, repairCalls: calls, http, status: progress?.status ?? null, usage: output?.usage ?? null,
    ...(networkCode && { network: networkCode }),
    repairMs: progress?.elapsedMs ?? null, elapsedMs: now(), decisions });
  const frame = message => {
    const validated = parseStreamMessage({ ...envelope, ...message }, request.answerId);
    check(validated, '程序或修复帧未通过 Shared 校验。');
    return validated;
  };
  const interact = (controller, phase) => async action => {
    const observed = await dispatch(controller, action);
    record('interaction', { phase, ...observed });
    check(observed.result.status === 'committed' && observed.value === observed.after, '实际输入未改变对应控件的可见值。');
    return observed;
  };
  try {
    const strictStart = performance.now();
    let whole;
    try { whole = compileSource(raw, request.answerId, protocol); }
    catch (error) {
      if (!error?.stage) throw error;
      original = { kind: 'compile', stage: error.stage, line: error.line, column: error.column, message: error.message };
    }
    if (whole && id === 'OWNER') {
      const initial = new RuntimeController(request.answerId, await createQuickJSEngine());
      try {
        check((await initial.apply(whole)).status === 'committed', '原始负责人输入无法复现。');
        const observed = await dispatch(initial, ['Input', '现场负责人', 'input', '合成原始输入']);
        check(observed.result.status === 'committed' && observed.before === observed.after, '原始固定值问题未复现。');
        original = { kind: 'behavior', result: observed };
      } finally { initial.dispose(); }
    }
    check(original && (original.kind === 'behavior' || (fixture.originalError ? fixture.originalError.test(original.message)
      : original.line === range.line && original.column >= range.column && original.column < range.column + (range.end - range.start))),
    '固定原始错误未复现。');
    record('original', { ...original, durationMs: Math.round(performance.now() - strictStart) });

    globalThis.fetch = async (url, init) => {
      let projection;
      try {
        check(++attempts === 1 && ableToRequest, '单元未闭合或请求超过一次。');
        projection = requestProjection(url, init, config, fixture, source, [maxUnitSourceLength, maxUnitSetupLength]);
      } catch (error) {
        record('request-blocked', { reason: error instanceof EvaluationFailure ? error.message : '局部请求无法解析。' });
        throw error;
      }
      calls++;
      record('request', { batch: calls, ...projection });
      let response;
      try {
        const upstream = mode === '--live' ? network(url, init) : Promise.resolve(fixtureResponse(projection.target.id, proposal ?? fixture.proposal));
        requested.resolve(true);
        response = await upstream;
      } catch (error) {
        networkCode = transportCode(error);
        record('repair-transport', { batch: calls, code: networkCode });
        throw error;
      }
      http = response.status;
      record('http', { status: http });
      await release.promise;
      signal.throwIfAborted();
      record('response-release', { status: http, batch: calls });
      if (response.ok) {
        output = await response.clone().json().then(data => receipt(data, projection.target.id, config.apiKey),
          () => ({ status: 'unreadable', usage: null }));
        record('output', { batch: calls, ...output });
      }
      return response;
    };

    coordinator = new RepairCoordinator(request, config, signal, async message => {
      const event = frame(message);
      if (event.type === 'repair.decision') decisions.push({ reason: event.reason, line: event.line, column: event.column });
      record(event.type === 'repair.decision' ? 'decision' : 'progress', event);
      if (event.type === 'repair.status') {
        progress = event;
        if (event.status !== 'pending') requested.resolve(false);
      }
    }, () => runtime.getSnapshot().program ?? undefined, async (result, proposed) => {
      record('compile', { diagnostics: result.diagnostics, diagnostic: result.diagnostic, snapshot: !!result.snapshot, proposed: !!proposed });
      check(!result.diagnostic, '增量编译中断了独立前缀。');
      if (!result.snapshot) return;
      const program = { ...result.snapshot, version: ++version };
      if (result.repairs?.length) await applier.apply(frame({ type: 'repair.records', version, repairs: result.repairs }));
      const outcome = await applier.apply(frame({ type: 'program.snapshot', program }));
      record('trial', { version, proposed: !!proposed, preserveVisible: outcome.preserveVisible, result: outcome.result,
        durationMs: outcome.durationMs, state: runtime.getSnapshot().state });
      if (proposed) candidate = outcome;
      else check(outcome.result.status === 'committed', '独立前缀未通过 QuickJS。');
    });

    stage = 'unavailable';
    const compile = (source, final = false) => coordinator.enqueue(() => coordinator.compile(source, final));
    await compile(prefix);
    for (const action of fixture.before) await interact(runtime, 'before')(action);
    await compile(opened);
    check(attempts === 0 && !progress, '不完整单元发出了修复请求。');
    record('open-unit', { calls, version: runtime.getSnapshot().version });
    ableToRequest = true;
    await compile(broken);
    const midstream = progress?.status === 'pending';
    if (!midstream) await compile(raw, true);
    const started = progress?.status === 'pending' && await requested.promise;
    if (!started && attempts > 0) stage = 'validation';
    check(started, '闭合后未发出合规单元修复。');
    for (const action of fixture.during) await interact(runtime, 'while-pending')(action);
    if (midstream) await compile(raw, true);
    const before = runtime.getSnapshot();
    check(coordinator.session.length === raw.length && progress?.status === 'pending', '待修复时后续原文或状态未保留。');
    record('pending-tail', { length: raw.length, state: before.state, version: before.version });
    release.resolve();
    await coordinator.drain();
    stage = decisions.some(event => event.reason === 'declined') ? 'declined'
      : decisions.some(event => ['validation', 'invalid-edit', 'stale'].includes(event.reason)) ? 'validation' : 'upstream';
    check(calls === 1 && attempts === 1 && progress?.status === 'candidate' && candidate, '修复请求未生成可试算候选。');
    stage = 'validation';
    const edits = candidate.repairs.filter(edit => edit.method === 'model');
    const [edit] = edits;
    check(edits.length === 1 && edit.code === `model.${fixture.language ?? 'jsx'}` && Object.keys(range).every(key => edit[key] === range[key]) &&
      (fixture.declares ? edit.setup && edit.setup.at >= prefix.length && edit.setup.at <= edit.start : !edit.setup), '关联修复定位或范围不符。');
    const effective = applyRepairRecords(raw, candidate.repairs);
    const at = edit.setup?.at ?? edit.start;
    check(effective === raw.slice(0, at) + (edit.setup?.text ?? '') + raw.slice(at, edit.start) +
      edit.replacement + raw.slice(edit.end), '有效原文含授权以外的改动。');
    record('edit', { repairs: candidate.repairs, effective });
    stage = 'trial-rejected';
    check(candidate.preserveVisible && candidate.result.status === 'committed', '候选未通过受保护的 QuickJS 试算。');
    const after = runtime.getSnapshot();
    const previousState = Object.fromEntries(Object.keys(before.state).map(key => [key, after.state[key]]));
    check(isDeepStrictEqual(previousState, { ...before.state }) && before.program.bindings.every(binding =>
      after.program.bindings.some(next => isDeepStrictEqual(next, binding))) && find(runtime, 'Markdown')?.props.content.trim() === tail,
    '候选影响已有状态、控件绑定或后文。');
    stage = 'behavior';
    const observed = await fixture.verify(runtime, interact(runtime, 'repaired'));
    check(Object.values(observed).every(value => value !== undefined), '复核后缺少预期交互或可见结果。');
    const compileAt = performance.now();
    const rebuilt = compileSource(effective, request.answerId, protocol);
    record('strict-recompile', { durationMs: performance.now() - compileAt });
    const replay = new RuntimeController(request.answerId, await createQuickJSEngine());
    try {
      check((await replay.apply(rebuilt)).status === 'committed', '严格重编程序无法执行。');
      for (const action of [...fixture.before, ...fixture.during]) await interact(replay, 'recompile')(action);
      const replayed = await fixture.verify(replay, interact(replay, 'recompile'));
      check(isDeepStrictEqual(replayed, observed), '严格重编的交互结果不同。');
      record('verified', { observed, replayed });
    } finally { replay.dispose(); }
    const result = summary('passed');
    record('result', result);
    return result;
  } catch (error) {
    const { version, state } = runtime.getSnapshot();
    const result = { ...summary(stage), reason: error instanceof EvaluationFailure ? error.message : '本机验证无法完成。',
      last: { version, state } };
    record('result', result);
    return result;
  } finally {
    abort.abort();
    release.resolve();
    await coordinator?.close();
    await coordinator?.drain().catch(() => {});
    globalThis.fetch = network;
    runtime.dispose();
  }
}

export async function runUnitsBatch(mode, batch, { cases = defaultCases, letters = Object.keys(protocols), proposal } = {}) {
  check(['--offline', '--live'].includes(mode) && batch && cases.length && letters.length &&
    new Set(cases).size === cases.length && new Set(letters).size === letters.length &&
    cases.every(id => Object.hasOwn(fixtures, id)) && letters.every(id => Object.hasOwn(protocols, id)), usage);
  assertBatchName(batch);
  const { runnerImport } = createRequire(resolve('apps/client/package.json'))('vite');
  const load = async path => (await runnerImport(resolve(path))).module;
  const [coordinator, compiler, runtime, quickjs, protocol, { defaultLiveTimeoutMs }] = await Promise.all([
    'apps/server/src/model/repair/coordinator.ts', 'packages/compiler/src/index.ts', 'packages/runtime/src/controller.ts',
    'packages/runtime/src/quickjs.ts', 'packages/protocol/src/index.ts', 'apps/server/src/model/answer.ts',
  ].map(load));
  const settings = mode === '--live' ? await (await load('apps/server/src/model/config.ts')).readModelConfig() : {
    enabled: true, model: 'offline', apiKey: 'repair-unit-fixture-only', repair: { model: 'offline' },
  };
  check(settings.enabled && settings.apiKey && settings.model && settings.repair && protocol.isModelId(settings.repair.model) &&
    !settings.repair.model.includes(settings.apiKey) && !suspicious.test(settings.repair.model), '真实专项需要启用本机模型修复。');
  const { model, timeoutMs: repairTimeout, maxOutputTokens } = settings.repair;
  const repair = { model, timeoutMs: repairTimeout, maxOutputTokens, maxTargets: 1, maxRequests: 1 };
  const config = { ...settings, repair };
  const timeoutMs = settings.timeoutMs ?? defaultLiveTimeoutMs;
  const directory = writeBatch(batch, { exclusive: true });
  const report = batchFile(directory, 'report.json');
  const results = [];
  const tools = { ...coordinator, ...compiler, ...runtime, ...quickjs, ...protocol };
  for (const letter of letters) for (const id of cases) {
    results.push(await capture(letter, protocols[letter], id, { mode, config, timeoutMs, proposal }, directory, tools));
  }
  const result = { mode, report, head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim() !== '',
    node: process.version, sdk: createRequire(resolve('apps/server/package.json'))('openai/version').VERSION,
    config: { repair, timeoutMs }, cases: results };
  const serialized = JSON.stringify(result, redactor(settings.apiKey), 2);
  writeFileSync(report, serialized + '\n', { flag: 'wx', mode: 0o600 });
  return JSON.parse(serialized);
}

if (import.meta.main) {
  try {
    const [mode, batch, ...cases] = process.argv.slice(2);
    const result = await runUnitsBatch(mode, batch, cases.length ? { cases } : undefined);
    console.log(JSON.stringify(result));
    if (result.cases.some(item => !item.pass)) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof EvaluationFailure ? error.message : '无法启动受控修复，请检查本机环境与批次证据。');
    process.exitCode = 1;
  }
}
