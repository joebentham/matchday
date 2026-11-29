// Last-good data. When a source's feed fails, the events it produced last time (from the previous
// today.json / candidates.json) are put back on the board, marked `stale`, instead of vanishing.
// Only events still inside the window come back, and a fresh copy of an event always wins over a stale one.
// A fresh copy from another feed (a Knicks game on the NBA scoreboard, say) is still given the failed
// team's tier, so the game stays on the board rather than dropping to the candidates.
import { hoursFor } from './sports.mjs';
import { rankOf } from './board.mjs';

// The previous build's copy of an event, ready to go through the editorial layer again: editor fields
// are dropped (picks are re-applied from today's picks.json) and an editor-promoted candidate is a candidate again.
function revive(p, since) {
  const { why, pick, ...e } = p;
  if (pick && e.tier === pick) e.tier = 'candidate';
  return { ...e, stale: true, staleSince: p.staleSince || since };
}

// previous: { today, candidates } as last written; failedRuns: [{ key, role, tier, entry }].
// Returns how many events were carried over.
export function carryOver({ previous, failedRuns, board }) {
  if (!previous || !failedRuns.length) return 0;
  const since = previous.today?.generatedAt || null;
  const byKey = new Map(failedRuns.map((r) => [r.key, r]));
  const seen = new Set();
  let carried = 0;
  for (const p of [...(previous.today?.events || []), ...(previous.candidates || [])]) {
    const run = p && p.origin && byKey.get(p.origin);
    if (!run || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    const old = revive(p, since);
    const fresh = board.events.get(p.id);
    if (fresh) {
      if (rankOf(old.tier) < rankOf(fresh.tier))
        Object.assign(fresh, { tier: old.tier, team: old.team, hideScore: !!(old.hideScore || fresh.hideScore), origin: old.origin });
    } else {
      const before = board.events.size;
      board.add(old);
      if (board.events.size === before) continue; // outside the window now
      carried++;
    }
    if (run.role === 'team' && run.tier === 1) board.keepTeam(run.entry, fresh || old);
  }
  return carried;
}

// A Tier 1 team whose feed failed keeps last build's "next game" when that game has not been and gone,
// unless the carried-over events already give a real next game.
export function carryNext(current, prevList, now, since) {
  const prev = (prevList || []).find((p) => p && p.team === current.team && p.sport === current.sport && p.label === current.label);
  const upcoming = prev && (!prev.start || prev.state === 'in'
    || new Date(prev.start) > new Date(now.getTime() - hoursFor(prev.sport, 3) * 36e5));
  const base = current.id || !upcoming ? current : prev;
  return { ...base, stale: true, staleSince: base.staleSince || since };
}
