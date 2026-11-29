// Shared helpers for the sources-*.test.mjs files: the real config.json, trimmed feed fixtures, and a source
// context (see brain/README.md) with a fixed clock and a fake `get` that serves fixtures by URL.
import { readFileSync } from 'node:fs';
import { makeWindow } from '../lib/window.mjs';
import { normalize } from '../lib/normalize.mjs';
import { BASE } from '../lib/pipeline.mjs';

export const cfg = JSON.parse(readFileSync(new URL('../../config.json', import.meta.url), 'utf8'));
export const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/sources/${name}`, import.meta.url), 'utf8'));

// routes: [[url substring, fixture file name | object | null], ...]; the first match wins, no match means a failed
// fetch (null), as lib/fetch.mjs returns after recording the problem. `out` keeps one copy per id, as the board does
// (a window spanning two months asks for both, and a route without `dates=` serves the same fixture to each).
export function makeCtx({ now, routes = [] }) {
  const win = makeWindow(now, cfg);
  const calls = [], out = [];
  const get = async (url) => {
    calls.push(url);
    const hit = routes.find(([pat]) => url.includes(pat));
    if (!hit || hit[1] == null) return null;
    return typeof hit[1] === 'string' ? fixture(hit[1]) : structuredClone(hit[1]);
  };
  const soccerTeams = [[1, cfg.tier1], [2, cfg.tier2]].flatMap(([tier, l]) => l.filter(t => t.kind === 'soccerTeam').map(t => ({ tier, name: t.name })));
  const ctx = { cfg, now, get, base: BASE, months: win.months, years: win.years, soccerTeams,
    normalize: (ev, o) => normalize(ev, o, cfg), add: (e) => { if (e && win.inWindow(e.start) && !out.some(x => x.id === e.id)) out.push(e); } };
  return { ctx, out, calls };
}

export const byId = (events) => Object.fromEntries(events.map(e => [e.id, e]));
export const keys = (e) => e.watch.options.map(o => o.key);
