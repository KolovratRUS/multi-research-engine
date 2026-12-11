import { describe, expect, it } from 'vitest';
import { aggregateMLBOperationalTeamHistoryV1 } from '@/prediction/mlb/mlb-operational-team-history-aggregation-v1';
import {
  MLBOperationalTeamGameEvidenceV1,
  MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
  validateMLBOperationalTeamGameCollectionV1,
  type MLBOperationalTeamGameCollectionInputV1,
  type MLBOperationalTeamGameCollectionResultV1,
  type MLBOperationalTeamGameOutcomeObservationV1,
  type MLBOperationalTeamGameScheduleEntryV1,
} from '@/prediction/mlb/mlb-operational-team-game-evidence-v1';

const HOME = 110;
const AWAY = 111;
const TARGET_GAME_PK = 900;
const CUTOFF = new Date('2026-07-16T09:00:00Z');
const TARGET_START = new Date('2026-07-20T17:00:00Z');

describe('full validator versus scoped historical exclusion', () => {
  it.each(['CANCELLED', 'POSTPONED'])('keeps a prior %s outcome required in the full validator', (status) => {
    for (const acquisitionMode of ['GENUINE_PROSPECTIVE', 'HISTORICAL_RECONSTRUCTION'] as const) {
      const collection = baseCollection({
        acquisitionMode,
        schedule: [priorGame({ status }), targetEntry()],
        outcomes: [],
      });
      const full = validateMLBOperationalTeamGameCollectionV1(collection);
      expect(full.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
      expect(full.missingRequiredOutcomeGameIds).toEqual([1001]);
      expect(full.teamSideIdentity.fullyVerified).toBe(false);
      expect(codes(full, 'WARNING')).toContain('MISSING_REQUIRED_OUTCOME_OBSERVATION');
      const scoped = aggregateMLBOperationalTeamHistoryV1({ collection, gameTypePolicy: 'REGULAR_SEASON_ONLY_EXPERIMENT' });
      expect(scoped.validatorDiagnostics).toEqual(full.diagnostics);
      expect(scoped.reconciliation.status).toBe(full.reconciliationStatus);
      expect(scoped.reconciliation.teamSideIdentityFullyVerified).toBe(false);
      if (acquisitionMode === 'HISTORICAL_RECONSTRUCTION') {
        expect(scoped.aggregationStatus).toBe('COMPUTED_WITHOUT_ELIGIBLE_GAMES');
        expect(scoped.excludedGameIds).toContainEqual({ gamePk: 1001, reason: 'HISTORICALLY_EXCLUDED_NON_FINAL_STATUS' });
      } else {
        expect(scoped.aggregationStatus).toBe('BLOCKED');
        expect(scoped.aggregate).toBeNull();
      }
    }
  });
});

/**
 * Test-only shape override. The validator must validate every field at runtime
 * because provider-shaped inputs are not runtime-validated at the boundary.
 */
function malformed<T>(value: unknown): T {
  return value as T;
}

function scheduleEntry(
  overrides: Partial<MLBOperationalTeamGameScheduleEntryV1> = {},
): MLBOperationalTeamGameScheduleEntryV1 {
  return {
    gamePk: 1001,
    homeTeamId: HOME,
    awayTeamId: AWAY,
    sourceSeason: 2026,
    rawGameType: 'R',
    officialDate: '2026-07-10',
    scheduledStart: new Date('2026-07-10T17:00:00Z'),
    status: 'FINAL',
    scheduleSource: 'schedule-api',
    acquiredAt: new Date('2026-07-10T18:00:00Z'),
    providerObservationTime: null,
    ...overrides,
  };
}

function outcomeEntry(
  overrides: Partial<MLBOperationalTeamGameOutcomeObservationV1> = {},
): MLBOperationalTeamGameOutcomeObservationV1 {
  return {
    gamePk: 1001,
    homeTeamId: HOME,
    awayTeamId: AWAY,
    sourceSeason: 2026,
    status: 'FINAL',
    homeScore: 5,
    awayScore: 3,
    teamScoresByTeamId: null,
    innings: 9,
    inningsMeasurementSource: 'provider',
    completedAt: new Date('2026-07-10T19:30:00Z'),
    completedAtSource: 'last_played_game',
    outcomeSource: 'feed/live',
    acquiredAt: new Date('2026-07-10T19:35:00Z'),
    providerObservationTime: null,
    ...overrides,
  };
}

function priorGame(
  overrides: Partial<MLBOperationalTeamGameScheduleEntryV1> = {},
): MLBOperationalTeamGameScheduleEntryV1 {
  return scheduleEntry({
    gamePk: 1001,
    scheduledStart: new Date('2026-07-10T17:00:00Z'),
    status: 'FINAL',
    acquiredAt: new Date('2026-07-10T18:00:00Z'),
    ...overrides,
  });
}

function priorOutcome(
  overrides: Partial<MLBOperationalTeamGameOutcomeObservationV1> = {},
): MLBOperationalTeamGameOutcomeObservationV1 {
  return outcomeEntry({
    gamePk: 1001,
    completedAt: new Date('2026-07-10T19:30:00Z'),
    acquiredAt: new Date('2026-07-10T19:35:00Z'),
    ...overrides,
  });
}

function targetEntry(
  overrides: Partial<MLBOperationalTeamGameScheduleEntryV1> = {},
): MLBOperationalTeamGameScheduleEntryV1 {
  return scheduleEntry({
    gamePk: TARGET_GAME_PK,
    scheduledStart: TARGET_START,
    status: 'UPCOMING',
    acquiredAt: new Date('2026-07-15T18:00:00Z'),
    ...overrides,
  });
}

function baseCollection(
  overrides: Partial<MLBOperationalTeamGameCollectionInputV1> = {},
): MLBOperationalTeamGameCollectionInputV1 {
  return {
    contractVersion: MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
    targetGamePk: TARGET_GAME_PK,
    targetHomeTeamId: HOME,
    targetAwayTeamId: AWAY,
    intendedTeamId: HOME,
    season: 2026,
    seasonSource: 'COLLECTION_INPUT',
    scheduledStart: TARGET_START,
    cutoff: CUTOFF,
    acquisitionMode: 'GENUINE_PROSPECTIVE',
    scheduleQueryScope: '2026-07-01/2026-07-31',
    expectedGameCount: null,
    scheduleSource: 'schedule-api',
    scheduleAcquiredAt: new Date('2026-07-16T08:00:00Z'),
    schedule: [priorGame(), targetEntry()],
    outcomes: [priorOutcome()],
    ...overrides,
  };
}

function validate(
  overrides: Partial<MLBOperationalTeamGameCollectionInputV1>,
): MLBOperationalTeamGameCollectionResultV1 {
  return validateMLBOperationalTeamGameCollectionV1(baseCollection(overrides));
}

function codes(
  result: MLBOperationalTeamGameCollectionResultV1,
  severity: 'ERROR' | 'WARNING' | 'INFO',
): string[] {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === severity)
    .map((diagnostic) => diagnostic.code);
}

function gamePkOrder(
  records: readonly { readonly gamePk: number }[],
): number[] {
  return records.map((record) => record.gamePk);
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

describe('MLB operational per-game evidence contract - exported contract', () => {
  it('exports the versioned contract constant and descriptor', () => {
    expect(MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1).toBe(
      'mlb-operational-team-game-evidence-v1',
    );
    expect(MLBOperationalTeamGameEvidenceV1.contractVersion).toBe(
      MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
    );
    expect(MLBOperationalTeamGameEvidenceV1.contractName).toBe(
      'MLBOperationalTeamGameEvidenceV1',
    );
  });
});

describe('MLB operational per-game evidence contract - valid reconciliation', () => {
  it('reconciles schedule and outcome identity and orients home scores authoritatively', () => {
    const result = validate({});

    expect(result.inputValid).toBe(true);
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
    expect(result.internallyReconciled).toBe(true);
    expect(result.counts.scheduleEntries).toBe(2);
    expect(result.counts.outcomeObservations).toBe(1);
    expect(result.counts.matchedScheduleOutcomes).toBe(1);
    expect(result.counts.relevantScheduleEntries).toBe(2);
    expect(result.counts.priorGameEvidenceRecords).toBe(1);
    expect(result.counts.targetGameRecordPresent).toBe(true);

    const prior = result.priorGameEvidenceRecords;
    expect(prior).toHaveLength(1);
    expect(prior[0].gamePk).toBe(1001);
    expect(prior[0].isRelevantToIntendedTeam).toBe(true);
    expect(prior[0].isTargetGame).toBe(false);
    expect(prior[0].intendedTeamRunsScored).toBe(5);
    expect(prior[0].intendedTeamRunsAllowed).toBe(3);
    expect(prior[0].homeScore).toBe(5);
    expect(prior[0].awayScore).toBe(3);
    expect(prior[0].temporalClassification).toBe('STRICTLY_PRE_CUTOFF');
    expect(prior[0].preCutoffEvidenceAvailable).toBe(true);
    expect(prior[0].historicalAvailabilityDemonstrated).toBe(false);
  });

  it('orients scores for the intended away team from authoritative away/away scores', () => {
    const result = validate({ intendedTeamId: AWAY });
    const prior = result.priorGameEvidenceRecords[0];

    expect(prior).toBeDefined();
    expect(prior.intendedTeamRunsScored).toBe(3);
    expect(prior.intendedTeamRunsAllowed).toBe(5);
  });

  it('preserves the target game separately and excludes it from prior-game evidence', () => {
    const result = validate({});

    expect(result.targetGameRecord).not.toBeNull();
    expect(result.targetGameRecord?.gamePk).toBe(TARGET_GAME_PK);
    expect(result.targetGameRecord?.isTargetGame).toBe(true);
    expect(result.targetGameRecord?.temporalClassification).toBe('NO_OBSERVATION');
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === TARGET_GAME_PK))
      .toBe(false);
    expect(result.priorGameEvidenceRecords.every((record) => !record.isTargetGame)).toBe(true);
  });

  it('preserves raw regular-season and spring-training game types without selecting a policy', () => {
    const result = validate({
      schedule: [
        priorGame({ gamePk: 1001, rawGameType: 'R' }),
        priorGame({
          gamePk: 1002,
          rawGameType: 'S',
          officialDate: '2026-07-11',
          scheduledStart: new Date('2026-07-11T17:00:00Z'),
          acquiredAt: new Date('2026-07-11T18:00:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome(),
        priorOutcome({
          gamePk: 1002,
          completedAt: new Date('2026-07-11T19:00:00Z'),
          acquiredAt: new Date('2026-07-11T19:05:00Z'),
        }),
      ],
    });

    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
    expect(gamePkOrder(result.priorGameEvidenceRecords)).toEqual([1001, 1002]);
    expect(result.records.find((record) => record.gamePk === 1001)?.rawGameType).toBe('R');
    expect(result.records.find((record) => record.gamePk === 1002)?.rawGameType).toBe('S');
    expect(result.gameTypePolicyStatus).toBe('UNRESOLVED');
    expect(
      result.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 'GAME_TYPE_POLICY_UNRESOLVED' &&
          diagnostic.severity === 'INFO',
      ),
    ).toBe(true);
  });

  it('does not calculate feature values and asserts no production or activation status', () => {
    const result = validate({});

    expect(result.featureCalculationPerformed).toBe(false);
    expect(result.productionReady).toBe(false);
    expect(result.candidate003Compatibility).toBe('NOT_ASSERTED');
    expect(result.activationStatus).toBe('NOT_ACTIVATED');
    expect(result.gameTypePolicyStatus).toBe('UNRESOLVED');
    expect(result.scheduleCompletenessEstablished).toBe(false);
    expect(result.scheduleCompletenessBasis).toBe('NOT_ESTABLISHED_BY_VALIDATOR');
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });
});

describe('MLB operational per-game evidence contract - structural validation', () => {
  it('rejects a wrong home team association in the outcome', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: AWAY, awayTeamId: HOME })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(result.conflictingGameIds).toEqual([1001]);
    expect(codes(result, 'ERROR')).toEqual(
      expect.arrayContaining(['IDENTITY_MISMATCH_HOME_TEAM', 'IDENTITY_MISMATCH_AWAY_TEAM']),
    );
  });

  it('rejects an outcome associated with the wrong game', () => {
    const result = validate({
      outcomes: [priorOutcome({ gamePk: 1099 })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(result.unexpectedOutcomeGameIds).toEqual([1099]);
    expect(result.conflictingGameIds).toEqual(expect.arrayContaining([1099]));
    expect(codes(result, 'ERROR')).toContain('UNEXPECTED_OUTCOME_OBSERVATION');
  });

  it('rejects a schedule source season that conflicts with the collection season', () => {
    const result = validate({
      schedule: [priorGame({ sourceSeason: 2025 }), targetEntry()],
      outcomes: [priorOutcome({ sourceSeason: 2026 })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(result.conflictingGameIds).toEqual([1001]);
    expect(codes(result, 'ERROR')).toContain('CONFLICTING_SOURCE_SEASON');
    expect(result.records.find((record) => record.gamePk === 1001)?.sourceSeasonStatus).toBe(
      'CONFLICTING',
    );
  });

  it('rejects an outcome source season that conflicts with the collection season', () => {
    const result = validate({
      outcomes: [priorOutcome({ sourceSeason: 2025 })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('CONFLICTING_SOURCE_SEASON');
  });

  it('represents missing source season evidence explicitly without silently inferring it', () => {
    const result = validate({
      schedule: [priorGame({ sourceSeason: null }), targetEntry()],
      outcomes: [priorOutcome({ sourceSeason: 2026 })],
    });

    const record = result.records.find((entry) => entry.gamePk === 1001);
    expect(record?.sourceSeason).toBeNull();
    expect(record?.sourceSeasonStatus).toBe('MISSING');
    expect(result.missingSourceSeasonGameIds).toEqual([1001]);
    expect(result.unresolvedSourceEvidence).toContain('MISSING_SOURCE_SEASON');
    expect(result.reconciliationStatus).not.toBe('INVALID_OR_CONFLICTING');
  });

  it('rejects duplicate schedule game IDs without silently resolving them', () => {
    const result = validate({
      schedule: [priorGame(), priorGame(), targetEntry()],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(result.conflictingGameIds).toEqual([1001]);
    expect(codes(result, 'ERROR')).toContain('DUPLICATE_SCHEDULE_GAME_ID');
    expect(result.records.filter((record) => record.gamePk === 1001)).toHaveLength(2);
  });

  it('rejects duplicate outcome game IDs without silently choosing one record', () => {
    const result = validate({
      outcomes: [
        priorOutcome(),
        priorOutcome({ homeScore: 2, awayScore: 2, completedAt: new Date('2026-07-10T20:00:00Z') }),
      ],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(result.conflictingGameIds).toEqual([1001]);
    expect(codes(result, 'ERROR')).toContain('DUPLICATE_OUTCOME_GAME_ID');
    const record = result.records.find((entry) => entry.gamePk === 1001);
    expect(record?.hasOutcomeObservation).toBe(false);
    expect(record?.intendedTeamRunsScored).toBeNull();
  });

  it('rejects duplicate schedule records with conflicting team identity rather than resolving them', () => {
    const result = validate({
      schedule: [
        priorGame(),
        priorGame({ homeTeamId: AWAY, awayTeamId: HOME }),
        targetEntry(),
      ],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('DUPLICATE_SCHEDULE_GAME_ID');
    expect(result.records.filter((record) => record.gamePk === 1001)).toHaveLength(2);
  });

  it('reports a missing required outcome observation for a started game', () => {
    const result = validate({
      schedule: [priorGame(), targetEntry()],
      outcomes: [],
    });

    expect(result.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(result.missingRequiredOutcomeGameIds).toEqual([1001]);
    expect(codes(result, 'WARNING')).toContain('MISSING_REQUIRED_OUTCOME_OBSERVATION');
    expect(result.records.find((record) => record.gamePk === 1001)?.hasOutcomeObservation)
      .toBe(false);
  });

  it('does not require an outcome for a future game that cannot be relevant to the cutoff', () => {
    const result = validate({
      schedule: [
        priorGame(),
        priorGame({
          gamePk: 1002,
          officialDate: '2026-07-21',
          scheduledStart: new Date('2026-07-21T17:00:00Z'),
          status: 'UPCOMING',
          acquiredAt: new Date('2026-07-15T18:00:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
    expect(result.missingRequiredOutcomeGameIds).toEqual([]);
    const future = result.records.find((record) => record.gamePk === 1002);
    expect(future?.hasOutcomeObservation).toBe(false);
    expect(future?.temporalClassification).toBe('NO_OBSERVATION');
    expect(future?.diagnostics.some((diagnostic) => diagnostic.code === 'FUTURE_GAME_WITHOUT_OUTCOME'))
      .toBe(true);
  });

  it('treats an unexpected outcome observation as conflicting rather than silently attaching it', () => {
    const result = validate({
      schedule: [priorGame(), targetEntry()],
      outcomes: [priorOutcome(), priorOutcome({ gamePk: 1099, homeScore: 9, awayScore: 9 })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(result.unexpectedOutcomeGameIds).toEqual([1099]);
    expect(codes(result, 'ERROR')).toContain('UNEXPECTED_OUTCOME_OBSERVATION');
  });

  it('preserves missing final scores as missing and reports incomplete outcomes', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeScore: null, awayScore: 3 })],
    });

    expect(result.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(result.incompleteOutcomeGameIds).toEqual([1001]);
    const record = result.records.find((entry) => entry.gamePk === 1001);
    expect(record?.homeScore).toBeNull();
    expect(record?.awayScore).toBe(3);
    expect(record?.intendedTeamRunsScored).toBeNull();
    expect(codes(result, 'WARNING')).toContain('MISSING_FINAL_SCORES');
    expect(codes(result, 'ERROR')).not.toContain('INVALID_OUTCOME_SCORE');
  });

  it('preserves a valid observed zero score distinctly from a missing score', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeScore: 5, awayScore: 0 })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.intendedTeamRunsAllowed).toBe(0);
    expect(record?.intendedTeamRunsAllowed).not.toBeNull();
    expect(record?.awayScore).toBe(0);
    expect(codes(result, 'WARNING')).not.toContain('MISSING_FINAL_SCORES');
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
  });

  const invalidScores: ReadonlyArray<readonly [string, number]> = [
    ['negative', -1],
    ['fractional', 1.5],
    ['non-finite NaN', Number.NaN],
    ['non-finite Infinity', Number.POSITIVE_INFINITY],
  ];

  it.each(invalidScores)('rejects an invalid %s score', (_label, invalidScore) => {
    const result = validate({
      outcomes: malformed<MLBOperationalTeamGameOutcomeObservationV1[]>([
        { ...priorOutcome(), homeScore: invalidScore },
      ]),
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('INVALID_OUTCOME_SCORE');
    expect(result.records.find((record) => record.gamePk === 1001)?.homeScore).toBeNull();
  });

  it('preserves missing innings without inventing a value', () => {
    const result = validate({
      outcomes: [priorOutcome({ innings: null })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.innings).toBeNull();
    expect(codes(result, 'INFO')).toContain('MISSING_INNINGS_PRESERVED');
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
  });

  const invalidInnings: ReadonlyArray<readonly [string, number]> = [
    ['zero', 0],
    ['negative', -1],
    ['fractional', 9.5],
    ['non-finite NaN', Number.NaN],
  ];

  it.each(invalidInnings)('rejects an invalid %s innings value', (_label, invalidInningsValue) => {
    const result = validate({
      outcomes: malformed<MLBOperationalTeamGameOutcomeObservationV1[]>([
        { ...priorOutcome(), innings: invalidInningsValue },
      ]),
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('INVALID_INNINGS');
  });

  it('rejects an invalid official date type without coercing it', () => {
    const badOfficialDateEntry = priorGame(
      malformed<Partial<MLBOperationalTeamGameScheduleEntryV1>>({
        officialDate: 20260710,
      }),
    );
    const result = validate({
      schedule: [badOfficialDateEntry, targetEntry()],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('INVALID_OFFICIAL_DATE');
  });

  it('rejects a non-object schedule entry instead of discarding it silently', () => {
    const result = validate({
      schedule: malformed<MLBOperationalTeamGameScheduleEntryV1[]>([42, priorGame(), targetEntry()]),
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('INVALID_SCHEDULE_ENTRY');
    expect(result.records.some((record) => record.gamePk === 1001)).toBe(true);
  });

  it('rejects invalid schedule team IDs and equal home/away team IDs', () => {
    const zeroTeam = validate({
      schedule: [priorGame({ homeTeamId: 0 }), targetEntry()],
      outcomes: [priorOutcome()],
    });
    expect(zeroTeam.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(zeroTeam, 'ERROR')).toContain('INVALID_SCHEDULE_TEAM_ID');

    const equalTeams = validate({
      schedule: [priorGame({ awayTeamId: HOME }), targetEntry()],
      outcomes: [priorOutcome()],
    });
    expect(equalTeams.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(equalTeams, 'ERROR')).toContain('EQUAL_HOME_AWAY_TEAM_IDS');
  });

  it('rejects an invalid target cutoff that does not precede scheduled start', () => {
    const result = validate({ cutoff: TARGET_START });

    expect(result.inputValid).toBe(false);
    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('CUTOFF_NOT_BEFORE_SCHEDULED_START');
  });

  it('rejects an intended team that is not one of the target teams', () => {
    const result = validate({ intendedTeamId: 999 });

    expect(result.inputValid).toBe(false);
    expect(codes(result, 'ERROR')).toContain('INTENDED_TEAM_NOT_TARGET_TEAM');
  });

  it('rejects duplicate target game IDs and keeps the target out of prior evidence', () => {
    const result = validate({
      schedule: [
        priorGame(),
        targetEntry({ scheduledStart: new Date('2026-07-21T17:00:00Z') }),
        targetEntry({ scheduledStart: new Date('2026-07-22T17:00:00Z') }),
      ],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('DUPLICATE_TARGET_GAME');
    expect(result.targetGameRecord).toBeNull();
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === TARGET_GAME_PK))
      .toBe(false);
  });

  it('reports a missing target schedule entry without inventing target evidence', () => {
    const result = validate({
      schedule: [priorGame()],
      outcomes: [priorOutcome()],
    });

    expect(result.targetGameRecord).toBeNull();
    expect(codes(result, 'WARNING')).toContain('TARGET_GAME_NOT_IN_SCHEDULE');
    expect(gamePkOrder(result.priorGameEvidenceRecords)).toEqual([1001]);
  });

  it('treats a collection with no relevant observations as not externally complete', () => {
    const result = validate({
      schedule: [
        scheduleEntry({
          gamePk: 1001,
          homeTeamId: 220,
          awayTeamId: 221,
          scheduledStart: new Date('2026-07-10T17:00:00Z'),
          acquiredAt: new Date('2026-07-10T18:00:00Z'),
        }),
      ],
      outcomes: [
        outcomeEntry({
          gamePk: 1001,
          homeTeamId: 220,
          awayTeamId: 221,
          completedAt: new Date('2026-07-10T19:30:00Z'),
          acquiredAt: new Date('2026-07-10T19:35:00Z'),
        }),
      ],
    });

    expect(result.reconciliationStatus).toBe('NO_RELEVANT_OBSERVATIONS');
    expect(result.counts.relevantScheduleEntries).toBe(0);
    expect(result.counts.priorGameEvidenceRecords).toBe(0);
    expect(result.scheduleCompletenessEstablished).toBe(false);
    expect(codes(result, 'WARNING')).toContain('NO_RELEVANT_OBSERVATIONS');
  });
});

describe('MLB operational per-game evidence contract - temporal evidence', () => {
  it('classifies completion strictly before the cutoff as pre-cutoff evidence', () => {
    const result = validate({});
    const record = result.priorGameEvidenceRecords[0];

    expect(record.temporalClassification).toBe('STRICTLY_PRE_CUTOFF');
    expect(record.preCutoffEvidenceAvailable).toBe(true);
    expect(result.temporalEvidence.strictlyPreCutoffCount).toBe(1);
    expect(result.temporalEvidence.exactlyAtCutoffCount).toBe(0);
    expect(result.temporalEvidence.postCutoffCount).toBe(0);
  });

  it('classifies completion exactly at the cutoff as exactly-at-cutoff, not strictly pre-cutoff', () => {
    const result = validate({
      schedule: [
        priorGame({
          scheduledStart: new Date('2026-07-16T08:00:00Z'),
          acquiredAt: new Date('2026-07-16T08:30:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome({
          completedAt: CUTOFF,
          acquiredAt: CUTOFF,
        }),
      ],
    });

    const record = result.records.find((entry) => entry.gamePk === 1001);
    expect(record?.temporalClassification).toBe('EXACTLY_AT_CUTOFF');
    expect(record?.preCutoffEvidenceAvailable).toBe(true);
    expect(record).not.toBeUndefined();
    expect(result.priorGameEvidenceRecords.some((entry) => entry.gamePk === 1001)).toBe(false);
    expect(result.temporalEvidence.exactlyAtCutoffCount).toBe(1);
  });

  it('classifies completion after the cutoff as post-cutoff and excludes it from prior evidence', () => {
    const result = validate({
      schedule: [
        priorGame({
          scheduledStart: new Date('2026-07-16T08:00:00Z'),
          acquiredAt: new Date('2026-07-16T08:30:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-16T10:00:00Z'),
          acquiredAt: new Date('2026-07-16T10:05:00Z'),
        }),
      ],
    });

    const record = result.records.find((entry) => entry.gamePk === 1001);
    expect(record?.temporalClassification).toBe('POST_CUTOFF');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(result.priorGameEvidenceRecords.some((entry) => entry.gamePk === 1001)).toBe(false);
    expect(result.temporalEvidence.postCutoffCount).toBe(1);
  });

  it('does not derive completion from scheduled start when completion is missing', () => {
    const result = validate({
      outcomes: [priorOutcome({ completedAt: null })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.completedAtEpochMs).toBeNull();
    expect(record?.temporalClassification).toBe('UNDETERMINED');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(record?.temporalClassification).not.toBe('STRICTLY_PRE_CUTOFF');
    expect(result.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(result.incompleteOutcomeGameIds).toEqual([1001]);
    expect(codes(result, 'WARNING')).toContain('MISSING_FINAL_COMPLETION');
  });

  it('keeps a prospective observation fetched after cutoff out of pre-cutoff evidence', () => {
    const result = validate({
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-10T19:00:00Z'),
          acquiredAt: new Date('2026-07-16T10:00:00Z'),
        }),
      ],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.temporalClassification).toBe('POST_CUTOFF');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(codes(result, 'WARNING')).toContain(
      'PROSPECTIVE_POST_CUTOFF_ACQUISITION_NOT_PRE_CUTOFF',
    );
    expect(result.temporalEvidence.containsPostCutoffAcquisitions).toBe(true);
  });

  it('preserves late historical reconstruction acquisition without labeling it historical availability', () => {
    const result = validate({
      acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-10T19:00:00Z'),
          acquiredAt: new Date('2026-07-16T10:00:00Z'),
        }),
      ],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.temporalClassification).toBe('RECONSTRUCTION_COMPLETION_BEFORE_CUTOFF');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(record?.historicalAvailabilityDemonstrated).toBe(false);
    expect(record?.outcomeAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 16, 10, 0));
    expect(codes(result, 'WARNING')).toContain(
      'HISTORICAL_RECONSTRUCTION_ACQUIRED_AFTER_CUTOFF',
    );
    expect(result.temporalEvidence.historicalAvailabilityDemonstrated).toBe(false);
  });

  it('requires an original acquisition timestamp for prospective available evidence', () => {
    const result = validate({
      outcomes: [priorOutcome({ acquiredAt: null })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('MISSING_ACQUISITION_TIMESTAMP');
    expect(result.records.find((record) => record.gamePk === 1001)?.preCutoffEvidenceAvailable)
      .toBe(false);
  });

  it('preserves a missing historical reconstruction acquisition timestamp without rewriting it', () => {
    const result = validate({
      acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
      outcomes: [priorOutcome({ acquiredAt: null })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.outcomeAcquiredAtEpochMs).toBeNull();
    expect(record?.temporalClassification).toBe('RECONSTRUCTION_COMPLETION_BEFORE_CUTOFF');
    expect(result.reconciliationStatus).not.toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'WARNING')).toContain('MISSING_ACQUISITION_TIMESTAMP');
  });

  it('rejects completion before scheduled start as a contradictory timestamp ordering', () => {
    const result = validate({
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-10T16:00:00Z'),
          acquiredAt: new Date('2026-07-10T16:30:00Z'),
        }),
      ],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('COMPLETION_BEFORE_SCHEDULED_START');
  });

  it('rejects acquisition before completion as a contradictory timestamp ordering', () => {
    const result = validate({
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-10T19:30:00Z'),
          acquiredAt: new Date('2026-07-10T19:00:00Z'),
        }),
      ],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('ACQUISITION_BEFORE_COMPLETION');
  });

  it('rejects provider observation time after acquisition as a contradictory ordering', () => {
    const result = validate({
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-10T19:30:00Z'),
          acquiredAt: new Date('2026-07-10T19:35:00Z'),
          providerObservationTime: new Date('2026-07-10T20:00:00Z'),
        }),
      ],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('PROVIDER_OBSERVATION_AFTER_ACQUISITION');
  });

  it('keeps a suspended game with uncertain completion unresolved rather than deriving completion', () => {
    const result = validate({
      schedule: [
        priorGame({ status: 'SUSPENDED' }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome({
          status: 'SUSPENDED',
          completedAt: null,
          acquiredAt: new Date('2026-07-10T19:00:00Z'),
        }),
      ],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.status).toBe('SUSPENDED');
    expect(record?.completedAtEpochMs).toBeNull();
    expect(record?.temporalClassification).toBe('UNDETERMINED');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(codes(result, 'WARNING')).toContain('SUSPENDED_GAME_UNCERTAIN_COMPLETION');
    expect(result.priorGameEvidenceRecords.some((entry) => entry.gamePk === 1001)).toBe(false);
  });

  it('preserves tied score evidence without finalizing aggregation eligibility', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeScore: 3, awayScore: 3 })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.homeScore).toBe(3);
    expect(record?.awayScore).toBe(3);
    expect(record?.intendedTeamRunsScored).toBe(3);
    expect(record?.intendedTeamRunsAllowed).toBe(3);
    expect(codes(result, 'INFO')).toContain('TIED_SCORE_PRESERVED');
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
  });

  it('keeps a resumed game with uncertain completion unresolved rather than deriving completion', () => {
    const result = validate({
      schedule: [
        priorGame({ status: 'RESUMED' }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome({
          status: 'RESUMED',
          completedAt: null,
          acquiredAt: new Date('2026-07-10T19:00:00Z'),
        }),
      ],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.status).toBe('RESUMED');
    expect(record?.completedAtEpochMs).toBeNull();
    expect(record?.temporalClassification).toBe('UNDETERMINED');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(result.priorGameEvidenceRecords.some((entry) => entry.gamePk === 1001)).toBe(false);
  });

  it('preserves provider observation time independently from acquisition and completion', () => {
    const providerObservationTime = new Date('2026-07-10T19:29:00Z');
    const result = validate({
      outcomes: [
        priorOutcome({
          completedAt: new Date('2026-07-10T19:30:00Z'),
          acquiredAt: new Date('2026-07-10T19:35:00Z'),
          providerObservationTime,
        }),
      ],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.outcomeProviderObservationTimeEpochMs).toBe(
      Date.UTC(2026, 6, 10, 19, 29),
    );
    expect(record?.scheduleProviderObservationTimeEpochMs).toBeNull();
    expect(record?.completedAtEpochMs).toBe(Date.UTC(2026, 6, 10, 19, 30));
    expect(record?.outcomeAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 10, 19, 35));
    expect(record?.outcomeProviderObservationTimeEpochMs).not.toBe(
      record?.outcomeAcquiredAtEpochMs,
    );
  });

  it('preserves a schedule-only provider observation time when no outcome exists', () => {
    const scheduleProviderObservationTime = new Date('2026-07-15T17:00:00Z');
    const result = validate({
      schedule: [
        priorGame(),
        targetEntry({ providerObservationTime: scheduleProviderObservationTime }),
      ],
      outcomes: [priorOutcome()],
    });
    const target = result.targetGameRecord;

    expect(target?.scheduleProviderObservationTimeEpochMs).toBe(
      Date.UTC(2026, 6, 15, 17, 0),
    );
    expect(target?.outcomeProviderObservationTimeEpochMs).toBeNull();
  });

  it('preserves a last-play completion source without claiming provider publication or availability', () => {
    const result = validate({
      acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
      outcomes: [priorOutcome({ completedAtSource: 'last_played_game' })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.completedAtSource).toBe('last_played_game');
    expect(record?.historicalAvailabilityDemonstrated).toBe(false);
    expect(codes(result, 'INFO')).toContain(
      'HISTORICAL_RECONSTRUCTION_NOT_DEMONSTRATED_AVAILABILITY',
    );
  });

  it('classifies a reconstruction completion exactly at the cutoff separately from strictly pre-cutoff', () => {
    const result = validate({
      acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
      schedule: [
        priorGame({
          scheduledStart: new Date('2026-07-16T08:00:00Z'),
          acquiredAt: new Date('2026-07-16T08:30:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [priorOutcome({ completedAt: CUTOFF, acquiredAt: CUTOFF })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.temporalClassification).toBe('RECONSTRUCTION_COMPLETION_AT_CUTOFF');
    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(result.priorGameEvidenceRecords.some((entry) => entry.gamePk === 1001)).toBe(false);
  });
});

describe('MLB operational per-game evidence contract - coverage and completeness', () => {
  it('does not treat a caller expected game count as proof of completeness', () => {
    const complete = validate({ expectedGameCount: 5 });
    expect(complete.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
    expect(complete.scheduleCompletenessEstablished).toBe(false);
    expect(codes(complete, 'WARNING')).toContain(
      'EXPECTED_GAME_COUNT_NOT_EQUAL_TO_SUPPLIED_ENTRIES',
    );

    const incomplete = validate({
      expectedGameCount: 2,
      schedule: [priorGame(), priorGame({ gamePk: 1002, scheduledStart: new Date('2026-07-11T17:00:00Z') }), targetEntry()],
      outcomes: [priorOutcome()],
    });
    expect(incomplete.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(incomplete.missingRequiredOutcomeGameIds).toEqual([1002]);
  });

  it('does not treat an empty collection as proof of a complete empty season', () => {
    const result = validate({ schedule: [], outcomes: [] });

    expect(result.reconciliationStatus).toBe('NO_RELEVANT_OBSERVATIONS');
    expect(result.records).toHaveLength(0);
    expect(result.scheduleCompletenessEstablished).toBe(false);
    expect(codes(result, 'WARNING')).toContain(
      'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON',
    );
    expect(codes(result, 'WARNING')).toContain('TARGET_GAME_NOT_IN_SCHEDULE');
  });

  it('distinguishes internal reconciliation from external schedule completeness', () => {
    const result = validate({});

    expect(result.internallyReconciled).toBe(true);
    expect(result.scheduleCompletenessEstablished).toBe(false);
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
    expect(codes(result, 'INFO')).toContain(
      'INTERNAL_RECONCILIATION_IS_NOT_EXTERNAL_COMPLETENESS',
    );
    expect(codes(result, 'INFO')).toContain('SCHEDULE_COMPLETENESS_NOT_ESTABLISHED');
  });

  it('reports a collection with no relevant observations without claiming completeness', () => {
    const result = validate({
      schedule: [
        scheduleEntry({
          gamePk: 1001,
          homeTeamId: 220,
          awayTeamId: 221,
          scheduledStart: new Date('2026-07-10T17:00:00Z'),
          acquiredAt: new Date('2026-07-10T18:00:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [
        outcomeEntry({
          gamePk: 1001,
          homeTeamId: 220,
          awayTeamId: 221,
          completedAt: new Date('2026-07-10T19:30:00Z'),
          acquiredAt: new Date('2026-07-10T19:35:00Z'),
        }),
      ],
    });

    expect(result.reconciliationStatus).toBe('NO_RELEVANT_OBSERVATIONS');
    expect(result.counts.relevantScheduleEntries).toBe(1);
    expect(result.counts.priorGameEvidenceRecords).toBe(0);
    expect(result.scheduleCompletenessEstablished).toBe(false);
  });

  it('preserves an undeclared schedule query scope as unresolved, not as completeness', () => {
    const result = validate({ scheduleQueryScope: null });

    expect(codes(result, 'WARNING')).toContain('SCHEDULE_QUERY_SCOPE_UNDECLARED');
    expect(result.scheduleCompletenessEstablished).toBe(false);
    expect(result.context.scheduleQueryScope).toBeNull();
  });

  it('represents an unresolved season source without asserting season provenance', () => {
    const result = validate({ seasonSource: 'UNKNOWN' });

    expect(codes(result, 'WARNING')).toContain('SEASON_SOURCE_UNRESOLVED');
    expect(result.context.seasonEstablished).toBe(false);
    expect(result.context.season).toBe(2026);
  });

  it('warns when the expected game count differs from the supplied entries', () => {
    const result = validate({ expectedGameCount: 9 });

    expect(codes(result, 'WARNING')).toContain(
      'EXPECTED_GAME_COUNT_NOT_EQUAL_TO_SUPPLIED_ENTRIES',
    );
    expect(result.scheduleCompletenessEstablished).toBe(false);
  });
});

describe('MLB operational per-game evidence contract - provenance and orientation', () => {
  it('uses authoritative scores when a caller team-oriented label disagrees', () => {
    const result = validate({
      outcomes: [
        priorOutcome({
          teamScoresByTeamId: [{ teamId: HOME, runs: 99 }],
        }),
      ],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.intendedTeamRunsScored).toBe(5);
    expect(record?.intendedTeamRunsAllowed).toBe(3);
    expect(codes(result, 'WARNING')).toContain(
      'TEAM_SCORE_LABEL_MISMATCH_AUTHORITATIVE_ORIENTATION_USED',
    );
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
  });

  it('matches an outcome with partial team IDs by gamePk and keeps orientation from the schedule', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: HOME, awayTeamId: null })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record).toBeDefined();
    expect(record?.intendedTeamRunsScored).toBe(5);
    expect(record?.intendedTeamRunsAllowed).toBe(3);
    expect(codes(result, 'WARNING')).toContain('OUTCOME_TEAM_IDS_PARTIAL');
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
  });

  it('matches an outcome with unknown team IDs by gamePk and keeps orientation from the schedule', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: null, awayTeamId: null })],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record).toBeDefined();
    expect(record?.intendedTeamRunsScored).toBe(5);
    expect(record?.intendedTeamRunsAllowed).toBe(3);
    expect(codes(result, 'INFO')).toContain('OUTCOME_TEAM_IDS_UNKNOWN');
    expect(result.reconciliationStatus).toBe('INTERNALLY_RECONCILED');
  });

  it('does not treat a present source reference as proof of acquisition or authenticity', () => {
    const result = validate({
      outcomes: [priorOutcome({ outcomeSource: 'feed/live', acquiredAt: null })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('MISSING_ACQUISITION_TIMESTAMP');
    expect(result.records.some((record) => record.outcomeSource === 'feed/live')).toBe(true);
  });

  it('preserves an invalid score as missing in normalized output while rejecting the collection', () => {
    const result = validate({
      outcomes: malformed<MLBOperationalTeamGameOutcomeObservationV1[]>([
        { ...priorOutcome(), awayScore: -4 },
      ]),
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.awayScore).toBeNull();
    expect(record?.intendedTeamRunsAllowed).toBeNull();
    expect(codes(result, 'ERROR')).toContain('INVALID_OUTCOME_SCORE');
  });
});

describe('MLB operational per-game evidence contract - determinism and immutability', () => {
  it('returns deterministic output for repeated calls on the same input', () => {
    const originalInput = baseCollection({
      schedule: [
        priorGame(),
        priorGame({
          gamePk: 1002,
          officialDate: '2026-07-11',
          scheduledStart: new Date('2026-07-11T17:00:00Z'),
          acquiredAt: new Date('2026-07-11T18:00:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome(),
        priorOutcome({
          gamePk: 1002,
          completedAt: new Date('2026-07-11T19:00:00Z'),
          acquiredAt: new Date('2026-07-11T19:05:00Z'),
        }),
      ],
    });

    const first = validateMLBOperationalTeamGameCollectionV1(originalInput);
    const second = validateMLBOperationalTeamGameCollectionV1(originalInput);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('returns equivalent output when input array order changes', () => {
    const original = validate({
      schedule: [
        priorGame(),
        priorGame({
          gamePk: 1002,
          officialDate: '2026-07-11',
          scheduledStart: new Date('2026-07-11T17:00:00Z'),
          acquiredAt: new Date('2026-07-11T18:00:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [
        priorOutcome(),
        priorOutcome({
          gamePk: 1002,
          completedAt: new Date('2026-07-11T19:00:00Z'),
          acquiredAt: new Date('2026-07-11T19:05:00Z'),
        }),
      ],
    });

    const reordered = validateMLBOperationalTeamGameCollectionV1({
      ...baseCollection({
        schedule: [
          targetEntry(),
          priorGame({
            gamePk: 1002,
            officialDate: '2026-07-11',
            scheduledStart: new Date('2026-07-11T17:00:00Z'),
            acquiredAt: new Date('2026-07-11T18:00:00Z'),
          }),
          priorGame(),
        ],
        outcomes: [
          priorOutcome({
            gamePk: 1002,
            completedAt: new Date('2026-07-11T19:00:00Z'),
            acquiredAt: new Date('2026-07-11T19:05:00Z'),
          }),
          priorOutcome(),
        ],
      }),
    });

    expect(JSON.stringify(reordered)).toBe(JSON.stringify(original));
  });

  it('does not mutate deep-frozen input and returns a deeply frozen result', () => {
    const input = deepFreeze(baseCollection({}));
    const snapshot = JSON.stringify(input);

    const result = validateMLBOperationalTeamGameCollectionV1(input);

    expect(JSON.stringify(input)).toBe(snapshot);
    expect(Object.isFrozen(input)).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.records)).toBe(true);
    expect(Object.isFrozen(result.records[0])).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);
    expect(Object.isFrozen(result.priorGameEvidenceRecords)).toBe(true);
  });

  it('rejects invalid top-level input with a deterministic structural result', () => {
    const notObject = validateMLBOperationalTeamGameCollectionV1(
      malformed<unknown>(null),
    );
    expect(notObject.inputValid).toBe(false);
    expect(notObject.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(notObject, 'ERROR')).toContain('INVALID_INPUT');

    const wrongVersion = validateMLBOperationalTeamGameCollectionV1(
      malformed<MLBOperationalTeamGameCollectionInputV1>({
        ...baseCollection({}),
        contractVersion: 'some-other-contract',
      }),
    );
    expect(wrongVersion.inputValid).toBe(false);
    expect(codes(wrongVersion, 'ERROR')).toContain('INVALID_CONTRACT_VERSION');
  });
});

describe('MLB operational per-game evidence contract - target identity hardening', () => {
  it('rejects a target schedule record whose home team differs from the declared target', () => {
    const result = validate({
      schedule: [priorGame(), targetEntry({ homeTeamId: 999 })],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('TARGET_IDENTITY_MISMATCH_HOME_TEAM');
    expect(result.targetGameRecord).toBeNull();
    expect(result.counts.targetGameRecordPresent).toBe(false);
  });

  it('rejects a target schedule record whose away team differs from the declared target', () => {
    const result = validate({
      schedule: [priorGame(), targetEntry({ awayTeamId: 999 })],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('TARGET_IDENTITY_MISMATCH_AWAY_TEAM');
    expect(result.targetGameRecord).toBeNull();
    expect(result.counts.targetGameRecordPresent).toBe(false);
  });

  it('rejects a target schedule record whose scheduled start differs from the declared target context', () => {
    const result = validate({
      schedule: [priorGame(), targetEntry({ scheduledStart: new Date('2026-07-25T17:00:00Z') })],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('TARGET_SCHEDULED_START_MISMATCH');
    expect(result.targetGameRecord).toBeNull();
    expect(result.counts.targetGameRecordPresent).toBe(false);
  });
});

describe('MLB operational per-game evidence contract - temporal and status hardening', () => {
  it('rejects a schedule provider update that follows schedule acquisition', () => {
    const result = validate({
      schedule: [
        priorGame({ providerObservationTime: new Date('2026-07-10T18:30:00Z') }),
        targetEntry(),
      ],
      outcomes: [priorOutcome()],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('PROVIDER_OBSERVATION_AFTER_ACQUISITION');
  });

  it('rejects a FINAL outcome that is missing its completion timestamp', () => {
    const result = validate({ outcomes: [priorOutcome({ completedAt: null })] });

    expect(result.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(codes(result, 'WARNING')).toContain('MISSING_FINAL_COMPLETION');
    expect(result.incompleteOutcomeGameIds).toEqual([1001]);
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('does not treat a LIVE outcome with scores and completion as validated prior-game evidence', () => {
    const result = validate({
      schedule: [priorGame({ status: 'LIVE' }), targetEntry()],
      outcomes: [priorOutcome({ status: 'LIVE' })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('NON_FINAL_STATUS_WITH_COMPLETION');
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('does not treat an unknown outcome status with scores and completion as validated prior-game evidence', () => {
    const result = validate({
      outcomes: [priorOutcome({ status: 'SOME_UNRECOGNIZED_STATUS' })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('NON_FINAL_STATUS_WITH_COMPLETION');
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('does not treat a SUSPENDED outcome with scores and completion as validated prior-game evidence', () => {
    const result = validate({
      schedule: [priorGame({ status: 'SUSPENDED' }), targetEntry()],
      outcomes: [priorOutcome({ status: 'SUSPENDED' })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('NON_FINAL_STATUS_WITH_COMPLETION');
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('rejects a SUSPENDED outcome paired with a FINAL schedule status', () => {
    const result = validate({
      schedule: [priorGame({ status: 'FINAL' }), targetEntry()],
      outcomes: [priorOutcome({ status: 'SUSPENDED' })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('CONTRADICTORY_SCHEDULE_OUTCOME_STATUS');
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('rejects a FINAL outcome paired with a non-FINAL schedule status', () => {
    const result = validate({
      schedule: [priorGame({ status: 'UPCOMING' }), targetEntry()],
      outcomes: [priorOutcome({ status: 'FINAL' })],
    });

    expect(result.reconciliationStatus).toBe('INVALID_OR_CONFLICTING');
    expect(codes(result, 'ERROR')).toContain('CONTRADICTORY_SCHEDULE_OUTCOME_STATUS');
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('keeps an incomplete FINAL outcome out of prior-game evidence', () => {
    const result = validate({ outcomes: [priorOutcome({ homeScore: null })] });

    expect(result.incompleteOutcomeGameIds).toEqual([1001]);
    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
  });

  it('does not treat a pre-cutoff completion as pre-cutoff evidence when the schedule was acquired after cutoff', () => {
    const result = validate({
      schedule: [
        priorGame({ acquiredAt: new Date('2026-07-16T10:00:00Z') }),
        targetEntry(),
      ],
      outcomes: [priorOutcome()],
    });
    const record = result.records.find((entry) => entry.gamePk === 1001);

    expect(record?.preCutoffEvidenceAvailable).toBe(false);
    expect(result.priorGameEvidenceRecords.some((entry) => entry.gamePk === 1001)).toBe(false);
  });
});

describe('MLB operational per-game evidence contract - immutable output timestamps', () => {
  const requireDate = (value: Date | null, label: string): Date => {
    if (value === null) {
      throw new Error(`expected ${label}`);
    }
    return value;
  };

  const collectDates = (value: unknown): Date[] => {
    if (value instanceof Date) {
      return [value];
    }
    if (Array.isArray(value)) {
      return value.flatMap(collectDates);
    }
    if (value !== null && typeof value === 'object') {
      return Object.values(value as Record<string, unknown>).flatMap(collectDates);
    }
    return [];
  };

  it('exposes only immutable epoch-millisecond timestamps and no Date instances', () => {
    const result = validate({});

    expect(collectDates(result)).toEqual([]);
    const prior = result.priorGameEvidenceRecords[0];
    if (prior === undefined || prior === null) {
      throw new Error('expected a prior-game evidence record');
    }
    expect(prior.completedAtEpochMs).toBe(Date.UTC(2026, 6, 10, 19, 30));
    expect(prior.scheduleAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 10, 18, 0));
    expect(prior.outcomeAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 10, 19, 35));
    expect(prior.scheduledStartEpochMs).toBe(Date.UTC(2026, 6, 10, 17, 0));
    expect(result.context.cutoffEpochMs).toBe(Date.UTC(2026, 6, 16, 9, 0));
    expect(result.context.scheduledStartEpochMs).toBe(Date.UTC(2026, 6, 20, 17, 0));
  });

  it('cannot be changed by mutating original input Dates after validation', () => {
    const input = baseCollection({
      schedule: [
        priorGame({ providerObservationTime: new Date('2026-07-10T17:30:00Z') }),
        targetEntry(),
      ],
    });
    const result = validateMLBOperationalTeamGameCollectionV1(input);
    const snapshot = JSON.stringify(result);
    const prior = result.priorGameEvidenceRecords[0];
    if (prior === undefined || prior === null) {
      throw new Error('expected a prior-game evidence record');
    }

    requireDate(input.cutoff, 'cutoff').setTime(Date.UTC(2035, 0, 1));
    requireDate(input.scheduledStart, 'scheduledStart').setTime(Date.UTC(2036, 0, 1));
    requireDate(input.schedule[0].scheduledStart, 'schedule scheduledStart')
      .setTime(Date.UTC(2037, 0, 1));
    requireDate(input.schedule[0].acquiredAt, 'schedule acquiredAt')
      .setTime(Date.UTC(2038, 0, 1));
    requireDate(input.schedule[0].providerObservationTime, 'schedule providerObservationTime')
      .setTime(Date.UTC(2039, 0, 1));
    requireDate(input.outcomes[0].completedAt, 'outcome completedAt')
      .setTime(Date.UTC(2040, 0, 1));
    requireDate(input.outcomes[0].acquiredAt, 'outcome acquiredAt')
      .setTime(Date.UTC(2041, 0, 1));

    expect(JSON.stringify(result)).toBe(snapshot);
    expect(prior.completedAtEpochMs).toBe(Date.UTC(2026, 6, 10, 19, 30));
    expect(prior.scheduleAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 10, 18, 0));
    expect(prior.outcomeAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 10, 19, 35));
    expect(result.context.cutoffEpochMs).toBe(Date.UTC(2026, 6, 16, 9, 0));
  });
});

describe('MLB operational per-game evidence contract - collection provenance and identity', () => {
  it('preserves collection-level schedule provenance, including for an empty collection', () => {
    const result = validate({ schedule: [], outcomes: [] });

    expect(result.context.scheduleSource).toBe('schedule-api');
    expect(result.context.scheduleAcquiredAtEpochMs).toBe(Date.UTC(2026, 6, 16, 8, 0));
    expect(result.records).toHaveLength(0);
    expect(result.scheduleCompletenessEstablished).toBe(false);
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });

  it('warns when collection-level schedule provenance is not declared', () => {
    const result = validate({ scheduleSource: null, scheduleAcquiredAt: null });

    expect(result.context.scheduleSource).toBeNull();
    expect(result.context.scheduleAcquiredAtEpochMs).toBeNull();
    expect(codes(result, 'WARNING')).toContain('SCHEDULE_COLLECTION_PROVENANCE_NOT_DECLARED');
    expect(result.unresolvedSourceEvidence).toContain(
      'SCHEDULE_COLLECTION_PROVENANCE_NOT_DECLARED',
    );
  });

  it('does not claim fully verified team-side identity when outcome team IDs are partial', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: HOME, awayTeamId: null })],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
    expect(result.teamSideIdentity.partialOrUnknownOutcomeTeamIdGameIds).toEqual([1001]);
    expect(codes(result, 'WARNING')).toContain('TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED');
  });

  it('claims fully verified team-side identity when every relevant outcome has a complete team pair', () => {
    const result = validate({});

    expect(result.teamSideIdentity.fullyVerified).toBe(true);
    expect(result.teamSideIdentity.partialOrUnknownOutcomeTeamIdGameIds).toEqual([]);
  });
});

describe('MLB operational per-game evidence contract - identity scope and prior-game fail-closed guard', () => {
  it('does not claim fully verified team-side identity for an empty collection', () => {
    const result = validate({ schedule: [], outcomes: [] });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('does not claim fully verified team-side identity when there are no matched relevant outcomes', () => {
    const result = validate({
      schedule: [targetEntry()],
      outcomes: [],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('does not claim fully verified team-side identity when a relevant game has a conflicting home/away identity', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: AWAY, awayTeamId: HOME })],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('does not claim fully verified team-side identity for duplicate schedule game IDs', () => {
    const result = validate({
      schedule: [priorGame(), priorGame(), targetEntry()],
      outcomes: [priorOutcome()],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('does not claim fully verified team-side identity for duplicate outcome game IDs', () => {
    const result = validate({
      outcomes: [
        priorOutcome(),
        priorOutcome({ homeScore: 2, awayScore: 2, completedAt: new Date('2026-07-10T20:00:00Z') }),
      ],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('does not claim fully verified team-side identity when the collection-level target identity is invalid', () => {
    const result = validate({
      schedule: [priorGame(), targetEntry({ homeTeamId: 999 })],
      outcomes: [priorOutcome()],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('does not claim fully verified team-side identity when a required relevant outcome is unresolved', () => {
    const result = validate({
      schedule: [
        priorGame(),
        priorGame({
          gamePk: 1002,
          officialDate: '2026-07-11',
          scheduledStart: new Date('2026-07-11T17:00:00Z'),
          acquiredAt: new Date('2026-07-11T18:00:00Z'),
        }),
        targetEntry(),
      ],
      outcomes: [priorOutcome()],
    });

    expect(result.teamSideIdentity.fullyVerified).toBe(false);
  });

  it('excludes a duplicate schedule game ID from prior-game evidence while preserving the raw record', () => {
    const result = validate({
      schedule: [priorGame(), priorGame(), targetEntry()],
      outcomes: [priorOutcome()],
    });

    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
    expect(result.records.filter((record) => record.gamePk === 1001)).toHaveLength(2);
    expect(codes(result, 'WARNING')).toContain('PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED');
  });

  it('excludes an identity-contradicting outcome from prior-game evidence while preserving the raw record', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: AWAY, awayTeamId: HOME })],
    });

    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
    expect(result.records.some((record) => record.gamePk === 1001)).toBe(true);
    expect(codes(result, 'WARNING')).toContain('PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED');
  });

  it('excludes a record with a structural ERROR from prior-game evidence while preserving the raw record', () => {
    const result = validate({
      outcomes: [priorOutcome({ innings: 0 })],
    });

    expect(result.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
    expect(result.records.some((record) => record.gamePk === 1001)).toBe(true);
    expect(codes(result, 'WARNING')).toContain('PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED');
  });

  it('excludes partial or unknown outcome team-side identity from prior-game evidence', () => {
    const partial = validate({
      outcomes: [priorOutcome({ homeTeamId: HOME, awayTeamId: null })],
    });
    expect(partial.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
    expect(codes(partial, 'WARNING')).toContain('PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED');

    const unknown = validate({
      outcomes: [priorOutcome({ homeTeamId: null, awayTeamId: null })],
    });
    expect(unknown.priorGameEvidenceRecords.some((record) => record.gamePk === 1001)).toBe(false);
    expect(codes(unknown, 'WARNING')).toContain('PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED');
  });

  it('does not silently treat a filtered prior subset as a complete collection', () => {
    const result = validate({
      outcomes: [priorOutcome({ homeTeamId: HOME, awayTeamId: null })],
    });

    expect(result.counts.priorGameEvidenceRecords).toBe(0);
    expect(result.records.some((record) => record.gamePk === 1001)).toBe(true);
    expect(codes(result, 'WARNING')).toContain('PRIOR_GAME_EVIDENCE_FAIL_CLOSED_EXCLUDED');
  });
});