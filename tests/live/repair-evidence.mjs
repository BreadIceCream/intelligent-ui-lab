const kinds = new Set(['expression', 'label', 'reference', 'properties', 'option', 'unit']);
const localId = /^[A-Za-z0-9_-]{1,64}$/u;
const credentials = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/iu;
const privateText = /\b(?:resp|rs|msg|fc|ctc|call|proj|org)[_-][A-Za-z0-9_-]{12,}\b|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b[A-Za-z0-9+/=_-]{80,}\b/iu;
const safeText = (text, secret) => typeof text === 'string' && !(secret && text.includes(secret)) &&
  !credentials.test(text) && !privateText.test(text);

// 仅保留定位和重复检查修复所需的字段。题干、请求外壳、提供方元数据和推理不进入证据。
export function repairTargets(targets, secret) {
  return targets.map(target => {
    if (!kinds.has(target?.kind) || !localId.test(target.id)) return { omitted: 'shape' };
    const projected = { kind: target.kind };
    const omittedFields = [];
    for (const field of ['id', 'source', 'problem', 'available', 'required']) {
      const value = target[field];
      const safe = Array.isArray(value) ? value.every(text => safeText(text, secret)) : safeText(value, secret);
      if (safe) projected[field] = value;
      else omittedFields.push(field);
    }
    if (target.kind === 'unit' && ['js', 'jsx'].includes(target.scope?.language)) {
      projected.scope = { language: target.scope.language, canDeclare: target.scope.canDeclare === true };
    }
    return omittedFields.length ? { ...projected, omittedFields } : projected;
  });
}

function repairCandidate(text, targets, secret) {
  const chars = text.length;
  if (!safeText(text, secret)) return { chars, omitted: 'sensitive' };
  let value;
  try { value = JSON.parse(text); } catch { return { chars, omitted: 'shape' }; }
  const repairs = value?.repairs;
  if (!Array.isArray(repairs) || repairs.length !== targets.length || Object.keys(value).length !== 1) {
    return { chars, omitted: 'shape' };
  }
  const pending = new Map(targets.map(target => [target.id, target.kind]));
  const candidates = [];
  for (const candidate of repairs) {
    const { id, replacement, setup } = candidate ?? {};
    const unit = pending.get(id) === 'unit';
    const shortText = content => typeof content === 'string' || content === null;
    if (!pending.delete(id) || !shortText(replacement) || Object.keys(candidate).length !== (unit ? 3 : 2) ||
        (unit && !shortText(setup))) return { chars, omitted: 'shape' };
    if (![id, replacement, ...(unit ? [setup] : [])].every(content => content === null || safeText(content, secret))) {
      return { chars, omitted: 'sensitive' };
    }
    candidates.push({ id, replacement, ...(unit && { setup }) });
  }
  return { chars, text: JSON.stringify({ repairs: candidates }) };
}

export function repairCandidates(output, targets, secret) {
  if (!Array.isArray(output)) return [];
  return output.filter(item => item?.type === 'message' && item.role === 'assistant' && item.phase !== 'commentary' &&
      Array.isArray(item.content))
    .flatMap(item => item.content.filter(part => part?.type === 'output_text' && typeof part.text === 'string')
      .map(part => repairCandidate(part.text, targets, secret)));
}
