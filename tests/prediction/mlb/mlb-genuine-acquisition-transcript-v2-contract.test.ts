import { expect, it, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import * as contract from '../../../src/prediction/mlb/mlb-genuine-acquisition-transcript-v2-contract';
import { evaluateOfflineAcquisitionClock as replay } from '../../../src/prediction/mlb/mlb-genuine-acquisition-clock-contract';
import { evaluateOfflineAcquisitionPredispatch as prefix } from '../../../src/prediction/mlb/mlb-genuine-acquisition-predispatch-contract';
import { evaluateOfflineAcquisitionTranscript as legacy } from '../../../src/prediction/mlb/mlb-genuine-acquisition-transcript-contract';
import { createHash } from 'node:crypto';

const S = 1_000_000;
const D = 100_000 * S;
const encoding = 'UTF8_JSON_SHA256';
const mode = 'OFFLINE_FIXTURE';
const ack = 'FIXTURE_ORIGINAL_POST_DURABILITY_ACK';
const read = 'FIXTURE_DETERMINISTIC_READ_BACK';
const prefixDomain = 'MLB_OFFLINE_ACQUISITION_TRANSCRIPT_PREFIX';
const anchorDomain = 'MLB_OFFLINE_ACQUISITION_PREDISPATCH_TRANSCRIPT_ANCHOR';
const roles = ['INITIAL_SEND', 'REQUEST_SEND', 'DECODED_EOF', 'ORIGINAL_DURABILITY_ACK', 'POPULATION_LOCK_ACK',
  'INTENT_ACK', 'DEPENDENCY_READ_BACK', 'FINAL_TRANSCRIPT_ANCHOR_ACK', 'ORIGINAL_WITNESSED_HANDOFF'];
const seconds = [-17, -14, -13, -9, -8, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
// Closed, ordered replacer list for our synthetic reference data only.
const fields = `acknowledgmentEventId action actionIndex attemptId attemptNumber bindings bootId budgetUs claim
  contextDigest deadlineUtcUs designation discontinuity enabled eventId evidenceId healthEpoch holdoverDriftUs hostId
  identity intent kind limitsVersion localResolutionUs localSampleUs mode monoAfterUs monoBeforeUs observation observationId
  observedMonoUs offsetUncertaintyUs permitId planDigest policy preDigest processEpoch provenance recordSha256 reference
  referenceErrorUs referenceId request requestDigest requestSubject role roles rootIdentity runId sessionId sha256 slot
  stageId stages subject suspension sync targetId targetStartUs transferAsymmetryUs utcMinusWallUs verifiedCopies version
  wallUnixUs`.split(/\s+/).sort();
const bytes = (v: unknown) => JSON.stringify(v, fields);
const hash = (v: unknown) => sha(bytes(v));
const domain = (name: string, data: unknown) => [`MLB_OFFLINE_${name}`, 1, encoding, data];
function point(t: number, localSampleUs = 0) {
  const m = 60 * S + t;
  return { bootId: 'boot', wallUnixUs: D + t, monoBeforeUs: m, monoAfterUs: m, localSampleUs, localResolutionUs: 0,
    suspension: 'NONE', discontinuity: 'NONE', reference: { bootId: 'boot', healthEpoch: 'health', referenceId: 'ref',
      sync: 'SYNCHRONIZED', observedMonoUs: m, holdoverDriftUs: 0, offsetUncertaintyUs: 0, utcMinusWallUs: 0,
      transferAsymmetryUs: 0, referenceErrorUs: 0 } };
}
const eventId = (i: number) => `${i >= 12 ? 'v2:' : ''}e${i}`;
function build(policy = 'REGULAR_SEASON_ONLY_EXPERIMENT', attemptId = 'schedule') {
  const targetStartUs = D + 22500 * S;
  const context = { mode, targetStartUs, stages: [
    { stageId: 'initial', deadlineUtcUs: D + 70 * S, budgetUs: 65 * S, roles: roles.slice(0, 1) },
    { stageId: 'remaining', deadlineUtcUs: D + 900 * S, budgetUs: 900 * S, roles: roles.slice(1) },
  ] };
  const permitId = 'permit', rootIdentity = 'root', hostId = 'host', targetId = 'fixture';
  const request = { evidenceId: 'request', sha256: sha('opaque-schedule') };
  const plan = { version: 1, limitsVersion: 1, permitId, rootIdentity, hostId, targetId, targetStartUs, policy,
    requestDigest: request.sha256, contextDigest: hash(domain('CONTEXT', context)) };
  const planDigest = hash(domain('PLAN', plan));
  const runId = hash([permitId, planDigest]);
  const clockContext = { ...context, sessionId: runId };
  const identity = { runId, targetId, planDigest, attemptId };
  const pin = { ...identity, permitId, hostId, rootIdentity, bootId: 'boot', processEpoch: 'process',
    requestDigest: request.sha256, contextDigest: plan.contextDigest };
  const expected = { ...pin, attemptNumber: 1 };
  const claim = { evidenceId: 'claim', sha256: hash(domain('CLAIM', [expected, 'claim'])) };
  const intent = { evidenceId: 'intent', sha256: hash(domain('INTENT', [expected, claim, 'intent', request, 1])) };
  const subjects = { request, body: { evidenceId: 'body', sha256: 'c'.repeat(64) },
    preparedReceipt: { evidenceId: 'receipt', sha256: 'd'.repeat(64) } };
  const history = seconds.map((t, i) => ({ observationId: `o${i}`, action: { observation: point(t * S),
    kind: i < 6 ? 'CLOCK_SAMPLE' : i === 6 || i === 8 ? 'STAGE_ENTRY' : 'EVENT',
    ...(i >= 6 ? { stageId: i <= 7 ? 'initial' : 'remaining' } : {}),
    ...(i === 7 || i > 8 ? { eventId: eventId(i), role: roles[i === 7 ? 0 : i < 11 ? i - 7 : i - 5] } : {}) } }));
  const bindings = ['PRE_ARM', 'CLAIM_ACK', 'CLAIM_READ', 'INITIAL_INTENT_ACK', 'INTENT_READ', 'SEND_CHECK', 'STAGE_ENTRY']
    .map((role, i) => {
      const subject = [null, claim, claim, intent, intent, null, null][i];
      const slots = i === 2 ? ['claim'] : i === 4 ? ['intent-id', 'intent-slot'] : [];
      return { role, actionIndex: i, observationId: `o${i}`, eventId: eventId(i), identity: { ...expected },
        subject: structuredClone(subject), acknowledgmentEventId: slots.length ? eventId(i - 1) : null,
        provenance: slots.length ? read : subject ? ack : `FIXTURE_${role}`, ...(i === 6 ? { stageId: 'initial' } : {}),
        verifiedCopies: slots.map(slot => ({ slot, rootIdentity, recordSha256: subject?.sha256 })) };
    });
  const predispatch = { mode, version: 1, encoding, goal: 'CHECK_SEND', expected: pin, identity: { ...expected }, plan,
    permits: [{ designation: 'SYNTHETIC', enabled: true, permitId, hostId, rootIdentity, planDigest, slot: 'UNUSED' }],
    history: structuredClone(history.slice(0, 8)), clockContext: structuredClone(clockContext), bindings,
    subjects: { request: { ...request }, claim, intent }, send: { actionIndex: 7, eventId: 'e7', observationId: 'o7',
      identity: { ...expected }, requestSubject: { ...request }, stageId: 'initial', preDigest: '' } };
  const anchorId = 'v2:anchor';
  const anchor = { evidenceId: anchorId, sha256: '' };
  function event(i: number, subject: typeof request, provenance?: string, acknowledgmentEventId?: string) {
    return { actionIndex: i, eventId: eventId(i), observationId: `o${i}`, role: history[i].action.role,
      identity: { ...identity }, evidenceId: subject.evidenceId, evidenceDigest: subject.sha256,
      ...(provenance ? { provenance } : {}), ...(acknowledgmentEventId ? { acknowledgmentEventId } : {}) };
  }
  const events = [event(7, request), event(9, subjects.body), event(10, subjects.preparedReceipt, ack),
    event(11, subjects.preparedReceipt, read, 'e10')];
  const anchorAcknowledgment = { ...event(12, anchor, 'FIXTURE_V2_ORIGINAL_POST_DURABILITY_ACK'),
    closureVersion: 2, origin: { ...expected } };
  const witnessedHandoff = { ...event(13, anchor, 'FIXTURE_V2_ORIGINAL_WITNESSED_HANDOFF', 'v2:e12'),
    closureVersion: 2, origin: { ...expected } };
  return { mode, version: 2, encoding, expected, anchorId, predispatch, identity, subjects, clockContext, history,
    events, anchor, anchorAcknowledgment, witnessedHandoff };
}
type Fixture = ReturnType<typeof build>;
function vectors(f: Fixture) {
  const z = f.predispatch;
  const { sessionId, ...context } = z.clockContext;
  const { runId, targetId, planDigest, attemptId } = f.identity;
  const { claim, intent, request } = z.subjects;
  const pre = domain('PRE', [z.expected, z.permits, z.plan, z.identity, z.subjects, z.clockContext,
    z.history.slice(0, 5), z.bindings.slice(0, 5)]);
  z.send.preDigest = hash(pre);
  const send = domain('SEND', [hash(pre), z.history.slice(5), z.bindings.slice(5), z.send]);
  const q = [prefixDomain, 1, encoding, [runId, targetId, planDigest, attemptId],
    [f.subjects.request, f.subjects.body, f.subjects.preparedReceipt].map(x => [x.evidenceId, x.sha256]), f.anchorId,
    f.events.map(e => [e.role, e.eventId, e.observationId, e.actionIndex, e.evidenceId, e.evidenceDigest,
      e.provenance ?? null, e.acknowledgmentEventId ?? null]), f.clockContext, f.history.slice(0, 12)];
  const a = [anchorDomain, 2, encoding, [hash(pre), hash(send), hash(q)]];
  return { context: domain('CONTEXT', context), plan: domain('PLAN', z.plan), run: [z.plan.permitId, planDigest],
    claim: domain('CLAIM', [z.identity, claim.evidenceId]), intent: domain('INTENT', [z.identity, claim, intent.evidenceId, request, 1]),
    pre, send, q, a };
}
function seal(f: Fixture) {
  const v = vectors(f);
  f.witnessedHandoff.evidenceDigest = f.anchorAcknowledgment.evidenceDigest = f.anchor.sha256 = hash(v.a);
  return { preDigest: hash(v.pre), sendDigest: hash(v.send), v1PrefixDigest: hash(v.q), anchorDigest: hash(v.a) };
}
function fixture() { const f = build(); seal(f); return f; }
const flags = { mode: 'OFFLINE_ONLY', genuineAcquisitionAuthority: false, productionActivation: false,
  actualDurabilityEstablished: false, genuineUtcAccuracyEstablished: false, fullRunQualificationEstablished: false };
const empty = { preDigest: null, sendDigest: null, v1PrefixDigest: null, anchorDigest: null };
let evaluations = 0;
afterEach(() => {
  const { assertionCalls, currentTestName } = expect.getState();
  console.info('V2_CASE', JSON.stringify([currentTestName, evaluations, assertionCalls]));
  evaluations = 0;
});
function evaluate(value?: unknown) {
  evaluations++;
  return contract.evaluateOfflineAcquisitionTranscriptV2(value);
}
function accepted(f: Fixture) {
  const copy = structuredClone(f);
  const digests = seal(copy);
  const r = evaluate(f);
  expect(r).toEqual({ ...flags, ...digests, status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'PREDISPATCH_TRANSCRIPT_BOUND',
    actionIndex: null, firstRefusal: null, clock: replay(f.clockContext, f.history.map(x => x.action)), prefixClock: prefix(f.predispatch).clock });
  return r;
}
function refused(value: unknown, reason?: string, actionIndex: number | null = null) {
  const r = evaluate(value);
  expect(r).toMatchObject({ ...flags, ...empty, status: 'REFUSED', ...(reason ? { reason, actionIndex } : {}) });
  if (r.reason !== 'CLOCK_FAULT') expect(r.firstRefusal).toEqual({ reason: r.reason, actionIndex: r.actionIndex });
  return r;
}
const audit = (originalEventId = 'e7') => ({ observationId: null, action: { kind: 'DETERMINISTIC_AUDIT', originalEventId } });
const rollback = () => ({ observationId: 'rollback', action: { kind: 'CLOCK_SAMPLE', observation: point(-1) } });
function tail(f: Fixture, ...rows: unknown[]) { return { ...f, history: [...f.history, ...rows] }; }
it('independent literal byte and digest controls', () => {
  const f = fixture();
  expect(Object.fromEntries(Object.entries(vectors(f)).map(([k, v]) => [k, [bytes(v).length, hash(v)]]))).toEqual({
    context: [463, '7d3efab9bcb5ef488711e6d557b690daa3438ee8dec22efeba7935973ba5332f'],
    plan: [389, 'f64689f55c5bc6731ffc851ab19509be9d845172aad40f320e6c528c891e99b2'],
    run: [77, '72c541c9bf82878f8dac311402ff93db54de41936cba8d82640da1b27e3b3038'],
    claim: [536, '3b8bb7a006de01c4f7c903fa2e9f85846f777242e337ed4e517461fc36f8517a'],
    intent: [740, '29ef0532186de3d4c2bc0c1e0000ba1407554eb8537bd8fbc9a8402eb4b683ea'],
    pre: [8878, 'be2bedc8df6fce69185816f40e5b1de7c2833fd0a1367afb3a96637b4ca48497'],
    send: [3724, '4b91f44e7846b5dce90e1c7f211f187ea3cd3138e99b277cb1c1b1e1cc31ecc2'],
    q: [7461, 'a97af54de4a9c0196d93d395d279cf764fbff9cd5a868c51ec6ff710bba3d979'],
    a: [281, 'abf29f56a675ae2365f385ba67e1ea059402e70cde7b2581960453b2aa40be8b'],
  });
  expect(prefix(f.predispatch)).toMatchObject({ reason: 'INITIAL_BOUND', preDigest: hash(vectors(f).pre), sendDigest: hash(vectors(f).send) });
  expect(replay(f.clockContext, f.history.map(r => r.action)).decisions[13].outcome).toBe('OFFLINE_TIMING_ELIGIBLE');
});
it('only absent input disables', () => {
  expect(evaluate()).toEqual({ ...empty, ...flags, status: 'DISABLED', reason: 'OFFLINE_FIXTURE_REQUIRED',
    firstRefusal: null, actionIndex: null, clock: null, prefixClock: null });
});
it('binds the complete fourteen-row fixture', () => { accepted(fixture()); });
it('rejects old prefix relabeled as anchor', () => {
  const f = fixture();
  f.anchor.sha256 = f.anchorAcknowledgment.evidenceDigest = f.witnessedHandoff.evidenceDigest = hash(vectors(f).q);
  refused(f, 'ANCHOR_DIGEST_MISMATCH', 12);
});
it('compares eligible nested prefix data', () => {
  const f = fixture(); f.history[5].action.observation.localResolutionUs++;
  seal(f); refused(f, 'PREFIX_MISMATCH', 5);
});
it('retains first ordinary failure through rollback', () => {
  const f = fixture(); f.predispatch.bindings[2].verifiedCopies[0].rootIdentity = 'foreign'; seal(f);
  expect(refused(tail(f, rollback()), 'CLOCK_FAULT', 14).firstRefusal).toEqual({ reason: 'CLAIM_READ_MISMATCH', actionIndex: 2 });
});
it('F6 V2: late EOF and audit cannot displace rollback', () => {
  const f = fixture();
  const late = { observationId: 'late', action: { ...f.history[9].action, eventId: 'late', observation: point(10 * S) } };
  const r = refused(tail(f, rollback(), late, audit()), 'CLOCK_FAULT', 14);
  expect(r.firstRefusal).toBeNull();
  const fault = { atIndex: 14, reason: 'WALL_CLOCK_ROLLBACK' };
  expect(r.clock?.fault).toEqual(fault);
  expect(r.clock?.decisions.slice(14)).toMatchObject([
    { index: 14, outcome: 'CLOCK_FAULT', reason: fault.reason, fault },
    { index: 15, eventId: 'late', outcome: 'CLOCK_FAULT', reason: 'STICKY_CLOCK_FAULT', fault },
    { index: 16, originalEventId: 'e7', outcome: 'CLOCK_FAULT', reason: 'STICKY_CLOCK_FAULT', fault },
  ]);
});

// One named case per mutation. Descriptor cases are intentional, not JSON clones.
function change(name: string, mutate: (f: Fixture) => void, reason?: string, i: number | null = null, rehash = false) {
  it(name, () => {
    const f = fixture(); mutate(f);
    if (rehash) seal(f);
    refused(f, reason, i);
  });
}
function leaves(value: object, path: string[] = []): string[][] {
  return Object.entries(value).flatMap(([key, v]) => v && typeof v === 'object' ? leaves(v, [...path, key]) : [[...path, key]]);
}
function alter(value: object, path: string[]) {
  for (const k of path.slice(0, -1)) value = Reflect.get(value, k);
  const key = path[path.length - 1];
  const old: unknown = Reflect.get(value, key);
  Reflect.set(value, key, typeof old === 'number' ? old + 1 : typeof old === 'string' && old.length === 64
    ? (old[0] === 'a' ? 'b' : 'a') + old.slice(1) : `${old}-other`);
}
const model = fixture();
for (const side of ['outer', 'sidecar']) {
  const pick = (f: Fixture) => side === 'outer' ? f : f.predispatch;
  for (const path of leaves(model.clockContext)) change(`${side} context ${path.join('.')}`, f => alter(pick(f).clockContext, path));
  for (let i = 0; i < 8; i++) {
    for (const path of leaves(model.history[i])) {
      const eligible = ['localResolutionUs', 'localSampleUs', 'referenceErrorUs', 'transferAsymmetryUs',
        'holdoverDriftUs', 'offsetUncertaintyUs'].includes(path[path.length - 1]);
      change(`${side} row ${i} ${path.join('.')}`, f => alter(pick(f).history[i], path),
        eligible ? 'PREFIX_MISMATCH' : undefined, i, true);
    }
    change(`${side} extra wrapper ${i}`, f => Object.assign(pick(f).history[i], { hidden: 1 }), 'INVALID_INPUT', i);
    change(`${side} delete ${i}`, f => pick(f).history.splice(i, 1));
    change(`${side} insert ${i}`, f => pick(f).history.splice(i, 0, structuredClone(pick(f).history[i])));
    change(`${side} swap ${i}`, f => {
      const a = pick(f).history, j = (i + 2) % 8;
      [a[i], a[j]] = [a[j], a[i]];
    });
  }
}
for (let i = 0; i < 8; i++) {
  change(`coherent raw substitution broken binding ${i}`, f => {
    f.history[i].observationId = f.predispatch.history[i].observationId = 'substituted';
  }, undefined, i, true);
  change(`reindex P ${i}`, f => { (i === 7 ? f.predispatch.send : f.predispatch.bindings[i]).actionIndex++; }, undefined, i, true);
}
for (const path of leaves(model.expected)) {
  for (const key of ['expected', 'anchorAcknowledgment', 'witnessedHandoff'] as const) {
    change(`${key} ${path}`, f => alter(key === 'expected' ? f.expected : f[key].origin, path), 'IDENTITY_MISMATCH',
      key === 'expected' ? null : key === 'anchorAcknowledgment' ? 12 : 13);
  }
  for (let i = 0; i < 8; i++) change(`P identity ${i} ${path}`, f => {
    alter((i === 7 ? f.predispatch.send : f.predispatch.bindings[i]).identity, path);
  }, undefined, i, true);
}
for (const path of leaves(model.identity)) change(`outer scope ${path}`, f => alter(f.identity, path), 'IDENTITY_MISMATCH');
for (const [i, e] of [...model.events, model.anchorAcknowledgment, model.witnessedHandoff].entries()) {
  for (const path of leaves(e).filter(p => p[0] !== 'origin')) change(`event ${i} ${path.join('.')}`, f => {
    alter([...f.events, f.anchorAcknowledgment, f.witnessedHandoff][i], path);
  }, undefined, e.actionIndex, i < 4);
}
for (const path of leaves(model.subjects)) change(`subject ${path.join('.')}`, f => alter(f.subjects, path), undefined, null, true);
for (const [i, slot] of [[2, 0], [4, 0], [4, 1]]) for (const key of ['rootIdentity', 'slot', 'recordSha256']) {
  change(`rehashed copy ${i}.${slot}.${key}`, f => alter(f.predispatch.bindings[i].verifiedCopies[slot], [key]),
    i === 2 ? 'CLAIM_READ_MISMATCH' : 'INTENT_READ_MISMATCH', i, true);
}
change('short reservation', f => f.predispatch.bindings[4].verifiedCopies.pop(), 'INTENT_READ_MISMATCH', 4, true);
change('stale PRE', f => { f.predispatch.send.preDigest = '0'.repeat(64); }, 'PRE_DIGEST_MISMATCH', 7);
change('prefix not send', f => { f.predispatch.goal = 'CHECK_PREFIX'; }, 'PREFIX_REFUSED');
change('permit spent', f => { f.predispatch.permits[0].slot = 'USED'; }, 'PERMIT_NOT_UNIQUE_OR_UNUSED', null, true);
change('old closure provenance', f => { f.anchorAcknowledgment.provenance = ack; }, 'BINDING_MISMATCH', 12);
change('receipt ack reused', f => { f.witnessedHandoff.acknowledgmentEventId = 'e10'; }, 'BINDING_MISMATCH', 13);
change('old event namespace', f => { f.history[13].action.eventId = f.witnessedHandoff.eventId = 'e13'; }, 'BINDING_MISMATCH', 13);
change('duplicate sidecar event', f => { f.events[1].eventId = f.history[9].action.eventId = 'e0'; }, 'DUPLICATE_IDENTITY', 9, true);
change('duplicate subject', f => { f.subjects.body.evidenceId = 'claim'; }, 'DUPLICATE_IDENTITY');
change('duplicate observation', f => { f.history[8].observationId = 'o0'; }, 'DUPLICATE_IDENTITY', 8, true);
change('context role order', f => f.clockContext.stages[1].roles.reverse(), 'CONTEXT_MISMATCH');
change('stage order', f => f.clockContext.stages.reverse(), 'CONTEXT_MISMATCH');
change('remaining stage reset', f => { f.history[8].action.stageId = 'initial'; }, 'CLOCK_ACTION_REFUSED', 8, true);
change('borrow initial stage', f => { f.history[9].action.stageId = 'initial'; }, 'CLOCK_ACTION_REFUSED', 9, true);
change('wrong remaining role', f => { f.history[9].action.role = 'REQUEST_SEND'; }, 'CLOCK_ASSOCIATION_MISMATCH', 9, true);
change('missing stage', f => f.history.splice(8, 1), 'CLOCK_ACTION_REFUSED', 8);
change('no raw original', f => Reflect.deleteProperty(f.history[10].action, 'observation'), 'CLOCK_ACTION_REFUSED', 10);
for (const [policy, attempt, reason] of [['ALL', 'schedule', 'PLAN_MISMATCH'], ['REGULAR_SEASON_ONLY_EXPERIMENT', 'feed', 'IDENTITY_MISMATCH']]) {
  it(`fully rehashed invalid ${reason}`, () => { const f = build(policy, attempt); seal(f); refused(f, reason); });
}
for (let i = 0; i < 14; i++) {
  const reason = i === 10 ? 'ORIGINAL_ACK_MISSING' : i === 12 ? 'ANCHOR_ACK_MISSING' : i === 13 ? 'HANDOFF_MISSING' : 'MISSING_ORIGINAL';
  change(`cut before ${i}`, f => f.history.splice(i), reason, i);
  if (i === 10 || i >= 12) {
    const key = i === 12 ? 'anchorAcknowledgment' : 'witnessedHandoff';
    change(`null evidence ${i}`, f => i === 10 ? Reflect.set(f.events, 2, null) : Reflect.set(f, key, null), reason, i);
    change(`absent evidence ${i}`, f => i === 10 ? Reflect.deleteProperty(f.events, 2) : Reflect.deleteProperty(f, key), 'INVALID_INPUT');
    change(`malformed evidence ${i}`, f => Reflect.deleteProperty(i === 10 ? f.events[2] : f[key], 'role'), 'INVALID_INPUT', i);
  }
}

function move(f: Fixture, i: number, t: number, radius = 0) {
  f.history[i].action.observation = point(t, radius);
  if (i < 8) f.predispatch.history[i].action.observation = point(t, radius);
}
function timed(f: Fixture, pass: boolean, reason: string, i: number) {
  seal(f);
  if (pass) accepted(f); else refused(f, reason, i);
}
for (const delta of [-1, 0, 1]) {
  for (const [i, low, high] of [[0, -20, -15], [1, -15, -10], [2, -15, -10], [3, -10, -2], [4, -10, -2]]) {
    for (const lower of [true, false]) it(`PRE ${i} lower=${lower} ${delta}`, () => {
      const f = fixture();
      if (lower && i % 2 === 0 && i > 0) move(f, i - 1, low * S);
      if (!lower && i >= 3) move(f, 2, -10 * S - 2);
      if (!lower && i % 2) move(f, i + 1, high * S - (i === 1 ? 1 : 4));
      move(f, i, (lower ? low : high) * S + delta + (lower ? 10 : -10), 10);
      timed(f, lower ? delta >= 0 : delta < 0, 'PRE_DEADLINE', i);
    });
  }
  for (const i of [1, 2, 3, 4]) it(`worst bracket budget ${i} ${delta}`, () => {
    const f = fixture();
    if (i < 3) move(f, 0, -19 * S);
    const end = (i < 3 ? -11 : -5) * S + delta;
    if (i % 2) move(f, i + 1, end + 5);
    move(f, i, end - 10);
    for (const row of [f.history[i], f.predispatch.history[i]]) {
      row.action.observation.monoAfterUs += 10;
      row.action.observation.reference.holdoverDriftUs = 1;
    }
    timed(f, delta < 0 && i % 2 === 0, 'PRE_BUDGET', delta < 0 && i % 2 ? i + 1 : i);
  });
  for (const i of [5, 6, 7]) for (const lower of [true, false]) it(`dispatch ${i} lower=${lower} ${delta}`, () => {
    const f = fixture();
    for (let j = 5; j <= 7; j++) {
      const width = (lower ? j - 4 : 8 - j) * 100;
      move(f, j, (lower ? width : 5 * S - width) + (j === i ? delta : 0), width);
    }
    move(f, 8, 6 * S); for (let j = 9; j <= 13; j++) move(f, j, (j - 2) * S);
    timed(f, lower ? delta >= 0 : delta <= 0, i === 7 ? 'CLOCK_ACTION_REFUSED' : 'DISPATCH_WINDOW', i);
  });
  for (const i of [5, 7]) it(`point window ${i} ${delta}`, () => {
    const f = fixture(); move(f, i, (i === 5 ? 0 : 5 * S) + delta);
    if (i === 7) for (let j = 8; j <= 13; j++) move(f, j, (j - 2) * S);
    timed(f, i === 5 ? delta >= 0 : delta <= 0, i === 5 ? 'DISPATCH_WINDOW' : 'CLOCK_ACTION_REFUSED', i);
  });
  it(`direct dispatch lower ${delta}`, () => {
    const f = fixture(); move(f, 6, -1 * S); move(f, 7, delta);
    expect(replay(f.clockContext, f.history.slice(6, 8).map(r => r.action)).decisions[1].reason)
      .toBe(delta < 0 ? 'DISPATCH_INTERVAL_TOO_EARLY' : 'EVENT_TIMING_ELIGIBLE');
  });
  for (const elapsed of [true, false]) it(`direct remaining stage elapsed=${elapsed} ${delta}`, () => {
    const f = fixture(), policy = f.clockContext.stages[1];
    if (elapsed) policy.budgetUs = 65 * S; else policy.deadlineUtcUs = D + 69 * S;
    move(f, 9, 69 * S + delta);
    expect(replay(f.clockContext, f.history.slice(0, 10).map(r => r.action)).decisions[9].reason).toBe(delta < 0
      ? 'EVENT_TIMING_ELIGIBLE' : elapsed ? 'AT_OR_AFTER_STAGE_ELAPSED_BUDGET' : 'AT_OR_AFTER_STAGE_ABSOLUTE_DEADLINE');
    // Moving only EOF leaves the original receipt at +6s: the full replay
    // must retain that rollback, even though the context already differs.
    const adverse = refused(f, 'CLOCK_FAULT', 10);
    expect(adverse.firstRefusal).toEqual({ reason: 'CONTEXT_MISMATCH', actionIndex: null });
    expect(adverse.clock?.fault).toEqual({ reason: 'WALL_CLOCK_ROLLBACK', atIndex: 10 });
    for (let j = 10; j <= 13; j++) move(f, j, (60 + j) * S);
    seal(f);
    refused(f, 'CONTEXT_MISMATCH');
  });
  for (let i = 8; i <= 13; i++) it(`cutoff ${i} ${delta}`, () => {
    const f = fixture(); move(f, i, 900 * S + delta); seal(f);
    const r = i === 13 && delta < 0 ? accepted(f) : refused({ ...f, history: f.history.slice(0, i + 1) },
      delta >= 0 ? 'CLOCK_ACTION_REFUSED' : i === 9 ? 'ORIGINAL_ACK_MISSING' : i === 11 ? 'ANCHOR_ACK_MISSING'
        : i === 12 ? 'HANDOFF_MISSING' : 'MISSING_ORIGINAL', delta >= 0 ? i : i + 1);
    expect(r.clock?.decisions[i].reason).toBe(delta >= 0 ? 'AT_OR_AFTER_SCIENTIFIC_CUTOFF'
      : i === 8 ? 'STAGE_ENTRY_TIMING_ELIGIBLE' : 'EVENT_TIMING_ELIGIBLE');
  });
  for (const i of [8, 9, 12, 13]) it(`bracket gap ${i} ${delta}`, () => {
    const f = fixture(); move(f, i, seconds[i - 1] * S + delta);
    timed(f, delta > 0, delta < 0 ? 'CLOCK_FAULT' : 'CAUSAL_ORDER', i);
  });
}
for (const test of ['REFERENCE_STALE', 'HOLDOVER_ALLOWANCE_TOO_SMALL', 'PREVIOUS_ELAPSED_DIVERGENCE', 'FIRST_ELAPSED_DIVERGENCE']) {
  it(test, () => {
    const f = fixture(); const o = f.history[11].action.observation;
    if (test === 'REFERENCE_STALE') o.reference.observedMonoUs -= 31 * S;
    else if (test === 'HOLDOVER_ALLOWANCE_TOO_SMALL') o.reference.observedMonoUs--;
    else {
      o.wallUnixUs++;
      if (test === 'FIRST_ELAPSED_DIVERGENCE') f.history[10].action.observation.localSampleUs++;
    }
    expect(refused(f, 'CLOCK_FAULT', 11).clock?.fault).toEqual({ atIndex: 11, reason: test });
  });
}
for (const which of ['prefix', 'full wins', 'unreadable', 'earlier full']) it(`divergence ${which}`, () => {
  const f = fixture(); f.predispatch.history[2].action.observation = point(-18 * S);
  if (which === 'earlier full') f.history[1].action.observation.suspension = 'UNKNOWN';
  if (which === 'unreadable') Reflect.deleteProperty(f.history[9], 'action');
  const r = refused(which === 'full wins' ? tail(f, rollback()) : f, 'CLOCK_FAULT',
    which === 'full wins' ? 14 : which === 'earlier full' ? 1 : 2);
  expect(r.prefixClock).toEqual(prefix(f.predispatch).clock);
  expect(r.prefixClock?.fault).toEqual({ reason: 'WALL_CLOCK_ROLLBACK', atIndex: 2 });
  expect(r.firstRefusal).toEqual(which === 'unreadable' ? { reason: 'INVALID_INPUT', actionIndex: 9 } : null);
  if (which === 'unreadable') expect(r.clock).toBeNull();
  else expect(r.clock?.fault?.atIndex).toBe(which === 'prefix' ? undefined : r.actionIndex);
});
for (const issue of ['wrapper', 'prefix', 'raw', 'global', 'none']) it(`ordinary vs sticky ${issue}`, () => {
  const f = fixture();
  if (issue !== 'none') Reflect.set(f.history[3], 'action', null);
  if (issue === 'wrapper' || issue === 'prefix') f.predispatch.bindings[3].provenance = 'PREPARED';
  if (issue === 'wrapper') Object.assign(f.history[3], { extra: true });
  if (issue === 'global') f.version = 1;
  const input = tail(f, rollback(), { observationId: 'bad', action: undefined }, audit());
  const r = refused(input, 'CLOCK_FAULT', 14);
  expect(r.firstRefusal).toEqual(issue === 'none' ? null : { actionIndex: issue === 'global' ? null : 3,
    reason: issue === 'prefix' ? 'INTENT_ACK_REQUIRED' : issue === 'raw' ? 'CLOCK_ACTION_REFUSED' : 'INVALID_INPUT' });
  expect(r.clock).toEqual(replay(f.clockContext, input.history.map(row => row && typeof row === 'object' && Reflect.get(row, 'action'))));
  expect(r.clock?.decisions[15]).toMatchObject({ reason: 'INVALID_ACTION', outcome: 'OFFLINE_TIMING_REJECTED', fault: r.clock?.fault });
  expect(r.clock?.decisions[16].reason).toBe('STICKY_CLOCK_FAULT');
});
it('wrapper error at fault slot retained', () => {
  expect(refused(tail(fixture(), { ...rollback(), extra: 1 }), 'CLOCK_FAULT', 14).firstRefusal)
    .toEqual({ reason: 'INVALID_INPUT', actionIndex: 14 });
});
it('earlier outer error before later prefix error', () => {
  const f = fixture(); f.history[1].action.observation.localSampleUs++; f.predispatch.bindings[2].verifiedCopies = [];
  refused(f, 'PREFIX_MISMATCH', 1);
});
for (const role of roles) it(`extra event ${role}`, () => {
  const f = fixture();
  const extra = { observationId: 'extra', action: { kind: 'EVENT', eventId: 'extra', role,
    stageId: role === 'INITIAL_SEND' ? 'initial' : 'remaining', observation: point(10 * S) } };
  refused(tail(f, extra), role === 'INITIAL_SEND' ? 'CLOCK_ACTION_REFUSED' : 'UNBOUND_ORIGINAL_EVENT', 14);
});
for (const id of ['e7', 'fresh']) it(`retry after rejected dispatch ${id}`, () => {
  const f = fixture(); move(f, 7, 5 * S + 1);
  const retry = { ...f.history[7].action, eventId: id, observation: point(6 * S) };
  const history = [...f.history.slice(0, 8), { observationId: 'retry', action: retry }];
  expect(refused({ ...f, history }, 'CLOCK_ACTION_REFUSED', 7).clock?.decisions[8].reason)
    .toBe(id === 'e7' ? 'EVENT_ID_ALREADY_SEEN' : 'INITIAL_DISPATCH_ALREADY_SUBMITTED');
});
it('extra sample', () => { refused(tail(fixture(), { observationId: 'last', action: { kind: 'CLOCK_SAMPLE',
  observation: point(10 * S) } }), 'UNBOUND_ACTION', 14); });
it('early audit', () => {
  const f = fixture(); refused({ ...f, history: [...f.history.slice(0, 8), audit(), ...f.history.slice(8)] }, 'INVALID_AUDIT', 8);
});
it('unknown audit', () => { refused(tail(fixture(), audit('e1')), 'CLOCK_ACTION_REFUSED', 14); });
for (const n of [1, 114, 115]) it(`audit tail ${n}`, () => {
  const f = fixture(); const x = tail(f, ...Array.from({ length: n }, () => audit()));
  if (n > 114) expect(refused(x, 'INVALID_INPUT').clock).toBeNull();
  else {
    const r = evaluate(x);
    expect(r).toMatchObject({ ...flags, ...seal(f), status: 'ACCEPTED_OFFLINE_FIXTURE' });
    expect(r.clock?.decisions).toHaveLength(n + 14);
    expect(r.clock?.decisions.at(-1)?.outcome).toBe('AUDIT_ONLY');
  }
});

for (const key of ['history', 'slot', 'action', 'observation', 'binding', 'prefix', 'serialization']) it(`getter ${key}`, () => {
  const f = fixture(); let calls = 0;
  const trap = (obj: object, name: string) => Object.defineProperty(obj, name, { get() { calls++; throw Error(name); } });
  if (key === 'history') trap(f, key);
  if (key === 'slot') trap(f.history, '1');
  if (key === 'action' || key === 'observation') trap(key === 'action' ? f.history[1] : f.history[1].action, key);
  if (key === 'binding') trap(f.events[2], 'provenance');
  if (key === 'prefix') trap(f.predispatch.bindings[2], 'subject');
  if (key === 'serialization') trap(f.subjects.request, 'toJSON');
  const r = refused(f);
  expect(calls).toBe(0);
  if (['history', 'slot', 'action'].includes(key)) {
    expect(r.clock).toBeNull(); expect(r.actionIndex).toBe(key === 'history' ? null : 1);
  } else expect(r.clock?.decisions).toHaveLength(14);
});
change('symbol record', f => Reflect.set(f, Symbol(), 1), 'INVALID_INPUT');
change('symbol array', f => Reflect.set(f.history, Symbol(), 1), 'INVALID_INPUT');
change('hidden extra', f => Object.defineProperty(f.events[2], 'extra', { value: null }), 'INVALID_INPUT', 10);
change('sparse', f => Reflect.deleteProperty(f.history, 6), 'INVALID_INPUT', 6);
change('custom array', f => Object.setPrototypeOf(f.history, null), 'INVALID_INPUT');
change('inherited', f => { Object.setPrototypeOf(f, { version: 2 }); Reflect.deleteProperty(f, 'version'); }, 'INVALID_INPUT');
change('cycle', f => Reflect.set(f.anchorAcknowledgment, 'origin', f), 'IDENTITY_MISMATCH', 12);
change('unknown digest', f => Object.assign(f, { v1PrefixDigest: hash(vectors(f).q) }), 'INVALID_INPUT');
change('encoding', f => { f.encoding = 'UTF16'; }, 'INVALID_INPUT');
change('invalid context', f => { f.clockContext.stages = []; }, 'CLOCK_INPUT_REFUSED');
change('wrong envelope version', f => { f.version = 1; }, 'INVALID_INPUT');
change('missing context', f => Reflect.set(f, 'clockContext', undefined), 'INVALID_INPUT');
change('raw undefined', f => Reflect.set(f.history[8], 'action', undefined), 'CLOCK_ACTION_REFUSED', 8);
for (const value of [Infinity, NaN, 1.5, 2 ** 53, '12', null, undefined, true]) {
  change(`invalid index ${String(value)}`, f => Reflect.set(f.anchorAcknowledgment, 'actionIndex', value), 'INVALID_INPUT', 12);
}
for (const [i, value] of ['v2:', 'v2:-', 'v2:anchor\n', 'v2:' + 'a'.repeat(62), 'v1:anchor'].entries()) {
  change(`invalid reserved id ${i}`, f => { f.anchorId = f.anchor.evidenceId = value; }, 'SUBJECT_MISMATCH');
}
it('canonical order, hidden data, null prototype and negative zero', () => {
  const f = fixture(); const row = f.history[5];
  row.action.observation.localResolutionUs = -0;
  Object.defineProperty(row, 'observationId', { enumerable: false });
  Object.defineProperty(f.predispatch.history, '1', { enumerable: false });
  Object.setPrototypeOf(f.expected, null);
  const r = evaluate(Object.fromEntries(Object.entries(f).reverse()));
  expect(r).toMatchObject({ ...flags, ...seal(fixture()), status: 'ACCEPTED_OFFLINE_FIXTURE' });
});
for (const fault of [true, false]) it(`no aliases frozen input fault=${fault}`, () => {
  const f = fixture(); if (fault) f.history[13].action.observation = point(-1);
  const before = structuredClone(f); const inputs = new Set<object>();
  function walk(x: unknown, input: boolean): boolean {
    if (x === null || typeof x !== 'object') return typeof x !== 'function';
    if (input) { inputs.add(x); Object.freeze(x); }
    else if (inputs.has(x) || !Object.isFrozen(x) || x instanceof Date || x instanceof Map || x instanceof Set) return false;
    return Object.values(x).every(child => walk(child, input));
  }
  expect(walk(f, true)).toBe(true);
  const r = fault ? refused(f, 'CLOCK_FAULT', 13) : accepted(f);
  expect(walk(r, false)).toBe(true); expect(f).toEqual(before);
});
for (const what of ['anchor', 'ack', 'sidecar']) it(`dependency graph ${what}`, () => {
  const f = fixture(); const before = seal(f);
  if (what === 'anchor') {
    f.anchor.evidenceId = f.anchorId = f.anchorAcknowledgment.evidenceId = f.witnessedHandoff.evidenceId = 'v2:' + 'z'.repeat(61);
  } else if (what === 'ack') {
    f.anchorAcknowledgment.eventId = f.history[12].action.eventId = f.witnessedHandoff.acknowledgmentEventId = 'v2:new';
  } else f.predispatch.bindings[0].eventId = 'replacement';
  seal(f); const r = accepted(f);
  expect(r.v1PrefixDigest === before.v1PrefixDigest).toBe(what !== 'anchor');
  expect(r.preDigest === before.preDigest).toBe(what !== 'sidecar');
  expect(r.sendDigest === before.sendDigest).toBe(what !== 'sidecar');
  expect(r.anchorDigest === before.anchorDigest).toBe(what === 'ack');
});
for (const variant of ['domain', 'version', 'encoding', 'nesting', 'swap', 'ack', 'self', 'no remaining']) {
  change(`wrong vector ${variant}`, f => {
    const v = vectors(f); const p = hash(v.pre), s = hash(v.send);
    const q = variant === 'no remaining' ? hash([...v.q.slice(0, -1), f.history.slice(0, 12).filter((_, i) => i !== 8)]) : hash(v.q);
    const triple = variant === 'swap' ? [s, p, q] : [p, s, q];
    const data: unknown[] = [variant === 'domain' ? prefixDomain : anchorDomain, variant === 'version' ? 1 : 2,
      variant === 'encoding' ? 'ASCII' : encoding, ...(variant === 'nesting' ? triple : [triple])];
    if (variant === 'ack') data.push(f.history[12]);
    if (variant === 'self') data.push(f.anchor.sha256);
    f.witnessedHandoff.evidenceDigest = f.anchorAcknowledgment.evidenceDigest = f.anchor.sha256 = hash(data);
  }, 'ANCHOR_DIGEST_MISMATCH', 12);
}

it('separate original V1 oracle with its own five-row prefix and observations', () => {
  const dispatch = 1_800_000_000_000_000;
  const identity = { runId: 'run-1', targetId: 'game-123', planDigest: 'a'.repeat(64), attemptId: 'attempt-1' };
  const clockContext = { mode, sessionId: identity.runId, targetStartUs: dispatch + 22500 * S,
    stages: [{ stageId: 'stage', roles, deadlineUtcUs: dispatch + 900 * S + 100, budgetUs: 900 * S }] };
  const subject = (evidenceId: string, c: string) => ({ evidenceId, sha256: c.repeat(64) });
  const subjects = { request: subject('request', 'b'), body: subject('body', 'c'), preparedReceipt: subject('receipt', 'd') };
  const history = Array.from({ length: 7 }, (_, i) => {
    const m = 10000 + i - 1;
    const observation = { ...point(0), monoBeforeUs: m, monoAfterUs: m, wallUnixUs: dispatch + i - 1,
      reference: { ...point(0).reference, healthEpoch: 'epoch', observedMonoUs: m } };
    return { observationId: i ? `observation-${i}` : 'stage-entry', action: { observation, stageId: 'stage',
      ...(i ? { kind: 'EVENT', eventId: `event-${i}`, role: roles[[0, 0, 2, 3, 6, 7, 8][i]] } : { kind: 'STAGE_ENTRY' }) } };
  });
  function bind(i: number, s: typeof subjects.body, provenance?: string, reference?: string) {
    const action = history[i].action;
    if (!('role' in action)) throw new Error('Expected V1 event');
    return { role: action.role, identity, observationId: history[i].observationId, actionIndex: i,
      evidenceId: s.evidenceId, evidenceDigest: s.sha256, eventId: `event-${i}`, ...(provenance ? { provenance } : {}),
      ...(reference ? { acknowledgmentEventId: reference } : {}) };
  }
  const events = [bind(1, subjects.request), bind(2, subjects.body), bind(3, subjects.preparedReceipt, ack),
    bind(4, subjects.preparedReceipt, read, 'event-3')];
  const digest = hash([prefixDomain, 1, encoding, Object.values(identity), Object.values(subjects).map(s => Object.values(s)),
    'anchor', events.map(e => [e.role, e.eventId, e.observationId, e.actionIndex, e.evidenceId, e.evidenceDigest,
      e.provenance ?? null, e.acknowledgmentEventId ?? null]), clockContext, history.slice(0, 5)]);
  const anchor = { evidenceId: 'anchor', sha256: digest };
  const result = legacy({ mode, version: 1, encoding, identity, subjects, history, events, clockContext, anchor,
    anchorAcknowledgment: bind(5, anchor, ack), witnessedHandoff: bind(6, anchor, 'FIXTURE_ORIGINAL_WITNESSED_HANDOFF', 'event-5') });
  expect(result).toEqual({ ...flags, status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'TRANSCRIPT_BOUND', actionIndex: null,
    clock: replay(clockContext, history.map(r => r.action)), anchorDigest: digest });
});
it('fixed AST and no application, script or package consumers', () => {
  const stem = 'mlb-genuine-acquisition-transcript-v2-contract';
  const filename = `src/prediction/mlb/${stem}.ts`;
  const text = readFileSync(filename, 'utf8');
  const tree = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
  expect(Object.keys(contract)).toEqual(['evaluateOfflineAcquisitionTranscriptV2']);
  expect(tree.statements.filter(ts.isImportDeclaration).map(n => n.moduleSpecifier.getText(tree))).toEqual([
    "'node:crypto'", "'./mlb-genuine-acquisition-clock-contract'", "'./mlb-genuine-acquisition-predispatch-contract'",
  ]);
  const violations: string[] = [];
  function visit(node: ts.Node) {
    if (node.kind === ts.SyntaxKind.ImportKeyword || ts.isNonNullExpression(node) || ts.isExportDeclaration(node)
      || (ts.isIdentifier(node) && /^(Date|process|performance|fetch|globalThis|random|require|eval|Function|setTimeout|setInterval|WebSocket|XMLHttpRequest)$/.test(node.text))) {
      violations.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  function scan(path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = `${path}/${entry.name}`;
      if (entry.isDirectory()) scan(file);
      else if (entry.isFile() && file !== filename && /\.(?:[cm]?[jt]sx?|json)$/.test(file)
        && readFileSync(file, 'utf8').includes(stem)) violations.push(file);
    }
  }
  scan('src'); scan('scripts');
  expect(violations).toEqual([]);
  expect(readFileSync('package.json', 'utf8')).not.toContain(stem);
  expect(sha(readFileSync(filename.replace('-v2-', '-'), 'utf8'))).toBe('0511763069404f09b500a3fd3a4f639f76f2cf2e015caecc21ff2ffeff3573b2');
});
