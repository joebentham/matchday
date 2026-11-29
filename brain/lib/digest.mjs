// data/candidates-digest.json: the candidates cut down to what the daily editor needs to choose picks, one event per
// line, with the New York time written out. candidates.json (every field) is about four times the size, and the
// editor reads this file every morning.
const nyWhen = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const nyDay = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short' });

export function digestOf(e) {
  const d = new Date(e.start);
  const owned = e.watch.options.filter(o => o.owned).map(o => o.key);
  const other = e.watch.options.filter(o => !o.owned).map(o => o.owned === null ? `${o.key}?` : `${o.key} (not owned)`);
  return {
    id: e.id, sport: e.sport, league: e.league, title: e.title,
    ...(e.detail ? { detail: e.detail } : {}),
    ny: e.timeTbc ? `${nyDay.format(d)}, time TBC` : nyWhen.format(d),
    ...(e.state !== 'pre' ? { state: e.state, statusText: e.statusText } : {}),
    watch: [...owned, ...other].join(', ') || 'unknown',
    ...(e.watch.source !== 'listing' ? { watchFrom: e.watch.source } : {}),
    ...(e.watch.note ? { watchNote: e.watch.note } : {}),
  };
}

// A JSON array with one event per line: small, and easy to read or grep.
export const digestText = (candidates) => `[\n${candidates.map(e => JSON.stringify(digestOf(e))).join(',\n')}\n]\n`;
