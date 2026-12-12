import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MLBStatsApiClient } from '@/lib/research-data/mlb/stats-api-client';
import {
  claimAcquisitionRun, commitAcquisitionAttempt, inspectUnverifiedAcquisitionBody, lockAcquisitionPopulationPlan,
  readVerifiedAcquisitionAttempt, recordAcquisitionAttemptIntent,
} from '@/prediction/mlb/mlb-prospective-acquisition-store';
import type {
  MLBProspectiveAcquisitionStoreOptions, MLBProspectivePublication, MLBProspectiveStoreBoundary,
} from '@/prediction/mlb/mlb-prospective-acquisition-store';

const run = { runId: 'run-01', planDigest: 'a'.repeat(64) };
const attempt = { ...run, attemptId: 'feed-01', attemptNumber: 1 };
const request = { kind: 'prior-game-feed', gamePk: 321 } as const;
const prefix = `${run.runId}.attempt.${attempt.attemptNumber}`;
const cutoff = 1_800_000_000_000;
const bytes = Uint8Array.of(0, 255, 128, 10, 42);
const roots: string[] = [];
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const stamp = (utcMs: number, uncertaintyMs = 0) => ({ utcMs, monotonicMs: utcMs - cutoff + 100, uncertaintyMs });
const statelessClock = () => stamp(cutoff + 5);

beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => { throw new Error('No network allowed'); })));
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function storage(clock = statelessClock): Promise<MLBProspectiveAcquisitionStoreOptions> {
  const scratch = await realpath(tmpdir());
  const repo = await realpath(process.cwd());
  if ([repo, `${repo}-evidence`].some((root) => scratch === root || scratch.startsWith(`${root}/`))) {
    throw new Error('Temporary test parent overlaps project storage');
  }
  const captureRoot = await mkdtemp(join(scratch, 's18b1-fs-'));
  roots.push(captureRoot);
  return { captureRoot, clock };
}

async function planned(options: MLBProspectiveAcquisitionStoreOptions) {
  await claimAcquisitionRun(options, run);
  await recordAcquisitionAttemptIntent(options, { ...attempt, request });
  return options;
}

function response(bodyBytes = bytes, eoftime = cutoff - 20, uncertaintyMs = 0, partial = false, gamePk: number = request.gamePk) {
  let i = 0;
  return new MLBStatsApiClient().openEvidenceResponse({ ...request, gamePk }, {
    timeoutMs: 5_000, maxBodyBytes: 64,
    clock: () => stamp(eoftime - 2 + i++, uncertaintyMs),
    transport: async (url) => {
      let sent = false;
      const body = new ReadableStream<Uint8Array>({ pull(controller) {
        if (!sent) { sent = true; controller.enqueue(bodyBytes); }
        else if (partial) controller.error(new Error('synthetic break'));
        else controller.close();
      } });
      return { url, status: 200, redirected: false, type: 'basic', headers: new Headers(), body };
    },
  });
}

it('exposes isolated acquisition commit and read primitives', async () => {
  const store = await import('@/prediction/mlb/mlb-prospective-acquisition-store');
  expect(store.commitAcquisitionAttempt).toBeTypeOf('function');
  expect(store.readVerifiedAcquisitionAttempt).toBeTypeOf('function');
});

it('commits, verifies exact entity bytes and digest, and binds a genuine process observation only to synthetic evidence', async () => {
  const s = await planned(await storage());
  const observation = await response();
  const committed = await commitAcquisitionAttempt(s, attempt, observation);
  expect(committed.bytes).toEqual(Buffer.from(bytes));
  expect(await readFile(join(s.captureRoot, `${prefix}.body`))).toEqual(Buffer.from(bytes));
  expect(committed.receipt).toMatchObject({ designation: 'SYNTHETIC', attempt, observation: {
    request, classification: 'complete', httpStatus: 200, byteLength: bytes.length,
    bodySha256: sha256(bytes), hashScope: 'CONTENT_DECODED_ENTITY_BYTES',
  } });
  expect(committed.receiptSha256).toBe(sha256(await readFile(join(s.captureRoot, `${prefix}.receipt.json`))));
  expect(committed.durabilityAcknowledgment).toMatchObject({ recordSha256: committed.receiptSha256,
    rootIdentity: committed.receipt.rootIdentity, provenance: 'PROCESS_OBSERVED_AFTER_FILE_AND_DIRECTORY_FSYNC' });
  expect(await readVerifiedAcquisitionAttempt(s, attempt)).toEqual({ ...committed, durabilityAcknowledgment: null });
  expect((await readdir(s.captureRoot)).sort()).toEqual([
    'run-01.claim.json', 'run-01.id.feed-01.json', `${prefix}.intent.json`, `${prefix}.commit-start.json`,
    `${prefix}.body`, `${prefix}.receipt.json`, `${prefix}.result.json`,
  ].sort());
});

it('reserves claim, intent ID and intent number without overwrite', async () => {
  const s = await storage();
  await expect(recordAcquisitionAttemptIntent(s, { ...attempt, request })).rejects.toMatchObject({ code: 'MISSING_CLAIM' });
  const observed = await response();
  await claimAcquisitionRun(s, run);
  await expect(commitAcquisitionAttempt(s, attempt, observed)).rejects.toMatchObject({ code: 'MISSING_INTENT' });
  await recordAcquisitionAttemptIntent(s, { ...attempt, request });
  const before = await readFile(join(s.captureRoot, 'run-01.claim.json'));
  await expect(claimAcquisitionRun(s, { ...run, planDigest: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'COLLISION' });
  await expect(recordAcquisitionAttemptIntent(s, { ...attempt, attemptNumber: 2, request })).rejects.toMatchObject({ code: 'COLLISION', operation: 'intent-id:link' });
  await expect(recordAcquisitionAttemptIntent(s, { ...attempt, attemptId: 'another-id', request })).rejects.toMatchObject({ code: 'COLLISION', operation: 'intent:link' });
  expect(await readFile(join(s.captureRoot, 'run-01.claim.json'))).toEqual(before);
});

it('rejects identical and conflicting duplicate commits and verifies the original', async () => {
  const s = await planned(await storage());
  const observation = await response();
  const first = await commitAcquisitionAttempt(s, attempt, observation);
  await expect(commitAcquisitionAttempt(s, attempt, observation)).rejects.toMatchObject({ code: 'COLLISION' });
  await expect(commitAcquisitionAttempt(s, attempt, await response(Uint8Array.of(1)))).rejects.toMatchObject({ code: 'COLLISION' });
  expect(await readVerifiedAcquisitionAttempt(s, attempt)).toEqual({ ...first, durabilityAcknowledgment: null });
});

it('has one winner under concurrent exclusive publication', async () => {
  const s = await planned(await storage());
  const left = await response();
  const right = await response(Uint8Array.of(43));
  const outcomes = await Promise.allSettled([commitAcquisitionAttempt(s, attempt, left), commitAcquisitionAttempt(s, attempt, right)]);
  const winner = outcomes.find((result) => result.status === 'fulfilled');
  const loser = outcomes.find((result) => result.status === 'rejected');
  if (winner === undefined || loser === undefined) throw new Error('Expected one winner and one loser');
  expect(loser.reason).toMatchObject({ code: 'COLLISION', operation: 'commit-start:link' });
  const verified = await readVerifiedAcquisitionAttempt(s, attempt);
  expect(verified.receiptSha256).toBe(winner.value.receiptSha256);
  expect(verified.bytes).toEqual(winner.value.bytes);
});

it('locks the supplied population digest once without choosing a population', async () => {
  const s = await storage();
  const plan = 'b'.repeat(64);
  await expect(lockAcquisitionPopulationPlan(s, run, plan)).rejects.toMatchObject({ code: 'MISSING_CLAIM' });
  await claimAcquisitionRun(s, run);
  const ack = await lockAcquisitionPopulationPlan(s, run, plan);
  const persisted = await readFile(join(s.captureRoot, `${run.runId}.population-lock.json`));
  expect(JSON.parse(persisted.toString())).toMatchObject({ kind: 'population-plan-lock', run, populationPlanDigest: plan, designation: 'SYNTHETIC' });
  expect(ack.recordSha256).toBe(sha256(persisted));
  await expect(lockAcquisitionPopulationPlan(s, run, 'c'.repeat(64))).rejects.toMatchObject({ code: 'COLLISION' });
  expect(await readFile(join(s.captureRoot, `${run.runId}.population-lock.json`))).toEqual(persisted);
});

it.each(['..', 'foo/bar', '.', 'a\\b', 'a\0b', 'a.b', 'UPPER', ''])('rejects unsafe components %j', async (runId) => {
  const s = await storage();
  await expect(claimAcquisitionRun(s, { ...run, runId })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  expect(await readdir(s.captureRoot)).toEqual([]);
});

it('rejects traversal, non-private, project, protected and production roots before publication', async () => {
  const s = await storage();
  await chmod(s.captureRoot, 0o755);
  for (const captureRoot of [s.captureRoot, `${s.captureRoot}/../${s.captureRoot.split('/').at(-1)}`,
    process.cwd(), resolve('var/mlb-development/mlb-prospective-pregame-evidence'), `${process.cwd()}-evidence`, '.']) {
    await expect(claimAcquisitionRun({ ...s, captureRoot }, run)).rejects.toMatchObject({ code: 'UNSAFE_ROOT' });
  }
  expect(await readdir(s.captureRoot)).toEqual([]);
});

it('rejects symlink roots and record symlinks without following or overwriting them', async () => {
  const s = await planned(await storage());
  const outer = await storage();
  const alias = join(outer.captureRoot, 'alias');
  await symlink(s.captureRoot, alias);
  await expect(claimAcquisitionRun({ ...s, captureRoot: alias }, run)).rejects.toMatchObject({ code: 'UNSAFE_ROOT' });
  const external = join(outer.captureRoot, 'external');
  await writeFile(external, bytes, { mode: 0o600 });
  const target = join(s.captureRoot, `${prefix}.body`);
  await symlink(external, target);
  await expect(commitAcquisitionAttempt(s, attempt, await response())).rejects.toMatchObject({ code: 'COLLISION', operation: 'body:link' });
  expect(await readFile(external)).toEqual(Buffer.from(bytes));
  await unlink(target);

  const other = await planned(await storage());
  await commitAcquisitionAttempt(other, attempt, await response());
  const otherBody = join(other.captureRoot, `${prefix}.body`);
  await unlink(otherBody);
  await symlink(external, otherBody);
  await expect(readVerifiedAcquisitionAttempt(other, attempt)).rejects.toMatchObject({ code: 'INVALID_RECORD' });
});

it('rejects records moved to a different capture root even when the requested IDs match', async () => {
  const s = await planned(await storage());
  await commitAcquisitionAttempt(s, attempt, await response());
  const other = await storage();
  for (const file of await readdir(s.captureRoot)) await copyFile(join(s.captureRoot, file), join(other.captureRoot, file));
  await expect(readVerifiedAcquisitionAttempt(other, attempt)).rejects.toMatchObject({ code: 'INVALID_RECORD' });
});

it.each(['run', 'attempt'] as const)('rejects same-root cross-%s receipt substitution', async (kind) => {
  const s = await planned(await storage());
  const original = await commitAcquisitionAttempt(s, attempt, await response());
  const other = kind === 'run' ? { ...attempt, runId: 'run-02' } : { ...attempt, attemptId: 'feed-02', attemptNumber: 2 };
  if (kind === 'run') await claimAcquisitionRun(s, { runId: other.runId, planDigest: other.planDigest });
  await recordAcquisitionAttemptIntent(s, { ...other, request });
  await commitAcquisitionAttempt(s, other, await response());
  const otherPrefix = `${other.runId}.attempt.${other.attemptNumber}`;
  for (const suffix of ['body', 'receipt.json', 'result.json']) {
    await copyFile(join(s.captureRoot, `${prefix}.${suffix}`), join(s.captureRoot, `${otherPrefix}.${suffix}`));
  }
  await expect(readVerifiedAcquisitionAttempt(s, other)).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  expect((await readVerifiedAcquisitionAttempt(s, attempt)).receiptSha256).toBe(original.receiptSha256);
});

it('requires the plan, attempt identity, observed request and actual transport observation', async () => {
  const s = await planned(await storage());
  const observed = await response();
  await expect(commitAcquisitionAttempt(s, { ...attempt, planDigest: 'b'.repeat(64) }, observed)).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  await expect(commitAcquisitionAttempt(s, { ...attempt, attemptId: 'wrong' }, observed)).rejects.toMatchObject({ code: 'MISSING_INTENT' });
  await expect(commitAcquisitionAttempt(s, attempt, await response(bytes, cutoff - 20, 0, false, 322))).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  await expect(commitAcquisitionAttempt(s, attempt, { ...observed, bodySha256: 'a'.repeat(64) })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
});

it.each([
  ['body', 'INVALID_RECORD'], ['receipt.json', 'INVALID_RECORD'], ['result.json', 'INVALID_RECORD'],
] as const)('rejects tampered %s', async (suffix, code) => {
  const s = await planned(await storage());
  const result = await commitAcquisitionAttempt(s, attempt, await response());
  const filename = join(s.captureRoot, `${prefix}.${suffix}`);
  if (suffix === 'body') await writeFile(filename, Uint8Array.of(0, 255, 128, 10, 43));
  else if (suffix === 'receipt.json') {
    // Valid schema, chronology, identity, and body. The independent result
    // digest must still reject altered metadata.
    await writeFile(filename, `${JSON.stringify({ ...result.receipt, receiptPreparedAt: stamp(cutoff + 4) })}\n`);
  } else {
    const raw = await readFile(filename, 'utf8');
    await writeFile(filename, raw.replace(result.receiptSha256, 'b'.repeat(64)));
  }
  await expect(readVerifiedAcquisitionAttempt(s, attempt)).rejects.toMatchObject({ code });
});

it.each([['body', 'MISSING_BODY'], ['receipt.json', 'MISSING_RECEIPT'], ['result.json', 'MISSING_RESULT']] as const)(
  'does not promote a missing %s', async (suffix, code) => {
    const s = await planned(await storage());
    await commitAcquisitionAttempt(s, attempt, await response());
    await unlink(join(s.captureRoot, `${prefix}.${suffix}`));
    await expect(readVerifiedAcquisitionAttempt(s, attempt)).rejects.toMatchObject({ code });
  },
);

it('stores a partial observed body as diagnostic evidence, not a complete observation', async () => {
  const s = await planned(await storage());
  const result = await commitAcquisitionAttempt(s, attempt, await response(bytes, cutoff - 20, 0, true));
  expect(result.receipt.observation).toMatchObject({ classification: 'body_error', bodyState: 'partial', byteLength: bytes.length,
    bodySha256: sha256(bytes), timing: { eof: null, interrupted: expect.any(Object) } });
  expect((await readVerifiedAcquisitionAttempt(s, attempt)).bytes).toEqual(Buffer.from(bytes));
});

const boundaries = ['temp-open', 'write', 'file-fsync', 'link', 'temp-unlink', 'directory-fsync'] as const;
const journalRecords = ['claim', 'intent-id', 'intent', 'plan-lock'] as const;
const attemptRecords = ['commit-start', 'body', 'receipt', 'result'] as const;
function fault(record: MLBProspectivePublication, edge: MLBProspectiveStoreBoundary, code = 'EIO') {
  return (name: MLBProspectivePublication, boundary: MLBProspectiveStoreBoundary) => {
    if (name === record && boundary === edge) throw Object.assign(new Error('synthetic filesystem failure'), { code });
  };
}

it.each(journalRecords.flatMap((record) => boundaries.map((edge) => [record, edge] as const)))(
  'fails closed without journal acknowledgment at %s:%s', async (record, edge) => {
    const s = await storage();
    if (record !== 'claim') await claimAcquisitionRun(s, run);
    const clock = vi.fn(statelessClock);
    const f = { ...s, clock, beforeBoundary: fault(record, edge) };
    const pending = record === 'claim' ? claimAcquisitionRun(f, run)
      : record === 'plan-lock' ? lockAcquisitionPopulationPlan(f, run, 'b'.repeat(64))
        : recordAcquisitionAttemptIntent(f, { ...attempt, request });
    await expect(pending).rejects.toMatchObject({ code: 'STORAGE_FAILURE', operation: `${record}:${edge}` });
    expect(clock).not.toHaveBeenCalled();
  },
);

it.each(attemptRecords.flatMap((record) => boundaries.map((edge) => [record, edge] as const)))(
  'fails without success or durable error claim at %s:%s', async (record, edge) => {
    const s = await planned(await storage());
    const clock = vi.fn(statelessClock);
    await expect(commitAcquisitionAttempt({ ...s, clock, beforeBoundary: fault(record, edge) }, attempt, await response()))
      .rejects.toMatchObject({ code: 'STORAGE_FAILURE', operation: `${record}:${edge}` });
    expect(clock).toHaveBeenCalledTimes(record === 'receipt' || record === 'result' ? 1 : 0);
    const entries = await readdir(s.captureRoot);
    const published = edge === 'temp-unlink' || edge === 'directory-fsync';
    if (record === 'body') {
      expect(entries.includes(`${prefix}.body`)).toBe(published);
      expect(entries.includes(`${prefix}.receipt.json`)).toBe(false);
      await expect(readVerifiedAcquisitionAttempt(s, attempt)).rejects.toMatchObject({ code: 'MISSING_RECEIPT' });
    }
    if (record === 'receipt') {
      expect(entries).toContain(`${prefix}.body`);
      expect(entries.includes(`${prefix}.receipt.json`)).toBe(published);
    }
    if (record === 'result' && published) {
      expect((await readVerifiedAcquisitionAttempt(s, attempt)).durabilityAcknowledgment).toBeNull();
    }
    const interruptedTemp = entries.find((entry) => entry.startsWith(`.s18b1-${record}-`));
    expect(interruptedTemp !== undefined).toBe(edge !== 'temp-open' && edge !== 'directory-fsync');
    if (edge === 'write' && interruptedTemp !== undefined) {
      expect((await readFile(join(s.captureRoot, interruptedTemp))).byteLength).toBe(0);
    }
  },
);

it('fails closed on unsupported directory fsync after publishing bytes, with no automatic resume', async () => {
  const s = await planned(await storage());
  const observed = await response();
  const failure = fault('body', 'directory-fsync', 'ENOTSUP');
  await expect(commitAcquisitionAttempt({ ...s, beforeBoundary: failure }, attempt, observed)).rejects.toMatchObject({
    code: 'STORAGE_FAILURE', operation: 'body:directory-fsync', cause: { code: 'ENOTSUP' },
  });
  await expect(readVerifiedAcquisitionAttempt(s, attempt)).rejects.toMatchObject({ code: 'MISSING_RECEIPT' });
  await expect(commitAcquisitionAttempt(s, attempt, observed)).rejects.toMatchObject({ code: 'COLLISION', operation: 'commit-start:link' });
  expect(await readFile(join(s.captureRoot, `${prefix}.body`))).toEqual(Buffer.from(bytes));
  expect(await inspectUnverifiedAcquisitionBody(s, attempt)).toEqual({
    classification: 'UNVERIFIED_BODY', bytes: Buffer.from(bytes), byteLength: bytes.length, bodySha256: sha256(bytes),
  });
});

it('withholds success on read-back failure and cannot recover acknowledgment later', async () => {
  const s = await planned(await storage());
  await expect(commitAcquisitionAttempt({ ...s, beforeBoundary: fault('result', 'read-back') }, attempt, await response()))
    .rejects.toMatchObject({ code: 'READ_BACK_FAILURE' });
  const laterClock = vi.fn(() => stamp(cutoff + 50_000));
  const recovered = await readVerifiedAcquisitionAttempt({ ...s, clock: laterClock }, attempt);
  expect(recovered.durabilityAcknowledgment).toBeNull();
  expect(laterClock).not.toHaveBeenCalled();
});

it('also withholds success if the actual read-back finds inconsistent files', async () => {
  const s = await planned(await storage());
  const receiptClock = vi.fn(statelessClock).mockReturnValueOnce(stamp(cutoff - 2));
  // Test an actual read-back mismatch by changing a record at the controlled boundary.
  const { writeFileSync } = await import('node:fs');
  await expect(commitAcquisitionAttempt({ ...s, clock: receiptClock, beforeBoundary(record, edge) {
    if (record === 'result' && edge === 'read-back') writeFileSync(join(s.captureRoot, `${prefix}.body`), Uint8Array.of(7));
  } }, attempt, await response())).rejects.toMatchObject({ code: 'READ_BACK_FAILURE', cause: { code: 'INVALID_RECORD' } });
});

it.each([[cutoff, cutoff + 2, 0], [cutoff - 3, cutoff, 0], [cutoff - 4, cutoff - 1, 2]])(
  'preserves EOF %i and acknowledgment %i with uncertainty %i without qualifying cutoff', async (eof, acknowledged, uncertaintyMs) => {
    const s = await planned(await storage());
    const events: string[] = [];
    let sample = 0;
    const stored = await commitAcquisitionAttempt({ ...s,
      clock: () => { events.push('clock'); return ++sample === 1 ? stamp(eof + 1) : stamp(acknowledged, uncertaintyMs); },
      beforeBoundary: (record, edge) => events.push(`${record}:${edge}`),
    }, attempt, await response(bytes, eof, uncertaintyMs));
    expect(stored.receipt.observation.timing.eof).toEqual(stamp(eof, uncertaintyMs));
    expect(stored.receipt.receiptPreparedAt).toEqual(stamp(eof + 1));
    expect(stored.durabilityAcknowledgment.observedAt).toEqual(stamp(acknowledged, uncertaintyMs));
    expect(events.indexOf('body:directory-fsync')).toBeLessThan(events.indexOf('clock'));
    expect(events.indexOf('clock')).toBeLessThan(events.indexOf('receipt:temp-open'));
    expect(events.indexOf('receipt:directory-fsync')).toBeLessThan(events.indexOf('result:temp-open'));
    expect(events.indexOf('result:directory-fsync')).toBeLessThan(events.lastIndexOf('clock'));
    expect(events.lastIndexOf('clock')).toBeLessThan(events.indexOf('result:read-back'));
    expect(JSON.stringify(stored.receipt)).not.toContain('durabilityAcknowledgment');
    expect((await readVerifiedAcquisitionAttempt(s, attempt)).durabilityAcknowledgment).toBeNull();
  },
);

it.each([stamp(NaN), stamp(cutoff - 10), { ...stamp(cutoff), monotonicMs: -1 }, stamp(cutoff, -1)])(
  'rejects malformed or rolled-back acknowledgment observation %j, even when disk read-back verifies', async (bad) => {
    const s = await planned(await storage());
    const clock = vi.fn(() => bad).mockReturnValueOnce(stamp(cutoff - 2));
    await expect(commitAcquisitionAttempt({ ...s, clock }, attempt, await response())).rejects.toMatchObject({ code: 'INVALID_CLOCK' });
    expect((await readVerifiedAcquisitionAttempt(s, attempt)).durabilityAcknowledgment).toBeNull();
  },
);

it('leaves an interrupted attempt on pre-receipt clock rollback', async () => {
  const s = await planned(await storage());
  await expect(commitAcquisitionAttempt({ ...s, clock: () => stamp(cutoff - 21) }, attempt, await response())).rejects.toMatchObject({ code: 'INVALID_CLOCK' });
  await expect(readVerifiedAcquisitionAttempt(s, attempt)).rejects.toMatchObject({ code: 'MISSING_RECEIPT' });
});

it('does not promote synthetic evidence by options, input, or edited stored designation', async () => {
  const s = await planned(await storage());
  const observed = await response();
  const claim = { ...attempt, designation: 'GENUINE' };
  await expect(commitAcquisitionAttempt(s, claim, observed)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const callerOptions = { ...s, designation: 'GENUINE' };
  const result = await commitAcquisitionAttempt(callerOptions, attempt, observed);
  expect(result.receipt.designation).toBe('SYNTHETIC');
  const receipt = join(s.captureRoot, `${prefix}.receipt.json`);
  await writeFile(receipt, (await readFile(receipt, 'utf8')).replace('SYNTHETIC', 'GENUINE'));
  await expect(readVerifiedAcquisitionAttempt(s, attempt)).rejects.toMatchObject({ code: 'INVALID_RECORD' });
});
