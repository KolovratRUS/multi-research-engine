import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  deriveMLBOperationalTeamRatesV1,
  type MLBOperationalTeamRatesInput,
  type MLBOperationalTeamRatesResult,
  type MLBTeamRateField,
} from '@/prediction/mlb/mlb-operational-team-rates-v1';
import { MLB_REAL_PREGAME_WINNER_FEATURE_MANIFEST_V1 } from '@/prediction/mlb/mlb-real-pregame-winner-feature-manifest-v1';

const SOURCE_PATH = fileURLToPath(
  new URL('../../../src/prediction/mlb/mlb-operational-team-rates-v1.ts', import.meta.url),
);

const allFields = ['runsScored', 'gamesPlayed', 'wins', 'losses'] as const;

function validInput(): MLBOperationalTeamRatesInput {
  return {
    runsScored: 450,
    gamesPlayed: 150,
    wins: 90,
    losses: 60,
  };
}

const countOverrides: Readonly<
  Record<MLBTeamRateField, (value: number) => MLBOperationalTeamRatesInput>
> = {
  runsScored: (value) => ({ ...validInput(), runsScored: value }),
  gamesPlayed: (value) => ({ ...validInput(), gamesPlayed: value }),
  wins: (value) => ({ ...validInput(), wins: value }),
  losses: (value) => ({ ...validInput(), losses: value }),
};

function expectInvalidCountBlocks(
  field: MLBTeamRateField,
  result: MLBOperationalTeamRatesResult,
): void {
  expect(result.status).toBe('REJECTED');
  expect(result.diagnostics.some((diagnostic) => diagnostic.code === 'INVALID_COUNT')).toBe(true);
  if (field === 'gamesPlayed') {
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBeNull();
  } else if (field === 'runsScored') {
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBe(0.6);
  } else {
    expect(result.winRate).toBeNull();
    expect(result.runsScoredPerGame).toBe(3);
  }
}

describe('deriveMLBOperationalTeamRatesV1 - valid counts', () => {
  it('derives runsScoredPerGame from runs and gamesPlayed', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      gamesPlayed: 150,
      wins: null,
      losses: null,
    });
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('PARTIAL');
  });

  it('derives winRate from wins, losses and gamesPlayed', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: null,
      gamesPlayed: 150,
      wins: 90,
      losses: 60,
    });
    expect(result.winRate).toBe(0.6);
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.status).toBe('PARTIAL');
  });

  it('derives both features from a complete valid record', () => {
    const result = deriveMLBOperationalTeamRatesV1(validInput());
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.winRate).toBe(0.6);
    expect(result.status).toBe('AVAILABLE');
    expect(result.diagnostics).toHaveLength(0);
  });

  it('preserves exact unrounded division', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 100,
      gamesPlayed: 3,
      wins: 1,
      losses: 2,
    });
    expect(result.runsScoredPerGame).toBe(100 / 3);
    expect(result.winRate).toBe(1 / 3);
    expect(result.runsScoredPerGame).not.toBe(33.33333333333333);
    expect(result.winRate).not.toBe(0.33);
  });

  it('treats a genuine zero runs-scored value as an available zero', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 0,
      gamesPlayed: 162,
      wins: 50,
      losses: 112,
    });
    expect(result.runsScoredPerGame).toBe(0);
    expect(result.runsScoredPerGame).not.toBeNull();
    expect(result.winRate).toBe(50 / 162);
    expect(result.status).toBe('AVAILABLE');
  });

  it('treats a genuine zero win rate as an available zero', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 3,
      gamesPlayed: 10,
      wins: 0,
      losses: 10,
    });
    expect(result.winRate).toBe(0);
    expect(result.winRate).not.toBeNull();
    expect(result.runsScoredPerGame).toBe(0.3);
    expect(result.status).toBe('AVAILABLE');
  });
});

describe('deriveMLBOperationalTeamRatesV1 - record reconciliation', () => {
  it('rejects wins + losses less than gamesPlayed without a proxy denominator', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 405,
      gamesPlayed: 162,
      wins: 90,
      losses: 70,
    });
    expect(result.winRate).toBeNull();
    expect(result.runsScoredPerGame).toBe(2.5);
    expect(result.status).toBe('REJECTED');
    expect(
      result.diagnostics.some(
        (diagnostic) => diagnostic.code === 'RECORD_DENOMINATOR_MISMATCH',
      ),
    ).toBe(true);
  });

  it('rejects wins + losses greater than gamesPlayed', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      gamesPlayed: 150,
      wins: 100,
      losses: 100,
    });
    expect(result.winRate).toBeNull();
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.status).toBe('REJECTED');
    expect(
      result.diagnostics.some(
        (diagnostic) => diagnostic.code === 'RECORD_DENOMINATOR_MISMATCH',
      ),
    ).toBe(true);
  });

  it('never substitutes wins + losses for gamesPlayed', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      gamesPlayed: 162,
      wins: 90,
      losses: 70,
    });
    expect(result.winRate).not.toBe(90 / 160);
    expect(result.winRate).not.toBe(90 / 162);
  });

  it('rejects a zero-game record before reporting a denominator mismatch', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 5,
      gamesPlayed: 0,
      wins: 5,
      losses: 0,
    });
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('UNAVAILABLE');
    expect(
      result.diagnostics.some(
        (diagnostic) => diagnostic.code === 'ZERO_GAMES_PLAYED',
      ),
    ).toBe(true);
    expect(
      result.diagnostics.some(
        (diagnostic) => diagnostic.code === 'RECORD_DENOMINATOR_MISMATCH',
      ),
    ).toBe(false);
  });
});

describe('deriveMLBOperationalTeamRatesV1 - unavailable inputs', () => {
  it('treats missing hitting stats as unavailable without fabricating values', () => {
    const result = deriveMLBOperationalTeamRatesV1({});
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('UNAVAILABLE');
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(
      result.diagnostics.every((diagnostic) => diagnostic.code === 'MISSING_INPUT'),
    ).toBe(true);
  });

  it('treats a missing team record as unavailable without affecting runsScoredPerGame', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      gamesPlayed: 150,
    });
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('PARTIAL');
    expect(
      result.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 'MISSING_INPUT' && diagnostic.feature === 'winRate',
      ),
    ).toBe(true);
  });

  it('treats an explicit null wins value as unavailable while deriving runsScoredPerGame', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      gamesPlayed: 150,
      wins: null,
      losses: 54,
    });
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('PARTIAL');
  });

  it('treats a missing runsScored value as unavailable while deriving winRate', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: null,
      gamesPlayed: 150,
      wins: 90,
      losses: 60,
    });
    expect(result.winRate).toBe(0.6);
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.status).toBe('PARTIAL');
  });

  it('does not use a missing gamesPlayed as a proxy denominator', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      wins: 90,
      losses: 60,
    });
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('UNAVAILABLE');
    expect(
      result.diagnostics.filter(
        (diagnostic) =>
          diagnostic.code === 'MISSING_INPUT' && diagnostic.field === 'gamesPlayed',
      ),
    ).toHaveLength(2);
  });

  it('returns unavailable with zero-game diagnostics when gamesPlayed is zero', () => {
    const result = deriveMLBOperationalTeamRatesV1({
      runsScored: 0,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
    });
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBeNull();
    expect(result.status).toBe('UNAVAILABLE');
    expect(
      result.diagnostics.filter(
        (diagnostic) => diagnostic.code === 'ZERO_GAMES_PLAYED',
      ),
    ).toHaveLength(2);
  });
});

describe('deriveMLBOperationalTeamRatesV1 - invalid counts', () => {
  it.each(allFields)('rejects a negative %s count', (field) => {
    expectInvalidCountBlocks(
      field,
      deriveMLBOperationalTeamRatesV1(countOverrides[field](-1)),
    );
  });

  it.each(allFields)('rejects a non-integer %s count', (field) => {
    expectInvalidCountBlocks(
      field,
      deriveMLBOperationalTeamRatesV1(countOverrides[field](1.5)),
    );
  });

  it.each(allFields)(
    'rejects a non-finite %s count',
    (field) => {
      expectInvalidCountBlocks(
        field,
        deriveMLBOperationalTeamRatesV1(
          countOverrides[field](Number.NaN),
        ),
      );
      expectInvalidCountBlocks(
        field,
        deriveMLBOperationalTeamRatesV1(
          countOverrides[field](Number.POSITIVE_INFINITY),
        ),
      );
      expectInvalidCountBlocks(
        field,
        deriveMLBOperationalTeamRatesV1(
          countOverrides[field](Number.NEGATIVE_INFINITY),
        ),
      );
    },
  );

  it.each(allFields)(
    'never fabricates 0 or 0.5 when %s is NaN',
    (field) => {
      const result = deriveMLBOperationalTeamRatesV1(
        countOverrides[field](Number.NaN),
      );
      const unavailable: readonly (number | null)[] =
        field === 'gamesPlayed'
          ? [result.runsScoredPerGame, result.winRate]
          : field === 'runsScored'
            ? [result.runsScoredPerGame]
            : [result.winRate];
      for (const value of unavailable) {
        expect(value).toBeNull();
        expect(value).not.toBe(0);
        expect(value).not.toBe(0.5);
      }
    },
  );
});

describe('deriveMLBOperationalTeamRatesV1 - determinism and immutability', () => {
  it('is deterministic across repeated calls', () => {
    const first = deriveMLBOperationalTeamRatesV1(validInput());
    const second = deriveMLBOperationalTeamRatesV1(validInput());
    const third = deriveMLBOperationalTeamRatesV1({
      ...validInput(),
      runsScored: 0,
    });
    expect(second).toEqual(first);
    expect(third.runsScoredPerGame).toBe(0);
    expect(third.winRate).toBe(0.6);
  });

  it('does not modify a deep-frozen input object', () => {
    const input = Object.freeze({
      ...validInput(),
      metadata: Object.freeze({ season: 2025, priorSeasonRunsScored: 1 }),
    });
    const metadataSnapshot = { ...input.metadata };
    const result = deriveMLBOperationalTeamRatesV1(input);
    expect(input.metadata).toEqual(metadataSnapshot);
    expect(Object.isFrozen(input.metadata)).toBe(true);
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.winRate).toBe(0.6);
  });

  it('returns a frozen immutable result', () => {
    const result = deriveMLBOperationalTeamRatesV1(validInput());
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);

    const partial = deriveMLBOperationalTeamRatesV1({
      runsScored: 450,
      gamesPlayed: 150,
    });
    expect(partial.diagnostics.length).toBeGreaterThan(0);
    for (const diagnostic of partial.diagnostics) {
      expect(Object.isFrozen(diagnostic)).toBe(true);
    }
  });
});

describe('deriveMLBOperationalTeamRatesV1 - offline and contract scope', () => {
  it('performs no network access at call time', () => {
    const fetchMock = vi.fn(() => {
      throw new Error('network access attempted');
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const result = deriveMLBOperationalTeamRatesV1(validInput());
      expect(result.runsScoredPerGame).toBe(3);
      expect(result.winRate).toBe(0.6);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('has no import-time side effects or forbidden I/O imports', async () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bDate\.now\s*\(/);
    expect(source).not.toMatch(/\bnew Date\s*\(/);
    expect(source).not.toMatch(/\bprocess\.env\b/);
    expect(source).not.toMatch(/node:(fs|path|http|https|net|child_process|url)/);
    expect(source).not.toMatch(/\brequire\s*\(/);

    const fetchMock = vi.fn(() => {
      throw new Error('network access attempted during import');
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      vi.resetModules();
      const module = await import('@/prediction/mlb/mlb-operational-team-rates-v1');
      expect(fetchMock).not.toHaveBeenCalled();
      const result = module.deriveMLBOperationalTeamRatesV1(validInput());
      expect(result.runsScoredPerGame).toBe(3);
      expect(result.winRate).toBe(0.6);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exposes only the two frozen seasonStats feature names', () => {
    const result = deriveMLBOperationalTeamRatesV1(validInput());
    expect(Object.keys(result).sort()).toEqual([
      'contractVersion',
      'diagnostics',
      'runsScoredPerGame',
      'status',
      'winRate',
    ]);
    const seasonStatFeatureNames = MLB_REAL_PREGAME_WINNER_FEATURE_MANIFEST_V1.features
      .filter((feature) => feature.payloadPath[0] === 'seasonStats')
      .map((feature) => feature.payloadPath[1]);
    expect(seasonStatFeatureNames).toContain('runsScoredPerGame');
    expect(seasonStatFeatureNames).toContain('winRate');
    expect(Object.keys(result)).not.toContain('runsAllowedPerGame');
    expect(Object.keys(result)).not.toContain('winRateDiff');
  });

  it('does not invent or carry season or prior-season metadata', () => {
    const input: MLBOperationalTeamRatesInput & {
      season: number;
      priorSeasonRunsScored: number;
    } = {
      ...validInput(),
      season: 2025,
      priorSeasonRunsScored: 999,
    };
    const result = deriveMLBOperationalTeamRatesV1(input);
    expect(result.runsScoredPerGame).toBe(3);
    expect(result.winRate).toBe(0.6);
    expect(Object.keys(result)).not.toContain('season');
    expect(Object.keys(result)).not.toContain('priorSeasonRunsScored');
    expect(JSON.stringify(Object.keys(result))).not.toMatch(/season|priorSeason/i);
  });

  it('rejects a structurally invalid input without throwing', () => {
    const result = deriveMLBOperationalTeamRatesV1(
      null as unknown as MLBOperationalTeamRatesInput,
    );
    expect(result.status).toBe('REJECTED');
    expect(result.runsScoredPerGame).toBeNull();
    expect(result.winRate).toBeNull();
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.feature).toBeNull();
  });
});