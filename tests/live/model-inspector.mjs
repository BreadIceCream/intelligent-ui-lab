const diagnosticLabel = '生成诊断';

function diagnosticSection(page, run) {
  const summary = page.locator('summary').filter({ hasText: /^生成诊断(?:\s|\d|$)/u });
  return run.locator('details').filter({ has: summary });
}

function diagnosticPager(section) {
  return section.getByRole('group', { name: `${diagnosticLabel}分页`, exact: true });
}

function pageNumber(pager) {
  return pager.getByRole('textbox', { name: `${diagnosticLabel}页码`, exact: true });
}

async function disclosureState(section, timeout) {
  if (!await section.count()) return null;
  const open = await section.getAttribute('open', { timeout }) !== null;
  const page = pageNumber(diagnosticPager(section));
  return { open, number: open && await page.count() ? await page.inputValue({ timeout }) : '1' };
}

async function setDisclosure(section, open, timeout) {
  if ((await section.getAttribute('open', { timeout }) !== null) !== open) {
    await section.locator('summary').click({ timeout });
  }
}

async function readDiagnostics(section, timeout) {
  if (!await section.count()) return [];
  await setDisclosure(section, true, timeout);
  const entries = section.getByTestId('model-diagnostic-entry').filter({ visible: true });
  await entries.first().waitFor({ state: 'visible', timeout });
  const pager = diagnosticPager(section);
  const previous = pager.getByRole('button', { name: '上一页', exact: true });
  const next = pager.getByRole('button', { name: '下一页', exact: true });
  const page = pageNumber(pager);
  const paginated = (await page.count()) > 0;
  const number = paginated ? Number(await page.inputValue({ timeout })) : 1;
  for (let current = number; current > 1; current--) await previous.click({ timeout });
  const diagnostics = [];
  for (let current = 1; ; current++) {
    if (paginated && Number(await page.inputValue({ timeout })) !== current) throw new Error('生成诊断页码未更新');
    diagnostics.push(...await entries.allTextContents());
    if (!paginated || !await next.isEnabled({ timeout })) return diagnostics;
    await next.click({ timeout });
  }
}

export async function captureModelInspector(page, { timeout = 5000, onSource } = {}) {
  const uiErrors = await page.locator('.model-chat').getByTestId('model-error').filter({ visible: true }).allTextContents();
  const toggle = page.locator('button[aria-controls="model-inspector"]');
  const inspector = page.locator('#model-inspector:is(aside[data-open="true"], dialog[open])');
  const sourceTab = inspector.getByRole('button', { name: '源码', exact: true });
  const runTab = inspector.getByRole('button', { name: '运行记录', exact: true });
  const run = inspector.getByRole('region', { name: '运行记录', exact: true });
  const section = diagnosticSection(page, run);
  const initiallyOpen = await toggle.getAttribute('aria-expanded', { timeout }) === 'true';
  const select = async tab => {
    if (await tab.getAttribute('aria-pressed', { timeout }) !== 'true') await tab.click({ timeout });
  };
  let originalTab;
  let originalDisclosure;
  try {
    if (!initiallyOpen) await toggle.click({ timeout });
    await inspector.waitFor({ state: 'visible', timeout });
    const hasTabs = (await sourceTab.count()) > 0;
    if (hasTabs) originalTab = await runTab.getAttribute('aria-pressed', { timeout }) === 'true' ? runTab : sourceTab;
    if (originalTab !== sourceTab) originalDisclosure = await disclosureState(section, timeout);

    let raw = null;
    if (hasTabs) {
      await select(sourceTab);
      const original = inspector.getByTestId('model-raw');
      if (await original.count()) raw = await original.textContent({ timeout });
      await onSource?.();
      await select(runTab);
    }
    await run.waitFor({ state: 'visible', timeout });
    return { raw, uiErrors, diagnostics: await readDiagnostics(section, timeout),
      runErrors: await run.getByTestId('model-run-error').filter({ visible: true }).allTextContents() };
  } finally {
    try {
      if (originalTab) await select(originalTab);
      if (originalDisclosure) {
        await setDisclosure(section, originalDisclosure.open, timeout);
        if (originalDisclosure.open) {
          await section.getByTestId('model-diagnostic-entry').first().waitFor({ state: 'visible', timeout });
          const input = pageNumber(diagnosticPager(section));
          if (await input.count() && await input.inputValue({ timeout }) !== originalDisclosure.number) {
            await input.fill(originalDisclosure.number, { timeout });
            await input.press('Enter', { timeout });
          }
        }
      }
    } finally {
      if (!initiallyOpen && await toggle.getAttribute('aria-expanded', { timeout }) === 'true') {
        const modalClose = inspector.getByRole('button', { name: /^关闭(?:模型响应|运行记录)$/u });
        await (await modalClose.count() ? modalClose : toggle).click({ timeout });
        await inspector.waitFor({ state: 'hidden', timeout });
      }
    }
  }
}
