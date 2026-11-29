// Editorial layer: manual.json adds events with no feed; picks.json promotes candidates and adds a "why" line to anything.
import { watchFor } from './watch.mjs';

export function addManual(cfg, board, manual) {
  for (const m of manual)
    board.add({ state: 'pre', statusText: '', score: null, venue: null, team: null, hideScore: false, detail: null, ...m,
      watch: watchFor(cfg, [], m.league, m.sport, m.watchKeys) });
}

export function applyPicks(all, picks) {
  for (const e of all) {
    const p = picks[e.id];
    if (!p) continue;
    e.why = p.why || null;
    if (p.tier) { e.pick = p.tier; if (e.tier === 'candidate') e.tier = p.tier; }
  }
}
