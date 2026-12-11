import { describe, expect, it, vi } from 'vitest';
import type { CompletedHistoricalTeamGame } from '@/lib/backtesting/mlb/live-history/types';
import * as historicalAggregator from '@/lib/backtesting/mlb/live-history/team-aggregator';
import { aggregateTeamHistory } from '@/lib/backtesting/mlb/live-history/team-aggregator';
import {
  aggregateMLBOperationalTeamHistoryV1,
  aggregateMLBRetainedPrimaryTeamHistoryV1,
  type MLBOperationalTeamHistoryAggregationInputV1,
  type MLBOperationalTeamHistoryAggregationResultV1,
  type MLBOperationalTeamHistoryExclusionV1,
} from '@/prediction/mlb/mlb-operational-team-history-aggregation-v1';
import {
  MLB_OPERATIONAL_TEAM_GAME_EVIDENCE_V1,
  type MLBOperationalTeamGameCollectionInputV1,
  type MLBOperationalTeamGameOutcomeObservationV1,
  type MLBOperationalTeamGameScheduleEntryV1,
} from '@/prediction/mlb/mlb-operational-team-game-evidence-v1';
import { MLB_RETAINED_PRIMARY_ARTIFACT_PINS_V1 } from '@/prediction/mlb/mlb-operational-team-history-retained-schedule-pins-v1';

describe('unsubstituted retained-primary production pins', () => {
  it('ships the five reviewed immutable artifact identities', () => {
    const { primaryInputs, S9, S11R } = MLB_RETAINED_PRIMARY_ARTIFACT_PINS_V1;
    const pins = [primaryInputs, S9.projection, S9.acquisition, S11R.projection, S11R.acquisition];
    expect(pins.map(({ path, bytes, sha256 }) => [path, bytes, sha256])).toEqual([
      ['P5F-C7B-S5B-S14R/inputs.json', 3032935, 'c020d2593e2ec7dea227f887f99e67a602b4c74409c784a071ba90007c8f4a71'],
      ['P5F-C7B-S5B-S9/schedule-observations.json', 1608074, 'b6839808950bfd6b88d3721b7304f594fe319a223a83f90eb9d9b0fd5829c21d'],
      ['P5F-C7B-S5B-S9/schedule-acquisition.json', 1929, 'f1ce708aecca58a82c4a62ad574831d9cecf49f7aeffeb3e7fef53a2466c0ea4'],
      ['P5F-C7B-S5B-S11R/schedule-allowlisted.json', 279462, '57dfb7ae5e31ad1c1c7abd8ac663012d0143e97830a69e24ce2e7278cf99e242'],
      ['P5F-C7B-S5B-S11R/schedule-attempt-ledger.json', 2135, '0006e9ec43794bc06e1f5cb9b0930a98901c429d478a3e678b56df3c74b8708a'],
    ]);
    expect([MLB_RETAINED_PRIMARY_ARTIFACT_PINS_V1, S9, S11R, ...pins].every(Object.isFrozen)).toBe(true);
  });

  it('does not evaluate a forged production-sized envelope or accept asserted trust anchors', async () => {
    const envelope = { primaryInputs: new Uint8Array(3032935), scheduleProjection: new Uint8Array(1608074),
      scheduleAcquisition: new Uint8Array(1929), trustAnchors: 'caller supplied', verifiedContext: new Map() };
    expect(await aggregateMLBRetainedPrimaryTeamHistoryV1(envelope, {
      targetGamePk: 822835, intendedTeamId: 141, gameTypePolicy: 'UNRESTRICTED_HISTORICAL_EXPERIMENT',
    })).toEqual({ status: 'REJECTED', code: 'UNVERIFIED_HISTORICAL_SCHEDULE_EVIDENCE' });
  });
});

const HOME = 110;
const AWAY = 111;
const OTHER_HOME = 220;
const OTHER_AWAY = 221;
const TARGET_GAME_PK = 900;
const CUTOFF = new Date('2026-07-16T09:00:00.000Z');
const TARGET_START = new Date('2026-07-20T17:00:00.000Z');
const R_ONLY = 'REGULAR_SEASON_ONLY_EXPERIMENT' as const;
const R_AND_S = 'REGULAR_AND_SPRING_EXPERIMENT' as const;

interface PriorGameSpec {
  readonly gamePk: number;
  readonly day: string;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly innings?: number | null;
  readonly gameType?: string | null;
  readonly status?: string;
  readonly homeTeamId?: number;
  readonly awayTeamId?: number;
  readonly sourceSeason?: number | null;
  readonly scheduledStart?: Date;
  readonly completedAt?: Date | null;
  readonly completedAtSource?: string | null;
  readonly scheduleAcquiredAt?: Date;
  readonly outcomeAcquiredAt?: Date;
}

interface PriorGamePair {
  readonly schedule: MLBOperationalTeamGameScheduleEntryV1;
  readonly outcome: MLBOperationalTeamGameOutcomeObservationV1;
}

function priorGame(spec: PriorGameSpec): PriorGamePair {
  const homeTeamId = spec.homeTeamId ?? HOME;
  const awayTeamId = spec.awayTeamId ?? AWAY;
  const sourceSeason = spec.sourceSeason === undefined ? 2026 : spec.sourceSeason;
  const gameType = spec.gameType === undefined ? 'R' : spec.gameType;
  const status = spec.status ?? 'FINAL';
  const scheduledStart =
    spec.scheduledStart ?? new Date(`${spec.day}T17:00:00.000Z`);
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
    homeTeamId,
    awayTeamId,
    sourceSeason,
    rawGameType: gameType,
    officialDate: spec.day,
    scheduledStart,
    status,
    scheduleSource: 'schedule-api',
    acquiredAt: scheduleAcquiredAt,
    providerObservationTime: null,
  };

  const outcome: MLBOperationalTeamGameOutcomeObservationV1 = {
    gamePk: spec.gamePk,
    homeTeamId,
    awayTeamId,
    sourceSeason,
    status,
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

function expectedGame(
  prior: PriorGamePair,
  intendedTeamId: number,
): CompletedHistoricalTeamGame {
  const schedule = prior.schedule;
  const outcome = prior.outcome;
  if (schedule.scheduledStart === null || outcome.completedAt === null) {
    throw new Error('Expected fixture must carry a scheduled start and completion.');
  }
  const isHome = schedule.homeTeamId === intendedTeamId;
  return {
    gamePk: schedule.gamePk,
    gameStart: schedule.scheduledStart,
    completedAt: outcome.completedAt,
    completedAtSource: 'LAST_COMPLETED_PLAY_END',
    status: 'FINAL',
    teamId: intendedTeamId,
    opponentTeamId: isHome ? schedule.awayTeamId : schedule.homeTeamId,
    isHome,
    runsScored: isHome ? outcome.homeScore : outcome.awayScore,
    runsAllowed: isHome ? outcome.awayScore : outcome.homeScore,
    innings: outcome.innings,
  };
}

function futureScheduleEntry(
  gamePk: number,
  status: string | null,
  scheduledStart: Date,
): MLBOperationalTeamGameScheduleEntryV1 {
  return {
    gamePk,
    homeTeamId: HOME,
    awayTeamId: AWAY,
    sourceSeason: 2026,
    rawGameType: 'R',
    officialDate: '2026-07-20',
    scheduledStart,
    status,
    scheduleSource: 'schedule-api',
    acquiredAt: new Date('2026-07-15T18:00:00.000Z'),
    providerObservationTime: null,
  };
}

function targetEntry(
  overrides: Partial<MLBOperationalTeamGameScheduleEntryV1> = {},
): MLBOperationalTeamGameScheduleEntryV1 {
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
    ...overrides,
  };
}

function baseCollection(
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
    acquisitionMode: 'GENUINE_PROSPECTIVE',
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
  collection: MLBOperationalTeamGameCollectionInputV1,
  gameTypePolicy:
    | 'REGULAR_SEASON_ONLY_EXPERIMENT'
    | 'REGULAR_AND_SPRING_EXPERIMENT',
): MLBOperationalTeamHistoryAggregationResultV1 {
  const input: MLBOperationalTeamHistoryAggregationInputV1 = {
    collection,
    gameTypePolicy,
  };
  return aggregateMLBOperationalTeamHistoryV1(input);
}

function blockedCodes(
  result: MLBOperationalTeamHistoryAggregationResultV1,
): readonly string[] {
  return result.blockedReasons.map((reason) => reason.code);
}

function exclusionFor(
  result: MLBOperationalTeamHistoryAggregationResultV1,
  gamePk: number,
): MLBOperationalTeamHistoryExclusionV1 | undefined {
  return result.excludedGameIds.find((entry) => entry.gamePk === gamePk);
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

function containsDate(value: unknown): boolean {
  if (value instanceof Date) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => containsDate(item));
  return Object.values(value as Record<string, unknown>).some((item) =>
    containsDate(item),
  );
}

describe('MLB operational team history aggregation adapter - valid diagnostics', () => {
  it('aggregates a valid home-team diagnostic population', () => {
    const result = run(
      baseCollection([
        priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
        priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 6 }),
      ]),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.blockedReasons).toEqual([]);
    expect(result.includedGameIds).toEqual([1001, 1002]);
    expect(result.team).toMatchObject({
      intendedTeamId: HOME,
      intendedTeamSide: 'home',
    });
    expect(result.aggregate?.sampleSize).toBe(2);
    expect(result.aggregate?.wins).toBe(1);
    expect(result.aggregate?.losses).toBe(1);
    expect(result.aggregate?.runsScored).toBe(6);
    expect(result.aggregate?.runsAllowed).toBe(9);
    expect(result.aggregate?.winRate).toBe(0.5);
  });

  it('aggregates a valid away-team diagnostic population', () => {
    const result = run(
      baseCollection(
        [
          priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
          priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 6 }),
        ],
        { intendedTeamId: AWAY },
      ),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.team).toMatchObject({
      intendedTeamId: AWAY,
      intendedTeamSide: 'away',
    });
    expect(result.includedGameIds).toEqual([1001, 1002]);
    expect(result.aggregate?.wins).toBe(1);
    expect(result.aggregate?.losses).toBe(1);
    expect(result.aggregate?.runsScored).toBe(9);
    expect(result.aggregate?.runsAllowed).toBe(6);
    expect(result.aggregate?.winRate).toBe(0.5);
  });

  it('is numerically equivalent to a direct aggregateTeamHistory call', () => {
    const priors = [
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
      priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 4, awayScore: 1, homeTeamId: AWAY, awayTeamId: HOME }),
      priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 6, awayScore: 2, innings: 11 }),
    ];
    const result = run(baseCollection(priors), R_ONLY);

    const expectedGames: CompletedHistoricalTeamGame[] = [
      {
        gamePk: 1001,
        gameStart: new Date('2026-07-10T17:00:00.000Z'),
        completedAt: new Date('2026-07-10T19:30:00.000Z'),
        completedAtSource: 'LAST_COMPLETED_PLAY_END',
        status: 'FINAL',
        teamId: HOME,
        opponentTeamId: AWAY,
        isHome: true,
        runsScored: 5,
        runsAllowed: 3,
        innings: 9,
      },
      {
        gamePk: 1002,
        gameStart: new Date('2026-07-12T17:00:00.000Z'),
        completedAt: new Date('2026-07-12T19:30:00.000Z'),
        completedAtSource: 'LAST_COMPLETED_PLAY_END',
        status: 'FINAL',
        teamId: HOME,
        opponentTeamId: AWAY,
        isHome: false,
        runsScored: 1,
        runsAllowed: 4,
        innings: 9,
      },
      {
        gamePk: 1003,
        gameStart: new Date('2026-07-14T17:00:00.000Z'),
        completedAt: new Date('2026-07-14T19:30:00.000Z'),
        completedAtSource: 'LAST_COMPLETED_PLAY_END',
        status: 'FINAL',
        teamId: HOME,
        opponentTeamId: AWAY,
        isHome: true,
        runsScored: 6,
        runsAllowed: 2,
        innings: 11,
      },
    ];

    expect(result.aggregate).toEqual(
      aggregateTeamHistory(expectedGames, HOME, CUTOFF),
    );
  });

  it('exposes all five feature families from the existing aggregate', () => {
    const result = run(
      baseCollection([
        priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
        priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 4 }),
        priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 6, awayScore: 2, innings: 11 }),
      ]),
      R_ONLY,
    );

    const aggregate = result.aggregate;
    expect(aggregate).not.toBeNull();
    expect(aggregate?.runsScoredPerGame).toBe(4);
    expect(aggregate?.runsAllowedPerGame).toBe(3);
    expect(aggregate?.winRate).toBe(2 / 3);
    expect(aggregate?.extraInningGames).toBe(1);
    expect(aggregate?.gamesInPrevious3Days).toBe(1);
    expect(aggregate?.gamesPlayed).toBe(3);
  });
});

describe('MLB operational team history aggregation adapter - experimental policy', () => {
  it('honours the explicit R-only policy and excludes spring games', () => {
    const result = run(
      baseCollection([
        priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
        priorGame({ gamePk: 1002, day: '2026-07-11', homeScore: 4, awayScore: 2, gameType: 'S' }),
        priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 2, awayScore: 1 }),
      ]),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.gameTypePolicy.policy).toBe('REGULAR_SEASON_ONLY_EXPERIMENT');
    expect(result.gameTypePolicy.includedGameTypes).toEqual(['R']);
    expect(result.includedGameIds).toEqual([1001, 1003]);
    expect(exclusionFor(result, 1002)).toEqual({
      gamePk: 1002,
      reason: 'GAME_TYPE_POLICY_EXCLUSION',
    });
    expect(result.aggregate?.gamesPlayed).toBe(2);
    expect(result.aggregate?.runsScored).toBe(7);
  });

  it('includes spring games only under the explicit R-and-S policy', () => {
    const priors = [
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
      priorGame({ gamePk: 1002, day: '2026-07-11', homeScore: 4, awayScore: 2, gameType: 'S' }),
      priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 2, awayScore: 1 }),
    ];
    const result = run(baseCollection(priors), R_AND_S);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.gameTypePolicy.policy).toBe('REGULAR_AND_SPRING_EXPERIMENT');
    expect(result.gameTypePolicy.includedGameTypes).toEqual(['R', 'S']);
    expect(result.includedGameIds).toEqual([1001, 1002, 1003]);
    expect(result.aggregate?.gamesPlayed).toBe(3);
    expect(result.aggregate?.runsScored).toBe(11);
  });

  it('produces different results when spring games change the population', () => {
    const priors = [
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
      priorGame({ gamePk: 1002, day: '2026-07-11', homeScore: 4, awayScore: 2, gameType: 'S' }),
      priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 2, awayScore: 1 }),
    ];
    const collection = baseCollection(priors);

    const regularOnly = run(collection, R_ONLY);
    const regularAndSpring = run(collection, R_AND_S);

    expect(regularOnly.aggregate?.gamesPlayed).toBe(2);
    expect(regularAndSpring.aggregate?.gamesPlayed).toBe(3);
    expect(regularAndSpring.aggregate).not.toEqual(regularOnly.aggregate);
  });

  it('rejects missing or unsupported policy values without defaulting', () => {
    const collection = baseCollection([
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
    ]);

    const missingPolicy = {
      collection,
      gameTypePolicy: undefined,
    } as unknown as MLBOperationalTeamHistoryAggregationInputV1;
    const missingResult = aggregateMLBOperationalTeamHistoryV1(missingPolicy);
    expect(missingResult.aggregationStatus).toBe('BLOCKED');
    expect(missingResult.aggregate).toBeNull();
    expect(missingResult.gameTypePolicy.policy).toBeNull();
    expect(missingResult.gameTypePolicy.selectionStatus).toBe('NOT_SELECTED');
    expect(blockedCodes(missingResult)).toContain(
      'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY',
    );

    const unsupportedInput = {
      collection,
      gameTypePolicy: 'REGULAR_AND_POSTSEASON_EXPERIMENT',
    } as unknown as MLBOperationalTeamHistoryAggregationInputV1;
    const unsupportedResult =
      aggregateMLBOperationalTeamHistoryV1(unsupportedInput);
    expect(unsupportedResult.aggregationStatus).toBe('BLOCKED');
    expect(unsupportedResult.aggregate).toBeNull();
    expect(blockedCodes(unsupportedResult)).toContain(
      'MISSING_OR_UNSUPPORTED_GAME_TYPE_POLICY',
    );
  });
});

describe('MLB operational team history aggregation adapter - fail closed', () => {
  it('blocks when a required outcome is missing', () => {
    const prior = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const result = run(
      baseCollection([], {
        schedule: [prior.schedule, targetEntry()],
        outcomes: [],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(blockedCodes(result)).toContain('MISSING_REQUIRED_OBSERVATION_POPULATION');
    expect(blockedCodes(result)).toContain('MISSING_REQUIRED_OUTCOME_OBSERVATION');
    expect(exclusionFor(result, 1001)?.reason).toBe(
      'MISSING_REQUIRED_OUTCOME_OBSERVATION',
    );
  });

  it('blocks duplicate relevant game IDs', () => {
    const prior = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const result = run(
      baseCollection([], {
        schedule: [prior.schedule, prior.schedule, targetEntry()],
        outcomes: [prior.outcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('DUPLICATE_OR_CONFLICTING_GAME_IDS');
  });

  it('blocks conflicting team identity', () => {
    const prior = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const conflictingOutcome: MLBOperationalTeamGameOutcomeObservationV1 = {
      ...prior.outcome,
      homeTeamId: 999,
    };
    const result = run(
      baseCollection([], {
        schedule: [prior.schedule, targetEntry()],
        outcomes: [conflictingOutcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('TEAM_SIDE_IDENTITY_NOT_FULLY_VERIFIED');
    expect(blockedCodes(result)).toContain('DUPLICATE_OR_CONFLICTING_GAME_IDS');
  });

  it('blocks a missing source season', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      sourceSeason: null,
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('MISSING_SOURCE_SEASON');
  });

  it('blocks a missing raw gameType', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      gameType: null,
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('MISSING_RAW_GAME_TYPE');
    expect(exclusionFor(result, 1001)?.reason).toBe('MISSING_RAW_GAME_TYPE');
  });

  it('blocks missing required innings evidence', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      innings: null,
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('MISSING_INNINGS_EVIDENCE');
  });

  it('blocks missing final completion evidence', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      completedAt: null as unknown as Date,
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('MISSING_FINAL_COMPLETION');
  });

  it('blocks an ambiguous non-final completion', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      status: 'SUSPENDED',
      completedAt: new Date('2026-07-10T20:00:00.000Z'),
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('NON_FINAL_STATUS_WITH_COMPLETION');
  });

  it('preserves an observed zero score and blocks a missing score', () => {
    const zeroGame = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 0, awayScore: 5 });
    const normalGame = priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 3, awayScore: 1 });
    const zeroResult = run(baseCollection([zeroGame, normalGame]), R_ONLY);

    expect(zeroResult.aggregationStatus).toBe('COMPUTED');
    expect(zeroResult.includedGameIds).toEqual([1001, 1002]);
    expect(zeroResult.aggregate?.gamesPlayed).toBe(2);
    expect(zeroResult.aggregate?.runsScored).toBe(3);
    expect(zeroResult.aggregate?.runsScoredPerGame).toBe(1.5);

    const missingScoreGame = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: null,
      awayScore: 5,
    });
    const missingResult = run(baseCollection([missingScoreGame, normalGame]), R_ONLY);
    expect(missingResult.aggregationStatus).toBe('BLOCKED');
    expect(missingResult.aggregate).toBeNull();
    expect(blockedCodes(missingResult)).toContain('MISSING_FINAL_SCORES');
  });

  it('enforces the strict cutoff boundary', () => {
    const exactlyAtCutoff = priorGame({
      gamePk: 1001,
      day: '2026-07-16',
      homeScore: 2,
      awayScore: 1,
      scheduledStart: new Date('2026-07-16T07:00:00.000Z'),
      completedAt: new Date('2026-07-16T09:00:00.000Z'),
      scheduleAcquiredAt: new Date('2026-07-16T08:00:00.000Z'),
      outcomeAcquiredAt: new Date('2026-07-16T09:00:00.000Z'),
    });
    const oneMilliSecondBefore = priorGame({
      gamePk: 1002,
      day: '2026-07-16',
      homeScore: 4,
      awayScore: 0,
      scheduledStart: new Date('2026-07-16T07:30:00.000Z'),
      completedAt: new Date('2026-07-16T08:59:59.999Z'),
      scheduleAcquiredAt: new Date('2026-07-16T08:00:00.000Z'),
      outcomeAcquiredAt: new Date('2026-07-16T08:59:59.999Z'),
    });

    const result = run(baseCollection([exactlyAtCutoff, oneMilliSecondBefore]), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1002]);
    expect(exclusionFor(result, 1001)?.reason).toBe('CUTOFF_NOT_STRICTLY_BEFORE');
    expect(result.aggregate?.gamesPlayed).toBe(1);
    expect(result.aggregate?.runsScored).toBe(4);
  });

  it('blocks a post-cutoff prospective acquisition', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      outcomeAcquiredAt: new Date('2026-07-17T10:00:00.000Z'),
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('POST_CUTOFF_PROSPECTIVE_OBSERVATION');
  });

  it('keeps historical reconstruction historical and never claims prospective availability', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      outcomeAcquiredAt: new Date('2026-07-17T10:00:00.000Z'),
      scheduleAcquiredAt: new Date('2026-07-17T10:05:00.000Z'),
    });
    const result = run(
      baseCollection([], {
        schedule: [prior.schedule, targetEntry()],
        outcomes: [prior.outcome],
        acquisitionMode: 'HISTORICAL_RECONSTRUCTION',
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.evidenceAcquisitionMode).toBe('HISTORICAL_RECONSTRUCTION');
    expect(result.historicalAvailabilityDemonstrated).toBe(false);
    expect(result.historicalCompatibility).toBe('UNRESOLVED');
    expect(result.reconciliation.unresolvedSourceEvidence).toContain(
      'HISTORICAL_RECONSTRUCTION_ACQUIRED_AFTER_CUTOFF',
    );
    expect(result.includedGameIds).toEqual([1001]);
    expect(result.aggregate?.wins).toBe(1);
  });

  it('excludes future schedule entries without outcomes', () => {
    const past = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const future = {
      schedule: {
        gamePk: 1002,
        homeTeamId: HOME,
        awayTeamId: AWAY,
        sourceSeason: 2026,
        rawGameType: 'R',
        officialDate: '2026-07-20',
        scheduledStart: new Date('2026-07-20T17:00:00.000Z'),
        status: 'UPCOMING',
        scheduleSource: 'schedule-api',
        acquiredAt: new Date('2026-07-15T18:00:00.000Z'),
        providerObservationTime: null,
      } as MLBOperationalTeamGameScheduleEntryV1,
    };
    const result = run(
      baseCollection([past], {
        schedule: [past.schedule, future.schedule, targetEntry()],
        outcomes: [past.outcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001]);
    expect(exclusionFor(result, 1002)?.reason).toBe('FUTURE_GAME_WITHOUT_OUTCOME');
    expect(result.aggregate?.gamesPlayed).toBe(1);
  });

  it('does not treat an empty evidence array as a complete empty history', () => {
    const result = run(baseCollection([], {
      schedule: [],
      outcomes: [],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(blockedCodes(result)).toContain(
      'EMPTY_COLLECTION_DOES_NOT_PROVE_COMPLETE_EMPTY_SEASON',
    );
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });

  it('returns a zero-sample diagnostic without claiming a complete empty history', () => {
    const futureOne = {
      schedule: {
        gamePk: 1002,
        homeTeamId: HOME,
        awayTeamId: AWAY,
        sourceSeason: 2026,
        rawGameType: 'R',
        officialDate: '2026-07-20',
        scheduledStart: new Date('2026-07-20T17:00:00.000Z'),
        status: 'UPCOMING',
        scheduleSource: 'schedule-api',
        acquiredAt: new Date('2026-07-15T18:00:00.000Z'),
        providerObservationTime: null,
      } as MLBOperationalTeamGameScheduleEntryV1,
    };
    const futureTwo = {
      schedule: {
        gamePk: 1003,
        homeTeamId: HOME,
        awayTeamId: AWAY,
        sourceSeason: 2026,
        rawGameType: 'R',
        officialDate: '2026-07-21',
        scheduledStart: new Date('2026-07-21T17:00:00.000Z'),
        status: 'UPCOMING',
        scheduleSource: 'schedule-api',
        acquiredAt: new Date('2026-07-15T18:00:00.000Z'),
        providerObservationTime: null,
      } as MLBOperationalTeamGameScheduleEntryV1,
    };
    const result = run(
      baseCollection([], {
        schedule: [futureOne.schedule, futureTwo.schedule, targetEntry()],
        outcomes: [],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED_WITHOUT_ELIGIBLE_GAMES');
    expect(result.includedGameIds).toEqual([]);
    expect(result.aggregate?.sampleSize).toBe(0);
    expect(result.aggregate?.winRate).toBeNull();
    expect(result.aggregate?.runsScoredPerGame).toBeNull();
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });
});

describe('MLB operational team history aggregation adapter - boundaries', () => {
  it('does not claim production authorization or external completeness', () => {
    const result = run(
      baseCollection([
        priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
        priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 4 }),
      ]),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.productionActivationAuthorized).toBe(false);
    expect(result.candidate003Compatibility).toBe('NOT_ASSERTED');
    expect(result.activationStatus).toBe('NOT_ACTIVATED');
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
    expect(result.reconciliation.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
    expect(result.historicalCompatibility).toBe('UNRESOLVED');
    expect(result.gameTypePolicyStatus).toBe('UNRESOLVED');
    expect(result.gameTypePolicy.scientificStatus).toBe('UNRESOLVED');
    expect(result.featureMaterialization).toBe('NOT_PERFORMED');
    expect(result.canonicalFeatureVector).toBeNull();
  });

  it('does not let a caller expected game count override completeness', () => {
    const collection = baseCollection(
      [
        priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
        priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 4 }),
      ],
      { expectedGameCount: 999 },
    );
    const result = run(collection, R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001, 1002]);
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
    expect(result.reconciliation.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });

  it('is deterministic and does not mutate its input or expose mutable Dates', () => {
    const collection = deepFreeze(
      baseCollection([
        priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
        priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 4, innings: 12 }),
      ]),
    );
    const snapshot = JSON.stringify(collection);

    const first = run(collection, R_ONLY);
    const second = run(collection, R_ONLY);

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(JSON.stringify(collection)).toBe(snapshot);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.aggregate)).toBe(true);
    expect(containsDate(first)).toBe(false);
  });

  it('returns no aggregate and no included IDs when blocked', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      innings: null,
    });
    const result = run(baseCollection([], {
      schedule: [prior.schedule, targetEntry()],
      outcomes: [prior.outcome],
    }), R_ONLY);

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(result.blockedReasons.length).toBeGreaterThan(0);
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');
  });
});

describe('MLB operational team history aggregation adapter - tie semantics', () => {
  it('passes a valid tie through the aggregator and excludes it from the retained population', () => {
    const priors = [
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
      priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 1, awayScore: 6 }),
      priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 4, awayScore: 4 }),
    ];
    const result = run(baseCollection(priors), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.blockedReasons).toEqual([]);
    expect(result.includedGameIds).toEqual([1001, 1002]);
    expect(exclusionFor(result, 1003)?.reason).toBe(
      'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
    );
    expect(result.aggregate?.sampleSize).toBe(2);
    expect(result.aggregate?.wins).toBe(1);
    expect(result.aggregate?.losses).toBe(1);
    expect(result.aggregate?.warnings).toContain('tied_score_excluded_1003');

    const expected = priors.map((prior) => expectedGame(prior, HOME));
    expect(result.aggregate).toEqual(aggregateTeamHistory(expected, HOME, CUTOFF));
  });

  it('handles a tied spring-training game under the explicit R-and-S policy', () => {
    const priors = [
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 }),
      priorGame({ gamePk: 1002, day: '2026-03-15', homeScore: 3, awayScore: 3, gameType: 'S' }),
      priorGame({ gamePk: 1003, day: '2026-07-14', homeScore: 2, awayScore: 1 }),
    ];
    const result = run(baseCollection(priors), R_AND_S);

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001, 1003]);
    expect(exclusionFor(result, 1002)?.reason).toBe(
      'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
    );
    expect(result.aggregate?.gamesPlayed).toBe(2);
    expect(result.aggregate?.runsScored).toBe(7);

    const expected = priors.map((prior) => expectedGame(prior, HOME));
    expect(result.aggregate).toEqual(aggregateTeamHistory(expected, HOME, CUTOFF));
  });

  it('preserves zero-sample semantics when the collection contains only valid ties', () => {
    const priors = [
      priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 4, awayScore: 4 }),
      priorGame({ gamePk: 1002, day: '2026-07-12', homeScore: 2, awayScore: 2 }),
    ];
    const result = run(baseCollection(priors), R_ONLY);

    expect(result.aggregationStatus).toBe('COMPUTED_WITHOUT_ELIGIBLE_GAMES');
    expect(result.includedGameIds).toEqual([]);
    expect(exclusionFor(result, 1001)?.reason).toBe(
      'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
    );
    expect(exclusionFor(result, 1002)?.reason).toBe(
      'TIED_SCORE_EXCLUDED_BY_EXISTING_AGGREGATOR',
    );
    expect(result.aggregate?.sampleSize).toBe(0);
    expect(result.aggregate?.winRate).toBeNull();
    expect(result.aggregate?.warnings).toEqual(
      expect.arrayContaining([
        'tied_score_excluded_1001',
        'tied_score_excluded_1002',
      ]),
    );
    expect(result.externalScheduleCompleteness).toBe('NOT_ESTABLISHED');

    const expected = priors.map((prior) => expectedGame(prior, HOME));
    expect(result.aggregate).toEqual(aggregateTeamHistory(expected, HOME, CUTOFF));
  });
});

describe('MLB operational team history aggregation adapter - completion source provenance', () => {
  it('maps a LAST_COMPLETED_PLAY_END completion source honestly', () => {
    const result = run(
      baseCollection([
        priorGame({
          gamePk: 1001,
          day: '2026-07-10',
          homeScore: 5,
          awayScore: 3,
          completedAtSource: 'LAST_COMPLETED_PLAY_END',
        }),
      ]),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('COMPUTED');
    expect(result.includedGameIds).toEqual([1001]);
    expect(result.aggregate?.sampleSize).toBe(1);
  });

  it('blocks a missing completion source instead of inventing last-play provenance', () => {
    const result = run(
      baseCollection([
        priorGame({
          gamePk: 1001,
          day: '2026-07-10',
          homeScore: 5,
          awayScore: 3,
          completedAtSource: null,
        }),
      ]),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(blockedCodes(result)).toContain(
      'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END',
    );
    expect(exclusionFor(result, 1001)?.reason).toBe(
      'UNSUPPORTED_COMPLETION_SOURCE',
    );
  });

  it('blocks an unsupported completion source instead of relabeling it', () => {
    const result = run(
      baseCollection([
        priorGame({
          gamePk: 1001,
          day: '2026-07-10',
          homeScore: 5,
          awayScore: 3,
          completedAtSource: 'last_played_game',
        }),
      ]),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(blockedCodes(result)).toContain(
      'COMPLETION_SOURCE_NOT_LAST_COMPLETED_PLAY_END',
    );
    expect(exclusionFor(result, 1001)?.reason).toBe(
      'UNSUPPORTED_COMPLETION_SOURCE',
    );
  });
});

describe('MLB operational team history aggregation adapter - prospective schedule availability', () => {
  it('blocks a post-cutoff collection schedule acquisition even when per-game records are pre-cutoff', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
      scheduleAcquiredAt: new Date('2026-07-10T18:00:00.000Z'),
      outcomeAcquiredAt: new Date('2026-07-10T19:35:00.000Z'),
    });
    const result = run(
      baseCollection([], {
        schedule: [prior.schedule, targetEntry()],
        outcomes: [prior.outcome],
        scheduleAcquiredAt: new Date('2026-07-17T10:00:00.000Z'),
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(result.includedGameIds).toEqual([]);
    expect(blockedCodes(result)).toContain(
      'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY',
    );
  });

  it('blocks a missing collection schedule acquisition in a nonempty prospective collection', () => {
    const prior = priorGame({
      gamePk: 1001,
      day: '2026-07-10',
      homeScore: 5,
      awayScore: 3,
    });
    const result = run(
      baseCollection([], {
        schedule: [prior.schedule, targetEntry()],
        outcomes: [prior.outcome],
        scheduleAcquiredAt: null,
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain(
      'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY',
    );
  });

  it('blocks a zero-sample collection with a post-cutoff collection schedule acquisition', () => {
    const futureOne = futureScheduleEntry(1002, 'UPCOMING', new Date('2026-07-20T17:00:00.000Z'));
    const futureTwo = futureScheduleEntry(1003, 'UPCOMING', new Date('2026-07-21T17:00:00.000Z'));
    const result = run(
      baseCollection([], {
        schedule: [futureOne, futureTwo, targetEntry()],
        outcomes: [],
        scheduleAcquiredAt: new Date('2026-07-17T10:00:00.000Z'),
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain(
      'COLLECTION_SCHEDULE_ACQUISITION_NOT_PRE_CUTOFF_AVAILABILITY',
    );
  });

  it('does not treat an active or final no-outcome entry as clearly future', () => {
    const past = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const futureFinal = futureScheduleEntry(1002, 'FINAL', new Date('2026-07-20T17:00:00.000Z'));
    const futureLive = futureScheduleEntry(1003, 'LIVE', new Date('2026-07-21T17:00:00.000Z'));
    const futureSuspended = futureScheduleEntry(1004, 'SUSPENDED', new Date('2026-07-22T17:00:00.000Z'));
    const futureResumed = futureScheduleEntry(1005, 'RESUMED', new Date('2026-07-23T17:00:00.000Z'));
    const futureAmbiguous = futureScheduleEntry(1006, null, new Date('2026-07-24T17:00:00.000Z'));
    const result = run(
      baseCollection([past], {
        schedule: [
          past.schedule,
          futureFinal,
          futureLive,
          futureSuspended,
          futureResumed,
          futureAmbiguous,
          targetEntry(),
        ],
        outcomes: [past.outcome],
      }),
      R_ONLY,
    );

    expect(result.aggregationStatus).toBe('BLOCKED');
    expect(result.aggregate).toBeNull();
    expect(blockedCodes(result)).toContain('MISSING_REQUIRED_OUTCOME_OBSERVATION');
    expect(exclusionFor(result, 1002)?.reason).toBe(
      'MISSING_REQUIRED_OUTCOME_OBSERVATION',
    );
  });

  it('blocks both the result and the scoped ledger on an unexplained aggregator sample mismatch', () => {
    const game = priorGame({ gamePk: 1001, day: '2026-07-10', homeScore: 5, awayScore: 3 });
    const baseline = run(baseCollection([game]), R_ONLY);
    expect(baseline.aggregate?.sampleSize).toBe(1);
    if (baseline.aggregate === null) throw new Error('Expected an aggregate for the valid control fixture.');
    const delegated = vi.spyOn(historicalAggregator, 'aggregateTeamHistory')
      .mockReturnValueOnce({ ...baseline.aggregate, sampleSize: 0 });
    try {
      const result = run(baseCollection([game]), R_ONLY);
      expect(delegated).toHaveBeenCalledTimes(1);
      expect(result.aggregationStatus).toBe('BLOCKED');
      expect(result.populationReconciliation.scopedStatus).toBe('BLOCKED');
      expect(result.populationReconciliation.validatorReconciliationStatus).toBe('INTERNALLY_RECONCILED');
      expect(result.aggregate).toBeNull();
      expect(result.includedGameIds).toEqual([]);
      expect(blockedCodes(result)).toContain('AGGREGATOR_POPULATION_MISMATCH');
    } finally {
      delegated.mockRestore();
    }
  });
});