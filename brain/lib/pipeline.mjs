// The whole build as one function with no file or network access of its own, so tests can drive it
// with a fixed clock, a config and recorded feed responses.
//   cfg       parsed config.json
//   now       Date the build treats as "now"
//   get       url -> Promise<parsed JSON | null> (see lib/fetch.mjs)
//   problems  array that fetch failures (and config problems) are pushed to; returned in today.json
//   data      the editor's files: { picks, manual, stories, brief } (already parsed; missing = defaults)
import { makeWindow } from './window.mjs';
import { createBoard } from './board.mjs';
import { normalize } from './normalize.mjs';
import { addManual, applyPicks } from './editorial.mjs';
import { nextByTeam } from './next.mjs';
import { cleanStories } from './stories.mjs';
import { buildIcs } from './ics.mjs';
import { teamSources, leagueSources } from '../sources/index.mjs';

export const BASE = 'https://site.api.espn.com/apis/site/v2/sports';

export async function runBuild({ cfg, now, get, problems = [], data = {} }) {
  const win = makeWindow(now, cfg);
  const board = createBoard(win.inWindow);
  const ctx = { cfg, now, get, base: BASE, months: win.months, years: win.years, add: board.add,
    normalize: (ev, opts) => normalize(ev, opts, cfg) };

  for (const [tier, list] of [[1, cfg.tier1], [2, cfg.tier2 || []]]) for (const t of list) {
    const src = teamSources[t.kind];
    if (!src) { problems.push(`config: ${t.name} has unknown kind "${t.kind}"`); continue; }
    const emit = (e) => { board.add(e); if (tier === 1) board.keepTeam(t, e); };
    await src.collect(t, { ...ctx, tier, emit });
  }

  const soccerTeams = [[1, cfg.tier1], [2, cfg.tier2 || []]].flatMap(([tier, l]) => l.filter(t => t.kind === 'soccerTeam').map(t => ({ tier, name: t.name })));
  for (const l of cfg.candidateLeagues || []) {
    const src = leagueSources[l.kind || 'scoreboard'];
    if (!src) { problems.push(`config: candidate league ${l.league} has unknown kind "${l.kind}"`); continue; }
    await src.collect(l, { ...ctx, soccerTeams });
  }

  addManual(cfg, board, data.manual || []);
  const all = [...board.events.values()].sort((a, b) => a.start.localeCompare(b.start));
  applyPicks(all, data.picks || {});

  const next = nextByTeam(cfg, board, now);
  const stories = cleanStories(data.stories || []);
  const shown = all.filter(e => e.tier !== 'candidate');
  const candidates = all.filter(e => e.tier === 'candidate');
  const today = { generatedAt: now.toISOString(), brief: data.brief ?? null, nextByTeam: next, stories, events: shown, problems };
  const ics = buildIcs(shown, now);
  return { today, candidates, ics };
}
