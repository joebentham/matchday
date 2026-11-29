// candidateLeagues kind "collegeFootball": FBS games from ESPN's college football scoreboard, month by month,
// cut down to the ones worth a look: a ranked team (AP / CFP top 25) in a regular-season game, every conference
// championship game, and in the postseason the College Football Playoff plus bowls with a ranked team.
// `detail` carries the game's billing ("SEC Championship", "College Football Playoff Semifinal at the Sugar Bowl")
// or the rankings ("#6 ALA v #18 AUB").
export const kind = 'collegeFootball';

const rankOf = (c) => { const r = c?.curatedRank?.current; return r >= 1 && r <= 25 ? r : null; };

export function cfbWorthIt(ev) {
  const comp = ev.competitions?.[0];
  if (!comp) return false;
  const ranked = (comp.competitors || []).some(rankOf);
  const note = (comp.notes || []).map(n => n.headline || '').join(' ');
  const post = ev.season?.type === 3 || ev.season?.slug === 'post-season';
  if (/College Football Playoff|National Championship/i.test(note)) return true;
  if (post) return ranked;                          // bowls: only with a ranked team
  if (/Championship/i.test(note)) return true;      // conference title games
  return ranked;
}

export function cfbDetail(ev) {
  const comp = ev.competitions?.[0] || {};
  const note = comp.notes?.[0]?.headline;
  if (note) return note;
  const cs = comp.competitors || [];
  const away = cs.find(c => c.homeAway === 'away'), home = cs.find(c => c.homeAway === 'home');
  const tag = (c) => c ? `${rankOf(c) ? '#' + rankOf(c) + ' ' : ''}${c.team?.abbreviation || c.team?.displayName || '?'}` : '?';
  return `${tag(away)} at ${tag(home)}`;
}

export async function collect(l, { get, base, months, normalize, add }) {
  const path = l.path || 'football/college-football';
  for (const m of months) {
    // groups=80 is FBS; without it ESPN returns only a "featured" subset on some dates.
    const j = await get(`${base}/${path}/scoreboard?dates=${m}&groups=80&limit=500`);
    for (const ev of j?.events || []) {
      if (!cfbWorthIt(ev)) continue;
      const e = normalize(ev, { sport: 'football', league: l.league || 'College Football', tier: 'candidate', team: null, feed: path });
      if (e) add({ ...e, detail: cfbDetail(ev) });
    }
  }
}
