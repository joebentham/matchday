// Turns one ESPN scoreboard/schedule event into a board event (shape documented in brain/README.md).
import { watchFor } from './watch.mjs';

export const scoreOf = (c) => c?.score == null ? null : (typeof c.score === 'object' ? c.score.displayValue : String(c.score));

export function channels(comp) {
  const out = [];
  for (const b of [...(comp.geoBroadcasts || []), ...(comp.broadcasts || [])]) {
    if (b?.media?.shortName) out.push(b.media.shortName);
    for (const n of b?.names || []) out.push(n);
  }
  return [...new Set(out)];
}

export function linksOf(ev) {
  const find = (rel) => (ev.links || []).find(l => l.rel?.includes(rel))?.href || null;
  const gamecast = find('summary'), highlights = find('highlights');
  return gamecast || highlights ? { gamecast, highlights } : null;
}

// Does this ESPN event feature the team with this display name?
export const isTeam = (ev, name) => (ev.competitions?.[0]?.competitors || []).some(c => c.team?.displayName === name);

// A board event for a sport with no home and away side (golf round, F1 session, UFC card, chess round, tennis day):
// no score (the result goes in statusText), no feed (the clients' live polling reads home/away scores), no team.
// `chans` are the listed channel names, mapped to services like any other listing.
export function eventOf({ id, sport, league, title, detail = null, start, timeTbc = false, state = 'pre', statusText = '',
  venue = null, links = null, tier = 'candidate', chans = [] }, cfg) {
  const t = new Date(start);
  if (!id || !title || Number.isNaN(t.getTime())) return null;
  return {
    id, sport, league, title, detail,
    home: null, away: null, homeAbbr: null, awayAbbr: null,
    feed: null,
    start: t.toISOString(), ...(timeTbc ? { timeTbc: true } : {}),
    state, statusText, score: null, venue, links, preseason: false,
    tier, team: null, hideScore: false,
    watch: watchFor(cfg, chans, league, sport),
  };
}

export function normalize(ev, { sport, league, tier, team, feed }, cfg) {
  const comp = ev.competitions?.[0];
  if (!comp || !ev.date) return null;
  const when = new Date(ev.date);
  if (Number.isNaN(when.getTime())) return null; // one unreadable date loses that event, not the whole source
  const cs = comp.competitors || [];
  const home = cs.find(c => c.homeAway === 'home') || cs[0];
  const away = cs.find(c => c.homeAway === 'away') || cs[1];
  const st = comp.status?.type || ev.status?.type || {};
  const lg = ev.league?.name || league;
  return {
    id: `${sport}-${ev.id}`,
    sport, league: lg,
    title: ev.name,
    detail: sport === 'cricket' ? (ev.description || '').split(',')[0] : null,
    home: home?.team?.displayName, away: away?.team?.displayName,
    homeAbbr: home?.team?.abbreviation || null, awayAbbr: away?.team?.abbreviation || null,
    // Scoreboard path the island app polls for live scores.
    feed: feed || (sport === 'soccer' && ev.league?.slug ? `soccer/${ev.league.slug}` : null),
    start: when.toISOString(),
    // ESPN lists an unconfirmed kick-off with a placeholder time and timeValid false ("TBD"): only the date holds.
    ...(ev.timeValid === false || comp.timeValid === false ? { timeTbc: true } : {}),
    state: st.state || 'pre',
    statusText: comp.status?.summary || st.shortDetail || st.detail || '',
    score: st.state === 'pre' ? null : { home: scoreOf(home), away: scoreOf(away) },
    venue: comp.venue?.fullName || null,
    // Stable per-game ESPN pages taken from the listing itself (no guessed URL patterns).
    links: linksOf(ev),
    preseason: ev.seasonType?.type === 1 || ev.season?.type === 1,
    tier, team: team || null,
    // Spoiler rule: hidden for the Tier 1 team itself, and for any football game a hidden team plays in, whatever
    // route it reached the board by. Exact display names, so "Arsenal Women" is not hidden.
    hideScore: sport === 'soccer' && ((tier === 1 && cfg.hideScoresFor.includes(team))
      || [home?.team?.displayName, away?.team?.displayName].some(n => n && cfg.hideScoresFor.includes(n))),
    watch: watchFor(cfg, channels(comp), lg, sport, null, [home?.team?.displayName, away?.team?.displayName].filter(Boolean)),
  };
}
