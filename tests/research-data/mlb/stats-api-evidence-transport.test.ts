import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MLBStatsApiClient, copyProspectiveEvidenceBytes } from '@/lib/research-data/mlb/stats-api-client';
import type { MLBProspectiveEvidenceOptions, MLBProspectiveEvidenceRequest, MLBProspectiveEvidenceTransport } from '@/lib/research-data/mlb/stats-api-client';

const schedule = { kind: 'schedule', startDate: '2024-02-29', endDate: '2024-03-01' } as const;
const feed = { kind: 'prior-game-feed', gamePk: 121 } as const;
const cutoff = 1_800_000_000_000;
const client = new MLBStatsApiClient({ baseUrl: 'https://legacy.example/api/v1', quiet: true });
const binary = Uint8Array.of(0xff, 0, 0xc0, 0x0a);
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function stream(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({ start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk);
    controller.close();
  } });
}

function response(url: string, body = stream(binary), init: ResponseInit = {}) {
  return { url, body, status: init.status ?? 200, headers: new Headers(init.headers), redirected: false, type: 'basic' as const };
}

function options(transport: MLBProspectiveEvidenceTransport, overrides: Partial<MLBProspectiveEvidenceOptions> = {}) {
  let i = 0;
  return { transport, timeoutMs: 5_000, clock: () => ({ utcMs: cutoff - 2 + i, monotonicMs: i++, uncertaintyMs: 1 }), ...overrides };
}

function holdDeadlineTimer() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  return (elapsed: number) => now.mockReturnValue(elapsed);
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn(() => { throw new Error('No network allowed'); })));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('MLB evidence transport', () => {
  it('exposes a separate opt-in response path', () => {
    expect(new MLBStatsApiClient().openEvidenceResponse).toBeTypeOf('function');
  });

  it.each([
    [schedule, 'https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=2024-02-29&endDate=2024-03-01'],
    [feed, 'https://statsapi.mlb.com/api/v1.1/game/121/feed/live'],
  ] as const)('constructs only the approved endpoint for %j', async (request, expected) => {
    const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => response(url));
    const result = await client.openEvidenceResponse(request, options(transport));
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(expected, {
      method: 'GET', redirect: 'manual', cache: 'no-store', credentials: 'omit',
      headers: { Accept: 'application/json' }, signal: expect.any(AbortSignal),
    });
    expect(result).toMatchObject({ url: expected, request, classification: 'complete', httpStatus: 200 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    'https://example.test', { kind: 'url', url: 'https://statsapi.mlb.com/' }, { ...feed, url: 'https://example.test' },
    { ...schedule, startDate: '2023-02-29' }, { ...schedule, endDate: '2024-02-01' },
    { ...schedule, startDate: '2024-02-29&sportId=2' }, { ...feed, gamePk: '1/../2' },
    { ...feed, gamePk: -1 }, { ...feed, gamePk: 1.5 }, { ...feed, gamePk: Number.MAX_SAFE_INTEGER + 1 },
  ])('rejects invalid request before transport: %j', async (request) => {
    const transport = vi.fn<MLBProspectiveEvidenceTransport>();
    await expect(client.openEvidenceResponse(request as MLBProspectiveEvidenceRequest, options(transport))).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not fall back to global fetch without an injected transport', async () => {
    const missing = { timeoutMs: 50, clock: () => ({ utcMs: cutoff, monotonicMs: 0, uncertaintyMs: 0 }) };
    await expect(client.openEvidenceResponse(schedule, missing as MLBProspectiveEvidenceOptions)).rejects.toThrow('options');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['redirect-status', 'followed', 'wrong-url', 'opaque'] as const)('rejects %s and never exposes the destination', async (type) => {
    const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => ({
      ...response(type === 'wrong-url' ? 'https://example.test/secret' : url, stream(binary), {
        status: type === 'redirect-status' ? 302 : 200, headers: { location: 'https://example.test/secret' },
      }),
      ...(type === 'opaque' ? { status: 0, type: 'opaqueredirect' as const } : {}),
      redirected: type === 'followed',
    }));
    const result = await client.openEvidenceResponse(schedule, options(transport));
    expect(result).toMatchObject({ classification: 'redirect', bodyState: 'not_received', byteLength: 0 });
    expect(JSON.stringify(result)).not.toContain('example.test');
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('preserves legacy URL, fetch shape, parsing and retry behavior', async () => {
    vi.useFakeTimers();
    const legacyFetch = vi.mocked(fetch);
    legacyFetch.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    legacyFetch.mockResolvedValueOnce(new Response('{"totalItems":0,"dates":[]}'));
    const pending = expect(client.fetchSchedule('2024-02-29')).resolves.toEqual({ totalItems: 0, dates: [] });
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(legacyFetch.mock.calls).toEqual(Array.from({ length: 2 }, () => [
      'https://legacy.example/api/v1/schedule?sportId=1&date=2024-02-29&hydrate=probablePitcher,venue',
      { headers: { Accept: 'application/json' } },
    ]));
  });

  it.each([[429, 'rate_limited'], [503, 'http_error'], [206, 'http_error']] as const)(
    'captures HTTP %i once without making it a successful observation', async (status, classification) => {
      const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => response(url, stream(binary), {
        status, headers: { 'retry-after': '17' },
      }));
      const result = await client.openEvidenceResponse(feed, options(transport));
      expect(result).toMatchObject({ classification, httpStatus: status, bodyState: 'eof', headers: { 'retry-after': '17' } });
      expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it('does not retry or record adapter exception secrets', async () => {
    const transport = vi.fn<MLBProspectiveEvidenceTransport>().mockRejectedValue(new Error('provider secret'));
    const result = await client.openEvidenceResponse(feed, options(transport));
    expect(result).toMatchObject({ classification: 'transport_error', bodyState: 'not_received', httpStatus: null });
    expect(JSON.stringify(result)).not.toContain('provider secret');
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('times out before headers even if the adapter never resolves', async () => {
    vi.useFakeTimers();
    const transport = vi.fn<MLBProspectiveEvidenceTransport>(() => new Promise(() => {}));
    const pending = client.openEvidenceResponse(feed, options(transport, { timeoutMs: 10 }));
    await vi.advanceTimersByTimeAsync(10);
    const result = await pending;
    expect(result).toMatchObject({ classification: 'timeout', byteLength: 0, timing: { headersReceived: null, eof: null, interrupted: expect.any(Object) } });
    expect(transport.mock.calls[0]?.[1].signal.aborted).toBe(true);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(['headers', 'body'] as const)('reproduced defect: times out a rejected %s await before the timer fires', async (phase) => {
    const setElapsed = holdDeadlineTimer();
    const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => {
      if (phase === 'headers') {
        expect(vi.getTimerCount()).toBe(1);
        setElapsed(5_001);
        throw new Error('adapter rejected');
      }
      let reads = 0;
      const body = new ReadableStream<Uint8Array>({ pull(c) {
        if (reads++ === 0) c.enqueue(binary);
        else {
          expect(vi.getTimerCount()).toBe(1);
          setElapsed(5_001);
          c.error(new Error('stream rejected'));
        }
      } }, { highWaterMark: 0 });
      return response(url, body);
    });
    const result = await client.openEvidenceResponse(feed, options(transport));
    expect(result).toMatchObject({ classification: 'timeout', bodyState: phase === 'headers' ? 'not_received' : 'partial',
      byteLength: phase === 'headers' ? 0 : 4, timing: { eof: null } });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(phase === 'headers' ? new Uint8Array() : binary);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['headers', 'reject', 4_999, false, 'transport_error'],
    ['body', 'reject', 4_999, false, 'body_error'],
    ['headers', 'reject', 5_000, false, 'timeout'],
    ['body', 'reject', 5_000, false, 'timeout'],
    ['headers', 'reject', 5_001, true, 'cancelled'],
    ['body', 'reject', 5_001, true, 'cancelled'],
    ['headers', 'fulfill', 4_999, false, 'complete'],
    ['headers', 'fulfill', 5_000, false, 'timeout'],
    ['headers', 'fulfill', 5_001, false, 'timeout'],
    ['body', 'fulfill', 4_999, false, 'complete'],
    ['body', 'fulfill', 5_000, false, 'timeout'],
    ['body', 'fulfill', 5_001, false, 'timeout'],
  ] as const)('classifies %s %s at %i ms (external cancellation=%s) as %s', async (phase, outcome, elapsed, cancelled, classification) => {
    const setElapsed = holdDeadlineTimer();
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
    const settle = vi.fn(() => {
      setElapsed(elapsed);
      if (cancelled) controller.abort();
    });
    const cancelBody = vi.fn();
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) {
      if (reads++ === 0) c.enqueue(binary);
      else {
        if (phase === 'body') settle();
        if (phase === 'body' && outcome === 'reject') c.error(new Error('stream rejected'));
        else c.close();
      }
    }, cancel: cancelBody }, { highWaterMark: 0 });
    const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => {
      if (phase === 'headers') {
        settle();
        if (outcome === 'reject') throw new Error('adapter rejected');
      }
      return response(url, body);
    });
    const result = await client.openEvidenceResponse(feed, options(transport, { signal: controller.signal }));
    const complete = classification === 'complete';
    const hasBytes = complete || phase === 'body';
    expect(result).toMatchObject({ classification, bodyState: complete ? 'eof' : phase === 'headers' ? 'not_received' : 'partial',
      byteLength: hasBytes ? 4 : 0, timing: { eof: complete ? expect.any(Object) : null } });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(hasBytes ? binary : new Uint8Array());
    if (phase === 'headers' && outcome === 'fulfill' && !complete) expect(cancelBody).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(false);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not initiate a cancelled request', async () => {
    const transport = vi.fn<MLBProspectiveEvidenceTransport>();
    const result = await client.openEvidenceResponse(schedule, options(transport, { signal: AbortSignal.abort() }));
    expect(result).toMatchObject({ classification: 'cancelled', timing: { initiated: null, interrupted: expect.any(Object) } });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'cancelled'] as const)('retains partial bytes on %s during body reading', async (classification) => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(binary); }, cancel });
    const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => response(url, body));
    const pending = client.openEvidenceResponse(feed, options(transport, { timeoutMs: 10, signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(1);
    if (classification === 'cancelled') controller.abort('cancelled externally');
    else await vi.advanceTimersByTimeAsync(9);
    const result = await pending;
    expect(result).toMatchObject({ classification, bodyState: 'partial', bodySha256: hash(binary), timing: { eof: null, interrupted: expect.any(Object) } });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[1].signal.aborted).toBe(true);
  });

  it('retains consumed bytes after the next read fails', async () => {
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) {
      if (reads++ === 0) c.enqueue(binary);
      else c.error(new Error('broken stream'));
    } });
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url, body)));
    expect(result).toMatchObject({ classification: 'body_error', bodyState: 'partial', httpStatus: 200, timing: { eof: null } });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
  });

  it('does not return complete after cancellation at EOF observation', async () => {
    let sample = 0;
    const controller = new AbortController();
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url), {
      signal: controller.signal, clock: () => {
        if (++sample === 3) controller.abort();
        return { utcMs: cutoff - 5 + sample, monotonicMs: sample, uncertaintyMs: 0 };
      },
    }));
    expect(result.classification).toBe('cancelled');
    expect(result.timing.interrupted).not.toBeNull();
  });

  it('keeps exact content-decoded non-UTF8 entity bytes, not compressed bytes or decoded text', async () => {
    const encoded = gzipSync(binary);
    const decoded = gunzipSync(encoded);
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url,
      stream(decoded.subarray(0, 2), decoded.subarray(2)), { headers: { 'content-encoding': 'gzip', 'content-length': String(encoded.length) } },
    )));
    expect(result).toMatchObject({ classification: 'complete', byteLength: binary.length, bodySha256: hash(binary),
      hashScope: 'CONTENT_DECODED_ENTITY_BYTES', contentLength: 'encoded_not_compared' });
    expect(result.bodySha256).not.toBe(hash(encoded));
    const bytes = copyProspectiveEvidenceBytes(result);
    expect(bytes).toEqual(binary);
    bytes.fill(0);
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
  });

  it.each([[schedule, 16 * 1024 * 1024], [feed, 8 * 1024 * 1024]] as const)(
    'enforces the hard %j ceiling, with exact-limit EOF accepted and limit-plus-one partial', async (request, limit) => {
      const exact = new Uint8Array(limit).fill(7);
      const transport = vi.fn<MLBProspectiveEvidenceTransport>(async (url) => response(url, stream(exact)));
      const result = await client.openEvidenceResponse(request, options(transport));
      expect(result).toMatchObject({ classification: 'complete', byteLength: limit, bodySha256: hash(exact) });
      transport.mockImplementationOnce(async (url) => response(url, stream(exact, Uint8Array.of(8)), { headers: { 'content-length': '1' } }));
      const exceeded = await client.openEvidenceResponse(request, options(transport));
      expect(exceeded).toMatchObject({ classification: 'size_exceeded', bodyState: 'partial', byteLength: limit, bodySha256: hash(exact) });
      await expect(client.openEvidenceResponse(request, options(transport, { maxBodyBytes: limit + 1 }))).rejects.toThrow('options');
      expect(transport).toHaveBeenCalledTimes(2);
    },
  );

  it('caps a chunk which alone exceeds the stricter configured limit', async () => {
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url), { maxBodyBytes: 2 }));
    expect(result).toMatchObject({ classification: 'size_exceeded', byteLength: 2, bodyState: 'partial' });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary.slice(0, 2));
  });

  it.each([['NaN', 'invalid'], ['4, 4', 'invalid'], ['3', 'mismatch'], ['5', 'mismatch'], ['4', 'matched']])(
    'classifies Content-Length %s from actual stream length as %s', async (declared, contentLength) => {
      const result = await client.openEvidenceResponse(feed, options(async (url) => response(url, stream(binary), { headers: { 'content-length': declared } })));
      expect(result).toMatchObject({ classification: contentLength === 'matched' ? 'complete' : 'invalid_content_length', contentLength, byteLength: 4 });
      expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
    },
  );

  it('reproduced defect: rejects an empty Content-Encoding with a short body', async () => {
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url, stream(binary), {
      headers: { 'content-encoding': '', 'content-length': '5' },
    })));
    expect(result).toMatchObject({ classification: 'invalid_content_length', contentLength: 'invalid', bodyState: 'eof', byteLength: 4 });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
  });

  it.each([
    [null, '4', 'complete', 'matched'],
    [null, '5', 'invalid_content_length', 'mismatch'],
    ['identity', '4', 'complete', 'matched'],
    ['identity', '5', 'invalid_content_length', 'mismatch'],
    [' \tIdEnTiTy\t ', '4', 'complete', 'matched'],
    [' \t ', '4', 'invalid_content_length', 'invalid'],
    ['identity, identity', '5', 'invalid_content_length', 'invalid'],
    ['gzip,', '4', 'invalid_content_length', 'invalid'],
    ['gzip;level=1', '4', 'invalid_content_length', 'invalid'],
    ['br', '4', 'invalid_content_length', 'invalid'],
    ['gzip, identity', '4', 'invalid_content_length', 'invalid'],
    ['gzip, gzip', '4', 'invalid_content_length', 'invalid'],
    ['unknown', null, 'invalid_content_length', 'invalid'],
  ] as const)('classifies Content-Encoding %j and Content-Length %j as %s / %s', async (encoding, length, classification, contentLength) => {
    const headers = new Headers();
    if (encoding !== null) headers.set('content-encoding', encoding);
    if (length !== null) headers.set('content-length', length);
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url, stream(binary), { headers })));
    expect(result).toMatchObject({ classification, contentLength, bodyState: 'eof', byteLength: 4, bodySha256: hash(binary) });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
  });

  it('enforces the retained byte ceiling even with supported gzip metadata', async () => {
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url, stream(binary), {
      headers: { 'content-encoding': 'GZIP', 'content-length': String(gzipSync(binary).length) },
    }), { maxBodyBytes: 2 }));
    expect(result).toMatchObject({ classification: 'size_exceeded', contentLength: 'encoded_not_compared', bodyState: 'partial', byteLength: 2 });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary.slice(0, 2));
  });

  it('records separate timestamps and only allowed headers without interpreting provider time', async () => {
    const headers = { Date: 'Tue, 02 Jan 2024 00:00:00 GMT', Age: '3', 'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store', ETag: 'fixture', 'X-Request-Id': 'synthetic-id' };
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url, stream(binary), {
      headers: { ...headers, 'Set-Cookie': 'secret', Authorization: 'secret', 'X-Other': 'not retained' },
    })));
    expect(result.headers).toEqual(Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])));
    expect(result.timing).toEqual({ initiated: { utcMs: cutoff - 2, monotonicMs: 0, uncertaintyMs: 1 },
      headersReceived: { utcMs: cutoff - 1, monotonicMs: 1, uncertaintyMs: 1 },
      eof: { utcMs: cutoff, monotonicMs: 2, uncertaintyMs: 1 }, interrupted: null, valid: true });
  });

  it.each([{ utcMs: NaN, monotonicMs: 2, uncertaintyMs: 0 }, { utcMs: cutoff, monotonicMs: -1, uncertaintyMs: 0 },
    { utcMs: cutoff - 10, monotonicMs: 2, uncertaintyMs: 0 }, { utcMs: cutoff, monotonicMs: 2, uncertaintyMs: -1 },
    { utcMs: cutoff, monotonicMs: 0, uncertaintyMs: 0 }])('fails closed on malformed or rolled-back EOF clock %j', async (bad) => {
    let i = 0;
    const result = await client.openEvidenceResponse(feed, options(async (url) => response(url), {
      clock: () => i < 2 ? { utcMs: cutoff - 2 + i, monotonicMs: i++, uncertaintyMs: 0 } : bad,
    }));
    expect(result).toMatchObject({ classification: 'invalid_clock', timing: { valid: false, eof: null } });
    expect(copyProspectiveEvidenceBytes(result)).toEqual(binary);
  });
});
