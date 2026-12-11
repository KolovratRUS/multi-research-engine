import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { formatMLBCalendarDate } from '@/lib/backtesting/mlb/live-history/historical-date';
import { MLB_RETAINED_PRIMARY_ARTIFACT_PINS_V1 as PINS } from './mlb-operational-team-history-retained-schedule-pins-v1';

export interface MLBRetainedPrimaryTeamHistorySelectionV1 {
  readonly targetGamePk: number;
  readonly intendedTeamId: number;
  readonly gameTypePolicy: 'UNRESTRICTED_HISTORICAL_EXPERIMENT';
}

export interface MLBRetainedPrimaryTeamHistoryBytesV1 {
  readonly primaryInputs: Uint8Array;
  readonly scheduleProjection: Uint8Array;
  readonly scheduleAcquisition: Uint8Array;
}

interface RetainedArtifactPin {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

type Source = 'S9' | 'S11R';
const ENDPOINT = '/api/v1/schedule';

/** Audit only: a projection index is not authenticated provider sequence. */
export interface MLBHistoricalCompletedEarlyEvidenceReferenceV1 {
  readonly kind: 'AUTHENTICATED_RETAINED_SCHEDULE_PROJECTION';
  readonly identityBasis: 'PROVIDER_SCHEDULE_ROW_VERIFIED_AGAINST_RETAINED_ARTIFACT';
  readonly source: Source;
  readonly primaryInputs: RetainedArtifactPin;
  readonly scheduleProjection: RetainedArtifactPin;
  readonly scheduleAcquisition: RetainedArtifactPin;
  readonly retainedProjectionIndex: number;
  readonly collectionScheduleIndex: number;
  readonly targetGamePk: number;
  readonly intendedTeamId: number;
  readonly cutoffEpochMs: number;
  readonly excludedGamePk: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly sourceSeason: 2026;
  readonly rawGameType: string;
  readonly officialDate: string;
  readonly scheduledStartEpochMs: number;
  readonly normalizedScheduleStatus: 'UNKNOWN';
  readonly detailedState: 'Completed Early';
  readonly codedGameState: 'F';
  readonly abstractGameState: 'Final';
  readonly endpoint: typeof ENDPOINT;
  readonly requestUrl: string;
  readonly httpStatus: 200;
  readonly receiptOrAcquiredAtEpochMs: number;
}

type Row = Record<string, unknown>;
type Binding = MLBHistoricalCompletedEarlyEvidenceReferenceV1 | null;

function row(value: unknown): Row | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Row : null;
}

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function canonicalDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// The retained converter emits UTC ISO seconds (with optional millisecond precision).
function instant(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{3})?(?:Z|\+00:00)$/.exec(value);
  if (match === null || match[0] !== value) return null;
  const canonical = `${match[1]}${match[2] ?? '.000'}Z`;
  const date = new Date(canonical);
  return Number.isFinite(date.getTime()) && date.toISOString() === canonical ? date : null;
}

function revive(value: unknown, keys: readonly string[]): unknown {
  const original = row(value);
  if (original === null) return value;
  const revived = { ...original };
  for (const key of keys) {
    const date = instant(original[key]);
    // Invalid fields remain invalid for the unchanged contract validator.
    if (date !== null) revived[key] = date;
  }
  return revived;
}

function snapshot(input: unknown, pin: RetainedArtifactPin): Uint8Array | null {
  if (!(input instanceof Uint8Array) || input.byteLength !== pin.bytes) return null;
  const bytes = new Uint8Array(input);
  return createHash('sha256').update(bytes).digest('hex') === pin.sha256 ? bytes : null;
}

function decode(bytes: Uint8Array): Row | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return row(parsed);
  } catch {
    return null;
  }
}

function lockedScope(target: unknown, team: unknown) {
  switch (target) {
    case 822835: return team === 141 || team === 115 ? { source: 'S9' as const, home: 141, away: 115 } : null;
    case 823078: return team === 138 || team === 121 ? { source: 'S9' as const, home: 138, away: 121 } : null;
    case 823157: return team === 136 || team === 147 ? { source: 'S9' as const, home: 136, away: 147 } : null;
    case 823071: return team === 138 || team === 114 ? { source: 'S11R' as const, home: 138, away: 114 } : null;
    default: return null;
  }
}

interface Acquisition {
  readonly url: string;
  readonly timestamp: string;
  readonly epochMs: number;
  readonly bodyBytes: number;
  readonly bodySha256: string;
  readonly query: string;
}

function acquisitionFor(source: Source, projection: Row, ledger: Row): Acquisition | null {
  const phase = `P5F-C7B-S5B-${source}`;
  if (projection.phase !== phase) return null;
  let url: unknown, timestamp: unknown, bytes: unknown, sha256: unknown, params: unknown;
  if (source === 'S9') {
    if (ledger.phase !== phase || ledger.endpoint !== ENDPOINT || ledger.status !== 200 ||
        ledger.requestCount !== 1 || ledger.retryAttempts !== 0 ||
        projection.fullResponseStatus !== 200 || projection.fullResponseUrl !== ledger.url ||
        projection.acquiredAt !== ledger.acquiredAt || projection.fullResponseBytes !== ledger.bytes ||
        projection.fullResponseSha256 !== ledger.sha256 ||
        !isDeepStrictEqual(projection.fullResponseParams, ledger.params)) return null;
    ({ url, acquiredAt: timestamp, bytes, sha256, params } = ledger);
  } else {
    const retained = row(projection.acquisition);
    const body = row(projection.fullResponse);
    const dispatched = instant(retained?.dispatchTime);
    const received = instant(retained?.receiptTime);
    const acquired = instant(retained?.acquisitionTime);
    if (projection.recordType !== 'scheduleAllowlistedOriginalProjection' ||
        ledger.version !== 's11r-schedule-attempt-ledger-v1' ||
        retained === null || body === null || !Array.isArray(ledger.attempts) || ledger.attempts.length !== 1 ||
        !isDeepStrictEqual(ledger.attempts[0], retained) || retained.attempt !== 1 ||
        retained.status !== 'COMPLETED' || retained.httpStatus !== 200 ||
        dispatched === null || received === null || acquired === null || dispatched > received || received > acquired ||
        ledger.updatedAt !== retained.acquisitionTime || body.bytes !== retained.bodyBytes || body.sha256 !== retained.bodySha256) return null;
    ({ url, receiptTime: timestamp, bodyBytes: bytes, bodySha256: sha256, params } = retained);
  }
  const acquired = instant(timestamp);
  const query = typeof url === 'string' ? url.split('?')[1] : undefined;
  const p = row(params);
  if (typeof url !== 'string' || typeof timestamp !== 'string' || acquired === null ||
      !positiveId(bytes) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      query === undefined || url !== `https://statsapi.mlb.com${ENDPOINT}?${query}` || p === null ||
      p.startDate !== '2026-01-01' || p.endDate !== '2026-12-31' || p.hydrate !== 'probablePitcher,venue' ||
      p.sportId !== (source === 'S9' ? '1' : 1)) return null;
  const search = new URLSearchParams(query);
  if (Array.from(search).length !== 4 || Object.keys(p).length !== 4 ||
      !Object.entries(p).every(([key, value]) => search.get(key) === String(value))) return null;
  return { url, timestamp, epochMs: acquired.getTime(), bodyBytes: bytes, bodySha256: sha256, query };
}

// Reproduce only the sealed S14R conversion, not a live-provider status policy.
function retainedStatus(status: Row | null): string {
  switch (status?.detailedState) {
    case 'Final': case 'Game Over': return 'FINAL';
    case 'Postponed': return 'POSTPONED';
    case 'Cancelled': return 'CANCELLED';
    case 'Suspended': return 'SUSPENDED';
    case 'Completed Early': return 'UNKNOWN';
    default: return status?.abstractGameState === 'Live' ? 'LIVE' :
      status?.abstractGameState === 'Preview' ? 'UPCOMING' : 'UNKNOWN';
  }
}

function matchesSlot(raw: Row, slot: Row, projectionPath: string, acquiredAt: string): boolean {
  const season = typeof raw.providerSeason === 'string' && /^\d{4}$/.test(raw.providerSeason)
    ? Number(raw.providerSeason) : null;
  return slot.gamePk === raw.gamePk && slot.homeTeamId === raw.homeTeamId && slot.awayTeamId === raw.awayTeamId &&
    slot.sourceSeason === season && slot.rawGameType === raw.rawGameType && slot.officialDate === raw.officialDate &&
    slot.scheduledStart === raw.scheduledStart && slot.status === retainedStatus(row(raw.status)) &&
    slot.scheduleSource === projectionPath && slot.acquiredAt === acquiredAt &&
    slot.providerObservationTime === null && slot.providerSequence === null &&
    slot.doubleHeader === raw.doubleHeader && slot.gameNumber === raw.gameNumber &&
    slot.rescheduledFromGamePk === raw.rescheduledFromGamePk;
}

function matchesS9Receipt(raw: Row, acquisition: Acquisition): boolean {
  const receipt = row(raw.acquisition);
  return receipt !== null && receipt.endpoint === ENDPOINT && receipt.url === acquisition.url &&
    receipt.status === 200 && receipt.acquiredAt === acquisition.timestamp &&
    receipt.responseBytes === acquisition.bodyBytes && receipt.responseSha256 === acquisition.bodySha256;
}

/** Internal trusted decoder. Only the adapter's dedicated byte entry point consumes its result. */
export function resolveMLBRetainedPrimaryScheduleV1(
  envelope: MLBRetainedPrimaryTeamHistoryBytesV1,
  selection: MLBRetainedPrimaryTeamHistorySelectionV1,
): { readonly collection: Row; readonly byScheduleIndex: ReadonlyMap<number, Binding> } | null {
  if (selection?.gameTypePolicy !== 'UNRESTRICTED_HISTORICAL_EXPERIMENT' || envelope == null) return null;
  const { targetGamePk, intendedTeamId } = selection;
  const scope = lockedScope(targetGamePk, intendedTeamId);
  if (scope === null) return null;
  const { source } = scope;
  const pins = PINS[source];
  const primaryBytes = snapshot(envelope.primaryInputs, PINS.primaryInputs);
  const projectionBytes = snapshot(envelope.scheduleProjection, pins.projection);
  const acquisitionBytes = snapshot(envelope.scheduleAcquisition, pins.acquisition);
  if (primaryBytes === null || projectionBytes === null || acquisitionBytes === null) return null;
  const primary = decode(primaryBytes);
  const projection = decode(projectionBytes);
  const ledger = decode(acquisitionBytes);
  if (!Array.isArray(primary?.primary) || projection === null || ledger === null || !Array.isArray(projection.observations)) return null;
  const cells: readonly unknown[] = primary.primary;
  const matches = cells.map(row).filter((cell) => {
    const c = row(cell?.collection);
    return c?.targetGamePk === targetGamePk && c.intendedTeamId === intendedTeamId;
  });
  if (matches.length !== 1) return null;
  const cell = matches[0];
  const c = row(cell?.collection);
  const cutoff = instant(c?.cutoff);
  const start = instant(c?.scheduledStart);
  const acquisition = acquisitionFor(source, projection, ledger);
  if (cell === null || c === null || cutoff === null || start === null || acquisition === null ||
      c.acquisitionMode !== 'HISTORICAL_RECONSTRUCTION' || c.season !== 2026 || c.seasonSource !== 'PROVIDER_METADATA' ||
      c.targetHomeTeamId !== scope.home || c.targetAwayTeamId !== scope.away ||
      start.getTime() - cutoff.getTime() !== 360 * 60 * 1000 || c.scheduleSource !== pins.projection.path ||
      c.scheduleAcquiredAt !== acquisition.timestamp || c.scheduleQueryScope !== acquisition.query ||
      !isDeepStrictEqual(cell.source, { artifact: pins.acquisition.path, receiptOrAcquiredAt: acquisition.timestamp,
        url: acquisition.url, bodySha256: acquisition.bodySha256 }) ||
      !Array.isArray(c.schedule) || !Array.isArray(c.outcomes) || !Array.isArray(cell.scheduleReferences)) return null;
  const schedules: readonly unknown[] = c.schedule;
  const outcomes: readonly unknown[] = c.outcomes;
  const refs: readonly unknown[] = cell.scheduleReferences;
  const retainedRows: readonly unknown[] = projection.observations;
  const cutoffDate = formatMLBCalendarDate(cutoff);
  const applicable = retainedRows.flatMap((value, index) => {
    const raw = row(value);
    if (raw !== null && raw.gamePk !== targetGamePk && (
      (positiveId(raw.homeTeamId) && positiveId(raw.awayTeamId) && raw.homeTeamId !== intendedTeamId && raw.awayTeamId !== intendedTeamId) ||
      (typeof raw.officialDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.officialDate) && raw.officialDate > cutoffDate)
    )) return [];
    return [{ raw, index }];
  });
  if (schedules.length !== applicable.length || refs.length !== applicable.length) return null;

  const byScheduleIndex = new Map<number, Binding>();
  for (const [i, { raw, index }] of applicable.entries()) {
    const slot = row(schedules[i]);
    const ref = row(refs[i]);
    if (raw === null || slot === null || ref === null || ref.index !== index || ref.array !== 'observations' ||
        ref.retainedProjectionOnly !== true || ref.artifact !== pins.projection.path || !isDeepStrictEqual(ref.raw, raw) ||
        !matchesSlot(raw, slot, pins.projection.path, acquisition.timestamp) ||
        (source === 'S9' && !matchesS9Receipt(raw, acquisition))) {
      byScheduleIndex.set(i, null);
      continue;
    }
    const status = row(raw.status);
    if (status?.detailedState !== 'Completed Early') continue;
    const scheduled = instant(raw.scheduledStart);
    const { gamePk, homeTeamId, awayTeamId, officialDate, rawGameType } = raw;
    if (status.codedGameState !== 'F' || status.abstractGameState !== 'Final' || slot.status !== 'UNKNOWN' ||
        !positiveId(gamePk) || gamePk === targetGamePk || !positiveId(homeTeamId) || !positiveId(awayTeamId) ||
        homeTeamId === awayTeamId || (homeTeamId !== intendedTeamId && awayTeamId !== intendedTeamId) ||
        raw.providerSeason !== '2026' || typeof rawGameType !== 'string' || rawGameType.trim() !== rawGameType || !rawGameType ||
        !canonicalDate(officialDate) || officialDate > cutoffDate || scheduled === null || scheduled >= cutoff ||
        scheduled.getTime() > acquisition.epochMs) {
      byScheduleIndex.set(i, null);
      continue;
    }
    byScheduleIndex.set(i, Object.freeze({
      kind: 'AUTHENTICATED_RETAINED_SCHEDULE_PROJECTION',
      identityBasis: 'PROVIDER_SCHEDULE_ROW_VERIFIED_AGAINST_RETAINED_ARTIFACT',
      source, primaryInputs: PINS.primaryInputs, scheduleProjection: pins.projection, scheduleAcquisition: pins.acquisition,
      retainedProjectionIndex: index, collectionScheduleIndex: i, targetGamePk, intendedTeamId,
      cutoffEpochMs: cutoff.getTime(), excludedGamePk: gamePk, homeTeamId, awayTeamId, sourceSeason: 2026,
      rawGameType, officialDate, scheduledStartEpochMs: scheduled.getTime(), normalizedScheduleStatus: 'UNKNOWN',
      detailedState: 'Completed Early', codedGameState: 'F', abstractGameState: 'Final',
      endpoint: ENDPOINT, requestUrl: acquisition.url, httpStatus: 200, receiptOrAcquiredAtEpochMs: acquisition.epochMs,
    }));
  }

  return {
    collection: {
      ...c, cutoff, scheduledStart: start, scheduleAcquiredAt: new Date(acquisition.epochMs),
      schedule: schedules.map((value) => revive(value, ['scheduledStart', 'acquiredAt', 'providerObservationTime'])),
      outcomes: outcomes.map((value) => revive(value, ['completedAt', 'acquiredAt', 'providerObservationTime'])),
    },
    byScheduleIndex,
  };
}
