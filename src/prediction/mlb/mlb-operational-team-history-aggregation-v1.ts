/**
 * MRS-7 P5F-C7B-S5B-S6
 * Isolated evidence-backed team history aggregation adapter (v1).
 *
 * Purpose
 * -------
 * Connect the locked operational per-game evidence validator to the existing
 * historical aggregateTeamHistory implementation through a small, pure,
 * deterministic adapter. The adapter validates the supplied collection itself,
 * applies one explicitly selected experimental historical game-type policy,
 * fail-closes on unresolved evidence, and then delegates every arithmetic
 * decision to aggregateTeamHistory.
 *
 * Scientific boundaries
 * --------------------
 * - Odds-blind: no odds, prices, markets, payouts or implied probabilities.
 * - The historical game-type policy is UNRESOLVED. The two supported policies
 *   are diagnostic hypotheses only; neither is the default and neither is
 *   asserted as Candidate-003 compatible.
 * - The validator establishes internal reconciliation, never external provider
 *   completeness or source authenticity. This adapter always reports
 *   externalScheduleCompleteness = NOT_ESTABLISHED.
 * - HISTORICAL_RECONSTRUCTION is never represented as demonstrated prospective
 *   availability. historicalAvailabilityDemonstrated is false in every result.
 * - No fresh source acquisition, no provider calls, no current-clock reads, no
 *   season inference from UTC years, and no T-360 changes.
 * - The frozen feature missing-value policy and the historical aggregation
 *   algorithms are untouched. No canonical feature vector or model input is
 *   materialized.
 *
 * Mapping (evidence record -> CompletedHistoricalTeamGame)
 * -------------------------------------------------------
 *   gamePk                          -> gamePk
 *   scheduledStartEpochMs           -> gameStart (new Date at the internal boundary)
 *   completedAtEpochMs              -> completedAt (new Date at the internal boundary)
 *   completedAtSource               -> completedAtSource, only when it is exactly
 *                                    LAST_COMPLETED_PLAY_END
 *   status FINAL + scores           -> status 'FINAL'
 *   home/away identity + intended   -> teamId / opponentTeamId / isHome
 *   intendedTeamRunsScored/Allowed  -> runsScored / runsAllowed
 *   innings                         -> innings
 *
 * The historical aggregator's own filters, tie treatment, completion cutoff,
 * 72-hour workload window, rest days and extra-inning rule are reused
 * unchanged. This adapter does not duplicate that arithmetic.
 *
 * Fail-closed rule
 * ----------------
 * A relevant, policy-eligible game with unresolved, conflicting, missing or
 * ambiguous evidence blocks the diagnostic calculation. It is never silently
 * dropped and never replaced by a statistic computed from the remainder. A
 * tied score is not a defect: it is passed through to the historical
 * aggregator, which excludes it with its existing warning. The tie appears in
 * excludedGameIds, includedGameIds contains only the aggregator's retained
 * population, and any population mismatch still blocks.
 *
 * Completion timestamps are never relabeled: only evidence whose
 * completedAtSource is exactly LAST_COMPLETED_PLAY_END is mapped; a missing
 * or unsupported source blocks the diagnostic input.
 */

import type {
  CompletedHistoricalTeamGame,
  HistoricalCompletionTimeSource,
  TeamHistoricalAggregate,
} from '@/lib/backtesting/mlb/live-history/types';
import { aggregateTeamHistory } from '@/lib/backtesting/mlb/live-history/team-aggregator';
import {
  validateMLBOperationalTeamGameCollectionV1,
  type MLBOperationalEvidenceMode,
  type MLBOperationalSeasonSource,
  type MLBOperationalTeamGameCollectionInputV1,
  type MLBOperationalTeamGameCollectionResultV1,
  type MLBOperationalTeamGameDiagnosticCode,
  type MLBOperationalTeamGameEvidenceRecordV1,
  type MLBOperationalTeamGameReconciliationStatus,
} from './mlb-operational-team-game-evidence-v1';

export const MLB_OPERATIONAL_TEAM_HISTORY_AGGREGATION_V1 =
  'mlb-operational-team-history-aggregation-v1' as const;

export type MLBOperationalTeamHistoryAggregationContractVersion =
  typeof MLB_OPERATIONAL_TEAM_HISTORY_AGGREGATION_V1;

export const MLBOperationalTeamHistoryAggregationV1 = Object.freeze({
  contractVersion: MLB_OPERATIONAL_TEAM_HISTORY_AGGREGATION_V1,
  contractName: 'MLBOperationalTeamHistoryAggregationV1',
});

export type MLBOperationalTeamHistoryAggregationV1 = Readonly<{
  readonly contractVersion: MLBOperationalTeamHistoryAggregationContractVersion;
  readonly contractName: 'MLBOperationalTeamHistoryAggregationV1';
}>;

/**
 * Explicitly experimental historical game-type policies.
 *
 * REGULAR_SEASON_ONLY_EXPERIMENT includes raw gameType R only.
 * REGULAR_AND_SPRING_EXPERIMENT includes raw gameTypes R and S.
 *
 * Neither policy is a default and neither is scientific approval. The locked
 * historical game-type policy remains UNRESOLVED.
 */
export type MLBOperationalTeamHistoryGameTypePolicyV1 =
  | 'REGULAR_SEASON_ONLY_EXPERIMENT'
  | 'REGULAR_AND_SPRING_EXPERIMENT';

export const MLB_OPERATIONAL_TEAM_HISTORY_GAME_TYPE_POLICIES_V1 = Object.freeze([
  'REGULAR_SEASON_ONLY_EXPERIMENT',
  'REGULAR_AND_SPRING_EXPERIMENT',
] as const);

const POLICY_GAME_TYPES: Readonly<
  Record<MLBOperationalTeamHistoryGameTypePolicyV1, readonly string[]>
> = Object.freeze({
  REGULAR_SEASON_ONLY_EXPERIMENT: Object.freeze(['R']),
  REGULAR_AND_SPRING_EXPERIMENT: Object.freeze(['R', 'S']),
});

export function isSupportedGameTypePolicy(
  value: unknown,
): value is MLBOperationalTeamHistoryGameTypePolicyV1 {
  return (
    value === 'REGULAR_SEASON_ONLY_EXPERIMENT' ||
    value === 'REGULAR_AND_SPRING_EXPERIMENT'
  );
}

export type MLBOperationalTeamHistoryAggregationStatusV1 =
  | 'BLOCKED'
  | 'COMPUTED'
  | 'COMPUTED_WITHOUT_ELIGIBLE_GAMES';

export type MLBOperationalTeamHistoryExclusionReasonV1 =
  | 'TARGET_GAME_EXCLUDED_FROM_PRIOR_HISTORY'
  | 'NOT_RELEVANT_TO_INTENDED_TEAM'
  | 'FUTURE_GAME_WITHOUT_OUTCOME'
  | 'GAME_TYPE_POLICY_EXCLUSION'
  | 'CUTOFF_NOT_STRICTLY_BEFORE'
  | 'MISSING_RAW_GAME_TYPE'
  | 'MISSING_REQUIRED_OUTCOME_OBSERVATION'
  | 'MISSING_FINAL_SCORES'
  | 'MISSING_FINAL_COMPLETION'
  | 'MISSING_INNINGS_EVIDENCE'
  | 'MISSING_SCHEDULED_START'
  | 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME'
  | 'SUSPENDED_GAME_UNCERTAIN_COMPLETION'
  | 'NON_FINAL_STATUS_WITH_COMPLETION'
  | 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'
  | 'INVALID_OUTCOME_SCORE'
  | 'UNRESOLVED_TEMPORAL_EVIDENCE'
  | 'POST_CUTOFF_PROSPECTIVE_OBSERVATION'
  | 'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR'
  | 'UNSUPPORTED_COMPLETION_SOURCE';

export interface MLBOperationalTeamHistoryExclusionV1 {
  readonly gamePk: number;
  readonly reason: MLBOperationalTeamHistoryExclusionReasonV1;
}

export type MLBOperationalTeamHistoryBlockCodeV1 =
  | 'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY'
  | 'INVALID_COLLECTION_INPUT'
  | 'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON'
  | 'NO_RELEVANT_TEAM_EVIDENCE'
  | 'RECONCILIATION_NOT_INTERNAL'
  | 'MISSING_REQUIRED_OBSERVATION_POPULATION'
  | 'INCOMPLETE_REQUIRED_OUTCOME_POPULATION'
  | 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED'
  | 'TARGET_IDENTITY_NOT_RESOLVED'
  | 'DUPLICATE_OR_CONFLICTING_GAME_IDS'
  | 'MISSING_SOURCE_SEASON'
  | 'CONFLICTING_SOURCE_SEASON'
  | 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE'
  | 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME'
  | 'MISSING_REQUIRED_OUTCOME_OBSERVATION'
  | 'MISSING_REQUIRED_OBSERVATION'
  | 'MISSING_FINAL_SCORES'
  | 'MISSING_FINAL_COMPLETION'
  | 'MISSING_INNINGS_EVIDENCE'
  | 'MISSING_RAW_GAME_TYPE'
  | 'MISSING_SCHEDULED_START'
  | 'NON_FINAL_STATUS_WITH_COMPLETION'
  | 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'
  | 'INVALID_OUTCOME_SCORE'
  | 'UNRESOLVED_TEMPORAL_EVIDENCE'
  | 'POST_CUTOFF_PROSPECTIVE_OBSERVATION'
  | 'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END'
  | 'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY'
  | 'AGGREGATOR_POPULATION_MISMATCH';

export interface MLBOperationalTeamHistoryBlockReasonV1 {
  readonly code: MLBOperationalTeamHistoryBlockCodeV1;
  readonly message: string;
  readonly validatorCode: MLBOperationalTeamGameDiagnosticCode | null;
  readonly gamePk: number | null;
}

export interface MLBOperationalTeamHistorySourceReferenceV1 {
  readonly gamePk: number;
  readonly included: boolean;
  readonly scheduleSource: string | null;
  readonly outcomeSource: string | null;
  readonly scheduleAcquiredAtEpochMs: number | null;
  readonly outcomeAcquiredAtEpochMs: number | null;
  readonly inningsMeasurementSource: string | null;
}

export interface MLBOperationalTeamHistoryTeamContextV1 {
  readonly intendedTeamId: number;
  readonly targetGamePk: number;
  readonly targetHomeTeamId: number;
  readonly targetAwayTeamId: number;
  readonly intendedTeamSide: 'home' | 'away' | null;
}

export interface MLBOperationalTeamHistoryContextV1 {
  readonly season: number | null;
  readonly seasonSource: MLBOperationalSeasonSource;
  readonly seasonEstablished: boolean;
  readonly scheduledStartEpochMs: number | null;
  readonly cutoffEpochMs: number | null;
  readonly acquisitionMode: MLBOperationalEvidenceMode | null;
  readonly expectedGameCount: number | null;
  readonly scheduleSource: string | null;
  readonly scheduleAcquiredAtEpochMs: number | null;
}

export interface MLBOperationalTeamHistoryAggregationInputV1 {
  readonly collection: MLBOperationalTeamGameCollectionInputV1;
  readonly gameTypePolicy: MLBOperationalTeamHistoryGameTypePolicyV1;
}

export interface MLBOperationalTeamHistoryAggregationResultV1 {
  readonly contractVersion: MLBOperationalTeamHistoryAggregationContractVersion;
  readonly contractName: 'MLBOperationalTeamHistoryAggregationV1';
  readonly team: MLBOperationalTeamHistoryTeamContextV1 | null;
  readonly context: MLBOperationalTeamHistoryContextV1 | null;
  readonly gameTypePolicy: Readonly<{
    readonly policy: MLBOperationalTeamHistoryGameTypePolicyV1 | null;
    readonly includedGameTypes: readonly string[];
    readonly selectionStatus: 'EXPERIMENTAL_DIAGNOSTIC_ONLY' | 'NOT_SELECTED';
    readonly scientificStatus: 'UNRESOLVED';
  }>;
  readonly evidenceAcquisitionMode: MLBOperationalEvidenceMode | null;
  readonly historicalAvailabilityDemonstrated: false;
  readonly reconciliation: Readonly<{
    readonly status: MLBOperationalTeamGameReconciliationStatus | null;
    readonly internallyReconciled: boolean;
    readonly teamSideIdentityFullyVerified: boolean;
    readonly targetIdentityValid: boolean;
    readonly unresolvedSourceEvidence: readonly string[];
    readonly externalScheduleCompleteness: 'NOT_ESTABLISHED';
  }>;
  readonly aggregationStatus: MLBOperationalTeamHistoryAggregationStatusV1;
  readonly aggregateScope: 'INTERNALLY_VALIDATED_EXPERIMENTAL_EVIDENCE_ONLY';
  readonly includedGameIds: readonly number[];
  readonly excludedGameIds: readonly MLBOperationalTeamHistoryExclusionV1[];
  readonly blockedReasons: readonly MLBOperationalTeamHistoryBlockReasonV1[];
  readonly aggregate: TeamHistoricalAggregate | null;
  readonly sourceEvidenceReferences: readonly MLBOperationalTeamHistorySourceReferenceV1[];
  readonly externalScheduleCompleteness: 'NOT_ESTABLISHED';
  readonly historicalCompatibility: 'UNRESOLVED';
  readonly productionActivationAuthorized: false;
  readonly candidate003Compatibility: 'NOT_ASSERTED';
  readonly activationStatus: 'NOT_ACTIVATED';
  readonly gameTypePolicyStatus: 'UNRESOLVED';
  readonly featureMaterialization: 'NOT_PERFORMED';
  readonly canonicalFeatureVector: null;
}

interface AggregatableCandidate {
  readonly gamePk: number;
  readonly scheduledStartEpochMs: number;
  readonly completedAtEpochMs: number;
  readonly completedAtSource: HistoricalCompletionTimeSource;
  readonly intendedTeamRunsScored: number;
  readonly intendedTeamRunsAllowed: number;
  readonly innings: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
}

const STRUCTURAL_BLOCK_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set<
  MLBOperationalTeamGameDiagnosticCode
>([
  'NON_FINAL_STATUS_WITH_COMPLETION',
  'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS',
  'MISSING_FINAL_COMPLETION',
  'MISSING_FINAL_SCORES',
  'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
  'SUSPENDED_GAME_UNCERTAIN_COMPLETION',
  'INVALID_OUTCOME_SCORE',
  'OUTCOME_TEAM_IDS_PARTIAL',
  'OUTCOME_TEAM_IDS_UNKNOWN',
  'IDENTITY_MISMATCH_HOME_TEAM',
  'IDENTITY_MISMATCH_AWAY_TEAM',
  'DUPLICATE_SCHEDULE_GAME_ID',
  'DUPLICATE_OUTCOME_GAME_ID',
  'DUPLICATE_TARGET_GAME',
  'TARGET_IDENTITY_MISMATCH_HOME_TEAM',
  'TARGET_IDENTITY_MISMATCH_AWAY_TEAM',
  'COMPLETION_BEFORE_SCHEDULED_START',
  'ACQUISITION_BEFORE_COMPLETION',
  'PROVIDER_OBSERVATION_AFTER_ACQUISITION',
]);

const BLOCK_CODE_BY_DIAGNOSTIC: Readonly<
  Partial<Record<MLBOperationalTeamGameDiagnosticCode, MLBOperationalTeamHistoryBlockCodeV1>>
> = Object.freeze({
  MISSING_REQUIRED_OUTCOME_OBSERVATION: 'MISSING_REQUIRED_OUTCOME_OBSERVATION',
  MISSING_FINAL_SCORES: 'MISSING_FINAL_SCORES',
  MISSING_FINAL_COMPLETION: 'MISSING_FINAL_COMPLETION',
  UNRESOLVED_POTENTIALLY_RELEVANT_GAME: 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
  SUSPENDED_GAME_UNCERTAIN_COMPLETION: 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
  NON_FINAL_STATUS_WITH_COMPLETION: 'NON_FINAL_STATUS_WITH_COMPLETION',
  CONTRADICTORY_SCHEDULE_OUTCOME_STATUS: 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS',
  INVALID_OUTCOME_SCORE: 'INVALID_OUTCOME_SCORE',
  OUTCOME_TEAM_IDS_PARTIAL: 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED',
  OUTCOME_TEAM_IDS_UNKNOWN: 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED',
  IDENTITY_MISMATCH_HOME_TEAM: 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED',
  IDENTITY_MISMATCH_AWAY_TEAM: 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED',
  DUPLICATE_SCHEDULE_GAME_ID: 'DUPLICATE_OR_CONFLICTING_GAME_IDS',
  DUPLICATE_OUTCOME_GAME_ID: 'DUPLICATE_OR_CONFLICTING_GAME_IDS',
  DUPLICATE_TARGET_GAME: 'DUPLICATE_OR_CONFLICTING_GAME_IDS',
  TARGET_IDENTITY_MISMATCH_HOME_TEAM: 'TARGET_IDENTITY_NOT_RESOLVED',
  TARGET_IDENTITY_MISMATCH_AWAY_TEAM: 'TARGET_IDENTITY_NOT_RESOLVED',
  CONFLICTING_SOURCE_SEASON: 'CONFLICTING_SOURCE_SEASON',
  MISSING_SOURCE_SEASON: 'MISSING_SOURCE_SEASON',
  COMPLETION_BEFORE_SCHEDULED_START: 'UNRESOLVED_TEMPORAL_EVIDENCE',
  ACQUISITION_BEFORE_COMPLETION: 'UNRESOLVED_TEMPORAL_EVIDENCE',
  PROVIDER_OBSERVATION_AFTER_ACQUISITION: 'UNRESOLVED_TEMPORAL_EVIDENCE',
  PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF:
    'POST_CUTOFF_PROSPECTIVE_OBSERVATION',
  SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY:
    'POST_CUTOFF_PROSPECTIVE_OBSERVATION',
});

function exclusionForBlockCode(
  code: MLBOperationalTeamHistoryBlockCodeV1,
): MLBOperationalTeamHistoryExclusionReasonV1 {
  switch (code) {
    case 'NON_FINAL_STATUS_WITH_COMPLETION':
      return 'NON_FINAL_STATUS_WITH_COMPLETION';
    case 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS':
      return 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS';
    case 'INVALID_OUTCOME_SCORE':
      return 'INVALID_OUTCOME_SCORE';
    case 'UNRESOLVED_TEMPORAL_EVIDENCE':
      return 'UNRESOLVED_TEMPORAL_EVIDENCE';
    case 'POST_CUTOFF_PROSPECTIVE_OBSERVATION':
      return 'POST_CUTOFF_PROSPECTIVE_OBSERVATION';
    case 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME':
      return 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME';
    case 'MISSING_FINAL_SCORES':
      return 'MISSING_FINAL_SCORES';
    case 'MISSING_FINAL_COMPLETION':
      return 'MISSING_FINAL_COMPLETION';
    case 'MISSING_REQUIRED_OUTCOME_OBSERVATION':
      return 'MISSING_REQUIRED_OUTCOME_OBSERVATION';
    case 'MISSING_RAW_GAME_TYPE':
      return 'MISSING_RAW_GAME_TYPE';
    case 'MISSING_SCHEDULED_START':
      return 'MISSING_SCHEDULED_START';
    case 'MISSING_INNINGS_EVIDENCE':
      return 'MISSING_INNINGS_EVIDENCE';
    default:
      return 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      deepFreeze(item);
    }
    return Object.freeze(value);
  }
  for (const item of Object.values(value as Record<string, unknown>)) {
    deepFreeze(item);
  }
  return Object.freeze(value);
}

function uniqueSortedNumbers(values: readonly number[]): readonly number[] {
  return Array.from(new Set(values)).sort((left, right) => left - right);
}

function sortExclusions(
  exclusions: readonly MLBOperationalTeamHistoryExclusionV1[],
): readonly MLBOperationalTeamHistoryExclusionV1[] {
  return [...exclusions].sort((left, right) => {
    if (left.gamePk !== right.gamePk) return left.gamePk - right.gamePk;
    return left.reason < right.reason ? -1 : left.reason > right.reason ? 1 : 0;
  });
}

function dedupeBlocks(
  blocks: readonly MLBOperationalTeamHistoryBlockReasonV1[],
): readonly MLBOperationalTeamHistoryBlockReasonV1[] {
  const seen = new Set<string>();
  return blocks.filter((block) => {
    const key = [
      block.code,
      block.gamePk,
      block.validatorCode,
      block.message,
    ].join('\u0000');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sortBlocks(
  blocks: readonly MLBOperationalTeamHistoryBlockReasonV1[],
): readonly MLBOperationalTeamHistoryBlockReasonV1[] {
  return [...blocks].sort((left, right) => {
    const leftPk = left.gamePk === null ? Number.MAX_SAFE_INTEGER : left.gamePk;
    const rightPk = right.gamePk === null ? Number.MAX_SAFE_INTEGER : right.gamePk;
    if (leftPk !== rightPk) return leftPk - rightPk;
    if (left.code !== right.code) return left.code < right.code ? -1 : 1;
    return left.message < right.message ? -1 : left.message > right.message ? 1 : 0;
  });
}

function blockReason(
  code: MLBOperationalTeamHistoryBlockCodeV1,
  message: string,
  validatorCode: MLBOperationalTeamGameDiagnosticCode | null,
  gamePk: number | null,
): MLBOperationalTeamHistoryBlockReasonV1 {
  return Object.freeze({ code, message, validatorCode, gamePk });
}

function toAggregatableCandidate(
  record: MLBOperationalTeamGameEvidenceRecordV1,
  completedAtSource: HistoricalCompletionTimeSource,
): AggregatableCandidate | null {
  const scheduledStartEpochMs = record.scheduledStartEpochMs;
  const completedAtEpochMs = record.completedAtEpochMs;
  const runsScored = record.intendedTeamRunsScored;
  const runsAllowed = record.intendedTeamRunsAllowed;
  const innings = record.innings;
  const homeTeamId = record.homeTeamId;
  const awayTeamId = record.awayTeamId;

  if (
    scheduledStartEpochMs === null ||
    completedAtEpochMs === null ||
    runsScored === null ||
    runsAllowed === null ||
    innings === null ||
    homeTeamId === null ||
    awayTeamId === null
  ) {
    return null;
  }

  return {
    gamePk: record.gamePk,
    scheduledStartEpochMs,
    completedAtEpochMs,
    completedAtSource,
    intendedTeamRunsScored: runsScored,
    intendedTeamRunsAllowed: runsAllowed,
    innings,
    homeTeamId,
    awayTeamId,
  };
}

function toCompletedHistoricalTeamGame(
  candidate: AggregatableCandidate,
  intendedTeamId: number,
): CompletedHistoricalTeamGame {
  const isHome = candidate.homeTeamId === intendedTeamId;
  return {
    gamePk: candidate.gamePk,
    gameStart: new Date(candidate.scheduledStartEpochMs),
    completedAt: new Date(candidate.completedAtEpochMs),
    completedAtSource: candidate.completedAtSource,
    status: 'FINAL',
    teamId: intendedTeamId,
    opponentTeamId: isHome ? candidate.awayTeamId : candidate.homeTeamId,
    isHome,
    runsScored: candidate.intendedTeamRunsScored,
    runsAllowed: candidate.intendedTeamRunsAllowed,
    innings: candidate.innings,
  };
}

interface ClassificationOutcome {
  readonly candidates: readonly AggregatableCandidate[];
  readonly exclusions: readonly MLBOperationalTeamHistoryExclusionV1[];
  readonly blocks: readonly MLBOperationalTeamHistoryBlockReasonV1[];
}

function classifyRecords(
  records: readonly MLBOperationalTeamGameEvidenceRecordV1[],
  policy: MLBOperationalTeamHistoryGameTypePolicyV1,
  cutoffEpochMs: number,
  acquisitionMode: MLBOperationalEvidenceMode,
): ClassificationOutcome {
  const includedGameTypes = POLICY_GAME_TYPES[policy];
  const candidates: AggregatableCandidate[] = [];
  const exclusions: MLBOperationalTeamHistoryExclusionV1[] = [];
  const blocks: MLBOperationalTeamHistoryBlockReasonV1[] = [];

  const addBlock = (
    code: MLBOperationalTeamHistoryBlockCodeV1,
    message: string,
    validatorCode: MLBOperationalTeamGameDiagnosticCode | null,
    gamePk: number,
  ): void => {
    blocks.push(blockReason(code, message, validatorCode, gamePk));
  };

  const addExclusion = (
    gamePk: number,
    reason: MLBOperationalTeamHistoryExclusionReasonV1,
  ): void => {
    exclusions.push({ gamePk, reason });
  };

  for (const record of records) {
    const blocksBeforeRecord = blocks.length;

    if (!record.isRelevantToIntendedTeam) {
      addExclusion(record.gamePk, 'NOT_RELEVANT_TO_INTENDED_TEAM');
      continue;
    }

    if (record.isTargetGame) {
      addExclusion(record.gamePk, 'TARGET_GAME_EXCLUDED_FROM_PRIOR_HISTORY');
      continue;
    }

    if (record.rawGameType === null) {
      addBlock(
        'MISSING_RAW_GAME_TYPE',
        `Game ${record.gamePk} has no raw gameType; the experimental policy cannot decide inclusion.`,
        null,
        record.gamePk,
      );
      addExclusion(record.gamePk, 'MISSING_RAW_GAME_TYPE');
      continue;
    }

    if (!includedGameTypes.includes(record.rawGameType)) {
      addExclusion(record.gamePk, 'GAME_TYPE_POLICY_EXCLUSION');
      continue;
    }

    if (!record.hasOutcomeObservation) {
      const scheduledStartMs = record.scheduledStartEpochMs;
      const isClearlyFuture =
        (record.status === 'UPCOMING' || record.status === 'PRE_GAME') &&
        scheduledStartMs !== null &&
        scheduledStartMs > cutoffEpochMs;
      if (isClearlyFuture) {
        addExclusion(record.gamePk, 'FUTURE_GAME_WITHOUT_OUTCOME');
      } else {
        addBlock(
          'MISSING_REQUIRED_OUTCOME_OBSERVATION',
          `Game ${record.gamePk} has status ${record.status === null ? 'null' : record.status} and is not a clearly future, unresolved-outcome-free entry, so its missing outcome is not silently excluded.`,
          'MISSING_REQUIRED_OUTCOME_OBSERVATION',
          record.gamePk,
        );
        addExclusion(record.gamePk, 'MISSING_REQUIRED_OUTCOME_OBSERVATION');
      }
      continue;
    }

    const runsScored = record.intendedTeamRunsScored;
    const runsAllowed = record.intendedTeamRunsAllowed;
    const completedAtMs = record.completedAtEpochMs;
    const innings = record.innings;
    const scheduledStartMs = record.scheduledStartEpochMs;

    if (runsScored === null || runsAllowed === null) {
      addBlock(
        'MISSING_FINAL_SCORES',
        `Game ${record.gamePk} is a required final outcome but is missing a score; the missing value stays missing.`,
        'MISSING_FINAL_SCORES',
        record.gamePk,
      );
      addExclusion(record.gamePk, 'MISSING_FINAL_SCORES');
      continue;
    }

    if (completedAtMs === null) {
      addBlock(
        'MISSING_FINAL_COMPLETION',
        `Game ${record.gamePk} is a required final outcome but has no completion timestamp; completion is unknown.`,
        'MISSING_FINAL_COMPLETION',
        record.gamePk,
      );
      addExclusion(record.gamePk, 'MISSING_FINAL_COMPLETION');
      continue;
    }

    if (innings === null) {
      addBlock(
        'MISSING_INNINGS_EVIDENCE',
        `Game ${record.gamePk} is a required final outcome but has no innings value; extra-inning counts cannot be computed truthfully.`,
        null,
        record.gamePk,
      );
      addExclusion(record.gamePk, 'MISSING_INNINGS_EVIDENCE');
      continue;
    }

    if (scheduledStartMs === null) {
      addBlock(
        'MISSING_SCHEDULED_START',
        `Game ${record.gamePk} has a completed outcome but no scheduled start; the historical aggregator input cannot be represented truthfully.`,
        null,
        record.gamePk,
      );
      addExclusion(record.gamePk, 'MISSING_SCHEDULED_START');
      continue;
    }

    const recordBlocks = record.diagnostics.filter((diagnostic) =>
      STRUCTURAL_BLOCK_DIAGNOSTIC_CODES.has(diagnostic.code),
    );
    for (const diagnostic of recordBlocks) {
      const mapped =
        BLOCK_CODE_BY_DIAGNOSTIC[diagnostic.code] ??
        'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE';
      addBlock(mapped, diagnostic.message, diagnostic.code, record.gamePk);
      addExclusion(record.gamePk, exclusionForBlockCode(mapped));
    }
    if (blocks.length > blocksBeforeRecord) continue;

    if (
      record.status === 'SUSPENDED' ||
      record.status === 'LIVE' ||
      record.status === 'RESUMED' ||
      record.status === 'IN_PROGRESS'
    ) {
      addBlock(
        'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
        `Game ${record.gamePk} has an unresolved or in-progress status; completion is ambiguous and is not treated as a completed result.`,
        'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
        record.gamePk,
      );
      addExclusion(record.gamePk, 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME');
      continue;
    }

    if (
      record.temporalClassification === 'UNDETERMINED' ||
      record.temporalClassification === 'RECONSTRUCTION_COMPLETION_UNDETERMINED'
    ) {
      addBlock(
        'UNRESOLVED_TEMPORAL_EVIDENCE',
        `Game ${record.gamePk} has unresolved temporal evidence; its availability and completion are not established.`,
        null,
        record.gamePk,
      );
      addExclusion(record.gamePk, 'UNRESOLVED_TEMPORAL_EVIDENCE');
      continue;
    }

    if (acquisitionMode === 'GENUINE_PROSPECTIVE') {
      if (!record.preCutoffEvidenceAvailable) {
        addBlock(
          'POST_CUTOFF_PROSPECTIVE_OBSERVATION',
          `Game ${record.gamePk} was not demonstrated available before the cutoff; prospective acquisition after the cutoff is not pre-cutoff evidence.`,
          'PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF',
          record.gamePk,
        );
        addExclusion(record.gamePk, 'POST_CUTOFF_PROSPECTIVE_OBSERVATION');
        continue;
      }
      if (completedAtMs >= cutoffEpochMs) {
        addExclusion(record.gamePk, 'CUTOFF_NOT_STRICTLY_BEFORE');
        continue;
      }
    } else if (completedAtMs >= cutoffEpochMs) {
      addExclusion(record.gamePk, 'CUTOFF_NOT_STRICTLY_BEFORE');
      continue;
    }

    const completionSource = record.completedAtSource;
    if (completionSource !== 'LAST_COMPLETED_PLAY_END') {
      addBlock(
        'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END',
        `Game ${record.gamePk} has a completion timestamp but completedAtSource is ${completionSource === null ? 'null' : JSON.stringify(completionSource)}; the protected historical input only supports LAST_COMPLETED_PLAY_END, so it cannot be mapped as last-play evidence.`,
        null,
        record.gamePk,
      );
      addExclusion(record.gamePk, 'UNSUPPORTED_COMPLETION_SOURCE');
      continue;
    }

    if (runsScored === runsAllowed) {
      addExclusion(
        record.gamePk,
        'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
      );
    }

    const candidate = toAggregatableCandidate(record, completionSource);
    if (candidate === null) {
      addBlock(
        'MISSING_REQUIRED_OBSERVATION',
        `Game ${record.gamePk} cannot be represented as a historical team game without inventing missing fields.`,
        null,
        record.gamePk,
      );
      addExclusion(record.gamePk, 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME');
      continue;
    }

    candidates.push(candidate);
  }

  return {
    candidates: candidates.slice().sort((left, right) => left.gamePk - right.gamePk),
    exclusions: sortExclusions(exclusions),
    blocks: dedupeBlocks(blocks),
  };
}

function collectCollectionBlocks(
  validation: MLBOperationalTeamGameCollectionResultV1,
  relevantGamePks: ReadonlySet<number>,
  teamIdentityRequired: boolean,
): readonly MLBOperationalTeamHistoryBlockReasonV1[] {
  const blocks: MLBOperationalTeamHistoryBlockReasonV1[] = [];

  const add = (
    code: MLBOperationalTeamHistoryBlockCodeV1,
    message: string,
    validatorCode: MLBOperationalTeamGameDiagnosticCode | null,
    gamePk: number | null,
  ): void => {
    blocks.push(blockReason(code, message, validatorCode, gamePk));
  };

  if (!validation.inputValid) {
    add(
      'INVALID_COLLECTION_INPUT',
      'The collection input failed structural validation and cannot be aggregated.',
      'INVALID_INPUT',
      null,
    );
  }

  if (validation.reconciliationStatus === 'INVALID_OR_CONFLICTING') {
    add(
      'RECONCILIATION_NOT_INTERNAL',
      'The collection is not internally reconciled; conflicting or invalid evidence blocks aggregation.',
      null,
      null,
    );
  }

  if (validation.missingRequiredOutcomeGameIds.length > 0) {
    add(
      'MISSING_REQUIRED_OBSERVATION_POPULATION',
      `Relevant games missing a required outcome observation: ${uniqueSortedNumbers(validation.missingRequiredOutcomeGameIds).join(', ')}.`,
      null,
      null,
    );
  }

  if (validation.incompleteOutcomeGameIds.length > 0) {
    add(
      'INCOMPLETE_REQUIRED_OUTCOME_POPULATION',
      `Relevant games with incomplete required outcomes: ${uniqueSortedNumbers(validation.incompleteOutcomeGameIds).join(', ')}.`,
      null,
      null,
    );
  }

  if (!validation.teamSideIdentity.fullyVerified && teamIdentityRequired) {
    add(
      'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED',
      'Team-side identity is not fully verified for the required evidence population.',
      null,
      null,
    );
  }

  if (validation.conflictingGameIds.length > 0) {
    add(
      'DUPLICATE_OR_CONFLICTING_GAME_IDS',
      `Conflicting or duplicate game IDs: ${uniqueSortedNumbers(validation.conflictingGameIds).join(', ')}.`,
      null,
      null,
    );
  }

  if (validation.missingSourceSeasonGameIds.length > 0) {
    add(
      'MISSING_SOURCE_SEASON',
      `Games with missing source season: ${uniqueSortedNumbers(validation.missingSourceSeasonGameIds).join(', ')}.`,
      null,
      null,
    );
  }

  const target = validation.targetGameRecord;
  if (target === null) {
    add(
      'TARGET_IDENTITY_NOT_RESOLVED',
      'The target game is not represented by exactly one schedule record; target identity is unresolved.',
      'TARGET_GAME_NOT_IN_SCHEDULE',
      null,
    );
  } else if (
    target.homeTeamId === null ||
    target.awayTeamId === null ||
    target.homeTeamId !== validation.target.homeTeamId ||
    target.awayTeamId !== validation.target.awayTeamId
  ) {
    add(
      'TARGET_IDENTITY_NOT_RESOLVED',
      'The target schedule record identity does not match the declared target identity.',
      'TARGET_IDENTITY_MISMATCH_HOME_TEAM',
      target.gamePk,
    );
  }

  for (const diagnostic of validation.diagnostics) {
    if (diagnostic.severity !== 'ERROR') continue;
    const gamePk = diagnostic.gamePk;
    const affectsRequiredEvidence =
      diagnostic.scope !== 'RECORD' ||
      (gamePk !== null && relevantGamePks.has(gamePk)) ||
      (gamePk !== null &&
        (validation.conflictingGameIds.includes(gamePk) ||
          validation.incompleteOutcomeGameIds.includes(gamePk) ||
          validation.missingRequiredOutcomeGameIds.includes(gamePk) ||
          validation.missingSourceSeasonGameIds.includes(gamePk)));
    if (!affectsRequiredEvidence) continue;

    const mapped =
      BLOCK_CODE_BY_DIAGNOSTIC[diagnostic.code] ??
      'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE';
    add(
      mapped,
      diagnostic.message,
      diagnostic.code,
      diagnostic.scope === 'RECORD' ? gamePk : null,
    );
  }

  return dedupeBlocks(blocks);
}

function buildReferences(
  records: readonly MLBOperationalTeamGameEvidenceRecordV1[],
  includedGamePks: ReadonlySet<number>,
): readonly MLBOperationalTeamHistorySourceReferenceV1[] {
  return deepFreeze(
    [...records]
      .sort((left, right) => left.gamePk - right.gamePk)
      .map((record) =>
        Object.freeze({
          gamePk: record.gamePk,
          included: includedGamePks.has(record.gamePk),
          scheduleSource: record.scheduleSource,
          outcomeSource: record.outcomeSource,
          scheduleAcquiredAtEpochMs: record.scheduleAcquiredAtEpochMs,
          outcomeAcquiredAtEpochMs: record.outcomeAcquiredAtEpochMs,
          inningsMeasurementSource: record.inningsMeasurementSource,
        }),
      ),
  );
}

function buildResult(parameters: {
  readonly team: MLBOperationalTeamHistoryTeamContextV1 | null;
  readonly context: MLBOperationalTeamHistoryContextV1 | null;
  readonly validation: MLBOperationalTeamGameCollectionResultV1 | null;
  readonly policy: MLBOperationalTeamHistoryGameTypePolicyV1 | null;
  readonly status: MLBOperationalTeamHistoryAggregationStatusV1;
  readonly includedGameIds: readonly number[];
  readonly exclusions: readonly MLBOperationalTeamHistoryExclusionV1[];
  readonly blocks: readonly MLBOperationalTeamHistoryBlockReasonV1[];
  readonly aggregate: TeamHistoricalAggregate | null;
}): MLBOperationalTeamHistoryAggregationResultV1 {
  const { team, context, validation, policy, status, includedGameIds, exclusions, blocks, aggregate } =
    parameters;

  const references = validation === null
    ? []
    : buildReferences(
        validation.records,
        new Set(includedGameIds),
      );

  const result: MLBOperationalTeamHistoryAggregationResultV1 = {
    contractVersion: MLB_OPERATIONAL_TEAM_HISTORY_AGGREGATION_V1,
    contractName: 'MLBOperationalTeamHistoryAggregationV1',
    team,
    context,
    gameTypePolicy: Object.freeze({
      policy,
      includedGameTypes: policy === null ? [] : POLICY_GAME_TYPES[policy],
      selectionStatus: policy === null ? 'NOT_SELECTED' : 'EXPERIMENTAL_DIAGNOSTIC_ONLY',
      scientificStatus: 'UNRESOLVED',
    }),
    evidenceAcquisitionMode: validation === null
      ? null
      : validation.context.acquisitionMode,
    historicalAvailabilityDemonstrated: false,
    reconciliation: Object.freeze({
      status: validation === null ? null : validation.reconciliationStatus,
      internallyReconciled: validation === null ? false : validation.internallyReconciled,
      teamSideIdentityFullyVerified:
        validation === null ? false : validation.teamSideIdentity.fullyVerified,
      targetIdentityValid:
        validation === null
          ? false
          : validation.targetGameRecord !== null &&
              validation.targetGameRecord.homeTeamId ===
                validation.target.homeTeamId &&
              validation.targetGameRecord.awayTeamId ===
                validation.target.awayTeamId,
      unresolvedSourceEvidence:
        validation === null ? [] : validation.unresolvedSourceEvidence,
      externalScheduleCompleteness: 'NOT_ESTABLISHED',
    }),
    aggregationStatus: status,
    aggregateScope: 'INTERNALLY_VALIDATED_EXPERIMENTAL_EVIDENCE_ONLY',
    includedGameIds: uniqueSortedNumbers(includedGameIds),
    excludedGameIds: sortExclusions(exclusions),
    blockedReasons: sortBlocks(dedupeBlocks(blocks)),
    aggregate: aggregate === null ? null : deepFreeze(aggregate),
    sourceEvidenceReferences: references,
    externalScheduleCompleteness: 'NOT_ESTABLISHED',
    historicalCompatibility: 'UNRESOLVED',
    productionActivationAuthorized: false,
    candidate003Compatibility: 'NOT_ASSERTED',
    activationStatus: 'NOT_ACTIVATED',
    gameTypePolicyStatus: 'UNRESOLVED',
    featureMaterialization: 'NOT_PERFORMED',
    canonicalFeatureVector: null,
  };

  return deepFreeze(result);
}

function blockedResult(parameters: {
  readonly team: MLBOperationalTeamHistoryTeamContextV1 | null;
  readonly context: MLBOperationalTeamHistoryContextV1 | null;
  readonly validation: MLBOperationalTeamGameCollectionResultV1 | null;
  readonly policy: MLBOperationalTeamHistoryGameTypePolicyV1 | null;
  readonly exclusions: readonly MLBOperationalTeamHistoryExclusionV1[];
  readonly blocks: readonly MLBOperationalTeamHistoryBlockReasonV1[];
}): MLBOperationalTeamHistoryAggregationResultV1 {
  return buildResult({
    team: parameters.team,
    context: parameters.context,
    validation: parameters.validation,
    policy: parameters.policy,
    status: 'BLOCKED',
    includedGameIds: [],
    exclusions: parameters.exclusions,
    blocks: parameters.blocks,
    aggregate: null,
  });
}

/**
 * Aggregate one intended team's internally validated operational evidence
 * through the existing historical aggregator, under one explicitly selected
 * experimental historical game-type policy.
 *
 * The function never accepts a caller-constructed validation result, never
 * mutates its input, never reads a clock, and never claims external schedule
 * completeness or production authorization. It returns a blocked diagnostic
 * result rather than a partial aggregate when required evidence is unresolved.
 */
export function aggregateMLBOperationalTeamHistoryV1(
  input: MLBOperationalTeamHistoryAggregationInputV1,
): MLBOperationalTeamHistoryAggregationResultV1 {
  const rawPolicy: unknown = input === null || input === undefined
    ? undefined
    : input.gameTypePolicy;
  const policy = isSupportedGameTypePolicy(rawPolicy) ? rawPolicy : null;

  const rawCollection: unknown = input === null || input === undefined
    ? undefined
    : input.collection;

  if (policy === null) {
    return blockedResult({
      team: null,
      context: null,
      validation: null,
      policy: null,
      exclusions: [],
      blocks: [
        blockReason(
          'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY',
          'An explicit experimental game-type policy is required; missing or unsupported values are rejected and never defaulted.',
          null,
          null,
        ),
      ],
    });
  }

  if (!isPlainObject(rawCollection)) {
    return blockedResult({
      team: null,
      context: null,
      validation: null,
      policy,
      exclusions: [],
      blocks: [
        blockReason(
          'INVALID_COLLECTION_INPUT',
          'The collection input must be a plain object produced by the operational evidence contract.',
          'INVALID_INPUT',
          null,
        ),
      ],
    });
  }

  // The adapter never trusts a caller-constructed validation result: it runs
  // the locked validator internally on the supplied collection.
  const validation = validateMLBOperationalTeamGameCollectionV1(rawCollection);

  const context: MLBOperationalTeamHistoryContextV1 | null = Object.freeze({
    season: validation.context.season,
    seasonSource: validation.context.seasonSource,
    seasonEstablished: validation.context.seasonEstablished,
    scheduledStartEpochMs: validation.context.scheduledStartEpochMs,
    cutoffEpochMs: validation.context.cutoffEpochMs,
    acquisitionMode: validation.context.acquisitionMode,
    expectedGameCount: validation.context.expectedGameCount,
    scheduleSource: validation.context.scheduleSource,
    scheduleAcquiredAtEpochMs: validation.context.scheduleAcquiredAtEpochMs,
  });

  const target = validation.target;
  const team: MLBOperationalTeamHistoryTeamContextV1 | null =
    target.gamePk === null ||
    target.homeTeamId === null ||
    target.awayTeamId === null ||
    target.intendedTeamId === null
      ? null
      : Object.freeze({
          intendedTeamId: target.intendedTeamId,
          targetGamePk: target.gamePk,
          targetHomeTeamId: target.homeTeamId,
          targetAwayTeamId: target.awayTeamId,
          intendedTeamSide:
            target.intendedTeamId === target.homeTeamId
              ? 'home'
              : target.intendedTeamId === target.awayTeamId
                ? 'away'
                : null,
        });

  if (team === null) {
    return blockedResult({
      team: null,
      context,
      validation,
      policy,
      exclusions: [],
      blocks: [
        blockReason(
          'TARGET_IDENTITY_NOT_RESOLVED',
          'The validated target identity is incomplete; the intended team cannot be resolved.',
          'TARGET_IDENTITY_MISMATCH_HOME_TEAM',
          null,
        ),
      ],
    });
  }

  if (validation.counts.scheduleEntries === 0) {
    return blockedResult({
      team,
      context,
      validation,
      policy,
      exclusions: [],
      blocks: [
        blockReason(
          'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON',
          'An empty evidence array is not proof of a complete empty season; external schedule completeness is not established.',
          'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON',
          null,
        ),
      ],
    });
  }

  const cutoffEpochMs = validation.context.cutoffEpochMs;
  const acquisitionMode = validation.context.acquisitionMode;
  if (cutoffEpochMs === null || acquisitionMode === null) {
    return blockedResult({
      team,
      context,
      validation,
      policy,
      exclusions: [],
      blocks: [
        blockReason(
          'INVALID_COLLECTION_INPUT',
          'The validated collection is missing a cutoff or acquisition mode; temporal boundaries cannot be enforced.',
          'INVALID_CUTOFF',
          null,
        ),
      ],
    });
  }

  const relevantGamePks = new Set(
    validation.records
      .filter((record) => record.isRelevantToIntendedTeam)
      .map((record) => record.gamePk),
  );
  const teamIdentityRequired = validation.records.some(
    (record) =>
      record.isRelevantToIntendedTeam &&
      !record.isTargetGame &&
      record.hasOutcomeObservation,
  );

  const classification = classifyRecords(
    validation.records,
    policy,
    cutoffEpochMs,
    acquisitionMode,
  );

  const prospectiveCollectionBlocks: MLBOperationalTeamHistoryBlockReasonV1[] = [];
  if (acquisitionMode === 'GENUINE_PROSPECTIVE') {
    if (context.scheduleAcquiredAtEpochMs === null) {
      prospectiveCollectionBlocks.push(blockReason(
        'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY',
        'The collection-level schedule acquisition timestamp is missing; a missing collection acquisition cannot be represented as pre-cutoff availability.',
        'SCHEDULE_COLLECTION_PROVENANCE_NOT_DECLARED',
        null,
      ));
    } else if (context.scheduleAcquiredAtEpochMs > cutoffEpochMs) {
      prospectiveCollectionBlocks.push(blockReason(
        'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY',
        `Collection-level schedule acquisition (${new Date(context.scheduleAcquiredAtEpochMs).toISOString()}) is after the cutoff and cannot establish pre-cutoff availability.`,
        'SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY',
        null,
      ));
    }

    const targetScheduleAcquiredAtEpochMs =
      validation.targetGameRecord?.scheduleAcquiredAtEpochMs ?? null;
    if (
      targetScheduleAcquiredAtEpochMs === null ||
      targetScheduleAcquiredAtEpochMs > cutoffEpochMs
    ) {
      prospectiveCollectionBlocks.push(blockReason(
        'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY',
        'Target schedule evidence is missing or was acquired after the cutoff; prospective target availability cannot be established.',
        'SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY',
        validation.target.gamePk,
      ));
    }
  }

  const collectionBlocks = collectCollectionBlocks(
    validation,
    relevantGamePks,
    teamIdentityRequired,
  );
  const blocks = dedupeBlocks([
    ...prospectiveCollectionBlocks,
    ...collectionBlocks,
    ...classification.blocks,
  ]);
  const exclusions = classification.exclusions;

  if (blocks.length > 0) {
    return blockedResult({ team, context, validation, policy, exclusions, blocks });
  }

  if (relevantGamePks.size === 0) {
    return blockedResult({
      team,
      context,
      validation,
      policy,
      exclusions,
      blocks: [
        blockReason(
          'NO_RELEVANT_TEAM_EVIDENCE',
          'The supplied schedule contains no game involving the intended team; an empty team history cannot be inferred.',
          'NO_RELEVANT_OBSERVATIONS',
          null,
        ),
      ],
    });
  }

  if (classification.candidates.length === 0) {
    const emptyAggregate = aggregateTeamHistory(
      [],
      team.intendedTeamId,
      new Date(cutoffEpochMs),
    );
    return buildResult({
      team,
      context,
      validation,
      policy,
      status: 'COMPUTED_WITHOUT_ELIGIBLE_GAMES',
      includedGameIds: [],
      exclusions,
      blocks: [],
      aggregate: emptyAggregate,
    });
  }

  // Ties are passed through so the protected aggregator applies its own
  // exclusion and warning. The retained filter below mirrors that exclusion
  // solely to report the actual population in includedGameIds; it does not
  // replace the aggregation call or recompute any statistic.
  const retainedCandidates = classification.candidates.filter(
    (candidate) =>
      candidate.intendedTeamRunsScored !== candidate.intendedTeamRunsAllowed,
  );

  const games: CompletedHistoricalTeamGame[] = classification.candidates.map(
    (candidate) => toCompletedHistoricalTeamGame(candidate, team.intendedTeamId),
  );

  const aggregate = aggregateTeamHistory(
    games,
    team.intendedTeamId,
    new Date(cutoffEpochMs),
  );

  if (aggregate.sampleSize !== retainedCandidates.length) {
    return blockedResult({
      team,
      context,
      validation,
      policy,
      exclusions,
      blocks: [
        blockReason(
          'AGGREGATOR_POPULATION_MISMATCH',
          `The existing aggregator retained ${aggregate.sampleSize} of ${retainedCandidates.length} non-tied candidates; the result is blocked rather than presented as a partial aggregate.`,
          null,
          null,
        ),
      ],
    });
  }

  if (retainedCandidates.length === 0) {
    return buildResult({
      team,
      context,
      validation,
      policy,
      status: 'COMPUTED_WITHOUT_ELIGIBLE_GAMES',
      includedGameIds: [],
      exclusions,
      blocks: [],
      aggregate,
    });
  }

  return buildResult({
    team,
    context,
    validation,
    policy,
    status: 'COMPUTED',
    includedGameIds: retainedCandidates.map((candidate) => candidate.gamePk),
    exclusions,
    blocks: [],
    aggregate,
  });
}