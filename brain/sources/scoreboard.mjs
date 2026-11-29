// candidateLeagues entry with no `kind` (or kind "scoreboard"): a whole league's ESPN scoreboard, month by month.
// Its games are candidates for the editor to pick, except games featuring one of your football teams,
// which are promoted to that team's tier (team schedules can miss just-finished games).
// Optional filters, applied to candidates only (never to your own teams' games), to keep candidates.json short:
//   onlyListed: true      keep a game only when ESPN lists a US channel that maps to a service (e.g. the
//                         Championship games Paramount+ shows); unlisted games are not on US TV anyway.
//   skipStages: [slugs]   drop games whose ESPN season slug is listed, e.g. "regular-season" (MLS: playoffs only)
//                         or "league-phase" (Conference League: knockouts only).
import { isTeam } from '../lib/normalize.mjs';
export const kind = 'scoreboard';

export function keepCandidate(l, ev, e) {
  if (l.skipStages?.includes(ev.season?.slug)) return false;
  if (l.onlyListed && e.watch.source !== 'listing') return false;
  return true;
}

export async function collect(l, { get, base, months, normalize, add, soccerTeams }) {
  for (const m of months) {
    const j = await get(`${base}/${l.path}/scoreboard?dates=${m}&limit=500`);
    for (const ev of j?.events || []) {
      const mine = l.path.startsWith('soccer/') && !/women|nwsl/i.test(l.league) && soccerTeams.find(t => isTeam(ev, t.name));
      const e = normalize(ev, { sport: l.path.split('/')[0], league: l.league, tier: mine ? mine.tier : 'candidate', team: mine ? mine.name : null, feed: l.path });
      if (e && !mine && !keepCandidate(l, ev, e)) continue;
      add(e);
    }
  }
}
