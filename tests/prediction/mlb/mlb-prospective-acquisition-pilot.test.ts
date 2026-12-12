import { createHash } from 'node:crypto';
import { readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  digestMLBProspectiveAcquisitionPlan, MLB_SYNTHETIC_PILOT_RULES, runMLBProspectiveAcquisitionPilot,
  type MLBProspectiveAcquisitionPlan, type MLBProspectiveAcquisitionPermit, type MLBProspectiveOfflineAuthority,
} from '../../../src/prediction/mlb/mlb-prospective-acquisition-pilot';
import { MLBStatsApiClient, type MLBProspectiveEvidenceTransport } from '../../../src/lib/research-data/mlb/stats-api-client';
import type { MLBProspectiveAcquisitionStoreOptions } from '../../../src/prediction/mlb/mlb-prospective-acquisition-store';
import * as operational from '../../../src/prediction/mlb/mlb-operational-team-game-evidence-v1';

const dispatch = Date.parse('2040-06-02T14:45:00.000Z');
const cutoff = '2040-06-02T15:00:00.000Z';
const cutoffMs = Date.parse(cutoff);
const target = { gamePk: 901, homeTeamId: 801, awayTeamId: 802, season: 2040, gameType: 'R',
  officialDate: '2040-06-02', scheduledStartAt: '2040-06-02T21:00:00.000Z' } as const;
const prior = { ...target, gamePk: 902, officialDate: '2040-06-01', scheduledStartAt: '2040-06-01T21:00:00.000Z' } as const;
const fixtureStatus = (final: boolean) => final
  ? { abstractGameState: 'Final', detailedState: 'Final', codedGameState: 'F' }
  : { abstractGameState: 'Preview', detailedState: 'Scheduled', codedGameState: 'S' };
const slot = (t: { gamePk: number; season: number; gameType: string; officialDate: string; scheduledStartAt: string;
  homeTeamId: number; awayTeamId: number }, final: boolean) => ({
  gamePk: t.gamePk, season: String(t.season), gameType: t.gameType, officialDate: t.officialDate,
  gameDate: t.scheduledStartAt, status: { ...fixtureStatus(final), startTimeTBD: false },
  teams: { home: { team: { id: t.homeTeamId } }, away: { team: { id: t.awayTeamId } } },
});
const outcome = (t = { ...prior, gamePk: 902, gameType: 'R', homeTeamId: 801, awayTeamId: 802 }) => ({
  gamePk: t.gamePk, gameData: { game: { pk: t.gamePk, season: String(t.season), type: t.gameType }, status: fixtureStatus(true),
  teams: { home: { id: t.homeTeamId }, away: { id: t.awayTeamId } } },
  liveData: { linescore: { currentInning: 9, teams: { home: { runs: 3 }, away: { runs: 2 } } },
    plays: { allPlays: [{ about: { isComplete: true, endTime: '2040-06-02T00:00:00.000Z' } }] } } });

const roots: string[] = [];
beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Forbidden global fetch'); })));
afterEach(async () => {
  try { expect(fetch).not.toHaveBeenCalled(); }
  finally {
    vi.unstubAllGlobals(); vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  }
});

async function fixture(policy: MLBProspectiveAcquisitionPlan['policy'] = 'REGULAR_SEASON_ONLY_EXPERIMENT') {
  const captureRoot = await mkdtemp(join(await realpath(process.env.BH_SYNTHETIC_TMP ?? tmpdir()), 's18b2-pilot-'));
  roots.push(captureRoot);
  const plan: MLBProspectiveAcquisitionPlan = {
    version: 1, designation: 'SYNTHETIC', permitId: 'fixture-a', captureRoot, target,
    dispatchAt: new Date(dispatch).toISOString(), cutoffAt: cutoff, policy,
    coverage: { startDate: '2040-06-01', endDate: '2040-06-02' }, rules: MLB_SYNTHETIC_PILOT_RULES,
  };
  const permit: MLBProspectiveAcquisitionPermit = {
    version: 1, designation: 'SYNTHETIC', enabled: true, permitId: plan.permitId, planDigest: digestMLBProspectiveAcquisitionPlan(plan),
  };
  const calls: string[] = [];
  const clock = { utcMs: dispatch + 1000, monotonicMs: 1000, uncertaintyMs: 100 };
  const at = (utcMs: number) => { clock.monotonicMs += utcMs - clock.utcMs; clock.utcMs = utcMs; };
  const rows: unknown[] = [slot(prior, true)];
  const targetRows: unknown[] = [slot(target, false)];
  const response = (url: string, body: unknown, status = 200, headers?: HeadersInit) =>
    responseStream(url, new Response(JSON.stringify(body)).body, status, headers);
  const settings: {
    body: (pk: number) => unknown;
    respond?: MLBProspectiveEvidenceTransport;
    before?: MLBProspectiveAcquisitionStoreOptions['beforeBoundary'];
  } = { body: () => outcome() };
  const transport: MLBProspectiveEvidenceTransport = async (url, init) => {
    calls.push(url);
    if (settings.respond) return settings.respond(url, init);
    return response(url, bodyFor(url));
  };
  const bodyFor = (url: string) => url.includes('/schedule?') ? { dates: [
    { date: prior.officialDate, games: rows }, { date: target.officialDate, games: targetRows },
  ] } : settings.body(Number(url.split('/')[6]));
  const trusted = { permits: [permit], transport, clock: { context: 'TRUSTED_SYNTHETIC' as const,
    observe: () => ({ ...clock }) },
    beforeStoreBoundary: (record, boundary) => settings.before?.(record, boundary) } satisfies MLBProspectiveOfflineAuthority;
  return { plan, permit, calls, trusted, clock, at, rows, targetRows, settings, bodyFor, response,
    run: () => runMLBProspectiveAcquisitionPilot({ plan, permit }, trusted) };
}

function responseStream(url: string, body: ReadableStream<Uint8Array> | null, status = 200, headers?: HeadersInit) {
  return { url, redirected: false, type: 'basic' as const, status, headers: new Headers(headers), body };
}

it('validates a shared prior game from one retained outcome for both teams', async () => {
  const { plan, permit, calls, trusted } = await fixture();
  const result = await runMLBProspectiveAcquisitionPilot({ plan, permit }, trusted);
  expect(result.status).toBe('VALIDATED_EVIDENCE');
  expect(result.designation).toBe('SYNTHETIC');
  expect(result.population?.required).toEqual([{ gamePk: 902, teamIds: [801, 802] }]);
  expect(result.validators.map((v) => v.priorGameEvidenceRecords.map((r) => r.gamePk))).toEqual([[902], [902]]);
  expect(result.attempts.map((a) => a.status)).toEqual(['VERIFIED', 'VERIFIED']);
  expect(calls).toEqual([
    'https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=2040-06-01&endDate=2040-06-02',
    'https://statsapi.mlb.com/api/v1.1/game/902/feed/live',
  ]);
  expect(result.population).toMatchObject({ physicalCount: 1, logicalCount: 2, remainingOutcomeRequests: 11,
    slots: [{ disposition: 'REQUIRED', traversalIndex: 0, path: '$.dates[0].games[0]' },
      { disposition: 'TARGET', traversalIndex: 1, path: '$.dates[1].games[0]' }] });
  const expectedTime = { utcMs: dispatch + 1000, monotonicMs: 1000, uncertaintyMs: 100 };
  expect(result.lock?.acknowledgment.observedAt).toEqual(expectedTime);
  expect(result.attempts.map((a) => [a.initiation, a.observation?.timing.eof, a.durability?.observedAt]))
    .toEqual([[expectedTime, expectedTime, expectedTime], [expectedTime, expectedTime, expectedTime]]);
  expect(result.validators.map((v) => [v.target.intendedTeamId, v.reconciliationStatus, v.teamSideIdentity.fullyVerified]))
    .toEqual([[801, 'INTERNALLY_RECONCILED', true], [802, 'INTERNALLY_RECONCILED', true]]);
  const names = await readdir(plan.captureRoot);
  expect(names.filter((name) => name.endsWith('.receipt.json'))).toHaveLength(2);
  const bytes = await readFile(join(plan.captureRoot, `${result.run?.runId}.population-plan`));
  expect(bytes.toString()).toBe(`${JSON.stringify(result.population)}\n`);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(result.lock?.populationPlanDigest);
});

function splitHistory(f: Awaited<ReturnType<typeof fixture>>, spring: boolean) {
  const one = { ...prior, awayTeamId: 803 };
  const two = { ...prior, gamePk: 903, gameType: spring ? 'S' : 'R', homeTeamId: 804 };
  f.rows.splice(0, f.rows.length, { ...slot(one, true), doubleHeader: 'Y', gameNumber: 1 },
    { ...slot(two, true), doubleHeader: 'Y', gameNumber: 2 }, slot({ ...prior, gamePk: 904, homeTeamId: 805, awayTeamId: 806 }, true));
  f.targetRows.push(slot({ ...target, gamePk: 905, gameType: 'E' }, false));
  f.settings.body = (pk) => outcome(pk === 902 ? one : two);
}

it.each(['REGULAR_SEASON_ONLY_EXPERIMENT', 'REGULAR_AND_SPRING_EXPERIMENT'] as const)(
  'validates separate histories and preserves all dispositions in %s', async (policy) => {
    const f = await fixture(policy);
    splitHistory(f, policy === 'REGULAR_AND_SPRING_EXPERIMENT');
    const r = await f.run();
    expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
    expect(r.population?.slots.map((s) => s.disposition)).toEqual(['REQUIRED', 'REQUIRED', 'UNRELATED', 'TARGET', 'EXCLUDED']);
    expect(r.population?.slots.slice(0, 2).map((s) => [s.tuple?.doubleHeader, s.tuple?.gameNumber])).toEqual([['Y', 1], ['Y', 2]]);
    expect(r.population?.required).toEqual([{ gamePk: 902, teamIds: [801] }, { gamePk: 903, teamIds: [802] }]);
    expect(r.population).toMatchObject({ physicalCount: 2, logicalCount: 2, remainingOutcomeRequests: 10, failures: [] });
    expect(r.validators.map((v) => [v.reconciliationStatus, v.priorGameEvidenceRecords[0]?.gamePk, v.priorGameEvidenceRecords[0]?.rawGameType]))
      .toEqual([['INTERNALLY_RECONCILED', 902, 'R'], ['INTERNALLY_RECONCILED', 903, policy.startsWith('REGULAR_AND') ? 'S' : 'R']]);
    expect(f.calls).toHaveLength(3);
    expect(r.attempts.every((a) => a.status === 'VERIFIED' && a.durability?.observedAt.utcMs === dispatch + 1000
      && a.observation?.timing.eof?.utcMs === dispatch + 1000)).toBe(true);
    expect(r.lock?.acknowledgment.observedAt.utcMs).toBe(dispatch + 1000);
  });

it('permits final validation after cutoff for previously qualified evidence only', async () => {
  const f = await fixture();
  f.settings.before = (record, edge) => {
    if (f.calls.length === 2 && record === 'result' && edge === 'read-back') f.at(cutoffMs + 1000);
  };
  const r = await f.run();
  expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
  expect(r.validationAt?.utcMs).toBe(cutoffMs + 1000);
  expect(r.attempts[1]?.observation?.timing.eof?.utcMs).toBe(dispatch + 1000);
  expect(r.attempts[1]?.durability?.observedAt.utcMs).toBe(dispatch + 1000);
  expect(r.attempts[1]?.verifiedReadAt?.utcMs).toBe(cutoffMs + 1000);
  expect(f.calls).toHaveLength(2);
});

it.each(['missing', 'disabled', 'digest', 'not trusted', 'real permit', 'real plan', 'policy C', 'invalid target', 'invalid coverage'])(
  'rejects %s at the gate with no acquisition or mutation', async (problem) => {
    const f = await fixture();
    let plan: unknown = f.plan;
    let permit: unknown = f.permit;
    let trusted = f.trusted;
    switch (problem) {
      case 'missing': permit = undefined; break;
      case 'disabled': permit = { ...f.permit, enabled: false }; break;
      case 'digest': permit = { ...f.permit, planDigest: 'a'.repeat(64) }; break;
      case 'not trusted': trusted = { ...f.trusted, permits: [] }; break;
      case 'real permit': permit = { ...f.permit, designation: 'GENUINE_PROSPECTIVE' }; break;
      case 'real plan': plan = { ...f.plan, designation: 'GENUINE_PROSPECTIVE' }; break;
      case 'policy C': plan = { ...f.plan, policy: 'UNRESTRICTED_PROVIDER_RETURNED_EXPERIMENT' }; break;
      case 'invalid target': plan = { ...f.plan, target: { ...target, awayTeamId: target.homeTeamId } }; break;
      case 'invalid coverage': plan = { ...f.plan, coverage: { ...f.plan.coverage, endDate: '2040-06-01' } }; break;
    }
    const r = await runMLBProspectiveAcquisitionPilot({ plan, permit }, trusted);
    expect(r.status).toBe('DISABLED');
    expect(f.calls).toEqual([]);
    expect(await readdir(f.plan.captureRoot)).toEqual([]);
  });

it.each([
  ['early', -100, 100], ['late', 5001, 0], ['early uncertainty', 50, 100], ['late uncertainty', 4950, 100],
])('rejects %s initial dispatch without a claim or request', async (_label, offset, uncertainty) => {
  const f = await fixture();
  Object.assign(f.clock, { utcMs: dispatch + offset, uncertaintyMs: uncertainty });
  expect((await f.run()).status).toBe('DISPATCH_WINDOW_REJECTED');
  expect(f.calls).toEqual([]);
  expect(await readdir(f.plan.captureRoot)).toEqual([]);
});

it('pre-arms a claimed run using only injected waiting and admits the full dispatch interval', async () => {
  const f = await fixture();
  f.clock.utcMs = dispatch - 2000;
  const waitUntilDispatch = vi.fn(async (t: number) => { expect(f.calls).toEqual([]); f.at(t + 100); });
  const r = await runMLBProspectiveAcquisitionPilot({ plan: f.plan, permit: f.permit },
    { ...f.trusted, clock: { ...f.trusted.clock, waitUntilDispatch } });
  expect(waitUntilDispatch.mock.calls).toEqual([[dispatch, undefined]]);
  expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
  expect(r.attempts[0]?.initiation?.utcMs).toBe(dispatch + 100);
});

it('rejects an unknown clock context without mutation', async () => {
  const f = await fixture();
  const r = await runMLBProspectiveAcquisitionPilot({ plan: f.plan, permit: f.permit },
    { ...f.trusted, clock: { ...f.trusted.clock, context: 'UNKNOWN' } as unknown as typeof f.trusted.clock });
  expect(r.reason).toBe('UNKNOWN_SYNTHETIC_CLOCK_CONTEXT');
  expect(f.calls).toEqual([]);
  expect(await readdir(f.plan.captureRoot)).toEqual([]);
});

it.each(['uncertainty', 'malformed', 'UTC rollback', 'monotonic rollback', 'disagreement'])('rejects %s clock', async (problem) => {
  const f = await fixture();
  if (problem === 'uncertainty') f.clock.uncertaintyMs = 1001;
  else if (problem === 'malformed') f.clock.utcMs = NaN;
  else f.settings.before = (record, edge) => {
    if (record === 'intent' && edge === 'directory-fsync') {
      if (problem === 'UTC rollback') f.clock.utcMs--;
      if (problem === 'monotonic rollback') f.clock.monotonicMs--;
      if (problem === 'disagreement') f.clock.utcMs += 201;
    }
  };
  expect((await f.run()).status).toBe('INTEGRITY_FAILURE');
  expect(f.calls).toEqual([]);
});

it.each([['schedule', 'EOF'], ['schedule', 'ACK'], ['outcome', 'EOF'], ['outcome', 'ACK'], ['outcome', 'uncertain EOF']])(
  'never qualifies %s %s at the cutoff boundary', async (kind, event) => {
    const f = await fixture();
    const schedule = kind === 'schedule';
    const advance = () => f.at(event === 'uncertain EOF' ? cutoffMs - 100 : cutoffMs);
    if (event === 'ACK') f.settings.before = (record, edge) => {
      if (record === 'result' && edge === 'directory-fsync' && f.calls.length === (schedule ? 1 : 2)) advance();
    };
    else f.settings.respond = async (url) => {
      if (url.includes('/schedule?') !== schedule) return f.response(url, f.bodyFor(url));
      let sent = false;
      return responseStream(url, new ReadableStream<Uint8Array>({ pull(c) {
        if (sent) { advance(); c.close(); } else { sent = true; c.enqueue(new TextEncoder().encode(JSON.stringify(f.bodyFor(url)))); }
      } }, { highWaterMark: 0 }));
    };
    if (event !== 'uncertain EOF') f.clock.uncertaintyMs = 0;
    const r = await f.run();
    expect(r.status, r.reason ?? '').toBe('LATE_ACQUISITION');
    expect(f.calls).toHaveLength(schedule ? 1 : 2);
    expect(r.attempts.at(-1)).toMatchObject({ status: 'LATE', reason: event === 'ACK' ? 'RECEIPT_ACK_AT_OR_AFTER_CUTOFF' : 'BODY_EOF_AT_OR_AFTER_CUTOFF' });
    expect(r.attempts.at(-1)?.receipt === null).toBe(event !== 'ACK');
    expect(r.completeness).toBe('NOT_ESTABLISHED');
  });

it.each(['intent', 'lock late'] as const)('does not issue an outcome after a late %s acknowledgment', async (edge) => {
  const f = await fixture();
  let planSync = 0;
  f.clock.uncertaintyMs = 0;
  f.settings.before = (record, boundary) => {
    if (boundary !== 'directory-fsync') return;
    if ((record === 'intent' && edge === 'intent' && f.calls.length === 1) ||
        (record === 'plan-lock' && ++planSync === 2 && edge === 'lock late')) f.at(cutoffMs);
  };
  const r = await f.run();
  expect(r.status).toBe('LATE_ACQUISITION');
  expect(f.calls).toHaveLength(1);
  expect(r.attempts[1]?.status).toBe('NOT_ATTEMPTED');
});

it.each(['lock missing', 'lock corrupted', 'plan missing', 'plan altered', 'plan fsync', 'alter after outcome intent'])(
  'publishes no outcome request when the durable gate fails: %s', async (problem) => {
    const f = await fixture();
    f.settings.before = (record, edge) => {
      if (problem === 'plan fsync' && record === 'plan-lock' && edge === 'file-fsync') throw new Error('disk unavailable');
      if (problem === 'alter after outcome intent' ? record !== 'intent' || edge !== 'directory-fsync' || f.calls.length !== 1
        : record !== 'plan-lock' || edge !== 'read-back') return;
      const name = readdirSync(f.plan.captureRoot).find((s) => s.endsWith(problem.startsWith('lock') ? '.population-lock.json' : '.population-plan'));
      if (!name) throw new Error('fixture did not find published file');
      const path = join(f.plan.captureRoot, name);
      if (problem.endsWith('missing')) unlinkSync(path); else writeFileSync(path, '{}\n');
    };
    const r = await f.run();
    expect(r.status).toBe('INTEGRITY_FAILURE');
    expect(r.attempts[1]?.dispatched).toBe(false);
    expect(f.calls).toHaveLength(1);
  });

it.each(['spring requires outcome', 'duplicate', 'malformed', 'ambiguous target', 'target start changed', 'target TBD', 'invalid container'])(
  'blocks schedule planning for %s and accounts for raw slots', async (problem) => {
    const f = await fixture();
    if (problem === 'spring requires outcome') f.rows.push(slot({ ...prior, gamePk: 903, gameType: 'S' }, true));
    if (problem === 'duplicate') f.rows.push(slot(prior, true));
    if (problem === 'malformed') f.rows.push({ gamePk: 903 });
    if (problem === 'ambiguous target') f.targetRows.push(slot(target, false));
    if (problem === 'target start changed') f.targetRows[0] = slot({ ...target, scheduledStartAt: '2040-06-02T22:00:00.000Z' }, false);
    if (problem === 'target TBD') f.targetRows[0] = { ...slot(target, false), status: { ...fixtureStatus(false), startTimeTBD: true } };
    if (problem === 'invalid container') f.settings.respond = async (url) => f.response(url, { dates: [null] });
    const r = await f.run();
    expect(r.status).toBe('CONFLICTING_EVIDENCE');
    expect(f.calls).toHaveLength(1);
    expect(r.population?.slots).toHaveLength(problem === 'invalid container' ? 1 : f.rows.length + f.targetRows.length);
    expect(r.population?.slots.some((s) => s.disposition === 'UNRESOLVED')).toBe(true);
    const expected = { 'spring requires outcome': 'POPULATION_VALIDATOR_CONFLICT', duplicate: 'RELEVANT_DUPLICATE',
      malformed: 'MALFORMED_OR_OUT_OF_SCOPE_SLOT', 'ambiguous target': 'MISSING_OR_AMBIGUOUS_TARGET',
      'target start changed': 'DECLARED_TARGET_CONFLICT', 'target TBD': 'MALFORMED_OR_OUT_OF_SCOPE_SLOT',
      'invalid container': 'MALFORMED_OR_OUT_OF_SCOPE_SLOT' };
    expect(r.reason).toContain(expected[problem as keyof typeof expected]);
    expect(r.lock).toBeNull();
  });

it.each(['target', 'shared'])('fails closed if validator planning calls for %s membership contrary to the schedule', async (mode) => {
  const f = await fixture();
  const real = operational.validateMLBOperationalTeamGameCollectionV1;
  vi.spyOn(operational, 'validateMLBOperationalTeamGameCollectionV1').mockImplementation((input: unknown) => {
    const r = real(input);
    return { ...r, missingRequiredOutcomeGameIds: r.target.intendedTeamId === 801
      ? mode === 'target' ? [902, 901] : [] : r.missingRequiredOutcomeGameIds };
  });
  const r = await f.run();
  expect(r.status).toBe('CONFLICTING_EVIDENCE');
  expect(r.reason).toContain(mode === 'target' ? 'TARGET_IN_REQUIRED_SET' : 'VALIDATOR_MEMBERSHIP_MISMATCH');
  expect(f.calls).toHaveLength(1);
});

it('fails the entire over-budget plan rather than selecting the first N games', async () => {
  const f = await fixture();
  for (let i = 0; i < 24; i++) f.rows.push(slot({ ...prior, gamePk: 910 + i }, true));
  const r = await f.run();
  expect(r.status).toBe('BUDGET_EXHAUSTED');
  expect(r.population?.physicalCount).toBe(25);
  expect(r.attempts.slice(1).every((a) => a.status === 'NOT_ATTEMPTED')).toBe(true);
  expect(f.calls).toHaveLength(1);
});

it.each(['gamePk', 'ordered sides', 'season missing', 'season conflict', 'type missing', 'type conflict', 'alternate type conflict', 'score side conflict',
  'Completed Early', 'last play incomplete', 'completion equality', 'completion after observation', 'missing scores'])(
  'refuses independent outcome defect: %s', async (problem) => {
    const f = await fixture();
    f.settings.body = () => {
      const b = outcome();
      switch (problem) {
        case 'gamePk': b.gameData.game.pk++; break;
        case 'ordered sides': b.gameData.teams = { home: { id: 802 }, away: { id: 801 } }; break;
        case 'season missing': return { ...b, gameData: { ...b.gameData, game: { pk: 902, type: 'R' } } };
        case 'season conflict': b.gameData.game.season = '2041'; break;
        case 'type missing': return { ...b, gameData: { ...b.gameData, game: { pk: 902, season: '2040' } } };
        case 'type conflict': b.gameData.game.type = 'S'; break;
        case 'alternate type conflict': return { ...b, gameData: { ...b.gameData, gameType: 'S' } };
        case 'score side conflict': return { ...b, liveData: { ...b.liveData, linescore: { ...b.liveData.linescore,
          teams: { ...b.liveData.linescore.teams, home: { runs: 3, team: { id: 802 } } } } } };
        case 'Completed Early': b.gameData.status.detailedState = 'Completed Early'; break;
        case 'last play incomplete': b.liveData.plays.allPlays.push({ about: { isComplete: false, endTime: cutoff } }); break;
        case 'completion equality': b.liveData.plays.allPlays = [{ about: { isComplete: true, endTime: cutoff } }]; break;
        case 'completion after observation': b.liveData.plays.allPlays = [{ about: { isComplete: true, endTime: '2040-06-02T14:55:00.000Z' } }]; break;
        case 'missing scores': return { ...b, liveData: { ...b.liveData, linescore: {} } };
      }
      return b;
    };
    const r = await f.run();
    expect(r.status).toBe(['Completed Early', 'last play incomplete', 'missing scores'].includes(problem) ? 'INCOMPLETE_EVIDENCE' : 'CONFLICTING_EVIDENCE');
    expect(r.attempts[1]?.receipt).not.toBeNull();
    expect(r.validators.map((v) => v.priorGameEvidenceRecords.length)).toEqual([0, 0]);
    expect(f.calls).toHaveLength(2);
  });

it.each([429, 503])('retains HTTP %s for audit, never retries, and preserves missing-evidence validator findings', async (status) => {
  const f = await fixture();
  splitHistory(f, false);
  f.settings.respond = async (url) => url.includes('/schedule?') ? f.response(url, f.bodyFor(url))
    : f.response(url, { message: 'synthetic error' }, status, { 'retry-after': '120' });
  const r = await f.run();
  expect(r.status).toBe('INCOMPLETE_EVIDENCE');
  expect(r.attempts[1]?.receipt?.observation).toMatchObject({ httpStatus: status, headers: { 'retry-after': '120' }, bodyState: 'eof' });
  expect(r.attempts[2]?.status).toBe('NOT_ATTEMPTED');
  expect(r.validators.map((v) => [v.reconciliationStatus, v.internallyReconciled, v.missingRequiredOutcomeGameIds]))
    .toEqual([['MISSING_REQUIRED_OBSERVATIONS', true, [902]], ['MISSING_REQUIRED_OBSERVATIONS', true, [903]]]);
  expect(f.calls).toHaveLength(2);
});

it('reports actually empty history for one team without fabricating evidence', async () => {
  const f = await fixture();
  splitHistory(f, false);
  f.rows.splice(1, 1);
  const r = await f.run();
  expect(r.reason).toBe('NO_ELIGIBLE_HISTORY_FOR_TEAM');
  expect(r.completeness).toBe('ALL_REQUIRED_ACQUISITIONS_VERIFIED');
  expect(r.validators.map((v) => v.priorGameEvidenceRecords.length)).toEqual([1, 0]);
  expect(f.calls).toHaveLength(2);
});

it.each(['partial error', 'partial timeout', 'malformed JSON', 'cancelled'])(
  'keeps a failed %s attempt unqualified without retry', async (mode) => {
    const f = await fixture();
    const controller = new AbortController();
    const monotonic = vi.spyOn(performance, 'now');
    f.settings.respond = async (url) => {
      if (url.includes('/schedule?')) return f.response(url, f.bodyFor(url));
      if (mode === 'malformed JSON') return responseStream(url, new Response('{').body);
      let sent = false;
      return responseStream(url, new ReadableStream<Uint8Array>({ pull(c) {
        if (!sent) { sent = true; c.enqueue(new Uint8Array([123])); return; }
        if (mode === 'cancelled') controller.abort();
        if (mode === 'partial timeout') monotonic.mockReturnValue(performance.now() + 60000);
        c.error(new Error('synthetic stream failure'));
      } }, { highWaterMark: 0 }));
    };
    const r = await runMLBProspectiveAcquisitionPilot({ plan: f.plan, permit: f.permit, signal: controller.signal }, f.trusted);
    expect(r.status).toBe(mode === 'cancelled' ? 'INTERRUPTED' : 'INCOMPLETE_EVIDENCE');
    expect(r.attempts[1]?.receipt?.observation).toMatchObject(mode === 'malformed JSON' ? { bodyState: 'eof' }
      : { bodyState: 'partial', byteLength: 1, classification: mode === 'cancelled' ? 'cancelled' : mode === 'partial timeout' ? 'timeout' : 'body_error' });
    expect(f.calls).toHaveLength(2);
  });

it.each(['result write', 'result read-back'] as const)('does not recreate the missing acknowledgment after %s', async (mode) => {
  const f = await fixture();
  f.settings.before = (record, edge) => {
    if (record === 'result' && edge === (mode === 'result write' ? 'file-fsync' : 'read-back')) throw new Error('synthetic interruption');
  };
  const failed = await f.run();
  expect(failed.status).toBe('INTEGRITY_FAILURE');
  expect(failed.attempts[0]?.durability).toBeNull();
  expect(failed.attempts[0]?.receipt).toBeNull();
  const names = await readdir(f.plan.captureRoot);
  expect(names.some((n) => n.endsWith('.attempt.1.result.json'))).toBe(mode === 'result read-back');
  const second = await f.run();
  expect(second).toMatchObject({ status: 'INTERRUPTED', reason: 'DUPLICATE_OR_INTERRUPTED_RUN_NO_RESUME' });
  expect((await readdir(f.plan.captureRoot)).filter((n) => !n.endsWith('.tmp'))).toEqual(names.filter((n) => !n.endsWith('.tmp')));
  expect(f.calls).toHaveLength(1);
});

it('fences concurrent duplicate deliveries and suppresses later duplicate dispatch', async () => {
  const f = await fixture();
  const results = await Promise.all([f.run(), f.run()]);
  expect(results.map((r) => r.status).sort()).toEqual(['INTERRUPTED', 'VALIDATED_EVIDENCE']);
  expect((await f.run()).status).toBe('INTERRUPTED');
  expect(f.calls).toHaveLength(2);
});

it.each(['same run', 'cross run'])('rejects an otherwise authentic observation substituted without its exact dispatch: %s', async (mode) => {
  const f = await fixture();
  const original = MLBStatsApiClient.prototype.openEvidenceResponse;
  const request = { kind: 'schedule', ...f.plan.coverage } as const;
  const old = await original.call(new MLBStatsApiClient(), request, { clock: f.trusted.clock.observe, timeoutMs: 2000,
    transport: async (url) => f.response(url, f.bodyFor(url)) });
  expect(old.classification).toBe('complete');
  if (mode === 'same run') {
    vi.spyOn(MLBStatsApiClient.prototype, 'openEvidenceResponse').mockImplementation(function (req, options) {
      return req.kind === 'schedule' ? original.call(new MLBStatsApiClient(), req, options) : Promise.resolve(old);
    });
  } else vi.spyOn(MLBStatsApiClient.prototype, 'openEvidenceResponse').mockResolvedValue(old);
  const r = await f.run();
  expect(r).toMatchObject({ status: 'INTEGRITY_FAILURE', reason: 'OBSERVATION_NOT_BOUND_TO_DISPATCH' });
  expect(r.attempts.at(-1)?.receipt).toBeNull();
  expect(f.calls).toHaveLength(mode === 'same run' ? 1 : 0);
});

it('rejects a previously consumed same-URL observation even after another real synthetic callback', async () => {
  const a = await fixture();
  const b = await fixture();
  const original = MLBStatsApiClient.prototype.openEvidenceResponse;
  let saved: Awaited<ReturnType<typeof original>> | undefined;
  vi.spyOn(MLBStatsApiClient.prototype, 'openEvidenceResponse').mockImplementation(async function (req, options) {
    const fresh = await original.call(new MLBStatsApiClient(), req, options);
    if (req.kind !== 'schedule') return fresh;
    if (saved) return saved;
    saved = fresh;
    return fresh;
  });
  expect((await a.run()).status).toBe('VALIDATED_EVIDENCE');
  const r = await b.run();
  expect(r).toMatchObject({ status: 'INTEGRITY_FAILURE', reason: 'TRANSPORT_OBSERVATION_ALREADY_CONSUMED' });
  expect(r.attempts[0]?.receipt).toBeNull();
  expect(b.calls).toHaveLength(1);
});

it('does not dispatch after the intent read-back consumes the available scientific budget', async () => {
  const f = await fixture();
  f.settings.before = (record, edge) => {
    if (record === 'intent' && edge === 'directory-fsync' && f.calls.length === 1) f.at(dispatch + 30000);
  };
  const r = await f.run();
  expect(r).toMatchObject({ status: 'BUDGET_EXHAUSTED', reason: 'INTENT_ACK_AT_OR_AFTER_STAGE_DEADLINE' });
  expect(f.calls).toHaveLength(1);
});

type Fixture = Awaited<ReturnType<typeof fixture>>;
type PilotResult = Awaited<ReturnType<Fixture['run']>>;
const scheduleUrl = 'https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=2040-06-01&endDate=2040-06-02';
const firstFeedUrl = 'https://statsapi.mlb.com/api/v1.1/game/902/feed/live';

function rawResponse(f: Fixture, url: string, bytes: Buffer) {
  f.settings.respond = async (requested) => requested === url
    ? responseStream(requested, new Response(new Uint8Array(bytes)).body)
    : f.response(requested, f.bodyFor(requested));
}

async function expectRetained(f: Fixture, r: PilotResult, attemptNumber: number, bytes: Buffer) {
  const path = join(f.plan.captureRoot, `${r.run?.runId}.attempt.${attemptNumber}`);
  expect(await readFile(`${path}.body`)).toEqual(bytes);
  const receipt = await readFile(`${path}.receipt.json`);
  const attempt = r.attempts[attemptNumber - 1];
  expect(attempt?.receipt).toMatchObject({ observation: { byteLength: bytes.length,
    bodySha256: createHash('sha256').update(bytes).digest('hex') } });
  expect(JSON.parse(receipt.toString('utf8'))).toEqual(attempt?.receipt);
  expect(attempt?.receiptSha256).toBe(createHash('sha256').update(receipt).digest('hex'));
}

const duplicateReason = 'DUPLICATE_RETAINED_JSON_KEY';
it.each([
  ['gamePk', '"gamePk":902', '"gamePk":999,"gamePk":902'],
  ['season', '"season":"2040"', '"season":"2041","season":"2040"'],
  ['escaped-equivalent home identity', '"id":801', String.raw`"i\u0064":999,"id":801`],
  ['game type', '"type":"R"', '"type":"S","type":"R"'],
  ['status', '"status":', '"status":{"abstractGameState":"Live","codedGameState":"I","detailedState":"In Progress"},"status":'],
  ['equal-valued gamePk', '"gamePk":902', '"gamePk":902,"gamePk":902'],
  ['nested identity', '"id":801', '"id":999,"id":801'],
  ['object in an array', '"isComplete":true', '"isComplete":false,"isComplete":true'],
])('rejects ambiguous retained feed: %s', async (_label, from, to) => {
  const f = await fixture();
  splitHistory(f, false);
  const original = JSON.stringify(f.bodyFor(firstFeedUrl));
  expect(original).toContain(from);
  const bytes = Buffer.from(original.replace(from, to));
  rawResponse(f, firstFeedUrl, bytes);
  const r = await f.run();
  expect(r.status, `calls=${f.calls.length}; reason=${r.reason}`).toBe('INCOMPLETE_EVIDENCE');
  expect(r.reason).toBe(duplicateReason);
  expect(f.calls).toEqual([scheduleUrl, firstFeedUrl]);
  expect(r.population?.required.map((g) => g.gamePk)).toEqual([902, 903]);
  expect(r.attempts[1]).toMatchObject({ status: 'FAILED', dispatched: true, reason: duplicateReason });
  expect(r.attempts[2]).toMatchObject({ status: 'NOT_ATTEMPTED', dispatched: false, receipt: null, intent: null });
  expect(r.validators.map((v) => v.missingRequiredOutcomeGameIds)).toEqual([[902], [903]]);
  expect(r.completeness).toBe('NOT_ESTABLISHED');
  await expectRetained(f, r, 2, bytes);
});

it.each(['dates', 'games'])('rejects duplicate schedule %s before raw-slot traversal', async (key) => {
  const f = await fixture();
  const bytes = Buffer.from(JSON.stringify(f.bodyFor(scheduleUrl)).replace(`"${key}":`, `"${key}":[null],"${key}":`));
  const validator = vi.spyOn(operational, 'validateMLBOperationalTeamGameCollectionV1');
  rawResponse(f, scheduleUrl, bytes);
  const r = await f.run();
  expect(r.status, `calls=${f.calls.length}; reason=${r.reason}`).toBe('INCOMPLETE_EVIDENCE');
  expect(r).toMatchObject({ reason: duplicateReason, population: null, lock: null, completeness: 'NOT_ESTABLISHED' });
  expect(r.attempts).toHaveLength(1);
  expect(r.attempts[0]).toMatchObject({ status: 'FAILED', dispatched: true, reason: duplicateReason });
  expect(validator).not.toHaveBeenCalled();
  expect(f.calls).toEqual([scheduleUrl]);
  await expectRetained(f, r, 1, bytes);
});

it.each([
  ['malformed syntax', Buffer.from('{"dates":[],}')],
  ['invalid UTF-8 in otherwise valid JSON', Buffer.concat([Buffer.from('{"dates":[],"extra":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')])],
])('rejects retained schedule %s without rewriting bytes', async (_label, bytes) => {
  const f = await fixture();
  rawResponse(f, scheduleUrl, bytes);
  const r = await f.run();
  expect(r).toMatchObject({ status: 'INCOMPLETE_EVIDENCE', reason: 'INVALID_RETAINED_JSON', population: null, lock: null });
  expect(f.calls).toEqual([scheduleUrl]);
  await expectRetained(f, r, 1, bytes);
});

it('accepts separate object keys, escaped quotes and backslashes, key-like string text and an escaped Unicode key', async () => {
  const f = await fixture();
  const json = JSON.stringify(f.bodyFor(firstFeedUrl)).replace('"id":801', String.raw`"i\u0064":801`);
  const bytes = Buffer.from(String.raw`{"note":"embedded \"id\":123 and \\ and { }", "nested":[{"a\\b":0},{"a\\b":1}],` + json.slice(1));
  rawResponse(f, firstFeedUrl, bytes);
  const r = await f.run();
  expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
  expect(f.calls).toEqual([scheduleUrl, firstFeedUrl]);
  await expectRetained(f, r, 2, bytes);
});

it.each([64, 65])('enforces the retained JSON container-depth boundary at %i', async (depth) => {
  const f = await fixture();
  const json = JSON.stringify(f.bodyFor(scheduleUrl));
  const bytes = Buffer.from('{"extra":' + '['.repeat(depth - 1) + '0' + ']'.repeat(depth - 1) + ',' + json.slice(1));
  rawResponse(f, scheduleUrl, bytes);
  const r = await f.run();
  if (depth === 64) {
    expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
    expect(f.calls).toEqual([scheduleUrl, firstFeedUrl]);
  } else {
    expect(r.status, `calls=${f.calls.length}; reason=${r.reason}`).toBe('INCOMPLETE_EVIDENCE');
    expect(r).toMatchObject({ reason: 'RETAINED_JSON_NESTING_LIMIT', population: null, lock: null });
    expect(f.calls).toEqual([scheduleUrl]);
  }
  await expectRetained(f, r, 1, bytes);
});

it.each([
  ['active detail', 'S', 'In Progress', false],
  ['inconsistent code', 'S', 'Pre-Game', false],
  ['contradictory future row', 'S', 'In Progress', true],
  ['unsupported detail', 'S', 'Not a Known State', false],
  ['missing code', undefined, 'Scheduled', false],
] as const)('blocks %s before locking an upcoming population', async (_label, codedGameState, detailedState, future) => {
  const f = await fixture();
  const row = { ...slot(future ? { ...target, gamePk: 905 } : target, false),
    status: { abstractGameState: 'Preview', codedGameState, detailedState, startTimeTBD: false } };
  if (future) f.targetRows.push(row); else f.targetRows[0] = row;
  const r = await f.run();
  expect(r.status, `calls=${f.calls.length}; reason=${r.reason}`).toBe('CONFLICTING_EVIDENCE');
  expect(r.reason).toContain(future ? 'UNRESOLVED_NO_OUTCOME_STATE' : 'DECLARED_TARGET_CONFLICT');
  expect(r.population?.slots.find((s) => s.gamePk === row.gamePk)?.disposition).toBe('UNRESOLVED');
  expect(r.lock).toBeNull();
  expect(f.calls).toEqual([scheduleUrl]);
});

it('accepts the locally documented Preview / P / Pre-Game target and valid prior finals', async () => {
  const f = await fixture();
  f.targetRows[0] = { ...slot(target, false), status: { ...fixtureStatus(false),
    codedGameState: 'P', detailedState: 'Pre-Game', startTimeTBD: false } };
  const r = await f.run();
  expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
  expect(f.calls).toEqual([scheduleUrl, firstFeedUrl]);
});

it.each(['top-level true', 'nested missing'])('requires explicit nested non-TBD status: %s', async (mode) => {
  const f = await fixture();
  f.targetRows[0] = mode === 'top-level true' ? { ...slot(target, false), startTimeTBD: true }
    : { ...slot(target, false), status: fixtureStatus(false) };
  const r = await f.run();
  expect(r.status).toBe('CONFLICTING_EVIDENCE');
  expect(r.lock).toBeNull();
  expect(f.calls).toEqual([scheduleUrl]);
});

it.each([
  { label: 'A: 45-second planning acknowledgment', ack: 46000, reason: 'PLAN_LOCK_ACK' },
  { label: 'B: verified read-back at dispatch +101000', read: 101000, reason: 'PLAN_VERIFIED_READ' },
  { label: 'C: acknowledgment equality', ack: 31000, reason: 'PLAN_LOCK_ACK' },
  { label: 'D: verified read-back equality', read: 31000, reason: 'PLAN_VERIFIED_READ' },
  { label: 'E: read-back uncertainty reaches conservative deadline', uncertainty: 100, read: 30800, reason: 'PLAN_VERIFIED_READ' },
  { label: 'G: fixed deadline binds before elapsed deadline', entry: 80000, read: 100000, reason: 'PLAN_VERIFIED_READ' },
  { label: 'H: elapsed deadline binds before fixed deadline', read: 31001, reason: 'PLAN_VERIFIED_READ' },
])('rejects planning budget overrun $label with retained audit lock', async ({ ack, read, entry, uncertainty, reason }) => {
  const f = await fixture();
  splitHistory(f, false);
  f.clock.uncertaintyMs = uncertainty ?? 0;
  let planSyncs = 0;
  f.settings.before = (record, edge) => {
    if (record === 'result' && edge === 'read-back' && f.calls.length === 1 && entry !== undefined) f.at(dispatch + entry);
    if (record !== 'plan-lock') return;
    if (edge === 'directory-fsync' && ++planSyncs === 2 && ack !== undefined) f.at(dispatch + ack);
    if (edge === 'read-back' && read !== undefined) f.at(dispatch + read);
  };
  const r = await f.run();
  expect(r.status, `calls=${f.calls.length}; reason=${r.reason}`).toBe('BUDGET_EXHAUSTED');
  expect(r.reason).toBe(`${reason}_AT_OR_AFTER_STAGE_DEADLINE`);
  expect(f.calls).toEqual([scheduleUrl]);
  expect(planSyncs).toBe(2);
  expect(r.lock?.acknowledgment.observedAt).toEqual({ utcMs: dispatch + (ack ?? entry ?? 1000),
    monotonicMs: ack ?? entry ?? 1000, uncertaintyMs: uncertainty ?? 0 });
  expect(r.lock?.verifiedReadAt.utcMs).toBe(dispatch + (read ?? ack ?? 1000));
  expect(r.lifecycle).not.toContain('ACQUIRING_OUTCOMES');
  expect(r.completeness).toBe('NOT_ESTABLISHED');
  expect(r.attempts.map((a) => [a.status, a.dispatched])).toEqual([['VERIFIED', true], ['NOT_ATTEMPTED', false], ['NOT_ATTEMPTED', false]]);
  for (const a of r.attempts.slice(1)) expect(a).toMatchObject({ intent: null, initiation: null, receipt: null,
    durability: null, reason: 'STOPPED_BEFORE_ATTEMPT:BUDGET_EXHAUSTED' });
  const planBytes = await readFile(join(f.plan.captureRoot, `${r.run?.runId}.population-plan`));
  expect(planBytes.toString()).toBe(`${JSON.stringify(r.population)}\n`);
  const lockBytes = await readFile(join(f.plan.captureRoot, `${r.run?.runId}.population-lock.json`));
  expect(createHash('sha256').update(lockBytes).digest('hex')).toBe(r.lock?.acknowledgment.recordSha256);
});

it('F: admits strictly timely planning, then applies a distinct outcome-stage gate', async () => {
  const f = await fixture();
  let reads = 0;
  f.settings.before = (record, edge) => {
    if (record === 'plan-lock' && edge === 'read-back') f.at(dispatch + (++reads === 1 ? 30799 : 32000));
  };
  const r = await f.run();
  expect(r.status, r.reason ?? '').toBe('VALIDATED_EVIDENCE');
  expect(r.lock?.verifiedReadAt.utcMs).toBe(dispatch + 30799);
  expect(r.attempts[1]?.initiation?.utcMs).toBe(dispatch + 32000);
  expect(reads).toBe(2);
  expect(f.calls).toEqual([scheduleUrl, firstFeedUrl]);
});

it('I: does not start publication when population planning has expired', async () => {
  const f = await fixture();
  f.clock.uncertaintyMs = 0;
  const boundaries: string[] = [];
  f.settings.before = (record, edge) => { if (record === 'plan-lock') boundaries.push(edge); };
  const real = operational.validateMLBOperationalTeamGameCollectionV1;
  vi.spyOn(operational, 'validateMLBOperationalTeamGameCollectionV1').mockImplementation((input: unknown) => {
    const result = real(input);
    f.at(dispatch + 31000);
    return result;
  });
  const r = await f.run();
  expect(r.status, `calls=${f.calls.length}; reason=${r.reason}`).toBe('BUDGET_EXHAUSTED');
  expect(r).toMatchObject({ reason: 'PLAN_PUBLICATION_AT_OR_AFTER_STAGE_DEADLINE', lock: null, completeness: 'NOT_ESTABLISHED' });
  expect(f.calls).toEqual([scheduleUrl]);
  expect(boundaries).toEqual([]);
  expect(r.attempts).toHaveLength(2);
  expect(r.attempts[1]).toMatchObject({ status: 'NOT_ATTEMPTED', dispatched: false, intent: null,
    initiation: null, receipt: null, durability: null, reason: 'STOPPED_BEFORE_ATTEMPT:BUDGET_EXHAUSTED' });
  expect((await readdir(f.plan.captureRoot)).filter((n) => n.includes('.population-'))).toEqual([]);
});
