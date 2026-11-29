import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFetcher, retryAfterMs } from '../lib/fetch.mjs';

// A fake fetch that answers each call from a script: a Response, an Error to throw, or a function.
function scripted(steps) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(url);
    const s = steps.length > 1 ? steps.shift() : steps[0];
    if (typeof s === 'function') return s(url, opts);
    if (s instanceof Error) throw s;
    return s.clone(); // the last step repeats, so hand out copies

  };
  return { fetchImpl, calls };
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const fast = (extra = {}) => { const waits = []; return { waits, opts: { sleep: async (ms) => { waits.push(ms); }, random: () => 0.5, ...extra } }; };

test('5xx then success: retried, data returned, no problem recorded', async () => {
  const { fetchImpl, calls } = scripted([new Response('busy', { status: 503 }), json({ ok: 1 })]);
  const { waits, opts } = fast();
  const f = createFetcher({ fetchImpl, ...opts });
  assert.deepEqual(await f.get('https://x.test/a'), { ok: 1 });
  assert.equal(calls.length, 2);
  assert.equal(waits.length, 1);
  assert.deepEqual(f.problems, []);
  assert.equal(f.stats.retried, 1);
});

test('gives up after 3 attempts with exponential backoff and records the failure both ways', async () => {
  const { fetchImpl, calls } = scripted([new Response('down', { status: 502 })]);
  const { waits, opts } = fast({ backoffMs: 1000 });
  const f = createFetcher({ fetchImpl, ...opts });
  assert.equal(await f.get('https://x.test/a'), null);
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [750, 1500]); // 1s and 2s, with jitter fixed at 0.75x
  assert.deepEqual(f.problems, ['https://x.test/a -> HTTP 502 (3 attempts)']);
  assert.deepEqual(f.failures, [{ url: 'https://x.test/a', error: 'HTTP 502', status: 502, attempts: 3 }]);
});

test('404 is not retried, and keeps the old problem format', async () => {
  const { fetchImpl, calls } = scripted([new Response('no', { status: 404 })]);
  const { waits, opts } = fast();
  const f = createFetcher({ fetchImpl, ...opts });
  assert.equal(await f.get('https://x.test/missing'), null);
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
  assert.deepEqual(f.problems, ['https://x.test/missing -> HTTP 404']);
});

test('408 and 429 are retried', async () => {
  for (const status of [408, 429]) {
    const { fetchImpl, calls } = scripted([new Response('', { status }), json([1])]);
    const f = createFetcher({ fetchImpl, ...fast().opts });
    assert.deepEqual(await f.get('https://x.test/a'), [1]);
    assert.equal(calls.length, 2, `status ${status}`);
  }
});

test('Retry-After (seconds) sets the wait, capped at maxDelayMs', async () => {
  const { fetchImpl } = scripted([new Response('', { status: 429, headers: { 'Retry-After': '7' } }), new Response('', { status: 503, headers: { 'Retry-After': '120' } }), json({})]);
  const { waits, opts } = fast({ maxDelayMs: 30000 });
  const f = createFetcher({ fetchImpl, ...opts });
  await f.get('https://x.test/a');
  assert.deepEqual(waits, [7000, 30000]);
});

test('retryAfterMs reads seconds and HTTP dates', () => {
  const now = Date.parse('2026-11-29T03:00:00Z');
  assert.equal(retryAfterMs('3', now), 3000);
  assert.equal(retryAfterMs('Sun, 29 Nov 2026 03:00:10 GMT', now), 10000);
  assert.equal(retryAfterMs('Sun, 29 Nov 2026 02:00:00 GMT', now), 0);
  assert.equal(retryAfterMs(null, now), null);
  assert.equal(retryAfterMs('soon', now), null);
});

test('a body that is not JSON is retried', async () => {
  const { fetchImpl, calls } = scripted([new Response('<html>oops</html>', { status: 200 }), json({ events: [] })]);
  const f = createFetcher({ fetchImpl, ...fast().opts });
  assert.deepEqual(await f.get('https://x.test/a'), { events: [] });
  assert.equal(calls.length, 2);
});

test('bad JSON every time ends as a recorded failure', async () => {
  const { fetchImpl } = scripted([new Response('{"truncated":', { status: 200 })]);
  const f = createFetcher({ fetchImpl, ...fast().opts });
  assert.equal(await f.get('https://x.test/a'), null);
  assert.deepEqual(f.problems, ['https://x.test/a -> invalid JSON (3 attempts)']);
});

test('network errors are retried', async () => {
  const err = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  const { fetchImpl, calls } = scripted([err, json({ ok: true })]);
  const f = createFetcher({ fetchImpl, ...fast().opts });
  assert.deepEqual(await f.get('https://x.test/a'), { ok: true });
  assert.equal(calls.length, 2);
});

test('a request that hangs times out and is retried', async () => {
  let n = 0;
  const fetchImpl = (url, { signal }) => n++ === 0
    ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    : Promise.resolve(json({ late: false }));
  const f = createFetcher({ fetchImpl, timeoutMs: 20, ...fast().opts });
  assert.deepEqual(await f.get('https://x.test/slow'), { late: false });
  assert.equal(n, 2);
});

test('a request that always hangs fails with a timeout message', async () => {
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const f = createFetcher({ fetchImpl, timeoutMs: 20, attempts: 2, ...fast().opts });
  assert.equal(await f.get('https://x.test/slow'), null);
  assert.deepEqual(f.problems, ['https://x.test/slow -> timeout after 0.02s (2 attempts)']);
});

test('one request per URL: concurrent and repeated gets share the result', async () => {
  const { fetchImpl, calls } = scripted([json({ n: 1 })]);
  const f = createFetcher({ fetchImpl, ...fast().opts });
  const [a, b] = await Promise.all([f.get('https://x.test/a'), f.get('https://x.test/a')]);
  await f.get('https://x.test/a');
  assert.equal(calls.length, 1);
  assert.equal(a, b);
});

test('circuit breaker: after N URLs in a row fail on one host, the rest are skipped', async () => {
  const { fetchImpl, calls } = scripted([url => url.includes('other') ? json({ fine: 1 }) : new Response('', { status: 503 })]);
  const f = createFetcher({ fetchImpl, breakAfter: 2, attempts: 2, ...fast().opts });
  assert.equal(await f.get('https://down.test/1'), null);
  assert.equal(await f.get('https://down.test/2'), null);
  assert.equal(calls.length, 4);
  assert.equal(await f.get('https://down.test/3'), null);
  assert.equal(calls.length, 4, 'not sent');
  assert.deepEqual(await f.get('https://other.test/1'), { fine: 1 }, 'other hosts unaffected');
  assert.equal(f.failures.at(-1).skipped, true);
  assert.match(f.problems.at(-1), /^https:\/\/down\.test\/3 -> skipped: down\.test kept failing$/);
  assert.equal(f.stats.skipped, 1);
});

test('circuit breaker: a 404 or a success resets the count', async () => {
  const answers = { '/1': 503, '/2': 404, '/3': 503, '/4': 200, '/5': 503, '/6': 503 };
  const fetchImpl = async (url) => { const s = answers[new URL(url).pathname]; return s === 200 ? json({}) : new Response('', { status: s }); };
  const f = createFetcher({ fetchImpl, breakAfter: 2, attempts: 1, ...fast().opts });
  for (const p of Object.keys(answers)) await f.get(`https://h.test${p}`);
  assert.equal(f.stats.skipped, 0);
  await f.get('https://h.test/7');
  assert.equal(f.stats.skipped, 1, '/5 and /6 failed in a row');
});
