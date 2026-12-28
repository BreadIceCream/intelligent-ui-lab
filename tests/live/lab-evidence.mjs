// 只读观察值，不替生成代码修正浮点数、换算币种或推导缺失字段。
function unique(values) {
  return values.length === 1 && Number.isFinite(values[0]) ? values[0] : null;
}

// 只取明确标注的字段。忽略用制表符连接的对照表、正文和备注中的孤立数字。
function fields(text) {
  const result = { tasks: [], cost: [], minutes: [] };
  const lines = text.split(/[\n;；]/).map(line => line.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const match = /^(任务数(?:量)?|(?:预计|预估|并发折算)?总?(?:费用|成本|耗时))[:： ]*(.*)$/.exec(lines[i]);
    if (!match || lines[i].includes('\t')) continue;
    const [, label, inline] = match;
    const value = (inline || lines[i + 1] || '').trim();
    const key = label.startsWith('任务') ? 'tasks' : label.endsWith('耗时') ? 'minutes' : 'cost';
    const number = key === 'tasks' ? /^(-?\d+)\s*项?$/.exec(value)
      : key === 'minutes' ? /^(-?\d+(?:\.\d+)?)\s*(?:分钟|min)$/i.exec(value)
      : /^\$?\s*(-?\d+(?:\.\d+)?)\s*(?:美元)?$/.exec(value);
    if (number) result[key].push(Number(number[1]));
  }
  return { tasks: unique(result.tasks), cost: unique(result.cost), minutes: unique(result.minutes) };
}

export function readLabMetrics(text) {
  const { cost, minutes } = fields(text);
  return { cost, minutes };
}

function copyFields(text) {
  if (!text.trimStart().startsWith('{')) return fields(text);
  let data;
  try { data = JSON.parse(text); } catch { return { tasks: null, cost: null }; }
  const from = (record, keys) => record && typeof record === 'object'
    ? keys.filter(key => Object.hasOwn(record, key)).map(key => record[key]) : [];
  const lookup = keys => unique([data, data.config, data.result].flatMap(record => from(record, keys)));
  return { tasks: lookup(['tasks', 'taskCount', '任务数']), cost: lookup(['totalCost', 'cost', '总费用']) };
}

function equals(actual, expected) {
  return actual == null ? null : actual === expected;
}

// 有确切反例时保留失败。其余字段不完整时，不能断言全部成立。
function both(a, b) {
  if (a === false || b === false) return false;
  return a === true && b === true ? true : null;
}

export function meetsLabTarget({ cost, minutes }) {
  return both(equals(cost, 18.48), equals(minutes, 82.5));
}

export function assessLab({ tasks, text = '', checklist, copied }) {
  const display = readLabMetrics(text);
  const reached = equals(tasks?.actual, 110);
  const adjusted = reached && tasks.initial !== tasks.actual;
  const changed = checklist ? checklist.before === 0 && checklist.after === 1 : null;
  // undefined 表示没有点击，null 表示已点击但未观察到本次写入。
  const written = copied === undefined ? null : typeof copied === 'string' && copied.length > 0;
  const copy = written ? copyFields(copied) : null;
  const comparable = adjusted && copy;
  const amount = copy?.cost;
  const numerical = amount == null ? null : Math.abs(amount - 18.48) <= 4 * Number.EPSILON * 18.48;
  return {
    display, copy,
    checks: {
      labDefaultTasks: equals(tasks?.initial, 100),
      labTargetReached: reached,
      labCostAndDuration: adjusted ? meetsLabTarget(display) : null,
      labChecklistToggled: changed,
      labChecklistCountUpdated: both(changed, equals(checklist?.count, 1)),
      labChecklistProgress: both(changed, equals(checklist?.progress, 25)),
      labClipboardWritten: written,
      labCopyIncludesCurrentTaskAndCost: comparable ? both(equals(copy.tasks, 110), equals(amount, 18.48)) : null,
      labCopiedNumbersMatch: comparable ? both(equals(copy.tasks, 110), numerical) : null,
    },
  };
}
