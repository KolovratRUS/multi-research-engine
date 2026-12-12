import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as contract from '../../../src/prediction/mlb/mlb-genuine-acquisition-clock-contract';

const dispatch = 1_800_000_000_000_000;
const cutoff = dispatch + 900_000_000;
const target = dispatch + 22_500_000_000;
const roles = [
  'INITIAL_SEND', 'REQUEST_SEND', 'DECODED_EOF', 'ORIGINAL_DURABILITY_ACK', 'POPULATION_LOCK_ACK',
  'INTENT_ACK', 'DEPENDENCY_READ_BACK', 'FINAL_TRANSCRIPT_ANCHOR_ACK', 'ORIGINAL_WITNESSED_HANDOFF',
] as const;
const context = {
  mode: 'OFFLINE_FIXTURE', sessionId: 'fixture', targetStartUs: target,
  stages: [{ stageId: 'capture', deadlineUtcUs: cutoff + 100_000, budgetUs: 900_000_000, roles }],
};

type EventRole = typeof roles[number];
function clock(delta: number, monoUs = 40_000_000 + delta) {
  return {
    wallUnixUs: dispatch + delta, monoBeforeUs: monoUs, monoAfterUs: monoUs,
    bootId: 'boot', suspension: 'NONE', discontinuity: 'NONE',
    reference: {
      referenceId: 'reference', healthEpoch: 'epoch', bootId: 'boot', sync: 'SYNCHRONIZED', observedMonoUs: monoUs,
      utcMinusWallUs: 0, offsetUncertaintyUs: 0, referenceErrorUs: 0, transferAsymmetryUs: 0, holdoverDriftUs: 0,
    },
    localSampleUs: 0, localResolutionUs: 0,
  };
}
function sample(observation: unknown) { return { kind: 'CLOCK_SAMPLE', observation }; }
function enter(observation: unknown = clock(0)) { return { kind: 'STAGE_ENTRY', stageId: 'capture', observation }; }
function event(role: EventRole, observation: unknown, eventId = 'event') {
  return { kind: 'EVENT', role, stageId: 'capture', eventId, observation };
}
function audit(originalEventId: string) { return { kind: 'DETERMINISTIC_AUDIT', originalEventId }; }
const initial = event('INITIAL_SEND', clock(0), 'initial');
function replay(history: readonly unknown[], ctx: unknown = context) { return contract.evaluateOfflineAcquisitionClock(ctx, history); }
function last(history: readonly unknown[], ctx: unknown = context) { return replay(history, ctx).decisions.at(-1); }
const expectDecision = (decision: unknown, outcome: string, reason: string) =>
  expect(decision).toMatchObject({ outcome, reason });

function initialAt(delta: number, radiusUs = 0) {
  return last([enter(clock(-2_000_000)), event('INITIAL_SEND', { ...clock(delta), localSampleUs: radiusUs })]);
}

describe('offline clock boundary', () => {
  it('defaults disabled without reading history', () => {
    expect(contract.evaluateOfflineAcquisitionClock(undefined, null)).toMatchObject({
      mode: 'OFFLINE_ONLY', status: 'DISABLED', reason: 'OFFLINE_CONTEXT_REQUIRED', productionActivation: false,
      genuineAcquisitionAuthority: false, decisions: [],
    });
  });

  it.each([null, true, { ...context, mode: 'LIVE' }, { ...context, activation: true }, { ...context, maxAgeUs: 99 }])(
    'rejects missing, unsupported, or overridden context: %j', (ctx) => {
      expect(replay([], ctx)).toMatchObject({ status: 'REJECTED', reason: 'INVALID_OFFLINE_CONTEXT' });
    },
  );

  it('returns no permit or mutable state and has only the offline evaluator export', () => {
    const entry = Object.freeze(enter());
    const report = replay(Object.freeze([entry, initial]));
    expect(Object.keys(contract)).toEqual(['evaluateOfflineAcquisitionClock']);
    expect(report).toMatchObject({ status: 'EVALUATED', mode: 'OFFLINE_ONLY', genuineAcquisitionAuthority: false, productionActivation: false });
    expect(last([entry, initial])).toMatchObject({ outcome: 'OFFLINE_TIMING_ELIGIBLE' });
    expect(Object.keys(report).join(' ')).not.toMatch(/permit|token/i);
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.decisions)).toBe(true);
    expect(Object.isFrozen(report.decisions.at(-1))).toBe(true);
    expect(Object.isFrozen(report.decisions.at(-1)?.clock?.utcUs)).toBe(true);
  });

  it('keeps platform APIs, dependencies, and top-level execution out of the source', () => {
    const file = new URL('../../../src/prediction/mlb/mlb-genuine-acquisition-clock-contract.ts', import.meta.url);
    const source = ts.createSourceFile(file.pathname, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const forbidden = new Set(['Date', 'performance', 'process', 'fetch', 'require', 'setTimeout', 'setInterval',
      'globalThis', 'XMLHttpRequest', 'WebSocket', 'console', 'crypto', 'Deno', 'Bun']);
    function visit(node: ts.Node) {
      expect(node.kind).not.toBe(ts.SyntaxKind.ImportKeyword);
      if (ts.isIdentifier(node)) expect(forbidden.has(node.text), node.text).toBe(false);
      ts.forEachChild(node, visit);
    }
    for (const statement of source.statements) {
      if (ts.isVariableStatement(statement)) {
        expect(statement.declarationList.flags & ts.NodeFlags.Const).toBeTruthy();
        for (const { initializer } of statement.declarationList.declarations) {
          expect(initializer && (ts.isNumericLiteral(initializer) || (ts.isAsExpression(initializer)
            && ts.isArrayLiteralExpression(initializer.expression) && initializer.expression.elements.every(ts.isStringLiteral)))).toBe(true);
        }
      } else {
        expect(ts.isFunctionDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)).toBe(true);
      }
    }
    visit(source);
  });

  it('rejects sparse and accessor-backed histories without invoking getters', () => {
    const getter = () => { throw new Error('getter must not run'); };
    const entries = [sample(clock(0))];
    Object.defineProperty(entries, '0', { get: getter });
    for (const history of [entries, Array(1), { 0: initial, length: 1 }]) {
      expect(replay(history as readonly unknown[])).toMatchObject({ status: 'REJECTED', reason: 'INVALID_HISTORY' });
    }
    const observation = Object.defineProperty(clock(0), 'wallUnixUs', { get: getter });
    expectDecision(last([sample(observation)]), 'CLOCK_FAULT', 'INVALID_OBSERVATION');
  });
});

describe('runtime schema and UTC reference', () => {
  it.each([
    ['missing reference', { ...clock(0), reference: undefined }, 'INVALID_REFERENCE'],
    ['wrong wall type', { ...clock(0), wallUnixUs: String(dispatch) }, 'INVALID_OBSERVATION'],
    ['boolean uncertainty', { ...clock(0), localSampleUs: false }, 'INVALID_OBSERVATION'],
    ['NaN', { ...clock(0), wallUnixUs: NaN }, 'INVALID_OBSERVATION'],
    ['Infinity', { ...clock(0), monoBeforeUs: Infinity }, 'INVALID_OBSERVATION'],
    ['unsafe wall', { ...clock(0), wallUnixUs: Number.MAX_SAFE_INTEGER + 1 }, 'INVALID_OBSERVATION'],
    ['invalid wall', { ...clock(0), wallUnixUs: -1 }, 'INVALID_OBSERVATION'],
    ['fractional mono', { ...clock(0), monoBeforeUs: 1.5 }, 'INVALID_OBSERVATION'],
    ['negative mono', { ...clock(0), monoBeforeUs: -1 }, 'INVALID_OBSERVATION'],
    ['reversed bracket', { ...clock(0), monoAfterUs: 39_999_999 }, 'INVALID_MONOTONIC_BRACKET'],
    ['unsupported health', { ...clock(0), discontinuity: 'PROBABLY_FINE' }, 'INVALID_OBSERVATION'],
    ['unknown suspend', { ...clock(0), suspension: 'UNKNOWN' }, 'SUSPENSION_NOT_CLEAR'],
    ['caller total', { ...clock(0), uncertaintyUs: 0 }, 'INVALID_OBSERVATION'],
  ])('fails closed: %s', (_name, observation, reason) => {
    expectDecision(last([sample(observation)]), 'CLOCK_FAULT', reason);
  });

  it.each([
    ['missing component', { transferAsymmetryUs: undefined }, 'INVALID_REFERENCE'],
    ['unbounded component', { offsetUncertaintyUs: Infinity }, 'INVALID_REFERENCE'],
    ['negative component', { referenceErrorUs: -1 }, 'INVALID_REFERENCE'],
    ['future age', { observedMonoUs: 40_000_001 }, 'REFERENCE_FROM_FUTURE'],
    ['negative observation', { observedMonoUs: -1 }, 'INVALID_REFERENCE'],
    ['stale age', { observedMonoUs: 9_999_999 }, 'REFERENCE_STALE'],
    ['insufficient holdover', { observedMonoUs: 39_999_999 }, 'HOLDOVER_ALLOWANCE_TOO_SMALL'],
    ['unsynchronized', { sync: 'UNSYNCHRONIZED' }, 'REFERENCE_NOT_SYNCHRONIZED'],
    ['unknown sync', { sync: 'UNKNOWN' }, 'REFERENCE_NOT_SYNCHRONIZED'],
    ['unsupported sync', { sync: 'ASSUME_OK' }, 'INVALID_REFERENCE'],
    ['reference from different boot', { bootId: 'other' }, 'REFERENCE_BOOT_MISMATCH'],
  ])('rejects reference: %s', (_name, update, reason) => {
    const t = clock(0);
    expectDecision(last([sample({ ...t, reference: { ...t.reference, ...update } })]), 'CLOCK_FAULT', reason);
  });

  it('does not use constant-offset, internally consistent elapsed clocks as UTC assurance', () => {
    const absent = (n: number) => ({ ...clock(n), wallUnixUs: dispatch + n + 60_000_000, reference: undefined });
    const decisions = replay([sample(absent(0)), sample(absent(10_000))]).decisions;
    expectDecision(decisions[0], 'CLOCK_FAULT', 'INVALID_REFERENCE');
    expectDecision(decisions[1], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
  });

  it.each([1_000_000, 1_000_001])('applies the exact 1000 ms uncertainty cap: %i us', (localSampleUs) => {
    const decision = last([sample({ ...clock(0), localSampleUs })]);
    if (localSampleUs === 1_000_000) {
      expectDecision(decision, 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
      expect(decision?.clock?.utcUs).toEqual({ earliest: dispatch - 1_000_000, latest: dispatch + 1_000_000 });
    } else expectDecision(decision, 'CLOCK_FAULT', 'UTC_UNCERTAINTY_EXCEEDED');
    expect(decision?.clock?.totalUncertaintyUs).toBe(localSampleUs);
  });

  it.each([250, -250])('composes bounds and reports outward-rounded milliseconds, offset %i us', (utcMinusWallUs) => {
    const t = clock(1_000);
    const decision = last([sample({ ...t, monoAfterUs: t.monoAfterUs + 100, localSampleUs: 20, localResolutionUs: 11,
      reference: { ...t.reference, utcMinusWallUs, offsetUncertaintyUs: 30, referenceErrorUs: 40,
        transferAsymmetryUs: 50, holdoverDriftUs: 1 } })]);
    expectDecision(decision, 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expect(decision?.clock).toMatchObject({ referenceAgeUs: { earliest: 0, latest: 100 }, minimumHoldoverUs: 1, totalUncertaintyUs: 252,
      utcUs: utcMinusWallUs > 0 ? { earliest: dispatch + 998, latest: dispatch + 1502 } : { earliest: dispatch + 498, latest: dispatch + 1002 },
      utcOutwardMs: { earliest: 1_800_000_000_000, latest: 1_800_000_000_002 },
    });
  });

  it('uses maximum possible reference age and accepts exactly the fixed fixture freshness bound', () => {
    const t = clock(0);
    const observation = { ...t, reference: { ...t.reference, observedMonoUs: 10_000_000, holdoverDriftUs: 3000 } };
    expectDecision(last([sample(observation)]), 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(last([sample({ ...observation, monoAfterUs: t.monoAfterUs + 1 })]), 'CLOCK_FAULT', 'REFERENCE_STALE');
  });

  it('rejects a corrected interval outside the supported Unix range', () => {
    const t = clock(0);
    expectDecision(last([sample({ ...t, wallUnixUs: 0, reference: { ...t.reference, utcMinusWallUs: -1 } })]),
      'CLOCK_FAULT', 'UTC_INTERVAL_OUT_OF_RANGE');
  });
});

describe('dispatch window', () => {
  it.each([
    [2_500_000, 900_000, 'OFFLINE_TIMING_ELIGIBLE', 'EVENT_TIMING_ELIGIBLE'],
    [1_000_000, 1_000_000, 'OFFLINE_TIMING_ELIGIBLE', 'EVENT_TIMING_ELIGIBLE'],
    [4_000_000, 1_000_000, 'OFFLINE_TIMING_ELIGIBLE', 'EVENT_TIMING_ELIGIBLE'],
    [400_000, 400_001, 'OFFLINE_TIMING_REJECTED', 'DISPATCH_INTERVAL_TOO_EARLY'],
    [4_900_000, 100_001, 'OFFLINE_TIMING_REJECTED', 'DISPATCH_INTERVAL_TOO_LATE'],
    [5_000_001, 0, 'OFFLINE_TIMING_REJECTED', 'DISPATCH_INTERVAL_TOO_LATE'],
  ])('checks entire interval at delta %i radius %i', (delta, radius, outcome, reason) => {
    expectDecision(initialAt(delta, radius), outcome, reason);
  });

  it('does not let a new ID replace the original initial-send submission', () => {
    const d = last([enter(), event('INITIAL_SEND', undefined, 'missing'), initial]);
    expectDecision(d, 'OFFLINE_TIMING_REJECTED', 'INITIAL_DISPATCH_ALREADY_SUBMITTED');
  });
});

describe('continuous history', () => {
  it('records adjacent and first comparisons with endpoint and bracket uncertainty', () => {
    const a = { ...clock(0), localSampleUs: 50 };
    const b = { ...clock(1_000, 40_001_050), localSampleUs: 20 };
    const c = clock(2_000, 40_002_050);
    const d = last([sample(a), sample(b), sample(c)]);
    expectDecision(d, 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expect(d?.continuity).toEqual([
      { comparedTo: 'PREVIOUS', utcElapsedUs: { earliest: 980, latest: 1020 }, monoElapsedUs: { earliest: 1000, latest: 1000 } },
      { comparedTo: 'FIRST', utcElapsedUs: { earliest: 1950, latest: 2050 }, monoElapsedUs: { earliest: 2050, latest: 2050 } },
    ]);
  });

  it('rejects previous-observation divergence independently of the first sample', () => {
    expectDecision(last([sample({ ...clock(0), localSampleUs: 300 }), sample(clock(1_000)), sample(clock(2_000, 40_002_200))]),
      'CLOCK_FAULT', 'PREVIOUS_ELAPSED_DIVERGENCE');
  });

  it('catches cumulative drift despite individually consistent increments', () => {
    const observations = [0, 1, 2, 3].map((i) => sample({ ...clock(i * 1000, 40_000_000 + i * 1080), localSampleUs: 100 }));
    const results = replay(observations).decisions;
    expectDecision(results[1], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(results[2], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(results[3], 'CLOCK_FAULT', 'FIRST_ELAPSED_DIVERGENCE');
  });

  it.each([
    ['wall rollback', clock(-1, 40_000_001), 'WALL_CLOCK_ROLLBACK'],
    ['monotonic rollback', clock(1, 39_999_999), 'MONOTONIC_ORDER_VIOLATION'],
    ['boot change', { ...clock(1), bootId: 'new', reference: { ...clock(1).reference, bootId: 'new' } }, 'BOOT_ID_CHANGED'],
    ['detected suspend', { ...clock(1), suspension: 'DETECTED' }, 'SUSPENSION_NOT_CLEAR'],
    ['detected discontinuity', { ...clock(1), discontinuity: 'DETECTED' }, 'DISCONTINUITY_NOT_CLEAR'],
    ['ref loss', { ...clock(1), reference: { ...clock(1).reference, sync: 'UNHEALTHY' } }, 'REFERENCE_NOT_SYNCHRONIZED'],
    ['epoch change', { ...clock(1), reference: { ...clock(1).reference, healthEpoch: 'new' } }, 'REFERENCE_IDENTITY_CHANGED'],
    ['reference rewrite', { ...clock(1), reference: { ...clock(0).reference, holdoverDriftUs: 1, referenceErrorUs: 1 } }, 'REFERENCE_SAMPLE_CONFLICT'],
  ])('sticks across healthy follow-up after %s', (_name, observation, reason) => {
    const input = [sample(clock(0)), sample(observation), sample(clock(2))];
    const trace = replay(input);
    expectDecision(trace.decisions[1], 'CLOCK_FAULT', reason);
    expect(trace.decisions[2]).toMatchObject({ outcome: 'CLOCK_FAULT', reason: 'STICKY_CLOCK_FAULT', fault: { atIndex: 1, reason } });
    expect(replay(structuredClone(input))).toEqual(trace);
  });

  it('rejects overlapping successive brackets that cannot establish chronology', () => {
    const t = clock(0);
    expectDecision(last([sample({ ...t, monoAfterUs: t.monoAfterUs + 10, reference: { ...t.reference, holdoverDriftUs: 1 } }), sample(clock(9))]),
      'CLOCK_FAULT', 'MONOTONIC_ORDER_VIOLATION');
  });

  it('rejects a reference sample that rolls back while wall/monotonic agree', () => {
    const t = clock(1000);
    expectDecision(last([sample(clock(0)), sample({ ...t, reference: { ...t.reference, observedMonoUs: 39_999_999, holdoverDriftUs: 1 } })]),
      'CLOCK_FAULT', 'REFERENCE_SAMPLE_ROLLBACK');
  });
});

describe('scientific cutoff and audit', () => {
  // The initial-send pre-cutoff control also passes dispatch; cutoff equality
  // deliberately diagnoses the scientific hard ceiling before dispatch lateness.
  it.each(roles)('requires strictly pre-cutoff original timing for %s', (role) => {
    const prefix = role === 'INITIAL_SEND' ? [enter()] : [enter(), initial];
    const valid = role === 'INITIAL_SEND' ? clock(0) : clock(899_999_999);
    expectDecision(last([...prefix, event(role, valid)]), 'OFFLINE_TIMING_ELIGIBLE', 'EVENT_TIMING_ELIGIBLE');
    expectDecision(last([...prefix, event(role, clock(900_000_000))]), 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
  });

  it.each([1, 2])('rejects an apparently early acknowledgment with upper endpoint at/after cutoff (%i us radius)', (localSampleUs) => {
    const t = { ...clock(899_999_999), localSampleUs };
    expectDecision(last([enter(), initial, event('ORIGINAL_DURABILITY_ACK', t)]), 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
  });

  it('refuses missing proof and does not substitute receipt preparation or audit for it', () => {
    const missing = event('ORIGINAL_DURABILITY_ACK', undefined);
    const prepared = { ...event('ORIGINAL_DURABILITY_ACK', clock(1)), role: 'RECEIPT_PREPARED' };
    const decisions = replay([enter(), initial, missing, prepared, audit('event')]).decisions;
    expectDecision(decisions[2], 'OFFLINE_TIMING_REJECTED', 'MISSING_ORIGINAL_OBSERVATION');
    expectDecision(decisions[3], 'OFFLINE_TIMING_REJECTED', 'INVALID_ACTION');
    expectDecision(decisions[4], 'OFFLINE_TIMING_REJECTED', 'NO_ELIGIBLE_ORIGINAL_EVENT');
  });

  it('does not let a later backdated submission replace missing original evidence', () => {
    const earlier = event('ORIGINAL_DURABILITY_ACK', undefined);
    const replacement = event('ORIGINAL_DURABILITY_ACK', clock(100));
    expectDecision(last([enter(), initial, earlier, replacement]), 'OFFLINE_TIMING_REJECTED', 'EVENT_ID_ALREADY_SEEN');
    expectDecision(last([enter(), initial, earlier, replacement, audit('event')]), 'OFFLINE_TIMING_REJECTED', 'NO_ELIGIBLE_ORIGINAL_EVENT');
  });

  it('permits later audit of qualified timing, but never unlocks another request', () => {
    const late = clock(901_000_000);
    const result = replay([enter(), initial, event('DEPENDENCY_READ_BACK', clock(8)), sample(late),
      audit('event'), event('REQUEST_SEND', late, 'next')]);
    expectDecision(result.decisions[4], 'AUDIT_ONLY', 'AUDIT_OF_ELIGIBLE_ORIGINAL_EVENT');
    expect(result.decisions[4]).toMatchObject({ originalEventId: 'event', role: 'DEPENDENCY_READ_BACK', clock: null, stage: null });
    expectDecision(result.decisions[5], 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
  });

  it('does not use audit to requalify late dependency-unlocking read-back', () => {
    const late = event('DEPENDENCY_READ_BACK', clock(900_000_001));
    const decisions = replay([enter(), initial, late, audit('event')]).decisions;
    expectDecision(decisions[2], 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
    expectDecision(decisions[3], 'OFFLINE_TIMING_REJECTED', 'NO_ELIGIBLE_ORIGINAL_EVENT');
  });
});

describe('fixed stage limits', () => {
  function policy(deadlineUtcUs: number, budgetUs: number) {
    return { ...context, stages: [{ stageId: 'capture', deadlineUtcUs, budgetUs, roles }] };
  }

  it('refuses an unentered stage and a qualifying event before dispatch admission', () => {
    expectDecision(last([initial]), 'OFFLINE_TIMING_REJECTED', 'STAGE_NOT_ENTERED');
    expectDecision(last([enter(), event('REQUEST_SEND', clock(1))]), 'OFFLINE_TIMING_REJECTED', 'INITIAL_DISPATCH_NOT_ELIGIBLE');
  });

  it.each([2000, 2001])('enforces a strict absolute deadline without a timer, upper endpoint %i us', (delta) => {
    const t = { ...clock(delta - 10), localSampleUs: 10 };
    const d = last([enter(), initial, event('DECODED_EOF', t)], policy(dispatch + 2000, 9000));
    expectDecision(d, 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE');
    expect(d?.stage).toMatchObject({ deadlineUtcUs: dispatch + 2000, budgetUs: 9000, worstElapsedUs: delta - 10 });
  });

  it('uses earliest stage entry and latest event bracket for strict elapsed budget', () => {
    const start = clock(0);
    const entry = enter({ ...start, monoAfterUs: start.monoAfterUs + 5, reference: { ...start.reference, holdoverDriftUs: 1 } });
    const t = clock(990);
    const earlier = { ...t, monoAfterUs: t.monoAfterUs + 9, reference: { ...t.reference, holdoverDriftUs: 1 } };
    const atBound = { ...earlier, monoAfterUs: t.monoAfterUs + 10 };
    const ctx = policy(dispatch + 5000, 1000);
    const prefix = [entry, event('INITIAL_SEND', clock(5), 'initial')];
    expectDecision(last([...prefix, event('DECODED_EOF', earlier)], ctx), 'OFFLINE_TIMING_ELIGIBLE', 'EVENT_TIMING_ELIGIBLE');
    const d = last([...prefix, event('DECODED_EOF', atBound)], ctx);
    expectDecision(d, 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_STAGE_ELAPSED_BUDGET');
    expect(d?.stage?.worstElapsedUs).toBe(1000);
  });

  it.each([
    [dispatch, 100], [target + 1, 100], [Number.MAX_SAFE_INTEGER, 1], [cutoff, 0], [cutoff, -1],
    [cutoff, Infinity], [cutoff, 900_000_001],
  ])('rejects invalid stage definition with deadline %i and budget %i', (deadline, budget) => {
    expect(replay([], policy(deadline, budget))).toMatchObject({ status: 'REJECTED', reason: 'INVALID_STAGE_POLICY' });
  });

  it('rejects duplicate stage IDs and never restarts an established stage', () => {
    expect(replay([], { ...context, stages: [...context.stages, ...context.stages] })).toMatchObject({ status: 'REJECTED', reason: 'INVALID_STAGE_POLICY' });
    const decisions = replay([enter(), initial, enter(clock(600)), { ...enter(clock(601)), budgetUs: 5000 },
      event('DECODED_EOF', clock(1000))], policy(dispatch + 5000, 1000)).decisions;
    expectDecision(decisions[2], 'OFFLINE_TIMING_REJECTED', 'STAGE_ALREADY_ENTERED');
    expectDecision(decisions[3], 'OFFLINE_TIMING_REJECTED', 'INVALID_ACTION');
    expectDecision(decisions[4], 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_STAGE_ELAPSED_BUDGET');
  });

  it('does not borrow another stage budget or override the fixed cutoff', () => {
    const ctx = { ...context, stages: [
      { stageId: 'capture', deadlineUtcUs: cutoff + 5000, budgetUs: 1000,
        roles: roles.filter((role) => role !== 'FINAL_TRANSCRIPT_ANCHOR_ACK') },
      { stageId: 'other', deadlineUtcUs: cutoff + 50_000, budgetUs: 900_000_000, roles: ['FINAL_TRANSCRIPT_ANCHOR_ACK'] },
    ] };
    const prefix = [enter(), initial, { ...enter(clock(1)), stageId: 'other' }];
    expectDecision(last([...prefix, event('DECODED_EOF', clock(1000))], ctx), 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_STAGE_ELAPSED_BUDGET');
    expectDecision(last([...prefix, { ...event('DECODED_EOF', clock(1000)), stageId: 'other' }], ctx),
      'OFFLINE_TIMING_REJECTED', 'EVENT_STAGE_MISMATCH');
    const late = { ...event('FINAL_TRANSCRIPT_ANCHOR_ACK', clock(900_000_000)), stageId: 'other' };
    const d = last([...prefix, late], ctx);
    expectDecision(d, 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
    expect(replay([], ctx).timing).toEqual({ dispatchUtcUs: dispatch, latestDispatchUtcUs: dispatch + 5_000_000, cutoffUtcUs: cutoff });
  });

  it('requires each event role to be bound to exactly one declared stage', () => {
    for (const assigned of [roles.slice(1), [...roles, 'DECODED_EOF'], [...roles, 'RECEIPT_PREPARED']]) {
      const ctx = { ...context, stages: [{ ...context.stages[0], roles: assigned }] };
      expect(replay([], ctx)).toMatchObject({ status: 'REJECTED', reason: 'INVALID_STAGE_POLICY' });
    }
  });

  it('does not let a narrower later observation replace the original refused stage entry', () => {
    const original = enter({ ...clock(4), localSampleUs: 6 });
    const later = enter(clock(5));
    const decisions = replay([original, later], policy(dispatch + 10, 1000)).decisions;
    expectDecision(decisions[0], 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE');
    expectDecision(decisions[1], 'OFFLINE_TIMING_REJECTED', 'STAGE_ALREADY_ENTERED');
  });
});

// S18C.1C append-only regressions. The original 386 lines and all 90 tests above
// are byte-preserved; this block adds the supervisor-required sticky-audit,
// holdover-consistency, and duplicate-ID initial-send cases.

describe('S18C.1C sticky clock, holdover consistency, and initial-send identity', () => {
  // 1. An audit of an eligible original event after the first clock fault is
  // sticky; the audit target remains metadata and cannot change the decision.
  it('returns STICKY_CLOCK_FAULT for an eligible-event audit after a clock fault', () => {
    const history = [enter(clock(0)), initial, sample(clock(-1, 40_000_001)), audit('initial')];
    const decisions = replay(history).decisions;
    expectDecision(decisions[2], 'CLOCK_FAULT', 'WALL_CLOCK_ROLLBACK');
    expectDecision(decisions[3], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expect(decisions[3]).toMatchObject({
      originalEventId: 'initial',
      role: null,
      clock: null,
      stage: null,
      fault: { atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' },
    });
  });

  // 2. A nonexistent-event audit after the fault is sticky, not a clean
  // NO_ELIGIBLE_ORIGINAL_EVENT diagnostic.
  it('returns STICKY_CLOCK_FAULT for a nonexistent-event audit after a clock fault', () => {
    const history = [enter(clock(0)), initial, sample(clock(-1, 40_000_001)), audit('missing')];
    const decisions = replay(history).decisions;
    expectDecision(decisions[2], 'CLOCK_FAULT', 'WALL_CLOCK_ROLLBACK');
    expectDecision(decisions[3], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expect(decisions[3]).toMatchObject({
      originalEventId: 'missing',
      fault: { atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' },
    });
  });

  // 3. An audit of a rejected (post-cutoff) event after the fault is sticky,
  // not NO_ELIGIBLE_ORIGINAL_EVENT.
  it('returns STICKY_CLOCK_FAULT for a rejected-event audit after a clock fault', () => {
    const late = event('REQUEST_SEND', clock(900_000_001), 'late');
    const history = [enter(clock(0)), initial, late, sample(clock(-1, 940_000_002)), audit('late')];
    const decisions = replay(history).decisions;
    expectDecision(decisions[2], 'OFFLINE_TIMING_REJECTED', 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
    expectDecision(decisions[3], 'CLOCK_FAULT', 'WALL_CLOCK_ROLLBACK');
    expectDecision(decisions[4], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expect(decisions[4]).toMatchObject({
      originalEventId: 'late',
      fault: { atIndex: 3, reason: 'WALL_CLOCK_ROLLBACK' },
    });
  });

  // 4. The first fault reason and history index are retained verbatim, and the
  // report exposes that same fault.
  it('preserves the first fault reason and history index while later actions are sticky', () => {
    const history = [enter(clock(0)), initial, sample(clock(-1, 40_000_001)), audit('initial')];
    const report = replay(history);
    expect(report.fault).toEqual({ atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' });
    expectDecision(report.decisions[2], 'CLOCK_FAULT', 'WALL_CLOCK_ROLLBACK');
    expect(report.decisions[2].fault).toEqual({ atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' });
    expectDecision(report.decisions[3], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expect(report.decisions[3].fault).toEqual({ atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' });
  });

  // 5. A later timed action after a post-fault audit remains sticky; the audit
  // does not create a recovery point.
  it('keeps later timed actions sticky after a post-fault audit', () => {
    const history = [
      enter(clock(0)),
      initial,
      sample(clock(-1, 40_000_001)),
      audit('initial'),
      sample(clock(2)),
      event('REQUEST_SEND', clock(3), 'next'),
    ];
    const decisions = replay(history).decisions;
    expectDecision(decisions[3], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expectDecision(decisions[4], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expectDecision(decisions[5], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expect(decisions[4]).toMatchObject({ kind: 'CLOCK_SAMPLE', clock: null, fault: { atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' } });
    expect(decisions[5]).toMatchObject({ kind: 'EVENT', clock: null, fault: { atIndex: 2, reason: 'WALL_CLOCK_ROLLBACK' } });
  });

  // 6. Preservation control: with no fault, a later deterministic audit after
  // cutoff remains AUDIT_ONLY and cannot authorize anything.
  it('keeps a fault-free post-cutoff audit as AUDIT_ONLY', () => {
    const history = [enter(clock(0)), initial, sample(clock(901_000_000)), audit('initial')];
    const decisions = replay(history).decisions;
    expectDecision(decisions[2], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(decisions[3], 'AUDIT_ONLY', 'AUDIT_OF_ELIGIBLE_ORIGINAL_EVENT');
    expect(decisions[3]).toMatchObject({
      originalEventId: 'initial',
      role: 'INITIAL_SEND',
      clock: null,
      stage: null,
    });
  });

  // 7. Same reference sample, identical latest possible age, changed holdover
  // allowance is a reference-sample conflict.
  it('rejects a changed holdover allowance when the latest reference age is identical', () => {
    const first = { ...clock(0), reference: { ...clock(0).reference, holdoverDriftUs: 1000 } };
    const second = { ...clock(0), reference: { ...clock(0).reference, holdoverDriftUs: 2000 } };
    const decisions = replay([sample(first), sample(second)]).decisions;
    expectDecision(decisions[0], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(decisions[1], 'CLOCK_FAULT', 'REFERENCE_SAMPLE_CONFLICT');
  });

  // 8. Same reference sample, older prior age, newer observation with a
  // decreased allowance (still above the 100 ppm floor) is rejected.
  it('rejects a decreased holdover allowance for a newer observation of an older same reference sample', () => {
    const older = { ...clock(0), reference: { ...clock(0).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 3000 } };
    const newer = { ...clock(2_000), reference: { ...clock(2_000).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 100 } };
    const decisions = replay([sample(older), sample(newer)]).decisions;
    expectDecision(decisions[0], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(decisions[1], 'CLOCK_FAULT', 'REFERENCE_SAMPLE_CONFLICT');
  });

  // 9. Control: same reference sample, older prior age, unchanged sufficient
  // allowance on the newer observation is accepted.
  it('accepts an unchanged sufficient holdover allowance for a newer observation of the same reference sample', () => {
    const older = { ...clock(0), reference: { ...clock(0).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 3000 } };
    const newer = { ...clock(2_000), reference: { ...clock(2_000).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 3000 } };
    const decisions = replay([sample(older), sample(newer)]).decisions;
    expectDecision(decisions[0], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(decisions[1], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
  });

  // 10. Control: same reference sample, older prior age, increased sufficient
  // allowance on the newer observation is accepted.
  it('accepts an increased sufficient holdover allowance for a newer observation of the same reference sample', () => {
    const older = { ...clock(0), reference: { ...clock(0).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 3000 } };
    const newer = { ...clock(2_000), reference: { ...clock(2_000).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 4000 } };
    const decisions = replay([sample(older), sample(newer)]).decisions;
    expectDecision(decisions[0], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(decisions[1], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
  });

  // 11. Control: a genuinely newer reference sample is not required to carry
  // the old sample's allowance; it may be smaller when all checks pass.
  it('allows a genuinely newer reference sample to carry a smaller holdover allowance', () => {
    const older = { ...clock(0), reference: { ...clock(0).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 3000 } };
    const newer = { ...clock(2_000), reference: { ...clock(2_000).reference, observedMonoUs: 40_001_000, holdoverDriftUs: 100 } };
    const decisions = replay([sample(older), sample(newer)]).decisions;
    expectDecision(decisions[0], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
    expectDecision(decisions[1], 'CLOCK_OBSERVED', 'CLOCK_EVIDENCE_ACCEPTED');
  });

  // 12. A holdover consistency fault is sticky like every other clock fault.
  it('keeps a holdover consistency fault sticky', () => {
    const older = { ...clock(0), reference: { ...clock(0).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 3000 } };
    const inconsistent = { ...clock(2_000), reference: { ...clock(2_000).reference, observedMonoUs: 39_999_000, holdoverDriftUs: 100 } };
    const followUp = { ...clock(4_000), reference: { ...clock(4_000).reference, observedMonoUs: 40_003_000, holdoverDriftUs: 1000 } };
    const report = replay([sample(older), sample(inconsistent), sample(followUp)]);
    expectDecision(report.decisions[1], 'CLOCK_FAULT', 'REFERENCE_SAMPLE_CONFLICT');
    expect(report.decisions[1].fault).toEqual({ atIndex: 1, reason: 'REFERENCE_SAMPLE_CONFLICT' });
    expectDecision(report.decisions[2], 'CLOCK_FAULT', 'STICKY_CLOCK_FAULT');
    expect(report.decisions[2].fault).toEqual({ atIndex: 1, reason: 'REFERENCE_SAMPLE_CONFLICT' });
  });

  // 13. The duplicate-ID original-send ambiguity: a refused INITIAL_SEND whose
  // ID was already consumed must still consume the single initial-send slot, so
  // a later fresh-ID INITIAL_SEND cannot replace it.
  it('does not let a duplicate-ID initial send free a later fresh-ID initial send', () => {
    const history = [
      enter(clock(0)),
      event('REQUEST_SEND', clock(1), 'X'),
      event('INITIAL_SEND', clock(2), 'X'),
      event('INITIAL_SEND', clock(3), 'Y'),
      event('INITIAL_SEND', clock(4), 'Z'),
    ];
    const decisions = replay(history).decisions;
    expectDecision(decisions[1], 'OFFLINE_TIMING_REJECTED', 'INITIAL_DISPATCH_NOT_ELIGIBLE');
    expectDecision(decisions[2], 'OFFLINE_TIMING_REJECTED', 'EVENT_ID_ALREADY_SEEN');
    expectDecision(decisions[3], 'OFFLINE_TIMING_REJECTED', 'INITIAL_DISPATCH_ALREADY_SUBMITTED');
    expectDecision(decisions[4], 'OFFLINE_TIMING_REJECTED', 'INITIAL_DISPATCH_ALREADY_SUBMITTED');
    expectDecision(last([...history, audit('Y')]), 'OFFLINE_TIMING_REJECTED', 'NO_ELIGIBLE_ORIGINAL_EVENT');
    expectDecision(last([...history, audit('X')]), 'OFFLINE_TIMING_REJECTED', 'NO_ELIGIBLE_ORIGINAL_EVENT');
  });
});
