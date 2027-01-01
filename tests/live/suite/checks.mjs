function normalized(text) {
  return text.replace(/[！-～]/gu, character => String.fromCharCode(character.charCodeAt(0) - 0xfee0))
    .replace(/\r\n?/gu, '\n').replaceAll('−', '-').replaceAll('℃', '°C').replaceAll('℉', '°F');
}

function literal(text) {
  return normalized(text).trim().split(/\s+/u).map(word => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('\\s+');
}

const word = String.raw`[\p{L}\p{N}\p{M}_-]`;

function visiblePhrase(text, phrase) {
  return new RegExp(`(?<!${word})${literal(phrase)}(?!${word})`, 'u').test(text);
}

function normalizedExactText(text) {
  return normalized(text).replace(/[｡､｢｣]/gu, character => character.normalize('NFKC'))
    .trim().replace(/[。.]$/u, '').trimEnd()
    // 中文及标点周围的空白可用于排版，保留拉丁词和数字之间的间隔。
    .replace(/(?<=[\p{Script=Han}\p{P}])\s+|\s+(?=[\p{Script=Han}\p{P}])/gu, '')
    .replace(/\s+/gu, ' ');
}

const number = String.raw`[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)`;
const recordEnd = String.raw`[^\S\n]*\.?[^\S\n]*(?=\n|$)`;
const possibleReading = /^\s*(?:[¥$€£]\s*)?[+-]?(?:\d|\.\d)/u;
const unitContinuation = /^\s*[/·^²³%]/u;
const unconfirmed = issue => ({ pass: null, issue });
const failed = issue => ({ pass: false, issue });

function checkMetric(clauses, { label, value, unit, tolerance = 0 }) {
  const normalizedLabel = normalized(label).trim();
  const adjacentNumber = /\p{Script=Han}$/u.test(normalizedLabel) ? String.raw`|[\d.+-]` : '';
  const start = new RegExp(`^[^\\S\\n]*(?:[•*-][^\\S\\n]+)?${literal(label)}(?=$|\\s|[:=(为是]${adjacentNumber})`, 'gmu');
  const separator = String.raw`\s*(?:[:=为是]\s*)?`;
  // 标签也会出现在标题、文字说明和表达式里。先按直接给出的数值定位，
  // 不按期望值或单位筛选，否则一项错误读数可能会被另一项正确读数掩盖。
  const startsAmount = new RegExp(`^${separator}(?:\\([^()\\d\\n]+\\)${separator})?(?:[¥$€£]\\s*)?${number}`, 'u');
  const readings = clauses.flatMap((clause, index) => [...clause.matchAll(start)].map(match => ({
    tail: clause.slice(match.index + match[0].length),
    next: clauses[index + 1] ?? '',
  }))).filter(({ tail }) => startsAmount.test(tail));

  if (readings.length === 0) return unconfirmed(`未观察到明确的数值读数「${label}」`);
  if (readings.length > 1) return unconfirmed(`「${label}」有多处数值读数，无法确认唯一结果`);

  const unitPattern = normalized(unit).split('/').map(literal).join('\\s*/\\s*');
  const unitAfterNumber = unit ? `(?:${unitPattern}|\\(\\s*${unitPattern}\\s*\\))` : '';
  const suffix = new RegExp(`^${separator}(${number})\\s*${unitAfterNumber}${recordEnd}`, 'u');
  const parenthesized = unit ? new RegExp(`^\\s*\\(\\s*${unitPattern}\\s*\\)${separator}(${number})${recordEnd}`, 'u') : undefined;
  const [{ tail, next }] = readings;
  const reading = suffix.exec(tail) ?? parenthesized?.exec(tail);
  if (!reading) return unconfirmed(`无法确认「${label}」的独立数值和单位「${unit}」`);

  // 只接受一个独立读数。贴在其后的数字列表可能是同一标签的多个候选结果。
  const remainder = tail.slice(reading[0].length);
  if (possibleReading.test(remainder) || (!remainder.trim() && possibleReading.test(next))) {
    return unconfirmed(`「${label}」后有多个数值，无法确认唯一结果`);
  }
  if (unitContinuation.test(remainder)) return failed(`「${label}」显示的单位与「${unit}」不一致`);
  const actual = Number(reading[1].replaceAll(',', ''));
  if (!Number.isFinite(actual)) return unconfirmed(`无法读取「${label}」的有限数值`);
  if (!Object.is(Math.sign(actual), Math.sign(value)) ||
      actual < value - tolerance || actual > value + tolerance) {
    return failed(`「${label}」观察到 ${reading[1]} ${unit}，期望 ${value} ${unit}`.trimEnd());
  }
}

function sameSequence(actual, expected, equals) {
  return Array.isArray(actual) && actual.length === expected.length &&
    expected.every((value, index) => equals(actual[index], value));
}

function checkChart(charts, expected) {
  if (!Array.isArray(charts)) return unconfirmed('缺少可见图表观察记录');
  const normalizeLabel = label => normalized(label).trim().replace(/\s+/gu, ' ');
  const expectedLabels = expected.labels.map(normalizeLabel);
  const labeled = charts.filter(chart => Array.isArray(chart?.labels) && chart.labels.every(label => typeof label === 'string'))
    .map(({ labels, values }) => ({ labels: labels.map(normalizeLabel), values }));
  const matched = labeled.filter(chart => sameSequence(chart.labels, expectedLabels, Object.is));
  if (matched.length === 0) {
    const sorted = expectedLabels.toSorted();
    const reordered = labeled.filter(chart => sameSequence(chart.labels.toSorted(), sorted, Object.is));
    if (reordered.length === 1) return failed('图表标签顺序与登记结果不一致');
    return unconfirmed('未观察到标签及顺序一致的完整图表');
  }
  if (matched.length > 1) return unconfirmed('有多张图表匹配标签，无法确认唯一结果');
  const { values } = matched[0];
  if (!Array.isArray(values) || values.length !== expected.values.length || !values.every(Number.isFinite)) {
    return unconfirmed('缺少完整的图表数值观察记录');
  }
  if (!sameSequence(values, expected.values, Object.is)) return failed('图表数值与登记结果不一致');
}

export function checkStep(expect, observation) {
  const { metrics = [], has = [], absent = [], exactText, iconPath, chart } = expect;
  const issues = [];
  let pass = true;
  const record = result => {
    if (!result) return;
    issues.push(result.issue);
    if (pass !== false) pass = result.pass;
  };
  const checksText = metrics.length || has.length || absent.length || exactText !== undefined;
  if (!checksText && !iconPath && !chart) record(unconfirmed('未登记业务判据'));

  if (checksText) {
    if (typeof observation?.text !== 'string') {
      record(unconfirmed('缺少独立可见正文观察记录'));
    } else {
      const text = normalized(observation.text);
      // 两边紧接数字的逗号保留给千位分组；分组是否合法由数值格式校验。
      const clauses = text.split(/(?<!\d),|,(?!\d)|[;、。!|]/u).filter(clause => clause.trim());
      for (const metric of metrics) {
        record(checkMetric(clauses, metric));
      }
      for (const phrase of has) {
        if (!visiblePhrase(text, phrase)) record(unconfirmed(`未观察到独立文字「${phrase}」`));
      }
      for (const phrase of absent) {
        if (visiblePhrase(text, phrase)) record(failed(`仍可见文字「${phrase}」`));
      }
      if (exactText !== undefined) {
        const expected = normalizedExactText(exactText);
        if (!expected) record(unconfirmed('未登记完整文字答案'));
        else if (normalizedExactText(observation.text) !== expected) record(failed('完整可见正文与登记答案不一致'));
      }
    }
  }

  if (iconPath && observation?.iconPath !== true) record(unconfirmed('未观察到可见的自绘路径图标'));
  if (chart) record(checkChart(observation?.charts, chart));
  return { pass, issues };
}
