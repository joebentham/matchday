// kind "rugby": a rugby union side, read from each listed competition's scoreboard. `leagues` maps ESPN league id -> name.
import { isTeam } from '../lib/normalize.mjs';
export const kind = 'rugby';
export async function collect(t, { tier, get, base, months, years, normalize, emit }) {
  for (const [id, name] of Object.entries(t.leagues)) for (const m of tier === 1 ? [...months, ...years] : months) {
    const j = await get(`${base}/rugby/${id}/scoreboard?dates=${m}`);
    for (const ev of j?.events || []) if (isTeam(ev, t.name)) emit(normalize(ev, { sport: 'rugby', league: name, tier, team: t.name, feed: `rugby/${id}` }));
  }
}
