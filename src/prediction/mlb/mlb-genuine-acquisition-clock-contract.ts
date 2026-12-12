/** Supplied offline data only. No observation, outcome or session is acquisition authority. */

const ROLES = [
  'INITIAL_SEND', 'REQUEST_SEND', 'DECODED_EOF', 'ORIGINAL_DURABILITY_ACK', 'POPULATION_LOCK_ACK',
  'INTENT_ACK', 'DEPENDENCY_READ_BACK', 'FINAL_TRANSCRIPT_ANCHOR_ACK', 'ORIGINAL_WITNESSED_HANDOFF',
] as const;

// Integer microseconds throughout; the range keeps even two full-scale operands
// within the safe integer range. UTC is nonnegative Unix epoch time, not a Date.
const MAX_TIME_US = 4_000_000_000_000_000;
const MAX_OFFSET_US = 86_400_000_000;
const MAX_COMPONENT_US = 1_000_000_000;
const MAX_UNCERTAINTY_US = 1_000_000;
const DISPATCH_LEAD_US = 22_500_000_000;
const CUTOFF_LEAD_US = 21_600_000_000;
const DISPATCH_JITTER_US = 5_000_000;
const MAX_STAGE_BUDGET_US = 900_000_000;
const MAX_HISTORY_LENGTH = 4096;
// Offline fixtures only: a 30 s ceiling prevents indefinitely reused evidence;
// a nominal 100 ppm minimum drift allowance makes holdover explicit and nonzero
// for positive age. Neither value is measured or approved for production.
const MAX_REFERENCE_AGE_US = 30_000_000;
const HOLDOVER_US_PER_AGE_US_DENOMINATOR = 10_000;

export type OfflineClockEventRole = typeof ROLES[number];

export interface OfflineClockStagePolicy {
  readonly stageId: string;
  readonly deadlineUtcUs: number;
  readonly budgetUs: number;
  readonly roles: readonly OfflineClockEventRole[];
}

export interface OfflineClockContext {
  readonly mode: 'OFFLINE_FIXTURE';
  readonly sessionId: string;
  readonly targetStartUs: number;
  readonly stages: readonly OfflineClockStagePolicy[];
}

export interface OfflineClockReferenceObservation {
  readonly referenceId: string;
  readonly healthEpoch: string;
  readonly bootId: string;
  readonly sync: 'SYNCHRONIZED' | 'UNSYNCHRONIZED' | 'UNHEALTHY' | 'UNKNOWN';
  /** Same monotonic domain as the bracket; all fields refer to this reference observation. */
  readonly observedMonoUs: number;
  /** UTC minus local wall time: a positive value moves the corrected UTC center later. */
  readonly utcMinusWallUs: number;
  readonly offsetUncertaintyUs: number;
  readonly referenceErrorUs: number;
  readonly transferAsymmetryUs: number;
  /** Supplied upper allowance through the latest possible bracket endpoint. */
  readonly holdoverDriftUs: number;
}

type Discontinuity = 'NONE' | 'DETECTED' | 'UNKNOWN';
export interface OfflineClockObservation {
  readonly wallUnixUs: number;
  readonly monoBeforeUs: number;
  readonly monoAfterUs: number;
  readonly bootId: string;
  readonly suspension: Discontinuity;
  readonly discontinuity: Discontinuity;
  readonly reference: OfflineClockReferenceObservation;
  /** Additional local sampling and quantization bounds, beyond the full bracket width. */
  readonly localSampleUs: number;
  readonly localResolutionUs: number;
}

export type OfflineClockAction =
  | Readonly<{ kind: 'CLOCK_SAMPLE'; observation: OfflineClockObservation }>
  | Readonly<{ kind: 'STAGE_ENTRY'; stageId: string; observation?: OfflineClockObservation | null }>
  | Readonly<{ kind: 'EVENT'; eventId: string; role: OfflineClockEventRole; stageId: string; observation?: OfflineClockObservation | null }>
  | Readonly<{ kind: 'DETERMINISTIC_AUDIT'; originalEventId: string }>;

export interface OfflineClockInterval {
  readonly earliest: number;
  readonly latest: number;
}

export interface OfflineClockSampleDiagnostics {
  readonly wallUnixUs: number;
  readonly utcMinusWallUs: number;
  readonly utcCenterUs: number;
  readonly utcUs: OfflineClockInterval;
  /** Presentation only; admission uses the exact microsecond bounds. */
  readonly utcOutwardMs: OfflineClockInterval;
  readonly monoUs: OfflineClockInterval;
  readonly referenceAgeUs: OfflineClockInterval;
  readonly maxReferenceAgeUs: number;
  readonly minimumHoldoverUs: number;
  readonly maxUncertaintyUs: number;
  readonly totalUncertaintyUs: number;
  readonly componentsUs: Readonly<{
    offset: number; reference: number; transferAsymmetry: number; holdover: number;
    localSample: number; localResolution: number; bracketWidth: number;
  }>;
}

export interface OfflineClockContinuityDiagnostics {
  readonly comparedTo: 'PREVIOUS' | 'FIRST';
  readonly utcElapsedUs: OfflineClockInterval;
  readonly monoElapsedUs: OfflineClockInterval;
}

export interface OfflineClockStageDiagnostics {
  readonly stageId: string;
  readonly deadlineUtcUs: number;
  readonly budgetUs: number;
  readonly entryUtcUs: OfflineClockInterval | null;
  readonly entryMonoUs: OfflineClockInterval | null;
  readonly worstElapsedUs: number | null;
}

export type OfflineClockFaultReason =
  | 'INVALID_OBSERVATION' | 'INVALID_MONOTONIC_BRACKET' | 'SUSPENSION_NOT_CLEAR' | 'DISCONTINUITY_NOT_CLEAR'
  | 'INVALID_REFERENCE' | 'REFERENCE_NOT_SYNCHRONIZED' | 'REFERENCE_BOOT_MISMATCH'
  | 'REFERENCE_FROM_FUTURE' | 'REFERENCE_STALE' | 'HOLDOVER_ALLOWANCE_TOO_SMALL' | 'UTC_UNCERTAINTY_EXCEEDED'
  | 'UTC_INTERVAL_OUT_OF_RANGE' | 'BOOT_ID_CHANGED' | 'REFERENCE_IDENTITY_CHANGED' | 'REFERENCE_SAMPLE_ROLLBACK'
  | 'REFERENCE_SAMPLE_CONFLICT' | 'WALL_CLOCK_ROLLBACK' | 'MONOTONIC_ORDER_VIOLATION'
  | 'PREVIOUS_ELAPSED_DIVERGENCE' | 'FIRST_ELAPSED_DIVERGENCE';

export interface OfflineClockFault {
  readonly atIndex: number;
  readonly reason: OfflineClockFaultReason;
}

type Refusal =
  | 'INVALID_ACTION' | 'MISSING_ORIGINAL_OBSERVATION' | 'STAGE_NOT_DEFINED' | 'STAGE_ALREADY_ENTERED' | 'STAGE_NOT_ENTERED'
  | 'EVENT_STAGE_MISMATCH' | 'EVENT_ID_ALREADY_SEEN' | 'INITIAL_DISPATCH_ALREADY_SUBMITTED' | 'INITIAL_DISPATCH_NOT_ELIGIBLE'
  | 'DISPATCH_INTERVAL_TOO_EARLY' | 'DISPATCH_INTERVAL_TOO_LATE' | 'AT_OR_AFTER_SCIENTIFIC_CUTOFF'
  | 'AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE' | 'AT_OR_AFTER_STAGE_ELAPSED_BUDGET' | 'NO_ELIGIBLE_ORIGINAL_EVENT';

type DecisionKind =
  | Readonly<{ outcome: 'OFFLINE_TIMING_REJECTED'; reason: Refusal }>
  | Readonly<{ outcome: 'CLOCK_FAULT'; reason: OfflineClockFaultReason | 'STICKY_CLOCK_FAULT' }>
  | Readonly<{ outcome: 'CLOCK_OBSERVED'; reason: 'CLOCK_EVIDENCE_ACCEPTED' }>
  | Readonly<{ outcome: 'STAGE_ENTERED'; reason: 'STAGE_ENTRY_TIMING_ELIGIBLE' }>
  | Readonly<{ outcome: 'OFFLINE_TIMING_ELIGIBLE'; reason: 'EVENT_TIMING_ELIGIBLE' }>
  | Readonly<{ outcome: 'AUDIT_ONLY'; reason: 'AUDIT_OF_ELIGIBLE_ORIGINAL_EVENT' }>;

export type OfflineClockDecision = DecisionKind & Readonly<{
  index: number;
  kind: OfflineClockAction['kind'] | null;
  role: OfflineClockEventRole | null;
  eventId: string | null;
  originalEventId: string | null;
  clock: OfflineClockSampleDiagnostics | null;
  continuity: readonly OfflineClockContinuityDiagnostics[];
  stage: OfflineClockStageDiagnostics | null;
  fault: OfflineClockFault | null;
}>;

export interface OfflineClockTiming {
  readonly dispatchUtcUs: number;
  readonly latestDispatchUtcUs: number;
  readonly cutoffUtcUs: number;
}

type ReportStatus =
  | Readonly<{ status: 'DISABLED'; reason: 'OFFLINE_CONTEXT_REQUIRED' }>
  | Readonly<{ status: 'REJECTED'; reason: 'INVALID_OFFLINE_CONTEXT' | 'INVALID_STAGE_POLICY' | 'INVALID_HISTORY' }>
  | Readonly<{ status: 'EVALUATED'; reason: 'OFFLINE_HISTORY_EVALUATED' }>;

export type OfflineClockReport = ReportStatus & Readonly<{
  mode: 'OFFLINE_ONLY';
  productionActivation: false;
  genuineAcquisitionAuthority: false;
  sessionId: string | null;
  timing: OfflineClockTiming | null;
  decisions: readonly OfflineClockDecision[];
  fault: OfflineClockFault | null;
}>;

// Decode strict own data properties. Accessors, exotic prototypes, inherited
// fields, and unknown keys are not observation data. A hostile JS host/Proxy
// is outside this fixture boundary; reflective exceptions still fail closed.
function record(input: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  try {
    if (typeof input !== 'object' || input === null) return null;
    const proto = Object.getPrototypeOf(input);
    if (proto !== Object.prototype && proto !== null) return null;
    const keys = Reflect.ownKeys(input);
    if (keys.length > required.length + optional.length) return null;
    const decoded: Record<string, unknown> = Object.create(null);
    for (const key of keys) {
      if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) return null;
      const d = Object.getOwnPropertyDescriptor(input, key);
      if (!d || !Object.hasOwn(d, 'value')) return null;
      decoded[key] = d.value;
    }
    return required.every((key) => Object.hasOwn(decoded, key)) ? decoded : null;
  } catch {
    return null;
  }
}

function array(input: unknown, max: number): unknown[] | null {
  try {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return null;
    const length: unknown = Object.getOwnPropertyDescriptor(input, 'length')?.value;
    if (!bounded(length, 0, max) || Reflect.ownKeys(input).length !== length + 1) return null;
    const decoded: unknown[] = [];
    for (let i = 0; i < length; i++) {
      const d = Object.getOwnPropertyDescriptor(input, i);
      if (!d || !Object.hasOwn(d, 'value')) return null;
      decoded.push(d.value);
    }
    return decoded;
  } catch {
    return null;
  }
}

function ownKind(input: unknown): unknown {
  try {
    if (typeof input !== 'object' || input === null) return undefined;
    const d = Object.getOwnPropertyDescriptor(input, 'kind');
    return d && Object.hasOwn(d, 'value') ? d.value : undefined;
  } catch {
    return undefined;
  }
}

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value);
}

function eventRole(value: unknown): value is OfflineClockEventRole {
  return ROLES.some((role) => role === value);
}

function discontinuityState(value: unknown): value is Discontinuity {
  return value === 'NONE' || value === 'DETECTED' || value === 'UNKNOWN';
}

function interval(earliest: number, latest: number): OfflineClockInterval {
  return Object.freeze({ earliest, latest });
}

function reference(input: unknown): OfflineClockReferenceObservation | null {
  const raw = record(input, ['referenceId', 'healthEpoch', 'bootId', 'sync', 'observedMonoUs', 'utcMinusWallUs',
    'offsetUncertaintyUs', 'referenceErrorUs', 'transferAsymmetryUs', 'holdoverDriftUs']);
  if (!raw) return null;
  const { referenceId, healthEpoch, bootId, sync, observedMonoUs, utcMinusWallUs, offsetUncertaintyUs,
    referenceErrorUs, transferAsymmetryUs, holdoverDriftUs } = raw;
  if (!identifier(referenceId) || !identifier(healthEpoch) || !identifier(bootId)
    || (sync !== 'SYNCHRONIZED' && sync !== 'UNSYNCHRONIZED' && sync !== 'UNHEALTHY' && sync !== 'UNKNOWN')
    || !bounded(observedMonoUs, 0, MAX_TIME_US) || !bounded(utcMinusWallUs, -MAX_OFFSET_US, MAX_OFFSET_US)
    || !bounded(offsetUncertaintyUs, 0, MAX_COMPONENT_US) || !bounded(referenceErrorUs, 0, MAX_COMPONENT_US)
    || !bounded(transferAsymmetryUs, 0, MAX_COMPONENT_US) || !bounded(holdoverDriftUs, 0, MAX_COMPONENT_US)) return null;
  return { referenceId, healthEpoch, bootId, sync, observedMonoUs, utcMinusWallUs, offsetUncertaintyUs,
    referenceErrorUs, transferAsymmetryUs, holdoverDriftUs };
}

type ClockPoint = Readonly<{ bootId: string; ref: OfflineClockReferenceObservation; diagnostics: OfflineClockSampleDiagnostics }>;
type ClockCheck = ClockPoint | Readonly<{ reason: OfflineClockFaultReason; diagnostics?: OfflineClockSampleDiagnostics }>;

function checkClock(input: unknown): ClockCheck {
  const raw = record(input, ['wallUnixUs', 'monoBeforeUs', 'monoAfterUs', 'bootId', 'suspension', 'discontinuity',
    'reference', 'localSampleUs', 'localResolutionUs']);
  if (!raw) return { reason: 'INVALID_OBSERVATION' };
  const { wallUnixUs, monoBeforeUs, monoAfterUs, bootId, suspension, discontinuity, localSampleUs, localResolutionUs } = raw;
  if (!bounded(wallUnixUs, 0, MAX_TIME_US) || !bounded(monoBeforeUs, 0, MAX_TIME_US) || !bounded(monoAfterUs, 0, MAX_TIME_US)
    || !identifier(bootId) || !discontinuityState(suspension) || !discontinuityState(discontinuity)
    || !bounded(localSampleUs, 0, MAX_COMPONENT_US) || !bounded(localResolutionUs, 0, MAX_COMPONENT_US)) {
    return { reason: 'INVALID_OBSERVATION' };
  }
  if (monoBeforeUs > monoAfterUs) return { reason: 'INVALID_MONOTONIC_BRACKET' };
  if (suspension !== 'NONE') return { reason: 'SUSPENSION_NOT_CLEAR' };
  if (discontinuity !== 'NONE') return { reason: 'DISCONTINUITY_NOT_CLEAR' };
  const ref = reference(raw.reference);
  if (!ref) return { reason: 'INVALID_REFERENCE' };
  if (ref.sync !== 'SYNCHRONIZED') return { reason: 'REFERENCE_NOT_SYNCHRONIZED' };
  if (ref.bootId !== bootId) return { reason: 'REFERENCE_BOOT_MISMATCH' };
  const referenceAgeUs = interval(monoBeforeUs - ref.observedMonoUs, monoAfterUs - ref.observedMonoUs);
  if (referenceAgeUs.earliest < 0) return { reason: 'REFERENCE_FROM_FUTURE' };
  if (referenceAgeUs.latest > MAX_REFERENCE_AGE_US) return { reason: 'REFERENCE_STALE' };
  const minimumHoldoverUs = Math.ceil(referenceAgeUs.latest / HOLDOVER_US_PER_AGE_US_DENOMINATOR);
  if (ref.holdoverDriftUs < minimumHoldoverUs) return { reason: 'HOLDOVER_ALLOWANCE_TOO_SMALL' };

  // Compose bounds additively without assuming independence or cancellation.
  // Freshness bounds bracket width to 30 s; every sum below is exact and safe.
  const componentsUs = Object.freeze({ offset: ref.offsetUncertaintyUs, reference: ref.referenceErrorUs,
    transferAsymmetry: ref.transferAsymmetryUs, holdover: ref.holdoverDriftUs,
    localSample: localSampleUs, localResolution: localResolutionUs, bracketWidth: monoAfterUs - monoBeforeUs });
  const totalUncertaintyUs = Object.values(componentsUs).reduce((sum, value) => sum + value, 0);
  const utcCenterUs = wallUnixUs + ref.utcMinusWallUs;
  const lower = utcCenterUs - totalUncertaintyUs;
  const upper = utcCenterUs + totalUncertaintyUs;
  if (lower < 0 || upper > MAX_TIME_US) return { reason: 'UTC_INTERVAL_OUT_OF_RANGE' };
  const diagnostics = Object.freeze({ wallUnixUs, utcMinusWallUs: ref.utcMinusWallUs, utcCenterUs,
    utcUs: interval(lower, upper), utcOutwardMs: interval(Math.floor(lower / 1000), Math.ceil(upper / 1000)),
    monoUs: interval(monoBeforeUs, monoAfterUs), referenceAgeUs, maxReferenceAgeUs: MAX_REFERENCE_AGE_US,
    minimumHoldoverUs, maxUncertaintyUs: MAX_UNCERTAINTY_US, totalUncertaintyUs, componentsUs });
  return totalUncertaintyUs > MAX_UNCERTAINTY_US ? { reason: 'UTC_UNCERTAINTY_EXCEEDED', diagnostics } : { bootId, ref, diagnostics };
}

function elapsed(current: OfflineClockInterval, prior: OfflineClockInterval): OfflineClockInterval {
  return interval(current.earliest - prior.latest, current.latest - prior.earliest);
}

function compare(now: ClockPoint, prior: ClockPoint, comparedTo: OfflineClockContinuityDiagnostics['comparedTo']): OfflineClockContinuityDiagnostics {
  return Object.freeze({ comparedTo, utcElapsedUs: elapsed(now.diagnostics.utcUs, prior.diagnostics.utcUs),
    monoElapsedUs: elapsed(now.diagnostics.monoUs, prior.diagnostics.monoUs) });
}

function disjoint({ utcElapsedUs: utc, monoElapsedUs: mono }: OfflineClockContinuityDiagnostics): boolean {
  return utc.latest < mono.earliest || mono.latest < utc.earliest;
}

function continuityFault(now: ClockPoint, prior: ClockPoint): OfflineClockFaultReason | null {
  const a = prior.ref;
  const b = now.ref;
  if (now.bootId !== prior.bootId) return 'BOOT_ID_CHANGED';
  if (a.referenceId !== b.referenceId || a.healthEpoch !== b.healthEpoch) return 'REFERENCE_IDENTITY_CHANGED';
  if (now.diagnostics.wallUnixUs < prior.diagnostics.wallUnixUs) return 'WALL_CLOCK_ROLLBACK';
  if (now.diagnostics.monoUs.earliest < prior.diagnostics.monoUs.latest) return 'MONOTONIC_ORDER_VIOLATION';
  if (b.observedMonoUs < a.observedMonoUs) return 'REFERENCE_SAMPLE_ROLLBACK';
  if (b.observedMonoUs === a.observedMonoUs && (a.utcMinusWallUs !== b.utcMinusWallUs
    || a.offsetUncertaintyUs !== b.offsetUncertaintyUs || a.referenceErrorUs !== b.referenceErrorUs
    || a.transferAsymmetryUs !== b.transferAsymmetryUs)) return 'REFERENCE_SAMPLE_CONFLICT';
  if (b.observedMonoUs === a.observedMonoUs) {
    // Conservative offline replay, not a measured oscillator model: for one
    // reference sample (identity, health epoch, boot and observedMonoUs all
    // equal; boot equality is established above), the supplied holdover
    // allowance must be unchanged when the latest possible reference age is
    // unchanged, and must not decrease when that age grows. A genuinely newer
    // reference sample (different observedMonoUs) is not covered here.
    const priorLatestAgeUs = prior.diagnostics.referenceAgeUs.latest;
    const latestAgeUs = now.diagnostics.referenceAgeUs.latest;
    const allowanceConsistent = latestAgeUs === priorLatestAgeUs
      ? a.holdoverDriftUs === b.holdoverDriftUs
      : b.holdoverDriftUs >= a.holdoverDriftUs;
    if (!allowanceConsistent) return 'REFERENCE_SAMPLE_CONFLICT';
  }
  return null;
}

type ParsedAction =
  | { kind: 'CLOCK_SAMPLE'; observation: unknown }
  | { kind: 'STAGE_ENTRY'; stageId: string; observation: unknown }
  | { kind: 'EVENT'; role: OfflineClockEventRole; stageId: string; eventId: string; observation: unknown }
  | { kind: 'DETERMINISTIC_AUDIT'; originalEventId: string };

function action(input: unknown): ParsedAction | null {
  const kind = ownKind(input);
  if (kind === 'DETERMINISTIC_AUDIT') {
    const raw = record(input, ['kind', 'originalEventId']);
    return raw?.kind === kind && identifier(raw.originalEventId) ? { kind, originalEventId: raw.originalEventId } : null;
  }
  if (kind === 'CLOCK_SAMPLE') {
    const raw = record(input, ['kind'], ['observation']);
    return raw?.kind === kind ? { kind, observation: raw.observation } : null;
  }
  if (kind === 'STAGE_ENTRY' || kind === 'EVENT') {
    const raw = record(input, kind === 'STAGE_ENTRY' ? ['kind', 'stageId'] : ['kind', 'stageId', 'eventId', 'role'], ['observation']);
    if (raw?.kind !== kind || !identifier(raw.stageId)) return null;
    const { stageId, eventId, role, observation } = raw;
    if (kind === 'STAGE_ENTRY') return { kind, stageId, observation };
    if (identifier(eventId) && eventRole(role)) return { kind, stageId, eventId, role, observation };
  }
  return null;
}

function stagePolicies(input: unknown, timing: OfflineClockTiming, targetStartUs: number) {
  const values = array(input, ROLES.length);
  if (!values || values.length === 0) return null;
  const stages = new Map<string, OfflineClockStagePolicy>();
  const stageForRole = new Map<OfflineClockEventRole, string>();
  for (const value of values) {
    const raw = record(value, ['stageId', 'deadlineUtcUs', 'budgetUs', 'roles']);
    if (!raw) return null;
    const { stageId, deadlineUtcUs, budgetUs } = raw;
    const assigned = array(raw.roles, ROLES.length);
    // An offline stage may set an absolute deadline after cutoff to exercise
    // the independent cutoff gate. It cannot exceed the immutable target start.
    if (!identifier(stageId) || stages.has(stageId) || !bounded(deadlineUtcUs, timing.dispatchUtcUs + 1, targetStartUs)
      || !bounded(budgetUs, 1, MAX_STAGE_BUDGET_US) || !assigned || assigned.length === 0) return null;
    const roles: OfflineClockEventRole[] = [];
    for (const role of assigned) {
      if (!eventRole(role) || stageForRole.has(role)) return null;
      stageForRole.set(role, stageId);
      roles.push(role);
    }
    stages.set(stageId, { stageId, deadlineUtcUs, budgetUs, roles });
  }
  return stageForRole.size === ROLES.length ? { stages, stageForRole } : null;
}

function stageDiagnostics(policy: OfflineClockStagePolicy, entry: ClockPoint | undefined, now: ClockPoint): OfflineClockStageDiagnostics {
  return Object.freeze({ stageId: policy.stageId, deadlineUtcUs: policy.deadlineUtcUs, budgetUs: policy.budgetUs,
    entryUtcUs: entry?.diagnostics.utcUs ?? null, entryMonoUs: entry?.diagnostics.monoUs ?? null,
    worstElapsedUs: entry ? now.diagnostics.monoUs.latest - entry.diagnostics.monoUs.earliest : null });
}

function report(status: ReportStatus, sessionId: string | null = null, timing: OfflineClockTiming | null = null,
  decisions: OfflineClockDecision[] = [], fault: OfflineClockFault | null = null): OfflineClockReport {
  return Object.freeze({ ...status, mode: 'OFFLINE_ONLY', productionActivation: false, genuineAcquisitionAuthority: false,
    sessionId, timing, decisions: Object.freeze(decisions), fault });
}

/**
 * Pure ordered replay; pass complete fixture history. Only this history retains
 * faults, stage entries and original event IDs. Replacing or omitting history,
 * or creating another fixture, is not evidence of real-world recovery.
 * Audit only labels a reference to prior eligible timing; it performs no read
 * or verification, supplies no original timing, and cannot unlock a request.
 */
export function evaluateOfflineAcquisitionClock(context?: unknown, history?: unknown): OfflineClockReport {
  if (context === undefined) return report({ status: 'DISABLED', reason: 'OFFLINE_CONTEXT_REQUIRED' });
  const raw = record(context, ['mode', 'sessionId', 'targetStartUs', 'stages']);
  if (raw?.mode !== 'OFFLINE_FIXTURE' || !identifier(raw.sessionId) || !bounded(raw.targetStartUs, DISPATCH_LEAD_US, MAX_TIME_US)) {
    return report({ status: 'REJECTED', reason: 'INVALID_OFFLINE_CONTEXT' });
  }
  const { sessionId, targetStartUs } = raw;
  const dispatchUtcUs = targetStartUs - DISPATCH_LEAD_US;
  const timing = Object.freeze({ dispatchUtcUs, latestDispatchUtcUs: dispatchUtcUs + DISPATCH_JITTER_US,
    cutoffUtcUs: targetStartUs - CUTOFF_LEAD_US });
  const policies = stagePolicies(raw.stages, timing, targetStartUs);
  if (!policies) return report({ status: 'REJECTED', reason: 'INVALID_STAGE_POLICY' }, sessionId, timing);
  const entries = array(history, MAX_HISTORY_LENGTH);
  if (!entries) return report({ status: 'REJECTED', reason: 'INVALID_HISTORY' }, sessionId, timing);

  let first: ClockPoint | null = null;
  let previous: ClockPoint | null = null;
  let fault: OfflineClockFault | null = null;
  let initialSubmitted = false;
  let initialEligible = false;
  const eventIds = new Set<string>();
  const eligible = new Map<string, OfflineClockEventRole>();
  const stageIds = new Set<string>();
  const stageEntries = new Map<string, ClockPoint>();
  const decisions = entries.map((entry, index): OfflineClockDecision => {
    const item = action(entry);
    let clock: OfflineClockSampleDiagnostics | null = null;
    let continuity: readonly OfflineClockContinuityDiagnostics[] = Object.freeze([]);
    let stage: OfflineClockStageDiagnostics | null = null;
    function decide(decision: DecisionKind, role = item?.kind === 'EVENT' ? item.role : null): OfflineClockDecision {
      return Object.freeze({ ...decision, index, kind: item?.kind ?? null, role,
        eventId: item?.kind === 'EVENT' ? item.eventId : null, originalEventId: item?.kind === 'DETERMINISTIC_AUDIT' ? item.originalEventId : null,
        clock, continuity, stage, fault });
    }
    function refuse(reason: Refusal): OfflineClockDecision {
      return decide({ outcome: 'OFFLINE_TIMING_REJECTED', reason });
    }
    function stick(reason: OfflineClockFaultReason): OfflineClockDecision {
      fault = Object.freeze({ atIndex: index, reason });
      return decide({ outcome: 'CLOCK_FAULT', reason });
    }

    if (!item) return refuse('INVALID_ACTION');
    // The first clock fault is sticky: every recognized action after it,
    // including deterministic audits, returns CLOCK_FAULT/STICKY_CLOCK_FAULT.
    // Malformed actions are handled above and remain INVALID_ACTION without
    // clearing the retained fault.
    if (fault) return decide({ outcome: 'CLOCK_FAULT', reason: 'STICKY_CLOCK_FAULT' });
    if (item.kind === 'DETERMINISTIC_AUDIT') {
      const role = eligible.get(item.originalEventId);
      return role ? decide({ outcome: 'AUDIT_ONLY', reason: 'AUDIT_OF_ELIGIBLE_ORIGINAL_EVENT' }, role) : refuse('NO_ELIGIBLE_ORIGINAL_EVENT');
    }

    // A clock-health fault in a well-formed timed action takes priority over an
    // ordinary refusal. A missing original event observation is not in itself
    // evidence of a clock malfunction, but its ID cannot be used again.
    let point: ClockPoint | null = null;
    if (item.kind === 'CLOCK_SAMPLE' || (item.observation !== undefined && item.observation !== null)) {
      const checked = checkClock(item.observation);
      clock = checked.diagnostics ?? null;
      if ('reason' in checked) return stick(checked.reason);
      if (previous && first) {
        const previousComparison = compare(checked, previous, 'PREVIOUS');
        const firstComparison = compare(checked, first, 'FIRST');
        continuity = Object.freeze([previousComparison, firstComparison]);
        const mismatch = continuityFault(checked, previous);
        if (mismatch) return stick(mismatch);
        if (disjoint(previousComparison)) return stick('PREVIOUS_ELAPSED_DIVERGENCE');
        if (disjoint(firstComparison)) return stick('FIRST_ELAPSED_DIVERGENCE');
      }
      point = checked;
      first ??= point;
      previous = point;
    }
    if (item.kind === 'CLOCK_SAMPLE') return decide({ outcome: 'CLOCK_OBSERVED', reason: 'CLOCK_EVIDENCE_ACCEPTED' });

    const policy = policies.stages.get(item.stageId);
    if (item.kind === 'STAGE_ENTRY') {
      if (!policy) return refuse('STAGE_NOT_DEFINED');
      if (stageIds.has(item.stageId)) return refuse('STAGE_ALREADY_ENTERED');
      stageIds.add(item.stageId);
      if (!point) return refuse('MISSING_ORIGINAL_OBSERVATION');
      stage = stageDiagnostics(policy, point, point);
      if (point.diagnostics.utcUs.latest >= timing.cutoffUtcUs) return refuse('AT_OR_AFTER_SCIENTIFIC_CUTOFF');
      if (point.diagnostics.utcUs.latest >= policy.deadlineUtcUs) return refuse('AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE');
      stageEntries.set(item.stageId, point);
      return decide({ outcome: 'STAGE_ENTERED', reason: 'STAGE_ENTRY_TIMING_ELIGIBLE' });
    }

    if (eventIds.has(item.eventId)) {
      // A refused INITIAL_SEND still consumes the single initial-send slot,
      // including when its refusal is the duplicate-ID rule. This prevents a
      // later fresh-ID INITIAL_SEND from replacing the rejected original.
      if (item.role === 'INITIAL_SEND') initialSubmitted = true;
      return refuse('EVENT_ID_ALREADY_SEEN');
    }
    eventIds.add(item.eventId);
    if (item.role === 'INITIAL_SEND') {
      if (initialSubmitted) return refuse('INITIAL_DISPATCH_ALREADY_SUBMITTED');
      initialSubmitted = true;
    }
    if (!point) return refuse('MISSING_ORIGINAL_OBSERVATION');
    const stageEntry = stageEntries.get(item.stageId);
    if (policy) stage = stageDiagnostics(policy, stageEntry, point);
    const utc = point.diagnostics.utcUs;
    if (utc.latest >= timing.cutoffUtcUs) return refuse('AT_OR_AFTER_SCIENTIFIC_CUTOFF');
    if (item.role === 'INITIAL_SEND') {
      if (utc.earliest < timing.dispatchUtcUs) return refuse('DISPATCH_INTERVAL_TOO_EARLY');
      if (utc.latest > timing.latestDispatchUtcUs) return refuse('DISPATCH_INTERVAL_TOO_LATE');
    } else if (!initialEligible) return refuse('INITIAL_DISPATCH_NOT_ELIGIBLE');
    if (!policy || policies.stageForRole.get(item.role) !== item.stageId) return refuse('EVENT_STAGE_MISMATCH');
    if (!stageEntry || !stage || stage.worstElapsedUs === null) return refuse('STAGE_NOT_ENTERED');
    if (utc.latest >= policy.deadlineUtcUs) return refuse('AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE');
    if (stage.worstElapsedUs >= policy.budgetUs) return refuse('AT_OR_AFTER_STAGE_ELAPSED_BUDGET');
    if (item.role === 'INITIAL_SEND') initialEligible = true;
    eligible.set(item.eventId, item.role);
    return decide({ outcome: 'OFFLINE_TIMING_ELIGIBLE', reason: 'EVENT_TIMING_ELIGIBLE' });
  });
  return report({ status: 'EVALUATED', reason: 'OFFLINE_HISTORY_EVALUATED' }, sessionId, timing, decisions, fault);
}
