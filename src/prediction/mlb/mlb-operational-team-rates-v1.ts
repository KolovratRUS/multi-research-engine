/**
 * MRS-7 P5F-C7B-S5B-S1
 * Isolated operational team-rate derivation (v1).
 *
 * Pure and offline. This helper computes two features that already exist in the
 * frozen 14-feature manifest, from caller-supplied season-to-date counts:
 *   - runsScoredPerGame = runsScored / gamesPlayed
 *   - winRate           = wins / gamesPlayed
 *
 * winRate is derived only when wins + losses === gamesPlayed. A record that
 * does not reconcile is never repaired with a proxy denominator.
 *
 * This module performs no I/O, no provider access, no clock reads and no
 * persistence. It does not establish provenance: the caller must verify source
 * season, cutoff and observation timestamps before calling it.
 *
 * Not computed here: runsAllowedPerGame (earned runs are not all runs allowed),
 * any prior-season statistic, and any market or sportsbook information.
 */

export const MLB_OPERATIONAL_TEAM_RATES_V1 = 'mlb-operational-team-rates-v1' as const;

export type MLBOperationalTeamRatesContractVersion = typeof MLB_OPERATIONAL_TEAM_RATES_V1;

export type MLBTeamRateFeatureId = 'runsScoredPerGame' | 'winRate';

export type MLBTeamRateField = 'runsScored' | 'gamesPlayed' | 'wins' | 'losses';

export type MLBTeamRateDiagnosticCode =
  | 'MISSING_INPUT'
  | 'INVALID_COUNT'
  | 'ZERO_GAMES_PLAYED'
  | 'RECORD_DENOMINATOR_MISMATCH';

export type MLBTeamRateDiagnostic = Readonly<{
  readonly code: MLBTeamRateDiagnosticCode;
  readonly feature: MLBTeamRateFeatureId | null;
  readonly field: MLBTeamRateField | null;
  readonly message: string;
}>;

export type MLBTeamRateStatus = 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE' | 'REJECTED';

export type MLBOperationalTeamRatesResult = Readonly<{
  readonly contractVersion: MLBOperationalTeamRatesContractVersion;
  readonly status: MLBTeamRateStatus;
  readonly runsScoredPerGame: number | null;
  readonly winRate: number | null;
  readonly diagnostics: readonly MLBTeamRateDiagnostic[];
}>;

export type MLBOperationalTeamRatesInput = Readonly<{
  readonly runsScored?: number | null;
  readonly gamesPlayed?: number | null;
  readonly wins?: number | null;
  readonly losses?: number | null;
}>;

type CountResolution =
  | Readonly<{ readonly state: 'valid'; readonly value: number }>
  | Readonly<{ readonly state: 'missing' }>
  | Readonly<{ readonly state: 'invalid' }>;

function isUsableInput(value: unknown): value is MLBOperationalTeamRatesInput {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveCount(value: unknown): CountResolution {
  if (value === null || value === undefined) {
    return { state: 'missing' };
  }
  if (typeof value !== 'number') {
    return { state: 'invalid' };
  }
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return { state: 'invalid' };
  }
  // Normalize a negative zero count to zero so a derived rate is +0.
  return { state: 'valid', value: value === 0 ? 0 : value };
}

function missingDiagnostic(
  field: MLBTeamRateField,
  feature: MLBTeamRateFeatureId,
): MLBTeamRateDiagnostic {
  return {
    code: 'MISSING_INPUT',
    feature,
    field,
    message: `${field} is unavailable; ${feature} is not derived.`,
  };
}

function invalidCountDiagnostic(
  field: MLBTeamRateField,
  feature: MLBTeamRateFeatureId,
): MLBTeamRateDiagnostic {
  return {
    code: 'INVALID_COUNT',
    feature,
    field,
    message: `${field} must be a finite nonnegative integer; ${feature} is not derived.`,
  };
}

function zeroGamesDiagnostic(feature: MLBTeamRateFeatureId): MLBTeamRateDiagnostic {
  return {
    code: 'ZERO_GAMES_PLAYED',
    feature,
    field: 'gamesPlayed',
    message: `gamesPlayed must be greater than zero; ${feature} is not derived.`,
  };
}

function addResolutionIssue(
  diagnostics: MLBTeamRateDiagnostic[],
  resolution: CountResolution,
  field: MLBTeamRateField,
  feature: MLBTeamRateFeatureId,
): void {
  if (resolution.state === 'missing') {
    diagnostics.push(missingDiagnostic(field, feature));
  } else if (resolution.state === 'invalid') {
    diagnostics.push(invalidCountDiagnostic(field, feature));
  }
}

function addRecordMismatchIfPresent(
  diagnostics: MLBTeamRateDiagnostic[],
  wins: CountResolution,
  losses: CountResolution,
  games: CountResolution,
): void {
  if (
    wins.state === 'valid' &&
    losses.state === 'valid' &&
    games.state === 'valid' &&
    games.value > 0 &&
    wins.value + losses.value !== games.value
  ) {
    diagnostics.push({
      code: 'RECORD_DENOMINATOR_MISMATCH',
      feature: 'winRate',
      field: 'gamesPlayed',
      message: `wins + losses (${wins.value + losses.value}) must equal gamesPlayed (${games.value}); winRate is not derived.`,
    });
  }
}

function rejectedStructuralInput(): MLBOperationalTeamRatesResult {
  const diagnostic: MLBTeamRateDiagnostic = Object.freeze({
    code: 'INVALID_COUNT',
    feature: null,
    field: null,
    message: 'Input must be a non-null, non-array object with team counts.',
  });
  return Object.freeze({
    contractVersion: MLB_OPERATIONAL_TEAM_RATES_V1,
    status: 'REJECTED',
    runsScoredPerGame: null,
    winRate: null,
    diagnostics: Object.freeze([diagnostic]),
  });
}

/**
 * Derive the two frozen seasonStats team-rate features from explicit counts.
 *
 * Availability is independent per feature: an unavailable or invalid count for
 * one feature never fabricates the other, and never yields a guessed 0 or 0.5.
 * Unavailable values are represented as null; a genuine computed zero is 0.
 */
export function deriveMLBOperationalTeamRatesV1(
  input: MLBOperationalTeamRatesInput,
): MLBOperationalTeamRatesResult {
  if (!isUsableInput(input)) {
    return rejectedStructuralInput();
  }

  const runs = resolveCount(input.runsScored);
  const games = resolveCount(input.gamesPlayed);
  const wins = resolveCount(input.wins);
  const losses = resolveCount(input.losses);

  const runsScoredPerGame =
    runs.state === 'valid' && games.state === 'valid' && games.value > 0
      ? runs.value / games.value
      : null;

  const winRate =
    wins.state === 'valid' &&
    losses.state === 'valid' &&
    games.state === 'valid' &&
    games.value > 0 &&
    wins.value + losses.value === games.value
      ? wins.value / games.value
      : null;

  const diagnostics: MLBTeamRateDiagnostic[] = [];

  addResolutionIssue(diagnostics, runs, 'runsScored', 'runsScoredPerGame');
  addResolutionIssue(diagnostics, games, 'gamesPlayed', 'runsScoredPerGame');
  if (games.state === 'valid' && games.value === 0) {
    diagnostics.push(zeroGamesDiagnostic('runsScoredPerGame'));
  }

  addResolutionIssue(diagnostics, wins, 'wins', 'winRate');
  addResolutionIssue(diagnostics, losses, 'losses', 'winRate');
  addResolutionIssue(diagnostics, games, 'gamesPlayed', 'winRate');
  if (games.state === 'valid' && games.value === 0) {
    diagnostics.push(zeroGamesDiagnostic('winRate'));
  }
  addRecordMismatchIfPresent(diagnostics, wins, losses, games);

  const hasInvalidCount = diagnostics.some(
    (diagnostic) => diagnostic.code === 'INVALID_COUNT',
  );
  const hasDenominatorMismatch = diagnostics.some(
    (diagnostic) => diagnostic.code === 'RECORD_DENOMINATOR_MISMATCH',
  );
  const bothDerived = runsScoredPerGame !== null && winRate !== null;
  const anyDerived = runsScoredPerGame !== null || winRate !== null;

  let status: MLBTeamRateStatus;
  if (hasInvalidCount || hasDenominatorMismatch) {
    // A rejected count or a non-reconciling record is never silently repaired,
    // even when the other feature remains derivable.
    status = 'REJECTED';
  } else if (bothDerived) {
    status = 'AVAILABLE';
  } else if (anyDerived) {
    status = 'PARTIAL';
  } else {
    status = 'UNAVAILABLE';
  }

  for (const diagnostic of diagnostics) {
    Object.freeze(diagnostic);
  }

  return Object.freeze({
    contractVersion: MLB_OPERATIONAL_TEAM_RATES_V1,
    status,
    runsScoredPerGame,
    winRate,
    diagnostics: Object.freeze(diagnostics),
  });
}