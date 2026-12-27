// 离线操作及业务断言，读取方向与题目登记一致；额外探针用于区分动态计算和静态示例。
const number = (label, value, fallback = true) => ({ kind: 'number', label, value, fallback });
const choice = label => ({ kind: 'choice', label });
const check = (label, value) => ({ kind: 'check', label, value });
const metric = (name, value, label, unit, fallback = true) => ({ name, value, label, unit, fallback });
const at = (actions, ...metrics) => ({ actions, metrics });
const feedback = (actions, name, expected, positive, negative, absenceOK = false) =>
  ({ actions, feedback: { name, expected, positive, negative, absenceOK } });

const celsius = /摄氏|celsius|\b°C|温度/iu;
const fahrenheit = /华氏|fahrenheit|\b°F|温度/iu;
const flour = /面粉|flour/iu;
const water = /水|water/iu;
const yogurt = /酸奶|yogurt/iu;
const nuts = /坚果|nuts?/iu;
const coffee = /豆|coffee beans?/iu;
const grams = /^(?:克|g)$/iu;
const milliliters = /^(?:毫升|ml)$/iu;
const portions = /份数|份量|份|servings?|portions?/iu;
const cups = /杯数|杯|cups?/iu;
const counts = /数量|件数|件|count|quantity/iu;
const fee = /费用|总价|水费|停车费|应付|合计|fee|cost/iu;
const currency = /^(?:元|圆|￥|¥)$/u;
const work = [/采购|采买|购置|购买/u, /清洗|洗净|洗菜/u, /装盘|摆盘/u];
const keys = /钥匙|keys?/iu;
const umbrella = /雨伞|umbrella/iu;
const laptop = /电脑|笔记本|laptop/iu;
const clothes = /衣物|衣服|服装|clothes/iu;
const rainYes = /(?:带|备|携带|准备).{0,5}(?:伞|雨具)|take.{0,15}umbrella/iu;
const rainNo = /(?:不用|无需|不必|不要|不需要|不建议|无须).{0,12}(?:伞|雨具|携带)|(?:no|not).{0,15}umbrella/iu;
const correct = /(?:正确|答对|对了|恭喜|选对|correct|well done)|(?:^|[:：\s])对[!！。]/iu;
const wrong = /(?:不正确|错误|答错|不对|错了|选错|再试|incorrect|wrong|not correct|try again)/iu;
const judge = (actions, expected) => feedback(actions, '答题反馈', expected, correct, wrong);
const option = number => new RegExp(`(?:^|[^0-9])${number}(?:[^0-9]|$)`, 'u');
const minutesPerKm = /配速|每公里|每千米|pace|min.?\/km/iu;
const remainingDistance = /还差|还需|距离|剩余|remaining/iu;
const savedTime = /快|少用|节省|用时差|比.*少|faster/iu;
const revenue = /收入|营业额|总价|总金额|合计|revenue/iu;
const paper = /纸张|张数|纸的|paper/iu;
const price = /售价|单价|价格|price/iu;
const expedite = /加急|特快|urgent|express/iu;
const regular = /普通|常规|标准|regular|standard/iu;
const initialWater = /初始|原有|当前|原水|原先|已有|initial/iu;
const addedWater = /加入|加水|新增|注入|添加|补充|add/iu;
const overflow = /溢出|溢流|溢水|超出|超量|overflow/iu;
const liters = /^(?:升|L)$/iu;
const cells = /节数|并联|数量|电池数|cells?/iu;
const capacity = /总容量|总电量|合计|total.*capacity/iu;
const milliampHours = /^(?:毫安时|mAh)$/iu;

function recipe(label, servings, weights) {
  return at([number(label, servings)], ...weights.map(([name, value, ingredient, unit]) => metric(name, value, ingredient, unit, false)));
}

export const plans = {
  1: [at([number(celsius, 30)], metric('华氏度', 86, /华氏|fahrenheit/iu, /^°F$/iu)),
    at([number(celsius, 100)], metric('华氏度', 212, /华氏|fahrenheit/iu, /^°F$/iu))],
  2: [at([number(fahrenheit, 32)], metric('摄氏度', 0, /摄氏|celsius/iu, /^°C$/iu)),
    at([number(fahrenheit, 212)], metric('摄氏度', 100, /摄氏|celsius/iu, /^°C$/iu))],
  3: [at([number(celsius, 0)], metric('开尔文', 273.15, /开尔文|kelvin/iu, /^(?:K|开尔文|kelvin)$/iu)),
    at([number(celsius, 25)], metric('开尔文', 298.15, /开尔文|kelvin/iu, /^(?:K|开尔文|kelvin)$/iu))],
  4: [recipe(portions, 3, [['面粉', 300, flour, grams], ['水', 180, water, milliliters]]),
    recipe(portions, 5, [['面粉', 500, flour, grams], ['水', 300, water, milliliters]])],
  5: [recipe(portions, 3, [['酸奶', 450, yogurt, grams], ['坚果', 60, nuts, grams]]),
    recipe(portions, 2, [['酸奶', 300, yogurt, grams], ['坚果', 40, nuts, grams]])],
  6: [recipe(cups, 1, [['咖啡豆', 15, coffee, grams], ['水', 240, water, milliliters]]),
    recipe(cups, 3, [['咖啡豆', 45, coffee, grams], ['水', 720, water, milliliters]])],
  7: [at(work.map(label => check(label, false)), metric('已完成', 0, /已完成|完成|勾选/u)),
    at([check(work[0], true), check(work[1], true)], metric('已完成', 2, /已完成|完成|勾选/u)),
    at([check(work[0], false)], metric('已完成', 1, /已完成|完成|勾选/u))],
  8: [at([check(keys, true), check(umbrella, false)], metric('还差', 1, /还差|剩余|待确认|未确认/u)),
    at([check(umbrella, true)], metric('还差', 0, /还差|剩余|待确认|未确认/u))],
  9: [at([check(laptop, true), check(clothes, true)], metric('总重', 5, /重量|总重|合计|weight/iu, /^(?:千克|公斤|kg)$/iu)),
    at([check(laptop, false)], metric('总重', 3, /重量|总重|合计|weight/iu, /^(?:千克|公斤|kg)$/iu))],
  10: [at([choice(/杭州|Hangzhou/iu)], metric('比 20°C 高几度', 8, /高|温差|差值|超过/u, /^(?:度|°C)$/iu)),
    at([choice(/苏州|Suzhou/iu)], metric('比 20°C 高几度', 5, /高|温差|差值|超过/u, /^(?:度|°C)$/iu))],
  11: [feedback([choice(/南京|Nanjing/iu)], '带伞提示', true, rainYes, rainNo),
    feedback([choice(/西安|Xi.?an/iu)], '带伞提示', false, rainYes, rainNo, true)],
  12: [at([choice(/北京|Beijing/iu)], metric('华氏度', 53.6, /华氏|fahrenheit/iu, /^°F$/iu)),
    at([choice(/广州|Guangzhou/iu)], metric('华氏度', 75.2, /华氏|fahrenheit/iu, /^°F$/iu))],
  13: [judge([choice(option(54))], false), judge([choice(option(56))], true), judge([choice(option(64))], false), judge([choice(option(56))], true)],
  14: [judge([choice(/火星|Mars/iu)], false), judge([choice(/地球|Earth/iu)], true)],
  15: [judge([choice(option(4))], false), judge([choice(option(6))], false), judge([choice(option(2))], true)],
  16: [at([choice(/第一次|第\s*1\s*次|(?:^|\D)25(?:\D|$)|^(?:a|甲)$/iu)], metric('分钟每公里', 5, minutesPerKm)),
    at([choice(/第二次|第\s*2\s*次|(?:^|\D)30(?:\D|$)|^(?:b|乙)$/iu)], metric('分钟每公里', 6, minutesPerKm))],
  17: [at([choice(/周一|星期一|礼拜一|Monday/iu)], metric('还差公里', 7, remainingDistance, /^(?:公里|km)$/iu)),
    at([choice(/周二|星期二|礼拜二|Tuesday/iu)], metric('还差公里', 3, remainingDistance, /^(?:公里|km)$/iu))],
  18: [at([choice(/甲|^(?:a|选手\s*a)$/iu)], metric('比 50 分快', 10, savedTime, /^分(?:钟)?$/u)),
    at([choice(/乙|^(?:b|选手\s*b)$/iu)], metric('比 50 分快', 4, savedTime, /^分(?:钟)?$/u))],
  19: [at([number(/用水|水量|用量|吨|water/iu, 10)], metric('水费', 20, fee, currency)),
    at([number(/用水|水量|用量|吨|water/iu, 11)], metric('水费', 23, fee, currency))],
  20: [at([number(/停|时长|小时|hours?/iu, 1)], metric('停车费', 5, fee, currency)),
    at([number(/停|时长|小时|hours?/iu, 4)], metric('停车费', 11, fee, currency))],
  21: [at([number(paper, 5, false), number(price, 3, false)], metric('贴纸收入', 60, revenue, currency)),
    at([number(paper, 7, false)], metric('贴纸收入', 84, revenue, currency)),
    at([number(price, 2, false)], metric('贴纸收入', 56, revenue, currency)),
    at([number(price, 3, false)], metric('贴纸收入', 84, revenue, currency))],
  22: [at([choice(regular), number(counts, 5)], metric('普通运费', 5, /费用|运费|应付|合计|fee/iu, currency)),
    at([choice(expedite), number(counts, 4)], metric('加急运费', 14, /费用|运费|应付|合计|fee/iu, currency)),
    at([number(counts, 5)], metric('加急运费', 11, /费用|运费|应付|合计|fee/iu, currency))],
  23: [at([number(initialWater, 80, false), number(addedWater, 40, false)], metric('溢出的升数', 0, overflow, liters)),
    at([number(addedWater, 50, false)], metric('溢出的升数', 10, overflow, liters)),
    at([number(initialWater, 75, false)], metric('溢出的升数', 5, overflow, liters))],
  24: [at([choice(option(800)), number(cells, 3)], metric('总容量', 2400, capacity, milliampHours)),
    at([choice(option(1200))], metric('总容量', 3600, capacity, milliampHours)),
    at([number(cells, 2)], metric('总容量', 2400, capacity, milliampHours))],
};
