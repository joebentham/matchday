import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFetcher, retryAfterMs, familyOf, USER_AGENT } from '../lib/fetch.mjs';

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

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';

test('familyOf: host and path up to the sport, or the first segment elsewhere', () => {
  assert.equal(familyOf(`${ESPN}/cricket/24273/scoreboard?dates=202611`), 'site.api.espn.com/apis/site/v2/sports/cricket');
  assert.equal(familyOf(`${ESPN}/cricket/scorepanel`), 'site.api.espn.com/apis/site/v2/sports/cricket');
  assert.equal(familyOf('https://api.example.test/v1/f1/2026.json'), 'api.example.test/v1');
});

test('circuit breaker: one broken feed family is skipped after 3 failures; the other sports still run', async () => {
  const { fetchImpl, calls } = scripted([url => url.includes('/cricket/') ? new Response('', { status: 503 }) : json({ ok: 1 })]);
  const f = createFetcher({ fetchImpl, attempts: 2, ...fast().opts });
  assert.deepEqual(await f.get(`${ESPN}/soccer/all/teams/359/schedule`), { ok: 1 });
  for (const m of ['scorepanel', '24273/scoreboard?dates=202611', '24273/scoreboard?dates=202612']) assert.equal(await f.get(`${ESPN}/cricket/${m}`), null);
  assert.equal(calls.length, 7);
  assert.equal(await f.get(`${ESPN}/cricket/24273/scoreboard?dates=2026`), null);
  assert.equal(calls.length, 7, 'rest of cricket not sent');
  assert.match(f.problems.at(-1), /-> skipped: site\.api\.espn\.com\/apis\/site\/v2\/sports\/cricket kept failing$/);
  assert.deepEqual(await f.get(`${ESPN}/rugby/17567/scoreboard?dates=202611`), { ok: 1 }, 'rugby unaffected');
  assert.deepEqual(await f.get(`${ESPN}/football/nfl/teams/20/schedule`), { ok: 1 });
  assert.equal(f.stats.skipped, 1);
});

test('circuit breaker: failures in a row across two families take the whole host out', async () => {
  const { fetchImpl, calls } = scripted([url => url.includes('espn') ? new Response('', { status: 503 }) : json({ fine: 1 })]);
  const f = createFetcher({ fetchImpl, attempts: 2, ...fast().opts });
  for (const u of ['soccer/all/teams/359/schedule', 'soccer/all/teams/359/schedule?fixture=true', 'soccer/all/teams/448/schedule']) await f.get(`${ESPN}/${u}`);
  await f.get(`${ESPN}/soccer/all/teams/448/schedule?fixture=true`); // soccer family open: skipped
  await f.get(`${ESPN}/football/nfl/teams/20/schedule`); // 4th failure in a row, 2nd family
  assert.equal(calls.length, 8);
  for (const u of ['baseball/mlb/teams/21/schedule', 'cricket/scorepanel', 'rugby/17567/scoreboard?dates=2026']) assert.equal(await f.get(`${ESPN}/${u}`), null);
  assert.equal(calls.length, 8, 'host open: nothing more sent');
  assert.match(f.problems.at(-1), /-> skipped: site\.api\.espn\.com kept failing$/);
  assert.deepEqual(await f.get('https://other.test/x'), { fine: 1 }, 'other hosts unaffected');
  assert.equal(f.stats.skipped, 4);
});

test('circuit breaker: a 404 or a success resets the counts', async () => {
  const answers = { a1: 503, a2: 404, a3: 503, a4: 503, a5: 200, a6: 503, a7: 503 };
  const fetchImpl = async (url) => { const s = answers[url.split('/').pop()]; return s === 200 ? json({}) : new Response('', { status: s }); };
  const f = createFetcher({ fetchImpl, attempts: 1, ...fast().opts });
  for (const k of Object.keys(answers)) await f.get(`${ESPN}/cricket/${k}`);
  assert.equal(f.stats.skipped, 0, 'never 3 in a row');
  await f.get(`${ESPN}/cricket/a8`);
  assert.equal(f.stats.skipped, 0, 'a8 is sent: only a6 and a7 failed in a row');
  await f.get(`${ESPN}/cricket/a9`);
  assert.equal(f.stats.skipped, 1);
});

test('every request carries a generic User-Agent (some APIs refuse Node\'s default)', async () => {
  const seen = [];
  const f = createFetcher({ fetchImpl: async (url, opts) => { seen.push(opts.headers); return json({}); }, ...fast().opts });
  await f.get('https://api.jolpi.test/f1/2026.json');
  assert.deepEqual(seen, [{ 'user-agent': USER_AGENT }]);
  assert.match(USER_AGENT, /^[a-z-]+\/\d+\.\d+$/, 'a plain product token: no names, URLs or contact details');
  const g = createFetcher({ fetchImpl: async (url, opts) => { seen.push(opts.headers); return json({}); }, headers: { accept: 'application/json' }, ...fast().opts });
  await g.get('https://x.test/');
  assert.deepEqual(seen[1], { accept: 'application/json' }, 'replaceable');
});
