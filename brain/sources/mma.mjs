// candidateLeagues kind "mma": a promotion's ESPN scoreboard (mma/ufc), one board entry per card: mma-<event id>.
// ESPN lists each bout with the start time of its part of the card (prelims, main card), so the entry starts with
// the main card (the main event's slot) and `detail` says when the prelims begin (New York time).
// Watch comes from the main event's listing.
import { eventOf, channels, linksOf } from '../lib/normalize.mjs';
export const kind = 'mma';

const fighter = (c) => c.athlete?.displayName || c.athlete?.shortName || null;
// The viewer is in New York, so the prelims time in `detail` (plain text, not formatted by the clients) is Eastern.
const et = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

export function mmaCard(ev, { league }, cfg) {
  const bouts = (ev.competitions || []).filter(c => c.date);
  if (!bouts.length) return null;
  // The main event: the bout ESPN marks featured, else the last one listed.
  const main = bouts.find(c => c.status?.featured) || bouts.at(-1);
  const times = [...new Set(bouts.map(c => c.date))].sort();
  const mainStart = main.date;
  const prelims = times[0] !== mainStart ? times[0] : null;
  const st = ev.status?.type || {};
  const state = st.state || 'pre';
  const fs = (main.competitors || []).map(fighter).filter(Boolean);
  const winner = (main.competitors || []).find(c => c.winner);
  const loser = (main.competitors || []).find(c => c !== winner);
  const matchup = fs.length === 2 ? `${fs[0]} v ${fs[1]}` : null;
  const statusText = state === 'post' && winner ? `Main event: ${fighter(winner)} beat ${fighter(loser) || 'opponent'}`
    : state === 'in' ? 'Card in progress' : matchup ? `Main event: ${matchup}` : 'Main card';
  return eventOf({
    id: `mma-${ev.id}`, sport: 'mma', league, title: ev.name,
    detail: prelims ? `Main card; prelims from ${et.format(new Date(prelims))} ET` : 'Main card',
    start: mainStart, state, statusText,
    venue: ev.venues?.[0]?.fullName || main.venue?.fullName || null, links: linksOf(ev), chans: channels(main),
  }, cfg);
}

export async function collect(l, { get, base, months, cfg, add }) {
  for (const m of months) {
    const j = await get(`${base}/${l.path}/scoreboard?dates=${m}&limit=500`);
    for (const ev of j?.events || []) add(mmaCard(ev, { league: l.league }, cfg));
  }
}
