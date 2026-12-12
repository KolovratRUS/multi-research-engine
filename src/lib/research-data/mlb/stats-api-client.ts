import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  DataProvenance,
  MLBVenue,
  MLBScheduleResult,
  ProbablePitchersResult,
  PitcherSeasonStatsResult,
  PitcherRecentFormResult,
  TeamBattingStatsResult,
  TeamPitchingStatsResult,
} from '../types';
import {
  ResearchDataError,
  ResearchDataValidationError,
  ResearchDataTimeoutError,
  ResearchDataUnavailableError,
} from '../errors';

const MLB_API_BASE = 'https://statsapi.mlb.com/api/v1';

const EVIDENCE_ORIGIN = new URL(MLB_API_BASE).origin;
export const MLB_PROSPECTIVE_ENTITY_HASH_SCOPE = 'CONTENT_DECODED_ENTITY_BYTES' as const;
const officialDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && value >= '0001-01-01' && date.toISOString().slice(0, 10) === value;
});
export const mlbProspectiveEvidenceRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schedule'), startDate: officialDate, endDate: officialDate }).strict(),
  z.object({ kind: z.literal('prior-game-feed'), gamePk: z.number().int().positive().safe() }).strict(),
]).refine((request) => request.kind !== 'schedule' || request.startDate <= request.endDate).readonly();
export type MLBProspectiveEvidenceRequest = z.infer<typeof mlbProspectiveEvidenceRequestSchema>;

export function prospectiveEvidenceBodyCeiling(request: MLBProspectiveEvidenceRequest): number {
  return (request.kind === 'schedule' ? 16 : 8) * 1024 * 1024;
}

export function prospectiveEvidenceUrl(input: MLBProspectiveEvidenceRequest): string {
  const request = mlbProspectiveEvidenceRequestSchema.parse(input);
  if (request.kind === 'prior-game-feed') return `${EVIDENCE_ORIGIN}/api/v1.1/game/${request.gamePk}/feed/live`;
  const query = new URLSearchParams({ sportId: '1', startDate: request.startDate, endDate: request.endDate });
  return `${MLB_API_BASE}/schedule?${query}`;
}

export const mlbProspectiveClockObservationSchema = z.object({
  utcMs: z.number().int().nonnegative().max(8_640_000_000_000_000),
  monotonicMs: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER),
  uncertaintyMs: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict().readonly();
export type MLBProspectiveClockObservation = z.infer<typeof mlbProspectiveClockObservationSchema>;
export type MLBProspectiveClock = () => MLBProspectiveClockObservation;

export function isOrderedProspectiveClockObservation(
  prior: MLBProspectiveClockObservation | null, next: MLBProspectiveClockObservation,
): boolean {
  return prior === null || (prior.utcMs <= next.utcMs && prior.monotonicMs <= next.monotonicMs);
}

// The trusted injected transport must obey the fixed destination, manual
// redirects, and abort, and stream content-decoded bytes. Reporting a redirect
// is not a defense against an adapter that has already followed it.
export type MLBProspectiveEvidenceTransport = (url: string, init: Readonly<{
  method: 'GET'; redirect: 'manual'; cache: 'no-store'; credentials: 'omit';
  headers: Readonly<{ Accept: 'application/json' }>; signal: AbortSignal;
}>) => Promise<Readonly<Pick<Response, 'status' | 'headers' | 'url' | 'redirected' | 'type'> & {
  body: ReadableStream<Uint8Array> | null;
}>>;

export interface MLBProspectiveEvidenceOptions {
  readonly transport: MLBProspectiveEvidenceTransport;
  readonly clock: MLBProspectiveClock;
  readonly timeoutMs: number;
  readonly maxBodyBytes?: number;
  readonly signal?: AbortSignal;
}

const headerValue = z.string().max(8192).refine((value) => !/[\r\n\0]/.test(value));
const headerFields = z.object({
  date: headerValue.optional(), age: headerValue.optional(), 'content-type': headerValue.optional(),
  'content-encoding': headerValue.optional(), 'cache-control': headerValue.optional(), etag: headerValue.optional(),
  'retry-after': headerValue.optional(), 'x-request-id': headerValue.optional(), 'x-mlb-request-id': headerValue.optional(),
}).strict();
const headerNames = headerFields.keyof().options;
const clockOrNull = mlbProspectiveClockObservationSchema.nullable();
const evidenceTiming = z.object({
  initiated: clockOrNull, headersReceived: clockOrNull, eof: clockOrNull, interrupted: clockOrNull, valid: z.boolean(),
}).strict().readonly();

export const mlbProspectiveEvidenceObservationSchema = z.object({
  request: mlbProspectiveEvidenceRequestSchema,
  url: z.string(),
  classification: z.enum(['complete', 'http_error', 'rate_limited', 'redirect', 'cancelled', 'timeout',
    'transport_error', 'body_error', 'size_exceeded', 'invalid_content_length', 'invalid_clock']),
  bodyState: z.enum(['not_received', 'partial', 'eof']),
  httpStatus: z.number().int().min(200).max(599).nullable(),
  headers: headerFields.readonly(),
  contentLength: z.enum(['absent', 'invalid', 'encoded_not_compared', 'matched', 'mismatch', 'not_compared']),
  timing: evidenceTiming,
  maxBodyBytes: z.number().int().positive().safe(),
  byteLength: z.number().int().nonnegative().safe(),
  bodySha256: z.string().regex(/^[0-9a-f]{64}$/),
  hashScope: z.literal(MLB_PROSPECTIVE_ENTITY_HASH_SCOPE),
}).strict().superRefine((observation, ctx) => {
  const { request, url, classification, httpStatus, timing, bodyState, maxBodyBytes, byteLength, contentLength } = observation;
  const samples = [timing.initiated, timing.headersReceived, timing.eof, timing.interrupted].filter((sample) => sample !== null);
  const finishedHttp = classification === 'complete' || classification === 'http_error' || classification === 'rate_limited';
  if (!mlbProspectiveEvidenceRequestSchema.safeParse(request).success || url !== prospectiveEvidenceUrl(request)
      || maxBodyBytes > prospectiveEvidenceBodyCeiling(request) || byteLength > maxBodyBytes
      || (bodyState === 'not_received' && byteLength !== 0)
      || (httpStatus === null && (bodyState !== 'not_received' || timing.headersReceived !== null
        || Object.keys(observation.headers).length !== 0 || contentLength !== 'absent'))
      || ((timing.eof !== null || timing.headersReceived !== null) && timing.initiated === null)
      || (timing.eof !== null && (bodyState !== 'eof' || timing.headersReceived === null))
      || (timing.valid && (!samples.every((sample, i) => isOrderedProspectiveClockObservation(samples[i - 1] ?? null, sample))
        || ((httpStatus !== null) !== (timing.headersReceived !== null))
        || ((bodyState === 'eof') !== (timing.eof !== null)) || (finishedHttp === (timing.interrupted !== null))))
      || (finishedHttp && (!timing.valid || bodyState !== 'eof' || contentLength === 'invalid' || contentLength === 'mismatch'))
      || (classification === 'complete' && httpStatus !== 200)
      || (classification === 'rate_limited' && httpStatus !== 429)
      || (classification === 'http_error' && (httpStatus === 200 || httpStatus === 429 || (httpStatus !== null && httpStatus >= 300 && httpStatus < 400)))
      || (classification === 'invalid_clock' && timing.valid)
      || (classification === 'size_exceeded' && (bodyState !== 'partial' || byteLength !== maxBodyBytes))
      || ((contentLength === 'matched' || contentLength === 'mismatch') && bodyState !== 'eof')) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent acquisition observation' });
  }
}).readonly();
export type MLBProspectiveEvidenceObservation = z.infer<typeof mlbProspectiveEvidenceObservationSchema>;

// The process-local association prevents caller-created observations from
// entering storage. Consumers can only obtain a copy of the original bytes.
const observedBodies = new WeakMap<MLBProspectiveEvidenceObservation, Uint8Array>();
export function copyProspectiveEvidenceBytes(observation: MLBProspectiveEvidenceObservation): Uint8Array {
  const bytes = observedBodies.get(observation);
  if (bytes === undefined) throw new TypeError('Expected an observed MLB evidence response');
  return Uint8Array.from(bytes);
}

class EvidenceStop extends Error {
  constructor(readonly classification: MLBProspectiveEvidenceObservation['classification']) {
    super(classification);
  }
}

function evidenceWait<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function acquireEvidence(
  input: MLBProspectiveEvidenceRequest, options: MLBProspectiveEvidenceOptions,
): Promise<MLBProspectiveEvidenceObservation> {
  const request = mlbProspectiveEvidenceRequestSchema.parse(input);
  const url = prospectiveEvidenceUrl(request);
  const { transport, clock, timeoutMs, signal } = options;
  const ceiling = prospectiveEvidenceBodyCeiling(request);
  const maxBodyBytes = options.maxBodyBytes === undefined ? ceiling : options.maxBodyBytes;
  if (typeof transport !== 'function' || typeof clock !== 'function'
      || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647
      || !Number.isInteger(maxBodyBytes) || maxBodyBytes < 1 || maxBodyBytes > ceiling) {
    throw new TypeError('Invalid MLB evidence transport options');
  }
  let prior: MLBProspectiveClockObservation | null = null;
  const timing: Record<'initiated' | 'headersReceived' | 'eof' | 'interrupted', MLBProspectiveClockObservation | null>
    & { valid: boolean } = { initiated: null, headersReceived: null, eof: null, interrupted: null, valid: true };
  function sample(event: 'initiated' | 'headersReceived' | 'eof' | 'interrupted') {
    try {
      const value = mlbProspectiveClockObservationSchema.parse(clock());
      if (!isOrderedProspectiveClockObservation(prior, value)) throw new Error('Clock rollback');
      timing[event] = prior = value;
    } catch {
      timing.valid = false;
      throw new EvidenceStop('invalid_clock');
    }
  }

  const controller = new AbortController();
  const cancel = () => controller.abort(new EvidenceStop('cancelled'));
  const expire = () => controller.abort(new EvidenceStop('timeout'));
  const deadline = performance.now() + timeoutMs;
  const timer = setTimeout(expire, timeoutMs);
  const expireIfElapsed = () => {
    if (performance.now() >= deadline) expire();
  };
  const check = () => {
    expireIfElapsed();
    controller.signal.throwIfAborted();
  };
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();

  let classification: MLBProspectiveEvidenceObservation['classification'];
  let bodyState: MLBProspectiveEvidenceObservation['bodyState'] = 'not_received';
  let httpStatus: number | null = null;
  let contentLength: MLBProspectiveEvidenceObservation['contentLength'] = 'absent';
  const headers: Partial<Record<(typeof headerNames)[number], string>> = {};
  let buffer: Uint8Array | undefined;
  let byteLength = 0;
  const pending: { stream?: ReadableStream<Uint8Array> | null } = {};
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    check();
    sample('initiated');
    check();
    const response = await evidenceWait(Promise.resolve(transport(url, {
      method: 'GET', redirect: 'manual', cache: 'no-store', credentials: 'omit',
      headers: { Accept: 'application/json' }, signal: controller.signal,
    })).then((received) => {
      pending.stream = received.body;
      if (controller.signal.aborted) void pending.stream?.cancel().catch(() => undefined);
      return received;
    }), controller.signal);
    check();
    if (response.type === 'opaqueredirect') throw new EvidenceStop('redirect');
    if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599) throw new EvidenceStop('transport_error');
    httpStatus = response.status;
    sample('headersReceived');
    for (const name of headerNames) {
      const value = headerValue.safeParse(response.headers.get(name));
      if (value.success) headers[name] = value.data;
    }
    if (response.redirected || response.url !== url || (httpStatus >= 300 && httpStatus < 400)) {
      throw new EvidenceStop('redirect');
    }
    const declared = response.headers.get('content-length');
    const encoding = response.headers.get('content-encoding')?.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase();
    let declaredLength: number | null = null;
    // Only a single supported coding can change the length scope. The adapter,
    // not the header, is trusted to deliver content-decoded entity bytes.
    if (encoding !== undefined && encoding !== 'identity' && encoding !== 'gzip') contentLength = 'invalid';
    else if (declared !== null) {
      if (!/^\d{1,16}$/.test(declared) || !Number.isSafeInteger(Number(declared))) contentLength = 'invalid';
      else if (encoding === 'gzip') contentLength = 'encoded_not_compared';
      else {
        contentLength = 'not_compared';
        declaredLength = Number(declared);
      }
    }
    if (response.body !== null) {
      bodyState = 'partial';
      reader = response.body.getReader();
      for (;;) {
        check();
        const chunk = await evidenceWait(reader.read(), controller.signal);
        check();
        if (chunk.done) break;
        if (!(chunk.value instanceof Uint8Array)) throw new EvidenceStop('body_error');
        const count = Math.min(chunk.value.byteLength, maxBodyBytes - byteLength);
        if (count > 0) {
          buffer ??= new Uint8Array(maxBodyBytes);
          buffer.set(chunk.value.subarray(0, count), byteLength);
          byteLength += count;
        }
        if (count < chunk.value.byteLength) throw new EvidenceStop('size_exceeded');
      }
    } else if (httpStatus === 200) {
      throw new EvidenceStop('body_error');
    }
    check();
    bodyState = 'eof';
    sample('eof');
    if (declaredLength !== null) contentLength = declaredLength === byteLength ? 'matched' : 'mismatch';
    if (contentLength === 'invalid' || contentLength === 'mismatch') throw new EvidenceStop('invalid_content_length');
    check();
    classification = httpStatus === 200 ? 'complete' : httpStatus === 429 ? 'rate_limited' : 'http_error';
  } catch (error) {
    // A rejected await can reach this handler before the deadline timer fires.
    if (!controller.signal.aborted && !(error instanceof EvidenceStop)) expireIfElapsed();
    const reason: unknown = controller.signal.aborted ? controller.signal.reason : error;
    classification = reason instanceof EvidenceStop
      ? reason.classification : httpStatus === null ? 'transport_error' : 'body_error';
    if (timing.valid) {
      try { sample('interrupted'); } catch { /* Keep the failure reason, with unusable timing. */ }
    }
    if (!controller.signal.aborted) controller.abort(new EvidenceStop(classification));
    if (reader !== undefined) void reader.cancel().catch(() => undefined);
    else void pending.stream?.cancel().catch(() => undefined);
  } finally {
    reader?.releaseLock();
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
  const bytes = buffer === undefined ? new Uint8Array() : byteLength === buffer.length ? buffer : buffer.slice(0, byteLength);
  const observation = mlbProspectiveEvidenceObservationSchema.parse({
    request, url, classification, bodyState, httpStatus, headers, timing, contentLength, maxBodyBytes,
    byteLength, bodySha256: createHash('sha256').update(bytes).digest('hex'), hashScope: MLB_PROSPECTIVE_ENTITY_HASH_SCOPE,
  });
  observedBodies.set(observation, bytes);
  return observation;
}

function readEnvBaseUrl(): string {
  const raw = process.env.MLB_STATS_API_BASE_URL?.trim();
  if (!raw) return MLB_API_BASE;
  try {
    new URL(raw);
    return raw;
  } catch {
    throw new ResearchDataValidationError({
      message: `Invalid MLB_STATS_API_BASE_URL: ${raw}`,
      source: 'mlb-stats-api',
    });
  }
}

function readEnvTimeoutMs(): number {
  const raw = process.env.RESEARCH_HTTP_TIMEOUT_MS?.trim();
  if (!raw) return 20_000;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ResearchDataValidationError({
      message: `Invalid RESEARCH_HTTP_TIMEOUT_MS: ${raw}. Must be a positive integer.`,
      source: 'mlb-stats-api',
    });
  }
  return Math.floor(parsed);
}

export function resolveMLBConfig(): {
  baseUrl: string;
  timeoutMs: number;
} {
  return {
    baseUrl: readEnvBaseUrl(),
    timeoutMs: readEnvTimeoutMs(),
  };
}

const RETRYABLE_STATUS_CODES = new Set([408, 429, 502, 503, 504]);
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 500;

function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUS_CODES.has(status);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function provenance(source: string, isLive = true): DataProvenance {
  return {
    source,
    fetchedAt: new Date(),
    isLive,
    warnings: [],
  };
}

type JsonValue = unknown;

function safeParseJson(text: string): JsonValue {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ResearchDataValidationError({
      message: 'Invalid JSON from MLB Stats API',
      source: 'mlb-stats-api',
    });
  }
}

function logDev(message: string, payload?: unknown): void {
  if (process.env.NODE_ENV !== 'production') {
    // eslint-disable-next-line no-console
    console.log(`[mlb-client] ${message}`, payload ?? '');
  }
}

export interface MLBClientConfig {
  baseUrl?: string;
  timeoutMs?: number;
  quiet?: boolean;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new ResearchDataTimeoutError({
              message: `MLB Stats API request timed out after ${timeoutMs}ms`,
              source: 'mlb-stats-api',
            }),
      ),
      timeoutMs,
    ),
  )]);
}

export class MLBStatsApiClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly quiet: boolean;

  constructor(config: MLBClientConfig = {}) {
    this.baseUrl = config.baseUrl ?? MLB_API_BASE;
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.quiet = config.quiet ?? false;
  }

  openEvidenceResponse(
    request: MLBProspectiveEvidenceRequest, options: MLBProspectiveEvidenceOptions,
  ): Promise<MLBProspectiveEvidenceObservation> {
    return acquireEvidence(request, options);
  }

  private log(message: string, payload?: unknown): void {
    if (this.quiet) {
      return;
    }
    logDev(message, payload);
  }

  private async request<T>(endpoint: string): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        this.log(`Fetching ${endpoint}`);

        const response = await withTimeout(
          fetch(url, {
            headers: {
              Accept: 'application/json',
            },
          }),
          this.timeoutMs,
        );

        if (!response.ok) {
          const retryable = isRetryableStatus(response.status);
          const error = new ResearchDataError({
            message: `MLB Stats API error for ${endpoint}: ${response.status} ${response.statusText}`,
            source: 'mlb-stats-api',
            statusCode: response.status,
            isRetryable: retryable,
          });

          if (retryable && attempt < MAX_RETRIES - 1) {
            const backoff = BASE_DELAY_MS * 2 ** attempt;
            this.log(`Retrying ${endpoint} after ${backoff}ms (attempt ${attempt + 1})`);
            await delay(backoff);
            continue;
          }

          throw error;
        }

        const text = await response.text();
        const parsed = safeParseJson(text);

        if (process.env.NODE_ENV !== 'production') {
          this.log(`Fetched ${endpoint}`, {
            sizeBytes: text.length,
            topLevelKeys: parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? Object.keys(parsed as Record<string, unknown>).slice(0, 10)
              : Array.isArray(parsed)
                ? [`Array(${(parsed as unknown[]).length})`]
                : ['unknown'],
          });
        }

        return parsed as T;
      } catch (err) {
        if (err instanceof ResearchDataTimeoutError) throw err;
        if (err instanceof ResearchDataError && !err.isRetryable) throw err;
        if (attempt === MAX_RETRIES - 1) throw err;
      }
    }

    throw new ResearchDataUnavailableError({
      message: `MLB Stats API request failed after ${MAX_RETRIES} attempts: ${endpoint}`,
      source: 'mlb-stats-api',
    });
  }

  async fetchSchedule(date: string): Promise<ScheduleResponse> {
    const data = await this.request<JsonValue>(
      `/schedule?sportId=1&date=${encodeURIComponent(date)}&hydrate=probablePitcher,venue`,
    );
    return ScheduleResponseSchema.parse(data);
  }

  async fetchProbablePitchers(
    gamePk: number,
  ): Promise<FeedLiveResponse> {
    const data = await this.request<JsonValue>(
      `/game/${gamePk}/feed/live`,
    );
    return FeedLiveResponseSchema.parse(data);
  }

  async fetchPitcherSeasonStats(
    personId: number,
    season: number,
  ): Promise<PitcherSeasonStatsResult> {
    const data = await this.request<JsonValue>(
      `/people/${personId}/stats?stats=season&season=${season}&group=pitching`,
    );
    const parsed = PersonStatsResponseSchema.parse(data);
    const raw = parsed.stats[0]?.splits[0]?.stat;
    const stats = raw as unknown as PitcherSeasonStatsResult['stats'] | null;
    return {
      personId,
      season,
      stats,
      provenance: provenance('mlb-stats-api:peopleSeasonStats'),
    };
  }

  async fetchPitcherRecentStarts(
    personId: number,
    season: number,
    limit: number,
  ): Promise<PitcherRecentFormResult> {
    const data = await this.request<JsonValue>(
      `/people/${personId}/stats?stats=gameLog&season=${season}&pitcherAppearances=starting&limit=${limit}`,
    );
    const parsed = PersonGameLogResponseSchema.parse(data);
    const starts = parsed.stats[0]?.splits.map((split) => ({
      date: split.date ?? '',
      opponent: split.opponent?.name ?? 'Unknown',
      opponentTeamId: split.opponent?.id ?? 0,
      inningsPitched: String(split.stat.inningsPitched),
      earnedRuns: split.stat.earnedRuns as number,
      strikeOuts: split.stat.strikeOuts as number,
      baseOnBalls: split.stat.baseOnBalls as number,
      pitches: split.stat.numberOfPitches as number | undefined,
      homeRunsAllowed: split.stat.homeRuns as number,
      hits: split.stat.hits as number,
      gamePk: split.game?.gamePk,
    })) ?? [];

    return {
      personId,
      season,
      starts,
      provenance: provenance('mlb-stats-api:peopleGameLog'),
    };
  }

  async fetchTeamBattingStats(
    teamId: number,
    season: number,
  ): Promise<TeamBattingStatsResult> {
    const data = await this.request<JsonValue>(
      `/teams/${teamId}/stats?stats=season&season=${season}&group=hitting`,
    );
    const parsed = TeamStatsResponseSchema.parse(data);
    const raw = parsed.stats[0]?.splits[0]?.stat;
    const stats = raw as unknown as TeamBattingStatsResult['stats'] | null;
    return {
      teamId,
      season,
      stats,
      provenance: provenance('mlb-stats-api:teamBattingStats'),
    };
  }

  async fetchTeamPitchingStats(
    teamId: number,
    season: number,
  ): Promise<TeamPitchingStatsResult> {
    const data = await this.request<JsonValue>(
      `/teams/${teamId}/stats?stats=season&season=${season}&group=pitching`,
    );
    const parsed = TeamStatsResponseSchema.parse(data);
    const raw = parsed.stats[0]?.splits[0]?.stat;
    const stats = raw as unknown as TeamPitchingStatsResult['stats'] | null;
    return {
      teamId,
      season,
      stats,
      provenance: provenance('mlb-stats-api:teamPitchingStats'),
    };
  }

  async fetchVenue(venueId: number): Promise<MLBVenue> {
    const data = await this.request<JsonValue>(`/venues/${venueId}`);
    const parsed = VenueResponseSchema.parse(data);
    const raw = parsed.venues[0];
    if (!raw) {
      throw new ResearchDataUnavailableError({
        message: `MLB venue not found: ${venueId}`,
        source: 'mlb-stats-api:venues',
      });
    }
    return {
      id: raw.id,
      name: raw.name,
      timezone: raw.timeZone?.id,
      roofType: inferRoofType(raw),
      warnings: [],
    };
  }
}

function inferRoofType(raw: {
  name: string;
  timeZone?: { id: string } | null;
}): MLBVenue['roofType'] {
  const knownDomes = new Set([
    'Tropicana Field',
    'Rogers Centre',
    'Minute Maid Park',
    'Chase Field',
    'T-Mobile Park',
    'Globe Life Field',
  ]);
  const knownRetractable = new Set([
    'Daikin Park',
    'American Family Field',
    'Nationals Park',
    'Target Field',
    'LoanDepot Park',
  ]);

  if (knownDomes.has(raw.name)) return 'DOME';
  if (knownRetractable.has(raw.name)) return 'RETRACTABLE';
  if (raw.timeZone && raw.timeZone.id === 'America/Phoenix') return 'UNKNOWN';
  return 'OPEN';
}

// --- Zod Schemas ---

export const ScheduleGameSchema = z.object({
  gamePk: z.number(),
  gameType: z.string(),
  gameNumber: z.number().int(),
  gameDate: z.string(),
  officialDate: z.string(),
  status: z.object({
    abstractGameState: z.string(),
    codedGameState: z.string(),
    detailedState: z.string(),
    startTimeTBD: z.boolean().optional(),
  }),
  teams: z.object({
    away: z.object({
      team: z.object({ id: z.number(), name: z.string() }),
      probablePitcher: z
        .object({
          id: z.number(),
          fullName: z.string(),
        })
        .optional(),
    }),
    home: z.object({
      team: z.object({ id: z.number(), name: z.string() }),
      probablePitcher: z
        .object({
          id: z.number(),
          fullName: z.string(),
        })
        .optional(),
    }),
  }),
  venue: z.object({ id: z.number(), name: z.string() }),
  dayNight: z.string(),
  scheduledInnings: z.number(),
  doubleHeader: z.string(),
  seriesGameNumber: z.number(),
  gamesInSeries: z.number(),
  seriesDescription: z.string(),
});

export const ScheduleResponseSchema = z.object({
  totalItems: z.number(),
  dates: z.array(
    z.object({
      date: z.string(),
      games: z.array(ScheduleGameSchema),
    }),
  ),
});

export type ScheduleResponse = z.infer<typeof ScheduleResponseSchema>;

export const FeedLiveResponseSchema = z.object({
  gamePk: z.number(),
  gameData: z.object({
    status: z.object({
      abstractGameState: z.string(),
      codedGameState: z.string(),
      detailedState: z.string(),
    }),
    datetime: z.object({
      dateTime: z.string(),
      dayNight: z.string(),
    }),
    teams: z.object({
      away: z.object({
        id: z.number(),
        name: z.string(),
        venue: z.object({ id: z.number(), name: z.string() }).optional(),
      }),
      home: z.object({
        id: z.number(),
        name: z.string(),
        venue: z.object({ id: z.number(), name: z.string() }).optional(),
      }),
    }),
    probablePitchers: z
      .object({
        away: z
          .object({
            id: z.number(),
            fullName: z.string(),
          })
          .optional(),
        home: z
          .object({
            id: z.number(),
            fullName: z.string(),
          })
          .optional(),
      })
      .optional(),
  }),
});

export type FeedLiveResponse = z.infer<typeof FeedLiveResponseSchema>;

const StatSplitSchema = z.object({
  season: z.string(),
  stat: z.record(z.unknown()),
  team: z
    .object({ id: z.number(), name: z.string() })
    .optional(),
  player: z
    .object({ id: z.number(), fullName: z.string() })
    .optional(),
  opponent: z
    .object({ id: z.number(), name: z.string() })
    .optional(),
  date: z.string().optional(),
  game: z
    .object({ gamePk: z.number().optional() })
    .optional(),
});

export const PersonStatsResponseSchema = z.object({
  stats: z.array(
    z.object({
      type: z.object({ displayName: z.string() }),
      group: z.object({ displayName: z.string() }),
      splits: z.array(StatSplitSchema),
    }),
  ),
});

export type PersonStatsResponse = z.infer<typeof PersonStatsResponseSchema>;

export const TeamStatsResponseSchema = z.object({
  stats: z.array(
    z.object({
      type: z.object({ displayName: z.string() }),
      group: z.object({ displayName: z.string() }),
      splits: z.array(StatSplitSchema),
    }),
  ),
});

export type TeamStatsResponse = z.infer<typeof TeamStatsResponseSchema>;

export const PersonGameLogResponseSchema = z.object({
  stats: z.array(
    z.object({
      type: z.object({ displayName: z.string() }),
      group: z.object({ displayName: z.string() }),
      splits: z.array(StatSplitSchema),
    }),
  ),
});

export type PersonGameLogResponse = z.infer<typeof PersonGameLogResponseSchema>;

export const VenueResponseSchema = z.object({
  venues: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      timeZone: z.object({ id: z.string() }).optional(),
    }),
  ),
});

export type VenueResponse = z.infer<typeof VenueResponseSchema>;
