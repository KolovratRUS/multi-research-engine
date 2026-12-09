/* MRS-7 P5F-C7B-S3-R1. Probe-only, fail-closed, GET-only HTTP boundary.
 * No shared MLB client modifications. The boundary must be installed only
 * after the CLI has independently verified real arguments and environment.
 * Importing this module never makes requests or changes global fetch.
 */
import { ResearchDataError } from '@/lib/research-data/errors';

export const REQUEST_TIMEOUT_MS = 10_000;
export const MAX_HTTP_REQUESTS_PER_PROBE = 12;
export const MAX_RESPONSE_BYTES_PER_REQUEST = 8 * 1024 * 1024;
export const MLB_STATS_API_HOST = 'statsapi.mlb.com';
export const MLB_STATS_API_BASE_PATH = '/api/v1';
const ERROR_SOURCE = 'mlb-readonly-http-boundary';
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_PATH = /^\/api\/v1\/(?:schedule|venues\/\d+|game\/\d+\/feed\/live|people\/\d+\/stats|teams\/\d+\/stats)$/;

// A second boundary must not wrap a previously installed boundary.
let installedBoundary: ReadonlyHttpBoundary | null = null;

function rejectRequest(message: string, statusCode?: number): ResearchDataError {
  return new ResearchDataError({
    message, source: ERROR_SOURCE, statusCode, isRetryable: false,
  });
}

export interface ReadonlyHttpBoundaryOptions {
  /** Test-only override. Production uses REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
}

export class ReadonlyHttpBoundary {
  private readonly timeoutMs: number;
  private originalFetchRef: typeof fetch | undefined;
  private wrappedFetchRef: typeof fetch | undefined;
  private readonly controllers = new Set<AbortController>();
  private requestCount = 0;
  private failed = false;
  private installed = false;

  constructor(options: ReadonlyHttpBoundaryOptions = {}) {
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > REQUEST_TIMEOUT_MS) {
      throw new Error('Invalid bounded HTTP timeout');
    }
    this.timeoutMs = timeoutMs;
  }

  getRequestCount(): number { return this.requestCount; }
  isFailed(): boolean { return this.failed; }
  isInstalled(): boolean { return this.installed; }

  install(): void {
    if (this.installed || installedBoundary !== null) {
      throw new Error('ReadonlyHttpBoundary: already installed');
    }
    if (typeof globalThis.fetch !== 'function') {
      throw new Error('ReadonlyHttpBoundary: fetch unavailable');
    }
    this.originalFetchRef = globalThis.fetch;
    this.wrappedFetchRef = this.boundedFetch.bind(this) as typeof fetch;
    globalThis.fetch = this.wrappedFetchRef;
    this.installed = true;
    installedBoundary = this;
  }

  restore(): void {
    if (!this.installed) return;
    // Abort any in-flight I/O BEFORE exposing the old fetch again.
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    if (globalThis.fetch === this.wrappedFetchRef && this.originalFetchRef) {
      globalThis.fetch = this.originalFetchRef;
    } else {
      // Another actor modified global fetch while the boundary was active.
      this.failed = true;
    }
    this.installed = false;
    if (installedBoundary === this) installedBoundary = null;
  }

  private latchFailure(): void {
    this.failed = true;
    for (const controller of this.controllers) controller.abort();
  }

  private async boundedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    this.requestCount++;
    if (!this.installed || this.failed) {
      throw rejectRequest('Transport already failed; no further requests permitted');
    }
    if (this.requestCount > MAX_HTTP_REQUESTS_PER_PROBE) {
      this.latchFailure();
      throw rejectRequest('Request budget exceeded');
    }

    // The existing MLB client uses string URLs. Reject Request objects rather
    // than accidentally discarding a Request's method, credentials or body.
    if (!(typeof input === 'string' || input instanceof URL)) {
      this.latchFailure();
      throw rejectRequest('Only explicit URL inputs are permitted');
    }
    let url: URL;
    try { url = new URL(input.toString()); }
    catch { this.latchFailure(); throw rejectRequest('Invalid MLB URL'); }
    if (url.protocol !== 'https:') {
      this.latchFailure();
      throw rejectRequest('Non-HTTPS URL rejected by read-only boundary');
    }
    if (url.hostname !== MLB_STATS_API_HOST || url.port || url.username || url.password || url.hash) {
      this.latchFailure();
      throw rejectRequest('Unapproved host or URL authority rejected by read-only boundary');
    }
    if (!ALLOWED_PATH.test(url.pathname)) {
      this.latchFailure();
      throw rejectRequest('Unapproved path rejected by read-only boundary');
    }
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' || init?.body != null) {
      this.latchFailure();
      throw rejectRequest(`HTTP method ${method} rejected; only GET is permitted`);
    }
    if (init?.redirect && init.redirect !== 'manual') {
      this.latchFailure();
      throw rejectRequest('Redirect policy rejected by read-only boundary');
    }

    const controller = new AbortController();
    this.controllers.add(controller);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        this.latchFailure();
        reject(rejectRequest(`Request aborted after ${this.timeoutMs}ms deadline`));
      }, this.timeoutMs);
    });

    const requestAndBuffer = async (): Promise<Response> => {
      const fetchFn = this.originalFetchRef;
      if (!fetchFn) throw rejectRequest('Original transport missing');
      const response = await fetchFn(url.toString(), {
        ...init,
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (REDIRECT_STATUS_CODES.has(response.status)) {
        throw rejectRequest(`Cross-origin redirect rejected: HTTP ${response.status}`, response.status);
      }
      if (!response.ok) {
        throw rejectRequest(`HTTP ${response.status}`, response.status);
      }

      // Consume the entire network-backed response *before* aborting the
      // request. The shared MLB client subsequently calls response.text().
      // Do not return a live streaming body after the transport deadline ends.
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_RESPONSE_BYTES_PER_REQUEST) {
              void reader.cancel().catch(() => undefined);
              throw rejectRequest('MLB response byte limit exceeded');
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
      }
      const body = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
      const headers = new Headers(response.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      headers.delete('transfer-encoding');
      return new Response(body.buffer as ArrayBuffer, { status: response.status, statusText: response.statusText, headers });
    };

    try {
      const response = await Promise.race([requestAndBuffer(), timeout]);
      if (this.failed || controller.signal.aborted) {
        throw rejectRequest('Transport already failed; no further requests permitted');
      }
      return response;
    } catch (err) {
      this.latchFailure();
      if (err instanceof ResearchDataError && !err.isRetryable) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw rejectRequest(`Request aborted after ${this.timeoutMs}ms deadline`);
      }
      // Never expose provider response text, raw URL, or credentials.
      throw rejectRequest('Read-only HTTP transport failed');
    } finally {
      if (timeoutId !== undefined) clearTimeout(timeoutId);
      controller.abort();
      this.controllers.delete(controller);
    }
  }
}
