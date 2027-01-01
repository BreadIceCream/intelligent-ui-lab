export const settingsIssueFields = new Set([
  'baseURL', 'apiKey', 'model', 'models', 'repairEnabled', 'repairModel', 'repairReasoningEffort',
  'maxOutputTokens', 'timeoutMs', 'repairMaxRequests', 'repairMaxTargets', 'repairMaxOutputTokens', 'repairTimeoutMs',
]);

export class SettingsRequestError extends Error {
  constructor(message: string, readonly field?: string, readonly index?: number) {
    super(message);
  }
}
