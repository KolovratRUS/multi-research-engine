/**
 * MRS-7 P5F-C7B-S5B-S5
 * Shared operational per-game evidence contract (v1).
 *
 * Purpose
 * -------
 * Establish a pure, immutable, versioned evidence boundary for the ten
 * operational team features that a later phase may aggregate:
 *
 *   home/awayRunsScoredPerGame
 *   home/awayRunsAllowedPerGame
 *   home/awayWinRate
 *   home/awayBullpenExtraInningGames
 *   home/awayBullpenGamesInPrevious3Days
 *
 * This module does NOT calculate those features. It validates and normalizes
 * per-game schedule and outcome observations, reconciles them by gamePk, and
 * classifies temporal evidence relative to a caller-supplied scientific cutoff.
 *
 * Scientific boundaries
 * --------------------
 * - Odds-blind: no odds, prices, markets, payouts or implied probabilities.
 * - GENUINE_PROSPECTIVE evidence must carry original acquisition timestamps and
 *   must never be labeled pre-cutoff when acquisition happened after cutoff.
 * - HISTORICAL_RECONSTRUCTION preserves actual acquisition timestamps, including
 *   timestamps later than the historical cutoff. Reconstruction is never
 *   labeled demonstrated historical availability.
 * - The historical game-type policy is UNRESOLVED by construction. This module
 *   preserves raw gameType and does not select a regular-season-only or
 *   spring-inclusive aggregation policy.
 * - The validator cannot establish that a provider returned every required
 *   schedule entry or that a query scope was sufficient. Internal reconciliation
 *   is never reported as external source completeness.
 *
 * Pure and offline: no I/O, network, database, filesystem or clock reads.
 * The validator accepts deep-frozen inputs and does not mutate them.
 * Output timestamps are immutable epoch-millisecond primitives: the validator
 * never exposes a mutable Date and never aliases an input Date into its output.
 * Collection-level schedule provenance is declared once and preserved even when
 * the schedule collection is empty.
 */

export const MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1 =
  'mlb-operational-team-game-evidence-v1' as const;

export type MLBOperationalTeamGameEvidenceContractVersion =
  typeof MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1;

export const MLBOperationalTeamGameEvidenceV1 = Object.freeze({
  contractVersion: MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
  contractName: 'MLBOperationalTeamGameEvidenceV1',
});

export type MLBOperationalTeamGameEvidenceV1 = Readonly<{
  readonly contractVersion: MLBOperationalTeamGameEvidenceContractVersion;
  readonly contractName: 'MLBOperationalTeamGameEvidenceV1';
}>;

export type MLBOperationalEvidenceMode =
  | 'GENUINE_PROSPECTIVE'
  | 'HISTORICAL_RECONSTRUCTION';

export type MLBOperationalSeasonSource =
  | 'COLLECTION_INPUT'
  | 'SCHEDULE_RECORD'
  | 'OUTCOME_RECORD'
  | 'PROVIDER_METADATA'
  | 'UNKNOWN';

export type MLBOperationalSourceSeasonStatus =
  | 'ESTABLISHED'
  | 'MISSING'
  | 'CONFLICTING';

export type MLBOperationalTeamGameReconciliationStatus =
  | 'INTERNALLY_RECONCILED'
  | 'MISSING_REQUIRED_OBSERVATIONS'
  | 'INVALID_OR_CONFLICTING'
  | 'NO_RELEVANT_OBSERVATIONS';

/**
 * Prospective classifications describe evidence availability at the cutoff.
 * Reconstruction classifications describe completion time only and are never
 * labels for demonstrated historical availability.
 */
export type MLBOperationalTemporalClassification =
  | 'STRICTLY_PRE_CUTOFF'
  | 'EXACTLY_AT_CUTOFF'
  | 'POST_CUTOFF'
  | 'UNDETERMINED'
  | 'NO_OBSERVATION'
  | 'RECONSTRUCTION_COMPLETION_BEFORE_CUTOFF'
  | 'RECONSTRUCTION_COMPLETION_AT_CUTOFF'
  | 'RECONSTRUCTION_COMPLETION_AFTER_CUTOFF'
  | 'RECONSTRUCTION_COMPLETION_UNDETERMINED'
  | 'RECONSTRUCTION_NO_OBSERVATION';

export type MLBOperationalDiagnosticSeverity = 'ERROR' | 'WARNING' | 'INFO';

export type MLBOperationalDiagnosticScope = 'INPUT' | 'COLLECTION' | 'RECORD';

export type MLBOperationalTeamGameDiagnosticCode =
  | 'INVALID_INPUT'
  | 'INVALID_CONTRACT_VERSION'
  | 'INVALID_TARGET_GAME_PK'
  | 'INVALID_TEAM_ID'
  | 'DUPLICATE_TARGET_TEAM_IDS'
  | 'INTENDED_TEAM_NOT_TARGET_TEAM'
  | 'INVALID_SEASON'
  | 'INVALID_SCHEDULED_START'
  | 'INVALID_CUTOFF'
  | 'CUTOFF_NOT_BEFORE_SCHEDULED_START'
  | 'INVALID_ACQUISITION_MODE'
  | 'INVALID_EXPECTED_GAME_COUNT'
  | 'INVALID_SCHEDULE_COLLECTION'
  | 'INVALID_OUTCOME_COLLECTION'
  | 'INVALID_SCHEDULE_ENTRY'
  | 'INVALID_OUTCOME_ENTRY'
  | 'INVALID_SCHEDULE_GAME_PK'
  | 'INVALID_SCHEDULE_TEAM_ID'
  | 'EQUAL_HOME_AWAY_TEAM_IDS'
  | 'INVALID_SCHEDULE_SEASON'
  | 'CONFLICTING_SOURCE_SEASON'
  | 'MISSING_SOURCE_SEASON'
  | 'INVALID_SCHEDULE_GAME_TYPE'
  | 'INVALID_OFFICIAL_DATE'
  | 'INVALID_SCHEDULE_TIMESTAMP'
  | 'INVALID_SCHEDULE_STATUS'
  | 'INVALID_SCHEDULE_PROVIDER_SEQUENCE'
  | 'INVALID_SCHEDULE_DOUBLE_HEADER'
  | 'INVALID_SCHEDULE_GAME_NUMBER'
  | 'INVALID_SCHEDULE_RESCHEDULED_FROM_GAME_PK'
  | 'INVALID_SCHEDULE_SOURCE'
  | 'MISSING_SCHEDULE_SOURCE'
  | 'INVALID_ACQUISITION_TIMESTAMP'
  | 'MISSING_ACQUISITION_TIMESTAMP'
  | 'INVALID_PROVIDER_OBSERVATION_TIME'
  | 'DUPLICATE_SCHEDULE_GAME_ID'
  | 'INVALID_OUTCOME_GAME_PK'
  | 'INVALID_OUTCOME_TEAM_ID'
  | 'EQUAL_HOME_AWAY_TEAM_IDS_IN_OUTCOME'
  | 'OUTCOME_TEAM_IDS_PARTIAL'
  | 'OUTCOME_TEAM_IDS_UNKNOWN'
  | 'INVALID_OUTCOME_SEASON'
  | 'INVALID_OUTCOME_STATUS'
  | 'INVALID_OUTCOME_SOURCE'
  | 'MISSING_OUTCOME_SOURCE'
  | 'INVALID_OUTCOME_SCORE'
  | 'INVALID_INNINGS'
  | 'INVALID_COMPLETION_TIMESTAMP'
  | 'INVALID_TEAM_SCORE_LABELS_IGNORED'
  | 'TEAM_SCORE_LABEL_MISMATCH_AUTHORITATIVE_ORIENTATION_USED'
  | 'DUPLICATE_OUTCOME_GAME_ID'
  | 'UNEXPECTED_OUTCOME_OBSERVATION'
  | 'IDENTITY_MISMATCH_HOME_TEAM'
  | 'IDENTITY_MISMATCH_AWAY_TEAM'
  | 'MISSING_FINAL_SCORES'
  | 'MISSING_INNINGS_PRESERVED'
  | 'TIED_SCORE_PRESERVED'
  | 'MISSING_FINAL_COMPLETION'
  | 'NON_FINAL_STATUS_WITH_COMPLETION'
  | 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'
  | 'COMPLETION_BEFORE_SCHEDULED_START'
  | 'ACQUISITION_BEFORE_COMPLETION'
  | 'PROVIDER_OBSERVATION_AFTER_ACQUISITION'
  | 'PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF'
  | 'SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY'
  | 'SUSPENDED_GAME_UNCERTAIN_COMPLETION'
  | 'FUTURE_GAME_WITHOUT_OUTCOME'
  | 'UNRESOLVED_POTENTIALLY_RELEVANT_GAME'
  | 'MISSING_REQUIRED_OUTCOME_OBSERVATION'
  | 'INCOMPLETE_OUTCOME_FOR_FINAL_GAME'
  | 'TARGET_GAME_NOT_IN_SCHEDULE'
  | 'DUPLICATE_TARGET_GAME'
  | 'TARGET_IDENTITY_MISMATCH_HOME_TEAM'
  | 'TARGET_IDENTITY_MISMATCH_AWAY_TEAM'
  | 'TARGET_SCHEDULED_START_MISMATCH'
  | 'EXPECTED_GAME_COUNT_NOT_EQUAL_TO_SUPPLIED_ENTRIES'
  | 'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON'
  | 'SCHEDULE_QUERY_SCOPE_UNDECLARED'
  | 'SEASON_SOURCE_UNRESOLVED'
  | 'SCHEDULE_COMPLETENESS_NOT_ESTABLISHED'
  | 'SCHEDULE_COLLECTION_PROVENANCE_NOT_DECLARED'
  | 'INTERNAL_RECONCILIATION_IS_NOT_EXTERNAL_COMPLETENESS'
  | 'NO_RELEVANT_OBSERVATIONS'
  | 'HISTORICAL_RECONSTRUCTION_ACQUIRED_AFTER_CUTOFF'
  | 'HISTORICAL_RECONSTRUCTION_NOT_DEMONSTRATED_AVAILABILITY'
  | 'NO_RELEVANT_TEAM_ASSOCIATION'
  | 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED'
  | 'PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED'
  | 'FEATURE_CALCULATION_NOT_PERFORMED'
  | 'GAME_TYPE_POLICY_UNRESOLVED';

export interface MLBOperationalTeamGameDiagnostic {
  readonly code: MLBOperationalTeamGameDiagnosticCode;
  readonly severity: MLBOperationalDiagnosticSeverity;
  readonly scope: MLBOperationalDiagnosticScope;
  readonly gamePk: number | null;
  readonly message: string;
}

export type MLBOperationalTeamGameSide = 'home' | 'away';

export interface MLBOperationalTeamGameScheduleEntryV1 {
  readonly gamePk: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly sourceSeason: number | null;
  readonly rawGameType: string | null;
  readonly officialDate: string | null;
  readonly scheduledStart: Date | null;
  readonly status: string | null;
  readonly scheduleSource: string | null;
  readonly acquiredAt: Date | null;
  readonly providerObservationTime: Date | null;
  /**
   * Reported position within a provider response, when supplied. This value
   * alone does not authenticate response membership or order.
   */
  readonly providerSequence?: number | null;
  /**
   * Authentic raw provider double-header marker. Preserved without
   * normalization so distinct double-header games are never collapsed.
   */
  readonly doubleHeader?: string | null;
  /** Authentic raw provider game number within a double-header or series. */
  readonly gameNumber?: number | null;
  /**
   * Authentic provider rescheduling link when the provider supplies one.
   * A link never collapses distinct numeric gamePks.
   */
  readonly rescheduledFromGamePk?: number | null;
}

export interface MLBOperationalTeamGameTeamScoreLabelV1 {
  readonly teamId: number;
  readonly runs: number;
}

export interface MLBOperationalTeamGameOutcomeObservationV1 {
  readonly gamePk: number;
  readonly homeTeamId: number | null;
  readonly awayTeamId: number | null;
  readonly sourceSeason: number | null;
  readonly status: string | null;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  /**
   * Caller-provided team-oriented score labels. These are NON-AUTHORITATIVE and
   * are never used to derive a team's runs. Authoritative home/away scores and
   * team-side identity govern every normalization. A disagreement is recorded as
   * a diagnostic and the authoritative orientation is used.
   */
  readonly teamScoresByTeamId: readonly MLBOperationalTeamGameTeamScoreLabelV1[] | null;
  readonly innings: number | null;
  readonly inningsMeasurementSource: string | null;
  readonly completedAt: Date | null;
  readonly completedAtSource: string | null;
  readonly outcomeSource: string | null;
  readonly acquiredAt: Date | null;
  readonly providerObservationTime: Date | null;
}

export interface MLBOperationalTeamGameCollectionInputV1 {
  readonly contractVersion: MLBOperationalTeamGameEvidenceContractVersion;
  readonly targetGamePk: number;
  readonly targetHomeTeamId: number;
  readonly targetAwayTeamId: number;
  readonly intendedTeamId: number;
  readonly season: number;
  readonly seasonSource: MLBOperationalSeasonSource;
  readonly scheduledStart: Date;
  readonly cutoff: Date;
  readonly acquisitionMode: MLBOperationalEvidenceMode;
  readonly scheduleQueryScope: string | null;
  readonly expectedGameCount: number | null;
  /**
   * Collection-level schedule provenance. These are declared once for the whole
   * collection and are never inferred from an individual game record, so they
   * remain representable when the schedule collection is empty.
   */
  readonly scheduleSource: string | null;
  readonly scheduleAcquiredAt: Date | null;
  readonly schedule: readonly MLBOperationalTeamGameScheduleEntryV1[];
  readonly outcomes: readonly MLBOperationalTeamGameOutcomeObservationV1[];
}

export interface MLBOperationalTeamGameEvidenceRecordV1 {
  readonly gamePk: number;
  readonly homeTeamId: number | null;
  readonly awayTeamId: number | null;
  readonly sourceSeason: number | null;
  readonly sourceSeasonStatus: MLBOperationalSourceSeasonStatus;
  readonly rawGameType: string | null;
  readonly officialDate: string | null;
  readonly providerSequence: number | null;
  readonly doubleHeader: string | null;
  readonly gameNumber: number | null;
  readonly rescheduledFromGamePk: number | null;
  /**
   * Immutable epoch milliseconds (milliseconds since the UNIX epoch). The
   * validator never exposes mutable Date objects in its output, so a caller
   * cannot mutate validated timestamps after the fact. Exact timestamp meaning
   * is preserved; the input contract still accepts Date values.
   */
  readonly scheduledStartEpochMs: number | null;
  readonly status: string | null;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly innings: number | null;
  readonly inningsMeasurementSource: string | null;
  readonly completedAtEpochMs: number | null;
  readonly completedAtSource: string | null;
  readonly scheduleSource: string | null;
  readonly outcomeSource: string | null;
  readonly scheduleAcquiredAtEpochMs: number | null;
  readonly outcomeAcquiredAtEpochMs: number | null;
  readonly scheduleProviderObservationTimeEpochMs: number | null;
  readonly outcomeProviderObservationTimeEpochMs: number | null;
  readonly isRelevantToIntendedTeam: boolean;
  readonly isTargetGame: boolean;
  readonly hasOutcomeObservation: boolean;
  readonly intendedTeamRunsScored: number | null;
  readonly intendedTeamRunsAllowed: number | null;
  readonly temporalClassification: MLBOperationalTemporalClassification;
  readonly preCutoffEvidenceAvailable: boolean;
  readonly historicalAvailabilityDemonstrated: false;
  readonly diagnostics: readonly MLBOperationalTeamGameDiagnostic[];
}

export interface MLBOperationalTeamGameCollectionResultV1 {
  readonly contractVersion: MLBOperationalTeamGameEvidenceContractVersion;
  readonly inputValid: boolean;
  readonly target: Readonly<{
    readonly gamePk: number | null;
    readonly homeTeamId: number | null;
    readonly awayTeamId: number | null;
    readonly intendedTeamId: number | null;
  }>;
  readonly context: Readonly<{
    readonly season: number | null;
    readonly seasonSource: MLBOperationalSeasonSource;
    readonly seasonEstablished: boolean;
    readonly scheduledStartEpochMs: number | null;
    readonly cutoffEpochMs: number | null;
    readonly acquisitionMode: MLBOperationalEvidenceMode | null;
    readonly scheduleQueryScope: string | null;
    readonly expectedGameCount: number | null;
    readonly scheduleSource: string | null;
    readonly scheduleAcquiredAtEpochMs: number | null;
  }>;
  readonly reconciliationStatus: MLBOperationalTeamGameReconciliationStatus;
  readonly internallyReconciled: boolean;
  readonly scheduleCompletenessEstablished: false;
  readonly scheduleCompletenessBasis: 'NOT_ESTABLISHED_BY_VALIDATOR';
  readonly externalScheduleCompleteness: 'NOT_ESTABLISHED';
  readonly counts: Readonly<{
    readonly scheduleEntries: number;
    readonly outcomeObservations: number;
    readonly matchedScheduleOutcomes: number;
    readonly relevantScheduleEntries: number;
    readonly priorGameEvidenceRecords: number;
    readonly targetGameRecordPresent: boolean;
  }>;
  readonly teamSideIdentity: Readonly<{
    /**
     * True only when the collection is nonempty; the target is exactly one
     * schedule record whose home/away IDs and scheduled start match the
     * declared target; at least one relevant non-target game has a uniquely
     * matched outcome; every relevant non-target game with an outcome has
     * exactly one complete home/away outcome pair matching the schedule;
     * every required relevant non-target game has such an outcome; and there
     * are no duplicate/ambiguous schedule or outcome game IDs, incomplete or
     * contradictory home/away pairs, partial or unknown outcome team IDs, or
     * required relevant games without a resolved unique outcome.
     *
     * False for empty collections, collections with no matched relevant
     * outcomes, conflicting home/away identities, duplicate or ambiguous game
     * identities, partial or missing outcome team IDs, invalid collection-level
     * target identity, or unresolved required identity observations. This flag
     * concerns internal identity verification only; it does not assert external
     * source completeness, season reconciliation, score completeness, or source
     * authenticity. An empty partial/unknown game-ID array does not by itself
     * prove true when the target or matched-outcome conditions fail.
     */
    readonly fullyVerified: boolean;
    /**
     * Game IDs whose team-side identity is not positively verified: partial
     * or unknown outcome team IDs, duplicate or ambiguous schedule/outcome
     * game IDs, incomplete or contradictory home/away pairs, or required
     * relevant games without a resolved unique outcome.
     */
    readonly partialOrUnknownOutcomeTeamIdGameIds: readonly number[];
  }>;
  readonly missingRequiredOutcomeGameIds: readonly number[];
  readonly incompleteOutcomeGameIds: readonly number[];
  readonly conflictingGameIds: readonly number[];
  readonly unexpectedOutcomeGameIds: readonly number[];
  readonly missingSourceSeasonGameIds: readonly number[];
  readonly records: readonly MLBOperationalTeamGameEvidenceRecordV1[];
  readonly targetGameRecord: MLBOperationalTeamGameEvidenceRecordV1 | null;
  readonly priorGameEvidenceRecords: readonly MLBOperationalTeamGameEvidenceRecordV1[];
  readonly temporalEvidence: Readonly<{
    readonly acquisitionMode: MLBOperationalEvidenceMode | null;
    readonly historicalAvailabilityDemonstrated: false;
    readonly strictlyPreCutoffCount: number;
    readonly exactlyAtCutoffCount: number;
    readonly postCutoffCount: number;
    readonly undeterminedCount: number;
    readonly noObservationCount: number;
    readonly containsPostCutoffAcquisitions: boolean;
  }>;
  readonly unresolvedSourceEvidence: readonly string[];
  readonly diagnostics: readonly MLBOperationalTeamGameDiagnostic[];
  readonly featureCalculationPerformed: false;
  readonly productionReady: false;
  readonly candidate003Compatibility: 'NOT_ASSERTED';
  readonly activationStatus: 'NOT_ACTIVATED';
  readonly gameTypePolicyStatus: 'UNRESOLVED';
}

type ScoreResolution =
  | Readonly<{ readonly state: 'missing' }>
  | Readonly<{ readonly state: 'invalid' }>
  | Readonly<{ readonly state: 'valid'; readonly value: number }>;

type PositiveIntegerResolution =
  | Readonly<{ readonly state: 'missing' }>
  | Readonly<{ readonly state: 'invalid' }>
  | Readonly<{ readonly state: 'valid'; readonly value: number }>;

type TimestampResolution =
  | Readonly<{ readonly state: 'missing' }>
  | Readonly<{ readonly state: 'invalid' }>
  | Readonly<{ readonly state: 'valid'; readonly value: Date }>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function readPositiveSafeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function readNonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function readDate(value: unknown): Date | null {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value : null;
}

function readStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function resolveScore(value: unknown): ScoreResolution {
  if (value === null || value === undefined) {
    return { state: 'missing' };
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    return { state: 'invalid' };
  }
  return { state: 'valid', value: value === 0 ? 0 : value };
}

function resolvePositiveInteger(value: unknown): PositiveIntegerResolution {
  if (value === null || value === undefined) {
    return { state: 'missing' };
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value <= 0
  ) {
    return { state: 'invalid' };
  }
  return { state: 'valid', value };
}

function resolveTimestamp(value: unknown): TimestampResolution {
  if (value === null || value === undefined) {
    return { state: 'missing' };
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return { state: 'valid', value };
  }
  return { state: 'invalid' };
}

function diagnostic(
  code: MLBOperationalTeamGameDiagnosticCode,
  severity: MLBOperationalDiagnosticSeverity,
  scope: MLBOperationalDiagnosticScope,
  gamePk: number | null,
  message: string,
): MLBOperationalTeamGameDiagnostic {
  return Object.freeze({ code, severity, scope, gamePk, message });
}

function freezeDiagnostics(
  diagnostics: readonly MLBOperationalTeamGameDiagnostic[],
): readonly MLBOperationalTeamGameDiagnostic[] {
  for (const item of diagnostics) {
    Object.freeze(item);
  }
  return Object.freeze(diagnostics);
}

function uniqueSortedNumbers(values: readonly number[]): readonly number[] {
  return Array.from(new Set(values)).sort((left, right) => left - right);
}

function sortDiagnostics(
  diagnostics: readonly MLBOperationalTeamGameDiagnostic[],
): readonly MLBOperationalTeamGameDiagnostic[] {
  const seen = new Set<string>();
  const deduplicated = diagnostics.filter((item) => {
    const key = [item.code, item.severity, item.scope, item.gamePk, item.message].join('\u0000');
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return freezeDiagnostics(
    deduplicated.sort((left, right) => {
      const leftPk = left.gamePk === null ? Number.MAX_SAFE_INTEGER : left.gamePk;
      const rightPk = right.gamePk === null ? Number.MAX_SAFE_INTEGER : right.gamePk;
      if (leftPk !== rightPk) {
        return leftPk - rightPk;
      }
      if (left.code !== right.code) {
        return left.code < right.code ? -1 : 1;
      }
      if (left.message !== right.message) {
        return left.message < right.message ? -1 : 1;
      }
      return left.scope < right.scope ? -1 : 1;
    }),
  );
}

function hasError(diagnostics: readonly MLBOperationalTeamGameDiagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'ERROR');
}

function hasCode(
  diagnostics: readonly MLBOperationalTeamGameDiagnostic[],
  code: MLBOperationalTeamGameDiagnosticCode,
): boolean {
  return diagnostics.some((diagnostic) => diagnostic.code === code);
}

interface WorkingScheduleEntry {
  readonly index: number;
  readonly gamePk: number;
  readonly homeTeamId: number | null;
  readonly awayTeamId: number | null;
  readonly sourceSeason: number | null;
  readonly sourceSeasonStatus: MLBOperationalSourceSeasonStatus;
  readonly rawGameType: string | null;
  readonly officialDate: string | null;
  readonly scheduledStart: Date | null;
  readonly status: string | null;
  readonly scheduleSource: string | null;
  readonly acquiredAt: Date | null;
  readonly providerObservationTime: Date | null;
  readonly providerSequence: number | null;
  readonly doubleHeader: string | null;
  readonly gameNumber: number | null;
  readonly rescheduledFromGamePk: number | null;
  diagnostics: MLBOperationalTeamGameDiagnostic[];
  hasStructuralError: boolean;
}

interface WorkingOutcomeEntry {
  readonly index: number;
  readonly gamePk: number;
  readonly homeTeamId: number | null;
  readonly awayTeamId: number | null;
  readonly sourceSeason: number | null;
  readonly sourceSeasonStatus: MLBOperationalSourceSeasonStatus;
  readonly status: string | null;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly hasInvalidHomeScore: boolean;
  readonly hasInvalidAwayScore: boolean;
  readonly innings: number | null;
  readonly hasInvalidInnings: boolean;
  readonly inningsMeasurementSource: string | null;
  readonly completedAt: Date | null;
  readonly completedAtSource: string | null;
  readonly outcomeSource: string | null;
  readonly acquiredAt: Date | null;
  readonly providerObservationTime: Date | null;
  readonly teamScoreLabels: readonly MLBOperationalTeamGameTeamScoreLabelV1[];
  diagnostics: MLBOperationalTeamGameDiagnostic[];
  hasStructuralError: boolean;
}

function normalizeScheduleEntry(
  entry: Record<string, unknown>,
  index: number,
  collectionSeason: number,
): WorkingScheduleEntry {
  const diagnostics: MLBOperationalTeamGameDiagnostic[] = [];
  let hasStructuralError = false;

  const gamePk = readPositiveSafeInteger(entry.gamePk);
  if (gamePk === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_GAME_PK',
        'ERROR',
        'RECORD',
        null,
        'schedule entry gamePk must be a positive safe integer.',
      ),
    );
  }

  const homeTeamId = readPositiveSafeInteger(entry.homeTeamId);
  const awayTeamId = readPositiveSafeInteger(entry.awayTeamId);
  if (homeTeamId === null || awayTeamId === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_TEAM_ID',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry homeTeamId and awayTeamId must be positive safe integers.',
      ),
    );
  } else if (homeTeamId === awayTeamId) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'EQUAL_HOME_AWAY_TEAM_IDS',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry homeTeamId and awayTeamId must be distinct.',
      ),
    );
  }

  let sourceSeason: number | null = null;
  let sourceSeasonStatus: MLBOperationalSourceSeasonStatus = 'MISSING';
  if (entry.sourceSeason === null || entry.sourceSeason === undefined) {
    sourceSeasonStatus = 'MISSING';
    diagnostics.push(
      diagnostic(
        'MISSING_SOURCE_SEASON',
        'WARNING',
        'RECORD',
        gamePk,
        'schedule entry sourceSeason is missing; season uncertainty is preserved.',
      ),
    );
  } else {
    const parsedSeason = readPositiveSafeInteger(entry.sourceSeason);
    if (parsedSeason === null) {
      hasStructuralError = true;
      diagnostics.push(
        diagnostic(
          'INVALID_SCHEDULE_SEASON',
          'ERROR',
          'RECORD',
          gamePk,
          'schedule entry sourceSeason must be a positive safe integer when supplied.',
        ),
      );
    } else if (parsedSeason !== collectionSeason) {
      sourceSeason = parsedSeason;
      sourceSeasonStatus = 'CONFLICTING';
      hasStructuralError = true;
      diagnostics.push(
        diagnostic(
          'CONFLICTING_SOURCE_SEASON',
          'ERROR',
          'RECORD',
          gamePk,
          `schedule entry sourceSeason ${parsedSeason} conflicts with the collection season ${collectionSeason}.`,
        ),
      );
    } else {
      sourceSeason = parsedSeason;
      sourceSeasonStatus = 'ESTABLISHED';
    }
  }

  const rawGameType = readStringOrNull(entry.rawGameType);
  if (entry.rawGameType !== null && entry.rawGameType !== undefined && rawGameType === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_GAME_TYPE',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry rawGameType must be a string or null.',
      ),
    );
  }
  if (rawGameType !== null && rawGameType.trim().length === 0) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_GAME_TYPE',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry rawGameType must be a non-empty string or null.',
      ),
    );
  }

  const officialDate = readStringOrNull(entry.officialDate);
  if (entry.officialDate !== null && entry.officialDate !== undefined && officialDate === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OFFICIAL_DATE',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry officialDate must be a string or null.',
      ),
    );
  }

  const scheduledStartResolution = resolveTimestamp(entry.scheduledStart);
  if (scheduledStartResolution.state === 'invalid') {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_TIMESTAMP',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry scheduledStart must be a valid Date or null.',
      ),
    );
  }

  const status = readStringOrNull(entry.status);
  if (entry.status !== null && entry.status !== undefined && status === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_STATUS',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry status must be a string or null.',
      ),
    );
  }

  const scheduleSource = readStringOrNull(entry.scheduleSource);
  if (entry.scheduleSource !== null && entry.scheduleSource !== undefined && scheduleSource === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_SOURCE',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry scheduleSource must be a string or null.',
      ),
    );
  } else if (scheduleSource === null) {
    diagnostics.push(
      diagnostic(
        'MISSING_SCHEDULE_SOURCE',
        'WARNING',
        'RECORD',
        gamePk,
        'schedule entry scheduleSource is missing; source provenance is not asserted.',
      ),
    );
  }

  const acquiredAtResolution = resolveTimestamp(entry.acquiredAt);
  if (acquiredAtResolution.state === 'invalid') {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_ACQUISITION_TIMESTAMP',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry acquiredAt must be a valid Date or null.',
      ),
    );
  } else if (acquiredAtResolution.state === 'missing') {
    diagnostics.push(
      diagnostic(
        'MISSING_ACQUISITION_TIMESTAMP',
        'WARNING',
        'RECORD',
        gamePk,
        'schedule entry acquiredAt is missing; acquisition provenance is not asserted.',
      ),
    );
  }

  const providerObservationTimeResolution = resolveTimestamp(entry.providerObservationTime);
  if (providerObservationTimeResolution.state === 'invalid') {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_PROVIDER_OBSERVATION_TIME',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry providerObservationTime must be a valid Date or null.',
      ),
    );
  }

  const providerSequence = readNonNegativeInteger(entry.providerSequence);
  if (
    entry.providerSequence !== null &&
    entry.providerSequence !== undefined &&
    providerSequence === null
  ) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_PROVIDER_SEQUENCE',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry providerSequence must be a non-negative safe integer or null.',
      ),
    );
  }

  const doubleHeader = readStringOrNull(entry.doubleHeader);
  if (
    entry.doubleHeader !== null &&
    entry.doubleHeader !== undefined &&
    doubleHeader === null
  ) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_DOUBLE_HEADER',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry doubleHeader must be a string or null.',
      ),
    );
  }

  const gameNumber = readPositiveSafeInteger(entry.gameNumber);
  if (
    entry.gameNumber !== null &&
    entry.gameNumber !== undefined &&
    gameNumber === null
  ) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_GAME_NUMBER',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry gameNumber must be a positive safe integer or null.',
      ),
    );
  }

  const rescheduledFromGamePk = readPositiveSafeInteger(
    entry.rescheduledFromGamePk,
  );
  if (
    entry.rescheduledFromGamePk !== null &&
    entry.rescheduledFromGamePk !== undefined &&
    rescheduledFromGamePk === null
  ) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_RESCHEDULED_FROM_GAME_PK',
        'ERROR',
        'RECORD',
        gamePk,
        'schedule entry rescheduledFromGamePk must be a positive safe integer or null.',
      ),
    );
  }

  return {
    index,
    gamePk: gamePk === null ? 0 : gamePk,
    homeTeamId,
    awayTeamId,
    sourceSeason,
    sourceSeasonStatus,
    rawGameType,
    officialDate,
    scheduledStart:
      scheduledStartResolution.state === 'valid' ? scheduledStartResolution.value : null,
    status,
    scheduleSource,
    acquiredAt: acquiredAtResolution.state === 'valid' ? acquiredAtResolution.value : null,
    providerObservationTime:
      providerObservationTimeResolution.state === 'valid'
        ? providerObservationTimeResolution.value
        : null,
    providerSequence,
    doubleHeader,
    gameNumber,
    rescheduledFromGamePk,
    diagnostics,
    hasStructuralError,
  };
}

function normalizeOutcomeEntry(
  entry: Record<string, unknown>,
  index: number,
  collectionSeason: number,
): WorkingOutcomeEntry {
  const diagnostics: MLBOperationalTeamGameDiagnostic[] = [];
  let hasStructuralError = false;

  const gamePk = readPositiveSafeInteger(entry.gamePk);
  if (gamePk === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_GAME_PK',
        'ERROR',
        'RECORD',
        null,
        'outcome observation gamePk must be a positive safe integer.',
      ),
    );
  }

  const homeTeamId = readPositiveSafeInteger(entry.homeTeamId);
  const awayTeamId = readPositiveSafeInteger(entry.awayTeamId);
  if (entry.homeTeamId !== null && entry.homeTeamId !== undefined && homeTeamId === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_TEAM_ID',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome observation homeTeamId must be a positive safe integer or null.',
      ),
    );
  }
  if (entry.awayTeamId !== null && entry.awayTeamId !== undefined && awayTeamId === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_TEAM_ID',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome observation awayTeamId must be a positive safe integer or null.',
      ),
    );
  }
  if (homeTeamId !== null && awayTeamId !== null && homeTeamId === awayTeamId) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'EQUAL_HOME_AWAY_TEAM_IDS_IN_OUTCOME',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome observation homeTeamId and awayTeamId must be distinct when both are supplied.',
      ),
    );
  }

  let sourceSeason: number | null = null;
  let sourceSeasonStatus: MLBOperationalSourceSeasonStatus = 'MISSING';
  if (entry.sourceSeason === null || entry.sourceSeason === undefined) {
    sourceSeasonStatus = 'MISSING';
    diagnostics.push(
      diagnostic(
        'MISSING_SOURCE_SEASON',
        'WARNING',
        'RECORD',
        gamePk,
        'outcome observation sourceSeason is missing; season uncertainty is preserved.',
      ),
    );
  } else {
    const parsedSeason = readPositiveSafeInteger(entry.sourceSeason);
    if (parsedSeason === null) {
      hasStructuralError = true;
      diagnostics.push(
        diagnostic(
          'INVALID_OUTCOME_SEASON',
          'ERROR',
          'RECORD',
          gamePk,
          'outcome observation sourceSeason must be a positive safe integer when supplied.',
        ),
      );
    } else if (parsedSeason !== collectionSeason) {
      sourceSeason = parsedSeason;
      sourceSeasonStatus = 'CONFLICTING';
      hasStructuralError = true;
      diagnostics.push(
        diagnostic(
          'CONFLICTING_SOURCE_SEASON',
          'ERROR',
          'RECORD',
          gamePk,
          `outcome observation sourceSeason ${parsedSeason} conflicts with the collection season ${collectionSeason}.`,
        ),
      );
    } else {
      sourceSeason = parsedSeason;
      sourceSeasonStatus = 'ESTABLISHED';
    }
  }

  const status = readStringOrNull(entry.status);
  if (entry.status !== null && entry.status !== undefined && status === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_STATUS',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome observation status must be a string or null.',
      ),
    );
  }

  const homeScoreResolution = resolveScore(entry.homeScore);
  const awayScoreResolution = resolveScore(entry.awayScore);
  const hasInvalidHomeScore = homeScoreResolution.state === 'invalid';
  const hasInvalidAwayScore = awayScoreResolution.state === 'invalid';
  if (hasInvalidHomeScore || hasInvalidAwayScore) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_SCORE',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome scores must be finite nonnegative integers when supplied; missing stays missing.',
      ),
    );
  }

  const inningsResolution = resolvePositiveInteger(entry.innings);
  const hasInvalidInnings = inningsResolution.state === 'invalid';
  if (hasInvalidInnings) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_INNINGS',
        'ERROR',
        'RECORD',
        gamePk,
        'innings must be a positive integer when supplied; missing stays missing.',
      ),
    );
  } else if (inningsResolution.state === 'missing') {
    diagnostics.push(
      diagnostic(
        'MISSING_INNINGS_PRESERVED',
        'INFO',
        'RECORD',
        gamePk,
        'innings is missing and remains missing; no innings value is invented.',
      ),
    );
  }

  const inningsMeasurementSource = readStringOrNull(entry.inningsMeasurementSource);
  if (
    entry.inningsMeasurementSource !== null &&
    entry.inningsMeasurementSource !== undefined &&
    inningsMeasurementSource === null
  ) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_INNINGS',
        'ERROR',
        'RECORD',
        gamePk,
        'inningsMeasurementSource must be a string or null.',
      ),
    );
  }

  const completedAtResolution = resolveTimestamp(entry.completedAt);
  if (completedAtResolution.state === 'invalid') {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_COMPLETION_TIMESTAMP',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome completedAt must be a valid Date or null.',
      ),
    );
  }

  const completedAtSource = readStringOrNull(entry.completedAtSource);
  if (
    entry.completedAtSource !== null &&
    entry.completedAtSource !== undefined &&
    completedAtSource === null
  ) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_COMPLETION_TIMESTAMP',
        'ERROR',
        'RECORD',
        gamePk,
        'completedAtSource must be a string or null.',
      ),
    );
  }

  const outcomeSource = readStringOrNull(entry.outcomeSource);
  if (entry.outcomeSource !== null && entry.outcomeSource !== undefined && outcomeSource === null) {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_SOURCE',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome outcomeSource must be a string or null.',
      ),
    );
  } else if (outcomeSource === null) {
    diagnostics.push(
      diagnostic(
        'MISSING_OUTCOME_SOURCE',
        'WARNING',
        'RECORD',
        gamePk,
        'outcome outcomeSource is missing; source provenance is not asserted.',
      ),
    );
  }

  const acquiredAtResolution = resolveTimestamp(entry.acquiredAt);
  if (acquiredAtResolution.state === 'invalid') {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_ACQUISITION_TIMESTAMP',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome acquiredAt must be a valid Date or null.',
      ),
    );
  } else if (acquiredAtResolution.state === 'missing') {
    diagnostics.push(
      diagnostic(
        'MISSING_ACQUISITION_TIMESTAMP',
        'WARNING',
        'RECORD',
        gamePk,
        'outcome acquiredAt is missing; acquisition provenance is not asserted.',
      ),
    );
  }

  const providerObservationTimeResolution = resolveTimestamp(entry.providerObservationTime);
  if (providerObservationTimeResolution.state === 'invalid') {
    hasStructuralError = true;
    diagnostics.push(
      diagnostic(
        'INVALID_PROVIDER_OBSERVATION_TIME',
        'ERROR',
        'RECORD',
        gamePk,
        'outcome providerObservationTime must be a valid Date or null.',
      ),
    );
  }

  const teamScoreLabels: MLBOperationalTeamGameTeamScoreLabelV1[] = [];
  if (entry.teamScoresByTeamId !== null && entry.teamScoresByTeamId !== undefined) {
    if (!Array.isArray(entry.teamScoresByTeamId)) {
      diagnostics.push(
        diagnostic(
          'INVALID_TEAM_SCORE_LABELS_IGNORED',
          'WARNING',
          'RECORD',
          gamePk,
          'teamScoresByTeamId must be an array or null; non-authoritative labels were ignored.',
        ),
      );
    } else {
      const labels: unknown[] = entry.teamScoresByTeamId;
      for (const label of labels) {
        if (!isPlainObject(label)) {
          diagnostics.push(
            diagnostic(
              'INVALID_TEAM_SCORE_LABELS_IGNORED',
              'WARNING',
              'RECORD',
              gamePk,
              'A team score label was malformed and was ignored; authoritative scores govern.',
            ),
          );
          continue;
        }
        const labelTeamId = readPositiveSafeInteger(label.teamId);
        const labelRuns = readNonNegativeInteger(label.runs);
        if (labelTeamId === null || labelRuns === null) {
          diagnostics.push(
            diagnostic(
              'INVALID_TEAM_SCORE_LABELS_IGNORED',
              'WARNING',
              'RECORD',
              gamePk,
              'A team score label was malformed and was ignored; authoritative scores govern.',
            ),
          );
          continue;
        }
        teamScoreLabels.push({ teamId: labelTeamId, runs: labelRuns });
      }
    }
  }

  return {
    index,
    gamePk: gamePk === null ? 0 : gamePk,
    homeTeamId,
    awayTeamId,
    sourceSeason,
    sourceSeasonStatus,
    status,
    homeScore: homeScoreResolution.state === 'valid' ? homeScoreResolution.value : null,
    awayScore: awayScoreResolution.state === 'valid' ? awayScoreResolution.value : null,
    hasInvalidHomeScore,
    hasInvalidAwayScore,
    innings: inningsResolution.state === 'valid' ? inningsResolution.value : null,
    hasInvalidInnings,
    inningsMeasurementSource,
    completedAt:
      completedAtResolution.state === 'valid' ? completedAtResolution.value : null,
    completedAtSource,
    outcomeSource,
    acquiredAt: acquiredAtResolution.state === 'valid' ? acquiredAtResolution.value : null,
    providerObservationTime:
      providerObservationTimeResolution.state === 'valid'
        ? providerObservationTimeResolution.value
        : null,
    teamScoreLabels,
    diagnostics,
    hasStructuralError,
  };
}

function buildRejectedResult(
  diagnostics: readonly MLBOperationalTeamGameDiagnostic[],
): MLBOperationalTeamGameCollectionResultV1 {
  return Object.freeze({
    contractVersion: MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
    inputValid: false,
    target: Object.freeze({
      gamePk: null,
      homeTeamId: null,
      awayTeamId: null,
      intendedTeamId: null,
    }),
    context: Object.freeze({
      season: null,
      seasonSource: 'UNKNOWN' as const,
      seasonEstablished: false,
      scheduledStartEpochMs: null,
      cutoffEpochMs: null,
      acquisitionMode: null,
      scheduleQueryScope: null,
      expectedGameCount: null,
      scheduleSource: null,
      scheduleAcquiredAtEpochMs: null,
    }),
    reconciliationStatus: 'INVALID_OR_CONFLICTING',
    internallyReconciled: false,
    scheduleCompletenessEstablished: false,
    scheduleCompletenessBasis: 'NOT_ESTABLISHED_BY_VALIDATOR',
    externalScheduleCompleteness: 'NOT_ESTABLISHED',
    counts: Object.freeze({
      scheduleEntries: 0,
      outcomeObservations: 0,
      matchedScheduleOutcomes: 0,
      relevantScheduleEntries: 0,
      priorGameEvidenceRecords: 0,
      targetGameRecordPresent: false,
    }),
    teamSideIdentity: Object.freeze({
      fullyVerified: false,
      partialOrUnknownOutcomeTeamIdGameIds: Object.freeze([]),
    }),
    missingRequiredOutcomeGameIds: Object.freeze([]),
    incompleteOutcomeGameIds: Object.freeze([]),
    conflictingGameIds: Object.freeze([]),
    unexpectedOutcomeGameIds: Object.freeze([]),
    missingSourceSeasonGameIds: Object.freeze([]),
    records: Object.freeze([]),
    targetGameRecord: null,
    priorGameEvidenceRecords: Object.freeze([]),
    temporalEvidence: Object.freeze({
      acquisitionMode: null,
      historicalAvailabilityDemonstrated: false as const,
      strictlyPreCutoffCount: 0,
      exactlyAtCutoffCount: 0,
      postCutoffCount: 0,
      undeterminedCount: 0,
      noObservationCount: 0,
      containsPostCutoffAcquisitions: false,
    }),
    unresolvedSourceEvidence: Object.freeze([]),
    diagnostics: freezeDiagnostics(diagnostics.slice()),
    featureCalculationPerformed: false,
    productionReady: false,
    candidate003Compatibility: 'NOT_ASSERTED' as const,
    activationStatus: 'NOT_ACTIVATED' as const,
    gameTypePolicyStatus: 'UNRESOLVED' as const,
  });
}

function isSeasonSource(value: unknown): value is MLBOperationalSeasonSource {
  return (
    value === 'COLLECTION_INPUT' ||
    value === 'SCHEDULE_RECORD' ||
    value === 'OUTCOME_RECORD' ||
    value === 'PROVIDER_METADATA' ||
    value === 'UNKNOWN'
  );
}

function isEvidenceMode(value: unknown): value is MLBOperationalEvidenceMode {
  return value === 'GENUINE_PROSPECTIVE' || value === 'HISTORICAL_RECONSTRUCTION';
}

function requiresOutcome(entry: WorkingScheduleEntry, cutoff: Date): boolean {
  if (entry.scheduledStart !== null) {
    return entry.scheduledStart.getTime() <= cutoff.getTime();
  }
  if (entry.status === 'FINAL') {
    return true;
  }
  if (entry.status === null) {
    return true;
  }
  return entry.status !== 'UPCOMING';
}

function requiresOutcomeForRecord(
  record: MLBOperationalTeamGameEvidenceRecordV1,
  cutoff: Date,
): boolean {
  if (record.scheduledStartEpochMs !== null) {
    return record.scheduledStartEpochMs <= cutoff.getTime();
  }
  if (record.status === 'FINAL') {
    return true;
  }
  if (record.status === null) {
    return true;
  }
  return record.status !== 'UPCOMING';
}

interface PriorEvidenceExclusion {
  readonly gamePk: number;
  readonly reasonCodes: readonly MLBOperationalTeamGameDiagnosticCode[];
}

function priorEvidenceBlockers(
  record: MLBOperationalTeamGameEvidenceRecordV1,
): readonly MLBOperationalTeamGameDiagnosticCode[] {
  const reasonCodes = new Set<MLBOperationalTeamGameDiagnosticCode>();
  for (const diagnostic of record.diagnostics) {
    if (diagnostic.severity === 'ERROR') {
      reasonCodes.add(diagnostic.code);
    }
    if (
      diagnostic.code === 'OUTCOME_TEAM_IDS_PARTIAL' ||
      diagnostic.code === 'OUTCOME_TEAM_IDS_UNKNOWN' ||
      diagnostic.code === 'MISSING_FINAL_COMPLETION'
    ) {
      reasonCodes.add(diagnostic.code);
    }
  }
  return Array.from(reasonCodes);
}

interface TemporalClassificationResult {
  readonly classification: MLBOperationalTemporalClassification;
  readonly preCutoffEvidenceAvailable: boolean;
  readonly errors: readonly MLBOperationalTeamGameDiagnosticCode[];
  readonly warnings: readonly MLBOperationalTeamGameDiagnosticCode[];
  readonly containsPostCutoffAcquisition: boolean;
}

function temporalMessage(code: MLBOperationalTeamGameDiagnosticCode): string {
  switch (code) {
    case 'COMPLETION_BEFORE_SCHEDULED_START':
      return 'Completion precedes scheduled start.';
    case 'ACQUISITION_BEFORE_COMPLETION':
      return 'Acquisition precedes completion.';
    case 'PROVIDER_OBSERVATION_AFTER_ACQUISITION':
      return 'Provider observation time follows acquisition time.';
    case 'PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF':
      return 'Prospective acquisition occurred after the cutoff and is not pre-cutoff evidence.';
    case 'SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY':
      return 'Schedule acquisition occurred after the cutoff and is not pre-cutoff availability.';
    case 'MISSING_ACQUISITION_TIMESTAMP':
      return 'An original acquisition timestamp is required for this temporal claim.';
    case 'HISTORICAL_RECONSTRUCTION_ACQUIRED_AFTER_CUTOFF':
      return 'Reconstruction preserved an acquisition timestamp later than the cutoff; this is not demonstrated historical availability.';
    case 'SUSPENDED_GAME_UNCERTAIN_COMPLETION':
      return 'Suspended game completion is uncertain and is not derived from scheduled start.';
    default:
      return 'Temporal evidence validation failed.';
  }
}

function classifyTemporalEvidence(
  mode: MLBOperationalEvidenceMode,
  entry: WorkingScheduleEntry,
  outcome: WorkingOutcomeEntry | null,
  cutoff: Date,
): TemporalClassificationResult {
  const completedAt = outcome === null ? null : outcome.completedAt;
  const outcomeAcquiredAt = outcome === null ? null : outcome.acquiredAt;
  const scheduleAcquiredAt = entry.acquiredAt;
  const providerObservationTime =
    outcome === null ? null : outcome.providerObservationTime;

  const errors: MLBOperationalTeamGameDiagnosticCode[] = [];
  const warnings: MLBOperationalTeamGameDiagnosticCode[] = [];

  if (
    completedAt !== null &&
    entry.scheduledStart !== null &&
    completedAt.getTime() < entry.scheduledStart.getTime()
  ) {
    errors.push('COMPLETION_BEFORE_SCHEDULED_START');
  }
  if (
    outcomeAcquiredAt !== null &&
    completedAt !== null &&
    outcomeAcquiredAt.getTime() < completedAt.getTime()
  ) {
    errors.push('ACQUISITION_BEFORE_COMPLETION');
  }
  if (
    providerObservationTime !== null &&
    outcomeAcquiredAt !== null &&
    providerObservationTime.getTime() > outcomeAcquiredAt.getTime()
  ) {
    errors.push('PROVIDER_OBSERVATION_AFTER_ACQUISITION');
  }
  if (
    entry.providerObservationTime !== null &&
    scheduleAcquiredAt !== null &&
    entry.providerObservationTime.getTime() > scheduleAcquiredAt.getTime()
  ) {
    errors.push('PROVIDER_OBSERVATION_AFTER_ACQUISITION');
  }

  const containsPostCutoffAcquisition =
    (outcomeAcquiredAt !== null && outcomeAcquiredAt.getTime() > cutoff.getTime()) ||
    (scheduleAcquiredAt !== null && scheduleAcquiredAt.getTime() > cutoff.getTime());

  if (errors.length > 0) {
    return {
      classification: 'UNDETERMINED',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  if (mode === 'HISTORICAL_RECONSTRUCTION') {
    if (outcome === null) {
      return {
        classification: 'RECONSTRUCTION_NO_OBSERVATION',
        preCutoffEvidenceAvailable: false,
        errors,
        warnings,
        containsPostCutoffAcquisition,
      };
    }
    if (completedAt === null) {
      return {
        classification: 'RECONSTRUCTION_COMPLETION_UNDETERMINED',
        preCutoffEvidenceAvailable: false,
        errors,
        warnings,
        containsPostCutoffAcquisition,
      };
    }
    if (outcomeAcquiredAt !== null && outcomeAcquiredAt.getTime() > cutoff.getTime()) {
      warnings.push('HISTORICAL_RECONSTRUCTION_ACQUIRED_AFTER_CUTOFF');
    }
    if (scheduleAcquiredAt !== null && scheduleAcquiredAt.getTime() > cutoff.getTime()) {
      warnings.push('SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY');
    }
    const completedAtTime = completedAt.getTime();
    const cutoffTime = cutoff.getTime();
    const classification: MLBOperationalTemporalClassification =
      completedAtTime < cutoffTime
        ? 'RECONSTRUCTION_COMPLETION_BEFORE_CUTOFF'
        : completedAtTime === cutoffTime
          ? 'RECONSTRUCTION_COMPLETION_AT_CUTOFF'
          : 'RECONSTRUCTION_COMPLETION_AFTER_CUTOFF';
    return {
      classification,
      // Reconstruction is never labeled demonstrated historical availability.
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  // GENUINE_PROSPECTIVE
  if (entry.acquiredAt === null) {
    errors.push('MISSING_ACQUISITION_TIMESTAMP');
  }
  if (outcome === null) {
    return {
      classification: 'NO_OBSERVATION',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }
  if (completedAt === null) {
    if (outcomeAcquiredAt === null) {
      errors.push('MISSING_ACQUISITION_TIMESTAMP');
    }
    return {
      classification: 'UNDETERMINED',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  const completedAtTime = completedAt.getTime();
  const cutoffTime = cutoff.getTime();

  if (outcomeAcquiredAt === null) {
    if (completedAtTime <= cutoffTime) {
      errors.push('MISSING_ACQUISITION_TIMESTAMP');
      return {
        classification: 'UNDETERMINED',
        preCutoffEvidenceAvailable: false,
        errors,
        warnings,
        containsPostCutoffAcquisition,
      };
    }
    warnings.push('MISSING_ACQUISITION_TIMESTAMP');
    return {
      classification: 'POST_CUTOFF',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  if (outcomeAcquiredAt.getTime() > cutoffTime) {
    if (completedAtTime <= cutoffTime) {
      warnings.push('PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF');
    }
    return {
      classification: 'POST_CUTOFF',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition: true,
    };
  }

  if (entry.acquiredAt === null) {
    errors.push('MISSING_ACQUISITION_TIMESTAMP');
    return {
      classification: 'UNDETERMINED',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  if (entry.acquiredAt.getTime() > cutoffTime) {
    warnings.push('SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY');
    if (completedAtTime <= cutoffTime) {
      return {
        classification: 'UNDETERMINED',
        preCutoffEvidenceAvailable: false,
        errors,
        warnings,
        containsPostCutoffAcquisition: true,
      };
    }
    return {
      classification: 'POST_CUTOFF',
      preCutoffEvidenceAvailable: false,
      errors,
      warnings,
      containsPostCutoffAcquisition: true,
    };
  }

  if (completedAtTime < cutoffTime) {
    return {
      classification: 'STRICTLY_PRE_CUTOFF',
      preCutoffEvidenceAvailable: true,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  if (completedAtTime === cutoffTime) {
    return {
      classification: 'EXACTLY_AT_CUTOFF',
      preCutoffEvidenceAvailable: true,
      errors,
      warnings,
      containsPostCutoffAcquisition,
    };
  }

  return {
    classification: 'POST_CUTOFF',
    preCutoffEvidenceAvailable: false,
    errors,
    warnings,
    containsPostCutoffAcquisition,
  };
}

const SCHEDULED_STATUSES: ReadonlySet<string> = new Set([
  'UPCOMING',
  'PRE_GAME',
  'POSTPONED',
]);

const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  'LIVE',
  'SUSPENDED',
  'RESUMED',
  'IN_PROGRESS',
]);

function toEpochMs(value: Date | null): number | null {
  return value === null ? null : value.getTime();
}

type OutcomeStructureAssessment = Readonly<{
  readonly blockingCodes: readonly MLBOperationalTeamGameDiagnosticCode[];
  readonly incomplete: boolean;
  readonly blocksPriorEvidence: boolean;
}>;

/**
 * A final outcome is only structurally complete when it has both a completion
 * timestamp and both scores. Any other status that nevertheless carries a
 * completion timestamp or scores is treated as contradictory rather than
 * silently normalized into a completed result.
 */
function assessOutcomeStructure(
  outcome: WorkingOutcomeEntry,
): OutcomeStructureAssessment {
  if (outcome.status === 'FINAL') {
    const incomplete = outcome.completedAt === null
      || outcome.homeScore === null
      || outcome.awayScore === null;
    const blockingCodes: MLBOperationalTeamGameDiagnosticCode[] = [];
    if (outcome.completedAt === null) {
      blockingCodes.push('MISSING_FINAL_COMPLETION');
    }
    return {
      blockingCodes,
      incomplete,
      blocksPriorEvidence: incomplete,
    };
  }
  if (
    outcome.completedAt !== null
    || outcome.homeScore !== null
    || outcome.awayScore !== null
  ) {
    return {
      blockingCodes: ['NON_FINAL_STATUS_WITH_COMPLETION'],
      incomplete: false,
      blocksPriorEvidence: true,
    };
  }
  return { blockingCodes: [], incomplete: false, blocksPriorEvidence: false };
}

function scheduleOutcomeStatusConflict(
  scheduleStatus: string | null,
  outcomeStatus: string | null,
): boolean {
  if (scheduleStatus === null || outcomeStatus === null) {
    return false;
  }
  const scheduleFinal = scheduleStatus === 'FINAL';
  const outcomeFinal = outcomeStatus === 'FINAL';
  if (scheduleFinal || outcomeFinal) {
    return scheduleFinal !== outcomeFinal;
  }
  const scheduleScheduled = SCHEDULED_STATUSES.has(scheduleStatus);
  const scheduleActive = ACTIVE_STATUSES.has(scheduleStatus);
  const outcomeScheduled = SCHEDULED_STATUSES.has(outcomeStatus);
  const outcomeActive = ACTIVE_STATUSES.has(outcomeStatus);
  return (scheduleScheduled && outcomeActive) || (scheduleActive && outcomeScheduled);
}

function buildRecord(
  entry: WorkingScheduleEntry,
  outcome: WorkingOutcomeEntry | null,
  cutoff: Date,
  intendedTeamId: number,
  mode: MLBOperationalEvidenceMode,
  targetGamePk: number,
): MLBOperationalTeamGameEvidenceRecordV1 {
  const diagnostics: MLBOperationalTeamGameDiagnostic[] = entry.diagnostics.slice();
  if (outcome !== null) {
    diagnostics.push(...outcome.diagnostics);
  }

  const isRelevant =
    entry.homeTeamId !== null &&
    entry.awayTeamId !== null &&
    (entry.homeTeamId === intendedTeamId || entry.awayTeamId === intendedTeamId);

  if (!isRelevant) {
    diagnostics.push(
      diagnostic(
        'NO_RELEVANT_TEAM_ASSOCIATION',
        'INFO',
        'RECORD',
        entry.gamePk,
        'schedule entry does not involve the intended team; it is retained but is not prior-game evidence.',
      ),
    );
  }

  const isTargetGame = entry.gamePk === targetGamePk;

  let intendedTeamRunsScored: number | null = null;
  let intendedTeamRunsAllowed: number | null = null;
  if (
    outcome !== null &&
    entry.homeTeamId !== null &&
    entry.awayTeamId !== null &&
    (entry.homeTeamId === intendedTeamId || entry.awayTeamId === intendedTeamId) &&
    !outcome.hasInvalidHomeScore &&
    !outcome.hasInvalidAwayScore
  ) {
    if (entry.homeTeamId === intendedTeamId) {
      intendedTeamRunsScored = outcome.homeScore;
      intendedTeamRunsAllowed = outcome.awayScore;
    } else {
      intendedTeamRunsScored = outcome.awayScore;
      intendedTeamRunsAllowed = outcome.homeScore;
    }
  }

  if (
    outcome !== null &&
    (outcome.hasInvalidHomeScore || outcome.hasInvalidAwayScore)
  ) {
    diagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_SCORE',
        'ERROR',
        'RECORD',
        entry.gamePk,
        'An invalid score prevents authoritative score orientation for this game.',
      ),
    );
  }

  if (
    outcome !== null &&
    outcome.status === 'FINAL' &&
    (outcome.homeScore === null || outcome.awayScore === null)
  ) {
    diagnostics.push(
      diagnostic(
        'MISSING_FINAL_SCORES',
        'WARNING',
        'RECORD',
        entry.gamePk,
        'A final game has a missing authoritative score; the missing value remains missing.',
      ),
    );
  }

  if (
    outcome !== null &&
    outcome.homeScore !== null &&
    outcome.awayScore !== null &&
    outcome.homeScore === outcome.awayScore
  ) {
    diagnostics.push(
      diagnostic(
        'TIED_SCORE_PRESERVED',
        'INFO',
        'RECORD',
        entry.gamePk,
        'Tied scores are preserved; aggregation eligibility is not finalized in this phase.',
      ),
    );
  }

  if (outcome !== null && entry.status === 'SUSPENDED' && outcome.completedAt === null) {
    diagnostics.push(
      diagnostic(
        'SUSPENDED_GAME_UNCERTAIN_COMPLETION',
        'WARNING',
        'RECORD',
        entry.gamePk,
        'A suspended game has uncertain completion; completion is not derived from scheduled start.',
      ),
    );
  }

  if (outcome === null && entry.scheduledStart !== null &&
      entry.scheduledStart.getTime() > cutoff.getTime()) {
    diagnostics.push(
      diagnostic(
        'FUTURE_GAME_WITHOUT_OUTCOME',
        'INFO',
        'RECORD',
        entry.gamePk,
        'A future schedule entry has no outcome; no completed outcome is required for it.',
      ),
    );
  }

  if (outcome === null && requiresOutcome(entry, cutoff)) {
    diagnostics.push(
      diagnostic(
        'MISSING_REQUIRED_OUTCOME_OBSERVATION',
        'WARNING',
        'RECORD',
        entry.gamePk,
        'A relevant game that could have been played by the cutoff has no outcome observation.',
      ),
    );
    if (entry.status === 'SUSPENDED' || entry.status === null || entry.status === 'LIVE') {
      diagnostics.push(
        diagnostic(
          'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
          'WARNING',
          'RECORD',
          entry.gamePk,
          'Game status is uncertain and the game is not silently excluded.',
        ),
      );
    }
  }

  const temporal = classifyTemporalEvidence(mode, entry, outcome, cutoff);
  const structure = outcome === null ? null : assessOutcomeStructure(outcome);
  const statusConflict = outcome !== null
    && scheduleOutcomeStatusConflict(entry.status, outcome.status);
  const structuralBlocking: MLBOperationalTeamGameDiagnosticCode[] = [
    ...(structure === null ? [] : structure.blockingCodes),
    ...(statusConflict ? (['CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'] as const) : []),
  ];
  const blocksEvidence = (structure !== null && structure.blocksPriorEvidence)
    || statusConflict;
  const classification = blocksEvidence ? 'UNDETERMINED' : temporal.classification;
  const evidenceAvailable = blocksEvidence ? false : temporal.preCutoffEvidenceAvailable;

  for (const code of temporal.errors) {
    diagnostics.push(
      diagnostic(code, 'ERROR', 'RECORD', entry.gamePk, temporalMessage(code)),
    );
  }
  for (const code of temporal.warnings) {
    diagnostics.push(
      diagnostic(code, 'WARNING', 'RECORD', entry.gamePk, temporalMessage(code)),
    );
  }
  for (const code of structuralBlocking) {
    diagnostics.push(
      diagnostic(
        code,
        code === 'NON_FINAL_STATUS_WITH_COMPLETION'
          || code === 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'
          ? 'ERROR'
          : 'WARNING',
        'RECORD',
        entry.gamePk,
        code === 'NON_FINAL_STATUS_WITH_COMPLETION'
          ? 'A non-final or unknown outcome status carries a completion or score; it is not a validated completed result.'
          : code === 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'
            ? 'Schedule and outcome statuses contradict; the conflicting game is not validated prior-game evidence.'
            : 'A final outcome is missing its completion timestamp; completion remains unknown.',
      ),
    );
  }

  if (mode === 'HISTORICAL_RECONSTRUCTION') {
    diagnostics.push(
      diagnostic(
        'HISTORICAL_RECONSTRUCTION_NOT_DEMONSTRATED_AVAILABILITY',
        'INFO',
        'RECORD',
        entry.gamePk,
        'Completion-time reconstruction is not labeled demonstrated historical availability.',
      ),
    );
  }

  const record: MLBOperationalTeamGameEvidenceRecordV1 = {
    gamePk: entry.gamePk,
    homeTeamId: entry.homeTeamId,
    awayTeamId: entry.awayTeamId,
    sourceSeason: entry.sourceSeason,
    sourceSeasonStatus: entry.sourceSeasonStatus,
    rawGameType: entry.rawGameType,
    officialDate: entry.officialDate,
    providerSequence: entry.providerSequence,
    doubleHeader: entry.doubleHeader,
    gameNumber: entry.gameNumber,
    rescheduledFromGamePk: entry.rescheduledFromGamePk,
    scheduledStartEpochMs: toEpochMs(entry.scheduledStart),
    status: entry.status,
    homeScore: outcome === null ? null : outcome.homeScore,
    awayScore: outcome === null ? null : outcome.awayScore,
    innings: outcome === null ? null : outcome.innings,
    inningsMeasurementSource: outcome === null ? null : outcome.inningsMeasurementSource,
    completedAtEpochMs: toEpochMs(outcome === null ? null : outcome.completedAt),
    completedAtSource: outcome === null ? null : outcome.completedAtSource,
    scheduleSource: entry.scheduleSource,
    outcomeSource: outcome === null ? null : outcome.outcomeSource,
    scheduleAcquiredAtEpochMs: toEpochMs(entry.acquiredAt),
    outcomeAcquiredAtEpochMs: toEpochMs(outcome === null ? null : outcome.acquiredAt),
    scheduleProviderObservationTimeEpochMs: toEpochMs(entry.providerObservationTime),
    outcomeProviderObservationTimeEpochMs: toEpochMs(
      outcome === null ? null : outcome.providerObservationTime,
    ),
    isRelevantToIntendedTeam: isRelevant,
    isTargetGame,
    hasOutcomeObservation: outcome !== null,
    intendedTeamRunsScored,
    intendedTeamRunsAllowed,
    temporalClassification: classification,
    preCutoffEvidenceAvailable: evidenceAvailable,
    historicalAvailabilityDemonstrated: false,
    diagnostics: freezeDiagnostics(diagnostics),
  };

  return Object.freeze(record);
}

function buildTemporalSummary(
  records: readonly MLBOperationalTeamGameEvidenceRecordV1[],
  acquisitionMode: MLBOperationalEvidenceMode | null,
  containsPostCutoffAcquisitions: boolean,
): MLBOperationalTeamGameCollectionResultV1['temporalEvidence'] {
  let strictlyPreCutoffCount = 0;
  let exactlyAtCutoffCount = 0;
  let postCutoffCount = 0;
  let undeterminedCount = 0;
  let noObservationCount = 0;

  for (const record of records) {
    switch (record.temporalClassification) {
      case 'STRICTLY_PRE_CUTOFF':
      case 'RECONSTRUCTION_COMPLETION_BEFORE_CUTOFF':
        strictlyPreCutoffCount += 1;
        break;
      case 'EXACTLY_AT_CUTOFF':
      case 'RECONSTRUCTION_COMPLETION_AT_CUTOFF':
        exactlyAtCutoffCount += 1;
        break;
      case 'POST_CUTOFF':
      case 'RECONSTRUCTION_COMPLETION_AFTER_CUTOFF':
        postCutoffCount += 1;
        break;
      case 'UNDETERMINED':
      case 'RECONSTRUCTION_COMPLETION_UNDETERMINED':
        undeterminedCount += 1;
        break;
      case 'NO_OBSERVATION':
      case 'RECONSTRUCTION_NO_OBSERVATION':
        noObservationCount += 1;
        break;
      default:
        break;
    }
  }

  return Object.freeze({
    acquisitionMode,
    historicalAvailabilityDemonstrated: false as const,
    strictlyPreCutoffCount,
    exactlyAtCutoffCount,
    postCutoffCount,
    undeterminedCount,
    noObservationCount,
    containsPostCutoffAcquisitions,
  });
}

/**
 * Validate and normalize a per-game operational evidence collection.
 *
 * The validator never mutates its input, never reads a clock, and never performs
 * I/O. It returns a deterministic, deeply frozen result. A collection is only
 * INTERNALLY_RECONCILED when every supplied identity is consistent and every
 * required outcome is present; internal consistency is never reported as
 * external schedule completeness.
 */
export function validateMLBOperationalTeamGameCollectionV1(
  input: MLBOperationalTeamGameCollectionInputV1,
): MLBOperationalTeamGameCollectionResultV1;
export function validateMLBOperationalTeamGameCollectionV1(
  input: unknown,
): MLBOperationalTeamGameCollectionResultV1;
export function validateMLBOperationalTeamGameCollectionV1(
  input: unknown,
): MLBOperationalTeamGameCollectionResultV1 {
  const inputDiagnostics: MLBOperationalTeamGameDiagnostic[] = [];

  if (!isPlainObject(input)) {
    return buildRejectedResult([
      diagnostic(
        'INVALID_INPUT',
        'ERROR',
        'INPUT',
        null,
        'Collection input must be a non-null, non-array plain object.',
      ),
    ]);
  }

  if (input.contractVersion !== MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1) {
    return buildRejectedResult([
      diagnostic(
        'INVALID_CONTRACT_VERSION',
        'ERROR',
        'INPUT',
        null,
        'Contract version is not mlb-operational-team-game-evidence-v1.',
      ),
    ]);
  }

  const targetGamePk = readPositiveSafeInteger(input.targetGamePk);
  const targetHomeTeamId = readPositiveSafeInteger(input.targetHomeTeamId);
  const targetAwayTeamId = readPositiveSafeInteger(input.targetAwayTeamId);
  const intendedTeamId = readPositiveSafeInteger(input.intendedTeamId);
  const season = readPositiveSafeInteger(input.season);
  const scheduledStart = readDate(input.scheduledStart);
  const cutoff = readDate(input.cutoff);
  const acquisitionMode = isEvidenceMode(input.acquisitionMode)
    ? input.acquisitionMode
    : null;
  const seasonSource = isSeasonSource(input.seasonSource)
    ? input.seasonSource
    : 'UNKNOWN';
  const scheduleSource = typeof input.scheduleSource === 'string'
    ? input.scheduleSource
    : null;
  const scheduleAcquiredAt = readDate(input.scheduleAcquiredAt);

  let expectedGameCount: number | null = null;
  let expectedGameCountInvalid = false;
  if (input.expectedGameCount !== null && input.expectedGameCount !== undefined) {
    const parsedExpectedGameCount = readPositiveSafeInteger(input.expectedGameCount);
    if (parsedExpectedGameCount === null) {
      expectedGameCountInvalid = true;
    } else {
      expectedGameCount = parsedExpectedGameCount;
    }
  }

  if (targetGamePk === null) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_TARGET_GAME_PK',
        'ERROR',
        'INPUT',
        null,
        'targetGamePk must be a positive safe integer.',
      ),
    );
  }
  if (targetHomeTeamId === null || targetAwayTeamId === null) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_TEAM_ID',
        'ERROR',
        'INPUT',
        null,
        'targetHomeTeamId and targetAwayTeamId must be positive safe integers.',
      ),
    );
  } else if (targetHomeTeamId === targetAwayTeamId) {
    inputDiagnostics.push(
      diagnostic(
        'DUPLICATE_TARGET_TEAM_IDS',
        'ERROR',
        'INPUT',
        null,
        'targetHomeTeamId and targetAwayTeamId must be distinct.',
      ),
    );
  }
  if (intendedTeamId === null) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_TEAM_ID',
        'ERROR',
        'INPUT',
        null,
        'intendedTeamId must be a positive safe integer.',
      ),
    );
  } else if (
    targetHomeTeamId !== null &&
    targetAwayTeamId !== null &&
    intendedTeamId !== targetHomeTeamId &&
    intendedTeamId !== targetAwayTeamId
  ) {
    inputDiagnostics.push(
      diagnostic(
        'INTENDED_TEAM_NOT_TARGET_TEAM',
        'ERROR',
        'INPUT',
        null,
        'intendedTeamId must be the target home or away team.',
      ),
    );
  }
  if (season === null) {
    inputDiagnostics.push(
      diagnostic('INVALID_SEASON', 'ERROR', 'INPUT', null, 'season must be a positive safe integer.'),
    );
  }
  if (scheduledStart === null) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_SCHEDULED_START',
        'ERROR',
        'INPUT',
        null,
        'scheduledStart must be a valid Date.',
      ),
    );
  }
  if (cutoff === null) {
    inputDiagnostics.push(
      diagnostic('INVALID_CUTOFF', 'ERROR', 'INPUT', null, 'cutoff must be a valid Date.'),
    );
  }
  if (
    scheduledStart !== null &&
    cutoff !== null &&
    cutoff.getTime() >= scheduledStart.getTime()
  ) {
    inputDiagnostics.push(
      diagnostic(
        'CUTOFF_NOT_BEFORE_SCHEDULED_START',
        'ERROR',
        'INPUT',
        null,
        'cutoff must strictly precede scheduledStart.',
      ),
    );
  }
  if (acquisitionMode === null) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_ACQUISITION_MODE',
        'ERROR',
        'INPUT',
        null,
        'acquisitionMode must be GENUINE_PROSPECTIVE or HISTORICAL_RECONSTRUCTION.',
      ),
    );
  }
  if (expectedGameCountInvalid) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_EXPECTED_GAME_COUNT',
        'ERROR',
        'INPUT',
        null,
        'expectedGameCount must be a positive safe integer or null.',
      ),
    );
  }
  if (
    input.scheduleQueryScope !== null &&
    input.scheduleQueryScope !== undefined &&
    typeof input.scheduleQueryScope !== 'string'
  ) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_INPUT',
        'ERROR',
        'INPUT',
        null,
        'scheduleQueryScope must be a string or null.',
      ),
    );
  }
  if (input.seasonSource === 'UNKNOWN') {
    inputDiagnostics.push(
      diagnostic(
        'SEASON_SOURCE_UNRESOLVED',
        'WARNING',
        'INPUT',
        null,
        'The collection season source is unresolved; season provenance is not asserted.',
      ),
    );
  }
  if (input.scheduleQueryScope === null || input.scheduleQueryScope === undefined) {
    inputDiagnostics.push(
      diagnostic(
        'SCHEDULE_QUERY_SCOPE_UNDECLARED',
        'WARNING',
        'INPUT',
        null,
        'The declared schedule query scope is missing; external completeness is not established.',
      ),
    );
  }

  const scheduleRaw = input.schedule;
  const outcomesRaw = input.outcomes;
  const scheduleIsArray = Array.isArray(scheduleRaw);
  const outcomesAreArray = Array.isArray(outcomesRaw);
  if (!scheduleIsArray) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_SCHEDULE_COLLECTION',
        'ERROR',
        'INPUT',
        null,
        'schedule must be an array.',
      ),
    );
  }
  if (!outcomesAreArray) {
    inputDiagnostics.push(
      diagnostic(
        'INVALID_OUTCOME_COLLECTION',
        'ERROR',
        'INPUT',
        null,
        'outcomes must be an array.',
      ),
    );
  }

  if (
    targetGamePk === null ||
    targetHomeTeamId === null ||
    targetAwayTeamId === null ||
    intendedTeamId === null ||
    season === null ||
    scheduledStart === null ||
    cutoff === null ||
    acquisitionMode === null ||
    expectedGameCountInvalid ||
    hasError(inputDiagnostics)
  ) {
    return buildRejectedResult(sortDiagnostics(inputDiagnostics));
  }

  const scheduleEntries: WorkingScheduleEntry[] = [];
  if (scheduleIsArray) {
    const scheduleValues: readonly unknown[] = scheduleRaw;
    for (let index = 0; index < scheduleValues.length; index += 1) {
      const entry = scheduleValues[index];
      if (!isPlainObject(entry)) {
        inputDiagnostics.push(
          diagnostic(
            'INVALID_SCHEDULE_ENTRY',
            'ERROR',
            'INPUT',
            null,
            'Every schedule entry must be a plain object.',
          ),
        );
        continue;
      }
      scheduleEntries.push(
        normalizeScheduleEntry(entry, index, season),
      );
    }
  }

  const outcomeEntries: WorkingOutcomeEntry[] = [];
  if (outcomesAreArray) {
    const outcomeValues: readonly unknown[] = outcomesRaw;
    for (let index = 0; index < outcomeValues.length; index += 1) {
      const entry = outcomeValues[index];
      if (!isPlainObject(entry)) {
        inputDiagnostics.push(
          diagnostic(
            'INVALID_OUTCOME_ENTRY',
            'ERROR',
            'INPUT',
            null,
            'Every outcome observation must be a plain object.',
          ),
        );
        continue;
      }
      outcomeEntries.push(normalizeOutcomeEntry(entry, index, season));
    }
  }

  const scheduleCounts = new Map<number, number>();
  for (const entry of scheduleEntries) {
    scheduleCounts.set(entry.gamePk, (scheduleCounts.get(entry.gamePk) ?? 0) + 1);
  }
  const duplicateSchedulePks = new Set<number>();
  for (const [gamePk, count] of scheduleCounts) {
    if (count <= 1) continue;
    duplicateSchedulePks.add(gamePk);
  }
  for (const entry of scheduleEntries) {
    if (!duplicateSchedulePks.has(entry.gamePk)) continue;
    entry.diagnostics.push(
      diagnostic(
        'DUPLICATE_SCHEDULE_GAME_ID',
        'ERROR',
        'RECORD',
        entry.gamePk,
        'Duplicate schedule gamePk values are never silently resolved.',
      ),
    );
    entry.hasStructuralError = true;
  }

  const outcomeCounts = new Map<number, number>();
  for (const entry of outcomeEntries) {
    outcomeCounts.set(entry.gamePk, (outcomeCounts.get(entry.gamePk) ?? 0) + 1);
  }
  const duplicateOutcomePks = new Set<number>();
  for (const [gamePk, count] of outcomeCounts) {
    if (count > 1) {
      duplicateOutcomePks.add(gamePk);
      for (const entry of outcomeEntries) {
        if (entry.gamePk === gamePk) {
          entry.diagnostics.push(
            diagnostic(
              'DUPLICATE_OUTCOME_GAME_ID',
              'ERROR',
              'RECORD',
              gamePk,
              'Duplicate outcome gamePk values are never silently resolved.',
            ),
          );
          entry.hasStructuralError = true;
        }
      }
    }
  }

  const uniqueScheduleByPk = new Map<number, WorkingScheduleEntry>();
  for (const entry of scheduleEntries) {
    if (!duplicateSchedulePks.has(entry.gamePk)) {
      uniqueScheduleByPk.set(entry.gamePk, entry);
    }
  }

  const uniqueOutcomeByPk = new Map<number, WorkingOutcomeEntry>();
  for (const entry of outcomeEntries) {
    if (!duplicateOutcomePks.has(entry.gamePk)) {
      uniqueOutcomeByPk.set(entry.gamePk, entry);
    }
  }

  const conflictingGameIds = new Set<number>();
  const unexpectedOutcomeGameIds = new Set<number>();
  const missingRequiredOutcomeGameIds = new Set<number>();
  const incompleteOutcomeGameIds = new Set<number>();
  const missingSourceSeasonGameIds = new Set<number>();
  const matchedSchedulePks = new Set<number>();

  for (const gamePk of duplicateSchedulePks) {
    conflictingGameIds.add(gamePk);
  }
  for (const gamePk of duplicateOutcomePks) {
    conflictingGameIds.add(gamePk);
  }

  for (const outcome of outcomeEntries) {
    if (duplicateOutcomePks.has(outcome.gamePk)) {
      continue;
    }
    const schedule = uniqueScheduleByPk.get(outcome.gamePk);
    if (schedule === undefined) {
      unexpectedOutcomeGameIds.add(outcome.gamePk);
      conflictingGameIds.add(outcome.gamePk);
      outcome.diagnostics.push(
        diagnostic(
          'UNEXPECTED_OUTCOME_OBSERVATION',
          'ERROR',
          'RECORD',
          outcome.gamePk,
          'Outcome observation has no matching unique schedule entry; it is not silently attached.',
        ),
      );
      continue;
    }

    if (schedule.homeTeamId !== null && outcome.homeTeamId !== null &&
        schedule.homeTeamId !== outcome.homeTeamId) {
      schedule.diagnostics.push(
        diagnostic(
          'IDENTITY_MISMATCH_HOME_TEAM',
          'ERROR',
          'RECORD',
          schedule.gamePk,
          'Outcome homeTeamId does not match the schedule homeTeamId.',
        ),
      );
      schedule.hasStructuralError = true;
      conflictingGameIds.add(schedule.gamePk);
    }
    if (schedule.awayTeamId !== null && outcome.awayTeamId !== null &&
        schedule.awayTeamId !== outcome.awayTeamId) {
      schedule.diagnostics.push(
        diagnostic(
          'IDENTITY_MISMATCH_AWAY_TEAM',
          'ERROR',
          'RECORD',
          schedule.gamePk,
          'Outcome awayTeamId does not match the schedule awayTeamId.',
        ),
      );
      schedule.hasStructuralError = true;
      conflictingGameIds.add(schedule.gamePk);
    }
    const scheduleKnownTeamCount = (schedule.homeTeamId !== null ? 1 : 0) +
      (schedule.awayTeamId !== null ? 1 : 0);
    const outcomeKnownTeamCount = (outcome.homeTeamId !== null ? 1 : 0) +
      (outcome.awayTeamId !== null ? 1 : 0);
    if (scheduleKnownTeamCount !== 2 || outcomeKnownTeamCount !== 2) {
      if (scheduleKnownTeamCount === 1 || outcomeKnownTeamCount === 1) {
        schedule.diagnostics.push(
          diagnostic(
            'OUTCOME_TEAM_IDS_PARTIAL',
            'WARNING',
            'RECORD',
            schedule.gamePk,
            "Only one side's outcome team IDs are supplied; team-side identity is partially unresolved.",
          ),
        );
      } else {
        schedule.diagnostics.push(
          diagnostic(
            'OUTCOME_TEAM_IDS_UNKNOWN',
            'INFO',
            'RECORD',
            schedule.gamePk,
            'Outcome team IDs are unknown; identity is matched by gamePk only.',
          ),
        );
      }
    }

    if (schedule.sourceSeason !== null && outcome.sourceSeason !== null &&
        schedule.sourceSeason !== outcome.sourceSeason) {
      schedule.diagnostics.push(
        diagnostic(
          'CONFLICTING_SOURCE_SEASON',
          'ERROR',
          'RECORD',
          schedule.gamePk,
          'Schedule and outcome source seasons conflict.',
        ),
      );
      schedule.hasStructuralError = true;
      conflictingGameIds.add(schedule.gamePk);
    }

    if (schedule.sourceSeasonStatus === 'MISSING') {
      missingSourceSeasonGameIds.add(schedule.gamePk);
    }
    if (outcome.sourceSeasonStatus === 'MISSING') {
      missingSourceSeasonGameIds.add(schedule.gamePk);
    }

    if (outcome.hasInvalidHomeScore || outcome.hasInvalidAwayScore) {
      conflictingGameIds.add(schedule.gamePk);
    }

    if (
      intendedTeamId !== null &&
      schedule.homeTeamId !== null &&
      schedule.awayTeamId !== null &&
      (intendedTeamId === schedule.homeTeamId || intendedTeamId === schedule.awayTeamId)
    ) {
      const intendedScored =
        intendedTeamId === schedule.homeTeamId ? outcome.homeScore : outcome.awayScore;
      if (intendedScored !== null) {
        for (const label of outcome.teamScoreLabels) {
          if (label.teamId === intendedTeamId && label.runs !== intendedScored) {
            schedule.diagnostics.push(
              diagnostic(
                'TEAM_SCORE_LABEL_MISMATCH_AUTHORITATIVE_ORIENTATION_USED',
                'WARNING',
                'RECORD',
                schedule.gamePk,
                'A caller team-oriented score label disagreed with authoritative home/away scores; the authoritative orientation was used.',
              ),
            );
            break;
          }
        }
      }
    }

    if (scheduleOutcomeStatusConflict(schedule.status, outcome.status)) {
      schedule.hasStructuralError = true;
      conflictingGameIds.add(schedule.gamePk);
    }

    matchedSchedulePks.add(schedule.gamePk);
  }

  const records: MLBOperationalTeamGameEvidenceRecordV1[] = [];
  for (const schedule of scheduleEntries) {
    const outcome = duplicateOutcomePks.has(schedule.gamePk)
      ? null
      : uniqueOutcomeByPk.get(schedule.gamePk) ?? null;
    records.push(
      buildRecord(
        schedule,
        outcome,
        cutoff,
        intendedTeamId,
        acquisitionMode,
        targetGamePk,
      ),
    );
  }

  for (const schedule of scheduleEntries) {
    if (duplicateSchedulePks.has(schedule.gamePk)) {
      continue;
    }
    const outcome = uniqueOutcomeByPk.get(schedule.gamePk);
    if (outcome === undefined) {
      if (requiresOutcome(schedule, cutoff)) {
        missingRequiredOutcomeGameIds.add(schedule.gamePk);
      }
      continue;
    }
    if (outcome.hasInvalidHomeScore || outcome.hasInvalidAwayScore) {
      incompleteOutcomeGameIds.add(schedule.gamePk);
    } else if (assessOutcomeStructure(outcome).incomplete) {
      incompleteOutcomeGameIds.add(schedule.gamePk);
    }
  }

  const targetRecords = records.filter((record) => record.isTargetGame);
  const targetIdentityDiagnostics: MLBOperationalTeamGameDiagnostic[] = [];
  let targetGameRecord: MLBOperationalTeamGameEvidenceRecordV1 | null = null;
  if (targetRecords.length === 1) {
    const candidate = targetRecords[0];
    const homeMatches = candidate.homeTeamId === targetHomeTeamId;
    const awayMatches = candidate.awayTeamId === targetAwayTeamId;
    const startMatches = candidate.scheduledStartEpochMs === scheduledStart.getTime();
    if (!homeMatches) {
      targetIdentityDiagnostics.push(
        diagnostic(
          'TARGET_IDENTITY_MISMATCH_HOME_TEAM',
          'ERROR',
          'COLLECTION',
          candidate.gamePk,
          'The target schedule record homeTeamId does not match the declared targetHomeTeamId; the target is never asserted.',
        ),
      );
    }
    if (!awayMatches) {
      targetIdentityDiagnostics.push(
        diagnostic(
          'TARGET_IDENTITY_MISMATCH_AWAY_TEAM',
          'ERROR',
          'COLLECTION',
          candidate.gamePk,
          'The target schedule record awayTeamId does not match the declared targetAwayTeamId; the target is never asserted.',
        ),
      );
    }
    if (!startMatches) {
      targetIdentityDiagnostics.push(
        diagnostic(
          'TARGET_SCHEDULED_START_MISMATCH',
          'ERROR',
          'COLLECTION',
          candidate.gamePk,
          'The target schedule record scheduledStart does not match the declared target scheduledStart; the target is never asserted.',
        ),
      );
    }
    if (homeMatches && awayMatches && startMatches) {
      targetGameRecord = candidate;
    } else {
      conflictingGameIds.add(candidate.gamePk);
    }
  }

  const sortedRecords = records.slice().sort((left, right) => left.gamePk - right.gamePk);

  const identityProblemGameIds = new Set<number>();
  for (const gamePk of duplicateSchedulePks) {
    identityProblemGameIds.add(gamePk);
  }
  for (const gamePk of duplicateOutcomePks) {
    identityProblemGameIds.add(gamePk);
  }
  for (const record of sortedRecords) {
    if (
      record.homeTeamId === null ||
      record.awayTeamId === null ||
      record.homeTeamId === record.awayTeamId
    ) {
      identityProblemGameIds.add(record.gamePk);
    }
    if (
      record.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 'IDENTITY_MISMATCH_HOME_TEAM' ||
          diagnostic.code === 'IDENTITY_MISMATCH_AWAY_TEAM' ||
          diagnostic.code === 'OUTCOME_TEAM_IDS_PARTIAL' ||
          diagnostic.code === 'OUTCOME_TEAM_IDS_UNKNOWN',
      )
    ) {
      identityProblemGameIds.add(record.gamePk);
    }
  }

  const relevantNonTargetRecords = sortedRecords.filter(
    (record) => !record.isTargetGame && record.isRelevantToIntendedTeam,
  );
  const matchedRelevantOutcomeGameIds = new Set<number>();
  for (const record of relevantNonTargetRecords) {
    if (duplicateSchedulePks.has(record.gamePk) || duplicateOutcomePks.has(record.gamePk)) {
      continue;
    }
    if (record.hasOutcomeObservation) {
      matchedRelevantOutcomeGameIds.add(record.gamePk);
      continue;
    }
    if (requiresOutcomeForRecord(record, cutoff)) {
      identityProblemGameIds.add(record.gamePk);
    }
  }

  const targetIdentityValid = targetRecords.length === 1 && targetGameRecord !== null;
  const priorGameEvidenceRecords: MLBOperationalTeamGameEvidenceRecordV1[] = [];
  const priorEvidenceExclusions: PriorEvidenceExclusion[] = [];
  for (const record of sortedRecords) {
    if (
      record.isTargetGame ||
      !record.isRelevantToIntendedTeam ||
      !record.hasOutcomeObservation
    ) {
      continue;
    }
    const temporallyPrior =
      acquisitionMode === 'HISTORICAL_RECONSTRUCTION'
        ? record.temporalClassification === 'RECONSTRUCTION_COMPLETION_BEFORE_CUTOFF'
        : record.temporalClassification === 'STRICTLY_PRE_CUTOFF' &&
          record.preCutoffEvidenceAvailable;
    if (!temporallyPrior) {
      continue;
    }
    const reasonCodes = priorEvidenceBlockers(record);
    if (reasonCodes.length === 0) {
      priorGameEvidenceRecords.push(record);
    } else {
      priorEvidenceExclusions.push({ gamePk: record.gamePk, reasonCodes });
    }
  }

  const allDiagnostics: MLBOperationalTeamGameDiagnostic[] = inputDiagnostics
    .concat(targetIdentityDiagnostics)
    .concat(
      records.flatMap((record) => record.diagnostics),
      scheduleEntries.flatMap((entry) => entry.diagnostics),
      outcomeEntries.flatMap((entry) => entry.diagnostics),
    );

  const hasErrors = hasError(allDiagnostics);
  const relevantScheduleEntries = records.filter(
    (record) => record.isRelevantToIntendedTeam,
  ).length;
  const matchedRelevantOutcomes = records.filter(
    (record) => record.isRelevantToIntendedTeam && record.hasOutcomeObservation,
  ).length;

  let reconciliationStatus: MLBOperationalTeamGameReconciliationStatus;
  if (hasErrors) {
    reconciliationStatus = 'INVALID_OR_CONFLICTING';
  } else if (
    missingRequiredOutcomeGameIds.size > 0 ||
    incompleteOutcomeGameIds.size > 0
  ) {
    reconciliationStatus = 'MISSING_REQUIRED_OBSERVATIONS';
  } else if (matchedRelevantOutcomes === 0) {
    reconciliationStatus = 'NO_RELEVANT_OBSERVATIONS';
  } else {
    reconciliationStatus = 'INTERNALLY_RECONCILED';
  }

  if (records.length === 0) {
    allDiagnostics.push(
      diagnostic(
        'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON',
        'WARNING',
        'COLLECTION',
        null,
        'An empty collection is not proof of a complete empty season; external schedule completeness is not established.',
      ),
    );
  }
  if (expectedGameCount !== null && expectedGameCount !== scheduleEntries.length) {
    allDiagnostics.push(
      diagnostic(
        'EXPECTED_GAME_COUNT_NOT_EQUAL_TO_SUPPLIED_ENTRIES',
        'WARNING',
        'COLLECTION',
        null,
        `expectedGameCount ${expectedGameCount} differs from the supplied schedule entry count ${scheduleEntries.length}; the expected count is not proof of completeness.`,
      ),
    );
  }
  if (
    reconciliationStatus === 'INTERNALLY_RECONCILED' ||
    reconciliationStatus === 'NO_RELEVANT_OBSERVATIONS'
  ) {
    allDiagnostics.push(
      diagnostic(
        'INTERNAL_RECONCILIATION_IS_NOT_EXTERNAL_COMPLETENESS',
        'INFO',
        'COLLECTION',
        null,
        'Internal reconciliation is not external source completeness; the validator cannot prove a provider returned every required schedule entry.',
      ),
    );
  }
  if (reconciliationStatus === 'NO_RELEVANT_OBSERVATIONS') {
    allDiagnostics.push(
      diagnostic(
        'NO_RELEVANT_OBSERVATIONS',
        'WARNING',
        'COLLECTION',
        null,
        'No supplied schedule game involves the intended team or no outcome observation is relevant.',
      ),
    );
  }
  const teamSideIdentity = Object.freeze({
    fullyVerified:
      sortedRecords.length > 0 &&
      matchedRelevantOutcomeGameIds.size > 0 &&
      targetIdentityValid &&
      identityProblemGameIds.size === 0,
    partialOrUnknownOutcomeTeamIdGameIds: uniqueSortedNumbers([
      ...identityProblemGameIds,
    ]),
  });
  if (targetRecords.length > 1) {
    allDiagnostics.push(
      diagnostic(
        'DUPLICATE_TARGET_GAME',
        'ERROR',
        'COLLECTION',
        null,
        'The target gamePk appears in multiple schedule records and is never silently resolved.',
      ),
    );
  } else if (targetRecords.length === 0) {
    allDiagnostics.push(
      diagnostic(
        'TARGET_GAME_NOT_IN_SCHEDULE',
        'WARNING',
        'COLLECTION',
        null,
        'The target game is not represented by exactly one schedule record; target-game exclusion from prior-game evidence still holds.',
      ),
    );
  }
  if (!teamSideIdentity.fullyVerified) {
    allDiagnostics.push(
      diagnostic(
        'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED',
        'WARNING',
        'COLLECTION',
        null,
        'At least one collection-level team-side identity condition is not satisfied; team-side identity is not fully verified.',
      ),
    );
  }
  if (scheduleSource === null || scheduleAcquiredAt === null) {
    allDiagnostics.push(
      diagnostic(
        'SCHEDULE_COLLECTION_PROVENANCE_NOT_DECLARED',
        'WARNING',
        'COLLECTION',
        null,
        'Collection-level schedule source or retrieval timestamp is not declared; external provenance is not asserted.',
      ),
    );
  }

  allDiagnostics.push(
    diagnostic(
      'SCHEDULE_COMPLETENESS_NOT_ESTABLISHED',
      'INFO',
      'COLLECTION',
      null,
      'The validator cannot establish external schedule completeness; internal reconciliation is not completeness.',
    ),
  );
  allDiagnostics.push(
    diagnostic(
      'FEATURE_CALCULATION_NOT_PERFORMED',
      'INFO',
      'COLLECTION',
      null,
      'This contract calculates no feature values; aggregation is deferred to a later phase.',
    ),
  );
  allDiagnostics.push(
    diagnostic(
      'GAME_TYPE_POLICY_UNRESOLVED',
      'INFO',
      'COLLECTION',
      null,
      'The historical game-type policy remains UNRESOLVED; raw gameType is preserved and no aggregation policy is selected.',
    ),
  );

  for (const exclusion of priorEvidenceExclusions) {
    allDiagnostics.push(
      diagnostic(
        'PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED',
        'WARNING',
        'RECORD',
        exclusion.gamePk,
        `Prior-game evidence excluded fail-closed: ${exclusion.reasonCodes.join(', ')}.`,
      ),
    );
  }

  const frozenDiagnostics = sortDiagnostics(allDiagnostics);
  const containsPostCutoffAcquisitions = sortedRecords.some(
    (record) =>
      (record.outcomeAcquiredAtEpochMs !== null &&
        record.outcomeAcquiredAtEpochMs > cutoff.getTime()) ||
      (record.scheduleAcquiredAtEpochMs !== null &&
        record.scheduleAcquiredAtEpochMs > cutoff.getTime()),
  );

  const unresolvedCodes = new Set<MLBOperationalTeamGameDiagnosticCode>([
    'MISSING_SOURCE_SEASON',
    'MISSING_ACQUISITION_TIMESTAMP',
    'UNRESOLVED_POTENTIALLY_RELEVANT_GAME',
    'HISTORICAL_RECONSTRUCTION_ACQUIRED_AFTER_CUTOFF',
    'SCHEDULE_QUERY_SCOPE_UNDECLARED',
    'SEASON_SOURCE_UNRESOLVED',
    'SCHEDULE_ACQUISITION_AFTER_CUTOFF_NOT_PRE_CUTOFF_AVAILABILITY',
    'PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF',
    'MISSING_FINAL_SCORES',
    'MISSING_FINAL_COMPLETION',
    'NON_FINAL_STATUS_WITH_COMPLETION',
    'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS',
    'SUSPENDED_GAME_UNCERTAIN_COMPLETION',
    'INCOMPLETE_OUTCOME_FOR_FINAL_GAME',
    'SCHEDULE_COLLECTION_PROVENANCE_NOT_DECLARED',
  ]);
  const unresolvedSourceEvidence = frozenDiagnostics
    .filter((item) => unresolvedCodes.has(item.code))
    .map((item) => item.code);

  const result: MLBOperationalTeamGameCollectionResultV1 = {
    contractVersion: MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
    inputValid: true,
    target: Object.freeze({
      gamePk: targetGamePk,
      homeTeamId: targetHomeTeamId,
      awayTeamId: targetAwayTeamId,
      intendedTeamId,
    }),
    context: Object.freeze({
      season,
      seasonSource,
      seasonEstablished: seasonSource !== 'UNKNOWN',
      scheduledStartEpochMs: scheduledStart.getTime(),
      cutoffEpochMs: cutoff.getTime(),
      acquisitionMode,
      scheduleQueryScope:
        typeof input.scheduleQueryScope === 'string' ? input.scheduleQueryScope : null,
      expectedGameCount,
      scheduleSource: scheduleSource,
      scheduleAcquiredAtEpochMs: toEpochMs(scheduleAcquiredAt),
    }),
    reconciliationStatus,
    internallyReconciled: !hasErrors,
    scheduleCompletenessEstablished: false,
    scheduleCompletenessBasis: 'NOT_ESTABLISHED_BY_VALIDATOR',
    externalScheduleCompleteness: 'NOT_ESTABLISHED',
    counts: Object.freeze({
      scheduleEntries: scheduleEntries.length,
      outcomeObservations: outcomeEntries.length,
      matchedScheduleOutcomes: matchedSchedulePks.size,
      relevantScheduleEntries,
      priorGameEvidenceRecords: priorGameEvidenceRecords.length,
      targetGameRecordPresent: targetGameRecord !== null,
    }),
    teamSideIdentity,
    missingRequiredOutcomeGameIds: uniqueSortedNumbers([
      ...missingRequiredOutcomeGameIds,
    ]),
    incompleteOutcomeGameIds: uniqueSortedNumbers([...incompleteOutcomeGameIds]),
    conflictingGameIds: uniqueSortedNumbers([...conflictingGameIds]),
    unexpectedOutcomeGameIds: uniqueSortedNumbers([...unexpectedOutcomeGameIds]),
    missingSourceSeasonGameIds: uniqueSortedNumbers([...missingSourceSeasonGameIds]),
    records: Object.freeze(sortedRecords),
    targetGameRecord,
    priorGameEvidenceRecords: Object.freeze(priorGameEvidenceRecords),
    temporalEvidence: buildTemporalSummary(
      sortedRecords,
      acquisitionMode,
      containsPostCutoffAcquisitions,
    ),
    unresolvedSourceEvidence: Object.freeze(
      Array.from(new Set(unresolvedSourceEvidence)).sort(),
    ),
    diagnostics: frozenDiagnostics,
    featureCalculationPerformed: false,
    productionReady: false,
    candidate003Compatibility: 'NOT_ASSERTED',
    activationStatus: 'NOT_ACTIVATED',
    gameTypePolicyStatus: 'UNRESOLVED',
  };

  return Object.freeze(result);
}