/**
 * MRS-7 P5F-C7B-S5B-S2
 * Operational-only team-rate snapshot bridge (v1).
 *
 * Purpose
 * -------
 * Connect the frozen S5B-S1 operational calculator
 * (deriveMLBOperationalTeamRatesV1) to the existing real-data pregame snapshot
 * bridge for the four already-frozen 14-feature manifest fields:
 *
 *   homeRunsScoredPerGame / awayRunsScoredPerGame
 *   homeWinRate           / awayWinRate
 *
 * This is an operational-only, PRE-BRIDGE enrichment wrapper. It does not
 * modify the shared canonical bridge, does not execute a prediction model,
 * does not create provenance, and is not imported by any production consumer.
 *
 * Field mapping (source -> helper input)
 * -------------------------------------
 *   runsScored   <- researchSnapshot.teamBatting[side].seasonStats.runs
 *   gamesPlayed  <- researchSnapshot.teamBatting[side].seasonStats.gamesPlayed
 *   wins/losses  <- scheduleGame.leagueRecord[side].wins / .losses
 *
 * Both features use seasonStats.gamesPlayed as the denominator. wins + losses
 * is never substituted for gamesPlayed, and a non-reconciling record produces
 * no winRate field at all.
 *
 * Fail-closed behavior
 * -------------------
 * A derived field is written only when the helper returns a non-null value for
 * that feature. Missing, non-finite, non-integer, negative or otherwise
 * unusable counts, zero games played, and non-reconciling records therefore
 * leave the corresponding payload key absent rather than fabricated (0,
 * 0.5, or wins + losses). Genuine zeros are preserved as 0 and are
 * distinguishable from an absent key.
 *
 * The two derived keys are wrapper output, never source measurements. A
 * pre-existing value of either key in an incoming seasonStats payload is
 * untrusted: both keys are removed from an immutable copy of that payload and
 * only freshly validated non-null values are written, so a stale value cannot
 * survive when its source counts are missing or unusable. A non-null batting
 * profile with seasonStats null is preserved unchanged rather than replaced
 * with a null profile; no derived keys can be written from null counts.
 *
 * Immutability
 * ------------
 * The research snapshot is copied along the changed path only (the two team
 * batting profiles and, when needed, their seasonStats payloads). No original
 * object, nested stats object, schedule record, provenance record or array is
 * mutated, and the wrapper accepts deep-frozen inputs.
 *
 * Provenance
 * ----------
 * No provenance record, source reference, section or warning is created. The
 * derived keys are placed in the existing teamBatting seasonStats payload of
 * the existing sections, whose sourceRefIds remain the original provenance.
 * A consumer therefore cannot distinguish provider-derived from
 * wrapper-derived seasonStats keys from provenance alone. That is a mandatory
 * activation gate for a later phase, not a property this wrapper claims.
 *
 * This wrapper does not establish, and must not be read as establishing:
 *   - that the batting counts and the league record cover the same season;
 *   - that either source predates the game cutoff;
 *   - that either source is fresh.
 * MLBGameResearchSnapshot and TeamBattingProfile carry no season for the batting
 * counts and leagueRecord carries no season field, so source-season identity
 * cannot be established at this layer. Timing and cutoff safety belong to the
 * caller or to a later activation phase. See REMAINING ACTIVATION GATES.
 *
 * Scope
 * -----
 * Offline implementation only. Not authorized for live operational capture,
 * prediction, prospective holdout capture, frozen shadow execution, historical
 * training, or any existing production consumer.
 */

import type {
  MLBGameResearchSnapshot,
  MLBScheduleGame,
  TeamBattingProfile,
  TeamBattingStatsRaw,
} from '@/lib/research-data/types';
import type {
  MLBRealDataPregameSnapshotBridgeInput,
  MLBRealDataPregameSnapshotBridgeResult,
} from '@/prediction/mlb/mlb-real-data-pregame-snapshot-bridge';
import { buildMLBRealDataPregameSnapshot } from '@/prediction/mlb/mlb-real-data-pregame-snapshot-bridge';
import {
  deriveMLBOperationalTeamRatesV1,
  type MLBOperationalTeamRatesResult,
} from '@/prediction/mlb/mlb-operational-team-rates-v1';

export const MLB_OPERATIONAL_TEAM_RATE_SNAPSHOT_BRIDGE_V1 =
  'mlb-operational-team-rate-snapshot-bridge-v1' as const;

export type MLBOperationalTeamRateSnapshotBridgeVersion =
  typeof MLB_OPERATIONAL_TEAM_RATE_SNAPSHOT_BRIDGE_V1;

type MLBOperationalTeamRateSide = 'home' | 'away';

type MLBOperationalDerivedRates = Readonly<{
  readonly runsScoredPerGame: number | null;
  readonly winRate: number | null;
}>;

type TeamBattingStatsOverlay = Readonly<{
  readonly runsScoredPerGame?: number;
  readonly winRate?: number;
}>;

type TeamBattingStatsWithOperationalRates = TeamBattingStatsRaw & {
  runsScoredPerGame?: number;
  winRate?: number;
};

/**
 * The two derived keys below are wrapper output, never source measurements.
 * A pre-existing value of either key is untrusted and is always removed before
 * freshly derived values are written, so a stale value cannot survive into the
 * canonical snapshot when the source counts do not support it.
 */
const OPERATIONAL_DERIVED_SEASON_STATS_KEYS = [
  'runsScoredPerGame',
  'winRate',
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function readNestedObject(source: unknown, key: string): Record<string, unknown> | null {
  if (!isPlainObject(source)) {
    return null;
  }
  const value: unknown = source[key];
  return isPlainObject(value) ? value : null;
}

function readCount(source: unknown, field: string): number | null {
  if (!isPlainObject(source)) {
    return null;
  }
  const value: unknown = source[field];
  if (typeof value !== 'number') {
    return null;
  }
  if (!Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function readTeamCounts(
  teamBatting: unknown,
  scheduleGame: unknown,
  side: MLBOperationalTeamRateSide,
): Readonly<{
  readonly runsScored: number | null;
  readonly gamesPlayed: number | null;
  readonly wins: number | null;
  readonly losses: number | null;
}> {
  const seasonStats = readNestedObject(teamBatting, 'seasonStats');
  const leagueRecord = readNestedObject(scheduleGame, 'leagueRecord');
  const teamRecord = readNestedObject(leagueRecord, side);

  return {
    runsScored: readCount(seasonStats, 'runs'),
    gamesPlayed: readCount(seasonStats, 'gamesPlayed'),
    wins: readCount(teamRecord, 'wins'),
    losses: readCount(teamRecord, 'losses'),
  };
}

function deriveOperationalRates(
  teamBatting: unknown,
  scheduleGame: unknown,
  side: MLBOperationalTeamRateSide,
): MLBOperationalDerivedRates {
  const counts = readTeamCounts(teamBatting, scheduleGame, side);
  const result: MLBOperationalTeamRatesResult = deriveMLBOperationalTeamRatesV1({
    runsScored: counts.runsScored,
    gamesPlayed: counts.gamesPlayed,
    wins: counts.wins,
    losses: counts.losses,
  });

  return {
    runsScoredPerGame: result.runsScoredPerGame,
    winRate: result.winRate,
  };
}

function hasOwnKey(source: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key);
}

function hasOperationalDerivedKeys(
  source: Record<string, unknown>,
): boolean {
  return OPERATIONAL_DERIVED_SEASON_STATS_KEYS.some((key) =>
    hasOwnKey(source, key),
  );
}

function buildRatesOverlay(rates: MLBOperationalDerivedRates): TeamBattingStatsOverlay {
  const overlay: { runsScoredPerGame?: number; winRate?: number } = {};

  if (rates.runsScoredPerGame !== null) {
    overlay.runsScoredPerGame = rates.runsScoredPerGame;
  }
  if (rates.winRate !== null) {
    overlay.winRate = rates.winRate;
  }

  return overlay;
}

function withOperationalRates(
  profile: TeamBattingProfile | null,
  rates: MLBOperationalDerivedRates,
): TeamBattingProfile | null {
  if (profile === null) {
    return null;
  }
  if (!isPlainObject(profile)) {
    return profile;
  }

  const original = profile.seasonStats;
  if (original === null) {
    // A non-null profile with unavailable seasonStats must remain a non-null
    // profile: the canonical section stays AVAILABLE and its non-derived
    // payload is preserved. No derived keys can be written from null counts.
    return profile;
  }

  const stats: TeamBattingStatsWithOperationalRates = original;
  if (typeof stats !== 'object' || Array.isArray(stats) || !isPlainObject(stats)) {
    return profile;
  }

  const overlay = buildRatesOverlay(rates);
  if (
    Object.keys(overlay).length === 0 &&
    !hasOperationalDerivedKeys(stats)
  ) {
    return profile;
  }

  const baseStats: TeamBattingStatsWithOperationalRates = { ...stats };
  delete baseStats.runsScoredPerGame;
  delete baseStats.winRate;

  return {
    ...profile,
    seasonStats: {
      ...baseStats,
      ...overlay,
    },
  };
}

function enrichResearchSnapshotWithOperationalTeamRates(
  researchSnapshot: MLBGameResearchSnapshot,
  scheduleGame: MLBScheduleGame,
): MLBGameResearchSnapshot {
  if (!isPlainObject(researchSnapshot)) {
    return researchSnapshot;
  }

  const teamBatting = researchSnapshot.teamBatting;
  if (!isPlainObject(teamBatting)) {
    return researchSnapshot;
  }

  const homeProfile = withOperationalRates(
    teamBatting.home,
    deriveOperationalRates(teamBatting.home, scheduleGame, 'home'),
  );
  const awayProfile = withOperationalRates(
    teamBatting.away,
    deriveOperationalRates(teamBatting.away, scheduleGame, 'away'),
  );

  if (
    homeProfile === teamBatting.home &&
    awayProfile === teamBatting.away
  ) {
    return researchSnapshot;
  }

  return {
    ...researchSnapshot,
    teamBatting: {
      home: homeProfile,
      away: awayProfile,
    },
  };
}

/**
 * Build a canonical real-data pregame snapshot after attaching the four
 * frozen operational team-rate fields derived from the snapshot's own existing
 * season-to-date counts.
 *
 * The shared bridge is called unchanged with a path-limited copy of the input.
 * The return contract, validation and metadata are exactly the bridge's.
 */
export function buildMLBOperationalTeamRateSnapshotV1(
  input: MLBRealDataPregameSnapshotBridgeInput,
): MLBRealDataPregameSnapshotBridgeResult {
  if (
    !isPlainObject(input.scheduleGame) ||
    !isPlainObject(input.researchSnapshot)
  ) {
    return buildMLBRealDataPregameSnapshot(input);
  }

  const enrichedResearchSnapshot = enrichResearchSnapshotWithOperationalTeamRates(
    input.researchSnapshot,
    input.scheduleGame,
  );

  const enrichedInput: MLBRealDataPregameSnapshotBridgeInput = {
    scheduleGame: input.scheduleGame,
    researchSnapshot: enrichedResearchSnapshot,
  };

  return buildMLBRealDataPregameSnapshot(enrichedInput);
}