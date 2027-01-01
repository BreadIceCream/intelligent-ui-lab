import { expect } from '@playwright/test';
import { readResults, waitForControls } from '../replay-controls.mjs';
import { checkStep } from './checks.mjs';

// 只读取实际可见的内容；交互控件及其回显不能证明独立计算结果。
export async function observe(preview) {
  return preview.evaluate(root => {
    const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const text = [];
    while (walker.nextNode()) {
      const node = walker.currentNode, parent = node.parentElement;
      if (!parent || !visible(parent) || parent.closest('button,input,textarea,select,option,label,[role="button"],[role="slider"],[role="spinbutton"],[role="combobox"],[role="checkbox"],[role="switch"],[role="radio"],[role="radiogroup"],[role="tablist"],.iui-select,.iui-slider,.iui-stepper,.iui-number-input,.iui-range-control,.iui-control-pending,svg')) continue;
      const value = node.textContent?.trim();
      if (value) text.push(value);
    }
    const charts = [...root.querySelectorAll('figure.iui-chart[data-kind="bar"]')].filter(visible).flatMap(figure => {
      const bars = figure.querySelectorAll('.iui-chart-bar');
      const rows = [...figure.querySelectorAll('.iui-chart-data > div')];
      if (!bars.length || bars.length < rows.length || !rows.length) return [];
      const labels = rows.map(row => row.querySelector('dt')?.textContent?.trim() ?? '');
      const values = rows.map(row => {
        const value = row.querySelector('dd')?.textContent?.trim().replaceAll(',', '').match(/[-+]?\d+(?:\.\d+)?/);
        return value ? Number(value[0]) : NaN;
      });
      return values.every(Number.isFinite) ? [{ labels, values }] : [];
    });
    const iconPath = [...root.querySelectorAll('.iui-icon > svg:not(.lucide) > path[d]')].some(path => visible(path.closest('.iui-icon')) && !!path.getAttribute('d')?.trim());
    return { text: text.join('\n'), iconPath, charts };
  });
}

export async function verifyLookup(page, messages) {
  const batches = messages.filter(message => message.type === 'model.lookup');
  const activity = page.getByTestId('model-lookup-activity');
  if (!batches.length) return await activity.count() === 0;
  const buttons = activity.getByRole('button');
  if (await activity.count() !== 1 || await buttons.count() !== batches.length) return false;
  for (const [index, { components }] of batches.entries()) {
    const caption = '第 ' + (index + 1) + ' 批 · 已查阅 ' + components.length + ' 个组件';
    const button = buttons.nth(index);
    if (await button.innerText() !== caption) return false;
    await button.click();
    try {
      const panel = activity.getByRole('region', { name: caption, exact: true });
      if (await panel.count() !== 1) return false;
      // 页面按功能分组，组内的展示次序不影响本批查阅结果。
      const actual = (await panel.locator('dd span').allTextContents()).sort();
      const expected = [...components].sort();
      if (actual.length !== expected.length || actual.some((name, i) => name !== expected[i])) return false;
    } finally {
      await button.click();
    }
  }
  return true;
}

async function actionOn(page, preview, action) {
  const name = action.label;
  const labelPattern = value => new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*(?:\\([^()\\r\\n]*\\)|（[^（）\\r\\n]*）))?$`, 'u');
  const label = labelPattern(name);
  const setNumber = async value => {
    if (!Number.isFinite(value)) throw new Error('invalid-number');
    const input = preview.getByRole('spinbutton', { name: label }).or(preview.getByRole('textbox', { name: label }));
    await expect(input).toHaveCount(1);
    const previous = await input.inputValue();
    if (!await input.isEditable() || (previous.trim() !== '' && Number(previous) === value)) throw new Error('not-editable-or-unchanged');
    await input.fill(String(value));
    await input.press('Tab');
    await expect.poll(async () => { const raw = await input.inputValue(); return raw.trim() === '' ? null : Number(raw); }).toBe(value);
  };
  if (action.kind === 'number') {
    await setNumber(action.value);
  } else if (action.kind === 'check') {
    const control = preview.getByRole('checkbox', { name: label }).or(preview.getByRole('switch', { name: label }));
    await expect(control).toHaveCount(1);
    if (await control.isChecked() === action.value) throw new Error('already-selected');
    if (action.value) await control.check(); else await control.uncheck();
    await expect(control).toBeChecked({ checked: action.value });
  } else if (action.kind === 'click') {
    const button = preview.getByRole('button', { name: label });
    await expect(button).toHaveCount(1);
    if (action.allowDisabled === true && !await button.isEnabled()) return false;
    await button.click();
  } else if (action.kind === 'input') {
    const input = preview.getByRole('textbox', { name: label });
    if (await input.count() === 1) {
      if (await input.inputValue() === String(action.value)) throw new Error('already-selected');
      await input.fill(String(action.value));
      await expect(input).toHaveValue(String(action.value));
    } else if (await input.count() === 0 && Number.isFinite(Number(action.value))) {
      await setNumber(Number(action.value));
    } else throw new Error('ambiguous-input');
  } else if (action.kind === 'choice') {
    const control = preview.getByRole('combobox', { name: label })
      .or(preview.getByRole('radiogroup', { name: label }))
      .or(preview.getByRole('tablist', { name: label }))
      .or(preview.getByRole('group', { name: label }));
    await expect(control).toHaveCount(1);
    const role = await control.getAttribute('role');
    if (role === 'combobox' || await control.evaluate(el => el.tagName === 'SELECT')) {
      if (await control.evaluate(el => el.tagName === 'SELECT')) {
        const option = control.getByRole('option', { name: labelPattern(String(action.value)) });
        await expect(option).toHaveCount(1);
        await control.selectOption(await option.evaluate(el => el.value));
        await expect.poll(() => control.evaluate(el => el.selectedOptions[0]?.textContent?.trim())).toMatch(labelPattern(String(action.value)));
      } else {
        await control.click();
        const list = page.getByRole('listbox').filter({ visible: true });
        await expect(list).toHaveCount(1);
        const option = list.getByRole('option', { name: labelPattern(String(action.value)) });
        await expect(option).toHaveCount(1);
        await option.click();
        if (await control.evaluate(el => el.tagName === 'INPUT')) await expect(control).toHaveValue(labelPattern(String(action.value)));
        else await expect(control).toHaveText(labelPattern(String(action.value)));
      }
    } else {
      const optionName = labelPattern(String(action.value));
      const choice = control.getByRole('radio', { name: optionName })
        .or(control.getByRole('tab', { name: optionName }))
        .or(control.getByRole('button', { name: optionName }));
      await expect(choice).toHaveCount(1);
      await choice.click();
      const choiceRole = await choice.getAttribute('role');
      if (choiceRole === 'radio' || await choice.evaluate(el => el.matches('input[type="radio"]'))) await expect(choice).toBeChecked();
      else if (choiceRole === 'tab') await expect(choice).toHaveAttribute('aria-selected', 'true');
      else await expect(choice).toHaveAttribute('aria-pressed', 'true');
    }
  } else throw new Error('unknown-action');
  return true;
}

export async function evaluateSuite(page, item, snapshot, failureScreenshot = async () => {}) {
  const preview = page.getByTestId('model-preview');
  const steps = [];
  for (const [index, step] of item.steps.entries()) {
    let acted = false, blocked = false;
    try {
      await waitForControls(preview);
      if (step.action) {
        const before = await readResults(preview);
        acted = await actionOn(page, preview, step.action);
        blocked = !acted;
        await readResults(preview, before);
      }
      let previous = '';
      let observation;
      await expect.poll(async () => {
        observation = await observe(preview);
        const current = JSON.stringify(observation);
        const stable = current === previous;
        previous = current;
        return stable;
      }, { timeout: 5000, intervals: [100, 150, 250] }).toBe(true);
      const checked = checkStep(step.expect, observation);
      steps.push({ index, acted, ...(blocked && { blocked: true }), observation, pass: checked.pass, issues: checked.issues });
      await snapshot(index);
    } catch {
      await failureScreenshot(index).catch(() => {});
      return { pass: null, steps, reason: `step-${index}-unobserved` };
    }
  }
  const pass = steps.some(step => step.pass === false) ? false : steps.every(step => step.pass === true) ? true : null;
  return { pass, steps };
}
