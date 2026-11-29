// Drives runBuild end to end from the trimmed ESPN fixtures in fixtures/espn, through the real fetcher.
//
// The fixtures were cut from a recording of every ESPN response of a real build at 2026-11-29T03:00Z:
// each keeps the events near that time and only the fields the build reads. fixtures/config.json is
// config.json of that day with fewer teams and leagues; fixtures/editor/ holds that day's editor files.
import { readFileSync } from 'node:fs';
import { runBuild } from '../lib/pipeline.mjs';
import { createFetcher } from '../lib/fetch.mjs';

export const FIX = new URL('./fixtures/', import.meta.url);
export const NOW = new Date('2026-11-29T03:00:00Z');
export const readFixture = (path) => readFileSync(new URL(path, FIX), 'utf8');
export const fixtureJson = (path) => JSON.parse(readFixture(path));
export const fixtureCfg = () => fixtureJson('config.json');
export const editorData = () => Object.fromEntries(['picks', 'manual', 'stories', 'brief'].map(f => [f, fixtureJson(`editor/${f}.json`)]));

export const slug = (url) => url.replace('https://site.api.espn.com/apis/site/v2/sports/', '').replace(/[^a-z0-9]+/gi, '_').replace(/_$/, '') + '.json';

// fetch() over the fixtures. `answer(url)` may return a Response to use instead (a failure, say).
export function fixtureFetch(answer = () => null) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const custom = answer(url);
    if (custom) return custom;
    try { return new Response(readFixture(`espn/${slug(url)}`)); } catch { return new Response('not recorded', { status: 404 }); }
  };
  return { fetchImpl, calls };
}

export async function build({ answer, previous = null, data = editorData(), cfg = fixtureCfg(), now = NOW } = {}) {
  const { fetchImpl, calls } = fixtureFetch(answer);
  const fetcher = createFetcher({ fetchImpl, sleep: async () => {}, random: () => 0.5 });
  const out = await runBuild({ cfg, now, get: fetcher.get, problems: fetcher.problems, failures: fetcher.failures,
    stats: fetcher.stats, data, previous });
  return { ...out, calls, fetcher };
}

// What build.mjs would have written, as the next build's `previous`.
export const asPrevious = (out, from = 'local') => JSON.parse(JSON.stringify({ from, today: out.today, candidates: out.candidates }));

export const down = () => new Response('Service Unavailable', { status: 503 });
