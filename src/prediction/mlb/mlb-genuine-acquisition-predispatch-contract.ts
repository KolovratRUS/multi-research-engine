import { createHash } from 'node:crypto';
import { evaluateOfflineAcquisitionClock, type OfflineClockReport } from './mlb-genuine-acquisition-clock-contract';

const ENCODING = 'UTF8_JSON_SHA256';
const ROLES = ['PRE_ARM', 'CLAIM_ACK', 'CLAIM_READ', 'INITIAL_INTENT_ACK', 'INTENT_READ', 'SEND_CHECK', 'STAGE_ENTRY'] as const;
const MISMATCH = ['BINDING_MISMATCH', 'CLAIM_ACK_REQUIRED', 'CLAIM_READ_MISMATCH', 'INTENT_ACK_REQUIRED',
  'INTENT_READ_MISMATCH', 'BINDING_MISMATCH', 'BINDING_MISMATCH', 'BINDING_MISMATCH'] as const;
const OFFLINE = {
  mode: 'OFFLINE_ONLY', genuineAcquisitionAuthority: false, productionActivation: false,
  actualDurabilityEstablished: false, genuineUtcAccuracyEstablished: false, fullRunQualificationEstablished: false,
} as const;
type Reason = typeof MISMATCH[number] | 'INVALID_INPUT' | 'CLOCK_INPUT_REFUSED' | 'CLOCK_ACTION_REFUSED'
  | 'IDENTITY_MISMATCH' | 'PLAN_MISMATCH' | 'PERMIT_NOT_UNIQUE_OR_UNUSED' | 'SUBJECT_MISMATCH'
  | 'MISSING_ORIGINAL' | 'UNBOUND_ACTION' | 'DUPLICATE_IDENTITY' | 'CAUSAL_ORDER' | 'PRE_DEADLINE'
  | 'PRE_BUDGET' | 'DISPATCH_WINDOW' | 'PRE_DIGEST_MISMATCH';
type Failure = Readonly<{ reason: Reason; actionIndex: number | null }>;
type Decision =
  | { status: 'DISABLED'; reason: 'OFFLINE_FIXTURE_REQUIRED'; preDigest: null; sendDigest: null }
  | { status: 'REFUSED'; reason: Reason | 'CLOCK_FAULT'; preDigest: null; sendDigest: null }
  | { status: 'ACCEPTED_OFFLINE_FIXTURE'; reason: 'PREPARED_PREFIX'; preDigest: string; sendDigest: null }
  | { status: 'ACCEPTED_OFFLINE_FIXTURE'; reason: 'INITIAL_BOUND'; preDigest: string; sendDigest: string };
export type OfflineAcquisitionPredispatchResult = typeof OFFLINE & Readonly<Decision & {
  actionIndex: number | null; firstRefusal: Failure | null; clock: OfflineClockReport | null;
}>;

// Never look up a value through the prototype chain. A hostile Proxy or
// privileged host is outside this fixture model. Hidden data counts as data.
function own(value: unknown, key: string | number): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
}

function record(value: unknown, keys: string[]): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if ((proto !== null && proto !== Object.prototype) || Reflect.ownKeys(value).length !== keys.length) return null;
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    result[key] = d.value;
  }
  return result;
}

function list(value: unknown): unknown[] | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const n = own(value, 'length');
  if (typeof n !== 'number' || n > 16 || Reflect.ownKeys(value).length !== n + 1) return null;
  const result: unknown[] = [];
  for (let i = 0; i < n; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    result.push(d.value);
  }
  return result;
}

// Recurse only along the locally constructed, fixed-size expected schema.
function matches(value: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object') return value === expected;
  if (Array.isArray(expected)) {
    const items = list(value);
    return items !== null && items.length === expected.length && expected.every((x, i) => matches(items[i], x));
  }
  const fields = record(value, Object.keys(expected));
  return fields !== null && Object.entries(expected).every(([key, x]) => matches(fields[key], x));
}

function id(x: unknown): x is string {
  return typeof x === 'string' && x.length <= 64 && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(x);
}

function digest(x: unknown): x is string {
  return typeof x === 'string' && x.length === 64 && /^[0-9a-f]{64}$/.test(x);
}

// Only after exact schema checks (including v1 for actions). Serialize
// primitives, never objects: inherited toJSON cannot change the preimage.
function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isSafeInteger(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = list(value);
    if (items) return `[${items.map(canonical).join(',')}]`;
  } else if (value && typeof value === 'object') {
    const keys = Object.getOwnPropertyNames(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(own(value, k))}`).join(',')}}`;
  }
  throw new Error('Not fixture data');
}

function sha(value: unknown) {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

function hash(domain: 'PLAN' | 'CONTEXT' | 'CLAIM' | 'INTENT' | 'PRE' | 'SEND', payload: unknown) {
  return sha([`MLB_OFFLINE_${domain}`, 1, ENCODING, payload]);
}

function refused(clock: OfflineClockReport | null, reason: Reason | null, index: number | null = null): OfflineAcquisitionPredispatchResult {
  const firstRefusal = reason === null ? null : Object.freeze({ reason, actionIndex: index });
  return Object.freeze({ ...OFFLINE, status: 'REFUSED', clock, firstRefusal, actionIndex: clock?.fault?.atIndex ?? index,
    reason: clock?.fault ? 'CLOCK_FAULT' : reason ?? 'INVALID_INPUT', preDigest: null, sendDigest: null });
}

function timingFailure(clock: OfflineClockReport, i: number): Reason | null {
  const point = clock.decisions[i].clock;
  const timing = clock.timing;
  if (!point || !timing) return 'CLOCK_ACTION_REFUSED';
  const previous = clock.decisions[i - 1]?.clock;
  if (previous && previous.monoUs.latest >= point.monoUs.earliest) return 'CAUSAL_ORDER';
  const { earliest, latest } = point.utcUs;
  const d = timing.dispatchUtcUs;
  if (i >= 5) {
    return earliest < d || latest > timing.latestDispatchUtcUs || latest >= timing.cutoffUtcUs ? 'DISPATCH_WINDOW' : null;
  }
  const [lower, upper] = i === 0 ? [20, 15] : i <= 2 ? [15, 10] : [10, 2];
  if (earliest < d - lower * 1_000_000 || latest >= d - upper * 1_000_000 || latest >= timing.cutoffUtcUs) return 'PRE_DEADLINE';
  const start = clock.decisions[i <= 2 ? 0 : 2].clock;
  if (i > 0 && (!start || point.monoUs.latest - start.monoUs.earliest >= 8_000_000)) return 'PRE_BUDGET';
  return null;
}

function evaluate(input: unknown, history: unknown[], clock: OfflineClockReport): OfflineAcquisitionPredispatchResult {
  const fail = (reason: Reason | null, i: number | null = null) => refused(clock, reason, i);
  const f = record(input, ['mode', 'version', 'encoding', 'goal', 'expected', 'permits', 'plan', 'identity',
    'subjects', 'clockContext', 'history', 'bindings', 'send']);
  if (!f || f.mode !== 'OFFLINE_FIXTURE' || f.version !== 1 || f.encoding !== ENCODING
    || (f.goal !== 'CHECK_PREFIX' && f.goal !== 'CHECK_SEND')) return fail('INVALID_INPUT');
  const bindings = list(f.bindings);
  if (!bindings) return fail('INVALID_INPUT');
  if (clock.status !== 'EVALUATED' || !clock.timing || clock.decisions.length !== history.length) return fail('CLOCK_INPUT_REFUSED');

  const pin = record(f.expected, ['permitId', 'planDigest', 'rootIdentity', 'hostId', 'bootId', 'processEpoch',
    'runId', 'attemptId', 'targetId', 'requestDigest', 'contextDigest']);
  if (!pin) return fail('IDENTITY_MISMATCH');
  const { permitId, planDigest, rootIdentity, hostId, bootId, processEpoch, runId, attemptId, targetId, requestDigest, contextDigest } = pin;
  const identity = { ...pin, attemptNumber: 1 };
  if (![permitId, rootIdentity, hostId, bootId, processEpoch, targetId].every(id) || attemptId !== 'schedule'
    || !digest(planDigest) || !digest(requestDigest) || !digest(contextDigest) || runId !== sha([permitId, planDigest])
    || clock.sessionId !== runId || !matches(f.identity, identity)) return fail('IDENTITY_MISMATCH');

  const { dispatchUtcUs, cutoffUtcUs } = clock.timing;
  const targetStartUs = own(f.clockContext, 'targetStartUs');
  const context = { mode: f.mode, targetStartUs, stages: [
    { stageId: 'initial', deadlineUtcUs: dispatchUtcUs + 70_000_000, budgetUs: 65_000_000, roles: ['INITIAL_SEND'] },
    { stageId: 'remaining', deadlineUtcUs: cutoffUtcUs, budgetUs: 900_000_000, roles: [
      'REQUEST_SEND', 'DECODED_EOF', 'ORIGINAL_DURABILITY_ACK', 'POPULATION_LOCK_ACK', 'INTENT_ACK',
      'DEPENDENCY_READ_BACK', 'FINAL_TRANSCRIPT_ANCHOR_ACK', 'ORIGINAL_WITNESSED_HANDOFF'] },
  ] };
  const plan = { version: 1, permitId, targetId, targetStartUs, rootIdentity, hostId,
    policy: 'REGULAR_SEASON_ONLY_EXPERIMENT', requestDigest, contextDigest, limitsVersion: 1 };
  if (dispatchUtcUs < 20_000_000 || !matches(f.clockContext, { ...context, sessionId: runId })
    || contextDigest !== hash('CONTEXT', context) || !matches(f.plan, plan) || planDigest !== hash('PLAN', plan)) return fail('PLAN_MISMATCH');
  if (!matches(f.permits, [{ designation: 'SYNTHETIC', enabled: true, permitId, planDigest, rootIdentity, hostId, slot: 'UNUSED' }])) {
    return fail('PERMIT_NOT_UNIQUE_OR_UNUSED');
  }

  const ids = ['request', 'claim', 'intent'].map(key => own(own(f.subjects, key), 'evidenceId'));
  if (!ids.every(id) || new Set(ids).size !== 3) return fail('SUBJECT_MISMATCH');
  const request = { evidenceId: ids[0], sha256: requestDigest };
  const claim = { evidenceId: ids[1], sha256: hash('CLAIM', [identity, ids[1]]) };
  const intent = { evidenceId: ids[2], sha256: hash('INTENT', [identity, claim, ids[2], request, 1]) };
  if (!matches(f.subjects, { request, claim, intent })) return fail('SUBJECT_MISMATCH');

  // A fixed slot, not a search for a passing event. The entire raw history
  // has already been submitted to v1, even when a sidecar fails first.
  const events = new Set<string>();
  const observations = new Set<string>();
  const count = f.goal === 'CHECK_PREFIX' ? 5 : 8;
  let preDigest = '';
  for (let i = 0; i < count; i++) {
    if (i >= history.length) return fail('MISSING_ORIGINAL', i);
    const row = record(history[i], ['observationId', 'action']);
    if (!row || !id(row.observationId)) return fail('INVALID_INPUT', i);
    const d = clock.decisions[i];
    if (d.outcome === 'CLOCK_FAULT') return fail(null);
    if (d.outcome === 'OFFLINE_TIMING_REJECTED') return fail('CLOCK_ACTION_REFUSED', i);
    if (d.index !== i || (i < 6 ? d.outcome !== 'CLOCK_OBSERVED' : d.stage?.stageId !== 'initial'
      || (i === 6 ? d.outcome !== 'STAGE_ENTERED' : d.outcome !== 'OFFLINE_TIMING_ELIGIBLE' || d.role !== 'INITIAL_SEND'))) {
      return fail('CAUSAL_ORDER', i);
    }
    if (own(own(row.action, 'observation'), 'bootId') !== bootId) return fail('IDENTITY_MISMATCH', i);
    const issue = timingFailure(clock, i);
    if (issue) return fail(issue, i);
    const binding = i === 7 ? f.send : bindings[i];
    if (binding == null) return fail('MISSING_ORIGINAL', i);
    const eventId = own(binding, 'eventId');
    const observationId = row.observationId;
    if (!id(eventId)) return fail('BINDING_MISMATCH', i);
    if (events.has(eventId) || observations.has(observationId)) return fail('DUPLICATE_IDENTITY', i);
    events.add(eventId);
    observations.add(observationId);
    const base = { actionIndex: i, eventId, observationId, identity };
    if (i === 7) {
      const supplied = own(binding, 'preDigest');
      if (eventId !== d.eventId || !digest(supplied) || !matches(binding, { ...base, requestSubject: request,
        stageId: 'initial', preDigest: supplied })) return fail('BINDING_MISMATCH', i);
      if (supplied !== preDigest) return fail('PRE_DIGEST_MISMATCH', i);
      continue;
    }
    const role = ROLES[i];
    const read = i === 2 || i === 4;
    const subject = i === 1 || i === 2 ? claim : i === 3 || i === 4 ? intent : null;
    // Both reservation keys address the same prepared fixture bytes, not
    // actual store records. Each slot and root must be independently present.
    const slots = i === 2 ? ['claim'] : i === 4 ? ['intent-id', 'intent-slot'] : [];
    const verifiedCopies = slots.map(slot => ({ slot, rootIdentity, recordSha256: subject?.sha256 }));
    const provenance = read ? 'FIXTURE_DETERMINISTIC_READ_BACK' : subject ? 'FIXTURE_ORIGINAL_POST_DURABILITY_ACK' : `FIXTURE_${role}`;
    const acknowledgmentEventId = read ? own(bindings[i - 1], 'eventId') : null;
    if (!matches(binding, { ...base, role, subject, provenance, acknowledgmentEventId, verifiedCopies,
      ...(i === 6 ? { stageId: 'initial' } : {}) })) return fail(MISMATCH[i], i);
    if (i === 4) preDigest = hash('PRE', [pin, f.permits, plan, identity, f.subjects, f.clockContext, history.slice(0, 5), bindings.slice(0, 5)]);
  }
  if (history.length !== count || bindings.length !== Math.min(count, 7) || (count === 5 && f.send !== null)) {
    return fail('UNBOUND_ACTION', count);
  }
  const result = { ...OFFLINE, status: 'ACCEPTED_OFFLINE_FIXTURE', clock, firstRefusal: null, actionIndex: null, preDigest } as const;
  if (count === 5) return Object.freeze({ ...result, reason: 'PREPARED_PREFIX', sendDigest: null });
  const sendDigest = hash('SEND', [preDigest, history.slice(5), bindings.slice(5), f.send]);
  return Object.freeze({ ...result, reason: 'INITIAL_BOUND', sendDigest });
}

/** Trusted fixture pin and complete history assumed. Neither eligibility nor
 * hashes prove authenticity, persistence, exclusive spend or real UTC. */
export function evaluateOfflineAcquisitionPredispatch(input?: unknown): OfflineAcquisitionPredispatchResult {
  if (input === undefined) return Object.freeze({ ...OFFLINE, status: 'DISABLED', reason: 'OFFLINE_FIXTURE_REQUIRED',
    clock: null, actionIndex: null, firstRefusal: null, preDigest: null, sendDigest: null });
  let clock: OfflineClockReport | null = null;
  try {
    const history = list(own(input, 'history'));
    const context = own(input, 'clockContext');
    if (!history || context === undefined) return refused(null, 'INVALID_INPUT');
    const actions: unknown[] = [];
    for (const row of history) {
      const d = row && typeof row === 'object' ? Object.getOwnPropertyDescriptor(row, 'action') : null;
      if (!d || !Object.hasOwn(d, 'value')) return refused(null, 'INVALID_INPUT');
      actions.push(d.value);
    }
    clock = evaluateOfflineAcquisitionClock(context, actions);
    return evaluate(input, history, clock);
  } catch {
    return refused(clock, 'INVALID_INPUT');
  }
}
