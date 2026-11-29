// candidateLeagues entry with no `kind` (or kind "scoreboard"): a whole league's ESPN scoreboard, month by month.
// Its games are candidates for the editor to pick, except games featuring one of your football teams,
// which are promoted to that team's tier (team schedules can miss just-finished games).
import { isTeam } from '../lib/normalize.mjs';
export const kind = 'scoreboard';
export async function collect(l, { get, base, months, normalize, add, soccerTeams }) {
  for (const m of months) {
    const j = await get(`${base}/${l.path}/scoreboard?dates=${m}&limit=500`);
    for (const ev of j?.events || []) {
      const mine = l.path.startsWith('soccer/') && !/women|nwsl/i.test(l.league) && soccerTeams.find(t => isTeam(ev, t.name));
      add(normalize(ev, { sport: l.path.split('/')[0], league: l.league, tier: mine ? mine.tier : 'candidate', team: mine ? mine.name : null, feed: l.path }));
    }
  }
}
