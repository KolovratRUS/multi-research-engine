import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  copyProspectiveEvidenceBytes,
  isOrderedProspectiveClockObservation,
  mlbProspectiveClockObservationSchema,
  mlbProspectiveEvidenceObservationSchema,
  mlbProspectiveEvidenceRequestSchema,
  prospectiveEvidenceBodyCeiling,
  prospectiveEvidenceUrl,
} from '../../lib/research-data/mlb/stats-api-client';
import type {
  MLBProspectiveClock, MLBProspectiveClockObservation, MLBProspectiveEvidenceObservation, MLBProspectiveEvidenceRequest,
} from '../../lib/research-data/mlb/stats-api-client';

// S18B.1 is synthetic-only. A root must be a dedicated preexisting private
// directory on a trusted local filesystem with hard links and file/directory
// fsync. Its creation and persistence in its parent are the operator's remit.
// Paths, parents and mounts must not be concurrently renamed or changed by
// other writers; Node's pathname checks are not race protection against an
// attacker who controls the filesystem/runtime. fsync is the OS contract here,
// not a guarantee against broken storage, power-loss behavior beyond that
// contract, privileged attackers or a compromised clock/runtime.
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const protectedEvidenceRoot = `${repoRoot}-evidence`;
const maxRecordBytes = 128 * 1024;
const component = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const attemptNumber = z.number().int().positive().safe();
const runIdSchema = z.object({ runId: component, planDigest: digest }).strict().readonly();
const attemptIdSchema = runIdSchema.unwrap().extend({ attemptId: component, attemptNumber }).strict().readonly();
const intentSchema = attemptIdSchema.unwrap().extend({ request: mlbProspectiveEvidenceRequestSchema }).strict().readonly();
type Run = z.infer<typeof runIdSchema>;
type Attempt = z.infer<typeof attemptIdSchema>;
type Intent = z.infer<typeof intentSchema>;
const envelope = { version: z.literal(1), designation: z.literal('SYNTHETIC'), rootIdentity: digest };
const claimSchema = z.object({ ...envelope, kind: z.literal('run-claim'), run: runIdSchema }).strict().readonly();
const intentRecordSchema = z.object({ ...envelope, kind: z.literal('attempt-intent'), intent: intentSchema }).strict().readonly();
const commitStartSchema = z.object({ ...envelope, kind: z.literal('attempt-commit-start'), attempt: attemptIdSchema }).strict().readonly();
const planLockSchema = z.object({ ...envelope, kind: z.literal('population-plan-lock'), run: runIdSchema, populationPlanDigest: digest }).strict().readonly();
const receiptSchema = z.object({
  ...envelope, kind: z.literal('attempt-receipt'), attempt: attemptIdSchema,
  observation: mlbProspectiveEvidenceObservationSchema,
  // This is sampled before receipt publication, not after its fsync.
  receiptPreparedAt: mlbProspectiveClockObservationSchema,
}).strict().readonly();
const resultSchema = z.object({
  ...envelope, kind: z.literal('attempt-result'), attempt: attemptIdSchema, receiptSha256: digest,
}).strict().readonly();

export type MLBProspectiveAcquisitionReceipt = z.infer<typeof receiptSchema>;
export interface MLBProspectiveDurabilityAcknowledgment {
  readonly provenance: 'PROCESS_OBSERVED_AFTER_FILE_AND_DIRECTORY_FSYNC';
  readonly rootIdentity: string;
  readonly recordSha256: string;
  readonly observedAt: MLBProspectiveClockObservation;
}

export type MLBProspectivePublication = 'claim' | 'intent-id' | 'intent' | 'commit-start' | 'body' | 'receipt' | 'result' | 'plan-lock';
export type MLBProspectiveStoreBoundary = 'temp-open' | 'write' | 'file-fsync' | 'link' | 'temp-unlink' | 'directory-fsync' | 'read-back';
export interface MLBProspectiveAcquisitionStoreOptions {
  readonly captureRoot: string;
  readonly clock: MLBProspectiveClock;
  // Test seam only: can throw before an operation, never replace any syscall.
  readonly beforeBoundary?: (record: MLBProspectivePublication, boundary: MLBProspectiveStoreBoundary) => void;
}

type StoreErrorCode = 'UNSAFE_ROOT' | 'INVALID_INPUT' | 'COLLISION' | 'STORAGE_FAILURE'
  | 'MISSING_CLAIM' | 'MISSING_INTENT' | 'MISSING_BODY' | 'MISSING_RECEIPT' | 'MISSING_RESULT'
  | 'INTERRUPTED' | 'INVALID_RECORD' | 'INVALID_CLOCK' | 'READ_BACK_FAILURE';
export class MLBProspectiveAcquisitionStoreError extends Error {
  constructor(readonly code: StoreErrorCode, readonly operation: string, cause?: unknown) {
    super(`${code}: ${operation}`, { cause });
    this.name = 'MLBProspectiveAcquisitionStoreError';
  }
}

interface Root {
  readonly path: string;
  readonly identity: string;
  readonly clock: MLBProspectiveClock;
  readonly before?: MLBProspectiveAcquisitionStoreOptions['beforeBoundary'];
}

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function errorCode(error: unknown): unknown {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined;
}

function input<T extends z.ZodTypeAny>(schema: T, value: unknown, operation: string): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new MLBProspectiveAcquisitionStoreError('INVALID_INPUT', operation, parsed.error);
  return parsed.data;
}

function within(path: string, parent: string): boolean {
  return path === parent || path.startsWith(`${parent}${sep}`);
}

async function getRoot(options: MLBProspectiveAcquisitionStoreOptions): Promise<Root> {
  const { captureRoot, clock, beforeBoundary } = options;
  try {
    if (typeof captureRoot !== 'string' || !isAbsolute(captureRoot) || resolve(captureRoot) !== captureRoot
        || typeof clock !== 'function' || captureRoot === sep || /[\u0000-\u001f\\]/.test(captureRoot)) throw new Error('Invalid root path or clock');
    const canonical = await realpath(captureRoot);
    const folded = canonical.toLowerCase();
    if (canonical !== captureRoot || [repoRoot, protectedEvidenceRoot].some((protectedRoot) => {
      const protectedPath = protectedRoot.toLowerCase();
      return within(folded, protectedPath) || within(protectedPath, folded);
    })) throw new Error('Capture root must not alias or overlap project storage');
    // Check each path component, even on filesystems where realpath might
    // normalize aliased names. No symlink is a supported root component.
    const parts = captureRoot.split(sep).filter(Boolean);
    let parent: string = sep;
    for (const part of parts) {
      parent = join(parent, part);
      if (!(await lstat(parent)).isDirectory()) throw new Error('Non-directory or symlink in capture path');
    }
    const stat = await lstat(captureRoot, { bigint: true });
    if (!stat.isDirectory() || (stat.mode & BigInt(0o777)) !== BigInt(0o700) || process.getuid === undefined
        || stat.uid !== BigInt(process.getuid())) throw new Error('Capture root must be owned by the process user and mode 0700');
    return { path: canonical, identity: sha256(JSON.stringify([canonical, String(stat.dev), String(stat.ino)])), clock, before: beforeBoundary };
  } catch (error) {
    throw new MLBProspectiveAcquisitionStoreError('UNSAFE_ROOT', 'capture root', error);
  }
}

function stamp(root: Root, previous: MLBProspectiveClockObservation | null): MLBProspectiveClockObservation {
  try {
    const current = mlbProspectiveClockObservationSchema.parse(root.clock());
    if (!isOrderedProspectiveClockObservation(previous, current)) throw new Error('Clock rollback');
    return current;
  } catch (error) {
    throw new MLBProspectiveAcquisitionStoreError('INVALID_CLOCK', 'store clock observation', error);
  }
}

function ack(root: Root, recordSha256: string, previous: MLBProspectiveClockObservation | null): MLBProspectiveDurabilityAcknowledgment {
  return Object.freeze({ provenance: 'PROCESS_OBSERVED_AFTER_FILE_AND_DIRECTORY_FSYNC',
    rootIdentity: root.identity, recordSha256, observedAt: stamp(root, previous) });
}

function binding(root: Root) {
  return { version: 1, designation: 'SYNTHETIC', rootIdentity: root.identity } as const;
}

function json(value: object): Buffer {
  return Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
}

async function publish(root: Root, name: string, record: MLBProspectivePublication, bytes: Uint8Array): Promise<void> {
  const destination = join(root.path, name);
  const temporary = join(root.path, `.s18b1-${record}-${randomUUID()}.tmp`);
  const state: { edge: MLBProspectiveStoreBoundary } = { edge: 'temp-open' };
  try {
    const at = (boundary: MLBProspectiveStoreBoundary) => { state.edge = boundary; root.before?.(record, boundary); };
    at('temp-open');
    const file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      at('write');
      await file.writeFile(bytes);
      at('file-fsync');
      await file.sync();
    } finally {
      await file.close();
    }
    // Same-directory link is atomic and fails on an existing destination. A
    // failure leaves diagnostic residue; never retry, repair or replace it.
    at('link');
    await link(temporary, destination);
    at('temp-unlink');
    await unlink(temporary);
    const dir = await open(root.path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      at('directory-fsync');
      await dir.sync();
    } finally {
      await dir.close();
    }
  } catch (error) {
    const code = state.edge === 'link' && errorCode(error) === 'EEXIST' ? 'COLLISION' : 'STORAGE_FAILURE';
    throw new MLBProspectiveAcquisitionStoreError(code, `${record}:${state.edge}`, error);
  }
}

async function boundedRead(root: Root, name: string, max: number, missing: StoreErrorCode): Promise<Buffer> {
  try {
    const handle = await open(join(root.path, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > max || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) {
        throw new MLBProspectiveAcquisitionStoreError('INVALID_RECORD', name);
      }
      const bytes = Buffer.alloc(stat.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length !== stat.size) throw new MLBProspectiveAcquisitionStoreError('INVALID_RECORD', `${name}: length changed`);
      return bytes.subarray(0, length);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof MLBProspectiveAcquisitionStoreError) throw error;
    const code = errorCode(error);
    throw new MLBProspectiveAcquisitionStoreError(code === 'ENOENT' ? missing : code === 'ELOOP' ? 'INVALID_RECORD' : 'STORAGE_FAILURE', name, error);
  }
}

async function recordRead<T extends z.ZodTypeAny>(
  root: Root, name: string, schema: T, missing: StoreErrorCode,
): Promise<{ value: z.output<T>; bytes: Buffer }> {
  const bytes = await boundedRead(root, name, maxRecordBytes, missing);
  try {
    const value: z.output<T> = schema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    // Canonical writer bytes reject duplicate keys, unknown fields, alternate
    // encodings and trailing data. This is consistency, not a signature.
    if (value.rootIdentity !== root.identity || !bytes.equals(json(value))) throw new Error('Record identity or encoding');
    return { value, bytes };
  } catch (error) {
    throw new MLBProspectiveAcquisitionStoreError('INVALID_RECORD', name, error);
  }
}

function checkIdentity(ok: boolean, label: string): void {
  if (!ok) throw new MLBProspectiveAcquisitionStoreError('INVALID_RECORD', label);
}
function sameRun(left: Run, right: Run): boolean {
  return left.runId === right.runId && left.planDigest === right.planDigest;
}
function sameAttempt(left: Attempt, right: Attempt): boolean {
  return sameRun(left, right) && left.attemptId === right.attemptId && left.attemptNumber === right.attemptNumber;
}
const claimName = (run: Run) => `${run.runId}.claim.json`;
const intentIdName = (attempt: Attempt) => `${attempt.runId}.id.${attempt.attemptId}.json`;
const slot = (attempt: Attempt) => `${attempt.runId}.attempt.${attempt.attemptNumber}`;

async function checkClaim(root: Root, run: Run): Promise<void> {
  const { value } = await recordRead(root, claimName(run), claimSchema, 'MISSING_CLAIM');
  checkIdentity(sameRun(value.run, run), 'Run claim identity');
}

export async function claimAcquisitionRun(options: MLBProspectiveAcquisitionStoreOptions, runInput: Run) {
  const run = input(runIdSchema, runInput, 'run claim');
  const root = await getRoot(options);
  const bytes = json({ ...binding(root), kind: 'run-claim', run });
  await publish(root, claimName(run), 'claim', bytes);
  const acknowledgment = ack(root, sha256(bytes), null);
  await checkClaim(root, run);
  return acknowledgment;
}

export async function recordAcquisitionAttemptIntent(options: MLBProspectiveAcquisitionStoreOptions, intentInput: Intent) {
  const intent = input(intentSchema, intentInput, 'attempt intent');
  const root = await getRoot(options);
  await checkClaim(root, intent);
  const bytes = json({ ...binding(root), kind: 'attempt-intent', intent });
  // Both the ID and number are reserved exclusively. Interrupted reservations
  // are deliberately not rolled back; do not reuse the ID or resume the write.
  await publish(root, intentIdName(intent), 'intent-id', bytes);
  await publish(root, `${slot(intent)}.intent.json`, 'intent', bytes);
  const acknowledgment = ack(root, sha256(bytes), null);
  const request = await readIntent(root, intent);
  checkIdentity(prospectiveEvidenceUrl(request) === prospectiveEvidenceUrl(intent.request), 'Intent request mismatch');
  return acknowledgment;
}

async function readIntent(root: Root, attempt: Attempt): Promise<MLBProspectiveEvidenceRequest> {
  await checkClaim(root, attempt);
  const { value, bytes } = await recordRead(root, `${slot(attempt)}.intent.json`, intentRecordSchema, 'MISSING_INTENT');
  const reservation = await recordRead(root, intentIdName(attempt), intentRecordSchema, 'MISSING_INTENT');
  checkIdentity(sameAttempt(value.intent, attempt) && bytes.equals(reservation.bytes), 'Attempt intent identity');
  return value.intent.request;
}

export async function lockAcquisitionPopulationPlan(
  options: MLBProspectiveAcquisitionStoreOptions, runInput: Run, populationPlanDigest: string,
) {
  const run = input(runIdSchema, runInput, 'population plan run');
  const plan = input(digest, populationPlanDigest, 'population plan digest');
  const root = await getRoot(options);
  await checkClaim(root, run);
  const name = `${run.runId}.population-lock.json`;
  const bytes = json({ ...binding(root), kind: 'population-plan-lock', run, populationPlanDigest: plan });
  await publish(root, name, 'plan-lock', bytes);
  const acknowledgment = ack(root, sha256(bytes), null);
  const verified = await recordRead(root, name, planLockSchema, 'INVALID_RECORD');
  checkIdentity(verified.bytes.equals(bytes), 'Population-plan lock mismatch');
  return acknowledgment;
}

// A recovered record establishes byte consistency only. Disk cannot prove
// whether the publishing runtime ever observed successful fsync. The ack is
// sampled after persistence, returned only after read-back, and never revived
// by a future read. S18B.2 must handle chronology, conservative UTC intervals
// and any independent anchoring of acknowledgments that were actually observed.
export interface MLBProspectiveVerifiedAcquisitionAttempt {
  readonly receipt: MLBProspectiveAcquisitionReceipt;
  readonly bytes: Uint8Array;
  readonly receiptSha256: string;
  readonly durabilityAcknowledgment: null;
}

function lastTiming(observation: MLBProspectiveEvidenceObservation): MLBProspectiveClockObservation | null {
  return observation.timing.interrupted ?? observation.timing.eof ?? observation.timing.headersReceived ?? observation.timing.initiated;
}

async function verify(root: Root, attempt: Attempt): Promise<MLBProspectiveVerifiedAcquisitionAttempt> {
  const request = await readIntent(root, attempt);
  const name = slot(attempt);
  const started = await recordRead(root, `${name}.commit-start.json`, commitStartSchema, 'INTERRUPTED');
  checkIdentity(sameAttempt(started.value.attempt, attempt), 'Commit-start identity');
  const { value: receipt, bytes: receiptBytes } = await recordRead(root, `${name}.receipt.json`, receiptSchema, 'MISSING_RECEIPT');
  checkIdentity(sameAttempt(receipt.attempt, attempt) && receipt.observation.url === prospectiveEvidenceUrl(request)
    && isOrderedProspectiveClockObservation(lastTiming(receipt.observation), receipt.receiptPreparedAt), 'Receipt consistency');
  const bytes = await boundedRead(root, `${name}.body`, prospectiveEvidenceBodyCeiling(request), 'MISSING_BODY');
  checkIdentity(bytes.length === receipt.observation.byteLength && sha256(bytes) === receipt.observation.bodySha256, 'Body length or digest');
  const receiptSha256 = sha256(receiptBytes);
  const { value: result } = await recordRead(root, `${name}.result.json`, resultSchema, 'MISSING_RESULT');
  checkIdentity(sameAttempt(result.attempt, attempt) && result.receiptSha256 === receiptSha256, 'Attempt-result binding');
  return Object.freeze({ receipt, bytes, receiptSha256, durabilityAcknowledgment: null });
}

export async function readVerifiedAcquisitionAttempt(options: MLBProspectiveAcquisitionStoreOptions, attemptInput: Attempt) {
  const attempt = input(attemptIdSchema, attemptInput, 'attempt read');
  return verify(await getRoot(options), attempt);
}

// Diagnostic only, even if other files happen to be present. Does not
// establish a receipt, complete-body EOF, durability or cutoff eligibility.
export async function inspectUnverifiedAcquisitionBody(options: MLBProspectiveAcquisitionStoreOptions, attemptInput: Attempt) {
  const attempt = input(attemptIdSchema, attemptInput, 'diagnostic body read');
  const root = await getRoot(options);
  const request = await readIntent(root, attempt);
  const bytes = await boundedRead(root, `${slot(attempt)}.body`, prospectiveEvidenceBodyCeiling(request), 'MISSING_BODY');
  return Object.freeze({ classification: 'UNVERIFIED_BODY' as const, bytes, byteLength: bytes.length, bodySha256: sha256(bytes) });
}

export async function commitAcquisitionAttempt(
  options: MLBProspectiveAcquisitionStoreOptions, attemptInput: Attempt, observed: MLBProspectiveEvidenceObservation,
) {
  const attempt = input(attemptIdSchema, attemptInput, 'attempt commit');
  let bytes: Uint8Array;
  try {
    bytes = copyProspectiveEvidenceBytes(observed);
  } catch (error) {
    throw new MLBProspectiveAcquisitionStoreError('INVALID_INPUT', 'transport observation provenance', error);
  }
  const observation = input(mlbProspectiveEvidenceObservationSchema, {
    ...observed, byteLength: bytes.length, bodySha256: sha256(bytes),
  }, 'transport observation');
  const root = await getRoot(options);
  const request = await readIntent(root, attempt);
  checkIdentity(observation.url === prospectiveEvidenceUrl(request), 'Observation request does not match intent');
  const name = slot(attempt);
  await publish(root, `${name}.commit-start.json`, 'commit-start', json({ ...binding(root), kind: 'attempt-commit-start', attempt }));
  await publish(root, `${name}.body`, 'body', bytes);
  const receiptPreparedAt = stamp(root, lastTiming(observation));
  const receiptBytes = json({ ...binding(root), kind: 'attempt-receipt', attempt, observation, receiptPreparedAt });
  await publish(root, `${name}.receipt.json`, 'receipt', receiptBytes);
  const receiptSha256 = sha256(receiptBytes);
  await publish(root, `${name}.result.json`, 'result', json({ ...binding(root), kind: 'attempt-result', attempt, receiptSha256 }));
  const durabilityAcknowledgment = ack(root, receiptSha256, receiptPreparedAt);
  try {
    root.before?.('result', 'read-back');
    const verified = await verify(root, attempt);
    checkIdentity(verified.receiptSha256 === receiptSha256, 'Published receipt differs from read-back');
    return Object.freeze({ ...verified, durabilityAcknowledgment });
  } catch (error) {
    throw new MLBProspectiveAcquisitionStoreError('READ_BACK_FAILURE', 'committed attempt', error);
  }
}

// The caller owns the canonical encoding; publish and verify exactly its bytes.
const maxPopulationPlanBytes = 16 * 1024 * 1024;
const populationBytesName = (run: Run) => `${run.runId}.population-plan`;

export async function readVerifiedAcquisitionPopulationPlan(
  options: MLBProspectiveAcquisitionStoreOptions, runInput: Run, expectedDigest: string,
) {
  const run = input(runIdSchema, runInput, 'exact population plan run');
  const populationPlanDigest = input(digest, expectedDigest, 'exact population plan digest');
  const root = await getRoot(options);
  await checkClaim(root, run);
  root.before?.('plan-lock', 'read-back');
  const lock = await recordRead(root, `${run.runId}.population-lock.json`, planLockSchema, 'INVALID_RECORD');
  checkIdentity(sameRun(run, lock.value.run) && lock.value.populationPlanDigest === populationPlanDigest,
    'Exact population-plan lock identity');
  const bytes = await boundedRead(root, populationBytesName(run), maxPopulationPlanBytes, 'INVALID_RECORD');
  checkIdentity(bytes.length > 0 && sha256(bytes) === populationPlanDigest, 'Exact population-plan bytes');
  // A read-back never reconstructs an acknowledgment.
  return Object.freeze({ bytes, rootIdentity: root.identity, populationPlanDigest, lockSha256: sha256(lock.bytes) });
}

export async function lockExactAcquisitionPopulationPlan(
  options: MLBProspectiveAcquisitionStoreOptions, runInput: Run, canonicalBytes: Uint8Array,
) {
  const run = input(runIdSchema, runInput, 'exact population plan run');
  if (!(canonicalBytes instanceof Uint8Array) || canonicalBytes.length === 0 || canonicalBytes.length > maxPopulationPlanBytes) {
    throw new MLBProspectiveAcquisitionStoreError('INVALID_INPUT', 'exact population plan byte length');
  }
  const bytes = Buffer.from(canonicalBytes);
  const root = await getRoot(options);
  await checkClaim(root, run);
  await publish(root, populationBytesName(run), 'plan-lock', bytes);
  const acknowledgment = await lockAcquisitionPopulationPlan(options, run, sha256(bytes));
  const verified = await readVerifiedAcquisitionPopulationPlan(options, run, sha256(bytes));
  checkIdentity(verified.rootIdentity === root.identity && acknowledgment.rootIdentity === root.identity
    && verified.lockSha256 === acknowledgment.recordSha256 && verified.bytes.equals(bytes), 'Exact plan acknowledgment linkage');
  return Object.freeze({ ...verified, acknowledgment });
}
