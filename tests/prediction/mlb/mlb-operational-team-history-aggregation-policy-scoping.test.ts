import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aggregateMLBOperationalTeamHistoryV1,
  aggregateMLBRetainedPrimaryTeamHistoryV1,
  type MLBOperationalTeamHistoryAggregationInputV1,
  type MLBOperationalTeamHistoryAggregationResultV1,
  type MLBRetainedPrimaryTeamHistoryBytesV1,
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

it('rejects forged retained-primary bytes without an evaluated collection', async () => {
  const forged = new TextEncoder().encode('{}');
  expect(await aggregateMLBRetainedPrimaryTeamHistoryV1({ primaryInputs: forged, scheduleProjection: forged, scheduleAcquisition: forged }, {
    targetGamePk: 822835, intendedTeamId: 141, gameTypePolicy: UNRESTRICTED,
  })).toEqual({ status: 'REJECTED', code: 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE' });
});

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

it.each([R_ONLY, R_AND_S, UNRESTRICTED])('ordinary callers cannot assert Completed Early (%s)', (policy) => {
  const final = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
  const unknown = { ...final.schedule, gamePk: 1002, status: 'UNKNOWN' };
  const details = { detailedState: 'Completed Early', codedGameState: 'F', abstractGameState: 'Final' };
  const plain = collection([final], { schedule: [final.schedule, unknown, targetEntry()] });
  const claimed = { ...plain, schedule: [final.schedule, { ...unknown, ...details }, targetEntry()] };
  const input = { collection: claimed, gameTypePolicy: policy, completedEarlyEvidence: details,
    resolveStatus: () => 'CANCELLED', verifiedContext: new Map([[1, details]]) };
  for (const result of [run(plain, policy), aggregateMLBOperationalTeamHistoryV1(input)]) {
    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(ledgerFor(result, 1002)?.completedEarlyEvidence).toBeUndefined();
    expect(ledgerFor(result, 1002)?.classification).toBe('UNRESOLVED_EVIDENCE_DEFECT');
  }
});

const EARLY_PK = 1002;
const EARLY_REASON = 'HISTORICALLY_EXCLUDED_AUTHENTICATED_COMPLETED_EARLY';
const PROOF_BLOCK = 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE';
const rejection = { status: 'REJECTED', code: PROOF_BLOCK };
const PIN_MODULE = '@/prediction/mlb/mlb-operational-team-history-retained-schedule-pins-v1';
const INPUT_PATH = 'P5F-C7B-S5B-S14R/inputs.json';
const EARLY_STATUS = { detailedState: 'Completed Early', codedGameState: 'F', abstractGameState: 'Final' };

function retainedFixture(source: 'S9' | 'S11R' = 'S9', acquiredAt = '2026-12-10T03:43:22.616Z') {
  const isS9 = source === 'S9';
  const phase = `P5F-C7B-S5B-${source}`;
  const projectionPath = `${phase}/${isS9 ? 'schedule-observations.json' : 'schedule-allowlisted.json'}`;
  const acquisitionPath = `${phase}/${isS9 ? 'schedule-acquisition.json' : 'schedule-attempt-ledger.json'}`;
  const targetGamePk = isS9 ? 822835 : 823071;
  const intendedTeamId = isS9 ? 141 : 114;
  const homeTeamId = isS9 ? 141 : 138;
  const awayTeamId = isS9 ? 115 : 114;
  const targetDay = isS9 ? '2026-04-01' : '2026-04-15';
  const priorDay = isS9 ? '2026-03-31' : '2026-04-05';
  const cutoff = `${targetDay}T11:15:00Z`;
  const targetStart = `${targetDay}T17:15:00Z`;
  const endpoint = '/api/v1/schedule';
  const params = { sportId: isS9 ? '1' : 1, startDate: '2026-01-01', endDate: '2026-12-31', hydrate: 'probablePitcher,venue' };
  const query = 'sportId=1&startDate=2026-01-01&endDate=2026-12-31&hydrate=probablePitcher%2Cvenue';
  const url = `https://statsapi.mlb.com${endpoint}?${query}`;
  const body = { bytes: 100, sha256: 'a'.repeat(64) };
  const ledgerS9 = { phase, endpoint, params, url, status: 200, acquiredAt, ...body, requestCount: 1, retryAttempts: 0 };
  const receiptS9 = { endpoint, url, status: 200, acquiredAt, responseBytes: body.bytes, responseSha256: body.sha256 };
  const acquisition = { attempt: 1, url, params, dispatchTime: '2026-12-10T03:43:21.000Z', receiptTime: acquiredAt,
    httpStatus: 200, bodyBytes: body.bytes, bodySha256: body.sha256, status: 'COMPLETED', acquisitionTime: acquiredAt };
  const ledgerS11R = { version: 's11r-schedule-attempt-ledger-v1', updatedAt: acquiredAt, attempts: [acquisition] };
  const provider = (gamePk: number, status: Partial<typeof EARLY_STATUS>, officialDate: string | null, scheduledStart: string | null) => ({
    gamePk, homeTeamId: homeTeamId as number | null, awayTeamId: awayTeamId as number | null,
    providerSeason: '2026' as string | null, rawGameType: 'R' as string | null,
    officialDate, scheduledStart, status, doubleHeader: 'N', gameNumber: 1, rescheduledFromGamePk: null,
    acquisition: isS9 ? { ...receiptS9 } : undefined,
  });
  const finalStatus = { ...EARLY_STATUS, detailedState: 'Final' };
  const final = provider(1001, finalStatus, priorDay, `${priorDay}T15:00:00Z`);
  const early = provider(EARLY_PK, { ...EARLY_STATUS }, priorDay, `${priorDay}T17:00:00Z`);
  const target = provider(targetGamePk, finalStatus, targetDay, targetStart);
  const other = { ...final, gamePk: 999, homeTeamId: 200, awayTeamId: 201 };
  const toSlot = (r: typeof early, status: string) => ({
    gamePk: r.gamePk, homeTeamId: r.homeTeamId, awayTeamId: r.awayTeamId,
    sourceSeason: r.providerSeason === null ? null : Number(r.providerSeason), rawGameType: r.rawGameType,
    officialDate: r.officialDate, scheduledStart: r.scheduledStart, status, scheduleSource: projectionPath,
    acquiredAt: acquiredAt as string | null, providerObservationTime: null, providerSequence: null,
    doubleHeader: r.doubleHeader, gameNumber: r.gameNumber, rescheduledFromGamePk: r.rescheduledFromGamePk,
  });
  const earlySlot = toSlot(early, 'UNKNOWN');
  const finalSlot = toSlot(final, 'FINAL');
  const targetSlot = toSlot(target, 'FINAL');
  const outcome = { ...priorGame({ gamePk: final.gamePk, day: priorDay, homeScore: 5, awayScore: 3 }).outcome,
    homeTeamId, awayTeamId, teamScoresByTeamId: null };
  const schedules = [finalSlot, earlySlot, targetSlot];
  const outcomes = [outcome];
  const rawRows = [other, final, early, target];
  const collection = { contractVersion: MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1, targetGamePk,
    targetHomeTeamId: homeTeamId, targetAwayTeamId: awayTeamId, intendedTeamId, season: 2026,
    seasonSource: 'PROVIDER_METADATA', scheduledStart: targetStart, cutoff, acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
    scheduleQueryScope: query, expectedGameCount: null, scheduleSource: projectionPath, scheduleAcquiredAt: acquiredAt,
    schedule: schedules, outcomes };
  const projection = isS9 ? { phase, observations: rawRows, fullResponseStatus: 200, fullResponseUrl: url,
    acquiredAt, fullResponseBytes: body.bytes, fullResponseSha256: body.sha256, fullResponseParams: params }
    : { phase, observations: rawRows, recordType: 'scheduleAllowlistedOriginalProjection', acquisition, fullResponse: body };
  const scheduleReferences = rawRows.slice(1).map((raw, i) => ({
    raw, index: i + 1, array: 'observations', retainedProjectionOnly: true, artifact: projectionPath,
  }));
  const cell = { collection, scheduleReferences,
    source: { artifact: acquisitionPath, receiptOrAcquiredAt: acquiredAt, url, bodySha256: body.sha256 } };
  return { source, projectionPath, acquisitionPath, acquisition, projection, ledger: isS9 ? ledgerS9 : ledgerS11R,
    primary: { primary: [cell], supplementary: cell }, cell, early, earlySlot, final, finalSlot, toSlot,
    rawRows, schedules, outcomes, outcome, cutoff, acquiredAt, priorDay,
    selection: { targetGamePk, intendedTeamId, gameTypePolicy: UNRESTRICTED } };
}

type Fixture = ReturnType<typeof retainedFixture>;

function fixtureBytes(f: Fixture): MLBRetainedPrimaryTeamHistoryBytesV1 {
  const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  return { primaryInputs: json(f.primary), scheduleProjection: json(f.projection), scheduleAcquisition: json(f.ledger) };
}

function fixturePin(path: string, bytes: Uint8Array) {
  return Object.freeze({ path, bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
}

function pinFixture(f: Fixture, bytes = fixtureBytes(f), other = retainedFixture(f.source === 'S9' ? 'S11R' : 'S9')) {
  const sources = [f, other].map((fixture) => {
    const b = fixture === f ? bytes : fixtureBytes(fixture);
    return [fixture.source, Object.freeze({ projection: fixturePin(fixture.projectionPath, b.scheduleProjection),
      acquisition: fixturePin(fixture.acquisitionPath, b.scheduleAcquisition) })] as const;
  });
  const pins = Object.freeze({ primaryInputs: fixturePin(INPUT_PATH, bytes.primaryInputs), ...Object.fromEntries(sources) });
  vi.resetModules();
  vi.doMock(PIN_MODULE, () => ({ MLB_RETAINED_PRIMARY_ARTIFACT_PINS_V1: pins }));
  return bytes;
}

async function evaluateFixture(f: Fixture) {
  const result = await aggregateMLBRetainedPrimaryTeamHistoryV1(pinFixture(f), f.selection);
  if (result.status !== 'EVALUATED') throw new Error('Expected an authenticated fixture to reach the validator');
  return result;
}

describe('retained-primary contract with substituted immutable fixture pins only', () => {
  afterEach(() => {
    vi.doUnmock(PIN_MODULE);
    vi.resetModules();
  });

  it('excludes exactly one authenticated schedule slot without altering the original validator', async () => {
    const f = retainedFixture();
    const { aggregation, validation } = await evaluateFixture(f);
    const independentlyValidated = validateMLBOperationalTeamGameCollectionV1({ ...f.cell.collection,
      cutoff: new Date(f.cutoff), scheduledStart: new Date(f.cell.collection.scheduledStart),
      scheduleAcquiredAt: new Date(f.acquiredAt), schedule: f.schedules.map((r) => ({ ...r,
        scheduledStart: r.scheduledStart === null ? null : new Date(r.scheduledStart), acquiredAt: new Date(f.acquiredAt),
      })),
    });
    expect(validation).toEqual(independentlyValidated);
    expect(validation.reconciliationStatus).toBe('MISSING_REQUIRED_OBSERVATIONS');
    expect(validation.missingRequiredOutcomeGameIds).toEqual([EARLY_PK]);
    // The locked internallyReconciled boolean means absence of errors, not
    // absence of missing-required-outcome warnings.
    expect(validation.internallyReconciled).toBe(true);
    expect(validation.teamSideIdentity.fullyVerified).toBe(false);
    expect(aggregation.reconciliation).toMatchObject({ status: validation.reconciliationStatus,
      internallyReconciled: validation.internallyReconciled, teamSideIdentityFullyVerified: validation.teamSideIdentity.fullyVerified });
    expect(aggregation.validatorDiagnostics).toEqual(validation.diagnostics);
    expect(aggregation.populationReconciliation).toMatchObject({ scopedStatus: 'RECONCILED',
      validatorReconciliationStatus: validation.reconciliationStatus, rawScheduleObservationCount: 3,
      rawOutcomeObservationCount: 1, unaccountedObservationCount: 0 });
    expect(aggregation.aggregationStatus).toBe('COMPUTED');
    expect(aggregation.includedGameIds).toEqual([1001]);
    expect(aggregation.aggregate?.sampleSize).toBe(1);
    const entry = ledgerFor(aggregation, EARLY_PK);
    const bytes = fixtureBytes(f);
    expect(entry).toMatchObject({ classification: 'POSITIVE_EXCLUSION', reason: EARLY_REASON,
      retainedScheduleObservationIndex: 1, retainedOutcomeObservationIndex: null, retainedForAggregation: false,
      observations: [{ kind: 'SCHEDULE', index: 1 }],
    });
    expect(entry?.validatorDiagnosticCodes).toContain('MISSING_REQUIRED_OUTCOME_OBSERVATION');
    expect(entry?.completedEarlyEvidence).toEqual({
      kind: 'AUTHENTICATED_RETAINED_SCHEDULE_PROJECTION', identityBasis: 'PROVIDER_SCHEDULE_ROW_VERIFIED_AGAINST_RETAINED_ARTIFACT',
      source: 'S9', primaryInputs: fixturePin(INPUT_PATH, bytes.primaryInputs),
      scheduleProjection: fixturePin(f.projectionPath, bytes.scheduleProjection),
      scheduleAcquisition: fixturePin(f.acquisitionPath, bytes.scheduleAcquisition), retainedProjectionIndex: 2,
      collectionScheduleIndex: 1, targetGamePk: 822835, intendedTeamId: 141, cutoffEpochMs: Date.parse(f.cutoff),
      excludedGamePk: EARLY_PK, homeTeamId: 141, awayTeamId: 115, sourceSeason: 2026, rawGameType: 'R',
      officialDate: f.priorDay, scheduledStartEpochMs: Date.parse(`${f.priorDay}T17:00:00Z`), normalizedScheduleStatus: 'UNKNOWN',
      ...EARLY_STATUS, endpoint: '/api/v1/schedule', requestUrl: f.acquisition.url, httpStatus: 200,
      receiptOrAcquiredAtEpochMs: Date.parse(f.acquiredAt),
    });
    expect(Object.isFrozen(entry?.completedEarlyEvidence)).toBe(true);
    expect(Object.isFrozen(entry?.completedEarlyEvidence?.scheduleProjection)).toBe(true);
    expect(aggregation.sourceEvidenceReferences.find((r) => r.gamePk === EARLY_PK)).toMatchObject({
      included: false, outcomeSource: null, outcomeAcquiredAtEpochMs: null, completedEarlyEvidence: entry?.completedEarlyEvidence,
    });
    expect(validation.records.find((r) => r.gamePk === EARLY_PK)).toMatchObject({
      status: 'UNKNOWN', hasOutcomeObservation: false, completedAtEpochMs: null, homeScore: null, awayScore: null,
    });
    expect(aggregation).toMatchObject({ productionActivationAuthorized: false, candidate003Compatibility: 'NOT_ASSERTED',
      activationStatus: 'NOT_ACTIVATED', featureMaterialization: 'NOT_PERFORMED', canonicalFeatureVector: null,
      historicalAvailabilityDemonstrated: false, externalScheduleCompleteness: 'NOT_ESTABLISHED' });
  });

  const contradictions: readonly [string, (f: Fixture) => void, string][] = [
    ['mismatched gamePk', (f) => { f.earlySlot.gamePk = EARLY_PK + 1; }, PROOF_BLOCK],
    ['mismatched ordered teams', (f) => { [f.earlySlot.homeTeamId, f.earlySlot.awayTeamId] = [f.earlySlot.awayTeamId, f.earlySlot.homeTeamId]; }, PROOF_BLOCK],
    ['missing provider identity', (f) => { f.early.awayTeamId = null; }, PROOF_BLOCK],
    ['missing source season', (f) => { f.early.providerSeason = null; f.earlySlot.sourceSeason = null; }, 'MISSING_SOURCE_SEASON'],
    ['unsupported source season', (f) => { f.early.providerSeason = '2025'; f.earlySlot.sourceSeason = 2025; }, 'CONFLICTING_SOURCE_SEASON'],
    ['absent raw game type', (f) => { f.early.rawGameType = null; f.earlySlot.rawGameType = null; }, 'MISSING_RAW_GAME_TYPE'],
    ['missing row acquisition provenance', (f) => { f.early.acquisition = undefined; }, PROOF_BLOCK],
    ['contradictory slot acquisition provenance', (f) => { f.earlySlot.acquiredAt = null; }, 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE'],
    ['malformed official date', (f) => { f.early.officialDate = '2026-02-30'; f.earlySlot.officialDate = '2026-02-30'; }, PROOF_BLOCK],
    ['start after cutoff', (f) => { f.early.scheduledStart = '2026-04-01T12:00:00Z'; f.earlySlot.scheduledStart = f.early.scheduledStart; }, PROOF_BLOCK],
    ['start at cutoff', (f) => { f.early.scheduledStart = f.cutoff; f.earlySlot.scheduledStart = f.cutoff; }, PROOF_BLOCK],
    ['null start', (f) => { f.early.scheduledStart = null; f.earlySlot.scheduledStart = null; }, 'MISSING_SCHEDULED_START'],
    ['invalid start', (f) => { f.early.scheduledStart = '2026-03-31'; f.earlySlot.scheduledStart = f.early.scheduledStart; }, 'STRUCTURAL_ERROR_IN_REQUIRED_EVIDENCE'],
    ['conflicting raw status', (f) => { f.early.status.codedGameState = 'D'; }, PROOF_BLOCK],
    ['absent raw detail', (f) => { delete f.early.status.detailedState; }, 'MISSING_REQUIRED_OUTCOME_OBSERVATION'],
    ['normalized terminal override', (f) => { f.earlySlot.status = 'CANCELLED'; }, PROOF_BLOCK],
    ['representation mismatch', (f) => { f.earlySlot.gameNumber = 2; }, PROOF_BLOCK],
    ['wrong retained index', (f) => { f.cell.scheduleReferences.splice(1, 1, { ...f.cell.scheduleReferences[1], index: 0 }); }, PROOF_BLOCK],
    ['contradictory outcome', (f) => { f.outcomes.push({ ...f.outcome, gamePk: EARLY_PK }); }, 'CONTRADICTORY_SCHEDULE_OUTCOME_STATUS'],
    ['any supplied outcome', (f) => { f.outcomes.push({ ...f.outcome, gamePk: EARLY_PK, status: 'UNKNOWN',
      completedAt: null, completedAtSource: null, homeScore: null, awayScore: null, innings: null, inningsMeasurementSource: null }); }, PROOF_BLOCK],
    ['duplicate outcomes', (f) => { f.outcomes.push({ ...f.outcome, gamePk: EARLY_PK }, { ...f.outcome, gamePk: EARLY_PK }); }, 'DUPLICATE_OR_CONFLICTING_GAME_IDS'],
  ];
  it.each(contradictions)('blocks %s even with fixture-authenticated bytes', async (_label, change, code) => {
    const f = retainedFixture();
    change(f);
    const { aggregation, validation } = await evaluateFixture(f);
    expect(aggregation.reconciliation.status).toBe(validation.reconciliationStatus);
    expect(aggregation.validatorDiagnostics).toEqual(validation.diagnostics);
    expect(aggregation.aggregationStatus).toBe('BLOCKED');
    expect(aggregation.aggregate).toBeNull();
    expect(aggregation.populationReconciliation.unaccountedObservationCount).toBe(0);
    expect(aggregation.blockedReasons).toContainEqual(expect.objectContaining({ code }));
    expect(aggregation.excludedGameIds.some((r) => r.reason === EARLY_REASON)).toBe(false);
  });

  it('does not clear an unrelated missing required outcome', async () => {
    const f = retainedFixture();
    f.outcomes.pop();
    const { aggregation, validation } = await evaluateFixture(f);
    expect(validation.missingRequiredOutcomeGameIds).toEqual([1001, EARLY_PK]);
    expect(ledgerFor(aggregation, EARLY_PK)?.reason).toBe(EARLY_REASON);
    expect(ledgerFor(aggregation, 1001)?.reason).toBe('MISSING_REQUIRED_OUTCOME_OBSERVATION');
    expect(aggregation.aggregate).toBeNull();
    expect(aggregation.blockedReasons).toContainEqual(expect.objectContaining({ code: 'MISSING_REQUIRED_OBSERVATION_POPULATION' }));
  });

  it('cannot use a schedule received before the purported Completed Early game started', async () => {
    const f = retainedFixture('S9', '2026-03-31T16:30:00.000Z');
    const { aggregation } = await evaluateFixture(f);
    expect(aggregation.aggregationStatus).toBe('BLOCKED');
    expect(aggregation.blockedReasons).toContainEqual(expect.objectContaining({ gamePk: EARLY_PK, code: PROOF_BLOCK }));
    expect(ledgerFor(aggregation, EARLY_PK)?.completedEarlyEvidence).toBeUndefined();
  });

  it('keeps both April 5 representations of 824460 unresolved', async () => {
    const f = retainedFixture('S11R');
    const finalStatus = { detailedState: 'Final', codedGameState: 'F', abstractGameState: 'Final' };
    const postponed = { ...f.final, gamePk: 824460, homeTeamId: 114, awayTeamId: 112,
      scheduledStart: '2026-04-04T23:15:00Z', status: { detailedState: 'Postponed', codedGameState: 'D', abstractGameState: 'Final' } };
    const final = { ...postponed, scheduledStart: '2026-04-05T17:15:00Z', doubleHeader: 'Y', gameNumber: 2, status: finalStatus };
    f.rawRows.splice(1, 1, postponed, final);
    f.schedules.splice(0, 1, f.toSlot(postponed, 'POSTPONED'), f.toSlot(final, 'FINAL'));
    f.cell.scheduleReferences.splice(0, 3, ...f.rawRows.slice(1).map((raw, i) => ({
      raw, index: i + 1, array: 'observations', retainedProjectionOnly: true, artifact: f.projectionPath,
    })));
    f.outcomes.splice(0, 1, { ...f.outcome, gamePk: 824460, homeTeamId: 114, awayTeamId: 112 });
    const bytes = fixtureBytes(f);
    pinFixture(f, bytes);
    const result = await aggregateMLBRetainedPrimaryTeamHistoryV1(bytes, f.selection);
    if (result.status !== 'EVALUATED') throw new Error('Expected authenticated duplicate fixture');
    expect(result.aggregation.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregation.aggregate).toBeNull();
    expect(result.aggregation.blockedReasons).toContainEqual(expect.objectContaining({ gamePk: 824460,
      code: 'DUPLICATE_GAME_PK_UNRESOLVED_PROVIDER_ORDER' }));
    expect(ledgerFor(result.aggregation, 824460)?.observations).toEqual([
      expect.objectContaining({ kind: 'SCHEDULE', index: 0 }), expect.objectContaining({ kind: 'SCHEDULE', index: 1 }),
      expect.objectContaining({ kind: 'OUTCOME', index: 0 }),
    ]);
    f.schedules.splice(0, 1);
    expect(await aggregateMLBRetainedPrimaryTeamHistoryV1({ ...bytes, primaryInputs: fixtureBytes(f).primaryInputs }, f.selection)).toEqual(rejection);
  });

  it.each(['primaryInputs', 'scheduleProjection', 'scheduleAcquisition'] as const)('rejects same-length tampering of %s', async (key) => {
    const f = retainedFixture();
    const bytes = pinFixture(f);
    const tampered = new Uint8Array(bytes[key]);
    tampered[tampered.length - 1] ^= 1;
    expect(await aggregateMLBRetainedPrimaryTeamHistoryV1({ ...bytes, [key]: tampered }, f.selection)).toEqual(rejection);
  });

  it('rejects mixed artifact pairs, unknown scope and every non-C selection', async () => {
    const f = retainedFixture();
    const other = retainedFixture('S11R');
    const bytes = pinFixture(f, fixtureBytes(f), other);
    for (const envelope of [{ ...bytes, scheduleAcquisition: fixtureBytes(other).scheduleAcquisition },
      { ...bytes, scheduleProjection: fixtureBytes(other).scheduleProjection }]) {
      expect(await aggregateMLBRetainedPrimaryTeamHistoryV1(envelope, f.selection)).toEqual(rejection);
    }
    for (const selection of [{ ...f.selection, intendedTeamId: 999 }, { ...f.selection, targetGamePk: 999 },
      { ...f.selection, gameTypePolicy: R_ONLY }, { ...f.selection, gameTypePolicy: R_AND_S }]) {
      expect(await aggregateMLBRetainedPrimaryTeamHistoryV1(bytes, selection as typeof f.selection)).toEqual(rejection);
    }
  });

  it.each([
    ['ambiguous primary selection', (f: Fixture) => { f.primary.primary.push(f.cell); }],
    ['supplementary-only collection', (f: Fixture) => { f.primary.primary.pop(); }],
    ['removed required schedule slot', (f: Fixture) => { f.schedules.splice(0, 1); }],
    ['caller removes required schedule slot and its reference', (f: Fixture) => { f.schedules.splice(0, 1); f.cell.scheduleReferences.splice(0, 1); }],
    ['genuine prospective selected collection', (f: Fixture) => { f.cell.collection.acquisitionMode = 'GENUINE_PROSPECTIVE'; }],
    ['acquisition HTTP failure', (f: Fixture) => { f.acquisition.httpStatus = 503; }],
  ] as const)('rejects authenticated but out-of-scope inputs: %s', async (_label, change) => {
    const f = retainedFixture('S11R');
    change(f);
    expect(await aggregateMLBRetainedPrimaryTeamHistoryV1(pinFixture(f), f.selection)).toEqual(rejection);
  });

  it('rejects the reduced-projection format even with test-substituted pins', async () => {
    const f = retainedFixture('S11R');
    if (!('recordType' in f.projection)) throw new Error('Expected the S11R format');
    f.projection.recordType = 'scheduleMerged';
    expect(await aggregateMLBRetainedPrimaryTeamHistoryV1(pinFixture(f), f.selection)).toEqual(rejection);
  });
});