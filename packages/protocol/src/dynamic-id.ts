import { maxTemplateDepth } from './program-input';

type PathStep = [site: number, key: string | null];

function isPathStep(value: unknown): value is PathStep {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [site, key]: unknown[] = value;
  return typeof site === 'number' && Number.isSafeInteger(site) && site >= 0 &&
    (key === null || (typeof key === 'string' && key.trim() !== '' && key.length <= 128));
}

export function readDynamicNodeId(id: unknown): { regionId: string; path: PathStep[] } | undefined {
  if (typeof id !== 'string' || id[0] !== '[') return;
  try {
    const data: unknown = JSON.parse(id);
    if (!Array.isArray(data) || data.length !== 2) return;
    const [regionId, path]: unknown[] = data;
    if (typeof regionId !== 'string' || !regionId.trim() || !Array.isArray(path) ||
        path.length === 0 || path.length > maxTemplateDepth || !path.every(isPathStep) || JSON.stringify(data) !== id) return;
    return { regionId, path };
  } catch {
    return;
  }
}
