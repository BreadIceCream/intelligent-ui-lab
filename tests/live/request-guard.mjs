import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { transportCode } from './evidence.mjs';
import { repairCandidates, repairTargets } from './repair-evidence.mjs';

const endpoint = 'https://api.openai.com/v1/responses';
const mainFields = ['model', 'input', 'instructions', 'stream', 'store', 'reasoning', 'max_output_tokens'];
const formatFields = ['tools', 'text', 'tool_choice', 'parallel_tool_calls'];
const repairFields = [...mainFields, 'text'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (object, keys) => isRecord(object) && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
const fieldsAllowed = (object, keys) => isRecord(object) && Object.keys(object).every(key => keys.includes(key));
const count = value => Number.isSafeInteger(value) && value >= 0;
const id = value => typeof value === 'string' && value.length > 0;
const hash = value => createHash('sha256').update(value).digest('hex');

function safeUsage(value) {
  return count(value?.input_tokens) && count(value?.output_tokens)
    ? { input_tokens: value.input_tokens, output_tokens: value.output_tokens } : null;
}

function matchesConfig(request, config) {
  return request.model === config.model && request.store === false &&
    request.max_output_tokens === (config.maxOutputTokens ?? undefined) &&
    isDeepStrictEqual(request.reasoning, config.reasoningEffort ? { effort: config.reasoningEffort } : undefined);
}

// 续轮仅在进程内比对上下文。私有标识、推理密文和请求正文不进入取证对象。
function continuation(input, previous, question, lookup, discovery, protocol, known) {
  if (!Array.isArray(input)) return;
  const prefix = previous ?? [{ role: 'user', content: question }];
  if (input.length < prefix.length + 2 || !isDeepStrictEqual(input.slice(0, prefix.length), prefix)) return;
  let call;
  for (const item of input.slice(prefix.length, -1)) {
    if (item?.type === 'function_call') {
      if (call) return;
      call = item;
    } else if (!exact(item, ['type', 'id', 'encrypted_content', 'summary']) || item.type !== 'reasoning' ||
        !id(item.id) || !id(item.encrypted_content) || !isDeepStrictEqual(item.summary, [])) return;
  }
  const output = input.at(-1);
  if (!exact(call, ['type', 'id', 'call_id', 'name', 'arguments']) || !id(call.id) || !id(call.call_id) ||
      call.name !== discovery.lookupToolName || typeof call.arguments !== 'string' ||
      !exact(output, ['type', 'call_id', 'output']) || output.type !== 'function_call_output' || output.call_id !== call.call_id ||
      output.output !== discovery.lookupContent(lookup.components, protocol, known)) return;
  let args;
  try { args = JSON.parse(call.arguments); } catch { return; }
  if (!exact(args, ['targets']) || !Array.isArray(args.targets) || !args.targets.length ||
      !isDeepStrictEqual(discovery.parseLookup(call.arguments), lookup.components)) return;
  return args.targets;
}

const upstream = {
  type: ['invalid_request_error', 'server_error', 'rate_limit_error', 'authentication_error', 'permission_error'],
  code: ['invalid_value', 'unsupported_value', 'invalid_json_schema', 'model_not_found', 'context_length_exceeded', 'rate_limit_exceeded'],
  param: ['model', 'reasoning', 'reasoning.effort', 'tools', 'tool_choice', 'parallel_tool_calls', 'text', 'input', 'max_output_tokens'],
};

export function createRequestGuard({ config, meta, protocol, question, discovery, lookups, containsEvaluationMaterial, fetch, record, now,
  apiKey, treatment }) {
  const rounds = meta.generation = [];
  let previous;
  let knownBeforeLookup;
  let ended = false;
  let usageSeen = false;

  function rejected() {
    meta.requestRejected = true;
    throw new Error('unexpected evaluation request or receipt');
  }

  function onLookup(lookup) {
    const round = rounds.at(-1);
    if (!round || round.phase !== 'unknown' || round.http !== 200 || ended || !round.allowLookup ||
        !Array.isArray(lookup?.components) || !count(lookup.elapsedMs)) rejected();
    knownBeforeLookup = new Set(lookups.known);
    if (!lookups.add(lookup.components)) rejected();
    const names = [...lookup.components];
    round.phase = 'lookup';
    round.components = names;
    round.elapsedMs = lookup.elapsedMs;
    round.usage = safeUsage({ input_tokens: lookup.usage?.inputTokens, output_tokens: lookup.usage?.outputTokens });
    record('lookup', { round: round.round, components: names, elapsedMs: round.elapsedMs, usage: round.usage });
  }

  function onUsage(usage) {
    const round = rounds.at(-1);
    if (!round || round.phase === 'lookup' || round.http !== 200 || usageSeen) rejected();
    usageSeen = true;
    round.phase = 'answer';
    meta.usage = round.usage = safeUsage(usage);
    if (round.usage) record('usage', round.usage);
  }

  function onGenerationEnd() {
    if (ended) rejected();
    ended = true;
    const round = rounds.at(-1);
    if (round && round.phase !== 'lookup') {
      round.phase = 'answer';
      round.elapsedMs = Math.max(0, now() - round.startedMs);
    }
  }

  async function repairRequest(request, input, options) {
    const repair = config.repair;
    if (!repair || !meta.repair || !rounds.length ||
        meta.repair.calls >= (repair.maxRequests ?? 1) ||
        !matchesConfig(request, repair) || !fieldsAllowed(request, repairFields) || !exact(request.text, ['format']) ||
        request.text.format?.name !== 'ui_repairs' || request.text.format.type !== 'json_schema' ||
        request.text.format.strict !== true || typeof request.instructions !== 'string' || !request.instructions ||
        containsEvaluationMaterial(request.instructions) || typeof request.input !== 'string') rejected();
    let payload;
    try { payload = JSON.parse(request.input); } catch { rejected(); }
    if (!exact(payload, ['question', 'targets']) || payload.question !== question || !Array.isArray(payload.targets) ||
        !payload.targets.length || payload.targets.length > repair.maxTargets || payload.targets.some(target => !isRecord(target))) rejected();
    const attempt = { batch: ++meta.repair.calls, startedMs: now(), usage: null };
    meta.repair.requests.push(attempt);
    record('repair-request', { batch: attempt.batch, model: repair.model, reasoningEffort: repair.reasoningEffort,
      targetCount: payload.targets.length, targets: repairTargets(payload.targets, apiKey),
      schemaHash: hash(JSON.stringify(request.text.format)), instructionsHash: hash(request.instructions) });
    try {
      const response = await fetch(input, options);
      attempt.http = response.status;
      record('repair-http', { batch: attempt.batch, status: response.status });
      if (response.ok) {
        const data = await response.clone().json().catch(() => null);
        attempt.usage = safeUsage(data?.usage);
        const status = ['completed', 'incomplete', 'failed', 'cancelled'].includes(data?.status) ? data.status : null;
        record('repair-response', { batch: attempt.batch, status, usage: attempt.usage,
          candidates: repairCandidates(data?.output, payload.targets, apiKey) });
      }
      return response;
    } catch (error) {
      attempt.network = transportCode(error);
      record('repair-transport', { batch: attempt.batch, code: attempt.network });
      throw error;
    } finally {
      attempt.elapsedMs = Math.max(0, now() - attempt.startedMs);
    }
  }

  async function generationRequest(request, input, options) {
    const prior = rounds.at(-1);
    const controls = treatment && treatment.arm !== 'lookup';
    const allowLookup = !controls && lookups.available;
    const original = discovery.generationFormat(protocol, lookups.available);
    const expected = discovery.buildGenerationInstructions(protocol, lookups.available);
    const targets = prior?.phase === 'lookup'
      ? continuation(request.input, previous, question, prior, discovery, protocol, knownBeforeLookup) : undefined;
    if (ended || !matchesConfig(request, config) ||
        !fieldsAllowed(request, [...mainFields, ...Object.keys(original)]) || request.stream !== true ||
        formatFields.some(key => !isDeepStrictEqual(request[key], original[key])) || request.instructions !== expected ||
        (prior ? !targets : request.input !== question)) rejected();
    // 先验证 SDK 原始请求。只在开发对照的首轮换入登记的组件资料与相同的最终输出协议。
    const format = controls ? discovery.generationFormat(protocol, false) : original;
    const instructions = controls ? treatment.instructions : expected;
    if (controls) {
      if (protocol !== 'cfg' || prior || config.repair || !['full', 'index'].includes(treatment.arm) ||
          containsEvaluationMaterial(instructions) || !isDeepStrictEqual(format, treatment.format)) rejected();
      options = { ...options, body: JSON.stringify({ ...request, instructions, ...format }) };
    }
    if (prior) {
      prior.targets = targets;
      record('lookup-targets', { round: prior.round, targets });
      previous = request.input;
    }
    const round = { round: ++meta.calls, phase: 'unknown', allowLookup, startedMs: now(), usage: null,
      instructionsHash: hash(instructions), formatHash: hash(JSON.stringify(format)) };
    rounds.push(round);
    meta.model = config.model;
    record('request', { round: round.round, model: config.model, reasoningEffort: config.reasoningEffort,
      allowLookup, stream: true, store: false, instructionsHash: round.instructionsHash, formatHash: round.formatHash,
      maxOutputTokens: config.maxOutputTokens });
    try {
      const response = await fetch(input, options);
      meta.http = round.http = response.status;
      record('http', { round: round.round, status: response.status });
      if (!response.ok) {
        round.elapsedMs = Math.max(0, now() - round.startedMs);
        const error = (await response.clone().json().catch(() => null))?.error;
        record('upstream-error', { round: round.round, ...Object.fromEntries(Object.entries(upstream)
          .map(([field, values]) => [field, values.includes(error?.[field]) ? error[field] : null])) });
      }
      return response;
    } catch (error) {
      round.elapsedMs = Math.max(0, now() - round.startedMs);
      meta.network = round.network = transportCode(error);
      record('transport', { round: round.round, code: round.network });
      throw error;
    }
  }

  return {
    onLookup, onUsage, onGenerationEnd,
    async fetch(input, options) {
      const url = typeof input === 'string' ? input : input?.url ?? input?.href;
      if (meta.requestRejected || url !== endpoint || options?.method !== 'POST' || typeof options.body !== 'string' ||
          options.signal?.aborted) rejected();
      let request;
      try { request = JSON.parse(options.body); } catch { rejected(); }
      if (!isRecord(request)) rejected();
      if (request.stream === false) return repairRequest(request, input, options);
      return generationRequest(request, input, options);
    },
  };
}
