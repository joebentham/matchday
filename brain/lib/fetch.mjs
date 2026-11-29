// Cached JSON fetcher with a timeout and retries. One request per URL per build (the promise is cached).
// A request that still fails after its retries resolves to null and is recorded twice:
//   problems  strings, "<url> -> <error>", as today.json has always carried them
//   failures  { url, error, status, attempts, skipped } for the health summary
// so one broken feed never stops the build.
//
// Retried: network errors, timeouts, HTTP 408, 429 and 5xx, and a body that is not valid JSON, with
// exponential backoff plus jitter, waiting at least as long as a Retry-After header asks (capped).
// Any other 4xx fails at once: asking again will not help.
//
// Circuit breaker: once `breakAfter` URLs in a row on one host have failed after all their retries, the
// rest of this build's requests to that host are not sent ("skipped"). A dead host then costs about a
// minute instead of every URL timing out three times.
const TRANSIENT = (status) => status === 408 || status === 429 || status >= 500;

// Retry-After is either seconds or an HTTP date. Returns milliseconds, or null when absent or unreadable.
export function retryAfterMs(value, nowMs = Date.now()) {
  if (value == null || String(value).trim() === '') return null;
  const s = Number(value);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : Math.max(0, t - nowMs);
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url); } };

export function createFetcher({
  fetchImpl = globalThis.fetch,
  problems = [],
  failures = [],
  attempts = 3,
  timeoutMs = 15000,
  backoffMs = 1000,
  maxDelayMs = 30000,
  breakAfter = 4,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  random = Math.random,
  clock = () => Date.now(),
  onRetry = null,
} = {}) {
  const cache = new Map();
  const failing = new Map(); // host -> URLs in a row that failed after all retries
  const stats = { requests: 0, attempts: 0, retried: 0, failed: 0, skipped: 0 };

  const describe = (e) => e?.name === 'TimeoutError' ? `timeout after ${timeoutMs / 1000}s`
    : e?.cause?.code ? `${e.message} (${e.cause.code})` : (e?.message || String(e));

  // One try. Resolves to { data } or { error, status, transient, retryAfter }.
  // The timeout covers reading the body too. An explicit timer rather than AbortSignal.timeout(), whose
  // timer does not keep Node 22 alive on its own; it is always cleared, so no timers are left behind.
  async function once(url) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), timeoutMs);
    try { return await attempt(url, ac.signal); } finally { clearTimeout(timer); }
  }
  async function attempt(url, signal) {
    let r;
    try {
      r = await fetchImpl(url, { signal });
    } catch (e) {
      return { error: describe(e), transient: true };
    }
    if (!r.ok) {
      // Free the connection. Not awaited: cancelling a tee'd body only settles once every branch is cancelled.
      try { r.body?.cancel().catch(() => {}); } catch {}
      return { error: `HTTP ${r.status}`, status: r.status, transient: TRANSIENT(r.status),
        retryAfter: retryAfterMs(r.headers?.get?.('retry-after'), clock()) };
    }
    let text;
    try { text = await r.text(); } catch (e) { return { error: describe(e), transient: true }; }
    try {
      const data = JSON.parse(text);
      // null would be indistinguishable from a failure to callers; no ESPN feed answers with it.
      if (data === null) return { error: 'empty JSON (null)', transient: true };
      return { data };
    } catch {
      return { error: 'invalid JSON', transient: true };
    }
  }

  function fail(url, f) {
    stats.failed++;
    failures.push({ url, ...f });
    problems.push(`${url} -> ${f.error}${f.attempts > 1 ? ` (${f.attempts} attempts)` : ''}`);
    return null;
  }

  async function fetchJson(url) {
    stats.requests++;
    const host = hostOf(url);
    if ((failing.get(host) || 0) >= breakAfter) {
      stats.skipped++;
      return fail(url, { error: `skipped: ${host} kept failing`, status: null, attempts: 0, skipped: true });
    }
    let last, n = 0;
    while (n < attempts) {
      n++;
      stats.attempts++;
      last = await once(url);
      if ('data' in last) {
        failing.set(host, 0);
        if (n > 1) stats.retried++;
        return last.data;
      }
      if (!last.transient || n >= attempts) break;
      const backoff = Math.min(maxDelayMs, backoffMs * 2 ** (n - 1)) * (0.5 + random() / 2);
      const waitMs = Math.round(Math.min(maxDelayMs, Math.max(backoff, last.retryAfter ?? 0)));
      onRetry?.({ url, attempt: n, error: last.error, waitMs });
      await sleep(waitMs);
    }
    // A 404 means the host answered; only transient failures count towards the breaker.
    failing.set(host, last.transient ? (failing.get(host) || 0) + 1 : 0);
    return fail(url, { error: last.error, status: last.status ?? null, attempts: n });
  }

  const get = (url) => { if (!cache.has(url)) cache.set(url, fetchJson(url)); return cache.get(url); };
  return { get, problems, failures, stats };
}
