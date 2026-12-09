import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import type {
  BullpenProfile,
  MLBGameResearchSnapshot,
  MLBScheduleGame,
  TeamBattingProfile,
  TeamBattingStatsRaw,
} from '@/lib/research-data/types';
import {
  buildMLBRealDataPregameSnapshot,
  type MLBRealDataPregameSnapshotBridgeInput,
} from '@/prediction/mlb/mlb-real-data-pregame-snapshot-bridge';
import type {
  MLBCanonicalPregameSnapshot,
  MLBPregameSnapshotSection,
} from '@/prediction/mlb/mlb-pregame-snapshot-contract';
import {
  extractMLBLeakageSafeFeatureVector,
  type MLBFeatureVector,
} from '@/prediction/mlb/mlb-feature-vector-contract';
import { applyCandidate003ProspectiveFeatureCompatibility } from '@/prediction/mlb/mlb-candidate-003-prospective-feature-compatibility';
import { MLB_REAL_PREGAME_WINNER_FEATURE_MANIFEST_V1 } from '@/prediction/mlb/mlb-real-pregame-winner-feature-manifest-v1';
import {
  buildMLBOperationalTeamRateSnapshotV1,
  MLB_OPERATIONAL_TEAM_RATE_SNAPSHOT_BRIDGE_V1,
} from '@/prediction/mlb/mlb-operational-team-rate-snapshot-bridge-v1';
import { deriveMLBOperationalTeamRatesV1 } from '@/prediction/mlb/mlb-operational-team-rates-v1';

const SOURCE_DIR = fileURLToPath(
  new URL('../../../src/prediction/mlb/', import.meta.url),
);
const WRAPPER_SOURCE_PATH = `${SOURCE_DIR}mlb-operational-team-rate-snapshot-bridge-v1.ts`;
const BRIDGE_SOURCE_PATH = `${SOURCE_DIR}mlb-real-data-pregame-snapshot-bridge.ts`;

const BRIDGE_SOURCE_SHA256 =
  'd6cba4e05adcf5941a664ab92e5f960166845436c770c8ddef59037013b7031e';

/**
 * Pinned SHA-256 of JSON.stringify(buildMLBRealDataPregameSnapshot(defaultInput).value)
 * for the unmodified, unenriched fixture. Any change to the shared bridge, its
 * validation, or the fixture's canonical output changes this digest.
 */
const ORIGINAL_BRIDGE_OUTPUT_SHA256 =
  '637dd24a247e3d21200b947dd34ef07543fa00ddd574ee4aecf0853a19e740e9';

const GAME_PK = 12345;
const OFFICIAL_DATE = '2026-07-15';
const START_TIME_UTC = new Date('2026-07-15T12:00:00Z');
const DATA_CUTOFF = new Date('2026-07-15T09:30:00Z');
const SOURCE_TIMESTAMP = new Date('2026-07-15T09:00:00Z');

const HOME_TEAM_ID = 110;
const AWAY_TEAM_ID = 111;
const HOME_TEAM_NAME = 'New York Yankees';
const AWAY_TEAM_NAME = 'Boston Red Sox';

const HOME_RUNS = 450;
const HOME_GAMES = 150;
const HOME_WINS = 90;
const HOME_LOSSES = 60;

const AWAY_RUNS = 300;
const AWAY_GAMES = 120;
const AWAY_WINS = 40;
const AWAY_LOSSES = 80;

const TARGET_FEATURE_IDS = [
  'awayRunsScoredPerGame',
  'awayWinRate',
  'homeRunsScoredPerGame',
  'homeWinRate',
] as const;

/**
 * Test-only shape override. Provider payloads reach the wrapper without a
 * runtime schema, so unusable counts are exercised by overriding typed fields
 * with values the declared type cannot express. The wrapper must therefore
 * read every count with runtime guards and fail closed.
 */
function malformed<T>(value: unknown): T {
  return value as T;
}

function buildTeamBattingStats(
  overrides: Partial<TeamBattingStatsRaw> = {},
): TeamBattingStatsRaw {
  return {
    gamesPlayed: HOME_GAMES,
    runs: HOME_RUNS,
    hits: 400,
    homeRuns: 80,
    strikeOuts: 900,
    baseOnBalls: 350,
    avg: '0.267',
    obp: '0.340',
    slg: '0.450',
    ops: '0.790',
    atBats: 1500,
    plateAppearances: 1700,
    totalBases: 675,
    rbi: 420,
    leftOnBase: 300,
    babip: '0.300',
    atBatsPerHomeRun: '18.75',
    ...overrides,
  };
}

function buildTeamBattingProfile(
  teamId: number,
  teamName: string,
  seasonStats: TeamBattingStatsRaw | null,
  fetchedAt: Date = DATA_CUTOFF,
): TeamBattingProfile {
  return {
    teamId,
    teamName,
    seasonStats,
    completeness: 100,
    warnings: [],
    provenance: {
      source: 'mlb-stats-api:teamBatting',
      fetchedAt,
      sourceTimestamp: SOURCE_TIMESTAMP,
      isLive: false,
      warnings: [],
    },
  };
}

function buildStaleDerivedStats(
  overrides: Partial<TeamBattingStatsRaw> = {},
  staleDerived: Readonly<Record<string, unknown>> = {},
): TeamBattingStatsRaw {
  return malformed<TeamBattingStatsRaw>({
    ...buildTeamBattingStats(overrides),
    ...staleDerived,
  });
}

function buildBullpenProfile(teamId: number, teamName: string): BullpenProfile {
  return {
    teamId,
    teamName,
    seasonStats: null,
    recentWorkload: {
      games: 3,
      inningsPitched: '2.1',
      hits: 4,
      walks: 2,
      earnedRuns: 3,
      battersFaced: 12,
    },
    confirmedRelieverAvailability: 'KNOWN',
    completeness: 100,
    warnings: [],
    provenance: {
      source: 'mlb-stats-api:bullpen',
      fetchedAt: DATA_CUTOFF,
      sourceTimestamp: SOURCE_TIMESTAMP,
      isLive: false,
      warnings: [],
    },
  };
}

function buildScheduleGame(
  overrides: Partial<MLBScheduleGame> = {},
): MLBScheduleGame {
  return {
    gamePk: GAME_PK,
    gameType: 'R',
    gameNumber: 1,
    officialDate: OFFICIAL_DATE,
    gameDate: OFFICIAL_DATE,
    startTimeUtc: START_TIME_UTC,
    status: 'UPCOMING',
    homeTeamId: HOME_TEAM_ID,
    homeTeamName: HOME_TEAM_NAME,
    awayTeamId: AWAY_TEAM_ID,
    awayTeamName: AWAY_TEAM_NAME,
    venueId: 1,
    venueName: 'Yankee Stadium',
    dayNight: 'day',
    scheduledInnings: 9,
    doubleHeader: 'N',
    seriesGameNumber: 1,
    gamesInSeries: 3,
    seriesDescription: 'Regular Season',
    leagueRecord: {
      home: { wins: HOME_WINS, losses: HOME_LOSSES, pct: '0.600' },
      away: { wins: AWAY_WINS, losses: AWAY_LOSSES, pct: '0.333' },
    },
    probablePitchers: {
      home: null,
      away: null,
    },
    ...overrides,
  };
}

function buildResearchSnapshot(
  overrides: Partial<MLBGameResearchSnapshot> = {},
): MLBGameResearchSnapshot {
  return {
    event: {
      id: 'event-1',
      externalId: String(GAME_PK),
      sport: 'mlb',
      league: 'MLB',
      leagueSlug: 'mlb',
      homeTeam: HOME_TEAM_NAME,
      awayTeam: AWAY_TEAM_NAME,
      startTimeUtc: START_TIME_UTC,
      status: 'UPCOMING',
      createdAt: new Date('2026-07-15T08:00:00Z'),
      updatedAt: DATA_CUTOFF,
    },
    probablePitchers: {
      home: null,
      away: null,
    },
    pitcherStats: {
      home: null,
      away: null,
    },
    teamBatting: {
      home: null,
      away: null,
    },
    bullpen: {
      home: buildBullpenProfile(HOME_TEAM_ID, HOME_TEAM_NAME),
      away: buildBullpenProfile(AWAY_TEAM_ID, AWAY_TEAM_NAME),
    },
    venue: null,
    weather: null,
    completeness: 100,
    warnings: [],
    provenance: [
      {
        source: 'mlb-stats-api:schedule',
        fetchedAt: DATA_CUTOFF,
        sourceTimestamp: SOURCE_TIMESTAMP,
        isLive: false,
        warnings: [],
      },
      {
        source: 'mlb-stats-api:teamBatting',
        fetchedAt: DATA_CUTOFF,
        sourceTimestamp: SOURCE_TIMESTAMP,
        isLive: false,
        warnings: [],
      },
    ],
    generatedAt: DATA_CUTOFF,
    ...overrides,
  };
}

function buildResearchWithTeamBatting(
  home: TeamBattingProfile | null,
  away: TeamBattingProfile | null,
  overrides: Partial<MLBGameResearchSnapshot> = {},
): MLBGameResearchSnapshot {
  return buildResearchSnapshot({
    teamBatting: { home, away },
    ...overrides,
  });
}

function buildBridgeInput(
  scheduleGame: MLBScheduleGame = buildScheduleGame(),
  researchSnapshot: MLBGameResearchSnapshot = buildResearchWithTeamBatting(
    buildTeamBattingProfile(
      HOME_TEAM_ID,
      HOME_TEAM_NAME,
      buildTeamBattingStats({ runs: HOME_RUNS, gamesPlayed: HOME_GAMES }),
    ),
    buildTeamBattingProfile(
      AWAY_TEAM_ID,
      AWAY_TEAM_NAME,
      buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
    ),
  ),
): MLBRealDataPregameSnapshotBridgeInput {
  return { scheduleGame, researchSnapshot };
}

function buildAlreadyEnrichedInput(): MLBRealDataPregameSnapshotBridgeInput {
  const homeStats = malformed<TeamBattingStatsRaw>({
    ...buildTeamBattingStats({ runs: HOME_RUNS, gamesPlayed: HOME_GAMES }),
    runsScoredPerGame: HOME_RUNS / HOME_GAMES,
    winRate: HOME_WINS / HOME_GAMES,
  });
  const awayStats = malformed<TeamBattingStatsRaw>({
    ...buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
    runsScoredPerGame: AWAY_RUNS / AWAY_GAMES,
    winRate: AWAY_WINS / AWAY_GAMES,
  });

  return buildBridgeInput(
    buildScheduleGame(),
    buildResearchWithTeamBatting(
      buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
      buildTeamBattingProfile(AWAY_TEAM_ID, AWAY_TEAM_NAME, awayStats),
    ),
  );
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) {
    throw new Error(`${label} must be a plain object`);
  }
  return value as Record<string, unknown>;
}

function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function requireSection(
  snapshot: MLBCanonicalPregameSnapshot,
  sectionId: string,
): MLBPregameSnapshotSection {
  const section = snapshot.sections.find(
    (candidate) => candidate.sectionId === sectionId,
  );
  if (section === undefined) {
    throw new Error(`Missing section: ${sectionId}`);
  }
  return section;
}

function seasonStatsPayloadOf(
  snapshot: MLBCanonicalPregameSnapshot,
  scope: 'home' | 'away',
): Record<string, unknown> | null {
  const sectionId =
    scope === 'home' ? 'section-home-batting' : 'section-away-batting';
  const value = requireSection(snapshot, sectionId).payload['seasonStats'];
  if (value === undefined || value === null) {
    return null;
  }
  return requireRecord(value, `${scope} seasonStats`);
}

function seasonStatsOf(
  snapshot: MLBCanonicalPregameSnapshot,
  scope: 'home' | 'away',
): Record<string, unknown> {
  const stats = seasonStatsPayloadOf(snapshot, scope);
  if (stats === null) {
    throw new Error(`${scope} seasonStats is missing`);
  }
  return stats;
}

function requireDerived(
  stats: Record<string, unknown>,
  featureId: string,
): number {
  return requireNumber(stats[featureId], `${featureId} in seasonStats`);
}

function expectDerivedAbsent(
  stats: Record<string, unknown>,
  featureId: string,
): void {
  expect(Object.prototype.hasOwnProperty.call(stats, featureId)).toBe(false);
  expect(stats[featureId]).toBeUndefined();
}

function featureEntry(
  vector: MLBFeatureVector,
  featureId: string,
): Readonly<{ value: number; wasMissing: boolean }> {
  const entry = vector.values.find(
    (candidate) => candidate.featureId === featureId,
  );
  if (entry === undefined) {
    throw new Error(`Missing feature: ${featureId}`);
  }
  return { value: entry.value, wasMissing: entry.wasMissing };
}

function extractVector(
  snapshot: MLBCanonicalPregameSnapshot,
): MLBFeatureVector {
  const result = extractMLBLeakageSafeFeatureVector(
    MLB_REAL_PREGAME_WINNER_FEATURE_MANIFEST_V1,
    snapshot,
  );
  if (!result.ok) {
    throw new Error(
      `Feature extraction failed: ${result.issues
        .map((issue) => `${issue.path} ${issue.code}: ${issue.message}`)
        .join(' | ')}`,
    );
  }
  return result.value;
}

function vectorForInput(
  input: MLBRealDataPregameSnapshotBridgeInput,
): MLBFeatureVector {
  const result = buildMLBRealDataPregameSnapshot(input);
  if (!result.ok) {
    throw new Error(
      `Baseline bridge rejected the fixture: ${result.issues
        .map((issue) => `${issue.path} ${issue.code}: ${issue.message}`)
        .join(' | ')}`,
    );
  }
  return extractVector(result.value);
}

function sha256Json(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

function deepFreeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === 'length') {
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor !== undefined &&
      Object.prototype.hasOwnProperty.call(descriptor, 'value')
    ) {
      deepFreeze(descriptor.value);
    }
  }
  Object.freeze(value);
}

function expectOk(
  result: ReturnType<typeof buildMLBOperationalTeamRateSnapshotV1>,
): MLBCanonicalPregameSnapshot {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(
      `Operational wrapper rejected the fixture: ${result.issues
        .map((issue) => `${issue.path} ${issue.code}: ${issue.message}`)
        .join(' | ')}`,
    );
  }
  return result.value;
}

describe('buildMLBOperationalTeamRateSnapshotV1 - derived scoring rates', () => {
  it('1. derives the home scoring rate from home batting runs and games', () => {
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );

    const stats = seasonStatsOf(snapshot, 'home');
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(
      HOME_RUNS / HOME_GAMES,
    );
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(3);
  });

  it('2. derives the away scoring rate from away batting runs and games', () => {
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );

    const stats = seasonStatsOf(snapshot, 'away');
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(
      AWAY_RUNS / AWAY_GAMES,
    );
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(2.5);
  });

  it('derives rates from the supplied counts rather than constants', () => {
    const schedule = buildScheduleGame();
    const research = buildResearchWithTeamBatting(
      buildTeamBattingProfile(
        HOME_TEAM_ID,
        HOME_TEAM_NAME,
        buildTeamBattingStats({ runs: 900, gamesPlayed: 150 }),
      ),
      buildTeamBattingProfile(
        AWAY_TEAM_ID,
        AWAY_TEAM_NAME,
        buildTeamBattingStats({ runs: 120, gamesPlayed: 120 }),
      ),
    );
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule, research)),
    );

    expect(requireDerived(seasonStatsOf(snapshot, 'home'), 'runsScoredPerGame')).toBe(6);
    expect(requireDerived(seasonStatsOf(snapshot, 'away'), 'runsScoredPerGame')).toBe(1);
  });

  it('3. derives the home win rate from the home league record', () => {
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );

    const stats = seasonStatsOf(snapshot, 'home');
    expect(requireDerived(stats, 'winRate')).toBe(HOME_WINS / HOME_GAMES);
    expect(requireDerived(stats, 'winRate')).toBe(0.6);
  });

  it('4. derives the away win rate from the away league record', () => {
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );

    const stats = seasonStatsOf(snapshot, 'away');
    expect(requireDerived(stats, 'winRate')).toBe(AWAY_WINS / AWAY_GAMES);
    expect(requireDerived(stats, 'winRate')).toBe(40 / 120);
  });

  it('5. extracts all four features through the frozen 14-feature manifest', () => {
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );
    const vector = extractVector(snapshot);

    expect(vector.values).toHaveLength(14);
    expect(featureEntry(vector, 'homeRunsScoredPerGame').value).toBe(3);
    expect(featureEntry(vector, 'awayRunsScoredPerGame').value).toBe(2.5);
    expect(featureEntry(vector, 'homeWinRate').value).toBe(0.6);
    expect(featureEntry(vector, 'awayWinRate').value).toBe(40 / 120);
  });

  it('6. populated derived values produce wasMissing=false', () => {
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );
    const vector = extractVector(snapshot);

    for (const featureId of TARGET_FEATURE_IDS) {
      const entry = featureEntry(vector, featureId);
      expect(entry.wasMissing).toBe(false);
      expect(Number.isFinite(entry.value)).toBe(true);
    }
  });

  it('12a. preserves a genuine zero scoring rate as an available zero', () => {
    const schedule = buildScheduleGame({
      leagueRecord: {
        home: { wins: 0, losses: 10, pct: '0.000' },
        away: { wins: AWAY_WINS, losses: AWAY_LOSSES, pct: '0.333' },
      },
    });
    const research = buildResearchWithTeamBatting(
      buildTeamBattingProfile(
        HOME_TEAM_ID,
        HOME_TEAM_NAME,
        buildTeamBattingStats({ runs: 0, gamesPlayed: 10 }),
      ),
      buildTeamBattingProfile(
        AWAY_TEAM_ID,
        AWAY_TEAM_NAME,
        buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
      ),
    );

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule, research)),
    );
    const stats = seasonStatsOf(snapshot, 'home');

    expect(Object.prototype.hasOwnProperty.call(stats, 'runsScoredPerGame')).toBe(true);
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(0);
    expect(requireDerived(stats, 'winRate')).toBe(0);
  });

  it('12b. leaves the scoring rate absent when runs are unusable while winRate still derives', () => {
    const homeStats = malformed<TeamBattingStatsRaw>({
      ...buildTeamBattingStats({ gamesPlayed: HOME_GAMES }),
      runs: undefined,
    });
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(
        buildBridgeInput(
          buildScheduleGame(),
          buildResearchWithTeamBatting(
            buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
            buildTeamBattingProfile(
              AWAY_TEAM_ID,
              AWAY_TEAM_NAME,
              buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
            ),
          ),
        ),
      ),
    );

    const stats = seasonStatsOf(snapshot, 'home');
    expectDerivedAbsent(stats, 'runsScoredPerGame');
    expect(requireDerived(stats, 'winRate')).toBe(0.6);
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - zero games and record reconciliation', () => {
  it('7. zero games played does not fabricate either feature', () => {
    const schedule = buildScheduleGame();
    const research = buildResearchWithTeamBatting(
      buildTeamBattingProfile(
        HOME_TEAM_ID,
        HOME_TEAM_NAME,
        buildTeamBattingStats({ runs: 0, gamesPlayed: 0 }),
      ),
      buildTeamBattingProfile(
        AWAY_TEAM_ID,
        AWAY_TEAM_NAME,
        buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
      ),
    );

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule, research)),
    );
    const stats = seasonStatsOf(snapshot, 'home');

    expectDerivedAbsent(stats, 'runsScoredPerGame');
    expectDerivedAbsent(stats, 'winRate');

    const vector = extractVector(snapshot);
    expect(featureEntry(vector, 'homeRunsScoredPerGame')).toEqual({
      value: 0,
      wasMissing: true,
    });
    expect(featureEntry(vector, 'homeWinRate')).toEqual({
      value: 0.5,
      wasMissing: true,
    });
  });

  it('8. inconsistent record denominators do not fabricate a win rate', () => {
    const schedule = buildScheduleGame({
      leagueRecord: {
        home: { wins: HOME_WINS, losses: HOME_LOSSES + 10, pct: '0.556' },
        away: { wins: AWAY_WINS, losses: AWAY_LOSSES, pct: '0.333' },
      },
    });

    const helperResult = deriveMLBOperationalTeamRatesV1({
      runsScored: HOME_RUNS,
      gamesPlayed: HOME_GAMES,
      wins: HOME_WINS,
      losses: HOME_LOSSES + 10,
    });
    expect(helperResult.winRate).toBeNull();
    expect(helperResult.runsScoredPerGame).toBe(HOME_RUNS / HOME_GAMES);
    expect(helperResult.status).toBe('REJECTED');
    expect(
      helperResult.diagnostics.some(
        (diagnostic) => diagnostic.code === 'RECORD_DENOMINATOR_MISMATCH',
      ),
    ).toBe(true);

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule)),
    );
    const stats = seasonStatsOf(snapshot, 'home');

    expectDerivedAbsent(stats, 'winRate');
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(HOME_RUNS / HOME_GAMES);
  });

  it('8b. never substitutes wins + losses for gamesPlayed', () => {
    const schedule = buildScheduleGame({
      leagueRecord: {
        home: { wins: 90, losses: 70, pct: '0.562' },
        away: { wins: AWAY_WINS, losses: AWAY_LOSSES, pct: '0.333' },
      },
    });
    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule)),
    );

    const stats = seasonStatsOf(snapshot, 'home');
    expectDerivedAbsent(stats, 'winRate');
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(3);
    expect(stats['winRate']).toBeUndefined();
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - unavailable sources', () => {
  it('9. missing batting stats remain missing', () => {
    const research = buildResearchWithTeamBatting(
      buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, null),
      buildTeamBattingProfile(
        AWAY_TEAM_ID,
        AWAY_TEAM_NAME,
        buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
      ),
    );

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(buildScheduleGame(), research)),
    );

    expect(seasonStatsPayloadOf(snapshot, 'home')).toBeNull();
    expect(requireDerived(seasonStatsOf(snapshot, 'away'), 'runsScoredPerGame')).toBe(2.5);
  });

  it('9b. a wholly absent team batting profile leaves that side missing', () => {
    const research = buildResearchWithTeamBatting(
      null,
      buildTeamBattingProfile(
        AWAY_TEAM_ID,
        AWAY_TEAM_NAME,
        buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
      ),
    );

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(buildScheduleGame(), research)),
    );

    expect(seasonStatsPayloadOf(snapshot, 'home')).toBeNull();
    expect(requireDerived(seasonStatsOf(snapshot, 'away'), 'runsScoredPerGame')).toBe(2.5);
    expect(requireDerived(seasonStatsOf(snapshot, 'away'), 'winRate')).toBe(40 / 120);
  });

  it('10. missing team records leave win rates absent but keep scoring rates', () => {
    const schedule = malformed<MLBScheduleGame>({
      ...buildScheduleGame(),
      leagueRecord: undefined,
    });

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule)),
    );

    for (const scope of ['home', 'away'] as const) {
      const stats = seasonStatsOf(snapshot, scope);
      expectDerivedAbsent(stats, 'winRate');
      expect(requireDerived(stats, 'runsScoredPerGame')).toBe(
        scope === 'home' ? HOME_RUNS / HOME_GAMES : AWAY_RUNS / AWAY_GAMES,
      );
    }
  });

  it('11. one unavailable derived feature does not corrupt the other', () => {
    const schedule = buildScheduleGame({
      leagueRecord: {
        home: { wins: HOME_WINS, losses: HOME_LOSSES, pct: '0.600' },
        away: { wins: AWAY_WINS + 1, losses: AWAY_LOSSES, pct: '0.339' },
      },
    });

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(schedule)),
    );

    const awayStats = seasonStatsOf(snapshot, 'away');
    expectDerivedAbsent(awayStats, 'winRate');
    expect(requireDerived(awayStats, 'runsScoredPerGame')).toBe(2.5);

    const homeStats = seasonStatsOf(snapshot, 'home');
    expect(requireDerived(homeStats, 'winRate')).toBe(0.6);
    expect(requireDerived(homeStats, 'runsScoredPerGame')).toBe(3);
  });

  it('26a. malformed batting counts fail closed instead of being repaired', () => {
    const malformedRuns: readonly unknown[] = [
      '450',
      1.5,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
    ];

    for (const runs of malformedRuns) {
      const homeStats = malformed<TeamBattingStatsRaw>({
        ...buildTeamBattingStats({
          runs: malformed<number>(runs),
          gamesPlayed: HOME_GAMES,
        }),
      });
      const snapshot = expectOk(
        buildMLBOperationalTeamRateSnapshotV1(
          buildBridgeInput(
            buildScheduleGame(),
            buildResearchWithTeamBatting(
              buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
              buildTeamBattingProfile(
                AWAY_TEAM_ID,
                AWAY_TEAM_NAME,
                buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
              ),
            ),
          ),
        ),
      );

      const stats = seasonStatsOf(snapshot, 'home');
      expectDerivedAbsent(stats, 'runsScoredPerGame');
      // The independently valid win rate is still written; it is not derived
      // from, repaired by, or corrupted by the unusable runs count.
      expect(requireDerived(stats, 'winRate')).toBe(0.6);
    }
  });

  it('26b. malformed win/loss counts fail closed instead of being repaired', () => {
    const malformedWins = malformed<MLBScheduleGame>({
      ...buildScheduleGame(),
      leagueRecord: {
        home: { wins: '90', losses: HOME_LOSSES, pct: '0.600' },
        away: { wins: AWAY_WINS, losses: AWAY_LOSSES, pct: '0.333' },
      },
    });

    const snapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput(malformedWins)),
    );

    const stats = seasonStatsOf(snapshot, 'home');
    expectDerivedAbsent(stats, 'winRate');
    expect(requireDerived(stats, 'runsScoredPerGame')).toBe(3);
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - input immutability', () => {
  it('13. does not mutate the original research snapshot, schedule or nested stats', () => {
    const input = buildBridgeInput();
    const homeStats = input.researchSnapshot.teamBatting.home?.seasonStats;
    if (homeStats === null || homeStats === undefined) {
      throw new Error('Fixture requires home batting stats');
    }
    const seasonStatsBefore = { ...homeStats };
    const scheduleBefore = { ...input.scheduleGame };
    const researchBefore = structuredClone(input.researchSnapshot);

    buildMLBOperationalTeamRateSnapshotV1(input);

    expect(input.researchSnapshot.teamBatting.home?.seasonStats).toBe(homeStats);
    expect(input.researchSnapshot.teamBatting.home?.seasonStats).toEqual(seasonStatsBefore);
    expect(input.scheduleGame).toEqual(scheduleBefore);
    expect(input.researchSnapshot).toEqual(researchBefore);
    expect(Object.isFrozen(input.researchSnapshot.teamBatting.home?.seasonStats)).toBe(false);
  });

  it('14. works with a deep-frozen input', () => {
    const input = buildBridgeInput();
    deepFreeze(input);

    const frozenResult = buildMLBOperationalTeamRateSnapshotV1(input);
    const plainResult = buildMLBOperationalTeamRateSnapshotV1(
      structuredClone(input),
    );

    expect(frozenResult.ok).toBe(true);
    expect(plainResult.ok).toBe(true);
    if (!frozenResult.ok || !plainResult.ok) {
      throw new Error('Expected both calls to succeed');
    }
    expect(frozenResult.value).toEqual(plainResult.value);
    expect(Object.isFrozen(input)).toBe(true);
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - bridge passthrough', () => {
  it('15. returns exactly what the unchanged bridge returns for the same enriched input', () => {
    const input = buildAlreadyEnrichedInput();
    const wrapped = buildMLBOperationalTeamRateSnapshotV1(input);
    const direct = buildMLBRealDataPregameSnapshot(input);

    expect(wrapped.ok).toBe(true);
    expect(direct.ok).toBe(true);
    if (!wrapped.ok || !direct.ok) {
      throw new Error('Expected both calls to succeed');
    }
    expect(wrapped.value).toEqual(direct.value);
    expect(wrapped.value.contractVersion).toBe('mlb-canonical-pregame-snapshot-v1');
  });

  it('15b. the original bridge still produces exactly its previous output for the same unmodified input', () => {
    const input = buildBridgeInput();
    const result = buildMLBRealDataPregameSnapshot(input);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('Expected the original bridge to accept the fixture');
    }
    expect(sha256Json(result.value)).toBe(ORIGINAL_BRIDGE_OUTPUT_SHA256);
  });

  it('16. all other feature values and missingness flags remain unchanged', () => {
    const baseline = vectorForInput(buildBridgeInput());
    const wrappedSnapshot = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );
    const wrapped = extractVector(wrappedSnapshot);

    expect(wrapped.values).toHaveLength(baseline.values.length);

    const baselineById = new Map(
      baseline.values.map((entry) => [entry.featureId, entry] as const),
    );

    for (const entry of wrapped.values) {
      if ((TARGET_FEATURE_IDS as readonly string[]).includes(entry.featureId)) {
        continue;
      }
      const previous = baselineById.get(entry.featureId);
      if (previous === undefined) {
        throw new Error(`Baseline is missing feature: ${entry.featureId}`);
      }
      expect(entry.value).toBe(previous.value);
      expect(entry.wasMissing).toBe(previous.wasMissing);
    }

    expect(baseline.values).toHaveLength(14);
  });

  it('18. doubleheader conditional behavior remains unchanged', () => {
    const schedule = buildScheduleGame({ doubleHeader: 'Y', gameNumber: 2 });
    const input = buildBridgeInput(schedule);
    const baseline = vectorForInput(input);
    const wrapped = extractVector(
      expectOk(buildMLBOperationalTeamRateSnapshotV1(input)),
    );

    expect(featureEntry(baseline, 'doubleHeaderGameNumber').value).toBe(2);
    expect(featureEntry(wrapped, 'doubleHeaderGameNumber').value).toBe(2);
    expect(featureEntry(wrapped, 'doubleHeaderGameNumber').wasMissing).toBe(false);
    expect(wrapped.gameId).toBe(baseline.gameId);
    expect(wrapped.officialDate).toBe(baseline.officialDate);
  });

  it('19. scheduled innings remains unchanged', () => {
    const baseline = vectorForInput(buildBridgeInput());
    const wrapped = extractVector(
      expectOk(buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput())),
    );

    expect(featureEntry(baseline, 'scheduledInnings')).toEqual({
      value: 9,
      wasMissing: false,
    });
    expect(featureEntry(wrapped, 'scheduledInnings')).toEqual({
      value: 9,
      wasMissing: false,
    });
  });

  it('20. canonical game identity and provenance remain unchanged', () => {
    const baselineResult = buildMLBRealDataPregameSnapshot(buildBridgeInput());
    const wrappedResult = buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput());

    expect(baselineResult.ok).toBe(true);
    expect(wrappedResult.ok).toBe(true);
    if (!baselineResult.ok || !wrappedResult.ok) {
      throw new Error('Expected both calls to succeed');
    }

    const baseline = baselineResult.value;
    const wrapped = wrappedResult.value;

    expect(wrapped.snapshotId).toBe(baseline.snapshotId);
    expect(wrapped.capturedAt).toBe(baseline.capturedAt);
    expect(wrapped.dataCutoffAt).toBe(baseline.dataCutoffAt);
    expect(wrapped.game).toEqual(baseline.game);
    expect(wrapped.startingPitchers).toEqual(baseline.startingPitchers);
    expect(wrapped.sourceReferences).toEqual(baseline.sourceReferences);
    expect(wrapped.dataCompleteness).toBe(baseline.dataCompleteness);
    expect(wrapped.warnings).toEqual(baseline.warnings);
    expect(wrapped.sections.map((section) => section.sectionId)).toEqual(
      baseline.sections.map((section) => section.sectionId),
    );
  });

  it('20b. creates no new provenance records or source references', () => {
    const baseline = buildMLBRealDataPregameSnapshot(buildBridgeInput());
    const wrapped = expectOk(
      buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput()),
    );

    expect(baseline.ok).toBe(true);
    if (!baseline.ok) throw new Error('Expected the baseline bridge to succeed');

    expect(wrapped.sourceReferences).toHaveLength(baseline.value.sourceReferences.length);
    expect(wrapped.sourceReferences.map((reference) => reference.sourceRefId)).toEqual(
      baseline.value.sourceReferences.map((reference) => reference.sourceRefId),
    );
    expect(
      JSON.stringify(wrapped.sourceReferences),
    ).not.toMatch(/operational|derived/i);
  });

  it('21. creates no new model feature IDs', () => {
    const wrapped = extractVector(
      expectOk(buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput())),
    );
    const manifestIds = MLB_REAL_PREGAME_WINNER_FEATURE_MANIFEST_V1.features.map(
      (feature) => feature.featureId,
    );

    expect(wrapped.values).toHaveLength(manifestIds.length);
    expect(wrapped.values.map((entry) => entry.featureId)).toEqual(manifestIds);
    expect(wrapped.values).toHaveLength(14);
  });

  it('27. the original shared bridge is still independently callable without enrichment', () => {
    const input = buildBridgeInput();
    const direct = buildMLBRealDataPregameSnapshot(input);

    expect(direct.ok).toBe(true);
    if (!direct.ok) throw new Error('Expected the shared bridge to succeed');

    const stats = seasonStatsOf(direct.value, 'home');
    expectDerivedAbsent(stats, 'runsScoredPerGame');
    expectDerivedAbsent(stats, 'winRate');
    expect(stats['runs']).toBe(HOME_RUNS);
    expect(stats['gamesPlayed']).toBe(HOME_GAMES);
  });

  it('28. no protected capture consumer is modified or connected to the wrapper', () => {
    const bridgeSource = readFileSync(BRIDGE_SOURCE_PATH, 'utf8');

    expect(createHash('sha256').update(bridgeSource, 'utf8').digest('hex')).toBe(
      BRIDGE_SOURCE_SHA256,
    );
    expect(bridgeSource).not.toMatch(/OperationalTeamRate/);
    expect(bridgeSource).not.toMatch(
      /operational-team-rate-snapshot-bridge-v1/,
    );
    expect(bridgeSource).toMatch(
      /export function buildMLBRealDataPregameSnapshot/,
    );
    expect(
      bridgeSource.includes('buildMLBOperationalTeamRateSnapshotV1'),
    ).toBe(false);
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - starter and protected features', () => {
  it('17. both starter availability features remain subject to the intentional Candidate-003 policy', () => {
    const wrapped = extractVector(
      expectOk(buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput())),
    );

    expect(featureEntry(wrapped, 'homeStarterAvailable')).toEqual({
      value: 0,
      wasMissing: true,
    });
    expect(featureEntry(wrapped, 'awayStarterAvailable')).toEqual({
      value: 0,
      wasMissing: true,
    });

    const compatibility = applyCandidate003ProspectiveFeatureCompatibility(wrapped);
    expect(compatibility.ok).toBe(true);
    if (!compatibility.ok) {
      throw new Error(`Compatibility rejected the vector: ${compatibility.failureCode}`);
    }

    expect(featureEntry(compatibility.value, 'homeStarterAvailable')).toEqual({
      value: 0,
      wasMissing: true,
    });
    expect(featureEntry(compatibility.value, 'awayStarterAvailable')).toEqual({
      value: 0,
      wasMissing: true,
    });

    const starterIds = ['homeStarterAvailable', 'awayStarterAvailable'];
    for (const entry of compatibility.value.values) {
      if (starterIds.includes(entry.featureId)) {
        expect(entry.value).toBe(0);
        expect(entry.wasMissing).toBe(true);
      } else {
        const original = featureEntry(wrapped, entry.featureId);
        expect(entry.value).toBe(original.value);
        expect(entry.wasMissing).toBe(original.wasMissing);
      }
    }
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - offline, deterministic and isolated', () => {
  it('22. makes no network requests', () => {
    const fetchMock = vi.fn(() => {
      throw new Error('network access attempted');
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const result = buildMLBOperationalTeamRateSnapshotV1(buildBridgeInput());
      expect(result.ok).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('22b. the wrapper performs no network or clock access at module or call time', () => {
    const source = readFileSync(WRAPPER_SOURCE_PATH, 'utf8');
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bDate\.now\s*\(/);
    expect(source).not.toMatch(/\bnew Date\s*\(/);
    expect(source).not.toMatch(/\bprocess\.env\b/);
    expect(source).not.toMatch(/\brequire\s*\(/);
  });

  it('23. performs no persistence or scientific writes', () => {
    const source = readFileSync(WRAPPER_SOURCE_PATH, 'utf8');
    expect(source).not.toMatch(
      /node:(?:fs|fs\/promises|path|http|https|net|child_process|dns|sqlite)\b/,
    );
    expect(source).not.toMatch(/\bwriteFile(?:Sync)?\b/);
    expect(source).not.toMatch(/\bappendFile(?:Sync)?\b/);
    expect(source).not.toMatch(/\bcreateHash\b/);
    expect(source).not.toMatch(/\bprisma\b/i);
    expect(source).not.toMatch(/\binsertOne\b|\bupdateOne\b|\bdeleteOne\b/);
    expect(source).not.toMatch(/\bprocess\.(?:cwd|env|exit|argv)\b/);
  });

  it('24. does not execute or import the prediction model', () => {
    const source = readFileSync(WRAPPER_SOURCE_PATH, 'utf8');
    const imports = [
      ...new Set(
        [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]),
      ),
    ].sort();

    expect(imports).toEqual(
      [
        '@/lib/research-data/types',
        '@/prediction/mlb/mlb-real-data-pregame-snapshot-bridge',
        '@/prediction/mlb/mlb-operational-team-rates-v1',
      ].sort(),
    );

    expect(source).not.toMatch(/extractMLBLeakageSafeFeatureVector/);
    expect(source).not.toMatch(/applyCandidate003ProspectiveFeatureCompatibility/);
    expect(source).not.toMatch(/\bpredict[A-Z]\s*\(/);
    expect(source).not.toMatch(/\b(?:execute|run)Prediction\b/);
    expect(source).not.toMatch(/Candidate003|candidate-003|CANDIDATE_003/);
    expect(source).not.toMatch(/mlb-shadow|shadow-execution|shadow-model/);
  });

  it('25. repeated calls produce deterministic equivalent outputs', () => {
    const input = buildBridgeInput();
    const first = buildMLBOperationalTeamRateSnapshotV1(input);
    const second = buildMLBOperationalTeamRateSnapshotV1(input);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) {
      throw new Error('Expected both calls to succeed');
    }
    expect(first.value).toEqual(second.value);
    expect(sha256Json(first.value)).toBe(sha256Json(second.value));
    expect(first.value).not.toBe(second.value);
  });

  it('18b. the wrapper does not weaken temporal safeguards on the enriched path', () => {
    const lateSchedule = buildScheduleGame({
      startTimeUtc: new Date('2026-07-15T09:00:00Z'),
    });
    const input = buildBridgeInput(lateSchedule);

    const wrapped = buildMLBOperationalTeamRateSnapshotV1(input);
    const direct = buildMLBRealDataPregameSnapshot(input);

    expect(wrapped.ok).toBe(false);
    expect(direct.ok).toBe(false);
    if (wrapped.ok || direct.ok) {
      throw new Error('Expected both calls to reject a post-cutoff fixture');
    }
    expect(wrapped.issues.map((issue) => issue.code)).toEqual(
      direct.issues.map((issue) => issue.code),
    );
  });

  it('28b. the wrapper is not exported through or wired into the shared bridge module', () => {
    const bridgeSource = readFileSync(BRIDGE_SOURCE_PATH, 'utf8');
    const wrapperSource = readFileSync(WRAPPER_SOURCE_PATH, 'utf8');

    expect(bridgeSource).not.toContain('MLB_OPERATIONAL_TEAM_RATE_SNAPSHOT_BRIDGE_V1');
    expect(wrapperSource).toContain(
      'export function buildMLBOperationalTeamRateSnapshotV1',
    );
    expect(wrapperSource).toContain(
      'MLB_OPERATIONAL_TEAM_RATE_SNAPSHOT_BRIDGE_V1',
    );
  });
});

describe('buildMLBOperationalTeamRateSnapshotV1 - null season stats and stale derived values', () => {
  it('29. preserves a non-null batting profile whose seasonStats is null', () => {
    const home = {
      ...buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, null),
      homeAwaySplit: {
        isHome: true,
        avg: '0.300',
        obp: '0.380',
        slg: '0.450',
        ops: '0.830',
        runsPerGame: '4.50',
      },
      recentFormWindow: {
        games: 10,
        avg: '0.290',
        obp: '0.360',
        slg: '0.420',
        ops: '0.780',
        runsPerGame: '4.10',
      },
      warnings: ['home-season-stats-unavailable'],
    };
    const away = buildTeamBattingProfile(
      AWAY_TEAM_ID,
      AWAY_TEAM_NAME,
      buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
    );
    const input = buildBridgeInput(
      buildScheduleGame(),
      buildResearchWithTeamBatting(home, away),
    );

    const baseline = buildMLBRealDataPregameSnapshot(input);
    const wrapped = buildMLBOperationalTeamRateSnapshotV1(input);
    expect(baseline.ok).toBe(true);
    expect(wrapped.ok).toBe(true);
    if (!baseline.ok || !wrapped.ok) {
      throw new Error('Expected both calls to succeed');
    }

    const baselineHome = requireSection(baseline.value, 'section-home-batting');
    const wrappedHome = requireSection(wrapped.value, 'section-home-batting');

    expect(wrappedHome.status).toBe('AVAILABLE');
    expect(wrappedHome).toEqual(baselineHome);
    expect(wrappedHome.payload['teamId']).toBe(HOME_TEAM_ID);
    expect(wrappedHome.payload['teamName']).toBe(HOME_TEAM_NAME);
    expect(wrappedHome.payload['completeness']).toBe(100);
    expect(wrappedHome.payload['warnings']).toEqual([
      'home-season-stats-unavailable',
    ]);
    expect(wrappedHome.payload['seasonStats']).toBeNull();
    expect(wrappedHome.payload['homeAwaySplit']).toEqual(home.homeAwaySplit);
    expect(wrappedHome.payload['recentFormWindow']).toEqual(
      home.recentFormWindow,
    );

    expect(
      requireDerived(seasonStatsOf(wrapped.value, 'away'), 'runsScoredPerGame'),
    ).toBe(2.5);
    expect(requireDerived(seasonStatsOf(wrapped.value, 'away'), 'winRate')).toBe(
      40 / 120,
    );
  });

  it('30. preserves the canonical snapshot exactly when no derived feature is available', () => {
    const input = buildBridgeInput(
      buildScheduleGame(),
      buildResearchWithTeamBatting(
        buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, null),
        buildTeamBattingProfile(
          AWAY_TEAM_ID,
          AWAY_TEAM_NAME,
          buildTeamBattingStats({ runs: 0, gamesPlayed: 0 }),
        ),
      ),
    );

    const baseline = buildMLBRealDataPregameSnapshot(input);
    const wrapped = buildMLBOperationalTeamRateSnapshotV1(input);
    expect(baseline.ok).toBe(true);
    expect(wrapped.ok).toBe(true);
    if (!baseline.ok || !wrapped.ok) {
      throw new Error('Expected both calls to succeed');
    }

    expect(wrapped.value).toEqual(baseline.value);
  });

  it('31. removes a stale winRate when the record does not reconcile and recalculates runsScoredPerGame', () => {
    const schedule = buildScheduleGame({
      leagueRecord: {
        home: { wins: HOME_WINS, losses: HOME_LOSSES + 10, pct: '0.556' },
        away: { wins: AWAY_WINS, losses: AWAY_LOSSES, pct: '0.333' },
      },
    });
    const homeStats = buildStaleDerivedStats(
      { runs: HOME_RUNS, gamesPlayed: HOME_GAMES },
      { runsScoredPerGame: 3, winRate: 0.99 },
    );
    const input = buildBridgeInput(
      schedule,
      buildResearchWithTeamBatting(
        buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
        buildTeamBattingProfile(
          AWAY_TEAM_ID,
          AWAY_TEAM_NAME,
          buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
        ),
      ),
    );

    const wrapped = expectOk(buildMLBOperationalTeamRateSnapshotV1(input));
    const homeStatsOut = seasonStatsOf(wrapped, 'home');

    expectDerivedAbsent(homeStatsOut, 'winRate');
    expect(requireDerived(homeStatsOut, 'runsScoredPerGame')).toBe(3);
    expect(homeStatsOut['hits']).toBe(400);
    expect(homeStatsOut['gamesPlayed']).toBe(150);
    expect(homeStatsOut['avg']).toBe('0.267');

    const vector = extractVector(wrapped);
    expect(featureEntry(vector, 'homeWinRate')).toEqual({
      value: 0.5,
      wasMissing: true,
    });
    expect(featureEntry(vector, 'homeRunsScoredPerGame')).toEqual({
      value: 3,
      wasMissing: false,
    });

    const inputHomeStats = malformed<{ winRate?: number }>(
      input.researchSnapshot.teamBatting.home?.seasonStats,
    );
    expect(inputHomeStats.winRate).toBe(0.99);
  });

  it('32. removes a stale runsScoredPerGame when runs are unusable while winRate remains valid', () => {
    const homeStats = buildStaleDerivedStats(
      { runs: undefined, gamesPlayed: HOME_GAMES },
      { runsScoredPerGame: 999 },
    );
    const input = buildBridgeInput(
      buildScheduleGame(),
      buildResearchWithTeamBatting(
        buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
        buildTeamBattingProfile(
          AWAY_TEAM_ID,
          AWAY_TEAM_NAME,
          buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
        ),
      ),
    );

    const wrapped = expectOk(buildMLBOperationalTeamRateSnapshotV1(input));
    const homeStatsOut = seasonStatsOf(wrapped, 'home');

    expectDerivedAbsent(homeStatsOut, 'runsScoredPerGame');
    expect(requireDerived(homeStatsOut, 'winRate')).toBe(0.6);
    expect(homeStatsOut['gamesPlayed']).toBe(150);

    const vector = extractVector(wrapped);
    expect(featureEntry(vector, 'homeRunsScoredPerGame')).toEqual({
      value: 0,
      wasMissing: true,
    });
    expect(featureEntry(vector, 'homeWinRate')).toEqual({
      value: 0.6,
      wasMissing: false,
    });
  });

  it('33. removes both stale derived keys from both sides when all raw counts are missing', () => {
    const schedule = malformed<MLBScheduleGame>({
      ...buildScheduleGame(),
      leagueRecord: undefined,
    });
    const homeStats = buildStaleDerivedStats(
      { runs: undefined, gamesPlayed: undefined },
      { runsScoredPerGame: 999, winRate: 0.99 },
    );
    const awayStats = buildStaleDerivedStats(
      { runs: undefined, gamesPlayed: undefined },
      { runsScoredPerGame: 999, winRate: 0.99 },
    );
    const input = buildBridgeInput(
      schedule,
      buildResearchWithTeamBatting(
        buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
        buildTeamBattingProfile(AWAY_TEAM_ID, AWAY_TEAM_NAME, awayStats),
      ),
    );

    const wrapped = expectOk(buildMLBOperationalTeamRateSnapshotV1(input));
    const homeStatsOut = seasonStatsOf(wrapped, 'home');
    const awayStatsOut = seasonStatsOf(wrapped, 'away');

    expectDerivedAbsent(homeStatsOut, 'runsScoredPerGame');
    expectDerivedAbsent(homeStatsOut, 'winRate');
    expectDerivedAbsent(awayStatsOut, 'runsScoredPerGame');
    expectDerivedAbsent(awayStatsOut, 'winRate');

    expect(homeStatsOut['hits']).toBe(400);
    expect(awayStatsOut['hits']).toBe(400);

    const vector = extractVector(wrapped);
    expect(featureEntry(vector, 'homeRunsScoredPerGame')).toEqual({
      value: 0,
      wasMissing: true,
    });
    expect(featureEntry(vector, 'homeWinRate')).toEqual({
      value: 0.5,
      wasMissing: true,
    });
    expect(featureEntry(vector, 'awayRunsScoredPerGame')).toEqual({
      value: 0,
      wasMissing: true,
    });
    expect(featureEntry(vector, 'awayWinRate')).toEqual({
      value: 0.5,
      wasMissing: true,
    });
  });

  it('34. recalculates both features from valid counts and replaces incorrect pre-existing derived values', () => {
    const homeStats = buildStaleDerivedStats(
      { runs: HOME_RUNS, gamesPlayed: HOME_GAMES },
      {
        runsScoredPerGame: 999,
        winRate: 0.99,
        lastUpdatedAt: '2026-07-15T08:00:00Z',
      },
    );
    const input = buildBridgeInput(
      buildScheduleGame(),
      buildResearchWithTeamBatting(
        buildTeamBattingProfile(HOME_TEAM_ID, HOME_TEAM_NAME, homeStats),
        buildTeamBattingProfile(
          AWAY_TEAM_ID,
          AWAY_TEAM_NAME,
          buildTeamBattingStats({ runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES }),
        ),
      ),
    );

    const wrapped = expectOk(buildMLBOperationalTeamRateSnapshotV1(input));
    const homeStatsOut = seasonStatsOf(wrapped, 'home');

    expect(requireDerived(homeStatsOut, 'runsScoredPerGame')).toBe(3);
    expect(requireDerived(homeStatsOut, 'winRate')).toBe(0.6);
    expect(homeStatsOut['lastUpdatedAt']).toBe('2026-07-15T08:00:00Z');
    expect(homeStatsOut['hits']).toBe(400);
    expect(requireDerived(seasonStatsOf(wrapped, 'away'), 'winRate')).toBe(
      40 / 120,
    );

    const vector = extractVector(wrapped);
    expect(featureEntry(vector, 'homeRunsScoredPerGame')).toEqual({
      value: 3,
      wasMissing: false,
    });
    expect(featureEntry(vector, 'homeWinRate')).toEqual({
      value: 0.6,
      wasMissing: false,
    });

    const inputHomeStats = malformed<{
      runsScoredPerGame?: number;
      winRate?: number;
      lastUpdatedAt?: string;
    }>(input.researchSnapshot.teamBatting.home?.seasonStats);
    expect(inputHomeStats.runsScoredPerGame).toBe(999);
    expect(inputHomeStats.winRate).toBe(0.99);
    expect(inputHomeStats.lastUpdatedAt).toBe('2026-07-15T08:00:00Z');
  });

  it('35. handles deep-frozen input with stale derived values without mutation', () => {
    const mutable = buildBridgeInput(
      buildScheduleGame(),
      buildResearchWithTeamBatting(
        buildTeamBattingProfile(
          HOME_TEAM_ID,
          HOME_TEAM_NAME,
          buildStaleDerivedStats(
            { runs: HOME_RUNS, gamesPlayed: HOME_GAMES },
            { runsScoredPerGame: 999, winRate: 0.99 },
          ),
        ),
        buildTeamBattingProfile(
          AWAY_TEAM_ID,
          AWAY_TEAM_NAME,
          buildStaleDerivedStats(
            { runs: AWAY_RUNS, gamesPlayed: AWAY_GAMES },
            { runsScoredPerGame: 999, winRate: 0.99 },
          ),
        ),
      ),
    );
    const frozenInput = structuredClone(mutable);
    deepFreeze(frozenInput);

    const frozenResult = buildMLBOperationalTeamRateSnapshotV1(frozenInput);
    const plainResult = buildMLBOperationalTeamRateSnapshotV1(mutable);

    expect(frozenResult.ok).toBe(true);
    expect(plainResult.ok).toBe(true);
    if (!frozenResult.ok || !plainResult.ok) {
      throw new Error('Expected both calls to succeed');
    }

    expect(frozenResult.value).toEqual(plainResult.value);
    expect(Object.isFrozen(frozenInput)).toBe(true);
    expect(
      requireDerived(seasonStatsOf(frozenResult.value, 'home'), 'winRate'),
    ).toBe(0.6);
    expect(
      requireDerived(seasonStatsOf(frozenResult.value, 'away'), 'winRate'),
    ).toBe(40 / 120);
    expect(
      requireDerived(seasonStatsOf(frozenResult.value, 'home'), 'runsScoredPerGame'),
    ).toBe(3);
    expect(
      requireDerived(seasonStatsOf(frozenResult.value, 'away'), 'runsScoredPerGame'),
    ).toBe(2.5);
  });
});