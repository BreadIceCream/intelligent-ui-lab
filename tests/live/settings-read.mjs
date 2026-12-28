// Replays must never depend on personal settings or write to the local configuration.
export function settingsRead(route) {
  const request = route.request();
  if (request.method() !== 'POST' || request.postDataJSON()?.action !== 'read') return route.abort();
  return route.fulfill({ json: {
    models: [], hasApiKey: false, canImport: false, repairEnabled: false,
    repairMaxRequests: 3, repairMaxTargets: 3,
  } });
}
