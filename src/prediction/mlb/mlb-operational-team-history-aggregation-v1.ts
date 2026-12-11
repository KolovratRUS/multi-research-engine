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
  type MLBOperationalTeamGameDiagnostic,
  type MLBOperationalTeamGameEvidenceRecordV1,
  type MLBOperationalTeamGameReconciliationStatus,
} from './mlb-operational-team-game-evidence-v1';
import type {
  MLBHistoricalCompletedEarlyEvidenceReferenceV1,
  MLBRetainedPrimaryTeamHistoryBytesV1,
  MLBRetainedPrimaryTeamHistorySelectionV1,
} from './mlb-operational-team-history-retained-schedule-v1';
export type {
  MLBHistoricalCompletedEarlyEvidenceReferenceV1,
  MLBRetainedPrimaryTeamHistoryBytesV1,
  MLBRetainedPrimaryTeamHistorySelectionV1,
} from './mlb-operational-team-history-retained-schedule-v1';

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
  | 'REGULAR_AND_SPRING_EXPERIMENT'
  | 'UNRESTRICTED_HISTORICAL_EXPERIMENT';

export const MLB_OPERATIONAL_TEAM_HISTORY_GAME_TYPE_POLICIES_V1 = Object.freeze([
  'REGULAR_SEASON_ONLY_EXPERIMENT',
  'REGULAR_AND_SPRING_EXPERIMENT',
  'UNRESTRICTED_HISTORICAL_EXPERIMENT',
] as const);

const POLICY_GAME_TYPES: Readonly<
  Record<MLBOperationalTeamHistoryGameTypePolicyV1, readonly string[] | null>
> = Object.freeze({
  REGULAR_SEASON_ONLY_EXPERIMENT: Object.freeze(['R']),
  REGULAR_AND_SPRING_EXPERIMENT: Object.freeze(['R', 'S']),
  UNRESTRICTED_HISTORICAL_EXPERIMENT: null,
});

export function isSupportedGameTypePolicy(
  value: unknown,
): value is MLBOperationalTeamHistoryGameTypePolicyV1 {
  return (
    value === 'REGULAR_SEASON_ONLY_EXPERIMENT' ||
    value === 'REGULAR_AND_SPRING_EXPERIMENT' ||
    value === 'UNRESTRICTED_HISTORICAL_EXPERIMENT'
  );
}

export function isUnrestrictedGameTypePolicy(
  policy: MLBOperationalTeamHistoryGameTypePolicyV1,
): boolean {
  return policy === 'UNRESTRICTED_HISTORICAL_EXPERIMENT';
}

function includedGameTypesForPolicy(
  policy: MLBOperationalTeamHistoryGameTypePolicyV1,
): readonly string[] | null {
  return POLICY_GAME_TYPES[policy];
}

function isGameTypeIncluded(
  policy: MLBOperationalTeamHistoryGameTypePolicyV1,
  rawGameType: string | null,
): boolean {
  if (rawGameType === null) return false;
  const included = includedGameTypesForPolicy(policy);
  return included === null || included.includes(rawGameType);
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
  | 'UNSUPPORTED_COMPLETION_SOURCE'
  | 'HISTORICALLY_EXCLUDED_NON_FINAL_STATUS'
  | 'HISTORICALLY_EXCLUDED_AUTHENTICATED_COMPLETED_EARLY'
  | 'CONFLICTING_DUPLICATE_GAME_IDENTITY'
  | 'DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER'
  | 'UNEXPECTED_OUTCOME_OBSERVATION'
  | 'UNRESOLVED_POPULATION_MEMBERSHIP'
  | 'DUPLICATE_OUTCOME_GAME_ID';

export interface MLBOperationalTeamHistoryExclusionV1 {
  readonly gamePk: number;
  readonly reason: MLBOperationalTeamHistoryExclusionReasonV1;
}

export type MLBOperationalTeamHistoryPopulationClassificationV1 =
  | 'VALIDATED_CANDIDATE'
  | 'POSITIVE_EXCLUSION'
  | 'UNRESOLVED_EVIDENCE_DEFECT'
  | 'AGGREGATOR_EXCLUDED';

export interface MLBOperationalTeamHistoryPopulationObservationV1 {
  /** Null when the raw observation has no valid identity. */
  readonly gamePk: number | null;
  readonly observations: readonly {
    readonly kind: 'SCHEDULE' | 'OUTCOME';
    /** Index in the original input array named by kind. */
    readonly index: number;
    readonly role: 'RETAINED' | 'UNRESOLVED';
    readonly classification: MLBOperationalTeamHistoryPopulationClassificationV1;
    readonly reason: string | null;
  }[];
  readonly retainedScheduleObservationIndex: number | null;
  readonly retainedOutcomeObservationIndex: number | null;
  readonly classification: MLBOperationalTeamHistoryPopulationClassificationV1;
  readonly reason: string | null;
  readonly retainedForAggregation: boolean;
  readonly validatorDiagnosticCodes: readonly string[];
  readonly completedEarlyEvidence?: MLBHistoricalCompletedEarlyEvidenceReferenceV1;
  readonly rescheduledFromGamePk: number | null;
  readonly doubleHeader: string | null;
  readonly gameNumber: number | null;
}

export interface MLBOperationalTeamHistoryPopulationReconciliationV1 {
  readonly validatorReconciliationStatus:
    | MLBOperationalTeamGameReconciliationStatus
    | null;
  readonly scopedStatus: 'RECONCILED' | 'BLOCKED' | 'NO_RELEVANT_EVIDENCE';
  readonly rawObservationCount: number;
  readonly rawScheduleObservationCount: number;
  readonly rawOutcomeObservationCount: number;
  readonly uniqueGameCount: number;
  readonly duplicateObservationCount: number;
  readonly unaccountedObservationCount: number;
  readonly validatedCandidateCount: number;
  readonly positivelyEstablishedExclusionCount: number;
  readonly unresolvedEvidenceDefectCount: number;
  readonly duplicateRepresentationCount: number;
  readonly aggregatorExcludedCount: number;
  readonly observations: readonly MLBOperationalTeamHistoryPopulationObservationV1[];
}

export type MLBOperationalTeamHistoryBlockCodeV1 =
  | 'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY'
  | 'INVALID_COLLECTION_INPUT'
  | 'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON'
  | 'NO_RELEVANT_TEAM_EVIDENCE'
  | 'UNRESTRICTED_HISTORICAL_POLICY_NOT_AUTHORIZED_IN_PROSPECTIVE_MODE'
  | 'RECONCILIATION_NOT_INTERNAL'
  | 'MISSING_REQUIRED_OBSERVATION_POPULATION'
  | 'INCOMPLETE_REQUIRED_OUTCOME_POPULATION'
  | 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED'
  | 'TARGET_IDENTITY_NOT_RESOLVED'
  | 'DUPLICATE_OR_CONFLICTING_GAME_IDS'
  | 'CONFLICTING_DUPLICATE_GAME_IDENTITY'
  | 'DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER'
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
  | 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE'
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
  readonly completedEarlyEvidence?: MLBHistoricalCompletedEarlyEvidenceReferenceV1;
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

export type MLBRetainedPrimaryTeamHistoryResultV1 = Readonly<
  | { status: 'REJECTED'; code: 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE' }
  | { status: 'EVALUATED'; aggregation: MLBOperationalTeamHistoryAggregationResultV1;
      validation: MLBOperationalTeamGameCollectionResultV1 }
>;

export interface MLBOperationalTeamHistoryAggregationResultV1 {
  readonly contractVersion: MLBOperationalTeamHistoryAggregationContractVersion;
  readonly contractName: 'MLBOperationalTeamHistoryAggregationV1';
  readonly team: MLBOperationalTeamHistoryTeamContextV1 | null;
  readonly context: MLBOperationalTeamHistoryContextV1 | null;
  readonly gameTypePolicy: Readonly<{
    readonly policy: MLBOperationalTeamHistoryGameTypePolicyV1 | null;
    readonly inclusionMode: 'FIXED_WHITELIST' | 'ALL_NON_NULL_PROVIDER_GAME_TYPES';
    readonly includedGameTypes: readonly string[] | null;
    readonly selectionStatus: 'EXPERIMENTAL_DIAGNOSTIC_ONLY' | 'NOT_SELECTED';
    readonly scientificStatus: 'UNRESOLVED';
  }>;
  readonly populationReconciliation: MLBOperationalTeamHistoryPopulationReconciliationV1;
  readonly validatorDiagnostics: readonly MLBOperationalTeamGameDiagnostic[];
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
    case 'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END':
      return 'UNSUPPORTED_COMPLETION_SOURCE';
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

const HARD_BLOCK_DIAGNOSTIC_CODES: ReadonlySet<string> =
  new Set<string>([
    ...STRUCTURAL_BLOCK_DIAGNOSTIC_CODES,
    'MISSING_SOURCE_SEASON',
    'CONFLICTING_SOURCE_SEASON',
    'OUTCOME_TEAM_IDS_PARTIAL',
    'OUTCOME_TEAM_IDS_UNKNOWN',
    'SUSPENDED_GAME_UNCERTAIN_COMPLETION',
    'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
    'TARGET_SCHEDULED_START_MISMATCH',
    'INVALID_SCHEDULE_PROVIDER_SEQUENCE',
    'INVALID_SCHEDULE_DOUBLE_HEADER',
    'INVALID_SCHEDULE_GAME_NUMBER',
    'INVALID_SCHEDULE_RESCHEDULED_FROM_GAME_PK',
  ]);

const HARD_DIAGNOSTIC_PRIORITY: readonly MLBOperationalTeamGameDiagnosticCode[] = [
  'NON_FINAL_STATUS_WITH_COMPLETION',
  'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS',
  'MISSING_FINAL_SCORES',
  'MISSING_FINAL_COMPLETION',
  'INVALID_OUTCOME_SCORE',
  'IDENTITY_MISMATCH_HOME_TEAM',
  'IDENTITY_MISMATCH_AWAY_TEAM',
  'OUTCOME_TEAM_IDS_PARTIAL',
  'OUTCOME_TEAM_IDS_UNKNOWN',
  'CONFLICTING_SOURCE_SEASON',
  'MISSING_SOURCE_SEASON',
  'DUPLICATE_SCHEDULE_GAME_ID',
  'DUPLICATE_OUTCOME_GAME_ID',
  'DUPLICATE_TARGET_GAME',
  'TARGET_IDENTITY_MISMATCH_HOME_TEAM',
  'TARGET_IDENTITY_MISMATCH_AWAY_TEAM',
  'TARGET_SCHEDULED_START_MISMATCH',
  'SUSPENDED_GAME_UNCERTAIN_COMPLETION',
  'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
  'INVALID_SCHEDULE_PROVIDER_SEQUENCE',
  'INVALID_SCHEDULE_DOUBLE_HEADER',
  'INVALID_SCHEDULE_GAME_NUMBER',
  'INVALID_SCHEDULE_RESCHEDULED_FROM_GAME_PK',
];

function findHardDiagnostic(diagnostics: readonly MLBOperationalTeamGameDiagnostic[]): MLBOperationalTeamGameDiagnostic | null {
  for (const code of HARD_DIAGNOSTIC_PRIORITY) {
    const found = diagnostics.find((diagnostic) => diagnostic.code === code);
    if (found !== undefined) return found;
  }
  return diagnostics.find((diagnostic) => diagnostic.severity === 'ERROR' || HARD_BLOCK_DIAGNOSTIC_CODES.has(diagnostic.code)) ?? null;
}

type ObservationKind = 'SCHEDULE' | 'OUTCOME';

interface PopulationGroup {
  readonly gamePk: number | null;
  readonly scheduleIndexes: number[];
  readonly outcomeIndexes: number[];
}

function buildPopulationGroups(collection: Record<string, unknown>): readonly PopulationGroup[] {
  const byPk = new Map<number, PopulationGroup>();
  const malformed: PopulationGroup[] = [];
  function add(raw: unknown, kind: ObservationKind): void {
    if (!Array.isArray(raw)) return;
    const entries: readonly unknown[] = raw;
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const pk = isPlainObject(entry) ? entry.gamePk : null;
      const gamePk = typeof pk === 'number' && Number.isSafeInteger(pk) && pk > 0 ? pk : null;
      const group = (gamePk === null ? undefined : byPk.get(gamePk)) ?? {
        gamePk, scheduleIndexes: [], outcomeIndexes: [],
      };
      if (gamePk === null) malformed.push(group);
      else byPk.set(gamePk, group);
      (kind === 'SCHEDULE' ? group.scheduleIndexes : group.outcomeIndexes).push(index);
    }
  }
  add(collection.schedule, 'SCHEDULE');
  add(collection.outcomes, 'OUTCOME');
  return [...Array.from(byPk.entries()).sort(([a], [b]) => a - b).map(([, group]) => group), ...malformed];
}

interface RetainedGameClassification {
  readonly classification: MLBOperationalTeamHistoryPopulationClassificationV1;
  readonly reason: string | null;
  readonly candidate: AggregatableCandidate | null;
  readonly exclusion: MLBOperationalTeamHistoryExclusionV1 | null;
  readonly block: MLBOperationalTeamHistoryBlockReasonV1 | null;
  readonly completedEarlyEvidence?: MLBHistoricalCompletedEarlyEvidenceReferenceV1;
}

function classifyRetainedGame(parameters: {
  readonly record: MLBOperationalTeamGameEvidenceRecordV1;
  readonly policy: MLBOperationalTeamHistoryGameTypePolicyV1;
  readonly cutoffEpochMs: number;
  readonly acquisitionMode: MLBOperationalEvidenceMode;
  readonly intendedTeamId: number;
  readonly diagnostics: readonly MLBOperationalTeamGameDiagnostic[];
  readonly requiredOutcomeMissing: boolean;
  readonly outcomeStatus: unknown;
  readonly retainedScheduleBinding?: MLBHistoricalCompletedEarlyEvidenceReferenceV1 | null;
}): RetainedGameClassification {
  const {
    record,
    policy,
    cutoffEpochMs,
    acquisitionMode,
    intendedTeamId,
    diagnostics,
    requiredOutcomeMissing,
    outcomeStatus,
    retainedScheduleBinding,
  } = parameters;

  const positive = (
    reason: MLBOperationalTeamHistoryExclusionReasonV1,
  ): RetainedGameClassification => ({
    classification: 'POSITIVE_EXCLUSION',
    reason,
    candidate: null,
    exclusion: { gamePk: record.gamePk, reason },
    block: null,
  });

  const unresolved = (
    ledgerReason: string,
    blockCode: MLBOperationalTeamHistoryBlockCodeV1,
    message: string,
    validatorCode: MLBOperationalTeamGameDiagnosticCode | null = null,
  ): RetainedGameClassification => ({
    classification: 'UNRESOLVED_EVIDENCE_DEFECT',
    reason: ledgerReason,
    candidate: null,
    exclusion: {
      gamePk: record.gamePk,
      reason: exclusionForBlockCode(blockCode),
    },
    block: blockReason(blockCode, message, validatorCode, record.gamePk),
  });

  const hard = findHardDiagnostic(diagnostics);
  if (hard !== null) {
    const mapped =
      BLOCK_CODE_BY_DIAGNOSTIC[hard.code] ??
      'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE';
    return unresolved(hard.code, mapped, hard.message, hard.code);
  }

  const historical = acquisitionMode === 'HISTORICAL_RECONSTRUCTION';
  const missingOutcome = () => unresolved(
    'MISSING_REQUIRED_OUTCOME_OBSERVATION', 'MISSING_REQUIRED_OUTCOME_OBSERVATION',
    `Game ${record.gamePk} has no required outcome observation.`, 'MISSING_REQUIRED_OUTCOME_OBSERVATION',
  );
  if (!historical && requiredOutcomeMissing) return missingOutcome();

  const scheduleStatus = record.status;
  const terminalExclusion = scheduleStatus === 'CANCELLED' || scheduleStatus === 'POSTPONED';
  if (historical && !record.hasOutcomeObservation &&
      (requiredOutcomeMissing || terminalExclusion || scheduleStatus === 'FINAL') &&
      (!record.scheduleSource?.trim() || record.scheduleAcquiredAtEpochMs === null)) {
    return unresolved('MISSING_SCHEDULE_PROVENANCE', 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE',
      `Game ${record.gamePk} lacks the schedule provenance needed for an outcome-free historical exclusion.`);
  }
  if (record.hasOutcomeObservation && (terminalExclusion || scheduleStatus === 'FINAL') && outcomeStatus !== scheduleStatus) {
    return unresolved(
      'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS', 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS',
      `Game ${record.gamePk} lacks an outcome status consistent with its declared schedule status.`,
    );
  }
  // Check retained bindings before any ordinary terminal, future or unrelated shortcut.
  if (retainedScheduleBinding !== undefined) {
    if (record.rawGameType === null) {
      return unresolved('MISSING_RAW_GAME_TYPE', 'MISSING_RAW_GAME_TYPE',
        `Game ${record.gamePk} has no raw gameType.`);
    }
    if (record.scheduledStartEpochMs === null) {
      return unresolved('MISSING_SCHEDULED_START', 'MISSING_SCHEDULED_START',
        `Game ${record.gamePk} has no scheduled start.`);
    }
    if (retainedScheduleBinding !== null && historical && isUnrestrictedGameTypePolicy(policy) &&
        requiredOutcomeMissing && !record.hasOutcomeObservation && !record.isTargetGame &&
        record.isRelevantToIntendedTeam && scheduleStatus === 'UNKNOWN' &&
        record.gamePk === retainedScheduleBinding.excludedGamePk && intendedTeamId === retainedScheduleBinding.intendedTeamId &&
        record.homeTeamId === retainedScheduleBinding.homeTeamId && record.awayTeamId === retainedScheduleBinding.awayTeamId &&
        record.sourceSeason === retainedScheduleBinding.sourceSeason && record.rawGameType === retainedScheduleBinding.rawGameType &&
        record.officialDate === retainedScheduleBinding.officialDate && record.scheduleSource === retainedScheduleBinding.scheduleProjection.path &&
        record.scheduledStartEpochMs === retainedScheduleBinding.scheduledStartEpochMs &&
        record.scheduleAcquiredAtEpochMs === retainedScheduleBinding.receiptOrAcquiredAtEpochMs &&
        cutoffEpochMs === retainedScheduleBinding.cutoffEpochMs) {
      return {
        ...positive('HISTORICALLY_EXCLUDED_AUTHENTICATED_COMPLETED_EARLY'),
        completedEarlyEvidence: retainedScheduleBinding,
      };
    }
    return unresolved('UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE', 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE',
      `Game ${record.gamePk} has no qualifying retained schedule binding for its original slot.`);
  }
  if (!record.isRelevantToIntendedTeam) {
    if (
      record.homeTeamId !== null &&
      record.awayTeamId !== null &&
      record.homeTeamId !== intendedTeamId &&
      record.awayTeamId !== intendedTeamId
    ) {
      return positive('NOT_RELEVANT_TO_INTENDED_TEAM');
    }
    return unresolved(
      'UNRESOLVED_POPULATION_MEMBERSHIP',
      'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE',
      `Game ${record.gamePk} relevance to the intended team is not independently established; it is not silently treated as unrelated.`,
    );
  }

  if (record.isTargetGame) {
    return positive('TARGET_GAME_EXCLUDED_FROM_PRIOR_HISTORY');
  }

  if (record.rawGameType === null) {
    return unresolved(
      'MISSING_RAW_GAME_TYPE',
      'MISSING_RAW_GAME_TYPE',
      `Game ${record.gamePk} has no raw gameType; the experimental policy cannot decide inclusion.`,
    );
  }

  const scheduledStart = record.scheduledStartEpochMs;
  if (scheduledStart === null) {
    return unresolved('MISSING_SCHEDULED_START', 'MISSING_SCHEDULED_START',
      `Game ${record.gamePk} has no scheduled start; its schedule evidence is incomplete.`);
  }
  if (!historical && (record.scheduleAcquiredAtEpochMs === null || record.scheduleAcquiredAtEpochMs > cutoffEpochMs)) {
    return unresolved('POST_CUTOFF_PROSPECTIVE_OBSERVATION', 'POST_CUTOFF_PROSPECTIVE_OBSERVATION',
      `Game ${record.gamePk} lacks a schedule observation acquired by the cutoff.`);
  }
  const clearlyFuture = (scheduleStatus === 'UPCOMING' || scheduleStatus === 'PRE_GAME') && scheduledStart > cutoffEpochMs;
  if (!isGameTypeIncluded(policy, record.rawGameType) && (
    scheduleStatus === 'FINAL' || clearlyFuture || (historical && terminalExclusion)
  )) {
    return positive('GAME_TYPE_POLICY_EXCLUSION');
  }

  if (!record.hasOutcomeObservation) {
    if (clearlyFuture) return positive('FUTURE_GAME_WITHOUT_OUTCOME');
    if (historical && terminalExclusion) return positive('HISTORICALLY_EXCLUDED_NON_FINAL_STATUS');
    const active = scheduleStatus === 'LIVE' || scheduleStatus === 'SUSPENDED' ||
      scheduleStatus === 'RESUMED' || scheduleStatus === 'IN_PROGRESS';
    if (scheduleStatus === 'FINAL' || (requiredOutcomeMissing && !active)) {
      return missingOutcome();
    }
    return unresolved('UNRESOLVED_POTENTIALLY_RELEVANT_GAME', 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
      `Game ${record.gamePk} does not have an outcome or a proven exclusion.`);
  }
  if (historical && terminalExclusion && record.homeScore === null && record.awayScore === null &&
      record.completedAtEpochMs === null && record.innings === null) {
    return positive('HISTORICALLY_EXCLUDED_NON_FINAL_STATUS');
  }
  if (scheduleStatus !== 'FINAL') {
    return unresolved('UNRESOLVED_POTENTIALLY_RELEVANT_GAME', 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
      `Game ${record.gamePk} lacks a confirmed FINAL schedule status.`);
  }

  if (
    record.temporalClassification === 'UNDETERMINED' ||
    record.temporalClassification === 'RECONSTRUCTION_COMPLETION_UNDETERMINED'
  ) {
    return unresolved(
      'UNRESOLVED_TEMPORAL_EVIDENCE',
      'UNRESOLVED_TEMPORAL_EVIDENCE',
      `Game ${record.gamePk} has unresolved temporal evidence; its availability and completion are not established.`,
    );
  }

  if (record.completedAtSource !== 'LAST_COMPLETED_PLAY_END') {
    return unresolved(
      'UNSUPPORTED_COMPLETION_SOURCE',
      'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END',
      `Game ${record.gamePk} has a completion timestamp but completedAtSource is ${record.completedAtSource === null ? 'null' : JSON.stringify(record.completedAtSource)}; only LAST_COMPLETED_PLAY_END is supported.`,
    );
  }

  const completedAt = record.completedAtEpochMs;
  const runsScored = record.intendedTeamRunsScored;
  const runsAllowed = record.intendedTeamRunsAllowed;
  const innings = record.innings;
  const homeTeamId = record.homeTeamId;
  const awayTeamId = record.awayTeamId;

  if (completedAt === null) {
    return unresolved(
      'MISSING_FINAL_COMPLETION',
      'MISSING_FINAL_COMPLETION',
      `Game ${record.gamePk} is a required final outcome but has no completion timestamp; completion is unknown.`,
      'MISSING_FINAL_COMPLETION',
    );
  }
  if (runsScored === null || runsAllowed === null) {
    return unresolved(
      'MISSING_FINAL_SCORES',
      'MISSING_FINAL_SCORES',
      `Game ${record.gamePk} is a required final outcome but is missing a score; the missing value stays missing.`,
      'MISSING_FINAL_SCORES',
    );
  }
  if (innings === null) {
    return unresolved(
      'MISSING_INNINGS_EVIDENCE',
      'MISSING_INNINGS_EVIDENCE',
      `Game ${record.gamePk} is a required final outcome but has no innings value; extra-inning counts cannot be computed truthfully.`,
    );
  }
  if (homeTeamId === null || awayTeamId === null) {
    return unresolved(
      'UNRESOLVED_POPULATION_MEMBERSHIP',
      'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE',
      `Game ${record.gamePk} has an unresolved team identity; it cannot be placed in the intended team's population.`,
    );
  }

  if (acquisitionMode === 'GENUINE_PROSPECTIVE' && !record.preCutoffEvidenceAvailable) {
    return unresolved(
      'POST_CUTOFF_PROSPECTIVE_OBSERVATION',
      'POST_CUTOFF_PROSPECTIVE_OBSERVATION',
      `Game ${record.gamePk} was not demonstrated available before the cutoff; prospective acquisition after the cutoff is not pre-cutoff evidence.`,
      'PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF',
    );
  }

  if (completedAt >= cutoffEpochMs) {
    return positive('CUTOFF_NOT_STRICTLY_BEFORE');
  }

  const candidate: AggregatableCandidate = {
    gamePk: record.gamePk,
    scheduledStartEpochMs: scheduledStart,
    completedAtEpochMs: completedAt,
    completedAtSource: 'LAST_COMPLETED_PLAY_END',
    intendedTeamRunsScored: runsScored,
    intendedTeamRunsAllowed: runsAllowed,
    innings,
    homeTeamId,
    awayTeamId,
  };
  return {
    classification: 'VALIDATED_CANDIDATE',
    reason: null,
    candidate,
    exclusion: null,
    block: null,
  };
}

function makeLedgerEntry(
  group: PopulationGroup,
  classification: MLBOperationalTeamHistoryPopulationClassificationV1,
  reason: string | null,
  diagnostics: readonly MLBOperationalTeamGameDiagnostic[],
  record: MLBOperationalTeamGameEvidenceRecordV1 | null = null,
  completedEarlyEvidence?: MLBHistoricalCompletedEarlyEvidenceReferenceV1,
): MLBOperationalTeamHistoryPopulationObservationV1 {
  const retained = classification !== 'UNRESOLVED_EVIDENCE_DEFECT';
  return {
    gamePk: group.gamePk,
    observations: [
      ...group.scheduleIndexes.map((index) => ({ kind: 'SCHEDULE' as const, index })),
      ...group.outcomeIndexes.map((index) => ({ kind: 'OUTCOME' as const, index })),
    ].map((reference) => ({ ...reference, role: retained ? 'RETAINED' : 'UNRESOLVED', classification, reason })),
    retainedScheduleObservationIndex: retained ? group.scheduleIndexes[0] ?? null : null,
    retainedOutcomeObservationIndex: retained ? group.outcomeIndexes[0] ?? null : null,
    classification,
    reason,
    retainedForAggregation: classification === 'VALIDATED_CANDIDATE',
    validatorDiagnosticCodes: Array.from(new Set(diagnostics.map(({ code }) => code))).sort(),
    ...(completedEarlyEvidence === undefined ? {} : { completedEarlyEvidence }),
    rescheduledFromGamePk: record?.rescheduledFromGamePk ?? null,
    doubleHeader: record?.doubleHeader ?? null,
    gameNumber: record?.gameNumber ?? null,
  };
}

interface ReconcilePopulationResult {
  readonly ledgerEntries: readonly MLBOperationalTeamHistoryPopulationObservationV1[];
  readonly candidates: readonly AggregatableCandidate[];
  readonly exclusions: readonly MLBOperationalTeamHistoryExclusionV1[];
  readonly blocks: readonly MLBOperationalTeamHistoryBlockReasonV1[];
}

function reconcilePopulation(parameters: {
  readonly collection: Record<string, unknown>;
  readonly groups: readonly PopulationGroup[];
  readonly validation: MLBOperationalTeamGameCollectionResultV1;
  readonly policy: MLBOperationalTeamHistoryGameTypePolicyV1;
  readonly cutoffEpochMs: number;
  readonly acquisitionMode: MLBOperationalEvidenceMode;
  readonly intendedTeamId: number;
  readonly retainedScheduleBindings?: ReadonlyMap<number, MLBHistoricalCompletedEarlyEvidenceReferenceV1 | null>;
}): ReconcilePopulationResult {
  const { collection, validation } = parameters;
  const schedules: readonly unknown[] = Array.isArray(collection.schedule) ? collection.schedule : [];
  const outcomes: readonly unknown[] = Array.isArray(collection.outcomes) ? collection.outcomes : [];
  const diagnosticsByPk = new Map<number, MLBOperationalTeamGameDiagnostic[]>();
  for (const d of validation.diagnostics) {
    if (d.gamePk === null) continue;
    const list = diagnosticsByPk.get(d.gamePk) ?? [];
    list.push(d);
    diagnosticsByPk.set(d.gamePk, list);
  }
  // Only the group with exactly one raw schedule slot can use a normalized record.
  const recordsByPk = new Map(validation.records.map((record) => [record.gamePk, record]));
  const ambiguousRecords = new Set<number>();
  if (parameters.retainedScheduleBindings !== undefined) {
    const seen = new Set<number>();
    for (const { gamePk } of validation.records) {
      if (seen.has(gamePk)) ambiguousRecords.add(gamePk);
      seen.add(gamePk);
    }
  }
  const requiredMissing = new Set(validation.missingRequiredOutcomeGameIds);
  const ledgerEntries: MLBOperationalTeamHistoryPopulationObservationV1[] = [];
  const candidates: AggregatableCandidate[] = [];
  const exclusions: MLBOperationalTeamHistoryExclusionV1[] = [];
  const blocks: MLBOperationalTeamHistoryBlockReasonV1[] = [];
  for (const group of parameters.groups) {
    const { gamePk, scheduleIndexes, outcomeIndexes } = group;
    const diagnostics = gamePk === null ? [] : diagnosticsByPk.get(gamePk) ?? [];
    const blockGroup = (
      reason: string,
      code: MLBOperationalTeamHistoryBlockCodeV1,
      message: string,
      validatorCode: MLBOperationalTeamGameDiagnosticCode | null,
    ) => {
      ledgerEntries.push(makeLedgerEntry(group, 'UNRESOLVED_EVIDENCE_DEFECT', reason, diagnostics));
      blocks.push(blockReason(code, message, validatorCode, gamePk));
    };
    if (gamePk === null) {
      blockGroup('INVALID_OBSERVATION_IDENTITY', 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE',
        'A raw schedule or outcome slot has no valid gamePk; its original index is preserved.', null);
      continue;
    }
    if (scheduleIndexes.length > 1) {
      const first = schedules[scheduleIndexes[0]];
      const conflict = isPlainObject(first) && scheduleIndexes.some((index) => {
        const row = schedules[index];
        return isPlainObject(row) && (
          row.homeTeamId !== first.homeTeamId || row.awayTeamId !== first.awayTeamId ||
          row.sourceSeason !== first.sourceSeason || row.rawGameType !== first.rawGameType
        );
      });
      const reason = conflict ? 'CONFLICTING_DUPLICATE_GAME_IDENTITY' : 'DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER';
      blockGroup(reason, reason, `Duplicate schedules for gamePk ${gamePk} cannot be resolved without authenticated common-response ordering and consistent identity.`, 'DUPLICATE_SCHEDULE_GAME_ID');
      exclusions.push({ gamePk, reason });
      continue;
    }
    if (outcomeIndexes.length > 1) {
      blockGroup('DUPLICATE_OUTCOME_GAME_ID', 'DUPLICATE_OR_CONFLICTING_GAME_IDS',
        `Duplicate outcomes for gamePk ${gamePk} are never resolved.`, 'DUPLICATE_OUTCOME_GAME_ID');
      exclusions.push({ gamePk, reason: 'DUPLICATE_OUTCOME_GAME_ID' });
      continue;
    }
    if (scheduleIndexes.length === 0) {
      blockGroup('UNEXPECTED_OUTCOME_OBSERVATION', 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE',
        `Outcome for gamePk ${gamePk} has no matching raw schedule.`, 'UNEXPECTED_OUTCOME_OBSERVATION');
      exclusions.push({ gamePk, reason: 'UNEXPECTED_OUTCOME_OBSERVATION' });
      continue;
    }
    const record = recordsByPk.get(gamePk);
    if (record === undefined || ambiguousRecords.has(gamePk) || record.hasOutcomeObservation !== (outcomeIndexes.length === 1)) {
      blockGroup('UNRESOLVED_POPULATION_MEMBERSHIP', 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE',
        `Game ${gamePk} has no unambiguous validated schedule/outcome pair.`, null);
      exclusions.push({ gamePk, reason: 'UNRESOLVED_POPULATION_MEMBERSHIP' });
      continue;
    }
    const rawOutcome = outcomes[outcomeIndexes[0]];
    const classified = classifyRetainedGame({
      ...parameters, record, diagnostics,
      requiredOutcomeMissing: requiredMissing.has(gamePk),
      outcomeStatus: isPlainObject(rawOutcome) ? rawOutcome.status : null,
      retainedScheduleBinding: parameters.retainedScheduleBindings?.get(scheduleIndexes[0]),
    });
    ledgerEntries.push(makeLedgerEntry(group, classified.classification, classified.reason, diagnostics, record, classified.completedEarlyEvidence));
    if (classified.candidate !== null) candidates.push(classified.candidate);
    if (classified.exclusion !== null) exclusions.push(classified.exclusion);
    if (classified.block !== null) blocks.push(classified.block);
  }
  return { ledgerEntries, candidates, exclusions: sortExclusions(exclusions), blocks };
}

function buildPopulationReconciliation(
  groups: readonly PopulationGroup[],
  ledgerEntries: readonly MLBOperationalTeamHistoryPopulationObservationV1[],
  validatorReconciliationStatus: MLBOperationalTeamGameReconciliationStatus | null,
  blocked: boolean,
): MLBOperationalTeamHistoryPopulationReconciliationV1 {
  const rawScheduleObservationCount = groups.reduce((n, group) => n + group.scheduleIndexes.length, 0);
  const rawOutcomeObservationCount = groups.reduce((n, group) => n + group.outcomeIndexes.length, 0);
  const duplicateCounts = groups.map((group) =>
    Math.max(0, group.scheduleIndexes.length - 1) + Math.max(0, group.outcomeIndexes.length - 1),
  );
  const count = (classification: MLBOperationalTeamHistoryPopulationClassificationV1) =>
    ledgerEntries.filter((entry) => entry.classification === classification).length;
  const rawObservationCount = rawScheduleObservationCount + rawOutcomeObservationCount;
  // Match full slot references, not just totals: omissions and duplicate ledger
  // references must not cancel each other out.
  const pendingSchedule = new Set(groups.flatMap((group) => group.scheduleIndexes));
  const pendingOutcome = new Set(groups.flatMap((group) => group.outcomeIndexes));
  let unexpectedReferences = 0;
  for (const entry of ledgerEntries) {
    for (const { kind, index } of entry.observations) {
      if (!(kind === 'SCHEDULE' ? pendingSchedule : pendingOutcome).delete(index)) unexpectedReferences += 1;
    }
  }
  const unaccountedObservationCount = pendingSchedule.size + pendingOutcome.size + unexpectedReferences;
  const unresolvedEvidenceDefectCount = count('UNRESOLVED_EVIDENCE_DEFECT');
  return {
    validatorReconciliationStatus,
    scopedStatus: blocked || unaccountedObservationCount !== 0 || unresolvedEvidenceDefectCount > 0 ? 'BLOCKED' : 'RECONCILED',
    rawObservationCount,
    rawScheduleObservationCount,
    rawOutcomeObservationCount,
    uniqueGameCount: groups.filter((group) => group.gamePk !== null).length,
    duplicateObservationCount: duplicateCounts.reduce((n, count) => n + count, 0),
    unaccountedObservationCount,
    validatedCandidateCount: count('VALIDATED_CANDIDATE'),
    positivelyEstablishedExclusionCount: count('POSITIVE_EXCLUSION'),
    unresolvedEvidenceDefectCount,
    duplicateRepresentationCount: duplicateCounts.filter((count) => count > 0).length,
    aggregatorExcludedCount: count('AGGREGATOR_EXCLUDED'),
    observations: ledgerEntries,
  };
}

function collectCollectionBlocks(
  validation: MLBOperationalTeamGameCollectionResultV1,
  reconciliation: ReconcilePopulationResult,
  acquisitionMode: MLBOperationalEvidenceMode,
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

  for (const diagnostic of validation.diagnostics) {
    if (diagnostic.severity !== 'ERROR') continue;
    const mapped =
      BLOCK_CODE_BY_DIAGNOSTIC[diagnostic.code] ??
      'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE';
    add(mapped, diagnostic.message, diagnostic.code, diagnostic.gamePk);
  }

  const target = validation.target;
  if (validation.targetGameRecord === null) {
    add(
      'TARGET_IDENTITY_NOT_RESOLVED',
      'The target game is not represented by exactly one schedule record; target identity is unresolved.',
      'TARGET_GAME_NOT_IN_SCHEDULE',
      null,
    );
  } else if (
    validation.targetGameRecord.homeTeamId === null ||
    validation.targetGameRecord.awayTeamId === null ||
    validation.targetGameRecord.homeTeamId !== target.homeTeamId ||
    validation.targetGameRecord.awayTeamId !== target.awayTeamId
  ) {
    add(
      'TARGET_IDENTITY_NOT_RESOLVED',
      'The target schedule record identity does not match the declared target identity.',
      'TARGET_IDENTITY_MISMATCH_HOME_TEAM',
      target.gamePk,
    );
  }

  // The full validator is authoritative about the gap. Only a missing outcome
  // on a proven historical exclusion can be irrelevant to the calculation.
  const historicalExclusions = new Set(reconciliation.ledgerEntries.flatMap((entry) =>
    entry.classification === 'POSITIVE_EXCLUSION' && (
      entry.reason === 'GAME_TYPE_POLICY_EXCLUSION' ||
      entry.reason === 'HISTORICALLY_EXCLUDED_NON_FINAL_STATUS' ||
      (entry.reason === 'HISTORICALLY_EXCLUDED_AUTHENTICATED_COMPLETED_EARLY' && entry.completedEarlyEvidence !== undefined) ||
      entry.reason === 'NOT_RELEVANT_TO_INTENDED_TEAM'
    ) ? [entry.gamePk] : [],
  ));
  const missing = validation.missingRequiredOutcomeGameIds.filter((gamePk) =>
    acquisitionMode !== 'HISTORICAL_RECONSTRUCTION' || !historicalExclusions.has(gamePk),
  );
  if (missing.length > 0 || reconciliation.blocks.some(({ code }) => code === 'MISSING_REQUIRED_OUTCOME_OBSERVATION')) {
    add('MISSING_REQUIRED_OBSERVATION_POPULATION',
      'One or more required outcome observations are missing.',
      'MISSING_REQUIRED_OUTCOME_OBSERVATION', null);
  }
  if (validation.incompleteOutcomeGameIds.length > 0) {
    add('INCOMPLETE_REQUIRED_OUTCOME_POPULATION',
      `Incomplete outcome observations: ${validation.incompleteOutcomeGameIds.join(', ')}.`, null, null);
  }
  if (validation.conflictingGameIds.length > 0) {
    add('DUPLICATE_OR_CONFLICTING_GAME_IDS',
      `Conflicting or duplicate game IDs: ${validation.conflictingGameIds.join(', ')}.`, null, null);
  }
  if (validation.reconciliationStatus === 'INVALID_OR_CONFLICTING') {
    add('RECONCILIATION_NOT_INTERNAL', 'The full collection contains unresolved invalid or conflicting evidence.', null, null);
  }

  return dedupeBlocks(blocks);
}

function buildReferences(
  records: readonly MLBOperationalTeamGameEvidenceRecordV1[],
  includedGamePks: ReadonlySet<number>,
  ledger: readonly MLBOperationalTeamHistoryPopulationObservationV1[],
): readonly MLBOperationalTeamHistorySourceReferenceV1[] {
  const evidenceByGamePk = new Map(ledger.flatMap(({ gamePk, completedEarlyEvidence }) =>
    gamePk === null || completedEarlyEvidence === undefined ? [] : [[gamePk, completedEarlyEvidence] as const],
  ));
  return deepFreeze(
    [...records]
      .sort((left, right) => left.gamePk - right.gamePk)
      .map((record) => {
        const completedEarlyEvidence = evidenceByGamePk.get(record.gamePk);
        return Object.freeze({
          gamePk: record.gamePk,
          included: includedGamePks.has(record.gamePk),
          scheduleSource: record.scheduleSource,
          outcomeSource: record.outcomeSource,
          scheduleAcquiredAtEpochMs: record.scheduleAcquiredAtEpochMs,
          outcomeAcquiredAtEpochMs: record.outcomeAcquiredAtEpochMs,
          inningsMeasurementSource: record.inningsMeasurementSource,
          ...(completedEarlyEvidence === undefined ? {} : { completedEarlyEvidence }),
        });
      }),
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
  readonly populationReconciliation: MLBOperationalTeamHistoryPopulationReconciliationV1;
  readonly validatorDiagnostics: readonly MLBOperationalTeamGameDiagnostic[];
}): MLBOperationalTeamHistoryAggregationResultV1 {
  const {
    team,
    context,
    validation,
    policy,
    status,
    includedGameIds,
    exclusions,
    blocks,
    aggregate,
    populationReconciliation,
    validatorDiagnostics,
  } = parameters;

  const references = validation === null
    ? []
    : buildReferences(
        validation.records,
        new Set(includedGameIds),
        populationReconciliation.observations,
      );

  const result: MLBOperationalTeamHistoryAggregationResultV1 = {
    contractVersion: MLB_OPERATIONAL_TEAM_HISTORY_AGGREGATION_V1,
    contractName: 'MLBOperationalTeamHistoryAggregationV1',
    team,
    context,
    gameTypePolicy: Object.freeze({
      policy,
      inclusionMode:
        policy === null
          ? 'FIXED_WHITELIST'
          : isUnrestrictedGameTypePolicy(policy)
            ? 'ALL_NON_NULL_PROVIDER_GAME_TYPES'
            : 'FIXED_WHITELIST',
      includedGameTypes:
        policy === null ? [] : includedGameTypesForPolicy(policy),
      selectionStatus: policy === null ? 'NOT_SELECTED' : 'EXPERIMENTAL_DIAGNOSTIC_ONLY',
      scientificStatus: 'UNRESOLVED',
    }),
    populationReconciliation,
    validatorDiagnostics,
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
  readonly populationReconciliation: MLBOperationalTeamHistoryPopulationReconciliationV1;
  readonly validatorDiagnostics: readonly MLBOperationalTeamGameDiagnostic[];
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
    populationReconciliation: {
      ...parameters.populationReconciliation,
      scopedStatus: parameters.populationReconciliation.scopedStatus === 'NO_RELEVANT_EVIDENCE'
        ? 'NO_RELEVANT_EVIDENCE' : 'BLOCKED',
    },
    validatorDiagnostics: parameters.validatorDiagnostics,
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
  return evaluateTeamHistory(input);
}

/** Offline retained-primary entry point for the locked historical C diagnostic. */
export async function aggregateMLBRetainedPrimaryTeamHistoryV1(
  envelope: MLBRetainedPrimaryTeamHistoryBytesV1,
  selection: MLBRetainedPrimaryTeamHistorySelectionV1,
): Promise<MLBRetainedPrimaryTeamHistoryResultV1> {
  // Keep the retained verifier and its fixed pins off the ordinary adapter path.
  const { resolveMLBRetainedPrimaryScheduleV1 } = await import('./mlb-operational-team-history-retained-schedule-v1');
  const resolved = resolveMLBRetainedPrimaryScheduleV1(envelope, selection);
  if (resolved === null) return Object.freeze({ status: 'REJECTED', code: 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE' });
  const validation = validateMLBOperationalTeamGameCollectionV1(resolved.collection);
  const aggregation = evaluateTeamHistory({
    collection: resolved.collection, gameTypePolicy: 'UNRESTRICTED_HISTORICAL_EXPERIMENT',
  }, { validation, bindings: resolved.byScheduleIndex });
  return Object.freeze({ status: 'EVALUATED', validation, aggregation });
}

function evaluateTeamHistory(
  input: { readonly collection: unknown; readonly gameTypePolicy: unknown },
  retained?: {
    readonly validation: MLBOperationalTeamGameCollectionResultV1;
    readonly bindings: ReadonlyMap<number, MLBHistoricalCompletedEarlyEvidenceReferenceV1 | null>;
  },
): MLBOperationalTeamHistoryAggregationResultV1 {
  const rawPolicy: unknown = input === null || input === undefined
    ? undefined
    : input.gameTypePolicy;
  const policy = isSupportedGameTypePolicy(rawPolicy) ? rawPolicy : null;

  const rawCollection: unknown = input === null || input === undefined
    ? undefined
    : input.collection;

  const groups = isPlainObject(rawCollection) ? buildPopulationGroups(rawCollection) : [];
  // Neither the validator input nor its full verdict are filtered by policy.
  const validation = retained?.validation ?? (isPlainObject(rawCollection)
    ? validateMLBOperationalTeamGameCollectionV1(rawCollection) : null);
  const rejectedLedger = () => buildPopulationReconciliation(
    groups,
    groups.map((group) => makeLedgerEntry(group, 'UNRESOLVED_EVIDENCE_DEFECT', 'COLLECTION_OR_POLICY_REJECTED', [])),
    validation?.reconciliationStatus ?? null,
    true,
  );

  if (policy === null) {
    return blockedResult({
      team: null,
      context: null,
      validation,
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
      populationReconciliation: rejectedLedger(),
      validatorDiagnostics: validation?.diagnostics ?? [],
    });
  }

  if (!isPlainObject(rawCollection) || validation === null) {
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
      populationReconciliation: rejectedLedger(),
      validatorDiagnostics: [],
    });
  }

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
      populationReconciliation: rejectedLedger(),
      validatorDiagnostics: validation.diagnostics,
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
      populationReconciliation: rejectedLedger(),
      validatorDiagnostics: validation.diagnostics,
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
      populationReconciliation: rejectedLedger(),
      validatorDiagnostics: validation.diagnostics,
    });
  }

  const relevantGamePks = new Set(
    validation.records
      .filter((record) => record.isRelevantToIntendedTeam)
      .map((record) => record.gamePk),
  );

  const reconciliation = reconcilePopulation({
    collection: rawCollection,
    groups,
    validation,
    policy,
    cutoffEpochMs,
    acquisitionMode,
    intendedTeamId: team.intendedTeamId,
    retainedScheduleBindings: retained?.bindings,
  });

  const prospectiveCollectionBlocks: MLBOperationalTeamHistoryBlockReasonV1[] = [];
  if (acquisitionMode === 'GENUINE_PROSPECTIVE') {
    if (isUnrestrictedGameTypePolicy(policy)) {
      prospectiveCollectionBlocks.push(blockReason(
        'UNRESTRICTED_HISTORICAL_POLICY_NOT_AUTHORIZED_IN_PROSPECTIVE_MODE',
        'The unrestricted historical policy is authorized only for HISTORICAL_RECONSTRUCTION in this phase; prospective use is unsupported and fails closed.',
        null,
        null,
      ));
    }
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
    reconciliation,
    acquisitionMode,
  );
  const blocks = dedupeBlocks([
    ...prospectiveCollectionBlocks,
    ...collectionBlocks,
    ...reconciliation.blocks,
  ]);
  const exclusions = reconciliation.exclusions;
  const baseLedger = buildPopulationReconciliation(groups, reconciliation.ledgerEntries, validation.reconciliationStatus, blocks.length > 0);

  if (baseLedger.scopedStatus === 'BLOCKED') {
    const ledgerBlocks = baseLedger.unaccountedObservationCount === 0 ? blocks : [
      ...blocks,
      blockReason('STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE', 'The population ledger does not account for every raw observation exactly once.', null, null),
    ];
    return blockedResult({
      team,
      context,
      validation,
      policy,
      exclusions,
      blocks: ledgerBlocks,
      populationReconciliation: baseLedger,
      validatorDiagnostics: validation.diagnostics,
    });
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
      populationReconciliation: {
        ...baseLedger,
        scopedStatus: 'NO_RELEVANT_EVIDENCE',
      },
      validatorDiagnostics: validation.diagnostics,
    });
  }


  // Ties are passed through so the protected aggregator applies its own
  // exclusion and warning. The retained filter below mirrors that exclusion
  // solely to report the actual population in includedGameIds; it does not
  // replace the aggregation call or recompute any statistic.
  const retainedCandidates = reconciliation.candidates.filter(
    (candidate) =>
      candidate.intendedTeamRunsScored !== candidate.intendedTeamRunsAllowed,
  );

  const tiedGamePks = new Set(
    reconciliation.candidates
      .filter(
        (candidate) =>
          candidate.intendedTeamRunsScored === candidate.intendedTeamRunsAllowed,
      )
      .map((candidate) => candidate.gamePk),
  );
  const tieExclusions: MLBOperationalTeamHistoryExclusionV1[] = Array.from(tiedGamePks, (gamePk) => ({
    gamePk,
    reason: 'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
  }));
  const allExclusions = sortExclusions([
    ...exclusions,
    ...tieExclusions,
  ]);

  const games: CompletedHistoricalTeamGame[] = reconciliation.candidates.map(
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
      exclusions: allExclusions,
      blocks: [
        blockReason(
          'AGGREGATOR_POPULATION_MISMATCH',
          `The existing aggregator retained ${aggregate.sampleSize} of ${retainedCandidates.length} non-tied candidates; the result is blocked rather than presented as a partial aggregate.`,
          null,
          null,
        ),
      ],
      populationReconciliation: baseLedger,
      validatorDiagnostics: validation.diagnostics,
    });
  }

  const updatedObservations = baseLedger.observations.map((entry) =>
    entry.gamePk !== null && tiedGamePks.has(entry.gamePk)
      ? {
          ...entry,
          classification: 'AGGREGATOR_EXCLUDED' as const,
          reason: 'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
          retainedForAggregation: false,
          observations: entry.observations.map((observation) => ({
            ...observation,
            classification: 'AGGREGATOR_EXCLUDED' as const,
            reason: 'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
          })),
        }
      : entry,
  );
  const updatedLedger = buildPopulationReconciliation(groups, updatedObservations, validation.reconciliationStatus, false);

  if (retainedCandidates.length === 0) {
    return buildResult({
      team,
      context,
      validation,
      policy,
      status: 'COMPUTED_WITHOUT_ELIGIBLE_GAMES',
      includedGameIds: [],
      exclusions: allExclusions,
      blocks: [],
      aggregate,
      populationReconciliation: updatedLedger,
      validatorDiagnostics: validation.diagnostics,
    });
  }

  return buildResult({
    team,
    context,
    validation,
    policy,
    status: 'COMPUTED',
    includedGameIds: retainedCandidates.map((candidate) => candidate.gamePk),
    exclusions: allExclusions,
    blocks: [],
    aggregate,
    populationReconciliation: updatedLedger,
    validatorDiagnostics: validation.diagnostics,
  });
}