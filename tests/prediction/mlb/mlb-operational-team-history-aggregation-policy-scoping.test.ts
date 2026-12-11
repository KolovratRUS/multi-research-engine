import { describe, expect, it } from 'vitest';
import {
  aggregateMLBOperationalTeamHistoryV1,
  type MLBOperationalTeamHistoryAggregationInputV1,
  type MLBOperationalTeamHistoryAggregationResultV1,
} from '@/prediction/mlb/mlb-operational-team-history-aggregation-v1';
import {
  MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
  validateMLBOperationalTeamGameCollectionV1,
  type MLBOperationalTeamGameCollectionInputV1,
  type MLBOperationalTeamGameOutcomeObservationV1,
  type MLBOperationalTeamGameScheduleEntryV1,
} from '@/prediction/mlb/mlb-operational-team-game-evidence-v1';

const HOME = 110;
const AWAY = 111;
const TARGET_GAME_PK = 900;
const CUTOFF = new Date('2026-07-16T09:00:00.000Z');
const TARGET_START = new Date('2026-07-20T17:00:00.000Z');
const R_ONLY = 'REGULAR_SEASON_ONLY_EXPERIMENT' as const;
const R_AND_S = 'REGULAR_AND_SPRING_EXPERIMENT' as const;
const UNRESTRICTED = 'UNRESTRICTED_HISTORICAL_EXPERIMENT' as const;

interface PriorSpec {
  readonly gamePk: number;
  readonly day: string;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly innings?: number | null;
  readonly gameType?: string | null;
  readonly status?: string;
  readonly completedAt?: Date | null;
  readonly completedAtSource?: string | null;
  readonly scheduleAcquiredAt?: Date;
  readonly outcomeAcquiredAt?: Date;
  readonly providerSequence?: number | null;
  readonly rescheduledFromGamePk?: number | null;
  readonly sourceSeason?: number | null;
  readonly doubleHeader?: string | null;
  readonly gameNumber?: number | null;
}

interface PriorGamePair {
  readonly schedule: MLBOperationalTeamGameScheduleEntryV1;
  readonly outcome: MLBOperationalTeamGameOutcomeObservationV1;
}

function priorGame(spec: PriorSpec): PriorGamePair {
  const scheduledStart = new Date(`${spec.day}T17:00:00.000Z`);
  const completedAt =
    spec.completedAt === undefined
      ? new Date(`${spec.day}T19:30:00.000Z`)
      : spec.completedAt;
  const scheduleAcquiredAt =
    spec.scheduleAcquiredAt ?? new Date(`${spec.day}T18:00:00.000Z`);
  const outcomeAcquiredAt =
    spec.outcomeAcquiredAt ?? new Date(`${spec.day}T19:35:00.000Z`);

  const schedule: MLBOperationalTeamGameScheduleEntryV1 = {
    gamePk: spec.gamePk,
    homeTeamId: HOME,
    awayTeamId: AWAY,
    sourceSeason: spec.sourceSeason === undefined ? 2026 : spec.sourceSeason,
    rawGameType: spec.gameType === undefined ? 'R' : spec.gameType,
    officialDate: spec.day,
    scheduledStart,
    status: spec.status ?? 'FINAL',
    scheduleSource: 'schedule-api',
    acquiredAt: scheduleAcquiredAt,
    providerObservationTime: null,
    providerSequence: spec.providerSequence ?? null,
    doubleHeader: spec.doubleHeader ?? null,
    gameNumber: spec.gameNumber ?? null,
    rescheduledFromGamePk: spec.rescheduledFromGamePk ?? null,
  };

  const outcome: MLBOperationalTeamGameOutcomeObservationV1 = {
    gamePk: spec.gamePk,
    homeTeamId: HOME,
    awayTeamId: AWAY,
    sourceSeason: spec.sourceSeason === undefined ? 2026 : spec.sourceSeason,
    status: spec.status ?? 'FINAL',
    homeScore: spec.homeScore,
    awayScore: spec.awayScore,
    teamScoresByTeamId: null,
    innings: spec.innings === undefined ? 9 : spec.innings,
    inningsMeasurementSource: 'provider',
    completedAt,
    completedAtSource:
      spec.completedAtSource === undefined
        ? 'LAST_COMPLETED_PLAY_END'
        : spec.completedAtSource,
    outcomeSource: 'feed/live',
    acquiredAt: outcomeAcquiredAt,
    providerObservationTime: null,
  };

  return { schedule, outcome };
}

function targetEntry(): MLBOperationalTeamGameScheduleEntryV1 {
  return {
    gamePk: TARGET_GAME_PK,
    homeTeamId: HOME,
    awayTeamId: AWAY,
    sourceSeason: 2026,
    rawGameType: 'R',
    officialDate: '2026-07-20',
    scheduledStart: TARGET_START,
    status: 'UPCOMING',
    scheduleSource: 'schedule-api',
    acquiredAt: new Date('2026-07-15T18:00:00.000Z'),
    providerObservationTime: null,
    providerSequence: null,
    rescheduledFromGamePk: null,
  };
}

function collection(
  priors: readonly PriorGamePair[],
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
    acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
    scheduleQueryScope: '2026-07-01/2026-07-31',
    expectedGameCount: null,
    scheduleSource: 'schedule-api',
    scheduleAcquiredAt: new Date('2026-07-16T08:00:00.000Z'),
    schedule: [...priors.map((prior) => prior.schedule), targetEntry()],
    outcomes: [...priors.map((prior) => prior.outcome)],
    ...overrides,
  };
}

function run(
  inputCollection: MLBOperationalTeamGameCollectionInputV1,
  policy: string,
): MLBOperationalTeamHistoryAggregationResultV1 {
  const input = {
    collection: inputCollection,
    gameTypePolicy: policy,
  } as MLBOperationalTeamHistoryAggregationInputV1;
  return aggregateMLBOperationalTeamHistoryV1(input);
}

function blockedCodes(
  result: MLBOperationalTeamHistoryAggregationResultV1,
): readonly string[] {
  return result.blockedReasons.map((reason) => reason.code);
}

function ledgerFor(
  result: MLBOperationalTeamHistoryAggregationResultV1,
  gamePk: number,
) {
  return result.populationReconciliation.observations.find(
    (observation) => observation.gamePk === gamePk,
  );
}

describe('Hypothesis C policy scoping and positive population reconciliation', () => {
  it.each(['identity conflict', 'missing season', 'missing team identity', 'missing start', 'missing schedule provenance'])(
    'does not use a spring policy exclusion to hide %s', (defect) => {
      const regular = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
      const spring = priorGame({ gamePk: 1002, day: '2026-03-08', gameType: 'S', homeScore: 4, awayScore: 1 });
      const schedule = { ...spring.schedule,
        sourceSeason: defect === 'missing season' ? null : spring.schedule.sourceSeason,
        homeTeamId: defect === 'missing team identity' ? 0 : spring.schedule.homeTeamId,
        scheduledStart: defect === 'missing start' ? null : spring.schedule.scheduledStart,
        scheduleSource: defect === 'missing schedule provenance' ? null : spring.schedule.scheduleSource,
      };
      const input = collection([], {
        schedule: [regular.schedule, schedule, targetEntry()],
        outcomes: defect === 'identity conflict'
          ? [regular.outcome, { ...spring.outcome, awayTeamId: 999 }]
          : [regular.outcome],
      });
      const result = run(input, R_ONLY);
      expect(result.aggregationStatus).toBe('BLOCKED');
      expect(result.aggregate).toBeNull();
      expect(ledgerFor(result, 1002)?.classification).toBe('UNRESOLVED_EVIDENCE_DEFECT');
      expect(result.validatorDiagnostics).toEqual(validateMLBOperationalTeamGameCollectionV1(input).diagnostics);
    },
  );

  it.each([
    [{ sourceSeason: 2025 }, 'CONFLICTING_SOURCE_SEASON'],
    [{ rawGameType: 'S' }, 'DUPLICATE_SCHEDULE_GAME_ID'],
    [{ scheduledStart: new Date(NaN) }, 'INVALID_SCHEDULE_TIMESTAMP'],
  ] as const)('blocks and retains both sequence-bearing duplicates when the first has %j', (change, code) => {
    const game = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const input = collection([], {
      schedule: [{ ...game.schedule, providerSequence: 1, ...change }, { ...game.schedule, providerSequence: 2 }, targetEntry()],
      outcomes: [game.outcome],
    });
    const result = run(input, UNRESTRICTED);
    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(ledgerFor(result, 1001)?.retainedScheduleObservationIndex).toBeNull();
    expect(ledgerFor(result, 1001)?.observations.map(({ kind, index }) => [kind, index])).toEqual([
      ['SCHEDULE', 0], ['SCHEDULE', 1], ['OUTCOME', 0],
    ]);
    expect(result.validatorDiagnostics).toContainEqual(expect.objectContaining({ code, severity: 'ERROR' }));
  });

  it('accounts for duplicate outcomes, unexpected outcomes and malformed slots separately', () => {
    const game = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const input = collection([], {
      schedule: [null, game.schedule, targetEntry()] as unknown as MLBOperationalTeamGameCollectionInputV1['schedule'],
      outcomes: [game.outcome, game.outcome, { ...game.outcome, gamePk: 1002 }, false] as unknown as MLBOperationalTeamGameCollectionInputV1['outcomes'],
    });
    const result = run(input, UNRESTRICTED);
    expect(result.aggregate).toBeNull();
    expect(result.populationReconciliation).toMatchObject({
      scopedStatus: 'BLOCKED', rawObservationCount: 7, uniqueGameCount: 3,
      rawScheduleObservationCount: 3, rawOutcomeObservationCount: 4,
      duplicateObservationCount: 1, unaccountedObservationCount: 0, unresolvedEvidenceDefectCount: 4,
      duplicateRepresentationCount: 1,
    });
    const refs = result.populationReconciliation.observations.flatMap((entry) =>
      entry.observations.map((observation) => `${observation.kind}:${observation.index}`),
    );
    expect(refs.sort()).toEqual(['OUTCOME:0', 'OUTCOME:1', 'OUTCOME:2', 'OUTCOME:3', 'SCHEDULE:0', 'SCHEDULE:1', 'SCHEDULE:2']);
    expect(result.populationReconciliation.observations.filter((entry) => entry.gamePk === null)).toHaveLength(2);
    expect(ledgerFor(result, 1001)?.retainedOutcomeObservationIndex).toBeNull();
    expect(ledgerFor(result, 1002)?.classification).toBe('UNRESOLVED_EVIDENCE_DEFECT');
    expect(result.validatorDiagnostics.map(({ code }) => code)).toEqual(expect.arrayContaining([
      'INVALID_SCHEDULE_ENTRY', 'INVALID_OUTCOME_ENTRY', 'DUPLICATE_OUTCOME_GAME_ID', 'UNEXPECTED_OUTCOME_OBSERVATION',
    ]));
  });

  it('keeps raw indexes when collection-level validation fails before normalization', () => {
    const game = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const input = collection([game], { cutoff: TARGET_START });
    const result = run(input, UNRESTRICTED);
    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.populationReconciliation).toMatchObject({
      scopedStatus: 'BLOCKED', rawObservationCount: 3, uniqueGameCount: 2,
      unaccountedObservationCount: 0, unresolvedEvidenceDefectCount: 2,
    });
    expect(ledgerFor(result, 1001)?.observations).toEqual([
      expect.objectContaining({ kind: 'SCHEDULE', index: 0, role: 'UNRESOLVED' }),
      expect.objectContaining({ kind: 'OUTCOME', index: 0, role: 'UNRESOLVED' }),
    ]);
    expect(result.validatorDiagnostics).toEqual(validateMLBOperationalTeamGameCollectionV1(input).diagnostics);
  });

  it.each(['SUSPENDED', 'UNKNOWN', 'Completed Early'])('does not promote %s to a completed C candidate', (status) => {
    const game = priorGame({ gamePk: 1001, day: '2026-07-10', status, homeScore: null, awayScore: null, completedAt: null });
    const result = run(collection([game]), UNRESTRICTED);
    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(ledgerFor(result, 1001)?.classification).toBe('UNRESOLVED_EVIDENCE_DEFECT');
  });

  it.each([
    [{ homeTeamId: null }, 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED'],
    [{ homeTeamId: null, awayTeamId: null }, 'TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED'],
    [{ completedAt: null }, 'MISSING_FINAL_COMPLETION'],
    [{ completedAtSource: 'unsupported' }, 'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END'],
  ] as const)('blocks C rather than inferring required evidence from %j', (change, code) => {
    const game = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const result = run(collection([{ ...game, outcome: { ...game.outcome, ...change } }]), UNRESTRICTED);
    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain(code);
    expect(ledgerFor(result, 1001)?.classification).toBe('UNRESOLVED_EVIDENCE_DEFECT');
  });
  it('accepts the unrestricted historical policy explicitly and includes all non-null provider game types', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const allStar = priorGame({
      gamePk: 1002,
      day: '2026-07-11',
      gameType: 'A',
      homeScore: 4,
      awayScore: 2,
    });
    const spring = priorGame({
      gamePk: 1003,
      day: '2026-03-08',
      gameType: 'S',
      homeScore: 6,
      awayScore: 1,
    });

    const result = run(collection([regular, allStar, spring]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001, 1002, 1003]);
    expect(result.excludedGameIds.map((entry) => entry.gamePk)).toEqual([900]);
    expect(result.populationReconciliation.rawObservationCount).toBe(7);
    expect(result.populationReconciliation.uniqueGameCount).toBe(4);
    expect(result.populationReconciliation.validatedCandidateCount).toBe(3);
    expect(result.populationReconciliation.positivelyEstablishedExclusionCount).toBe(1);
    expect(result.aggregate?.sampleSize).toBe(3);
    expect(ledgerFor(result, 900)?.classification).toBe('POSITIVE_EXCLUSION');
  });

  it('does not treat a missing policy as the unrestricted default', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });

    const result = aggregateMLBOperationalTeamHistoryV1({
      collection: collection([regular]),
      gameTypePolicy: undefined,
    } as unknown as MLBOperationalTeamHistoryAggregationInputV1);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.gameTypePolicy.policy).toBeNull();
    expect(blockedCodes(result)).toContain(
      'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY',
    );
  });

  it('rejects an unsupported policy string', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(
      collection([regular]),
      'REGULAR_AND_POSTSEASON_EXPERIMENT',
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(blockedCodes(result)).toContain(
      'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY',
    );
  });

  it('blocks genuine prospective use of the unrestricted historical policy', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(
      collection([regular], { acquisitionMode: 'GENUINE_PROSPECTIVE' }),
      UNRESTRICTED,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain(
      'UNRESTRICTED_HISTORICAL_POLICY_NOT_AUTHORIZED_IN_PROSPECTIVE_MODE',
    );
  });

  it('blocks missing or malformed raw game-type evidence instead of inferring it', () => {
    const noType = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      gameType: null,
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(collection([noType]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('MISSING_RAW_GAME_TYPE');
    expect(ledgerFor(result, 1001)?.classification).toBe(
      'UNRESOLVED_EVIDENCE_DEFECT',
    );
  });

  it('reconciles a policy-excluded spring game with a complete outcome without blocking', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const spring = priorGame({
      gamePk: 1002,
      day: '2026-03-08',
      gameType: 'S',
      homeScore: 4,
      awayScore: 4,
    });

    const result = run(collection([regular, spring]), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001]);
    expect(result.excludedGameIds).toContainEqual({
      gamePk: 1002,
      reason: 'GAME_TYPE_POLICY_EXCLUSION',
    });
    expect(ledgerFor(result, 1002)?.classification).toBe('POSITIVE_EXCLUSION');
    expect(
      result.populationReconciliation.positivelyEstablishedExclusionCount,
    ).toBeGreaterThanOrEqual(2);
  });

  it('reconciles a positively proven postponed spring exclusion without requiring a fabricated outcome', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const postponed = priorGame({
      gamePk: 1002,
      day: '2026-03-08',
      gameType: 'S',
      status: 'POSTPONED',
      homeScore: null,
      awayScore: null,
      completedAt: null,
    });

    const result = run(collection([regular, postponed]), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001]);
    expect(ledgerFor(result, 1002)?.classification).toBe('POSITIVE_EXCLUSION');
    expect(blockedCodes(result)).not.toContain(
      'MISSING_REQUIRED_OUTCOME_POPULATION',
    );
  });

  it('computes A but blocks B and C on the identical final spring missing-outcome collection', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const springFinal = priorGame({
      gamePk: 1002,
      day: '2026-03-08',
      gameType: 'S',
      status: 'FINAL',
      homeScore: null,
      awayScore: null,
      completedAt: null,
    });
    const inputCollection = collection([], {
      schedule: [regular.schedule, springFinal.schedule, targetEntry()],
      outcomes: [regular.outcome],
    });

    const full = validateMLBOperationalTeamGameCollectionV1(inputCollection);
    expect(full.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(full.missingRequiredOutcomeGameIds).toEqual([1002]);
    const resultA = run(inputCollection, R_ONLY);
    expect(resultA.aggregationStatus).toBe('COMPUTED');
    expect(resultA.aggregate?.sampleSize).toBe(1);
    expect(resultA.includedGameIds).toEqual([1001]);
    expect(resultA.excludedGameIds).toContainEqual({ gamePk: 1002, reason: 'GAME_TYPE_POLICY_EXCLUSION' });
    expect(ledgerFor(resultA, 1002)?.classification).toBe('POSITIVE_EXCLUSION');
    expect(resultA.populationReconciliation).toMatchObject({
      scopedStatus: 'RECONCILED', rawObservationCount: 4, uniqueGameCount: 3,
      validatedCandidateCount: 1, positivelyEstablishedExclusionCount: 2,
      unresolvedEvidenceDefectCount: 0, duplicateObservationCount: 0,
    });

    const resultB = run(inputCollection, R_AND_S);
    expect(resultB.aggregationStatus).toBe('BLOCKED');
    expect(blockedCodes(resultB)).toContain(
      'MISSING_REQUIRED_OBSERVATION_POPULATION',
    );

    const resultC = run(inputCollection, UNRESTRICTED);
    expect(resultC.aggregationStatus).toBe('BLOCKED');
    expect(blockedCodes(resultC)).toContain(
      'MISSING_REQUIRED_OBSERVATION_POPULATION',
    );
    for (const result of [resultA, resultB, resultC]) {
      expect(result.validatorDiagnostics).toEqual(full.diagnostics);
      expect(result.reconciliation.status).toBe(full.reconciliationStatus);
      expect(result.reconciliation.teamSideIdentityFullyVerified).toBe(full.teamSideIdentity.fullyVerified);
    }
    for (const result of [resultB, resultC]) {
      expect(result.aggregate).toBeNull();
      expect(result.populationReconciliation.scopedStatus).toBe('BLOCKED');
      expect(ledgerFor(result, 1002)?.classification).toBe('UNRESOLVED_EVIDENCE_DEFECT');
    }
    for (const policy of [R_ONLY, R_AND_S]) {
      const prospective = run({ ...inputCollection, acquisitionMode: 'GENUINE_PROSPECTIVE' }, policy);
      expect(prospective.aggregationStatus).toBe('BLOCKED');
      expect(prospective.aggregate).toBeNull();
      expect(blockedCodes(prospective)).toContain('MISSING_REQUIRED_OBSERVATION_POPULATION');
    }
  });

  it('blocks postponed then Final with bare sequence integers, not authenticated provider ordering', () => {
    const pair = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      status: 'FINAL',
      homeScore: 5,
      awayScore: 3,
    });
    const postponed = {
      ...pair.schedule,
      status: 'POSTPONED' as const,
      providerSequence: 1,
    };
    const finalSchedule = {
      ...pair.schedule,
      status: 'FINAL' as const,
      providerSequence: 2,
    };

    const result = run(
      collection([], {
        schedule: [postponed, finalSchedule, targetEntry()],
        outcomes: [pair.outcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(blockedCodes(result)).toContain('DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER');
    const ledger = ledgerFor(result, 1001);
    expect(ledger?.observations.filter((entry) => entry.kind === 'SCHEDULE')).toHaveLength(2);
    expect(ledger?.retainedScheduleObservationIndex).toBeNull();
    expect(ledger?.observations.every((entry) => entry.classification === 'UNRESOLVED_EVIDENCE_DEFECT')).toBe(true);
    expect(result.populationReconciliation.duplicateObservationCount).toBe(1);
  });

  it('does not silently select Final when provider order places it before a postponement', () => {
    const pair = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      status: 'FINAL',
      homeScore: 5,
      awayScore: 3,
    });
    const finalSchedule = {
      ...pair.schedule,
      status: 'FINAL' as const,
      providerSequence: 1,
    };
    const postponed = {
      ...pair.schedule,
      status: 'POSTPONED' as const,
      providerSequence: 2,
    };

    const inputCollection = collection([], {
      schedule: [finalSchedule, postponed, targetEntry()],
      outcomes: [pair.outcome],
    });
    const result = run(inputCollection, R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    const ledger = ledgerFor(result, 1001);
    expect(ledger?.retainedScheduleObservationIndex).toBeNull();
    expect(ledger?.observations.filter((entry) => entry.kind === 'SCHEDULE').map((entry) => inputCollection.schedule[entry.index].status)).toEqual(['FINAL', 'POSTPONED']);
    expect(blockedCodes(result)).toContain('DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER');
  });

  it('blocks duplicate schedule representations without provider order', () => {
    const pair = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      status: 'FINAL',
      homeScore: 5,
      awayScore: 3,
    });
    const postponed = { ...pair.schedule, status: 'POSTPONED' as const };
    const finalSchedule = { ...pair.schedule, status: 'FINAL' as const };

    const result = run(
      collection([], {
        schedule: [postponed, finalSchedule, targetEntry()],
        outcomes: [pair.outcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(blockedCodes(result)).toContain(
      'DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER',
    );
    expect(ledgerFor(result, 1001)?.classification).toBe(
      'UNRESOLVED_EVIDENCE_DEFECT',
    );
  });

  it('blocks duplicate schedule representations with conflicting team identity', () => {
    const pair = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      status: 'FINAL',
      homeScore: 5,
      awayScore: 3,
    });
    const conflicting = {
      ...pair.schedule,
      homeTeamId: 999,
      providerSequence: 1,
    };
    const finalSchedule = {
      ...pair.schedule,
      status: 'FINAL' as const,
      providerSequence: 2,
    };

    const result = run(
      collection([], {
        schedule: [conflicting, finalSchedule, targetEntry()],
        outcomes: [pair.outcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(blockedCodes(result)).toContain(
      'CONFLICTING_DUPLICATE_GAME_IDENTITY',
    );
    expect(ledgerFor(result, 1001)?.classification).toBe(
      'UNRESOLVED_EVIDENCE_DEFECT',
    );
  });

  it('does not collapse distinct gamePks that share a rescheduling link', () => {
    const original = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const rescheduled = priorGame({
      gamePk: 1002,
      day: '2026-07-11',
      homeScore: 4,
      awayScore: 2,
      rescheduledFromGamePk: 1001,
    });

    const result = run(collection([original, rescheduled]), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001, 1002]);
    expect(ledgerFor(result, 1002)?.rescheduledFromGamePk).toBe(1001);
    expect(
      result.populationReconciliation.uniqueGameCount,
    ).toBeGreaterThanOrEqual(3);
  });

  it('applies the strict cutoff boundary and excludes later completions', () => {
    const before = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      completedAt: new Date('2026-07-16T08:59:59.999Z'),
      outcomeAcquiredAt: new Date('2026-07-16T10:00:00.000Z'),
      homeScore: 5,
      awayScore: 3,
    });
    const exact = priorGame({
      gamePk: 1002,
      day: '2026-07-10',
      completedAt: CUTOFF,
      outcomeAcquiredAt: new Date('2026-07-16T10:00:00.000Z'),
      homeScore: 4,
      awayScore: 2,
    });
    const after = priorGame({
      gamePk: 1003,
      day: '2026-07-10',
      completedAt: new Date('2026-07-16T09:00:00.001Z'),
      outcomeAcquiredAt: new Date('2026-07-16T10:00:00.000Z'),
      homeScore: 3,
      awayScore: 1,
    });

    const result = run(collection([before, exact, after]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001]);
    expect(result.excludedGameIds.map((entry) => entry.gamePk)).toEqual([
      900, 1002, 1003,
    ]);
  });

  it('passes ties to the protected aggregator and excludes them from the retained population', () => {
    const tied = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 4,
      awayScore: 4,
    });
    const regular = priorGame({
      gamePk: 1002,
      day: '2026-07-11',
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(collection([tied, regular]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1002]);
    expect(result.excludedGameIds).toContainEqual({
      gamePk: 1001,
      reason: 'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
    });
    expect(ledgerFor(result, 1001)?.classification).toBe('AGGREGATOR_EXCLUDED');
    expect(ledgerFor(result, 1001)?.observations.map((entry) => entry.classification)).toEqual([
      'AGGREGATOR_EXCLUDED', 'AGGREGATOR_EXCLUDED',
    ]);
    expect(result.aggregate?.sampleSize).toBe(1);
  });

  it('reports zero eligible games without fabricating a sample', () => {
    const tied = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 4,
      awayScore: 4,
    });

    const result = run(collection([tied]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('COMPUTED_WITHOUT_ELIGIBLE_GAMES');
    expect(result.includedGameIds).toEqual([]);
    expect(result.aggregate?.sampleSize).toBe(0);
    expect(ledgerFor(result, 1001)?.classification).toBe('AGGREGATOR_EXCLUDED');
    expect(
      result.populationReconciliation.aggregatorExcludedCount,
    ).toBeGreaterThanOrEqual(1);
  });

  it('blocks empty raw game-type evidence instead of treating it as unrestricted', () => {
    const emptyType = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      gameType: '',
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(collection([emptyType]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
  });

  it('blocks a missing independent source season under C', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      sourceSeason: null,
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(collection([prior]), UNRESTRICTED);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(blockedCodes(result)).toContain('MISSING_SOURCE_SEASON');
  });

  it('preserves doubleHeader and gameNumber on distinct gamePks', () => {
    const first = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      doubleHeader: 'Y',
      gameNumber: 1,
    });
    const second = priorGame({
      gamePk: 1002,
      day: '2026-07-10',
      homeScore: 4,
      awayScore: 2,
      doubleHeader: 'Y',
      gameNumber: 1,
    });

    const result = run(collection([first, second]), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001, 1002]);
    expect(ledgerFor(result, 1001)?.doubleHeader).toBe('Y');
    expect(ledgerFor(result, 1001)?.gameNumber).toBe(1);
    expect(ledgerFor(result, 1002)?.doubleHeader).toBe('Y');
    expect(ledgerFor(result, 1002)?.gameNumber).toBe(1);
  });

  it('reconciles a positively proven cancelled spring exclusion without an outcome', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const cancelled = priorGame({
      gamePk: 1002,
      day: '2026-03-08',
      gameType: 'S',
      status: 'CANCELLED',
      homeScore: null,
      awayScore: null,
      completedAt: null,
    });

    const result = run(collection([regular, cancelled]), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001]);
    expect(ledgerFor(result, 1002)?.classification).toBe('POSITIVE_EXCLUSION');
  });

  it('preserves the production isolation and non-assertion boundary', () => {
    const regular = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });

    const result = run(collection([regular]), UNRESTRICTED);

    expect(result.productionActivationAuthorized).toBe(false);
    expect(result.candidate003Compatibility).toBe('NOT_ASSERTED');
    expect(result.activationStatus).toBe('NOT_ACTIVATED');
    expect(result.featureMaterialization).toBe('NOT_PERFORMED');
    expect(result.canonicalFeatureVector).toBeNull();
    expect(result.historicalAvailabilityDemonstrated).toBe(false);
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });
});