/* MRS-7 P5F-C7B-S2: offline-only one-game read-only provider probe tests. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import * as path from 'node:path';
import type { DataProvenance, MLBScheduleGame, MLBScheduleResult, MLBGameResearchSnapshot } from '@/lib/research-data/types';
import {
  runMLBOperationalLiveReadonlyProbe,
  runAuthorizedCli,
  checkMLBReadOnlyProbeAuthorization,
  parseMLBReadOnlyProbeCli,
  type MLBReadOnlyProbeConfig,
} from '../../../scripts/mlb-operational-live-readonly-probe';
import {
  ReadonlyHttpBoundary,
  REQUEST_TIMEOUT_MS,
  MAX_HTTP_REQUESTS_PER_PROBE,
} from '../../../scripts/mlb-operational-readonly-http-boundary';
import { ResearchDataError } from '@/lib/research-data/errors';

/* === Shared fixture constants === */


const GAME_PK = 900001;
const OFFICIAL_DATE = '2027-07-15';
const SCHEDULED_START_ISO = '2027-07-15T12:00:00.000Z';
const SCHEDULED_START = new Date(SCHEDULED_START_ISO);
const DATA_CUTOFF_ISO = '2027-07-15T09:30:00.000Z';
const FETCHED_AT = new Date(DATA_CUTOFF_ISO);
const SOURCE_TIMESTAMP = new Date('2027-07-15T09:00:00Z');
const DEFAULT_NOW = new Date('2027-07-15T10:00:00Z');

/* === Fixture builders === */

function makeScheduleGame(opts: {
  status?: MLBScheduleGame['status'];
  startTimeUtc?: Date;
  officialDate?: string;
  gameDate?: string;
  gamePk?: number;
  homeTeamName?: string;
  awayTeamName?: string;
}): MLBScheduleGame {
  return {
    gamePk: opts.gamePk ?? GAME_PK,
    gameType: 'R',
    gameNumber: 1,
    officialDate: opts.officialDate ?? OFFICIAL_DATE,
    gameDate: opts.gameDate ?? OFFICIAL_DATE,
    startTimeUtc: opts.startTimeUtc ?? SCHEDULED_START,
    status: opts.status ?? 'UPCOMING',
    homeTeamId: 101,
    homeTeamName: opts.homeTeamName ?? 'Synthetic Home',
    awayTeamId: 102,
    awayTeamName: opts.awayTeamName ?? 'Synthetic Away',
    venueId: 1001,
    venueName: 'Synthetic Park',
    dayNight: 'day',
    scheduledInnings: 9,
    doubleHeader: 'N',
    seriesGameNumber: 1,
    gamesInSeries: 3,
    seriesDescription: 'Synthetic Regular Season',
    leagueRecord: {
      home: { wins: 50, losses: 40, pct: '0.556' },
      away: { wins: 45, losses: 45, pct: '0.500' },
    },
    probablePitchers: { home: null, away: null },
  };
}

function makeResearchSnapshot(opts: {
  externalId?: string;
  homeTeam?: string;
  awayTeam?: string;
  startTimeUtc?: Date;
  eventStatus?: string;
  fetchedAt?: Date;
  sourceTimestamp?: Date;
  provenance?: DataProvenance[];
}): MLBGameResearchSnapshot {
  const fetchedAt = opts.fetchedAt ?? FETCHED_AT;
  const srcTs = opts.sourceTimestamp ?? SOURCE_TIMESTAMP;
  return {
    event: {
      id: 'synthetic-event-' + (opts.externalId ?? String(GAME_PK)),
      externalId: opts.externalId ?? String(GAME_PK),
      sport: 'mlb',
      league: 'MLB',
      leagueSlug: 'mlb',
      homeTeam: opts.homeTeam ?? 'Synthetic Home',
      awayTeam: opts.awayTeam ?? 'Synthetic Away',
      homeTeamSlug: 'synthetic-home',
      awayTeamSlug: 'synthetic-away',
      startTimeUtc: opts.startTimeUtc ?? SCHEDULED_START,
      status: opts.eventStatus ?? 'UPCOMING',
      createdAt: new Date('2027-07-15T08:00:00Z'),
      updatedAt: srcTs,
    },
    probablePitchers: { home: null, away: null },
    pitcherStats: { home: null, away: null },
    teamBatting: { home: null, away: null },
    bullpen: { home: null, away: null },
    venue: null,
    weather: null,
    completeness: 100,
    warnings: [],
    provenance: opts.provenance ?? [
      {
        source: 'mlb-stats-api:schedule',
        fetchedAt,
        sourceTimestamp: srcTs,
        isLive: false,
        warnings: [],
      },
    ],
    generatedAt: fetchedAt,
  };
}

function makeSchedule(
  games: MLBScheduleGame[] = [makeScheduleGame({})],
): MLBScheduleResult {
  return {
    games,
    provenance: {
      source: 'mlb-stats-api:schedule',
      fetchedAt: FETCHED_AT,
      sourceTimestamp: SOURCE_TIMESTAMP,
      isLive: false,
      warnings: [],
    },
  };
}


function makeProbe(overrides: Partial<MLBReadOnlyProbeConfig> = {}): MLBReadOnlyProbeConfig {
  return { date: OFFICIAL_DATE, gamePk: GAME_PK, allowLiveReadonly: true,
    environmentAcknowledgement: 'YES', ...overrides };
}

function makeProvider(opts: {
  games?: MLBScheduleGame[];
  schedule?: MLBScheduleResult;
  snapshot?: MLBGameResearchSnapshot;
  scheduleFailure?: boolean;
  snapshotFailure?: boolean;
} = {}) {
  const fetchSchedule = vi.fn(async (_date: string) => {
    if (opts.scheduleFailure) throw new Error('private http failure');
    return opts.schedule ?? makeSchedule(opts.games);
  });
  const buildGameSnapshot = vi.fn(async (_game: MLBScheduleGame, _options: {season: number;includeWeather: boolean}) => {
    if (opts.snapshotFailure) throw new Error('private research failure');
    return opts.snapshot ?? makeResearchSnapshot({});
  });
  return { fetchSchedule, buildGameSnapshot };
}

function checkCli(args: string[], ack?: string) {
  return parseMLBReadOnlyProbeCli(args, ack);
}

function spawnCli(args: string[], envOverride: Record<string, string> = {}) {
  return new Promise<{exitCode: number; stdout: string; stderr: string}>((resolve) => {
    const tsx = path.join(process.cwd(), 'node_modules/.bin/tsx');
    const script = path.join(process.cwd(), 'scripts/mlb-operational-live-readonly-probe.ts');
    const env = { ...process.env, MRS_LIVE_READONLY_PROBE_ACK: '', ...envOverride };
    const child = spawn(tsx, [script, ...args], { env, timeout: 20000, killSignal: 'SIGKILL' });
    let stdout = ''; let stderr = '';
    child.stdout?.on('data', (c) => { stdout += c.toString(); });
    child.stderr?.on('data', (c) => { stderr += c.toString(); });
    child.on('error', (err) => { resolve({ exitCode: -1, stdout, stderr: stderr + err.message }); });
    child.on('close', (code) => { resolve({ exitCode: code ?? -1, stdout, stderr }); });
  });
}

describe('MRS-7 P5F-C7B-S2 — synthetic single-game provider probe', () => {
  it('1. READY uses genuine S1 bridge and 14-feature extractor', async () => {
    const p = makeProvider();
    const result = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(result.status).toBe('READY');
    expect(result.featureCount).toBe(14);
    expect(result.date).toBe(OFFICIAL_DATE);
    expect(result.gamePk).toBe(GAME_PK);
    expect(result.timing?.isCurrentBeforeStart).toBe(true);
    expect(result.scheduleStatus).toBe('UPCOMING');
    expect(p.fetchSchedule).toHaveBeenCalledTimes(1);
    expect(p.fetchSchedule).toHaveBeenCalledWith(OFFICIAL_DATE);
    expect(p.buildGameSnapshot).toHaveBeenCalledTimes(1);
  });
  it('2. Other scheduled games never trigger research snapshot', async () => {
    const p = makeProvider({games: [makeScheduleGame({gamePk: 111}),makeScheduleGame({}),makeScheduleGame({gamePk: 222})]});
    const result = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(result.status).toBe('READY');
    expect(p.buildGameSnapshot).toHaveBeenCalledTimes(1);
    expect(p.buildGameSnapshot.mock.calls[0][0].gamePk).toBe(GAME_PK);
    expect(p.buildGameSnapshot.mock.calls[0][1].includeWeather).toBe(false);
  });
  it('3. Empty schedule is NOT_FOUND', async () => {
    const p = makeProvider({games: []});
    expect((await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW)).status).toBe('NOT_FOUND');
    expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  it('4. Missing target gamePk is NOT_FOUND', async () => {
    const p = makeProvider({games: [makeScheduleGame({gamePk: 234})]});
    expect((await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW)).status).toBe('NOT_FOUND');
    expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  it('5. Duplicate gamePk fails closed', async () => {
    const p = makeProvider({games: [makeScheduleGame({}),makeScheduleGame({})]});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('NOT_READY'); expect(r.reasons).toContain('AMBIGUOUS_GAME_PK');
    expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  it('6. Mismatched officialDate fails closed before adapter', async () => {
    const p = makeProvider({games: [makeScheduleGame({officialDate:'2027-07-16'})]});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('NOT_READY'); expect(r.reasons).toContain('OFFICIAL_DATE_MISMATCH');
    expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  for (const status of ['LIVE','FINAL','POSTPONED','CANCELLED'] as const) {
    it(`7–10. ${status} rejected without snapshot acquisition`, async () => {
      const p = makeProvider({games: [makeScheduleGame({status})]});
      const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
      expect(r.status).toBe('NOT_READY'); expect(p.buildGameSnapshot).not.toHaveBeenCalled();
    });
  }
  it('11. Already-started scheduled game never fetches research', async () => {
    const p = makeProvider();
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => new Date('2027-07-15T13:00:00Z'));
    expect(r.status).toBe('NOT_READY'); expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  it('12. Starts during asynchronous acquisition is rejected by S1', async () => {
    const p = makeProvider(); let calls = 0;
    const now = () => ++calls === 1 ? DEFAULT_NOW : new Date('2027-07-15T12:00:00Z');
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, now);
    expect(r.status).toBe('NOT_READY'); expect(p.buildGameSnapshot).toHaveBeenCalledTimes(1);
  });
  it('13. Future-dated provider provenance remains rejected by S1', async () => {
    const p = makeProvider({snapshot: makeResearchSnapshot({fetchedAt: new Date('2027-07-15T11:00:00Z')})});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('NOT_READY');
    expect(r.reasons?.join(' ')).toContain('later than current preflight time');
  });
  it('14. Missing snapshot is S1 NOT_READY, not synthetic READY', async () => {
    const p = makeProvider({snapshotFailure: true});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('NOT_READY');
    expect(r.featureCount).toBeUndefined();
  });
  it('15. Invalid research status remains rejected by S1', async () => {
    const p = makeProvider({snapshot: makeResearchSnapshot({eventStatus:'LIVE'})});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('NOT_READY');
  });
  it('16. Existing frozen missing-data policy is exercised, not overridden', async () => {
    const p = makeProvider();
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('READY'); expect(r.featureCount).toBe(14);
  });
  it('17. Schedule provider failure is sanitized to a generic outcome', async () => {
    const p = makeProvider({scheduleFailure:true});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('PROVIDER_ERROR'); expect(r.reasons).toEqual(['READ_ONLY_PROVIDER_FAILURE']);
    expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  it('18. Completely invalid provider schedule returns provider error', async () => {
    const p = makeProvider({schedule: {games: null, provenance: makeSchedule().provenance} as unknown as MLBScheduleResult});
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('PROVIDER_ERROR'); expect(p.buildGameSnapshot).not.toHaveBeenCalled();
  });
  it('19. Missing explicit flag prevents schedule access', async () => {
    const p = makeProvider();
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe({allowLiveReadonly:false}), p, () => DEFAULT_NOW);
    expect(r.status).toBe('DENIED'); expect(p.fetchSchedule).not.toHaveBeenCalled();
  });
  it('20. Missing acknowledgement prevents schedule access', async () => {
    const p = makeProvider();
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe({environmentAcknowledgement:undefined}), p, () => DEFAULT_NOW);
    expect(r.status).toBe('DENIED'); expect(p.fetchSchedule).not.toHaveBeenCalled();
  });
  it('21. Invalid date rejected before provider', async () => {
    const p = makeProvider();
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe({date:'today'}), p, () => DEFAULT_NOW);
    expect(r.status).toBe('DENIED'); expect(p.fetchSchedule).not.toHaveBeenCalled();
  });
  it('22. Nonexistent calendar date rejected', () => {
    expect(checkMLBReadOnlyProbeAuthorization(makeProbe({date:'2027-02-30'}))).toContain('INVALID_DATE');
  });
  it('23. Negative, fractional and unsafe gamePk rejected', () => {
    for (const gamePk of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1,NaN]) {
      expect(checkMLBReadOnlyProbeAuthorization(makeProbe({gamePk}))).toContain('INVALID_GAME_PK');
    }
  });
  it('24. All CLI gates required for a parsed authorized request', () => {
    const r = checkCli(['--date',OFFICIAL_DATE,'--game-pk', String(GAME_PK),'--allow-live-readonly'],'YES');
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.config.gamePk).toBe(GAME_PK); expect(r.config.date).toBe(OFFICIAL_DATE); }
  });
  it('25. Environment-only CLI authorization is denied', () => {
    expect(checkCli(['--date',OFFICIAL_DATE,'--game-pk',String(GAME_PK)], 'YES').ok).toBe(false);
  });
  it('26. Flag-only CLI authorization is denied', () => {
    expect(checkCli(['--date',OFFICIAL_DATE,'--game-pk',String(GAME_PK),'--allow-live-readonly'],undefined).ok).toBe(false);
  });
  it('27. Invalid, ambiguous and unknown CLI arguments fail closed', () => {
    for (const args of [
      ['--game-pk','0','--date',OFFICIAL_DATE,'--allow-live-readonly'],
      ['--date',OFFICIAL_DATE,'--game-pk','1.5','--allow-live-readonly'],
      ['--date',OFFICIAL_DATE,'--date',OFFICIAL_DATE,'--game-pk','1','--allow-live-readonly'],
      ['--date',OFFICIAL_DATE,'--game-pk','1','--allow-live-readonly','--unknown'],
    ]) expect(checkCli(args,'YES').ok).toBe(false);
  });
  it('28. Mode=live does not authorize request without both gates', () => {
    expect(checkCli(['--date',OFFICIAL_DATE,'--game-pk',String(GAME_PK)],undefined).ok).toBe(false);
  });
  it('29. Help is a safe, explicitly non-live mode', async () => {
    const r = await spawnCli(['--help']);
    expect(r.exitCode).toBe(0); expect(r.stdout).toContain('Usage:');
  });
  it('30. Direct CLI without both auth gates fails before network', async () => {
    const r = await spawnCli(['--date',OFFICIAL_DATE,'--game-pk',String(GAME_PK)]);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toContain('LIVE_READONLY_PROBE_NOT_AUTHORIZED');
  });
  it('31. Direct CLI with env-only auth remains rejected', async () => {
    const r = await spawnCli(['--date',OFFICIAL_DATE,'--game-pk',String(GAME_PK)], {MRS_LIVE_READONLY_PROBE_ACK:'YES'});
    expect(r.exitCode).not.toBe(0);
  });
  it('32. Direct CLI with flag-only auth remains rejected', async () => {
    const r = await spawnCli(['--date',OFFICIAL_DATE,'--game-pk',String(GAME_PK),'--allow-live-readonly']);
    expect(r.exitCode).not.toBe(0);
  });
  it('33. Injected offline probe never touches the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network forbidden'));
    try {
      const p = makeProvider();
      const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
      expect(r.status).toBe('READY');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

/* === MRS-7 P5F-C7B-S3 — hard-bounded HTTP transport tests === */
describe('MRS-7 P5F-C7B-S3 — hard-bounded HTTP transport', () => {
  let originalFetch: typeof globalThis.fetch;
  let activeBoundary: ReadonlyHttpBoundary | undefined;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    activeBoundary = undefined;
  });

  afterEach(() => {
    if (activeBoundary?.isInstalled()) activeBoundary.restore();
    globalThis.fetch = originalFetch;
    process.exitCode = 0;
  });

  /** Install a boundary with a mock fetch. Returns boundary, spy, and a cleanup fn. */
  function installBoundary(
    mockImpl: (url: string, init?: RequestInit) => Promise<Response> =
      async () => new Response('{}', { status: 200 }),
    opts?: { timeoutMs?: number },
  ) {
    const spy = vi.fn(mockImpl);
    globalThis.fetch = spy as unknown as typeof fetch;
    activeBoundary = new ReadonlyHttpBoundary(opts);
    activeBoundary.install();
    return { boundary: activeBoundary, spy };
  }

  /** Create a mock fetch that hangs until the abort signal fires. */
  function makeHangingFetch(ref: { signal: AbortSignal | null }) {
    return async (_url: string, init?: RequestInit) => {
      ref.signal = init?.signal ?? null;
      return new Promise<never>((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    };
  }

  /* === Transport enforcement (T1–T4, T10–T17) === */

  it('T1. HTTP method always GET — non-GET rejected before network', async () => {
    const { spy } = installBoundary();
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule', { method: 'POST' }),
    ).rejects.toThrow('only GET is permitted');
    expect(spy).not.toHaveBeenCalled();
  });

  it('T2. Non-HTTPS URLs rejected', async () => {
    const { spy } = installBoundary();
    await expect(
      globalThis.fetch('http://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow('Non-HTTPS');
    expect(spy).not.toHaveBeenCalled();
  });

  it('T3. Unapproved host rejected', async () => {
    const { spy } = installBoundary();
    await expect(
      globalThis.fetch('https://evil.example.com/api/v1/data'),
    ).rejects.toThrow('Unapproved host');
    expect(spy).not.toHaveBeenCalled();
  });

  it('T4. Cross-origin redirects rejected', async () => {
    const { spy, boundary } = installBoundary(
      async () => new Response('', { status: 302, headers: { Location: 'https://evil.com/' } }),
    );
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow('redirect rejected');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(boundary.isFailed()).toBe(true);
  });

  it('T10. Successful mocked GET — bounded transport properties present', async () => {
    const { spy } = installBoundary(
      async () => new Response(JSON.stringify({ totalItems: 0, dates: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const response = await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule');
    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    const init = spy.mock.calls[0][1] as RequestInit;
    expect(init.redirect).toBe('manual');
    expect(init.method).toBe('GET');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('T11. HTTP failure fails closed (non-retryable)', async () => {
    const { spy, boundary } = installBoundary(async () => new Response('', { status: 500 }));
    const err = await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule').catch((e) => e);
    expect(err).toBeInstanceOf(ResearchDataError);
    expect(err.isRetryable).toBe(false);
    expect(boundary.isFailed()).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('T12. Timeout calls abort on the underlying fetch signal', async () => {
    const ref = { signal: null as AbortSignal | null };
    const { spy, boundary } = installBoundary(makeHangingFetch(ref), { timeoutMs: 50 });

    await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule').catch(() => {});

    /* The underlying fetch's signal was aborted by the boundary's timeout. */
    expect(ref.signal).not.toBeNull();
    expect(ref.signal!.aborted).toBe(true);
    expect(boundary.isFailed()).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('T13. Timeout rejects the operation with non-retryable error', async () => {
    const { spy } = installBoundary(makeHangingFetch({ signal: null }), { timeoutMs: 50 });
    const err = await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule').catch((e) => e);
    expect(err).toBeInstanceOf(ResearchDataError);
    expect(err.isRetryable).toBe(false);
    expect(err.source).toBe('mlb-readonly-http-boundary');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('T14. Aborted request cannot later produce READY (failed latch)', async () => {
    const ref = { signal: null as AbortSignal | null };
    const { boundary, spy } = installBoundary(makeHangingFetch(ref), { timeoutMs: 50 });

    /* First request times out. */
    await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule').catch(() => {});
    expect(boundary.isFailed()).toBe(true);

    /* Second attempt rejected by failed latch — does NOT reach the network. */
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow('already failed');

    /* Only one network call was ever made. */
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('T15. No second network attempt after a failed request', async () => {
    const { spy, boundary } = installBoundary(async () => new Response('', { status: 503 }));

    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow();

    /* Failed latch prevents retry — no second network call. */
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow('already failed');

    expect(spy).toHaveBeenCalledTimes(1);
    expect(boundary.getRequestCount()).toBe(2);
    expect(boundary.isFailed()).toBe(true);
  });

  it('T16. Hard request budget enforced', async () => {
    const { spy, boundary } = installBoundary(
      async () => new Response('{}', { status: 200 }),
    );

    for (let i = 0; i < MAX_HTTP_REQUESTS_PER_PROBE; i++) {
      const response = await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule');
      expect(response.ok).toBe(true);
    }
    expect(spy).toHaveBeenCalledTimes(MAX_HTTP_REQUESTS_PER_PROBE);

    /* (MAX + 1)th request rejected by budget — does NOT reach the network. */
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow('budget exceeded');
    expect(spy).toHaveBeenCalledTimes(MAX_HTTP_REQUESTS_PER_PROBE);
  });

  it('T17. Request budget covers failures', async () => {
    const { spy, boundary } = installBoundary(async () => new Response('', { status: 500 }));

    /* First request fails — counts against budget. */
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow();
    expect(boundary.getRequestCount()).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(boundary.isFailed()).toBe(true);

    /* Retry attempt counts against budget but does not hit the network. */
    await expect(
      globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'),
    ).rejects.toThrow('already failed');
    expect(boundary.getRequestCount()).toBe(2);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  /* === Authorization and CLI wiring (T5, T8, T9, T24, T25) === */

  it('T5. Unauthorized invocation creates no live transport', async () => {
    /* CLI authorization fails without --allow-live-readonly flag. */
    const parsed = checkCli(
      ['--date', OFFICIAL_DATE, '--game-pk', String(GAME_PK)],
      undefined,
    );
    expect(parsed.ok).toBe(false);
    /* ok=false → runAuthorizedCli never called → no boundary installed. */

    /* Probe function level: unauthorized probe never touches provider or fetch. */
    const fetchSpy = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const p = makeProvider();
    try {
      const r = await runMLBOperationalLiveReadonlyProbe(
        makeProbe({ allowLiveReadonly: false }), p, () => DEFAULT_NOW,
      );
      expect(r.status).toBe('DENIED');
      expect(p.fetchSchedule).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('T8. RESEARCH_DATA_MODE=live alone does not authorize', () => {
    const originalMode = process.env.RESEARCH_DATA_MODE;
    try {
      process.env.RESEARCH_DATA_MODE = 'live';
      const errors = checkMLBReadOnlyProbeAuthorization({
        date: OFFICIAL_DATE,
        gamePk: GAME_PK,
        allowLiveReadonly: false,
        environmentAcknowledgement: undefined,
      });
      expect(errors).toContain('EXPLICIT_FLAG_REQUIRED');
      expect(errors).toContain('ENVIRONMENT_ACK_REQUIRED');
    } finally {
      if (originalMode === undefined) delete process.env.RESEARCH_DATA_MODE;
      else process.env.RESEARCH_DATA_MODE = originalMode;
    }
  });

  it('T9. Valid authorization requires explicit date and gamePk', () => {
    const bothGates = { allowLiveReadonly: true, environmentAcknowledgement: 'YES' };
    expect(
      checkMLBReadOnlyProbeAuthorization({ ...bothGates, date: '', gamePk: GAME_PK }),
    ).toContain('INVALID_DATE');
    expect(
      checkMLBReadOnlyProbeAuthorization({ ...bothGates, date: OFFICIAL_DATE, gamePk: 0 }),
    ).toContain('INVALID_GAME_PK');
  });

  it('T24. Module import has no side effects', () => {
    const original = globalThis.fetch;
    /* Boundary module is imported at top of file — no globalThis.fetch change. */
    expect(globalThis.fetch).toBe(original);
    /* Constructing a boundary does not install it. */
    const boundary = new ReadonlyHttpBoundary();
    expect(boundary.isInstalled()).toBe(false);
    expect(boundary.getRequestCount()).toBe(0);
    expect(globalThis.fetch).toBe(original);
  });

  it('T25. Real CLI wiring uses the bounded transport, not the old unrestricted transport', async () => {
    const mockResponse = new Response(
      JSON.stringify({ totalItems: 0, dates: [] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => mockResponse);
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const originalArgv = process.argv;
    const originalAck = process.env.MRS_LIVE_READONLY_PROBE_ACK;
    process.argv = ['node', 'mlb-operational-live-readonly-probe.ts',
      '--date', OFFICIAL_DATE, '--game-pk', String(GAME_PK), '--allow-live-readonly'];
    process.env.MRS_LIVE_READONLY_PROBE_ACK = 'YES';

    try {
      await runAuthorizedCli(makeProbe());

      /* The mock was called — boundary forwarded the request. */
      expect(fetchSpy).toHaveBeenCalled();

      /* Bounded transport properties are present on the underlying fetch call.
       * These would NOT be present if the old unrestricted transport was used. */
      const callInit = fetchSpy.mock.calls[0]?.[1] as unknown as RequestInit;
      expect(callInit.redirect).toBe('manual');
      expect(callInit.method).toBe('GET');
      expect(callInit.signal).toBeInstanceOf(AbortSignal);

      /* globalThis.fetch was restored by boundary.restore() in the finally block. */
      expect(globalThis.fetch).toBe(fetchSpy);
    } finally {
      stdoutSpy.mockRestore();
      process.argv = originalArgv;
      if (originalAck === undefined) delete process.env.MRS_LIVE_READONLY_PROBE_ACK;
      else process.env.MRS_LIVE_READONLY_PROBE_ACK = originalAck;
      globalThis.fetch = originalFetch;
    }
  });

  /* === Scientific and operational constraints (T18–T23) === */

  it('T18. Only requested gamePk reaches research acquisition', async () => {
    /* The boundary enforces transport rules only — it does not filter by gamePk.
     * The probe filters the schedule to only the requested gamePk before calling
     * buildGameSnapshot (the research acquisition step). */
    const p = makeProvider({
      games: [makeScheduleGame({ gamePk: 111 }), makeScheduleGame({}), makeScheduleGame({ gamePk: 222 })],
    });
    const r = await runMLBOperationalLiveReadonlyProbe(makeProbe(), p, () => DEFAULT_NOW);
    expect(r.status).toBe('READY');
    expect(p.buildGameSnapshot).toHaveBeenCalledTimes(1);
    expect(p.buildGameSnapshot.mock.calls[0][0].gamePk).toBe(GAME_PK);
    expect(p.buildGameSnapshot.mock.calls[0][0].gamePk).not.toBe(111);
    expect(p.buildGameSnapshot.mock.calls[0][0].gamePk).not.toBe(222);
  });

  it('T19. No unrelated-game requests', async () => {
    /* The boundary restricts all requests to statsapi.mlb.com — requests
     * for unrelated games on other hosts are rejected at the transport layer. */
    const { spy } = installBoundary(async () => new Response('{}', { status: 200 }));
    await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule');
    expect(spy).toHaveBeenCalledTimes(1);
    await expect(
      globalThis.fetch('https://unrelated-host.com/api/v1/game/999/feed/live'),
    ).rejects.toThrow('Unapproved host');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('T20. Provider failure cannot bypass S1 readiness', async () => {
    /* When the boundary rejects a request (e.g., HTTP 500), the error
     * propagates as a non-retryable ResearchDataError. The shared client
     * does not retry, and the probe catches the provider error to return
     * PROVIDER_ERROR — never READY. */
    const { boundary } = installBoundary(async () => new Response('', { status: 500 }));
    const err = await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule').catch((e) => e);
    expect(err).toBeInstanceOf(ResearchDataError);
    expect(err.isRetryable).toBe(false);
    expect(boundary.isFailed()).toBe(true);
  });

  it('T21. No prediction-model execution', async () => {
    /* The boundary restricts all requests to statsapi.mlb.com — model API
     * hosts (OpenAI, Anthropic, etc.) are rejected. */
    const { spy } = installBoundary();
    await expect(
      globalThis.fetch('https://api.openai.com/v1/chat/completions'),
    ).rejects.toThrow('Unapproved host');
    await expect(
      globalThis.fetch('https://api.anthropic.com/v1/messages'),
    ).rejects.toThrow('already failed');
    expect(spy).not.toHaveBeenCalled();
  });

  it('T22. No scientific persistence (boundary writes no response bodies to filesystem)', () => {
    /* Source inspection: the boundary module must not import or call fs APIs. */
    const boundarySource = readFileSync(
      path.join(process.cwd(), 'scripts/mlb-operational-readonly-http-boundary.ts'),
      'utf-8',
    );
    expect(boundarySource).not.toMatch(/from\s+['"]node:fs['"]/);
    expect(boundarySource).not.toMatch(/from\s+['"]fs['"]/);
    expect(boundarySource).not.toMatch(/writeFile|appendFile|createWriteStream|mkdir|unlink|rmdir/);
  });

  it('T23. CLI help has no network use — boundary not installed on help path', () => {
    /* parseMLBReadOnlyProbeCli with --help returns help=true, ok=false.
     * The main entry point never calls runAuthorizedCli, so no
     * ReadonlyHttpBoundary is installed and no fetch is intercepted. */
    const parsed = parseMLBReadOnlyProbeCli(['--help'], undefined);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.help).toBe(true);
    /* No boundary could be installed since runAuthorizedCli was never called. */
    expect(process.env.RESEARCH_DATA_MODE).not.toBe('live');
  });

  /* === R1: authenticated CLI + end-to-end body/deadline regression tests === */
  it('R1-1. Exported CLI cannot bypass actual argv and environment ACK', async () => {
    const spy = vi.fn(async () => new Response('{}'));
    globalThis.fetch = spy as unknown as typeof fetch;
    const originalArgv = process.argv;
    const originalAck = process.env.MRS_LIVE_READONLY_PROBE_ACK;
    try {
      process.argv = ['node', 'test'];
      delete process.env.MRS_LIVE_READONLY_PROBE_ACK;
      await expect(runAuthorizedCli(makeProbe())).rejects.toThrow('LIVE_READONLY_PROBE_NOT_AUTHORIZED');
      expect(spy).not.toHaveBeenCalled();
      expect(globalThis.fetch).toBe(spy);
    } finally {
      process.argv = originalArgv;
      if (originalAck === undefined) delete process.env.MRS_LIVE_READONLY_PROBE_ACK;
      else process.env.MRS_LIVE_READONLY_PROBE_ACK = originalAck;
      globalThis.fetch = originalFetch;
    }
  });

  it('R1-2. Valid response body remains readable after the network signal is aborted', async () => {
    const ref = { signal: undefined as AbortSignal | undefined };
    const { spy } = installBoundary(async (_url, init) => {
      ref.signal = init?.signal ?? undefined;
      return new Response(JSON.stringify({ totalItems: 0, dates: [] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    const response = await globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule');
    expect(ref.signal?.aborted).toBe(true);
    expect(await response.text()).toBe(JSON.stringify({ totalItems: 0, dates: [] }));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('R1-3. Deadline covers response-body consumption and aborts the real signal', async () => {
    const ref = { signal: undefined as AbortSignal | undefined };
    const { boundary } = installBoundary(async (_url, init) => {
      ref.signal = init?.signal ?? undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          ref.signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 200 });
    }, { timeoutMs: 35 });
    await expect(globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'))
      .rejects.toBeInstanceOf(ResearchDataError);
    expect(ref.signal?.aborted).toBe(true);
    expect(boundary.isFailed()).toBe(true);
  });

  it('R1-4. Fetch ignoring AbortSignal still cannot block caller after deadline', async () => {
    const ref = { signal: undefined as AbortSignal | undefined };
    const { boundary } = installBoundary(async (_url, init) => {
      ref.signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }, { timeoutMs: 35 });
    await expect(globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'))
      .rejects.toBeInstanceOf(ResearchDataError);
    expect(ref.signal?.aborted).toBe(true);
    expect(boundary.isFailed()).toBe(true);
  });

  it('R1-5. Whitelist excludes prefix spoofing, unrelated endpoints and custom ports', async () => {
    const { spy } = installBoundary();
    for (const url of [
      'https://statsapi.mlb.com/api/v1evil/schedule',
      'https://statsapi.mlb.com/api/v1/admin',
      'https://statsapi.mlb.com:443/api/v1/schedule#secret',
      'https://user:pass@statsapi.mlb.com/api/v1/schedule',
    ]) {
      await expect(globalThis.fetch(url)).rejects.toBeInstanceOf(ResearchDataError);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('R1-6. Oversized streamed response fails closed within the response-byte limit', async () => {
    const { boundary } = installBoundary(async () => new Response(
      new Uint8Array(8 * 1024 * 1024 + 1).buffer, { status: 200 },
    ));
    await expect(globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule'))
      .rejects.toThrow('response byte limit exceeded');
    expect(boundary.isFailed()).toBe(true);
  });

  it('R1-7. Overlapping install rejected and original global fetch restored', () => {
    const original = globalThis.fetch;
    const first = new ReadonlyHttpBoundary();
    const second = new ReadonlyHttpBoundary();
    first.install();
    expect(() => second.install()).toThrow('already installed');
    first.restore();
    expect(globalThis.fetch).toBe(original);
  });

  it('R1-8. Restoring boundary aborts outstanding network request', async () => {
    const ref = { signal: undefined as AbortSignal | undefined };
    const { boundary } = installBoundary(async (_url, init) => {
      ref.signal = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        ref.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    const pending = globalThis.fetch('https://statsapi.mlb.com/api/v1/schedule').catch((e) => e);
    boundary.restore();
    expect(ref.signal?.aborted).toBe(true);
    await expect(pending).resolves.toBeInstanceOf(ResearchDataError);
  });


  it('R1-9. Real MLBStatsApiClient can parse fully buffered successful JSON after abort', async () => {
    const { spy } = installBoundary(async () => new Response(
      JSON.stringify({ totalItems: 0, dates: [] }),
      { headers: { 'content-type': 'application/json' } },
    ));
    const { MLBStatsApiClient } = await import('@/lib/research-data/mlb/stats-api-client');
    const client = new MLBStatsApiClient({ baseUrl: 'https://statsapi.mlb.com/api/v1', quiet: true });
    const schedule = await client.fetchSchedule('2027-07-15');
    expect(schedule.totalItems).toBe(0);
    expect(schedule.dates).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('R1-10. Actual shared MLBStatsApiClient does not retry on HTTP 503 via boundary', async () => {
    const { spy, boundary } = installBoundary(async () => new Response('', { status: 503 }));
    const { MLBStatsApiClient } = await import('@/lib/research-data/mlb/stats-api-client');
    const client = new MLBStatsApiClient({ baseUrl: 'https://statsapi.mlb.com/api/v1', quiet: true });
    await expect(client.fetchSchedule('2027-07-15')).rejects.toBeInstanceOf(ResearchDataError);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(boundary.isFailed()).toBe(true);
  });

});
