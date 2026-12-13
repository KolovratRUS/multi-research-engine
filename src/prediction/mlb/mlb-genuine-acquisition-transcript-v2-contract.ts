import { createHash } from 'node:crypto';
import { evaluateOfflineAcquisitionClock, type OfflineClockReport } from './mlb-genuine-acquisition-clock-contract';
import { evaluateOfflineAcquisitionPredispatch, type OfflineAcquisitionPredispatchResult } from './mlb-genuine-acquisition-predispatch-contract';

const ENCODING = 'UTF8_JSON_SHA256';
const OFFLINE = {
  mode: 'OFFLINE_ONLY', genuineAcquisitionAuthority: false, productionActivation: false,
  actualDurabilityEstablished: false, genuineUtcAccuracyEstablished: false, fullRunQualificationEstablished: false,
} as const;
const EMPTY = { preDigest: null, sendDigest: null, v1PrefixDigest: null, anchorDigest: null } as const;
type Prefix = OfflineAcquisitionPredispatchResult;
type Ordinary = Exclude<Prefix['firstRefusal'], null>['reason'] | 'PREFIX_REFUSED' | 'CONTEXT_MISMATCH'
  | 'PREFIX_MISMATCH' | 'ORIGINAL_ACK_MISSING' | 'ANCHOR_ACK_MISSING' | 'HANDOFF_MISSING'
  | 'CLOCK_ASSOCIATION_MISMATCH' | 'ANCHOR_DIGEST_MISMATCH' | 'UNBOUND_ORIGINAL_EVENT' | 'INVALID_AUDIT';
type Failure = Readonly<{ reason: Ordinary; actionIndex: number | null }>;
type Verdict =
  | typeof EMPTY & { status: 'DISABLED'; reason: 'OFFLINE_FIXTURE_REQUIRED' }
  | typeof EMPTY & { status: 'REFUSED'; reason: Ordinary | 'CLOCK_FAULT' }
  | { status: 'ACCEPTED_OFFLINE_FIXTURE'; reason: 'PREDISPATCH_TRANSCRIPT_BOUND';
      preDigest: string; sendDigest: string; v1PrefixDigest: string; anchorDigest: string };
export type OfflineAcquisitionTranscriptV2Result = typeof OFFLINE & Readonly<Verdict & {
  actionIndex: number | null; firstRefusal: Failure | null; clock: OfflineClockReport | null; prefixClock: OfflineClockReport | null;
}>;
type Result = OfflineAcquisitionTranscriptV2Result;

function data(value: unknown, key: string | number) {
  if (value === null || typeof value !== 'object') return null;
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d && Object.hasOwn(d, 'value') ? { value: d.value as unknown } : null;
}
function own(value: unknown, key: string | number): unknown { return data(value, key)?.value; }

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

function list(value: unknown, max: number): unknown[] | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const n = own(value, 'length');
  if (typeof n !== 'number' || n > max || Reflect.ownKeys(value).length !== n + 1) return null;
  const result: unknown[] = [];
  for (let i = 0; i < n; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    result.push(d.value);
  }
  return result;
}

// Compare against a bounded, validated tree, including hidden required keys.
function same(value: unknown, validated: unknown): boolean {
  if (validated === null || typeof validated !== 'object') return value === validated;
  const keys = Object.getOwnPropertyNames(validated);
  if (Array.isArray(validated)) {
    const a = list(value, 128);
    return a !== null && a.length === validated.length && a.every((v, i) => same(v, own(validated, i)));
  }
  const fields = record(value, keys);
  return fields !== null && keys.every(k => same(fields[k], own(validated, k)));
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
    const items = list(value, 128);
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

function namespaced(x: unknown): x is string { return id(x) && x.startsWith('v2:') && id(x.slice(3)); }
function subject(value: unknown) {
  const s = record(value, ['evidenceId', 'sha256']);
  return s && id(s.evidenceId) && digest(s.sha256) ? { evidenceId: s.evidenceId, sha256: s.sha256 } : null;
}
function refuse(clock: OfflineClockReport | null, prefixClock: OfflineClockReport | null, failure: Failure | null): Result {
  const fault = clock?.fault ?? prefixClock?.fault;
  const firstRefusal = failure && Object.freeze({ ...failure });
  return Object.freeze({ ...OFFLINE, ...EMPTY, clock, prefixClock, firstRefusal, status: 'REFUSED',
    reason: fault ? 'CLOCK_FAULT' : failure?.reason ?? 'PREFIX_REFUSED', actionIndex: fault?.atIndex ?? failure?.actionIndex ?? null });
}

// Extraction deliberately does not require a valid envelope. An own undefined
// action is replayable; an absent or accessor-backed slot is not.
function extract(input: unknown): { index: number | null } | { clock: OfflineClockReport } {
  const context = own(input, 'clockContext');
  const rows = own(input, 'history');
  const length = own(rows, 'length');
  if (context === undefined || !Array.isArray(rows) || typeof length !== 'number' || length > 128) return { index: null };
  const actions: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const action = data(own(rows, i), 'action');
    if (!action) return { index: i };
    actions.push(action.value);
  }
  return { clock: evaluateOfflineAcquisitionClock(context, actions) };
}

const EVENT: ReadonlyMap<number, string> = new Map([
  [7, 'INITIAL_SEND'], [9, 'DECODED_EOF'], [10, 'ORIGINAL_DURABILITY_ACK'], [11, 'DEPENDENCY_READ_BACK'],
  [12, 'FINAL_TRANSCRIPT_ANCHOR_ACK'], [13, 'ORIGINAL_WITNESSED_HANDOFF'],
]);
function missing(i: number): Ordinary {
  return i === 10 ? 'ORIGINAL_ACK_MISSING' : i === 12 ? 'ANCHOR_ACK_MISSING' : i === 13 ? 'HANDOFF_MISSING' : 'MISSING_ORIGINAL';
}
function binding(value: unknown, i: number) {
  const keys = ['role', 'eventId', 'observationId', 'actionIndex', 'identity', 'evidenceId', 'evidenceDigest'];
  if (i >= 10) keys.push('provenance');
  if (i === 11 || i === 13) keys.push('acknowledgmentEventId');
  if (i >= 12) keys.push('origin', 'closureVersion');
  return record(value, keys);
}
const PROVENANCE = ['FIXTURE_ORIGINAL_POST_DURABILITY_ACK', 'FIXTURE_DETERMINISTIC_READ_BACK',
  'FIXTURE_V2_ORIGINAL_POST_DURABILITY_ACK', 'FIXTURE_V2_ORIGINAL_WITNESSED_HANDOFF'];

function admit(input: unknown, clock: OfflineClockReport, p: Prefix): Result {
  const fail = (reason: Ordinary, actionIndex: number | null = null) => refuse(clock, p.clock, { reason, actionIndex });
  const f = record(input, ['mode', 'encoding', 'version', 'expected', 'identity', 'anchorId', 'subjects', 'history',
    'predispatch', 'events', 'clockContext', 'anchor', 'anchorAcknowledgment', 'witnessedHandoff']);
  if (!f || f.mode !== 'OFFLINE_FIXTURE' || f.version !== 2 || f.encoding !== ENCODING) return fail('INVALID_INPUT');
  const rows = list(f.history, 128);
  const events = list(f.events, 4);
  const subjects = record(f.subjects, ['request', 'body', 'preparedReceipt']);
  if (!rows || events?.length !== 4 || !subjects) return fail('INVALID_INPUT');
  if (clock.status !== 'EVALUATED' || !clock.timing || clock.decisions.length !== rows.length) return fail('CLOCK_INPUT_REFUSED');

  const z = f.predispatch;
  const pin = record(f.expected, ['runId', 'targetId', 'planDigest', 'attemptId', 'permitId', 'rootIdentity', 'hostId',
    'bootId', 'processEpoch', 'requestDigest', 'contextDigest', 'attemptNumber']);
  if (!pin) return fail('IDENTITY_MISMATCH');
  const { attemptNumber, ...expected } = pin;
  const { runId, targetId, planDigest, attemptId, bootId, requestDigest } = pin;
  const scope = { runId, targetId, planDigest, attemptId };
  if (attemptNumber !== 1 || attemptId !== 'schedule' || ![targetId, bootId, pin.hostId, pin.processEpoch, pin.rootIdentity, pin.permitId].every(id)
    || ![runId, planDigest, requestDigest, pin.contextDigest].every(digest) || clock.sessionId !== runId || !same(f.identity, scope)) {
    return fail('IDENTITY_MISMATCH');
  }
  if (z === undefined) return fail('PREFIX_REFUSED');
  if (!same(own(z, 'identity'), pin) || !same(own(z, 'expected'), expected)) return fail('IDENTITY_MISMATCH');
  if (!same(own(z, 'clockContext'), f.clockContext)) return fail('CONTEXT_MISMATCH');
  const request = subject(subjects.request), body = subject(subjects.body), receipt = subject(subjects.preparedReceipt);
  const anchor = subject(f.anchor);
  const sideSubjects = own(z, 'subjects');
  const claim = subject(own(sideSubjects, 'claim')), intent = subject(own(sideSubjects, 'intent'));
  if (!request || request.sha256 !== requestDigest || !same(own(sideSubjects, 'request'), request) || !claim || !intent
    || !body || !receipt || !anchor || !namespaced(f.anchorId) || f.anchorId !== anchor.evidenceId) return fail('SUBJECT_MISMATCH');
  if (new Set([request, claim, intent, body, receipt, anchor].map(s => s.evidenceId)).size !== 6) return fail('DUPLICATE_IDENTITY');
  if (p.firstRefusal?.actionIndex === null) return fail(p.firstRefusal.reason);
  if (own(z, 'goal') !== 'CHECK_SEND' || !p.clock) return fail('PREFIX_REFUSED');

  const observations = new Set<string>();
  const ids = new Set<string>();
  const eligible = new Set<string>();
  const vectors: unknown[][] = [];
  const evidence = [request, body, receipt, receipt, anchor, anchor];
  let q: string | null = null;
  let a: string | null = null;
  let priorEvent: string | null = null;
  for (let i = 0; i < Math.max(14, rows.length); i++) {
    if (i >= rows.length) return fail(missing(i), i);
    const row = record(rows[i], ['observationId', 'action']);
    const d = clock.decisions[i];
    if (!row || (d.kind === 'DETERMINISTIC_AUDIT' ? row.observationId !== null : !id(row.observationId))) return fail('INVALID_INPUT', i);
    if (p.firstRefusal?.actionIndex === i) return fail(p.firstRefusal.reason, i);
    if (i === 8 && p.clock.decisions.length > 8) return fail('UNBOUND_ACTION', i);
    if (clock.fault?.atIndex === i || p.clock.fault?.atIndex === i) return refuse(clock, p.clock, null);
    if (d.outcome === 'OFFLINE_TIMING_REJECTED') return fail('CLOCK_ACTION_REFUSED', i);
    if (i < 8 && (!same(own(own(z, 'history'), i), rows[i]) || !same(p.clock.decisions[i], d))) return fail('PREFIX_MISMATCH', i);
    if (d.kind === 'DETERMINISTIC_AUDIT') {
      if (i < 14 || d.outcome !== 'AUDIT_ONLY' || !d.originalEventId || !eligible.has(d.originalEventId)) return fail('INVALID_AUDIT', i);
      continue;
    }
    const role = EVENT.get(i);
    if (!role && d.kind === 'EVENT') return fail('UNBOUND_ORIGINAL_EVENT', i);
    if (i >= 14) return fail('UNBOUND_ACTION', i);
    if (d.index !== i || (i < 6 ? d.outcome !== 'CLOCK_OBSERVED' : d.stage?.stageId !== (i <= 7 ? 'initial' : 'remaining')
      || (role ? d.outcome !== 'OFFLINE_TIMING_ELIGIBLE' || d.role !== role : d.outcome !== 'STAGE_ENTERED'))) {
      return fail('CLOCK_ASSOCIATION_MISMATCH', i);
    }
    const value = i === 12 ? f.anchorAcknowledgment : i === 13 ? f.witnessedHandoff : events[vectors.length];
    const e = role ? binding(value, i) : null;
    if (e && id(e.eventId) && id(e.observationId) && Number.isSafeInteger(e.actionIndex)
      && (e.role !== role || e.actionIndex !== i || e.eventId !== d.eventId || e.observationId !== row.observationId)) {
      return fail('CLOCK_ASSOCIATION_MISMATCH', i);
    }
    const obs = own(row.action, 'observation');
    if (own(obs, 'bootId') !== bootId || own(own(obs, 'reference'), 'bootId') !== bootId) return fail('IDENTITY_MISMATCH', i);
    const previous = clock.decisions[i - 1]?.clock;
    if (previous && d.clock && previous.monoUs.latest >= d.clock.monoUs.earliest) return fail('CAUSAL_ORDER', i);
    if (!d.clock || d.clock.utcUs.latest >= clock.timing.cutoffUtcUs) return fail('CLOCK_ACTION_REFUSED', i);
    const oid = row.observationId;
    if (!id(oid)) return fail('INVALID_INPUT', i);
    if (!role) {
      if (observations.has(oid)) return fail('DUPLICATE_IDENTITY', i);
      observations.add(oid);
      if (i < 7) {
        const eid = own(own(own(z, 'bindings'), i), 'eventId');
        if (!id(eid)) return fail('BINDING_MISMATCH', i);
        ids.add(eid);
      }
      continue;
    }
    // Seal the validated prefix without either closure observation or its digest.
    if (i === 12) {
      if (p.reason !== 'INITIAL_BOUND' || !p.preDigest || !p.sendDigest || p.firstRefusal) return fail('PREFIX_REFUSED');
      q = sha(['MLB_OFFLINE_ACQUISITION_TRANSCRIPT_PREFIX', 1, ENCODING, [runId, targetId, planDigest, attemptId],
        [request, body, receipt].map(s => [s.evidenceId, s.sha256]), f.anchorId, vectors, f.clockContext, rows.slice(0, 12)]);
      a = sha(['MLB_OFFLINE_ACQUISITION_PREDISPATCH_TRANSCRIPT_ANCHOR', 2, ENCODING, [p.preDigest, p.sendDigest, q]]);
    }
    if (value === null) return fail(missing(i), i);
    if (!e || !id(e.eventId) || !id(e.observationId) || !id(e.evidenceId) || !digest(e.evidenceDigest)
      || !Number.isSafeInteger(e.actionIndex)) return fail('INVALID_INPUT', i);
    if (observations.has(oid) || ids.has(e.eventId)) return fail('DUPLICATE_IDENTITY', i);
    if (!same(e.identity, scope) || (i >= 12 && !same(e.origin, pin))) return fail('IDENTITY_MISMATCH', i);
    if (i === 12 && anchor.sha256 !== a) return fail('ANCHOR_DIGEST_MISMATCH', i);
    const target = evidence[vectors.length];
    if (e.evidenceId !== target.evidenceId || e.evidenceDigest !== target.sha256
      || (i >= 10 && e.provenance !== PROVENANCE[i - 10]) || (i >= 12 && (e.closureVersion !== 2 || !namespaced(e.eventId)))
      || ((i === 11 || i === 13) && e.acknowledgmentEventId !== priorEvent)) return fail('BINDING_MISMATCH', i);
    observations.add(oid);
    ids.add(e.eventId);
    eligible.add(e.eventId);
    priorEvent = e.eventId;
    vectors.push([role, e.eventId, oid, i, e.evidenceId, e.evidenceDigest, e.provenance ?? null, e.acknowledgmentEventId ?? null]);
  }
  if (p.reason !== 'INITIAL_BOUND' || p.firstRefusal || !q || !a) return fail('PREFIX_REFUSED');
  return Object.freeze({ ...OFFLINE, status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'PREDISPATCH_TRANSCRIPT_BOUND',
    firstRefusal: null, actionIndex: null, clock, prefixClock: p.clock, preDigest: p.preDigest, sendDigest: p.sendDigest,
    v1PrefixDigest: q, anchorDigest: a });
}

/** Supplied synthetic linkage only. No proof of complete history, physical
 * provenance, exclusive permit spend, UTC accuracy or actual durability. */
export function evaluateOfflineAcquisitionTranscriptV2(input?: unknown): Result {
  if (input === undefined) return Object.freeze({ ...OFFLINE, ...EMPTY, status: 'DISABLED', reason: 'OFFLINE_FIXTURE_REQUIRED',
    clock: null, prefixClock: null, firstRefusal: null, actionIndex: null });
  let clock: OfflineClockReport | null = null;
  let prefixClock: OfflineClockReport | null = null;
  try {
    const p = evaluateOfflineAcquisitionPredispatch(own(input, 'predispatch'));
    prefixClock = p.clock;
    const full = extract(input);
    if ('index' in full) return refuse(null, prefixClock, { reason: 'INVALID_INPUT', actionIndex: full.index });
    clock = full.clock;
    return admit(input, clock, p);
  } catch {
    return refuse(clock, prefixClock, { reason: 'INVALID_INPUT', actionIndex: null });
  }
}
