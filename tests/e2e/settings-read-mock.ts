import type { Route } from '@playwright/test';

// Existing browser tests never read or modify the user's local configuration.
export async function respondToSettingsRead(route: Route, models: string[] = []): Promise<boolean> {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== 'http://127.0.0.1:4173' || url.pathname !== '/api/settings' || request.method() !== 'POST') return false;
  let body: unknown;
  try { body = request.postDataJSON(); } catch { return false; }
  if (!body || typeof body !== 'object' || (body as { action?: unknown }).action !== 'read') return false;
  await route.fulfill({ json: { models, hasApiKey: models.length > 0, canImport: false, repairEnabled: false, repairMaxRequests: 3, repairMaxTargets: 3 } });
  return true;
}
