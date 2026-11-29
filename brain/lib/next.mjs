// "My teams": the next game for each Tier 1 team, however far away. Never carries a score or result.
import { hoursFor } from './sports.mjs';

const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'America/New_York' });

export const sportOfEntry = (t) => t.kind === 'soccerTeam' ? 'soccer' : t.kind === 'teamSchedule' ? t.path.split('/')[0] : t.kind;

export function nextByTeam(cfg, { teamEvents, events }, now) {
  return cfg.tier1.map(t => {
    const label = t.short || t.name;
    const base = { team: t.name, label, sport: sportOfEntry(t) };
    const seen = new Set();
    const upcoming = (teamEvents.get(t) || []).filter(e => {
      if (seen.has(e.id) || e.state === 'post') return false;
      seen.add(e.id);
      return e.state === 'in' || new Date(e.start) > new Date(now.getTime() - hoursFor(e.sport, 3) * 36e5);
    }).sort((a, b) => a.start.localeCompare(b.start));
    const e = upcoming[0];
    if (!e) {
      const note = t.offseason || 'No fixtures listed yet';
      return { ...base, offseason: true, note, text: `${label}: ${note}` };
    }
    const homeIsUs = e.home === t.name;
    const opponent = homeIsUs ? e.away : e.home;
    const g = events.get(e.id) || e; // the board's copy may carry an editor "why" or better broadcast info
    const out = {
      ...base, id: e.id, league: g.league, opponent, opponentAbbr: homeIsUs ? e.awayAbbr : e.homeAbbr, homeAway: homeIsUs ? 'home' : 'away',
      start: e.start, timeTbc: !!g.timeTbc, state: e.state === 'in' ? 'in' : 'pre', feed: e.feed, watch: g.watch, offseason: false,
    };
    if (e.preseason && t.kind === 'teamSchedule') {
      const what = base.sport === 'baseball' ? 'Spring training' : 'Preseason';
      Object.assign(out, { offseason: true, phase: what, note: `${what} from ${dayFmt.format(new Date(e.start))}` });
    } else if (new Date(e.start) - now > 30 * 864e5) {
      Object.assign(out, { offseason: true, phase: 'Off-season', note: `Back ${dayFmt.format(new Date(e.start))}` });
    }
    out.text = out.note ? `${label}: ${out.note.charAt(0).toLowerCase()}${out.note.slice(1)}` : `${label}: ${homeIsUs ? 'v' : 'at'} ${opponent}`;
    return out;
  });
}
