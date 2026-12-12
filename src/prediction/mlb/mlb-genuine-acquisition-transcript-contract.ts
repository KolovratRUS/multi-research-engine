import { createHash } from 'node:crypto';
import { evaluateOfflineAcquisitionClock, type OfflineClockReport } from './mlb-genuine-acquisition-clock-contract';

const PREFIX_ROLES = ['INITIAL_SEND', 'DECODED_EOF', 'ORIGINAL_DURABILITY_ACK', 'DEPENDENCY_READ_BACK'] as const;
const VERSION = 1;
const ENCODING = 'UTF8_JSON_SHA256';
const MAX_HISTORY = 128;
const ORIGINAL_ACK = 'FIXTURE_ORIGINAL_POST_DURABILITY_ACK';
const READ_BACK = 'FIXTURE_DETERMINISTIC_READ_BACK';
const HANDOFF = 'FIXTURE_ORIGINAL_WITNESSED_HANDOFF';

type Refusal = 'INVALID_INPUT' | 'CLOCK_INPUT_REFUSED' | 'CLOCK_CONTEXT_MISMATCH' | 'CLOCK_FAULT' |
  'CLOCK_ACTION_REFUSED' | 'PREFIX_MEMBERS_MISMATCH' | 'ORIGINAL_ACK_MISSING' | 'ANCHOR_ACK_MISSING' |
  'HANDOFF_MISSING' | 'DUPLICATE_IDENTITY' | 'BINDING_MISMATCH' | 'CLOCK_ASSOCIATION_MISMATCH' |
  'CAUSAL_ORDER' | 'UNBOUND_ORIGINAL_EVENT' | 'ANCHOR_DIGEST_MISMATCH';
type Decision = Readonly<
  { status: 'DISABLED'; reason: 'OFFLINE_FIXTURE_REQUIRED'; anchorDigest: null } |
  { status: 'REFUSED'; reason: Refusal; anchorDigest: null } |
  { status: 'ACCEPTED_OFFLINE_FIXTURE'; reason: 'TRANSCRIPT_BOUND'; anchorDigest: string }
>;

export type OfflineAcquisitionTranscriptResult = Decision & Readonly<{
  mode: 'OFFLINE_ONLY';
  genuineAcquisitionAuthority: false;
  productionActivation: false;
  actualDurabilityEstablished: false;
  genuineUtcAccuracyEstablished: false;
  fullRunQualificationEstablished: false;
  actionIndex: number | null;
  clock: OfflineClockReport | null;
}>;

type Identity = Readonly<{ runId: string; targetId: string; planDigest: string; attemptId: string }>;
type Subject = Readonly<{ evidenceId: string; sha256: string }>;
type HistoryEntry = Readonly<{ observationId: string | null; action: unknown }>;
type EventRole = typeof PREFIX_ROLES[number] | 'FINAL_TRANSCRIPT_ANCHOR_ACK' | 'ORIGINAL_WITNESSED_HANDOFF';
type Binding = Readonly<{
  role: EventRole; actionIndex: number; eventId: string; observationId: string; identity: Identity;
  evidenceId: string; evidenceDigest: string;
  provenance: typeof ORIGINAL_ACK | typeof READ_BACK | typeof HANDOFF | null;
  acknowledgmentEventId: string | null;
}>;

// Copy ordinary own data properties only. No coercion, getters, inherited keys,
// symbol keys or exotic prototypes. This is not hostile Proxy/privileged-host
// isolation; fixture data can be forged, including all identities and digests.
function record(input: unknown, fields: readonly string[]): Record<string, unknown> | null {
  if (typeof input !== 'object' || input === null) return null;
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) return null;
  if (Reflect.ownKeys(input).length !== fields.length) return null;
  const result: Record<string, unknown> = Object.create(null);
  for (const field of fields) {
    const d = Object.getOwnPropertyDescriptor(input, field);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    result[field] = d.value;
  }
  return result;
}

function array(input: unknown, max: number): unknown[] | null {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return null;
  const length: unknown = Object.getOwnPropertyDescriptor(input, 'length')?.value;
  if (typeof length !== 'number' || length > max || Reflect.ownKeys(input).length !== length + 1) return null;
  const result: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(input, i);
    if (!d || !Object.hasOwn(d, 'value')) return null;
    result.push(d.value);
  }
  return result;
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && /^[A-Za-z0-9][A-Za-z0-9_.:-]*(?![\s\S])/.test(value);
}

function digest(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/.test(value);
}

function identity(input: unknown): Identity | null {
  const raw = record(input, ['runId', 'targetId', 'planDigest', 'attemptId']);
  if (!raw) return null;
  const { runId, targetId, planDigest, attemptId } = raw;
  if (!id(runId) || !id(targetId) || !digest(planDigest) || !id(attemptId)) return null;
  return { runId, targetId, planDigest, attemptId };
}

function subject(input: unknown): Subject | null {
  const raw = record(input, ['evidenceId', 'sha256']);
  return raw && id(raw.evidenceId) && digest(raw.sha256) ? { evidenceId: raw.evidenceId, sha256: raw.sha256 } : null;
}

function eventRole(input: unknown): input is EventRole {
  return PREFIX_ROLES.some((role) => role === input) || input === 'FINAL_TRANSCRIPT_ANCHOR_ACK' || input === 'ORIGINAL_WITNESSED_HANDOFF';
}

function binding(input: unknown): Binding | null {
  if (typeof input !== 'object' || input === null) return null;
  const role: unknown = Object.getOwnPropertyDescriptor(input, 'role')?.value;
  if (!eventRole(role)) return null;
  const provenance = role === 'ORIGINAL_DURABILITY_ACK' || role === 'FINAL_TRANSCRIPT_ANCHOR_ACK' ? ORIGINAL_ACK
    : role === 'DEPENDENCY_READ_BACK' ? READ_BACK : role === 'ORIGINAL_WITNESSED_HANDOFF' ? HANDOFF : null;
  const referencesAck = provenance === READ_BACK || provenance === HANDOFF;
  const fields = ['role', 'actionIndex', 'eventId', 'observationId', 'identity', 'evidenceId', 'evidenceDigest'];
  if (provenance !== null) fields.push('provenance');
  if (referencesAck) fields.push('acknowledgmentEventId');
  const raw = record(input, fields);
  if (!raw || raw.role !== role) return null;
  const { actionIndex, eventId, observationId, evidenceId, evidenceDigest, acknowledgmentEventId } = raw;
  const scope = identity(raw.identity);
  if (!scope || typeof actionIndex !== 'number' || !Number.isSafeInteger(actionIndex) || actionIndex < 0 || actionIndex >= MAX_HISTORY
    || !id(eventId) || !id(observationId) || !id(evidenceId) || !digest(evidenceDigest)
    || (provenance !== null && raw.provenance !== provenance) || (referencesAck && !id(acknowledgmentEventId))) return null;
  return { role, actionIndex, eventId, observationId, identity: scope, evidenceId, evidenceDigest, provenance,
    acknowledgmentEventId: id(acknowledgmentEventId) ? acknowledgmentEventId : null };
}

function clockHistory(input: unknown): HistoryEntry[] | null {
  const rows = array(input, MAX_HISTORY);
  if (!rows) return null;
  const history: HistoryEntry[] = [];
  for (const row of rows) {
    const entry = record(row, ['observationId', 'action']);
    if (!entry || (entry.observationId !== null && !id(entry.observationId))) return null;
    history.push({ observationId: entry.observationId, action: entry.action });
  }
  return history;
}

function identityVector(value: Identity) { return [value.runId, value.targetId, value.planDigest, value.attemptId]; }
function subjectVector(value: Subject) { return [value.evidenceId, value.sha256]; }
function eventVector(value: Binding) {
  return [value.role, value.eventId, value.observationId, value.actionIndex, value.evidenceId, value.evidenceDigest,
    value.provenance, value.acknowledgmentEventId];
}

// Called only for the clock schema already accepted by the committed evaluator.
// Its records have fixed ASCII keys and bounded depth/size. Copy values from
// descriptors (including non-enumerable data); do not call user toJSON methods.
type CanonicalClockData = string | number | null | CanonicalClockData[] | { [key: string]: CanonicalClockData };
function canonicalClock(value: unknown): CanonicalClockData {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value;
  if (Array.isArray(value)) {
    return Array.from({ length: value.length }, (_, i) => canonicalClock(Object.getOwnPropertyDescriptor(value, i)?.value));
  }
  if (typeof value !== 'object') throw new TypeError('Unexpected validated clock value');
  const result: Record<string, CanonicalClockData> = Object.create(null);
  for (const key of Object.getOwnPropertyNames(value).sort()) {
    result[key] = canonicalClock(Object.getOwnPropertyDescriptor(value, key)?.value);
  }
  return result;
}

/** V1: SHA-256 of UTF-8 compact ECMAScript JSON, no BOM or newline. The outer
 * vector is [domain, version, encoding, run/target/plan/attempt, request/body/
 * prepared-receipt subjects, anchor subject ID, ordered event vectors, clock
 * context, complete original clock history up to (but not including) anchor
 * acknowledgment]. The vector helpers specify positional field order; clock
 * record keys use ascending ASCII order and arrays retain their supplied order.
 * JSON canonicalizes numeric -0 to 0. Repeated event scope must equal the one
 * encoded scope. Anchor digest, anchor ack, handoff and tail audit are outside
 * the prefix. Anchor ack binds its digest; handoff binds both it and the ack ID.
 * This digest is only an integrity identifier, not a signature or timestamp.
 */
function prefixDigest(scope: Identity, subjects: readonly Subject[], anchor: Subject, events: readonly Binding[],
  context: unknown, prefix: readonly HistoryEntry[]): string {
  return createHash('sha256').update(JSON.stringify(['MLB_OFFLINE_ACQUISITION_TRANSCRIPT_PREFIX', VERSION, ENCODING,
    identityVector(scope), subjects.map(subjectVector), anchor.evidenceId, events.map(eventVector),
    canonicalClock(context), canonicalClock(prefix)]), 'utf8').digest('hex');
}

function result(decision: Decision, clock: OfflineClockReport | null, actionIndex: number | null = null): OfflineAcquisitionTranscriptResult {
  return Object.freeze({ ...decision, mode: 'OFFLINE_ONLY', genuineAcquisitionAuthority: false, productionActivation: false,
    actualDurabilityEstablished: false, genuineUtcAccuracyEstablished: false, fullRunQualificationEstablished: false, actionIndex, clock });
}

/** One initial fixture attempt: send, decoded EOF, original receipt ack,
 * separate timed read-back, original anchor ack, original witnessed handoff.
 * No pre-arm, claim, initial intent, population lock or later request is
 * qualified here. In particular, the clock gates every non-initial event on
 * an eligible INITIAL_SEND; it cannot qualify a pre-dispatch INTENT_ACK.
 * Up to 128 dense clock entries, four prefix bindings and two closure bindings;
 * IDs are case-sensitive 1–64 ASCII characters and hashes lowercase 64 hex.
 * Nested clock schema/ranges and all timing decisions are the clock evaluator's.
 */
export function evaluateOfflineAcquisitionTranscript(input?: unknown): OfflineAcquisitionTranscriptResult {
  if (input === undefined) return result({ status: 'DISABLED', reason: 'OFFLINE_FIXTURE_REQUIRED', anchorDigest: null }, null);
  let clock: OfflineClockReport | null = null;
  const refuse = (reason: Refusal, index: number | null = null) =>
    result({ status: 'REFUSED', reason, anchorDigest: null }, clock, index);
  try {
    const raw = record(input, ['mode', 'version', 'encoding', 'identity', 'subjects', 'clockContext', 'history',
      'events', 'anchor', 'anchorAcknowledgment', 'witnessedHandoff']);
    if (raw?.mode !== 'OFFLINE_FIXTURE' || raw.version !== VERSION || raw.encoding !== ENCODING) return refuse('INVALID_INPUT');
    const scope = identity(raw.identity);
    const history = clockHistory(raw.history);
    if (!scope || !history) return refuse('INVALID_INPUT');
    clock = evaluateOfflineAcquisitionClock(raw.clockContext, history.map((entry) => entry.action));
    if (clock.fault) return refuse('CLOCK_FAULT', clock.fault.atIndex);
    if (clock.status !== 'EVALUATED') return refuse('CLOCK_INPUT_REFUSED');
    if (clock.sessionId !== scope.runId) return refuse('CLOCK_CONTEXT_MISMATCH');

    const subjects = record(raw.subjects, ['request', 'body', 'preparedReceipt']);
    const request = subject(subjects?.request);
    const body = subject(subjects?.body);
    const receipt = subject(subjects?.preparedReceipt);
    const anchor = subject(raw.anchor);
    const members = array(raw.events, PREFIX_ROLES.length);
    if (!request || !body || !receipt || !anchor || !members) return refuse('INVALID_INPUT');
    if (members.length !== PREFIX_ROLES.length) return refuse('PREFIX_MEMBERS_MISMATCH');
    if (new Set([request.evidenceId, body.evidenceId, receipt.evidenceId, anchor.evidenceId]).size !== 4) return refuse('DUPLICATE_IDENTITY');

    const events: Binding[] = [];
    for (const [i, role] of PREFIX_ROLES.entries()) {
      const member = members[i];
      if (member === null) return refuse(role === 'ORIGINAL_DURABILITY_ACK' ? 'ORIGINAL_ACK_MISSING' : 'PREFIX_MEMBERS_MISMATCH');
      const bound = binding(member);
      if (!bound) return refuse('INVALID_INPUT');
      if (bound.role !== role) return refuse('PREFIX_MEMBERS_MISMATCH');
      events.push(bound);
    }
    const receiptAck = events[2];
    if (!receiptAck) return refuse('ORIGINAL_ACK_MISSING');
    if (raw.anchorAcknowledgment === null) return refuse('ANCHOR_ACK_MISSING');
    if (raw.witnessedHandoff === null) return refuse('HANDOFF_MISSING');
    const anchorAck = binding(raw.anchorAcknowledgment);
    const handoff = binding(raw.witnessedHandoff);
    if (!anchorAck || !handoff) return refuse('INVALID_INPUT');
    if (anchorAck.role !== 'FINAL_TRANSCRIPT_ANCHOR_ACK' || handoff.role !== 'ORIGINAL_WITNESSED_HANDOFF') return refuse('BINDING_MISMATCH');

    const all = [...events, anchorAck, handoff];
    const evidence = [request, body, receipt, receipt, anchor, anchor];
    const refs = [null, null, null, receiptAck.eventId, null, anchorAck.eventId];
    const observationIds = new Set<string>();
    for (const { observationId } of history) {
      if (observationId === null) continue;
      if (observationIds.has(observationId)) return refuse('DUPLICATE_IDENTITY');
      observationIds.add(observationId);
    }
    if (new Set(all.map((event) => event.eventId)).size !== all.length) return refuse('DUPLICATE_IDENTITY');

    let previousIndex = -1;
    let previousMonoEnd: number | null = null;
    const boundIndices = new Set<number>();
    for (const [i, event] of all.entries()) {
      const index = event.actionIndex;
      const expected = evidence[i];
      if (!expected || identityVector(scope).some((value, j) => value !== identityVector(event.identity)[j])
        || event.evidenceId !== expected.evidenceId || event.evidenceDigest !== expected.sha256
        || event.acknowledgmentEventId !== refs[i]) return refuse('BINDING_MISMATCH', index);
      const decision = clock.decisions[index];
      if (!decision || decision.kind !== 'EVENT' || decision.eventId !== event.eventId || decision.role !== event.role
        || history[index]?.observationId !== event.observationId) return refuse('CLOCK_ASSOCIATION_MISMATCH', index);
      if (decision.outcome !== 'OFFLINE_TIMING_ELIGIBLE' || !decision.clock) return refuse('CLOCK_ACTION_REFUSED', index);
      // Use the clock's monotonic brackets directly to require distinct,
      // strictly ordered originals; no uncertainty or budget recomputation.
      if (index <= previousIndex || (previousMonoEnd !== null && decision.clock.monoUs.earliest <= previousMonoEnd)) {
        return refuse('CAUSAL_ORDER', index);
      }
      previousIndex = index;
      previousMonoEnd = decision.clock.monoUs.latest;
      boundIndices.add(index);
    }

    for (const decision of clock.decisions) {
      const index = decision.index;
      if (decision.kind === 'EVENT' && !boundIndices.has(index)) return refuse('UNBOUND_ORIGINAL_EVENT', index);
      if (decision.outcome === 'OFFLINE_TIMING_REJECTED') return refuse('CLOCK_ACTION_REFUSED', index);
      const audit = decision.kind === 'DETERMINISTIC_AUDIT';
      const observationId = history[index]?.observationId;
      if ((audit && observationId !== null) || (!audit && !id(observationId))) return refuse('INVALID_INPUT', index);
      if (audit && index <= handoff.actionIndex) return refuse('CAUSAL_ORDER', index);
    }
    const computed = prefixDigest(scope, [request, body, receipt], anchor, events,
      raw.clockContext, history.slice(0, anchorAck.actionIndex));
    if (computed !== anchor.sha256) return refuse('ANCHOR_DIGEST_MISMATCH');
    return result({ status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'TRANSCRIPT_BOUND', anchorDigest: computed }, clock);
  } catch {
    return refuse('INVALID_INPUT');
  }
}
