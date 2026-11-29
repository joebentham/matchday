// The whole build as one function with no file or network access of its own, so tests can drive it
// with a fixed clock, a config and recorded feed responses.
//   cfg       parsed config.json
//   now       Date the build treats as "now"
//   get       url -> Promise<parsed JSON | null>; null means the request failed (see lib/fetch.mjs)
//   problems  array that fetch failures (and config/editor-file problems) are pushed to; returned in today.json
//   failures  optional structured fetch failures ({ url, error, attempts }) from lib/fetch.mjs, for health
//   stats     optional fetcher stats ({ requests, retried, ... }), for health
//   data      the editor's files: { picks, manual, stories, brief } (already parsed; missing = defaults)
//   previous  optional { today, candidates, from } from the last build: last-good data for failed sources
// Returns { today, candidates, ics, publishable }. `publishable` is false only when most feeds failed and
// there was no previous build to fall back on: writing that board would replace a good one with an empty one.
import { makeWindow } from './window.mjs';
import { createBoard } from './board.mjs';
import { normalize } from './normalize.mjs';
import { cleanManual, cleanPicks, addManual, applyPicks } from './editorial.mjs';
import { nextByTeam } from './next.mjs';
import { cleanStories } from './stories.mjs';
import { buildIcs } from './ics.mjs';
import { carryOver, carryNext } from './carry.mjs';
import { teamSources, leagueSources } from '../sources/index.mjs';

export const BASE = 'https://site.api.espn.com/apis/site/v2/sports';

// Stable name of the config entry an event came from (event `origin`), e.g. "team/Arsenal", "league/NBA".
export const sourceKey = (role, entry) => role === 'team' ? `team/${entry.label || entry.name}` : `league/${entry.league || entry.path}`;

export const nyDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d);

export async function runBuild({ cfg, now, get, problems = [], failures = [], stats = null, data = {}, previous = null }) {
  const win = makeWindow(now, cfg);
  const board = createBoard(win.inWindow);
  const ctx = { cfg, now, base: BASE, months: win.months, years: win.years,
    normalize: (ev, opts) => normalize(ev, opts, cfg) };

  // Each config entry runs as one source: its own view of `get` notes which of its requests failed,
  // and everything it adds is tagged with its `origin` so a later build can carry it over.
  const runs = [];
  const keys = new Set();
  async function run(role, src, entry, tier, extra) {
    let key = sourceKey(role, entry);
    for (let n = 2; keys.has(key); n++) key = `${sourceKey(role, entry)} #${n}`;
    keys.add(key);
    const r = { key, role, tier, entry, requests: 0, failedUrls: [], error: null };
    runs.push(r);
    const tag = (e) => { if (e) e.origin = key; return e; };
    const sctx = { ...ctx, ...extra,
      get: async (url) => { r.requests++; const j = await get(url); if (j == null) r.failedUrls.push(url); return j; },
      add: (e) => board.add(tag(e)),
      emit: (e) => { tag(e); board.add(e); if (tier === 1) board.keepTeam(entry, e); } };
    try { await src.collect(entry, sctx); } catch (e) {
      r.error = e?.message || String(e);
      problems.push(`${key}: source failed: ${r.error}`);
    }
  }

  for (const [tier, list] of [[1, cfg.tier1], [2, cfg.tier2 || []]]) for (const t of list) {
    const src = teamSources[t.kind];
    if (!src) { problems.push(`config: ${t.name} has unknown kind "${t.kind}"`); continue; }
    await run('team', src, t, tier, { tier });
  }

  const soccerTeams = [[1, cfg.tier1], [2, cfg.tier2 || []]].flatMap(([tier, l]) => l.filter(t => t.kind === 'soccerTeam').map(t => ({ tier, name: t.name })));
  for (const l of cfg.candidateLeagues || []) {
    const src = leagueSources[l.kind || 'scoreboard'];
    if (!src) { problems.push(`config: candidate league ${l.league} has unknown kind "${l.kind}"`); continue; }
    await run('league', src, l, null, { soccerTeams });
  }

  const failed = runs.filter(r => r.failedUrls.length || r.error);
  const prevOk = previous?.today && Array.isArray(previous.today.events) ? previous : null;
  const carried = carryOver({ previous: prevOk, failedRuns: failed, board });

  const editorProblems = [];
  const manual = cleanManual(data.manual, editorProblems);
  const picks = cleanPicks(data.picks, editorProblems);
  let brief = data.brief ?? null;
  if (brief !== null && (typeof brief !== 'object' || Array.isArray(brief))) { editorProblems.push('data/brief.json: not a JSON object; ignored'); brief = null; }
  problems.push(...(data.fileProblems || []), ...editorProblems);

  addManual(cfg, board, manual);
  const all = [...board.events.values()].sort((a, b) => a.start.localeCompare(b.start));
  applyPicks(all, picks);

  const since = prevOk?.today.generatedAt || null;
  const failedTeams = new Set(failed.filter(r => r.role === 'team' && r.tier === 1).map(r => r.entry));
  const next = nextByTeam(cfg, board, now).map((n, i) =>
    failedTeams.has(cfg.tier1[i]) ? carryNext(n, prevOk?.today.nextByTeam, now, since) : n);
  const stories = cleanStories(data.stories || []);
  const shown = all.filter(e => e.tier !== 'candidate');
  const candidates = all.filter(e => e.tier === 'candidate');

  const health = buildHealth({ now, runs, failed, failures, stats, carried, previous: prevOk, brief,
    editor: [...(data.fileProblems || []), ...editorProblems], prevHealth: prevOk?.today.health });
  const today = { generatedAt: now.toISOString(), brief, nextByTeam: next, stories, events: shown, problems, health };
  const ics = buildIcs(shown, now);
  return { today, candidates, ics, publishable: !(health.status === 'broken' && !prevOk) };
}

// today.json `health`: what worked this build, for people, clients and brain/health.mjs.
function buildHealth({ now, runs, failed, failures, stats, carried, previous, brief, editor, prevHealth }) {
  const fed = runs.filter(r => r.requests || r.error); // sources that fetch anything (not kind "manual")
  const status = !failed.length ? 'ok' : failed.length * 2 >= fed.length ? 'broken' : 'degraded';
  const errorOf = new Map(failures.map(f => [f.url, f]));
  const prevSince = new Map((prevHealth?.failed || []).map(f => [f.source, f.since]));
  const stamp = now.toISOString();
  const briefDate = typeof brief?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(brief.date) ? brief.date : null;
  const ageDays = briefDate ? Math.round((Date.parse(nyDate(now)) - Date.parse(briefDate)) / 864e5) : null;
  const summary = status === 'ok' ? `All ${fed.length} sources ok`
    : `${failed.length} of ${fed.length} sources failed${carried ? `; ${carried} events carried over from ${previous.today.generatedAt}` : ''}`;
  return {
    status, summary,
    sources: fed.length,
    failed: failed.map(r => ({
      source: r.key,
      since: prevSince.get(r.key) || stamp,
      requests: r.requests,
      errors: [...(r.error ? [`source failed: ${r.error}`] : []),
        ...r.failedUrls.slice(0, 3).map(u => { const f = errorOf.get(u); return `${u} -> ${f ? f.error : 'no data'}${f?.attempts > 1 ? ` (${f.attempts} attempts)` : ''}`; })],
      ...(r.failedUrls.length > 3 ? { moreErrors: r.failedUrls.length - 3 } : {}),
    })),
    carried,
    previous: previous ? { from: previous.from || null, generatedAt: previous.today.generatedAt || null } : null,
    fetch: stats ? { requests: stats.requests, retried: stats.retried, failed: stats.failed, skipped: stats.skipped } : null,
    brief: { date: briefDate, ageDays },
    editor,
  };
}
