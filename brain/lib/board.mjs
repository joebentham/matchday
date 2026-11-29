// The set of events collected so far, de-duplicated by id, plus every event found for each Tier 1 team.
export const rankOf = (t) => t === 1 ? 0 : t === 2 ? 1 : 2;

export function createBoard(inWindow) {
  const events = new Map();
  const teamEvents = new Map(); // tier 1 config entry -> every normalized event found for it, any date
  const add = (e) => {
    if (!e || !inWindow(e.start)) return;
    const prev = events.get(e.id);
    if (!prev) return events.set(e.id, e);
    // Highest tier wins; keep whichever copy has broadcast info.
    const best = rankOf(prev.tier) <= rankOf(e.tier) ? prev : e, other = best === prev ? e : prev;
    if (!best.watch.options.length && other.watch.options.length) best.watch = other.watch;
    events.set(e.id, best);
  };
  const keepTeam = (t, e) => { if (!e) return; if (!teamEvents.has(t)) teamEvents.set(t, []); teamEvents.get(t).push(e); };
  return { events, teamEvents, add, keepTeam };
}
