import { expect } from '@playwright/test';

const controlTimeout = 5000;
const updateTimeout = 800;
const increaseName = /^(?:增加|增大|加一|increase|increment|\+|＋)/iu;
const decreaseName = /^(?:减少|减小|减一|decrease|decrement|-|−|－)/iu;
const preparationName = /准备|预检|开跑前|(?:运行|启动|执行|上线)前|(?:检查|核对)清单|清单(?:进度|完成)|preparation|preflight|readiness|checklist/iu;

const visible = (locator) => locator.filter({ visible: true });

async function enabled(locator) {
  const matches = await visible(locator).all();
  const states = await Promise.all(matches.map(match => match.isEnabled()));
  return matches.filter((_, index) => states[index]);
}

export function recordPreviewErrors(page, errors) {
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  // 按需加载失败常由 Suspense 边界接管，不一定触发 pageerror。
  const reported = new Set();
  const note = (request, detail) => {
    if (!['script', 'stylesheet'].includes(request.resourceType())) return;
    const url = new URL(request.url());
    if (url.hostname !== '127.0.0.1') return;
    const key = url.pathname;
    if (reported.has(key)) return;
    reported.add(key);
    errors.push(`asset: ${detail} ${key}`);
  };
  page.on('response', response => {
    if (response.status() >= 400) note(response.request(), `HTTP ${response.status()}`);
  });
  page.on('requestfailed', request => note(request, 'load failed'));
}

export async function waitForControls(preview, timeout = controlTimeout) {
  try {
    await visible(preview.locator('.iui-control-pending')).first().waitFor({ state: 'hidden', timeout });
  } catch (cause) {
    if (cause.name !== 'TimeoutError') throw cause;
    throw new Error(`等待预览控件挂载超时（${timeout} ms），仍有可见控件占位`, { cause });
  }
}

// RuntimeTree 会立即回显输入。只用控件外的读数、表格与图形变化作为联动证据。
// 观察条件不含目标答案。若一直不变，返回现场的读数，交给各题原有判据评估。
export async function readResults(preview, before, timeout = 2000) {
  return preview.evaluate((root, { before, timeout }) => {
    const read = () => Array.from(root.querySelectorAll('.iui-value, .iui-chart-data, table tbody, output, progress, [role="progressbar"]'))
      .filter(node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'
        && !node.closest('.iui-slider, .iui-stepper, .iui-range-control, .iui-number-input'))
      .map(node => ({ text: node.textContent?.trim() ?? '', value: node.getAttribute('aria-valuenow') ?? node.getAttribute('value') }));
    const current = read();
    if (!before || JSON.stringify(current) !== before) return current;
    return new Promise(resolve => {
      const finish = values => {
        clearTimeout(timer);
        observer.disconnect();
        resolve(values);
      };
      const observer = new MutationObserver(() => {
        const next = read();
        if (JSON.stringify(next) !== before) finish(next);
      });
      const timer = setTimeout(() => finish(read()), timeout);
      observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['value', 'aria-valuenow'] });
    });
  }, { before: before === undefined ? null : JSON.stringify(before), timeout }, { timeout: timeout + controlTimeout });
}

function finiteNumber(raw) {
  const value = raw?.trim().replaceAll(',', '').replaceAll('−', '-');
  return value && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))
    ? Number(value) : null;
}

async function readNumber(locator, kind) {
  const raw = kind === 'stepper' ? await locator.innerText({ timeout: controlTimeout }) : await locator.evaluate(element => {
    const announced = element.getAttribute('aria-valuenow');
    if (announced !== null) return announced;
    // React synchronizes the range value attribute from its controlled prop, independent of
    // the DOM property that changes immediately when the range receives keyboard input.
    if (element.matches('input[type="range"]') && element.closest('.iui-slider')) return element.getAttribute('value');
    return element.value;
  }, undefined, { timeout: controlTimeout });
  const value = finiteNumber(raw);
  if (value === null) throw new Error(`${kind} 没有可读取的受控数值`);
  return value;
}

async function findNumberControl(preview, name) {
  const [sliders, spinbuttons, groups] = await Promise.all([
    enabled(preview.getByRole('slider', { name })),
    enabled(preview.getByRole('spinbutton', { name })),
    enabled(preview.getByRole('group', { name })),
  ]);
  const controls = sliders.map(locator => ({ kind: 'slider', locator }));
  for (const locator of spinbuttons) {
    if (await locator.isEditable({ timeout: controlTimeout })) controls.push({ kind: 'spinbutton', locator });
  }
  for (const group of groups) {
    const locator = visible(group.locator('output'));
    const increase = visible(group.getByRole('button', { name: increaseName }));
    const decrease = visible(group.getByRole('button', { name: decreaseName }));
    if (await locator.count() !== 1 || await increase.count() !== 1 || await decrease.count() !== 1) continue;
    if (await increase.isEnabled() || await decrease.isEnabled()) controls.push({ kind: 'stepper', locator, increase, decrease });
  }
  if (controls.length !== 1) {
    throw new Error(`无法唯一识别匹配 ${name} 的可用数值控件（找到 ${controls.length} 个）`);
  }
  return controls[0];
}

export async function readNumberTarget(preview, labelRegExp) {
  const { kind, locator } = await findNumberControl(preview, labelRegExp);
  return { kind, actual: await readNumber(locator, kind) };
}

export async function setNumberTarget(preview, labelRegExp, target, { onFirstChange } = {}) {
  if (!Number.isFinite(target)) throw new Error('目标值必须是有限数值');
  const control = await findNumberControl(preview, labelRegExp);
  const { kind, locator } = control;
  const initial = await readNumber(locator, kind);
  const result = { kind, initial, actual: initial };
  if (initial === target) return result;

  let reported = false;
  async function observe(previous) {
    let actual = await readNumber(locator, kind);
    if (actual === previous) {
      await expect.poll(() => readNumber(locator, kind), { timeout: updateTimeout }).not.toBe(previous).catch(() => {});
      actual = await readNumber(locator, kind);
    }
    result.actual = actual;
    if (!reported && actual !== initial && onFirstChange) {
      reported = true;
      await onFirstChange({ ...result });
    }
    return actual;
  }

  if (kind === 'spinbutton') {
    await locator.press('ControlOrMeta+a', { timeout: controlTimeout });
    await locator.page().keyboard.insertText(String(target));
    await locator.press('Tab', { timeout: controlTimeout });
    await observe(initial);
    return result;
  }

  const increasing = target > initial;
  if (kind === 'slider') {
    const boundary = finiteNumber(await locator.evaluate((element, up) =>
      element.getAttribute(up ? 'aria-valuemax' : 'aria-valuemin') ??
      element.getAttribute(up ? 'max' : 'min') ?? (element.type === 'range' ? (up ? '100' : '0') : null),
    increasing, { timeout: controlTimeout }));
    if (boundary !== null && (increasing ? target >= boundary : target <= boundary)) {
      await locator.press(increasing ? 'End' : 'Home', { timeout: controlTimeout });
      await observe(initial);
      return result;
    }
  }

  let previous = initial;
  for (let step = 0; step < 100; step += 1) {
    if (kind === 'slider') {
      await locator.press(increasing ? 'ArrowRight' : 'ArrowLeft', { timeout: controlTimeout });
    } else {
      const button = increasing ? control.increase : control.decrease;
      if (!await button.isEnabled()) {
        if (step === 0) throw new Error(`匹配 ${labelRegExp} 的步进控件无法向目标方向操作`);
        break;
      }
      await button.click({ timeout: controlTimeout });
    }
    const actual = await observe(previous);
    if (increasing ? actual <= previous || actual >= target : actual >= previous || actual <= target) break;
    previous = actual;
  }
  return result;
}

// 在终态采集中同时核对即时回显和联动后读回的输入。流中的首次操作单独计时。
export async function changeAndMeasure(preview, name, target, options) {
  const before = await readResults(preview);
  const result = await setNumberTarget(preview, name, target, options);
  if (!before.length || result.actual === result.initial) return result;
  const after = await readResults(preview, before);
  return {
    ...result, inputEcho: result.actual,
    actual: (await readNumberTarget(preview, name)).actual,
    readoutChanged: JSON.stringify(after) !== JSON.stringify(before),
  };
}

export async function selectAnalysis(preview, labelRegExp) {
  const [tabs, radios] = await Promise.all([
    enabled(preview.getByRole('tab', { name: labelRegExp })),
    enabled(preview.getByRole('radio', { name: labelRegExp })),
  ]);
  if (tabs.length + radios.length !== 1) {
    throw new Error(`无法唯一识别匹配 ${labelRegExp} 的可用分析选项（找到 ${tabs.length + radios.length} 个）`);
  }
  const kind = tabs.length ? 'tab' : 'radio';
  const option = tabs[0] ?? radios[0];
  await option.click({ timeout: controlTimeout });
  const selection = expect(option, `分析选项 ${labelRegExp} 未选中`);
  if (kind === 'tab') await selection.toHaveAttribute('aria-selected', 'true', { timeout: controlTimeout });
  else await selection.toBeChecked({ timeout: controlTimeout });
  const label = await option.evaluate(element => {
    const reference = element.getAttribute('aria-labelledby')?.split(/\s+/)
      .map(id => element.ownerDocument.getElementById(id)?.innerText).filter(Boolean).join(' ');
    const native = Array.from(element.labels ?? [], item => item.innerText).join(' ');
    return (reference || element.getAttribute('aria-label') || native || element.innerText || '').trim();
  });
  return { kind, label, selected: true };
}

async function findPreparation(preview) {
  const matches = await preview.evaluate((root, { source, flags }) => {
    const named = new RegExp(source, flags);
    const checkbox = '[role="checkbox"], input[type="checkbox"]:not([role])';
    const heading = 'h1,h2,h3,h4,h5,h6,[role="heading"],legend';
    const progress = 'progress,[role="progressbar"]';
    const section = '[role="group"],[role="region"],fieldset,section[aria-label],section[aria-labelledby]';
    const announcement = `${heading},${progress},${section}`;
    const boundary = 'hr,[role="separator"],button,input:not([type="checkbox"]),select,textarea,[role="switch"]';
    const isVisible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible' &&
      !node.closest('[aria-hidden="true"], [inert]');
    const boxes = [...root.querySelectorAll(checkbox)].filter(isVisible);
    const inBlock = block => boxes.filter(box => block.contains(box));
    const name = node => {
      const references = node.getAttribute('aria-labelledby')?.split(/\s+/)
        .map(id => node.ownerDocument.getElementById(id)?.innerText).filter(Boolean).join(' ');
      const own = node.matches(heading) ? node.innerText : '';
      const native = Array.from(node.labels ?? [], label => label.innerText).join(' ');
      return references || node.getAttribute('aria-label') || native || own;
    };
    const scope = element => {
      if (element === root) return null;
      const path = [];
      for (let node = element; node !== root; node = node.parentElement) {
        const position = Array.from(node.parentElement.children).indexOf(node) + 1;
        path.unshift(`:nth-child(${position})`);
      }
      return [':scope', ...path].join(' > ');
    };
    const groups = new Map();
    function record(group, evidence) {
      const key = inBlock(group).map(box => boxes.indexOf(box)).join(',');
      const recorded = groups.get(key) ?? { group, evidence: new Set() };
      if (group.contains(recorded.group)) recorded.group = group;
      evidence.forEach(node => recorded.evidence.add(node));
      groups.set(key, recorded);
    }

    const anchors = [...root.querySelectorAll(announcement)];
    if (root.matches(announcement)) anchors.unshift(root);
    const containsOnlyPreparationTitles = () => [...root.querySelectorAll(`${heading},${section}`)]
      .filter(isVisible).map(name).filter(Boolean).every(title => named.test(title));
    for (const anchor of anchors) {
      if (!isVisible(anchor) || !named.test(name(anchor))) continue;
      if (anchor === root && boxes.length === 4) {
        record(root, [root]);
        continue;
      }
      for (let block = anchor; block !== root; block = block.parentElement) {
        const count = inBlock(block).length;
        if (count === 4) {
          record(block, [block]);
          break;
        }
        if (count > 0) break;
        const parent = block.parentElement;
        const parentCount = inBlock(parent).length;
        if (parent === root && parentCount === 4 && containsOnlyPreparationTitles()) {
          record(root, [root]);
          break;
        }
        if (parentCount === 0 || (parentCount === 4 && parent !== root)) continue;

        // A flat answer can place a heading, progress and checkbox grid as adjacent blocks.
        // Stop at the next unrelated heading, separator or interactive group.
        for (const direction of ['previousElementSibling', 'nextElementSibling']) {
          const nearby = [block];
          for (let sibling = block[direction]; sibling; sibling = sibling[direction]) {
            if (!isVisible(sibling)) continue;
            if (sibling.matches(boundary) || sibling.querySelector(boundary)) break;
            const titles = [sibling, ...sibling.querySelectorAll(heading)].filter(node => node.matches(heading) && isVisible(node));
            if (titles.some(title => !named.test(name(title))) ||
                (sibling.matches(section) && name(sibling) && !named.test(name(sibling)))) break;
            const siblingBoxes = inBlock(sibling).length;
            nearby.push(sibling);
            if (siblingBoxes === 4) record(sibling, nearby);
            if (siblingBoxes > 0) break;
          }
        }
        break;
      }
    }

    return [...groups.values()].map(({ group, evidence }) => ({
      group: scope(group),
      evidence: [...evidence].map(scope),
    }));
  }, { source: preparationName.source, flags: preparationName.flags }, { timeout: controlTimeout });

  if (matches.length !== 1) throw new Error(`无法唯一识别准备清单的四项分组（找到 ${matches.length} 组）`);
  return matches[0];
}

async function preparationReadout(preview, selectors) {
  const scope = selectors.includes(null) ? preview : preview.locator(selectors.join(', '));
  const inScope = (role, options) => visible(scope.getByRole(role, options).or(scope.and(preview.getByRole(role, options))));
  const bars = inScope('progressbar');
  const labeled = inScope('progressbar', { name: preparationName });
  const candidates = await labeled.count() > 0 ? labeled : bars;
  const values = await candidates.evaluateAll(elements => elements.map(element => {
    const text = element.closest('.iui-progress')?.querySelector('.iui-progress-header [aria-hidden]')?.innerText ??
      (element.innerText?.trim() || element.getAttribute('aria-valuetext'));
    const displayed = text?.match(/^\s*([-\d.,]+)\s*[%％]\s*$/u)?.[1];
    if (displayed !== undefined) return displayed;
    const raw = element.getAttribute('aria-valuenow') ?? element.getAttribute('value');
    if (raw === null) return null;
    const min = Number(element.getAttribute('aria-valuemin') ?? 0);
    const max = Number(element.getAttribute('aria-valuemax') ?? element.max ?? 100);
    if (min === 0 && max === 100) return raw;
    return String((Number(raw) - min) / (max - min) * 100);
  }));
  const content = await scope.evaluateAll(elements => {
    const controls = 'input,button,select,textarea,progress,[role="checkbox"],[role="switch"],[role="progressbar"]';
    function read(node) {
      if (node.matches(controls) || node.matches('[hidden],[aria-hidden="true"],script,style') ||
          (node.matches('label') && node.control?.matches(controls)) ||
          !node.getClientRects().length || getComputedStyle(node).visibility !== 'visible') return '';
      if (!node.querySelector(controls)) return node.innerText;
      return [...node.childNodes].map(child => child.nodeType === Node.TEXT_NODE ? child.textContent :
        (child instanceof HTMLElement ? read(child) : '')).join(' ');
    }
    return elements.map(read).join('\n');
  });
  const textPercentages = [...content.matchAll(/(?:进度|完成度|已完成|progress|completed)\s*[:：]?\s*([+-]?\d+(?:\.\d+)?)\s*[%％]/giu)]
    .map(match => match[1]);
  const percentages = [...new Set([...values, ...textPercentages].map(finiteNumber).filter(value => value !== null))];
  const fractions = [...content.matchAll(/(?<![\d.])([+-]?\d+)\s*(?:[/／]|\bof\b)\s*4(?![\d.])/giu),
    ...content.matchAll(/完成\s*([+-]?\d+)\s*(?:项\s*)?[（(，,、\s]*共\s*4\s*项/gu)];
  const counts = [...new Set(fractions.map(match => Number(match[1])))];
  if (percentages.length > 1 || counts.length > 1) throw new Error('准备清单分组内存在互相冲突的进度或完成数');
  return { progress: percentages[0] ?? null, count: counts[0] ?? null };
}

export async function checkOnePreparation(preview) {
  const { group, evidence } = await findPreparation(preview);
  const boxes = visible((group === null ? preview : preview.locator(group)).getByRole('checkbox'));
  const countChecked = () => visible(boxes.and(preview.getByRole('checkbox', { checked: true }))).count();
  if (await boxes.count() !== 4) throw new Error('准备清单未显示预期的四项');
  const before = await countChecked();
  const first = boxes.first();
  if (!await first.isEnabled()) throw new Error('准备清单的第一项不可用');
  if (await first.isChecked()) throw new Error(`准备清单第一项已勾选，初始勾选数为 ${before}/4`);
  await first.click({ timeout: controlTimeout });
  await expect(first, '准备清单第一项未勾选').toBeChecked({ timeout: controlTimeout });

  // Derived readouts can arrive after the checkbox's controlled state changes.
  const observe = async () => ({ after: await countChecked(), ...await preparationReadout(preview, evidence) });
  const expectedAfter = before + 1;
  await expect.poll(observe, { timeout: updateTimeout })
    .toEqual({ after: expectedAfter, progress: expectedAfter * 25, count: expectedAfter }).catch(() => {});
  return { before, ...await observe() };
}
