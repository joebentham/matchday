// kind "cricket": a cricket side. ESPN has no team schedule for cricket, so find the series the team is in
// (from the live score panel, plus `knownSeries`) and read each series' scoreboard month by month.
import { isTeam } from '../lib/normalize.mjs';
export const kind = 'cricket';
export async function collect(t, { tier, get, base, months, years, normalize, emit }) {
  const series = new Map((t.knownSeries || []).map(id => [id, null]));
  const panel = await get(`${base}/cricket/scorepanel`);
  for (const s of panel?.scores || []) {
    const lg = s.leagues?.[0];
    if (lg?.id && JSON.stringify(s).includes(`"displayName":"${t.name}"`)) series.set(String(lg.id), lg.name);
  }
  for (const [id, name] of series) for (const m of tier === 1 ? [...months, ...years] : months) {
    const j = await get(`${base}/cricket/${id}/scoreboard?dates=${m}`);
    const lname = name || j?.leagues?.[0]?.name || 'Cricket';
    for (const ev of j?.events || []) if (isTeam(ev, t.name)) emit(normalize(ev, { sport: 'cricket', league: lname, tier, team: t.name, feed: `cricket/${id}` }));
  }
}
