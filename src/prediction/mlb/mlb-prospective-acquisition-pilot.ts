import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import { extractLastCompletedPlayEnd } from '../../lib/backtesting/mlb/live-history/completion-extractor';
import { formatMLBCalendarDate } from '../../lib/backtesting/mlb/live-history/historical-date';
import {
  MLBStatsApiClient, mlbProspectiveClockObservationSchema, mlbProspectiveEvidenceRequestSchema, prospectiveEvidenceUrl,
  type MLBProspectiveClockObservation, type MLBProspectiveEvidenceObservation, type MLBProspectiveEvidenceRequest,
  type MLBProspectiveEvidenceTransport,
} from '../../lib/research-data/mlb/stats-api-client';
import {
  MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1, validateMLBOperationalTeamGameCollectionV1,
  type MLBOperationalTeamGameScheduleEntryV1, type MLBOperationalTeamGameOutcomeObservationV1,
  type MLBOperationalTeamGameCollectionResultV1,
} from './mlb-operational-team-game-evidence-v1';
import {
  claimAcquisitionRun, commitAcquisitionAttempt, lockExactAcquisitionPopulationPlan, readVerifiedAcquisitionPopulationPlan,
  MLBProspectiveAcquisitionStoreError, recordAcquisitionAttemptIntent,
  type MLBProspectiveAcquisitionReceipt, type MLBProspectiveAcquisitionStoreOptions, type MLBProspectiveDurabilityAcknowledgment,
} from './mlb-prospective-acquisition-store';
import { computeScientificCutoffAt } from './mlb-prospective-t360-capture-contract';

// Fixed, deliberately stricter than the permitted two-worker ceiling. A
// sequential request consumes one wave; there are no queued or retry workers.
export const MLB_SYNTHETIC_PILOT_RULES = Object.freeze({
  membership: 'DECLARED_DATES_ORDERED_TARGET_TEAMS_ALL_SLOTS',
  outcomes: 'VALIDATOR_REQUIRED_AND_POLICY_ALLOWED',
  exclusions: 'FAIL_CLOSED_ON_UNRESOLVED_OR_VALIDATOR_CONFLICT',
  scheduleRequests: 1, outcomeRequests: 12, attemptsPerRequest: 1, concurrency: 1,
  jitterMs: 5000, maxUncertaintyMs: 1000, windowMs: 900000,
  scheduleMs: 65000, planningMs: 30000, outcomeMs: 25000, finalAccountingMs: 60000,
  scheduleBytes: 16 * 1024 * 1024, outcomeBytes: 8 * 1024 * 1024,
} as const);
const rules = MLB_SYNTHETIC_PILOT_RULES;
const ruleSchema = z.object({
  membership: z.literal(rules.membership), outcomes: z.literal(rules.outcomes), exclusions: z.literal(rules.exclusions),
  scheduleRequests: z.literal(rules.scheduleRequests), outcomeRequests: z.literal(rules.outcomeRequests),
  attemptsPerRequest: z.literal(rules.attemptsPerRequest), concurrency: z.literal(rules.concurrency),
  jitterMs: z.literal(rules.jitterMs), maxUncertaintyMs: z.literal(rules.maxUncertaintyMs), windowMs: z.literal(rules.windowMs),
  scheduleMs: z.literal(rules.scheduleMs), planningMs: z.literal(rules.planningMs), outcomeMs: z.literal(rules.outcomeMs),
  finalAccountingMs: z.literal(rules.finalAccountingMs), scheduleBytes: z.literal(rules.scheduleBytes), outcomeBytes: z.literal(rules.outcomeBytes),
}).strict().readonly();
const id = z.number().int().positive().safe();
const season = z.number().int().min(1900).max(9999);
const providerSeason = z.string().regex(/^\d{4}$/).transform(Number).pipe(season);
const component = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
});
// Accept provider UTC seconds or milliseconds and reject normalized invalid dates.
const utc = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/).refine((s) => {
  const d = new Date(s);
  return Number.isFinite(d.getTime()) && d.toISOString() === (s.length === 20 ? `${s.slice(0, -1)}.000Z` : s);
});
const canonicalUtc = utc.refine((s) => s.length === 24);
const coverage = z.object({ startDate: isoDate, endDate: isoDate }).strict().readonly();
const planSchema = z.object({
  version: z.literal(1), designation: z.literal('SYNTHETIC'), permitId: component,
  captureRoot: z.string().min(2).max(4096).refine((s) => isAbsolute(s) && resolve(s) === s && !/[\u0000-\u001f\\]/.test(s)),
  target: z.object({ gamePk: id, homeTeamId: id, awayTeamId: id, season, gameType: z.literal('R'),
    officialDate: isoDate, scheduledStartAt: canonicalUtc }).strict().readonly(),
  dispatchAt: canonicalUtc, cutoffAt: canonicalUtc,
  policy: z.enum(['REGULAR_SEASON_ONLY_EXPERIMENT', 'REGULAR_AND_SPRING_EXPERIMENT']), coverage, rules: ruleSchema,
}).strict().readonly().refine(({ target, dispatchAt, cutoffAt, coverage: { startDate, endDate } }) => {
  const computed = computeScientificCutoffAt(target.scheduledStartAt);
  return computed.ok && computed.scientificCutoffAt === cutoffAt && Date.parse(cutoffAt) - Date.parse(dispatchAt) === rules.windowMs
    && target.homeTeamId !== target.awayTeamId && formatMLBCalendarDate(new Date(target.scheduledStartAt)) === target.officialDate
    && startDate <= target.officialDate && target.officialDate <= endDate
    && [startDate, endDate, target.officialDate].every((date) => date.slice(0, 4) === String(target.season));
});
const permitSchema = z.object({ version: z.literal(1), designation: z.literal('SYNTHETIC'),
  enabled: z.literal(true), permitId: component, planDigest: hash }).strict().readonly();

export type MLBProspectiveAcquisitionPlan = z.infer<typeof planSchema>;
export type MLBProspectiveAcquisitionPermit = z.infer<typeof permitSchema>;
export interface MLBProspectiveAcquisitionClock {
  readonly context: 'TRUSTED_SYNTHETIC';
  readonly observe: () => MLBProspectiveClockObservation;
  /** Optional offline pre-arm. Receives the fixed earliest allowed UTC time. */
  readonly waitUntilDispatch?: (dispatchUtcMs: number, signal?: AbortSignal) => Promise<void>;
}
// Privileged, in-process composition boundary, not untrusted request data.
// Only the offline test host supplies this allowlist, byte source, and clock.
// Code that controls these dependencies (or the runtime/FS) is in the TCB.
export interface MLBProspectiveOfflineAuthority {
  readonly permits: readonly MLBProspectiveAcquisitionPermit[];
  readonly transport: MLBProspectiveEvidenceTransport;
  readonly clock: MLBProspectiveAcquisitionClock;
  readonly beforeStoreBoundary?: MLBProspectiveAcquisitionStoreOptions['beforeBoundary'];
}

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
// Zod rebuilds each strict object in schema order. No input key order, dates,
// undefined fields, coercion, external serialization or ambient defaults.
export function digestMLBProspectiveAcquisitionPlan(plan: MLBProspectiveAcquisitionPlan): string {
  return sha256(JSON.stringify(planSchema.parse(plan)));
}

type StoreResult = Awaited<ReturnType<typeof commitAcquisitionAttempt>>;
// Process-local defense in depth; disk fencing remains root-scoped and the
// runtime/raw transport themselves are trusted, not adversarial plugins.
const consumedObservations = new WeakSet<MLBProspectiveEvidenceObservation>();
type Stage = 'DISABLED' | 'PLANNED' | 'DISPATCHING' | 'ACQUIRING_SCHEDULE' | 'PLANNING_OUTCOMES'
  | 'ACQUIRING_OUTCOMES' | 'COMPLETE_EVIDENCE_CAPTURED' | 'VALIDATED_EVIDENCE';
type Failure = 'INCOMPLETE_EVIDENCE' | 'LATE_ACQUISITION' | 'INTERRUPTED' | 'CONFLICTING_EVIDENCE'
  | 'INTEGRITY_FAILURE' | 'DISPATCH_WINDOW_REJECTED' | 'BUDGET_EXHAUSTED';
type Attempt = {
  attemptId: string; attemptNumber: number; request: MLBProspectiveEvidenceRequest;
  status: 'VERIFIED' | 'FAILED' | 'LATE' | 'CONFLICTING' | 'INTERRUPTED' | 'NOT_ATTEMPTED';
  reason: string | null; dispatched: boolean; initiation: MLBProspectiveClockObservation | null;
  observation: MLBProspectiveEvidenceObservation | null;
  intent: MLBProspectiveDurabilityAcknowledgment | null; receipt: MLBProspectiveAcquisitionReceipt | null;
  receiptSha256: string | null; durability: MLBProspectiveDurabilityAcknowledgment | null;
  verifiedReadAt: MLBProspectiveClockObservation | null;
};
type Tuple = { gamePk: number; homeTeamId: number; awayTeamId: number; season: number; gameType: string;
  officialDate: string; scheduledStartAt: string; status: string; doubleHeader: string | null;
  gameNumber: number | null; rescheduledFromGamePk: number | null };
type Slot = { receiptSha256: string; bodySha256: string; path: string; containerIndex: number; traversalIndex: number;
  gamePk: number | null; tuple: Tuple | null; teamIds: readonly number[];
  disposition: 'TARGET' | 'UNRELATED' | 'REQUIRED' | 'EXCLUDED' | 'UNRESOLVED'; reason: string | null };
type Membership = { readonly gamePk: number; readonly teamIds: readonly number[] };
type Population = { readonly version: 1; readonly designation: 'SYNTHETIC'; readonly rootIdentity: string;
  readonly runId: string; readonly planDigest: string; readonly policy: MLBProspectiveAcquisitionPlan['policy'];
  readonly scheduleReceiptSha256: string; readonly scheduleBodySha256: string; readonly slots: readonly Readonly<Slot>[];
  readonly required: readonly Membership[]; readonly physicalCount: number; readonly logicalCount: number;
  readonly remainingOutcomeRequests: number; readonly failures: readonly string[] };
export interface MLBProspectiveOutcomePlanLock {
  readonly populationPlanDigest: string;
  readonly lockSha256: string;
  readonly acknowledgment: MLBProspectiveDurabilityAcknowledgment;
  readonly verifiedReadAt: MLBProspectiveClockObservation;
}
export interface MLBProspectiveAcquisitionResult {
  readonly designation: 'SYNTHETIC';
  readonly status: 'DISABLED' | 'VALIDATED_EVIDENCE' | Failure;
  readonly lifecycle: readonly Stage[];
  readonly reason: string | null;
  readonly completeness: 'NOT_ESTABLISHED' | 'ALL_REQUIRED_ACQUISITIONS_VERIFIED';
  readonly plan: MLBProspectiveAcquisitionPlan | null;
  readonly run: Readonly<{ runId: string; planDigest: string }> | null;
  readonly claim: MLBProspectiveDurabilityAcknowledgment | null;
  readonly clockContext: 'TRUSTED_SYNTHETIC' | null;
  readonly workerStartedAt: MLBProspectiveClockObservation | null;
  readonly population: Population | null;
  readonly lock: MLBProspectiveOutcomePlanLock | null;
  readonly attempts: readonly Readonly<Attempt>[];
  readonly validators: readonly MLBOperationalTeamGameCollectionResultV1[];
  readonly validationAt: MLBProspectiveClockObservation | null;
  readonly reportedAt: MLBProspectiveClockObservation | null;
}

class PilotStop extends Error {
  constructor(readonly status: Failure, reason: string) { super(reason); }
}
function stop(status: Failure, reason: string): never { throw new PilotStop(status, reason); }

function clockSampler(observe: MLBProspectiveAcquisitionClock['observe']) {
  let first: MLBProspectiveClockObservation | null = null;
  let last: MLBProspectiveClockObservation | null = null;
  let failure: PilotStop | null = null;
  return () => {
    if (failure) throw failure;
    try {
      const now = mlbProspectiveClockObservationSchema.parse(observe());
      const disagrees = (past: MLBProspectiveClockObservation) =>
        Math.abs((now.utcMs - past.utcMs) - (now.monotonicMs - past.monotonicMs)) > now.uncertaintyMs + past.uncertaintyMs;
      if (now.uncertaintyMs > rules.maxUncertaintyMs || (last && (now.utcMs < last.utcMs || now.monotonicMs < last.monotonicMs
          || disagrees(last))) || (first && disagrees(first))) throw new Error('Clock is out of bounds');
      first ??= now;
      last = now;
      return now;
    } catch {
      failure = new PilotStop('INTEGRITY_FAILURE', 'INVALID_OR_DISAGREEING_CLOCK');
      throw failure;
    }
  };
}
const earliest = (t: MLBProspectiveClockObservation) => t.utcMs - t.uncertaintyMs;
const latest = (t: MLBProspectiveClockObservation) => t.utcMs + t.uncertaintyMs;
function mustPrecede(t: MLBProspectiveClockObservation, cutoff: number, stageEnd: number, event: string) {
  if (latest(t) >= cutoff) stop('LATE_ACQUISITION', `${event}_AT_OR_AFTER_CUTOFF`);
  if (latest(t) >= stageEnd) stop('BUDGET_EXHAUSTED', `${event}_AT_OR_AFTER_STAGE_DEADLINE`);
}
function decode(bytes: Uint8Array): unknown {
  let text: string;
  let value: unknown;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    value = JSON.parse(text);
  }
  catch { return stop('INCOMPLETE_EVIDENCE', 'INVALID_RETAINED_JSON'); }

  // Native parsing establishes syntax. Walk its original text, not the
  // collapsed result. Only a string followed by a colon can be an object key.
  // No recursion; at most 64 open containers, with key storage proportional
  // to the already byte-capped input and released when each object closes.
  const containers: (Set<string> | null)[] = [];
  const maxDepth = 64;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '{' || char === '[') {
      if (containers.length === maxDepth) stop('INCOMPLETE_EVIDENCE', 'RETAINED_JSON_NESTING_LIMIT');
      containers.push(char === '{' ? new Set<string>() : null);
    } else if (char === '}' || char === ']') {
      containers.pop();
    } else if (char === '"') {
      const start = i++;
      while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      const keys = containers.at(-1);
      if (!keys) continue;
      let next = i + 1;
      while (text[next] === ' ' || text[next] === '\t' || text[next] === '\n' || text[next] === '\r') next++;
      if (text[next] === ':') {
        const key: string = JSON.parse(text.slice(start, i + 1));
        if (keys.has(key)) stop('INCOMPLETE_EVIDENCE', 'DUPLICATE_RETAINED_JSON_KEY');
        keys.add(key);
      }
    }
  }
  return value;
}
const reportedStatus = z.object({ abstractGameState: z.string(), detailedState: z.string(), codedGameState: z.string().optional(),
  startTimeTBD: z.literal(false).optional() });
// Preserve final handling and the Completed Early veto. Upcoming is limited
// to the consistent combinations evidenced by local synthetic fixtures.
function normalizeStatus(status: z.infer<typeof reportedStatus>) {
  const code = status.codedGameState;
  switch (status.detailedState) {
    case 'Completed Early': return 'UNKNOWN';
    case 'Final': case 'Game Over':
      return status.abstractGameState === 'Final' && (code === undefined || code === 'F' || code === 'O') ? 'FINAL' : 'UNKNOWN';
    case 'Postponed': return 'POSTPONED';
    case 'Cancelled': return 'CANCELLED';
    case 'Suspended': return 'SUSPENDED';
    default:
      if (status.abstractGameState === 'Live') return 'LIVE';
      return status.abstractGameState === 'Preview' && ((code === 'S' && status.detailedState === 'Scheduled')
        || (code === 'P' && status.detailedState === 'Pre-Game')) ? 'UPCOMING' : 'UNKNOWN';
  }
}
const sides = z.object({ home: z.object({ team: z.object({ id }) }), away: z.object({ team: z.object({ id }) }) });
const typeCode = z.string().regex(/^[A-Z]$/);
const rawSlot = z.object({ gamePk: id, teams: sides, season: providerSeason, gameType: typeCode, officialDate: isoDate,
  gameDate: utc, startTimeTBD: z.literal(false).optional(), status: reportedStatus,
  doubleHeader: z.string().min(1).max(30).optional(), gameNumber: id.optional(), rescheduledFromGamePk: id.optional() });
const dateContainer = z.object({ date: isoDate, games: z.array(z.unknown()) });

function traverse(body: unknown, retained: StoreResult, plan: MLBProspectiveAcquisitionPlan): Slot[] {
  const dates = z.object({ dates: z.array(z.unknown()) }).safeParse(body);
  if (!dates.success) stop('INCOMPLETE_EVIDENCE', 'INVALID_SCHEDULE_ENVELOPE');
  const { target, coverage: { startDate, endDate } } = plan;
  const teamIds = [target.homeTeamId, target.awayTeamId];
  const slots: Slot[] = [];
  function add(raw: unknown, containerIndex: number, gameIndex: number | null, date: string | null) {
    const identity = z.object({ gamePk: id, teams: sides }).safeParse(raw);
    const pk = z.object({ gamePk: id }).safeParse(raw);
    const gamePk = pk.success ? pk.data.gamePk : null;
    const teams = identity.success ? [identity.data.teams.home.team.id, identity.data.teams.away.team.id] : [];
    const memberships = teamIds.filter((teamId) => teams.includes(teamId));
    const parsed = rawSlot.safeParse(raw);
    const g = parsed.success ? parsed.data : null;
    const tuple = g && teams[0] !== teams[1] && g.officialDate === date && date >= startDate && date <= endDate
      && (g.gamePk !== target.gamePk || g.status.startTimeTBD === false)
      ? { gamePk: g.gamePk, homeTeamId: g.teams.home.team.id, awayTeamId: g.teams.away.team.id, season: g.season,
        gameType: g.gameType, officialDate: g.officialDate, scheduledStartAt: new Date(g.gameDate).toISOString(),
        status: normalizeStatus(g.status), doubleHeader: g.doubleHeader ?? null, gameNumber: g.gameNumber ?? null,
        rescheduledFromGamePk: g.rescheduledFromGamePk ?? null } : null;
    const unrelated = tuple !== null && gamePk !== target.gamePk && memberships.length === 0;
    slots.push({ receiptSha256: retained.receiptSha256, bodySha256: retained.receipt.observation.bodySha256,
      path: gameIndex === null ? `$.dates[${containerIndex}]` : `$.dates[${containerIndex}].games[${gameIndex}]`,
      containerIndex, traversalIndex: slots.length, gamePk, tuple, teamIds: memberships,
      disposition: unrelated ? 'UNRELATED' : 'UNRESOLVED', reason: tuple ? null : 'MALFORMED_OR_OUT_OF_SCOPE_SLOT' });
  }
  dates.data.dates.forEach((raw, index) => {
    const c = dateContainer.safeParse(raw);
    if (!c.success) {
      // Preserve every identifiable game slot even when its container is malformed.
      const games = z.object({ games: z.array(z.unknown()) }).safeParse(raw);
      if (games.success && games.data.games.length) games.data.games.forEach((g, i) => add(g, index, i, null));
      else add(null, index, null, null);
    } else c.data.games.forEach((g, i) => add(g, index, i, c.data.date));
  });
  return slots;
}

function validateTeams(plan: MLBProspectiveAcquisitionPlan, slots: readonly Slot[], scheduleAt: Date,
  outcomes: ReadonlyMap<number, MLBOperationalTeamGameOutcomeObservationV1>) {
  return [plan.target.homeTeamId, plan.target.awayTeamId].map((teamId) => {
    const schedule: MLBOperationalTeamGameScheduleEntryV1[] = [];
    const projectedOutcomes: MLBOperationalTeamGameOutcomeObservationV1[] = [];
    for (const { tuple: t, teamIds } of slots) {
      if (!t || (t.gamePk !== plan.target.gamePk && !teamIds.includes(teamId))) continue;
      schedule.push({ gamePk: t.gamePk, homeTeamId: t.homeTeamId, awayTeamId: t.awayTeamId, sourceSeason: t.season,
        rawGameType: t.gameType, officialDate: t.officialDate, scheduledStart: new Date(t.scheduledStartAt), status: t.status,
        acquiredAt: scheduleAt, scheduleSource: 'SYNTHETIC_RETAINED_SCHEDULE', providerObservationTime: null,
        doubleHeader: t.doubleHeader, gameNumber: t.gameNumber, rescheduledFromGamePk: t.rescheduledFromGamePk });
      const outcome = outcomes.get(t.gamePk);
      if (outcome) projectedOutcomes.push(outcome);
    }
    // The locked validator has no SYNTHETIC mode. Run its reconstruction
    // semantic projection, never GENUINE_PROSPECTIVE. The strict observed
    // synthetic chronology is enforced independently before this projection.
    return validateMLBOperationalTeamGameCollectionV1({ contractVersion: MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
      targetGamePk: plan.target.gamePk, targetHomeTeamId: plan.target.homeTeamId, targetAwayTeamId: plan.target.awayTeamId,
      intendedTeamId: teamId, season: plan.target.season, seasonSource: 'COLLECTION_INPUT',
      scheduledStart: new Date(plan.target.scheduledStartAt), cutoff: new Date(plan.cutoffAt), acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
      scheduleQueryScope: prospectiveEvidenceUrl({ kind: 'schedule', ...plan.coverage }), expectedGameCount: schedule.length,
      scheduleSource: 'SYNTHETIC_RETAINED_SCHEDULE', scheduleAcquiredAt: scheduleAt, schedule, outcomes: projectedOutcomes });
  });
}

type Run = { runId: string; planDigest: string };
function planPopulation(plan: MLBProspectiveAcquisitionPlan, run: Run, retained: StoreResult, scheduleAt: Date, slots: Slot[]) {
  const counts = new Map<number, number>();
  for (const s of slots) if (s.gamePk !== null) counts.set(s.gamePk, (counts.get(s.gamePk) ?? 0) + 1);
  const cutoff = Date.parse(plan.cutoffAt);
  const validations = validateTeams(plan, slots, scheduleAt, new Map());
  const requires = new Map<number, readonly number[]>();
  for (const v of validations) {
    const team = v.target.intendedTeamId;
    if (team !== null) for (const pk of v.missingRequiredOutcomeGameIds) requires.set(pk, [...(requires.get(pk) ?? []), team]);
  }
  const required: Membership[] = [];
  const failures: string[] = [];
  if (counts.get(plan.target.gamePk) !== 1) failures.push('MISSING_OR_AMBIGUOUS_TARGET');
  const failSlot = (slot: Slot, reason: string) => { slot.disposition = 'UNRESOLVED'; slot.reason = reason; failures.push(`${slot.path}:${reason}`); };
  for (const slot of slots) {
    const t = slot.tuple;
    if (slot.disposition === 'UNRELATED') continue;
    if (!t) { failSlot(slot, slot.reason ?? 'UNRESOLVED_SLOT'); continue; }
    if (counts.get(t.gamePk) !== 1) { failSlot(slot, 'RELEVANT_DUPLICATE'); continue; }
    const memberships = requires.get(t.gamePk);
    if (t.gamePk === plan.target.gamePk) {
      const target = plan.target;
      if (memberships) failSlot(slot, 'TARGET_IN_REQUIRED_SET');
      else if (t.homeTeamId !== target.homeTeamId || t.awayTeamId !== target.awayTeamId || t.season !== target.season
          || t.gameType !== target.gameType || t.officialDate !== target.officialDate || t.scheduledStartAt !== target.scheduledStartAt
          || t.status !== 'UPCOMING') failSlot(slot, 'DECLARED_TARGET_CONFLICT');
      else slot.disposition = 'TARGET';
      continue;
    }
    if (t.season !== plan.target.season) { failSlot(slot, 'RELEVANT_SEASON_CONFLICT'); continue; }
    const allowed = t.gameType === 'R' || (t.gameType === 'S' && plan.policy === 'REGULAR_AND_SPRING_EXPERIMENT');
    if ((Date.parse(t.scheduledStartAt) <= cutoff) !== Boolean(memberships) ||
        (memberships && (memberships.length !== slot.teamIds.length || memberships.some((team) => !slot.teamIds.includes(team))))) {
      failSlot(slot, 'VALIDATOR_MEMBERSHIP_MISMATCH'); continue;
    }
    if (!allowed && memberships) { failSlot(slot, 'POPULATION_VALIDATOR_CONFLICT'); continue; }
    if (!memberships) {
      if (t.status !== 'UPCOMING') { failSlot(slot, 'UNRESOLVED_NO_OUTCOME_STATE'); continue; }
      slot.disposition = 'EXCLUDED'; slot.reason = allowed ? 'FUTURE_SCHEDULED_START' : 'GAME_TYPE_OUTSIDE_POLICY';
    } else {
      slot.disposition = 'REQUIRED';
      required.push({ gamePk: t.gamePk, teamIds: slot.teamIds });
    }
  }
  const budgetExceeded = required.length > rules.outcomeRequests;
  if (budgetExceeded) failures.push('REQUIRED_SET_EXCEEDS_BUDGET');
  const population: Population = { version: 1, designation: 'SYNTHETIC', rootIdentity: retained.receipt.rootIdentity, ...run,
    policy: plan.policy, scheduleReceiptSha256: retained.receiptSha256, scheduleBodySha256: retained.receipt.observation.bodySha256,
    slots, required, physicalCount: required.length, logicalCount: required.reduce((n, m) => n + m.teamIds.length, 0),
    remainingOutcomeRequests: rules.outcomeRequests - required.length, failures };
  return { population, validations, budgetExceeded };
}

// Known alternate identity paths can corroborate but cannot replace the
// independent primary feed tuple. Reject direct conflicts if also reported.
const teamLink = z.object({ id }).optional();
const feedSide = z.object({ id, team: teamLink });
const lineSide = z.object({ runs: z.number().int().nonnegative().safe(), team: teamLink });
const feed = z.object({ gamePk: id.optional(), season: providerSeason.optional(), gameData: z.object({
  game: z.object({ pk: id, season: providerSeason, type: typeCode }), season: providerSeason.optional(), gameType: typeCode.optional(),
  teams: z.object({ home: feedSide, away: feedSide }), status: reportedStatus,
}), liveData: z.object({ linescore: z.object({ currentInning: id.optional(), teams: z.object({ home: lineSide, away: lineSide }) }),
  plays: z.object({ allPlays: z.array(z.unknown()) }) }) });
function outcomeFrom(bytes: Uint8Array, t: Tuple, eof: MLBProspectiveClockObservation, cutoff: number): MLBOperationalTeamGameOutcomeObservationV1 {
  const body = decode(bytes);
  const parsed = feed.safeParse(body);
  if (!parsed.success) {
    const identity = feed.pick({ gamePk: true, gameData: true }).safeParse(body);
    if (!identity.success) stop('CONFLICTING_EVIDENCE', 'MISSING_OR_INVALID_INDEPENDENT_FEED_IDENTITY_OR_STATUS');
    stop('INCOMPLETE_EVIDENCE', 'INVALID_FEED_RESULT_FIELDS');
  }
  const { gamePk, gameData: { game, teams, status }, liveData: { linescore, plays } } = parsed.data;
  const differs = (alternate: number | string | undefined, primary: number | string) => alternate !== undefined && alternate !== primary;
  if ((gamePk !== undefined && gamePk !== game.pk) || game.pk !== t.gamePk || teams.home.id !== t.homeTeamId
      || teams.away.id !== t.awayTeamId || game.season !== t.season || game.type !== t.gameType
      || differs(parsed.data.season, game.season) || differs(parsed.data.gameData.season, game.season)
      || differs(parsed.data.gameData.gameType, game.type) || differs(teams.home.team?.id, teams.home.id)
      || differs(teams.away.team?.id, teams.away.id) || differs(linescore.teams.home.team?.id, teams.home.id)
      || differs(linescore.teams.away.team?.id, teams.away.id)) {
    stop('CONFLICTING_EVIDENCE', 'INDEPENDENT_FEED_IDENTITY_MISMATCH');
  }
  if (normalizeStatus(status) !== 'FINAL' || status.codedGameState !== 'F' || status.abstractGameState !== 'Final') {
    stop('INCOMPLETE_EVIDENCE', 'UNSUPPORTED_FEED_FINAL_STATE');
  }
  const last = z.object({ about: z.object({ isComplete: z.boolean(), endTime: utc.optional() }).optional() })
    .safeParse(plays.allPlays[plays.allPlays.length - 1]);
  const proxy = extractLastCompletedPlayEnd(last.success ? [last.data] : null);
  if (!proxy.ok) stop('INCOMPLETE_EVIDENCE', proxy.reason);
  const completed = proxy.completedAt.getTime();
  if (completed >= cutoff || completed > earliest(eof) || completed < Date.parse(t.scheduledStartAt)) {
    stop('CONFLICTING_EVIDENCE', 'COMPLETION_CHRONOLOGY_CONFLICT');
  }
  return { gamePk: game.pk, homeTeamId: teams.home.id, awayTeamId: teams.away.id, sourceSeason: game.season,
    status: 'FINAL', homeScore: linescore.teams.home.runs, awayScore: linescore.teams.away.runs, teamScoresByTeamId: null,
    innings: linescore.currentInning ?? null, inningsMeasurementSource: linescore.currentInning === undefined ? null : 'LINESCORE_CURRENT_INNING',
    completedAt: proxy.completedAt, completedAtSource: proxy.source, outcomeSource: 'SYNTHETIC_RETAINED_FEED',
    acquiredAt: new Date(eof.utcMs), providerObservationTime: null };
}

function failureOf(error: unknown): PilotStop {
  if (error instanceof PilotStop) return error;
  if (error instanceof MLBProspectiveAcquisitionStoreError) return new PilotStop('INTEGRITY_FAILURE', error.message);
  return new PilotStop('INTEGRITY_FAILURE', 'UNEXPECTED_OFFLINE_BOUNDARY_FAILURE');
}

export async function runMLBProspectiveAcquisitionPilot(
  input: Readonly<{ plan?: unknown; permit?: unknown; signal?: AbortSignal }> = {}, authority?: MLBProspectiveOfflineAuthority,
): Promise<MLBProspectiveAcquisitionResult> {
  const lifecycle: Stage[] = [];
  const attempts: Attempt[] = [];
  const report: {
    plan: MLBProspectiveAcquisitionPlan | null; run: Run | null; claim: MLBProspectiveDurabilityAcknowledgment | null;
    clockContext: 'TRUSTED_SYNTHETIC' | null; workerStartedAt: MLBProspectiveClockObservation | null; population: Population | null;
    lock: MLBProspectiveOutcomePlanLock | null; validators: MLBOperationalTeamGameCollectionResultV1[];
    validationAt: MLBProspectiveClockObservation | null;
  } = { plan: null, run: null, claim: null, clockContext: null, workerStartedAt: null, population: null, lock: null,
    validators: [], validationAt: null };
  let sample: (() => MLBProspectiveClockObservation) | null = null;
  const finish = (status: MLBProspectiveAcquisitionResult['status'], reason: string | null): MLBProspectiveAcquisitionResult => {
    let reportedAt: MLBProspectiveClockObservation | null = null;
    try { reportedAt = sample?.() ?? null; }
    catch { if (status === 'VALIDATED_EVIDENCE') { status = 'INTEGRITY_FAILURE'; reason = 'FINAL_CLOCK_FAILURE'; } }
    if (status === 'VALIDATED_EVIDENCE' || status === 'DISABLED') lifecycle.push(status);
    return { ...report, status, reason, lifecycle, attempts, designation: 'SYNTHETIC', reportedAt,
      completeness: lifecycle.includes('COMPLETE_EVIDENCE_CAPTURED') ? 'ALL_REQUIRED_ACQUISITIONS_VERIFIED' : 'NOT_ESTABLISHED' };
  };
  const planCheck = planSchema.safeParse(input.plan);
  const permitCheck = permitSchema.safeParse(input.permit);
  if (!planCheck.success || !permitCheck.success || !authority || !Array.isArray(authority.permits)
      || typeof authority.transport !== 'function') return finish('DISABLED', 'SYNTHETIC_PLAN_AND_TRUSTED_PERMIT_REQUIRED');
  const plan = planCheck.data;
  const permit = permitCheck.data;
  const planDigest = digestMLBProspectiveAcquisitionPlan(plan);
  const trusted = authority.permits.filter((value) => value?.permitId === permit.permitId);
  const expected = permitSchema.safeParse(trusted[0]);
  if (permit.planDigest !== planDigest || plan.permitId !== permit.permitId || trusted.length !== 1 || !expected.success
      || expected.data.planDigest !== planDigest) return finish('DISABLED', 'PERMIT_NOT_AUTHORIZED_FOR_EXACT_PLAN');
  report.plan = plan;
  lifecycle.push('PLANNED');
  if (authority.clock?.context !== 'TRUSTED_SYNTHETIC' || typeof authority.clock.observe !== 'function') {
    return finish('INTEGRITY_FAILURE', 'UNKNOWN_SYNTHETIC_CLOCK_CONTEXT');
  }
  report.clockContext = authority.clock.context;
  const clock = clockSampler(authority.clock.observe);
  sample = clock;
  const options = { captureRoot: plan.captureRoot, clock, beforeBoundary: authority.beforeStoreBoundary };
  const transport = authority.transport;
  const wait = authority.clock.waitUntilDispatch;
  const cutoff = Date.parse(plan.cutoffAt);
  const dispatch = Date.parse(plan.dispatchAt);
  const scheduleEnd = dispatch + rules.jitterMs + rules.scheduleMs;
  const absolutePlanningEnd = scheduleEnd + rules.planningMs;
  const outcomesEnd = absolutePlanningEnd + rules.outcomeRequests * rules.outcomeMs;
  const run = report.run = { runId: sha256(JSON.stringify([permit.permitId, planDigest])), planDigest };
  const client = new MLBStatsApiClient();
  const dispatchWindow = (now: MLBProspectiveClockObservation) => {
    if (earliest(now) < dispatch || latest(now) > dispatch + rules.jitterMs) {
      stop('DISPATCH_WINDOW_REJECTED', 'INITIATION_INTERVAL_OUTSIDE_DISPATCH_WINDOW');
    }
  };
  const newAttempt = (req: MLBProspectiveEvidenceRequest): Attempt => {
    const request = mlbProspectiveEvidenceRequestSchema.parse(req);
    const a: Attempt = { attemptNumber: attempts.length + 1, attemptId: request.kind === 'schedule' ? 'schedule' : `outcome-${request.gamePk}`,
      request, status: 'NOT_ATTEMPTED', reason: 'NOT_ADMITTED', dispatched: false, initiation: null,
      observation: null, intent: null, receipt: null, receiptSha256: null, durability: null, verifiedReadAt: null };
    attempts.push(a);
    return a;
  };
  function checkSignal() { if (input.signal?.aborted) stop('INTERRUPTED', 'OFFLINE_RUN_CANCELLED'); }
  async function acquire(a: Attempt, stageEnd: number, requestMs: number): Promise<StoreResult> {
    const { request, attemptId, attemptNumber } = a;
    const attempt = { ...run, attemptId, attemptNumber };
    const expectedUrl = prospectiveEvidenceUrl(request);
    let boundaryFailure: PilotStop | null = null;
    try {
      checkSignal();
      const admitted = clock();
      if (request.kind === 'schedule') dispatchWindow(admitted);
      else if (latest(admitted) + requestMs >= Math.min(cutoff - rules.finalAccountingMs, stageEnd)) {
        stop('BUDGET_EXHAUSTED', 'INSUFFICIENT_OUTCOME_AND_ACCOUNTING_BUDGET');
      }
      const localEnd = Math.min(stageEnd, earliest(admitted) + requestMs);
      mustPrecede(admitted, cutoff, localEnd, 'ATTEMPT_ADMISSION');
      a.intent = await recordAcquisitionAttemptIntent(options, { ...attempt, request });
      if (a.intent.rootIdentity !== report.claim?.rootIdentity) stop('INTEGRITY_FAILURE', 'INTENT_ROOT_MISMATCH');
      mustPrecede(a.intent.observedAt, cutoff, localEnd, 'INTENT_ACK');
      if (request.kind === 'prior-game-feed') {
        const lock = report.lock;
        if (!lock) stop('INTEGRITY_FAILURE', 'MISSING_PROCESS_OBSERVED_LOCK');
        const retainedPlan = await readVerifiedAcquisitionPopulationPlan(options, run, lock.populationPlanDigest);
        if (retainedPlan.rootIdentity !== a.intent.rootIdentity || retainedPlan.lockSha256 !== lock.lockSha256) {
          stop('INTEGRITY_FAILURE', 'SEALED_PLAN_LINKAGE_MISMATCH');
        }
      }
      const ready = clock();
      mustPrecede(ready, cutoff, localEnd, 'INTENT_VERIFIED');
      const timeoutMs = Math.floor(Math.min(localEnd, cutoff) - latest(ready));
      if (timeoutMs < 1) stop('BUDGET_EXHAUSTED', 'NO_SAFE_REQUEST_BUDGET');
      // Never accept a caller-supplied transport observation or client. The
      // private client mints from the raw callback of this one dispatch only.
      const observation = await client.openEvidenceResponse(request, { clock, timeoutMs, signal: input.signal,
        maxBodyBytes: request.kind === 'schedule' ? rules.scheduleBytes : rules.outcomeBytes,
        transport: (url, init) => {
          try {
            checkSignal();
            const now = clock();
            if (request.kind === 'schedule') dispatchWindow(now);
            else if (!report.lock || request.gamePk === plan.target.gamePk
                || !report.population?.required.some((m) => m.gamePk === request.gamePk)) {
              stop('INTEGRITY_FAILURE', 'REQUEST_NOT_IN_SEALED_POPULATION');
            }
            mustPrecede(now, cutoff, localEnd, 'INITIATION');
            if (a.dispatched || url !== expectedUrl) stop('INTEGRITY_FAILURE', 'DISPATCH_ASSOCIATION_MISMATCH');
            a.initiation = now;
            a.dispatched = true;
          } catch (error) { boundaryFailure = failureOf(error); throw error; }
          return transport(url, init);
        } });
      if (boundaryFailure) throw boundaryFailure;
      if (!a.dispatched || observation.url !== expectedUrl || !observation.timing.initiated) {
        if (observation.classification === 'cancelled') stop('INTERRUPTED', 'TRANSPORT_CANCELLED_BEFORE_DISPATCH');
        if (!observation.timing.valid) stop('INTEGRITY_FAILURE', 'TRANSPORT_CLOCK_INVALID');
        stop('INTEGRITY_FAILURE', 'OBSERVATION_NOT_BOUND_TO_DISPATCH');
      }
      if (consumedObservations.has(observation)) stop('INTEGRITY_FAILURE', 'TRANSPORT_OBSERVATION_ALREADY_CONSUMED');
      consumedObservations.add(observation);
      // Reporting carries metadata but not the transport's private byte capability.
      a.observation = { ...observation };
      if (!observation.timing.valid) stop('INTEGRITY_FAILURE', 'TRANSPORT_CLOCK_INVALID');
      if (observation.timing.eof) mustPrecede(observation.timing.eof, cutoff, localEnd, 'BODY_EOF');
      if (observation.timing.interrupted && latest(observation.timing.interrupted) >= cutoff) {
        stop('LATE_ACQUISITION', 'TRANSPORT_INTERRUPTED_AT_OR_AFTER_CUTOFF');
      }
      const retained = await commitAcquisitionAttempt(options, attempt, observation);
      a.receipt = retained.receipt;
      a.receiptSha256 = retained.receiptSha256;
      a.durability = retained.durabilityAcknowledgment;
      if (a.receipt.rootIdentity !== report.claim?.rootIdentity || a.durability.rootIdentity !== a.receipt.rootIdentity
          || a.durability.recordSha256 !== a.receiptSha256) stop('INTEGRITY_FAILURE', 'COMMITTED_RECEIPT_BINDING_MISMATCH');
      a.verifiedReadAt = clock();
      mustPrecede(a.durability.observedAt, cutoff, localEnd, 'RECEIPT_ACK');
      if (observation.classification === 'cancelled') stop('INTERRUPTED', 'TRANSPORT_CANCELLED');
      if (observation.classification !== 'complete' || !observation.timing.eof) stop('INCOMPLETE_EVIDENCE', observation.classification);
      a.status = 'VERIFIED'; a.reason = null;
      return retained;
    } catch (error) {
      const fail = failureOf(error);
      a.status = !a.dispatched ? 'NOT_ATTEMPTED' : fail.status === 'LATE_ACQUISITION' ? 'LATE'
        : fail.status === 'INTERRUPTED' ? 'INTERRUPTED' : fail.status === 'CONFLICTING_EVIDENCE' ? 'CONFLICTING' : 'FAILED';
      a.reason = fail.message;
      throw fail;
    }
  }

  try {
    report.workerStartedAt = clock();
    checkSignal();
    // Reject an already-late delivery before touching its root. Early workers
    // need an explicit injected wait and never shift dispatch or cutoff.
    if (latest(report.workerStartedAt) > dispatch + rules.jitterMs || (earliest(report.workerStartedAt) < dispatch && !wait)) {
      dispatchWindow(report.workerStartedAt);
    }
    try { report.claim = await claimAcquisitionRun(options, run); }
    catch (error) {
      if (error instanceof MLBProspectiveAcquisitionStoreError && error.code === 'COLLISION') {
        stop('INTERRUPTED', 'DUPLICATE_OR_INTERRUPTED_RUN_NO_RESUME');
      }
      throw error;
    }
    mustPrecede(report.claim.observedAt, cutoff, scheduleEnd, 'CLAIM_ACK');
    lifecycle.push('DISPATCHING');
    if (earliest(clock()) < dispatch && wait) await wait(dispatch, input.signal);
    checkSignal();
    dispatchWindow(clock());
    lifecycle.push('ACQUIRING_SCHEDULE');
    const scheduleAttempt = newAttempt({ kind: 'schedule', ...plan.coverage });
    const schedule = await acquire(scheduleAttempt, scheduleEnd, rules.scheduleMs);
    const planningEntry = clock();
    const planningEnd = Math.min(absolutePlanningEnd, earliest(planningEntry) + rules.planningMs);
    lifecycle.push('PLANNING_OUTCOMES');
    mustPrecede(planningEntry, cutoff, planningEnd, 'PLANNING_START');
    const scheduleEof = schedule.receipt.observation.timing.eof;
    if (!scheduleEof) stop('INTEGRITY_FAILURE', 'MISSING_VERIFIED_SCHEDULE_EOF');
    const scheduleAt = new Date(scheduleEof.utcMs);
    let body: unknown;
    try { body = decode(schedule.bytes); }
    catch (error) {
      const fail = failureOf(error);
      scheduleAttempt.status = 'FAILED';
      scheduleAttempt.reason = fail.message;
      throw fail;
    }
    const slots = traverse(body, schedule, plan);
    const planned = planPopulation(plan, run, schedule, scheduleAt, slots);
    const population = report.population = planned.population;
    const outcomes = population.required.map(({ gamePk }) => newAttempt({ kind: 'prior-game-feed', gamePk }));
    // On a failed plan, keep even missing-evidence validator diagnostics.
    report.validators = planned.validations;
    if (planned.budgetExceeded) stop('BUDGET_EXHAUSTED', 'REQUIRED_SET_EXCEEDS_BUDGET');
    if (population.failures.length > 0) stop('CONFLICTING_EVIDENCE', population.failures.join('; '));
    const canonical = Buffer.from(`${JSON.stringify(population)}\n`, 'utf8');
    checkSignal();
    mustPrecede(clock(), cutoff, planningEnd, 'PLAN_PUBLICATION');
    const sealed = await lockExactAcquisitionPopulationPlan(options, run, canonical);
    if (sealed.rootIdentity !== report.claim.rootIdentity || !sealed.bytes.equals(canonical)) stop('INTEGRITY_FAILURE', 'PLAN_ROOT_OR_BYTES_MISMATCH');
    report.lock = { lockSha256: sealed.lockSha256, populationPlanDigest: sealed.populationPlanDigest,
      acknowledgment: sealed.acknowledgment, verifiedReadAt: clock() };
    mustPrecede(report.lock.acknowledgment.observedAt, cutoff, planningEnd, 'PLAN_LOCK_ACK');
    mustPrecede(report.lock.verifiedReadAt, cutoff, planningEnd, 'PLAN_VERIFIED_READ');
    lifecycle.push('ACQUIRING_OUTCOMES');
    const verified = new Map<number, MLBOperationalTeamGameOutcomeObservationV1>();
    let outcomeFailure: PilotStop | null = null;
    for (const [index, a] of outcomes.entries()) {
      try {
        // Preserve the full time allocation for all remaining waves.
        const waveEnd = outcomesEnd - (outcomes.length - index - 1) * rules.outcomeMs;
        const pk = a.request.kind === 'prior-game-feed' ? a.request.gamePk : null;
        const t = slots.find((s) => s.gamePk === pk && s.disposition === 'REQUIRED')?.tuple;
        if (!t || t.gamePk === plan.target.gamePk || verified.has(t.gamePk)) stop('INTEGRITY_FAILURE', 'INVALID_SEALED_REQUEST');
        const response = await acquire(a, Math.min(outcomesEnd, waveEnd), rules.outcomeMs);
        const eof = response.receipt.observation.timing.eof;
        if (!eof) stop('INTEGRITY_FAILURE', 'MISSING_VERIFIED_OUTCOME_EOF');
        verified.set(t.gamePk, outcomeFrom(response.bytes, t, eof, cutoff));
      } catch (error) {
        outcomeFailure = failureOf(error);
        if (a.status === 'VERIFIED') a.status = outcomeFailure.status === 'CONFLICTING_EVIDENCE' ? 'CONFLICTING' : 'FAILED';
        a.reason = outcomeFailure.message;
        break;
      }
    }
    // A later clock observation is not evidence of a later acquisition. No
    // new requests, locks or qualification by disk reconstruction below here.
    report.validators = validateTeams(plan, slots, scheduleAt, verified);
    report.validationAt = clock();
    if (outcomeFailure) throw outcomeFailure;
    if (verified.size !== population.physicalCount || report.validators.some((v) => v.missingRequiredOutcomeGameIds.length
        || v.incompleteOutcomeGameIds.length)) stop('INCOMPLETE_EVIDENCE', 'REQUIRED_EVIDENCE_MISSING');
    lifecycle.push('COMPLETE_EVIDENCE_CAPTURED');
    for (const validator of report.validators) {
      const team = validator.target.intendedTeamId;
      const members = population.required.filter((m) => team !== null && m.teamIds.includes(team));
      const ids = new Set(validator.priorGameEvidenceRecords.map((r) => r.gamePk));
      if (validator.reconciliationStatus === 'INVALID_OR_CONFLICTING') stop('CONFLICTING_EVIDENCE', 'OPERATIONAL_EVIDENCE_NOT_RECONCILED');
      if (members.length === 0 || ids.size === 0) stop('INCOMPLETE_EVIDENCE', 'NO_ELIGIBLE_HISTORY_FOR_TEAM');
      if (validator.reconciliationStatus !== 'INTERNALLY_RECONCILED' || !validator.teamSideIdentity.fullyVerified
          || ids.size !== members.length || members.some((m) => !ids.has(m.gamePk))) {
        stop('CONFLICTING_EVIDENCE', 'OPERATIONAL_EVIDENCE_NOT_RECONCILED');
      }
    }
    return finish('VALIDATED_EVIDENCE', null);
  } catch (error) {
    const fail = failureOf(error);
    for (const a of attempts) if (a.reason === 'NOT_ADMITTED') a.reason = `STOPPED_BEFORE_ATTEMPT:${fail.status}`;
    return finish(fail.status, fail.message);
  }
}
