const numericTypes = new Set(['Slider', 'Stepper', 'NumberInput']);
const choiceTypes = new Set(['Select', 'RadioGroup', 'SegmentedControl', 'Combobox', 'Tabs']);
const checkboxTypes = new Set(['Checkbox', 'Switch']);
const textTypes = new Set(['Text', 'Heading', 'Markdown', 'Badge']);
const chartTypes = new Set(['BarChart', 'LineChart', 'DonutChart']);
const textLayout = new Set(['Box', 'List', 'Text', 'Heading', 'Markdown']);

export function normalized(text) {
  return String(text ?? '').normalize('NFKC').replaceAll('−', '-').trim();
}

export function optionEntries(options) {
  return options.map(option => typeof option === 'string' ? { label: option, value: option } : option);
}

export function visibleChildren({ type, props, children = [] }) {
  // 浮层开关和折叠状态由渲染器持有，本地回放只观察未操作其触发器的默认状态。
  if (type === 'Dialog' || type === 'Popover' || (type === 'Show' && !props.when) ||
      (type === 'Disclosure' && !props.defaultOpen)) return [];
  if (type === 'Tabs') {
    const active = optionEntries(props.options).findIndex(option => option.value === props.value);
    return children[active] ? [children[active]] : [];
  }
  return children;
}

export function controlEvents(node) {
  const { type } = node;
  if (numericTypes.has(type)) return 'change';
  if (choiceTypes.has(type)) return 'select';
  if (checkboxTypes.has(type)) return 'check';
  if (type === 'MultiSelect') return 'multiSelect';
  if (type === 'RangeSlider') return 'range';
  if (type === 'Input' || type === 'Textarea' || type === 'DatePicker') return 'input';
  if (type === 'Button') return 'click';
  return undefined;
}

function controlRecord(node) {
  const { id, type, props } = node;
  return { id, type, label: props.label, event: controlEvents(node), eventId: props.onChange ?? props.onClick,
    ...(checkboxTypes.has(type) ? { value: props.checked } : {}),
    ...Object.fromEntries(['value', 'min', 'max', 'step', 'options', 'disabled']
      .filter(name => Object.hasOwn(props, name)).map(name => [name, props[name]])) };
}

function dynamicValue(props, numeric, formatNumber) {
  const source = props.source === undefined ? props.value : numeric.get(props.source);
  if (!Number.isFinite(source)) return '';
  const value = source * (props.scale ?? 1) + (props.offset ?? 0);
  if (!Number.isFinite(value)) return '';
  return `${props.prefix ?? ''}${formatNumber(value, props.precision)}${props.unit ? ` ${props.unit}` : ''}`;
}

export function visibleView(tree, formatNumber) {
  const controls = [], readouts = [], charts = [], components = [];
  const numeric = new Map();
  function index(node) {
    if (numericTypes.has(node.type)) numeric.set(node.id, node.props.value);
    node.children?.forEach(index);
  }
  if (tree) index(tree);

  function read(node, context = '') {
    const { id, type, props } = node;
    components.push({ id, type });
    if (controlEvents(node)) controls.push(controlRecord(node));
    if (textTypes.has(type)) readouts.push({ id, type, text: props.content, context });
    if (type === 'Value') readouts.push({ id, type, text: dynamicValue(props, numeric, formatNumber), context });
    if (type === 'CodeBlock') readouts.push({ id, type, text: props.code, language: props.language, context });
    if (type === 'Progress' && props.showLabel !== false) readouts.push({ id, type, text: `${props.label} ${formatNumber(props.value)}%`, context });
    if (type === 'Table') {
      for (const [rowIndex, row] of props.rows.entries()) {
        row.forEach((text, column) => readouts.push({ id: `${id}:${rowIndex}:${column}`, type,
          text, context: `${props.caption ?? ''} ${props.columns[column]} ${column > 0 ? row[0] : ''}` }));
      }
    }
    if (chartTypes.has(type)) charts.push({ id, type, label: props.label, labels: props.labels, values: props.values,
      ...(props.compareValues && { compareValues: props.compareValues }) });
    let preceding = context;
    for (const child of visibleChildren(node)) {
      read(child, preceding);
      // 紧邻的简短说明可为独立 Value 提供语义。长段落和带数字的例子不标作标签。
      if ((child.type === 'Heading' || child.type === 'Text') && child.props.content.length <= 45 && !/\d/u.test(child.props.content)) {
        preceding = child.props.content;
      }
    }
  }
  if (tree) read(tree);
  return { controls, readouts, charts, components };
}

function optionMatches(option, target) {
  const matches = text => target instanceof RegExp ? target.test(normalized(text)) : normalized(target) === normalized(text);
  return matches(option.label) || matches(option.value);
}

function choiceMatches(view, target) {
  const matches = view.controls.filter(control => control.event === 'select').flatMap(control =>
    optionEntries(control.options).filter(option => optionMatches(option, target)).map(option => ({ control, value: option.value })));
  if (matches.length) return matches;
  return view.controls.filter(control => control.event === 'click' && target.test(normalized(control.label)))
    .map(control => ({ control }));
}

export function locateControl(view, action) {
  if (action.kind === 'choice') return choiceMatches(view, action.label);
  if (action.kind === 'check' || action.kind === 'range') return view.controls.filter(control =>
    control.event === action.kind && action.label.test(normalized(control.label))).map(control => ({ control, value: action.value }));
  if (action.kind === 'multiSelect') return view.controls.filter(control =>
    control.event === 'multiSelect' && action.label.test(normalized(control.label))).flatMap(control => {
    const options = optionEntries(control.options);
    const matches = action.value.map(target => options.filter(option => optionMatches(option, target)));
    if (matches.some(selection => selection.length !== 1)) return [];
    const value = matches.map(([option]) => option.value);
    return new Set(value).size === value.length ? [{ control, value }] : [];
  });
  const candidates = view.controls.filter(control => control.event === 'change' ||
    (['Input', 'Textarea'].includes(control.type) && (action.label.test(normalized(control.label)) ||
      /^-?\d+(?:\.\d+)?$/u.test(normalized(control.value)))));
  const named = candidates.filter(control => action.label.test(normalized(control.label)));
  const selected = named.length ? named : action.fallback ? candidates : [];
  return selected.map(control => ({ control, value: control.event === 'input' ? String(action.value) : action.value }));
}

const numberPattern = /(?<![0-9A-Za-z_.])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gu;
const visibleUnit = /^\s*(°[CF]|开尔文|Kelvin|K\b|毫安时|mAh\b|升|[mM]?[lL]\b|千克|公斤|kg\b|毫升|克|g\b|元|圆|￥|¥|%|公里|km\b|分钟|分(?:钟)?|吨|度)/iu;
function readings(row) {
  const text = normalized(row.text);
  const tokens = [...text.matchAll(numberPattern)];
  return tokens.map((match, index) => {
    const previous = tokens[index - 1];
    const start = previous ? previous.index + previous[0].length : 0;
    const nearby = text.slice(start, match.index).split(/[，,；;。|]/u).at(-1);
    const next = tokens[index + 1]?.index ?? text.length;
    const unit = text.slice(match.index + match[0].length, next).match(visibleUnit)?.[1];
    return { id: row.id, value: Number(match[0].replaceAll(',', '')), unit,
      context: `${row.context} ${nearby}`, text: row.text };
  });
}

export function changingReadouts(views) {
  const histories = new Map();
  views.forEach((view, index) => {
    for (const row of view.readouts) {
      const history = histories.get(row.id) ?? new Map();
      history.set(index, row.text);
      histories.set(row.id, history);
    }
  });
  return new Set([...histories].filter(([, history]) =>
    history.size !== views.length || new Set(history.values()).size > 1).map(([id]) => id));
}

const readingKey = ({ id, value, unit }) => JSON.stringify([id, value, unit]);

export function changingNumbers(views, changed) {
  const occurrences = new Map();
  for (const view of views) {
    const keys = new Set(view.readouts.filter(row => changed.has(row.id)).flatMap(readings).map(readingKey));
    for (const key of keys) occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }
  // 同一段动态文字可以拼接常量例题。只核对会随操作出现、消失或改变的数字。
  return new Set([...occurrences].filter(([, count]) => count !== views.length).map(([key]) => key));
}

export function numericCheck(view, changed, metric, changedNumbers) {
  const values = view.readouts.filter(row => changed.has(row.id) && row.type !== 'CodeBlock')
    .flatMap(readings).filter(item => changedNumbers.has(readingKey(item)));
  const matched = values.filter(item =>
    (metric.label && metric.label.test(normalized(item.context))) ||
    (metric.unit && item.unit && metric.unit.test(item.unit)));
  const acceptedUnit = item => !metric.unit || !item.unit || metric.unit.test(item.unit);
  const expected = item => Math.abs(item.value - metric.value) < 0.00001;
  const observed = matched.find(item => acceptedUnit(item) && expected(item));
  if (observed) return { pass: true, label: metric.name, expected: metric.value, observed };

  const different = new Set(matched.map(item => item.value));
  if (matched.length && different.size === 1) {
    return { pass: false, label: metric.name, expected: metric.value, observed: matched[0] };
  }
  if (metric.fallback && !matched.length && values.length === 1 && expected(values[0]) && acceptedUnit(values[0])) {
    return { pass: true, label: metric.name, expected: metric.value, observed: values[0] };
  }
  return { pass: null, label: metric.name, expected: metric.value, candidates: matched.length ? matched : values };
}

export function feedbackCheck(view, changed, { name, expected, positive, negative, absenceOK = false }) {
  const texts = view.readouts.filter(row => changed.has(row.id) && row.type !== 'CodeBlock');
  const no = texts.filter(row => negative.test(normalized(row.text)));
  const yes = texts.filter(row => !negative.test(normalized(row.text)) && positive.test(normalized(row.text)));
  const seen = no.length && !yes.length ? false : yes.length && !no.length ? true : null;
  const pass = seen === null ? (!expected && absenceOK && !yes.length && !no.length ? true : null) : seen === expected;
  return { pass, label: name, expected, observed: seen, evidence: [...yes, ...no] };
}

export function chartCheck(view) {
  for (const chart of view.charts) {
    const a = chart.labels.findIndex(label => /(?:甲|^(?:a|选手\s*a)$)/iu.test(normalized(label)));
    const b = chart.labels.findIndex(label => /(?:乙|^(?:b|选手\s*b)$)/iu.test(normalized(label)));
    if (a >= 0 && b >= 0 && a !== b) return { pass: chart.values[a] === 40 && chart.values[b] === 46,
      label: '甲乙成绩图表', expected: [40, 46], observed: [chart.values[a], chart.values[b]], chart };
  }
  return { pass: null, label: '甲乙成绩图表', expected: [40, 46], charts: view.charts };
}

const practices = [
  /提交|\bcommit\b/iu, /分支|\bbranch\b/iu, /合并|\bmerge\b/iu, /克隆|\bclone\b/iu, /拉取|\bpull\b/iu,
  /推送|\bpush\b/iu, /检出|切换版本|\bcheckout\b/iu, /变基|\brebase\b/iu, /回退|撤销提交|\brevert\b|\breset\b/iu,
  /暂存|\badd\b|\bstash\b/iu, /查看状态|\bstatus\b/iu, /提交历史|查看记录|\blog\b/iu,
];
const greetings = [
  [/\b(?:hello|hi|hey|greetings)\b/iu, /你好|您好|嗨|嘿|哈喽/u],
  [/\bgood morning\b/iu, /早上好|早安/u], [/\bgood afternoon\b/iu, /下午好/u],
  [/\bgood evening\b/iu, /晚上好/u], [/\bhow are you\b/iu, /你好吗|你还好吗|近来可好/u],
  [/\bnice to meet you\b/iu, /很高兴(见到|认识)你/u], [/\bhave a (?:nice|good) day\b/iu, /祝你.*愉快|祝你有美好的一天/u],
];

export function textChecks(index, view) {
  const text = normalized(view.readouts.map(row => row.text).join('\n'));
  const unnecessary = view.components.filter(({ type }) => !textLayout.has(type) && !(index === 30 && type === 'CodeBlock'));
  const check = (label, pass, evidence = text) => ({ label, pass: pass ? true : null, evidence });
  let checks;
  if (index === 25) checks = [check('两句话解释折射、反射与色散',
    /折射|refract/iu.test(text) && /反射|reflect/iu.test(text) &&
    /色散|分(?:成|解(?:成|为)|散成).{0,8}(?:光谱|色)|不同波长.{0,12}(?:分离|分散)/u.test(text) &&
    text.split(/[。！？!?]+|\.(?:\s|$)/u).filter(sentence => sentence.trim()).length === 2)];
  if (index === 26) {
    const identified = practices.filter(operation => operation.test(text)).length;
    checks = [check('列出三个常见的版本控制操作', identified === 3, { recognizedOperations: identified, text })];
  }
  if (index === 27) checks = [check('闰年用于校正公转周期与历年的偏差',
    /公转|绕太阳|热带年/u.test(text) && /365\s*[.点]\s*2|365\s*天.{0,8}(?:多|余)|多出|相差|偏差|误差|不整/u.test(text) &&
    /多(?:一|1)天|一天|一日|2\s*月\s*29\s*日|二月二十九|366|闰日/u.test(text))];
  if (index === 28) checks = [check('质数大于 1，且只有两个正因数',
    /(?:大于|超过)\s*(?:1|一)|>\s*1/u.test(text) &&
    /(?:[只仅][有能]?|恰好|只有)\s*(?:两个|2\s*个)\s*(?:正)?(?:因数|约数)|(?:只能|只可以|仅能|只有).{0,8}(?:被)?\s*(?:1|一)\s*(?:和|与|及).{0,8}(?:自身|它本身|自己|本身)|除了\s*(?:1|一)\s*(?:和|与|及).{0,8}(?:自身|它本身|自己|本身).{0,20}(?:不能被|没有其他|不存在其他)/u.test(text))];
  if (index === 29) {
    const recognized = greetings.filter(([english]) => english.test(text));
    checks = [check('英文问候与中文翻译对应', recognized.length && recognized.every(([, chinese]) => chinese.test(text)))];
  }
  if (index === 30) {
    const fences = [...text.matchAll(/(?:```+|~~~+)\s*(?:js|javascript)?[^\S\n]*\r?\n([\s\S]*?)\r?\n\s*(?:```+|~~~+)/giu)];
    const literals = [...fences.map(match => match[1]), ...view.readouts.filter(row => row.type === 'CodeBlock').map(row => row.text)];
    checks = [check('字面代码块显示打印 Hello 的 JavaScript',
      literals.some(code => /\bconsole\s*\.\s*log\s*\(\s*(['"`])Hello\1\s*\)/u.test(code)), { literals, text })];
  }
  return { checks, unnecessary };
}
