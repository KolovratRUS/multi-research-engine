import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';
import * as contract from '../../../src/prediction/mlb/mlb-genuine-acquisition-transcript-contract';
import type { OfflineClockEventRole } from '../../../src/prediction/mlb/mlb-genuine-acquisition-clock-contract';

const dispatch = 1_800_000_000_000_000;
const windowUs = 900_000_000;
const roles: OfflineClockEventRole[] = ['INITIAL_SEND', 'REQUEST_SEND', 'DECODED_EOF', 'ORIGINAL_DURABILITY_ACK',
  'POPULATION_LOCK_ACK', 'INTENT_ACK', 'DEPENDENCY_READ_BACK', 'FINAL_TRANSCRIPT_ANCHOR_ACK', 'ORIGINAL_WITNESSED_HANDOFF'];
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const observation = (delta: number) => ({
  wallUnixUs: dispatch + delta, monoBeforeUs: 10_000 + delta, monoAfterUs: 10_000 + delta,
  bootId: 'boot', suspension: 'NONE', discontinuity: 'NONE', localSampleUs: 0, localResolutionUs: 0,
  reference: { referenceId: 'ref', healthEpoch: 'epoch', bootId: 'boot', sync: 'SYNCHRONIZED', observedMonoUs: 10_000 + delta,
    utcMinusWallUs: 0, offsetUncertaintyUs: 0, referenceErrorUs: 0, transferAsymmetryUs: 0, holdoverDriftUs: 0 },
});

const identity = { runId: 'run-1', targetId: 'game-123', planDigest: 'a'.repeat(64), attemptId: 'attempt-1' };
const subject = (evidenceId: string, hex: string) => ({ evidenceId, sha256: hex.repeat(64) });
const request = subject('request', 'b');
const body = subject('body', 'c');
const receipt = subject('receipt', 'd');
type Binding = { role: OfflineClockEventRole; actionIndex: number; eventId: string; observationId: string;
  identity: typeof identity; evidenceId: string; evidenceDigest: string; provenance?: string; acknowledgmentEventId?: string };
function binding(role: OfflineClockEventRole, actionIndex: number, evidence: typeof receipt, ids: typeof identity): Binding {
  return { role, actionIndex, eventId: `event-${actionIndex}`, observationId: `observation-${actionIndex}`,
    identity: { ...ids }, evidenceId: evidence.evidenceId, evidenceDigest: evidence.sha256 };
}
function original(b: ReturnType<typeof binding>, delta: number) {
  return { observationId: b.observationId,
    action: { kind: 'EVENT', role: b.role, eventId: b.eventId, stageId: 'stage', observation: observation(delta) } };
}
function sample(delta: number) { return { observationId: `sample-${delta}`, action: { kind: 'CLOCK_SAMPLE', observation: observation(delta) } }; }
function audit(eventId: string) { return { observationId: null, action: { kind: 'DETERMINISTIC_AUDIT', originalEventId: eventId } }; }

// Independent reference encoding: build positional vectors from fixture constants,
// and specify the clock-data key order here, without calling the tested module.
function prefixDigest(f: ReturnType<typeof build>) {
  const { clockContext: ctx, history, events, subjects, anchor, identity: ids } = f;
  const clockFields = [
    'action', 'bootId', 'budgetUs', 'deadlineUtcUs', 'discontinuity', 'eventId', 'healthEpoch', 'holdoverDriftUs', 'kind',
    'localResolutionUs', 'localSampleUs', 'mode', 'monoAfterUs', 'monoBeforeUs', 'observation', 'observationId',
    'observedMonoUs', 'offsetUncertaintyUs', 'reference', 'referenceErrorUs', 'referenceId', 'role', 'roles',
    'sessionId', 'stageId', 'stages', 'suspension', 'sync', 'targetStartUs', 'transferAsymmetryUs', 'utcMinusWallUs', 'wallUnixUs',
  ];
  // Serialize clock records separately to use the specified global key order.
  const canonicalClock = (v: unknown) => JSON.parse(JSON.stringify(v, clockFields));
  return sha(JSON.stringify(['MLB_OFFLINE_ACQUISITION_TRANSCRIPT_PREFIX', 1, 'UTF8_JSON_SHA256',
    [ids.runId, ids.targetId, ids.planDigest, ids.attemptId],
    [subjects.request, subjects.body, subjects.preparedReceipt].map((s) => [s.evidenceId, s.sha256]), anchor.evidenceId,
    events.map((e) => [e.role, e.eventId, e.observationId, e.actionIndex, e.evidenceId, e.evidenceDigest,
      'provenance' in e ? e.provenance : null, 'acknowledgmentEventId' in e ? e.acknowledgmentEventId : null]),
    canonicalClock(ctx), canonicalClock(history.slice(0, 5)),
  ]));
}
function build(ids = identity) {
  const initial = binding('INITIAL_SEND', 1, request, ids);
  const eof = binding('DECODED_EOF', 2, body, ids);
  const ack = { ...binding('ORIGINAL_DURABILITY_ACK', 3, receipt, ids), provenance: 'FIXTURE_ORIGINAL_POST_DURABILITY_ACK' };
  const read = { ...binding('DEPENDENCY_READ_BACK', 4, receipt, ids), provenance: 'FIXTURE_DETERMINISTIC_READ_BACK',
    acknowledgmentEventId: ack.eventId };
  const anchor = subject('anchor', '0');
  const anchorAcknowledgment = { ...binding('FINAL_TRANSCRIPT_ANCHOR_ACK', 5, anchor, ids),
    provenance: 'FIXTURE_ORIGINAL_POST_DURABILITY_ACK' };
  const witnessedHandoff = { ...binding('ORIGINAL_WITNESSED_HANDOFF', 6, anchor, ids),
    provenance: 'FIXTURE_ORIGINAL_WITNESSED_HANDOFF', acknowledgmentEventId: anchorAcknowledgment.eventId };
  return { mode: 'OFFLINE_FIXTURE', version: 1, encoding: 'UTF8_JSON_SHA256', identity: { ...ids },
    subjects: { request: { ...request }, body: { ...body }, preparedReceipt: { ...receipt } },
    clockContext: { mode: 'OFFLINE_FIXTURE', sessionId: ids.runId, targetStartUs: dispatch + 22_500_000_000,
      stages: [{ stageId: 'stage', deadlineUtcUs: dispatch + windowUs + 100, budgetUs: windowUs, roles: [...roles] }] },
    history: [{ observationId: 'stage-entry', action: { kind: 'STAGE_ENTRY', stageId: 'stage', observation: observation(-1) } },
      original(initial, 0), original(eof, 1), original(ack, 2), original(read, 3),
      original(anchorAcknowledgment, 4), original(witnessedHandoff, 5)],
    events: [initial, eof, ack, read], anchor, anchorAcknowledgment, witnessedHandoff,
  };
}
function fixture(ids = identity) {
  const f = build(ids);
  f.anchor.sha256 = prefixDigest(f);
  f.anchorAcknowledgment.evidenceDigest = f.witnessedHandoff.evidenceDigest = f.anchor.sha256;
  return f;
}
type Fixture = ReturnType<typeof fixture>;
function item<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error(`Missing test item at ${index}`);
  return value;
}
function eventAction(f: Fixture, index: number) {
  const { action } = item(f.history, index);
  if (!('role' in action) || action.role === undefined) throw new Error(`Expected event at ${index}`);
  return action;
}
const evaluate = contract.evaluateOfflineAcquisitionTranscript;
const refusal = (value: unknown, reason: string) => expect(evaluate(value)).toMatchObject({ status: 'REFUSED', reason });
const boundary = { genuineAcquisitionAuthority: false, productionActivation: false, actualDurabilityEstablished: false,
  genuineUtcAccuracyEstablished: false, fullRunQualificationEstablished: false };

it('defaults disabled and refuses unsupported modes', () => {
  expect(evaluate()).toMatchObject({ status: 'DISABLED', reason: 'OFFLINE_FIXTURE_REQUIRED', ...boundary });
  for (const mode of ['LIVE', '', false, undefined]) refusal({ ...fixture(), mode }, 'INVALID_INPUT');
});
it('accepts only a coherent bounded fixture and exposes no authority', () => {
  const f = fixture();
  expect(evaluate(f)).toMatchObject({ status: 'ACCEPTED_OFFLINE_FIXTURE', reason: 'TRANSCRIPT_BOUND', ...boundary,
    anchorDigest: f.anchor.sha256, clock: { fault: null } });
  expect(Object.keys(contract)).toEqual(['evaluateOfflineAcquisitionTranscript']);
});
it('is deterministic, does not mutate evidence, and returns frozen diagnostics', () => {
  const f = fixture();
  Object.freeze(f.identity);
  Object.freeze(f.history);
  const before = structuredClone(f);
  const result = evaluate(Object.freeze(f));
  expect(result).toEqual(evaluate(before));
  expect(f).toEqual(before);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.clock?.decisions)).toBe(true);
});
it.each([
  ['run', (f: Fixture) => ({ ...f, identity: { ...f.identity, runId: '' } })],
  ['target', (f: Fixture) => ({ ...f, identity: { ...f.identity, targetId: 'game\n' } })],
  ['attempt', (f: Fixture) => ({ ...f, identity: { ...f.identity, attemptId: undefined } })],
  ['plan', (f: Fixture) => ({ ...f, identity: { ...f.identity, planDigest: 'A'.repeat(64) } })],
  ['evidence', (f: Fixture) => ({ ...f, subjects: { ...f.subjects, body: { evidenceId: null, sha256: body.sha256 } } })],
  ['event', (f: Fixture) => ({ ...f, events: [{ ...item(f.events, 0), eventId: undefined }, ...f.events.slice(1)] })],
  ['observation', (f: Fixture) => ({ ...f, events: [{ ...item(f.events, 0), observationId: 'bad id' }, ...f.events.slice(1)] })],
] as const)('refuses missing or invalid %s identity', (_field, change) => refusal(change(fixture()), 'INVALID_INPUT'));
it.each([{ runId: 'foreign-run' }, { attemptId: 'foreign-attempt' }, { targetId: 'foreign-target' }, { planDigest: 'e'.repeat(64) }])(
  'refuses acknowledgment substitution across identity context %j', (change) => {
    const f = fixture();
    f.events[2] = item(fixture({ ...identity, ...change }).events, 2);
    refusal(f, 'BINDING_MISMATCH');
  });
it('refuses a wrong evidence digest or a different artifact with the same digest', () => {
  const f = fixture();
  const originalAck = item(f.events, 2);
  f.events[2] = { ...originalAck, evidenceDigest: 'e'.repeat(64) };
  refusal(f, 'BINDING_MISMATCH');
  f.events[2] = { ...originalAck, evidenceId: f.subjects.body.evidenceId };
  refusal(f, 'BINDING_MISMATCH');
});
it('requires the exact event ID, role and original observation ID at the associated action index', () => {
  const f = fixture();
  const ack = item(f.events, 2);
  for (const change of [{ eventId: 'replacement' }, { observationId: 'replacement' }, { actionIndex: 2 }]) {
    f.events[2] = { ...ack, ...change };
    refusal(f, 'CLOCK_ASSOCIATION_MISMATCH');
  }
  f.events[2] = ack;
  eventAction(f, 3).role = 'INTENT_ACK';
  refusal(f, 'CLOCK_ASSOCIATION_MISMATCH');
});
it('preserves the clock rejection of a missing original observation without substituting a later read', () => {
  const f = fixture();
  const history = f.history.map((entry, i) => i === 3 ? { ...entry, action: { ...entry.action, observation: null } } : entry);
  expect(evaluate({ ...f, history })).toMatchObject({ status: 'REFUSED', reason: 'CLOCK_ACTION_REFUSED', actionIndex: 3,
    clock: { decisions: expect.arrayContaining([expect.objectContaining({ index: 3, reason: 'MISSING_ORIGINAL_OBSERVATION' })]) } });
});
it('does not let an audit-only action serve as the acknowledgment observation', () => {
  const f = fixture();
  f.events[2] = { ...item(f.events, 2), actionIndex: 7 };
  refusal({ ...f, history: [...f.history, audit('event-3')] }, 'CLOCK_ASSOCIATION_MISMATCH');
});
it.each([false, true])('a missing original receipt acknowledgment is terminal with read-back (audit=%s)', (laterAudit) => {
  const f = fixture();
  const history = laterAudit ? [...f.history, audit('event-3')] : f.history;
  refusal({ ...f, history, events: f.events.map((e, i) => i === 2 ? null : e) }, 'ORIGINAL_ACK_MISSING');
});
it('prepared receipt evidence cannot act as an observed original acknowledgment', () => {
  const f = fixture();
  f.events[2] = { ...item(f.events, 2), provenance: 'EVIDENCE_PREPARED' };
  refusal(f, 'INVALID_INPUT');
});
it('rejects reuse of an original event/acknowledgment identity', () => {
  const f = fixture();
  const id = item(f.events, 2).eventId;
  f.anchorAcknowledgment.eventId = id;
  eventAction(f, 5).eventId = id;
  refusal(f, 'DUPLICATE_IDENTITY');
});
it('rejects conflicting second original acknowledgments with replacement event IDs', () => {
  const f = fixture();
  const replacement = { ...item(f.events, 2), evidenceDigest: 'e'.repeat(64), actionIndex: 7, eventId: 'replacement', observationId: 'replacement' };
  refusal({ ...f, history: [...f.history, original(replacement, 9)] }, 'UNBOUND_ORIGINAL_EVENT');
  refusal({ ...f, events: [...f.events, replacement] }, 'INVALID_INPUT');
});
it('rejects reuse of an original observation ID', () => {
  const f = fixture();
  const read = item(f.events, 3);
  f.events[3] = { ...read, observationId: item(f.events, 2).observationId };
  item(f.history, 4).observationId = item(f.history, 3).observationId;
  refusal(f, 'DUPLICATE_IDENTITY');
});
it('rejects relabeling one physical fixture bracket as two original observations', () => {
  const f = fixture();
  item(f.history, 4).action.observation = observation(2);
  refusal(f, 'CAUSAL_ORDER');
});
it('rejects reordered associations and an omitted required prefix member', () => {
  const f = fixture();
  refusal({ ...f, events: [item(f.events, 1), item(f.events, 0), ...f.events.slice(2)] }, 'PREFIX_MEMBERS_MISMATCH');
  refusal({ ...f, events: f.events.slice(0, -1) }, 'PREFIX_MEMBERS_MISMATCH');
});
it('binds read-back to the original acknowledgment, not merely to the same bytes', () => {
  const f = fixture();
  f.events[3] = { ...item(f.events, 3), acknowledgmentEventId: 'replacement' };
  refusal(f, 'BINDING_MISMATCH');
});
it('invalidates the anchor if evidence changes consistently on both sides of a binding', () => {
  const f = fixture();
  f.subjects.preparedReceipt.sha256 = 'e'.repeat(64);
  for (const i of [2, 3]) item(f.events, i).evidenceDigest = f.subjects.preparedReceipt.sha256;
  refusal(f, 'ANCHOR_DIGEST_MISMATCH');
});
it('invalidates an old anchor even if all run-scoped references are relabeled together', () => {
  const old = fixture();
  const f = fixture({ ...identity, runId: 'another-run' });
  f.anchor.sha256 = f.anchorAcknowledgment.evidenceDigest = f.witnessedHandoff.evidenceDigest = old.anchor.sha256;
  refusal(f, 'ANCHOR_DIGEST_MISMATCH');
});
it('binds original clock observation bytes and the declared stage policy', () => {
  const f = fixture();
  item(f.history, 2).action.observation.localSampleUs = 1;
  refusal(f, 'ANCHOR_DIGEST_MISMATCH');
  item(f.history, 2).action.observation.localSampleUs = 0;
  item(f.clockContext.stages, 0).budgetUs -= 1;
  refusal(f, 'ANCHOR_DIGEST_MISMATCH');
});
it('canonicalizes field order while preserving array order', () => {
  function reversed(key: string, value: unknown) {
    if (key === '' || (typeof value === 'object' && value !== null && !Array.isArray(value))) {
      return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).reverse()) : value;
    }
    return value;
  }
  const f = fixture();
  expect(evaluate(JSON.parse(JSON.stringify(f, reversed)))).toEqual(evaluate(f));
  expect(evaluate(f)).toMatchObject({ status: 'ACCEPTED_OFFLINE_FIXTURE', anchorDigest: prefixDigest(f) });
  item(f.clockContext.stages, 0).roles.reverse();
  refusal(f, 'ANCHOR_DIGEST_MISMATCH');
});
it.each([
  { version: '1' }, { version: 2 }, { encoding: 'UTF16_JSON_SHA256' }, { encoding: 'utf8' }, { timely: true },
])('rejects unsupported or ambiguous envelope %j', (update) => refusal({ ...fixture(), ...update }, 'INVALID_INPUT'));
it('requires an original anchor acknowledgment even when a later audit references it', () => {
  const f = fixture();
  refusal({ ...f, anchorAcknowledgment: null, history: [...f.history, audit(f.anchorAcknowledgment.eventId)] }, 'ANCHOR_ACK_MISSING');
});
it('refuses an anchor acknowledgment for a different digest', () => {
  const f = fixture();
  f.anchorAcknowledgment.evidenceDigest = receipt.sha256;
  refusal(f, 'BINDING_MISMATCH');
});
it('requires an original witnessed handoff even when a later audit references it', () => {
  const f = fixture();
  refusal({ ...f, witnessedHandoff: null, history: [...f.history, audit(f.witnessedHandoff.eventId)] }, 'HANDOFF_MISSING');
});
it('requires the handoff to name both the same anchor and the original anchor acknowledgment', () => {
  const f = fixture();
  f.witnessedHandoff.evidenceDigest = receipt.sha256;
  refusal(f, 'BINDING_MISMATCH');
  f.witnessedHandoff.evidenceDigest = f.anchor.sha256;
  f.witnessedHandoff.acknowledgmentEventId = 'replacement';
  refusal(f, 'BINDING_MISMATCH');
});
it('refuses handoff before anchor acknowledgment despite individually eligible clock actions', () => {
  const f = fixture();
  f.anchorAcknowledgment.actionIndex = 6;
  f.witnessedHandoff.actionIndex = 5;
  f.history[5] = original(f.witnessedHandoff, 4);
  f.history[6] = original(f.anchorAcknowledgment, 5);
  refusal(f, 'CAUSAL_ORDER');
});
it.each([[3, windowUs + 1], [5, windowUs + 1], [6, windowUs + 1], [6, windowUs]] as const)(
  'preserves strict scientific cutoff rejection at action %i, offset %i', (index, delta) => {
    const f = fixture();
    for (let i = index; i < f.history.length; i++) item(f.history, i).action.observation = observation(delta + i - index);
    expect(evaluate(f)).toMatchObject({ status: 'REFUSED', reason: 'CLOCK_ACTION_REFUSED', actionIndex: index,
      clock: { decisions: expect.arrayContaining([expect.objectContaining({ index, reason: 'AT_OR_AFTER_SCIENTIFIC_CUTOFF' })]) } });
  });
it('preserves sticky clock fault reason and index even after otherwise coherent closure', () => {
  const f = fixture();
  expect(evaluate({ ...f, history: [...f.history, sample(4), audit('event-1'), sample(9)] })).toMatchObject({
    status: 'REFUSED', reason: 'CLOCK_FAULT', actionIndex: 7, ...boundary,
    clock: { fault: { atIndex: 7, reason: 'WALL_CLOCK_ROLLBACK' }, decisions: expect.arrayContaining([
      expect.objectContaining({ index: 8, kind: 'DETERMINISTIC_AUDIT', reason: 'STICKY_CLOCK_FAULT' }),
      expect.objectContaining({ index: 9, reason: 'STICKY_CLOCK_FAULT' }),
    ]) },
  });
});
it('keeps a later valid post-cutoff audit distinct and outside the original prefix', () => {
  const f = fixture();
  const result = evaluate({ ...f, history: [...f.history, sample(windowUs + 1), audit('event-3')] });
  expect(result).toMatchObject({ status: 'ACCEPTED_OFFLINE_FIXTURE', anchorDigest: f.anchor.sha256, ...boundary });
  expect(result.clock?.decisions.at(-1)).toMatchObject({ outcome: 'AUDIT_ONLY', originalEventId: 'event-3', clock: null });
});
it('rejects sparse/overlong arrays, unsafe indices, and accessor-backed records without calling the getter', () => {
  const f = fixture();
  for (const value of [null, [], { ...f, history: Array(7) }, { ...f, history: Array(129).fill(item(f.history, 0)) },
    { ...f, events: Object.assign([...f.events], { extra: true }) }, { ...f, events: [...f.events.slice(0, 3), ,] },
    { ...f, anchorAcknowledgment: { ...f.anchorAcknowledgment, actionIndex: Number.MAX_SAFE_INTEGER + 1 } },
    { ...f, anchor: { ...f.anchor, sha256: '0'.repeat(65) } },
    Object.defineProperty({ ...f }, 'history', { get: () => { throw new Error('getter invoked'); } }),
  ]) refusal(value, 'INVALID_INPUT');
});
it('refuses malformed or unrelated clock inputs even if the prefix is otherwise coherent', () => {
  const f = fixture();
  refusal({ ...f, clockContext: { ...f.clockContext, sessionId: 'another-run' } }, 'CLOCK_CONTEXT_MISMATCH');
  refusal({ ...f, clockContext: { ...f.clockContext, stages: [] } }, 'CLOCK_INPUT_REFUSED');
  const history = [...f.history, { observationId: 'extra', action: { kind: 'CLOCK_SAMPLE', eligible: true } }];
  refusal({ ...f, history }, 'CLOCK_ACTION_REFUSED');
});
it('keeps the runtime imports and ambient API surface offline', () => {
  const file = new URL('../../../src/prediction/mlb/mlb-genuine-acquisition-transcript-contract.ts', import.meta.url);
  const source = ts.createSourceFile(file.pathname, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const imports = source.statements.filter(ts.isImportDeclaration).map((node) => node.moduleSpecifier.getText(source));
  expect(imports.sort()).toEqual(["'./mlb-genuine-acquisition-clock-contract'", "'node:crypto'"]);
  const forbidden = new Set(['Date', 'performance', 'process', 'fetch', 'require', 'setTimeout', 'setInterval', 'random',
    'randomBytes', 'readFileSync', 'writeFileSync', 'globalThis', 'XMLHttpRequest', 'WebSocket', 'Deno', 'Bun']);
  function visit(node: ts.Node) {
    expect(node.kind).not.toBe(ts.SyntaxKind.ImportKeyword);
    if (ts.isIdentifier(node)) expect(forbidden.has(node.text), node.text).toBe(false);
    ts.forEachChild(node, visit);
  }
  visit(source);
});
it('preserves the committed clock source and tests byte-for-byte', () => {
  const base = '../../../';
  for (const [file, digest] of [
    ['src/prediction/mlb/mlb-genuine-acquisition-clock-contract.ts', '1ebf631ae35ad14be9b48aa1cd05bf75bd0d5e4aeba54ce9fbd66142efad7246'],
    ['tests/prediction/mlb/mlb-genuine-acquisition-clock-contract.test.ts', '2dec79a336771c9068300f54f97009acf6117f8bc06a18224dca189e0013f700'],
  ] as const) expect(sha(readFileSync(new URL(base + file, import.meta.url)))).toBe(digest);
});

// Deferred F6: the original observed rollback precedes the unbound event.
function assertRollback(history: unknown[], atIndex: number, reference: string) {
  const result = evaluate({ ...fixture(), history });
  const fault = { atIndex, reason: 'WALL_CLOCK_ROLLBACK' };
  expect(result).toMatchObject({ ...boundary, status: 'REFUSED', reason: 'CLOCK_FAULT', actionIndex: atIndex, anchorDigest: null });
  expect(result.clock?.fault).toEqual(fault);
  const decisions = result.clock?.decisions;
  expect(decisions).toHaveLength(history.length);
  expect(decisions?.[atIndex]).toMatchObject({ index: atIndex, kind: 'CLOCK_SAMPLE', outcome: 'CLOCK_FAULT',
    reason: fault.reason, fault, eventId: null, originalEventId: null });
  expect(decisions?.at(-1)).toEqual({ index: history.length - 1, kind: 'DETERMINISTIC_AUDIT', role: null,
    eventId: null, originalEventId: reference, outcome: 'CLOCK_FAULT', reason: 'STICKY_CLOCK_FAULT',
    clock: null, stage: null, continuity: [], fault });
  return decisions;
}
it('F6: retains rollback at 7 through unbound EOF and event-1 audit', () => {
  const f = fixture();
  const late = { ...f.events[1], actionIndex: 8, eventId: 'late-request', observationId: 'observation-late-request' };
  const decisions = assertRollback([...f.history, sample(-1), original(late, 8), audit('event-1')], 7, 'event-1');
  expect(decisions?.[6].outcome).toBe('OFFLINE_TIMING_ELIGIBLE');
  expect(decisions?.[8]).toEqual({ index: 8, kind: 'EVENT', role: 'DECODED_EOF', eventId: 'late-request',
    originalEventId: null, outcome: 'CLOCK_FAULT', reason: 'STICKY_CLOCK_FAULT', clock: null, stage: null,
    continuity: [], fault: { atIndex: 7, reason: 'WALL_CLOCK_ROLLBACK' } });
});
it('F6 control A: duplicate initial submission before rollback', () => {
  const f = fixture();
  const late = { ...f.events[0], eventId: 'late', actionIndex: 7, observationId: 'observation-late' };
  const decisions = assertRollback([...f.history.slice(0, 2), original(late, 0), sample(-1), audit('late')], 3, 'late');
  expect(decisions?.[2]).toMatchObject({ index: 2, eventId: 'late', outcome: 'OFFLINE_TIMING_REJECTED',
    reason: 'INITIAL_DISPATCH_ALREADY_SUBMITTED', fault: null });
});
for (const reference of ['late', 'event-2']) it(`F6 control ${reference === 'late' ? 'B preserved' : 'C actual'}: cutoff then rollback then ${reference} audit`, () => {
  const late = binding('REQUEST_SEND', 2, body, identity);
  const history = [...fixture().history.slice(0, 2), original(late, windowUs + 1), sample(-1), audit(reference)];
  const decisions = assertRollback(history, 3, reference);
  expect(decisions?.[2]).toMatchObject({ index: 2, eventId: 'event-2', outcome: 'OFFLINE_TIMING_REJECTED',
    reason: 'AT_OR_AFTER_SCIENTIFIC_CUTOFF', fault: null });
});
