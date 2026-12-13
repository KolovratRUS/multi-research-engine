import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import * as gate from '../../../src/prediction/mlb/mlb-genuine-acquisition-predispatch-contract';
import { evaluateOfflineAcquisitionClock as replay } from '../../../src/prediction/mlb/mlb-genuine-acquisition-clock-contract';

const S = 1_000_000;
const D = 100_000 * S;
const C = D + 900 * S;
const bootId = 'boot';
const targetStartUs = D + 22_500 * S;
function context() {
  return { mode: 'OFFLINE_FIXTURE', targetStartUs, stages: [
    { stageId: 'initial', deadlineUtcUs: D + 70 * S, budgetUs: 65 * S, roles: ['INITIAL_SEND'] },
    { stageId: 'remaining', deadlineUtcUs: C, budgetUs: 900 * S, roles: ['REQUEST_SEND', 'DECODED_EOF',
      'ORIGINAL_DURABILITY_ACK', 'POPULATION_LOCK_ACK', 'INTENT_ACK', 'DEPENDENCY_READ_BACK',
      'FINAL_TRANSCRIPT_ANCHOR_ACK', 'ORIGINAL_WITNESSED_HANDOFF'] },
  ] };
}
function sample(offset: number, localSampleUs = 0) {
  const monoBeforeUs = 60 * S + offset;
  return { wallUnixUs: D + offset, monoBeforeUs, monoAfterUs: monoBeforeUs, bootId, suspension: 'NONE',
    discontinuity: 'NONE', localSampleUs, localResolutionUs: 0, reference: { referenceId: 'ref', healthEpoch: 'health',
      bootId, sync: 'SYNCHRONIZED', observedMonoUs: monoBeforeUs, utcMinusWallUs: 0, offsetUncertaintyUs: 0,
      referenceErrorUs: 0, transferAsymmetryUs: 0, holdoverDriftUs: 0 } };
}

it('v1 refuses a real raw pre-send INTENT_ACK despite an entered stage', () => {
  const report = replay({ ...context(), sessionId: 'control' }, [
    { kind: 'STAGE_ENTRY', stageId: 'remaining', observation: sample(-10 * S) },
    { kind: 'EVENT', stageId: 'remaining', role: 'INTENT_ACK', eventId: 'ack', observation: sample(-9 * S) },
  ]);
  expect(report.decisions.map(d => d.reason)).toEqual(['STAGE_ENTRY_TIMING_ELIGIBLE', 'INITIAL_DISPATCH_NOT_ELIGIBLE']);
});

const check = gate.evaluateOfflineAcquisitionPredispatch;
const encoding = 'UTF8_JSON_SHA256';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
function hash(domain: string, payload: unknown) {
  return sha(JSON.stringify([`MLB_OFFLINE_${domain}`, 1, encoding, payload], (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value));
}
const roles = ['PRE_ARM', 'CLAIM_ACK', 'CLAIM_READ', 'INITIAL_INTENT_ACK', 'INTENT_READ', 'SEND_CHECK', 'STAGE_ENTRY'];
const times = [-17, -14, -13, -9, -8, 1, 2, 3].map(x => x * S);
function prefix(policy = context(), attemptId = 'schedule', attemptNumber = 1, rule = 'REGULAR_SEASON_ONLY_EXPERIMENT') {
  const requestDigest = sha('opaque-schedule');
  const contextDigest = hash('CONTEXT', policy);
  const plan = { version: 1, permitId: 'permit', targetId: 'fixture', targetStartUs: policy.targetStartUs,
    rootIdentity: 'root', hostId: 'host', policy: rule, requestDigest, contextDigest, limitsVersion: 1 };
  const planDigest = hash('PLAN', plan);
  const { permitId, rootIdentity, hostId, targetId } = plan;
  const runId = sha(JSON.stringify([permitId, planDigest]));
  const expected = { permitId, planDigest, rootIdentity, hostId, bootId, processEpoch: 'process', runId,
    attemptId, targetId, requestDigest, contextDigest };
  const permits = [{ designation: 'SYNTHETIC', enabled: true, permitId, planDigest, rootIdentity, hostId, slot: 'UNUSED' }];
  const identity = { ...expected, attemptNumber };
  const request = { evidenceId: 'request', sha256: requestDigest };
  const claim = { evidenceId: 'claim', sha256: hash('CLAIM', [identity, 'claim']) };
  const intent = { evidenceId: 'intent', sha256: hash('INTENT', [identity, claim, 'intent', request, attemptNumber]) };
  const history = times.slice(0, 5).map((t, i) => ({ observationId: `o${i}`, action: { kind: 'CLOCK_SAMPLE', observation: sample(t) } }));
  const bindings = roles.slice(0, 5).map((role, i) => {
    const subject = i === 0 ? null : i <= 2 ? claim : intent;
    const read = i === 2 || i === 4;
    const slots = i === 2 ? ['claim'] : i === 4 ? ['intent-id', 'intent-slot'] : [];
    return { role, actionIndex: i, eventId: `e${i}`, observationId: `o${i}`, identity: { ...identity },
      subject: subject && { ...subject }, provenance: read ? 'FIXTURE_DETERMINISTIC_READ_BACK'
        : i ? 'FIXTURE_ORIGINAL_POST_DURABILITY_ACK' : 'FIXTURE_PRE_ARM', acknowledgmentEventId: read ? `e${i - 1}` : null,
      verifiedCopies: slots.map(slot => ({ slot, rootIdentity, recordSha256: subject?.sha256 })) };
  });
  return { version: 1, encoding, mode: 'OFFLINE_FIXTURE', goal: 'CHECK_PREFIX', expected, permits, plan, identity,
    subjects: { request, claim, intent }, clockContext: { ...policy, sessionId: runId }, history, bindings, send: null };
}
function pre(f: Omit<ReturnType<typeof prefix>, 'send'>) {
  return hash('PRE', [f.expected, f.permits, f.plan, f.identity, f.subjects, f.clockContext, f.history.slice(0, 5), f.bindings.slice(0, 5)]);
}
function send() {
  const f = prefix();
  const stageId = 'initial';
  const history = [...f.history,
    { observationId: 'o5', action: { kind: 'CLOCK_SAMPLE', observation: sample(S) } },
    { observationId: 'o6', action: { kind: 'STAGE_ENTRY', stageId, observation: sample(2 * S) } },
    { observationId: 'o7', action: { kind: 'EVENT', eventId: 'e7', role: 'INITIAL_SEND', stageId, observation: sample(3 * S) } }];
  const bindings = [...f.bindings, ...[5, 6].map(i => ({ ...f.bindings[0], actionIndex: i, eventId: `e${i}`,
    observationId: `o${i}`, role: roles[i], provenance: `FIXTURE_${roles[i]}`, ...(i === 6 ? { stageId } : {}) }))];
  return { ...f, goal: 'CHECK_SEND', history, bindings, send: { actionIndex: 7, eventId: 'e7', observationId: 'o7',
    identity: { ...f.identity }, requestSubject: { ...f.subjects.request }, stageId, preDigest: pre(f) } };
}
type Fixture = ReturnType<typeof send>;
const flags = { mode: 'OFFLINE_ONLY', genuineAcquisitionAuthority: false, productionActivation: false,
  actualDurabilityEstablished: false, genuineUtcAccuracyEstablished: false, fullRunQualificationEstablished: false };
function refused(input: unknown, reason?: string) {
  const r = check(input);
  expect(r).toMatchObject({ ...flags, status: 'REFUSED', preDigest: null, sendDigest: null, ...(reason ? { reason } : {}) });
  return r;
}
function accepted(f: Fixture) {
  expect(check(f)).toMatchObject({ ...flags, status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'INITIAL_BOUND', firstRefusal: null,
    preDigest: pre(f), sendDigest: hash('SEND', [pre(f), f.history.slice(5), f.bindings.slice(5), f.send]),
    clock: replay(f.clockContext, f.history.map(x => x.action)) });
}
function freeze(x: unknown, verify = false) {
  if (x && typeof x === 'object') {
    if (verify) expect(Object.isFrozen(x)).toBe(true); else Object.freeze(x);
    Object.values(x).forEach(v => freeze(v, verify));
  }
}
it('has one disabled-by-default entry point', () => {
  expect(Object.keys(gate)).toEqual(['evaluateOfflineAcquisitionPredispatch']);
  expect(check()).toMatchObject({ ...flags, status: 'DISABLED', reason: 'OFFLINE_FIXTURE_REQUIRED' });
});
it('binds an event-free prefix and the identical prefix through fresh references to one send', () => {
  const p = prefix(); const f = send();
  expect(p.history.every(x => x.action.kind === 'CLOCK_SAMPLE')).toBe(true);
  expect(check(p)).toMatchObject({ ...flags, status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'PREPARED_PREFIX',
    preDigest: f.send.preDigest, sendDigest: null, clock: replay(p.clockContext, p.history.map(x => x.action)) });
  freeze(f); accepted(f); freeze(check(f), true); expect(f).toEqual(send());
});
it('canonicalizes reordered, null-prototype, hidden known data and negative zero', () => {
  const f = send(); const baseline = check(f);
  f.plan = Object.fromEntries(Object.entries(f.plan).reverse()) as typeof f.plan;
  Object.setPrototypeOf(f.plan, null); Object.defineProperty(f.plan, 'hostId', { enumerable: false });
  f.bindings[0].actionIndex = -0;
  expect(check(f)).toEqual(baseline); expect(baseline.status).toBe('ACCEPTED_OFFLINE_FIXTURE');
});
function at(f: Fixture, i: number, t: number, radius = 0) { f.history[i].action.observation = sample(t, radius); }
function timed(f: Fixture, pass: boolean, reason?: string) {
  f.send.preDigest = pre(f);
  if (pass) accepted(f); else refused(f, reason);
}
for (const delta of [-1, 0, 1]) {
  for (const [i, lo, hi] of [[0, -20, -15], [1, -15, -10], [2, -15, -10], [3, -10, -2], [4, -10, -2]]) {
    for (const lower of [true, false]) it(`row ${i} lower=${lower} delta=${delta}`, () => {
      const f = send();
      const edge = (lower ? lo : hi) * S + delta;
      // Two separated centers can share an interval edge.
      if (i === 2 && lower) at(f, 1, -15 * S);
      if (i === 4 && lower) at(f, 3, -10 * S);
      if (i >= 3 && !lower) at(f, 2, -10 * S - 2);
      if (i === 1 && !lower) at(f, 2, -10 * S - 1);
      if (i === 3 && !lower) at(f, 4, -2 * S - 4);
      at(f, i, edge + (lower ? 10 : -10), 10);
      timed(f, lower ? delta >= 0 : delta < 0, 'PRE_DEADLINE');
    });
  }
  for (const i of [1, 2, 3, 4]) it(`strict worst elapsed ${i} delta=${delta}`, () => {
    const f = send(); const start = i < 3 ? -19 * S : -13 * S;
    if (i < 3) at(f, 0, start);
    const end = start + 8 * S + delta;
    if (i === 1 || i === 3) at(f, i + 1, end + 5);
    at(f, i, end - 10); const o = f.history[i].action.observation;
    o.monoAfterUs += 10; o.reference.holdoverDriftUs = 1;
    // An ack at budget-1 cannot leave a strictly later valid read; use a later failing read as control.
    if (delta < 0 && i % 2) {
      f.send.preDigest = pre(f); expect(refused(f, 'PRE_BUDGET').actionIndex).toBe(i + 1);
    } else if (delta >= 0) expect(refused(f, 'PRE_BUDGET').actionIndex).toBe(i);
    else timed(f, true);
  });
  for (const i of [5, 6, 7]) for (const lower of [true, false]) it(`dispatch ${i} lower=${lower} delta=${delta}`, () => {
    const f = send();
    for (let j = 5; j <= 7; j++) {
      const radius = (lower ? j - 4 : 8 - j) * 100;
      at(f, j, (lower ? radius : 5 * S - radius) + (j === i ? delta : 0), radius);
    }
    timed(f, lower ? delta >= 0 : delta <= 0, i === 7 ? 'CLOCK_ACTION_REFUSED' : 'DISPATCH_WINDOW');
  });
  for (const boundary of ['absolute', 'elapsed', 'cutoff']) it(`isolated v1 later original ${boundary} delta=${delta}`, () => {
    const c = context(); const stageId = 'initial';
    c.stages[0].roles.push('REQUEST_SEND'); c.stages[1].roles.shift();
    const limit = boundary === 'absolute' ? 70 : boundary === 'elapsed' ? 65 : 900;
    if (boundary !== 'absolute') c.stages[0].deadlineUtcUs = C + S;
    if (boundary !== 'elapsed') c.stages[0].budgetUs = 900 * S;
    const report = replay({ ...c, sessionId: 'control' }, [
      { kind: 'STAGE_ENTRY', stageId, observation: sample(boundary === 'cutoff' ? S : 0) },
      { kind: 'EVENT', stageId, eventId: 'first', role: 'INITIAL_SEND', observation: sample(2 * S) },
      { kind: 'EVENT', stageId, eventId: 'later', role: 'REQUEST_SEND', observation: sample(limit * S + delta) },
    ]);
    expect(report.decisions[2].reason).toBe(delta < 0 ? 'EVENT_TIMING_ELIGIBLE' : boundary === 'absolute'
      ? 'AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE' : boundary === 'elapsed' ? 'AT_OR_AFTER_STAGE_ELAPSED_BUDGET' : 'AT_OR_AFTER_SCIENTIFIC_CUTOFF');
  });
}

for (const key of ['bindings', 'history'] as const) {
  for (const i of send()[key].keys()) for (const op of ['remove', 'duplicate', 'swap', 'orphan']) {
    it(`${key} ${i} ${op}`, () => {
      const f = send(); const rows: unknown[] = f[key];
      if (op === 'remove') rows.splice(i, 1);
      if (op === 'duplicate') rows.splice(i, 0, rows[i]);
      if (op === 'swap') { const j = (i + 2) % rows.length; [rows[i], rows[j]] = [rows[j], rows[i]]; }
      if (op === 'orphan') Object.assign(f[key][i], { observationId: 'orphan' });
      timed(f, false);
    });
  }
}
for (const key of Object.keys(send().identity)) it(`cross-fixture ${key} at every semantic row`, () => {
  for (let i = 0; i < 8; i++) {
    const f = send(); Object.assign((f.bindings[i] ?? f.send).identity, { [key]: sha('different') }); timed(f, false);
  }
});
const mutations: Record<string, (f: Fixture) => void> = {
  version: f => f.version++, mode: f => f.mode = 'GENUINE', encoding: f => f.encoding = 'hex',
  goal: f => f.goal = 'CHECK_PREFIX', empty: f => f.permits.pop(), multiple: f => f.permits.push(f.permits[0]),
  disabled: f => f.permits[0].enabled = false, genuine: f => f.permits[0].designation = 'REAL',
  spent: f => f.permits[0].slot = 'USED', permit: f => f.permits[0].permitId = 'other',
  target: f => f.plan.targetId = 'wrong', start: f => f.plan.targetStartUs++, session: f => f.clockContext.sessionId = 'other',
  context: f => f.plan.contextDigest = sha('no'), request: f => f.subjects.request.sha256 = sha('wrong'),
  uppercase: f => f.expected.requestDigest = f.expected.requestDigest.toUpperCase(), limits: f => f.plan.limitsVersion++,
  prepared: f => f.bindings[1].provenance = 'PREPARED', recovered: f => f.bindings[3].provenance = 'LATE_RECOVERY',
  claimAck: f => f.bindings[2].acknowledgmentEventId = 'e3', intentAck: f => f.bindings[4].acknowledgmentEventId = 'e1',
  wrongId: f => Object.assign(f.bindings[1].subject ?? {}, { evidenceId: 'different' }),
  wrongRoot: f => f.bindings[2].verifiedCopies[0].rootIdentity = 'different',
  onlyId: f => f.bindings[4].verifiedCopies.pop(), onlySlot: f => f.bindings[4].verifiedCopies.shift(),
  reversed: f => f.bindings[4].verifiedCopies.reverse(), wrongIdBytes: f => f.bindings[4].verifiedCopies[0].recordSha256 = sha('x'),
  wrongSlotBytes: f => f.bindings[4].verifiedCopies[1].recordSha256 = sha('x'),
  arbitrary: f => {
    f.subjects.intent.sha256 = sha('arbitrary');
    for (const i of [3, 4]) f.bindings[i].subject = f.subjects.intent;
    for (const c of f.bindings[4].verifiedCopies) c.recordSha256 = f.subjects.intent.sha256;
  },
  index: f => f.bindings[3].actionIndex++, sendIndex: f => f.send.actionIndex--, event: f => f.send.eventId = 'wrong',
  stage: f => f.send.stageId = 'remaining', sendRequest: f => f.send.requestSubject.evidenceId = 'other',
  duplicate: f => f.bindings[5].eventId = 'e1', sendDuplicate: f => f.bindings[0].eventId = 'e7',
  missing: f => Reflect.deleteProperty(f.history[7].action, 'observation'),
  role: f => Object.assign(f.history[7].action, { role: {} }),
  audit: f => Object.assign(f.history[4], { action: { kind: 'DETERMINISTIC_AUDIT', originalEventId: 'e1' } }),
  authority: f => Object.assign(f, { eligible: true }), extraBinding: f => f.bindings.push(f.bindings[0]),
  reset: f => f.history.splice(7, 0, f.history[6]),
};
for (const [name, mutate] of Object.entries(mutations)) it(`rejects ${name} even with new PRE`, () => {
  const f = send(); mutate(f); timed(f, false);
});
it('rejects fully rehashed plan extensions, policy changes and replacement attempts', () => {
  for (const stage of [0, 1]) for (const field of ['deadlineUtcUs', 'budgetUs'] as const) {
    const c = context(); c.stages[stage][field]--; refused(prefix(c), 'PLAN_MISMATCH');
  }
  const c = context(); c.stages[0].budgetUs++; refused(prefix(c), 'PLAN_MISMATCH');
  refused(prefix(context(), 'retry')); refused(prefix(context(), 'schedule', 2));
  refused(prefix(context(), 'schedule', 1, 'ALL'));
});
it('rejects stale PRE after valid sample change, not a change to future data', () => {
  const f = send(); at(f, 7, 4 * S); accepted(f); at(f, 1, -14 * S + 1); refused(f, 'PRE_DIGEST_MISMATCH');
  timed(f, true); f.send.preDigest = sha('wrong'); refused(f, 'PRE_DIGEST_MISMATCH');
});
it('does not confuse wrappers and raw actions', () => {
  const f = send(); expect(replay(f.clockContext, f.history).decisions.every(d => d.reason === 'INVALID_ACTION')).toBe(true);
  Object.assign(f.history[0], { action: send().history[0] });
  expect(refused(f, 'CLOCK_ACTION_REFUSED').clock?.decisions[0].reason).toBe('INVALID_ACTION');
  refused({ ...f, history: send().history.map(x => x.action) }, 'INVALID_INPUT');
});
it('rejects non-data without calling getters or serialization hooks', () => {
  let calls = 0; const get = () => { calls++; throw Error(); };
  for (const change of [
    (f: Fixture) => Object.defineProperty(f.identity, 'hostId', { get }),
    (f: Fixture) => Object.defineProperty(f.history, 1, { get }),
    (f: Fixture) => Object.defineProperty(f.history[7].action.observation.reference, 'sync', { get }),
    (f: Fixture) => Object.defineProperty(f.plan, 'extra', { value: 0 }),
    (f: Fixture) => Object.assign(f.send, { [Symbol()]: 1 }),
    (f: Fixture) => Object.setPrototypeOf(f.expected, { hostId: 'other' }),
    (f: Fixture) => Object.assign(f.subjects, { toJSON: get }),
    (f: Fixture) => Reflect.deleteProperty(f.bindings, 1),
    (f: Fixture) => f.history.push(...f.history, f.history[0]),
    (f: Fixture) => f.plan.targetStartUs = Number.MAX_SAFE_INTEGER + 1,
    (f: Fixture) => Object.assign(f.bindings[0], { verifiedCopies: null }),
  ]) { const f = send(); change(f); refused(f); }
  expect(calls).toBe(0); refused(null);
});
for (const [age, drift, pass] of [[30 * S, 3000, true], [30 * S + 1, 3001, false], [30 * S, 2999, false]] as const) {
  it(`age ${age} drift ${drift}`, () => {
    const f = send(); const r = f.history[0].action.observation.reference;
    r.observedMonoUs -= age; r.holdoverDriftUs = drift; timed(f, pass, 'CLOCK_FAULT');
  });
}
it('accepts exactly the uncertainty cap, not one more', () => {
  const f = send(); at(f, 7, 3 * S, S); accepted(f); at(f, 7, 3 * S, S + 1); refused(f, 'CLOCK_FAULT');
});
it('distinguishes touching from overlapping and reversed brackets', () => {
  const f = send(); at(f, 6, S); refused(f, 'CAUSAL_ORDER');
  at(f, 6, S - 1); f.history[6].action.observation.wallUnixUs++;
  expect(refused(f, 'CLOCK_FAULT').clock?.fault?.reason).toBe('MONOTONIC_ORDER_VIOLATION');
  at(f, 6, 2 * S); f.history[6].action.observation.monoAfterUs--;
  expect(refused(f, 'CLOCK_FAULT').clock?.fault?.reason).toBe('INVALID_MONOTONIC_BRACKET');
});
for (const which of ['FIRST', 'PREVIOUS']) it(`isolates ${which} across the seam`, () => {
  const f = send(); f.history[which === 'FIRST' ? 4 : 0].action.observation.localSampleUs = 1;
  f.history[5].action.observation.wallUnixUs++;
  const r = refused(f, 'CLOCK_FAULT'); expect(r.clock?.fault).toEqual({ atIndex: 5, reason: `${which}_ELAPSED_DIVERGENCE` });
});
it('preserves reference, boot, sync, suspension, epoch and same-sample faults', () => {
  for (const field of ['boot', 'sync', 'suspend', 'epoch', 'same', 'rollback']) {
    const f = send(); const o = f.history[5].action.observation;
    if (field === 'boot') o.bootId = o.reference.bootId = 'other';
    if (field === 'sync') o.reference.sync = 'UNKNOWN';
    if (field === 'suspend') o.suspension = 'DETECTED';
    if (field === 'epoch') o.reference.healthEpoch = 'new';
    if (field === 'same' || field === 'rollback') {
      o.reference.observedMonoUs -= 9 * S + Number(field === 'rollback');
      o.reference.holdoverDriftUs = 1000; o.reference.referenceErrorUs++;
    }
    expect(refused(f, 'CLOCK_FAULT').actionIndex).toBe(5);
  }
});
it('never replaces an original submission and retains a fault through audit and malformed tail', () => {
  const f = send(); Reflect.deleteProperty(f.history[7].action, 'observation');
  f.history.push({ observationId: 'fresh', action: { kind: 'EVENT', stageId: 'initial', role: 'INITIAL_SEND', eventId: 'fresh', observation: sample(3 * S) } });
  expect(refused(f, 'CLOCK_ACTION_REFUSED').clock?.decisions[8].reason).toBe('INITIAL_DISPATCH_ALREADY_SUBMITTED');
  const history = [...f.history, { observationId: 'bad', action: { kind: 'CLOCK_SAMPLE', observation: sample(0) } },
    { observationId: 'audit', action: { kind: 'DETERMINISTIC_AUDIT', originalEventId: 'fresh' } }, { observationId: 'end', action: null }];
  const r = refused({ ...f, history }, 'CLOCK_FAULT');
  expect(r.firstRefusal).toEqual({ reason: 'CLOCK_ACTION_REFUSED', actionIndex: 7 });
  expect(r.clock).toEqual(replay(f.clockContext, history.map(x => x.action)));
  expect(r.clock?.fault).toEqual({ atIndex: 9, reason: 'WALL_CLOCK_ROLLBACK' });
  expect(r.clock?.decisions[9].fault).toEqual(r.clock?.fault);
  expect(r.clock?.decisions.slice(10).map(d => d.reason)).toEqual(['STICKY_CLOCK_FAULT', 'INVALID_ACTION']);
});

it('requires every canonical field, including all nested v1 and reservation fields', () => {
  function visit(x: object, path: string) {
    for (const [key, value] of Object.entries(x)) {
      const descriptor = Object.getOwnPropertyDescriptor(x, key);
      if (!descriptor) throw Error(path);
      Reflect.deleteProperty(x, key);
      try { expect(check(f).status, `${path}.${key}`).toBe('REFUSED'); }
      finally { Object.defineProperty(x, key, descriptor); }
      if (value && typeof value === 'object') visit(value, `${path}.${key}`);
    }
  }
  const f = send(); visit(f, 'fixture'); accepted(f);
});

it('retains an ordinary semantic failure before a fault in the sixteenth slot', () => {
  const f = send(); f.bindings[3].provenance = 'PREPARED';
  const history = [...f.history, ...Array.from({ length: 8 }, (_, i) => ({ observationId: `tail${i}`,
    action: { kind: 'CLOCK_SAMPLE', observation: sample(i === 7 ? 0 : (4 + i) * S) } }))];
  const r = refused({ ...f, history }, 'CLOCK_FAULT');
  expect(r.firstRefusal).toEqual({ reason: 'INTENT_ACK_REQUIRED', actionIndex: 3 });
  expect(r.actionIndex).toBe(15); expect(r.clock?.decisions).toHaveLength(16); freeze(r, true);
});

it('spends the v1 first submission even if its event ID was duplicated', () => {
  const f = send();
  const history = [...f.history.slice(0, 7),
    { observationId: 'earlier', action: { kind: 'EVENT', role: 'INTENT_ACK', stageId: 'remaining', eventId: 'e7', observation: sample(2 * S + 1) } },
    f.history[7], { observationId: 'retry', action: { ...f.history[7].action, eventId: 'new', observation: sample(4 * S) } }];
  const r = refused({ ...f, history }, 'CLOCK_ACTION_REFUSED');
  expect(r.clock?.decisions.slice(7).map(d => d.reason)).toEqual(['INITIAL_DISPATCH_NOT_ELIGIBLE', 'EVENT_ID_ALREADY_SEEN',
    'INITIAL_DISPATCH_ALREADY_SUBMITTED']);
});

it('compares true overlapping brackets, touching endpoints and one microsecond separation', () => {
  for (const gap of [-1, 0, 1]) {
    const f = send(); const o = f.history[5].action.observation;
    o.monoAfterUs += 10; o.reference.holdoverDriftUs = 1;
    at(f, 6, S + 10 + gap);
    if (gap === 1) accepted(f); else refused(f, gap === 0 ? 'CAUSAL_ORDER' : 'CLOCK_FAULT');
  }
});

it('does not treat a rehashed delayed read or substituted boot as an original', () => {
  const f = send(); at(f, 4, -S); timed(f, false, 'PRE_DEADLINE');
  const g = send();
  for (const { action } of g.history) action.observation.bootId = action.observation.reference.bootId = 'other';
  timed(g, false, 'IDENTITY_MISMATCH');
  const p = prefix(); refused({ ...p, send: g.send }, 'UNBOUND_ACTION');
  refused({ ...send(), send: null }, 'MISSING_ORIGINAL');
});
