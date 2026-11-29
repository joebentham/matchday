// kind "teamSchedule": a US league team's ESPN schedule (NFL, MLB, NBA, NHL...). `path` is e.g. "football/nfl".
export const kind = 'teamSchedule';
export async function collect(t, { tier, get, base, now, normalize, emit }) {
  // Off-season: the default schedule may already be next year's regular season, so also ask for preseason games.
  const y = now.getUTCFullYear(); // UTC, like lib/window.mjs
  const qs = tier === 1 ? ['', `?season=${y}&seasontype=1`, `?season=${y + 1}&seasontype=1`] : [''];
  for (const q of qs) {
    const j = await get(`${base}/${t.path}/teams/${t.teamId}/schedule${q}`);
    for (const ev of j?.events || []) emit(normalize(ev, { sport: t.path.split('/')[0], league: t.league, tier, team: t.name, feed: t.path }));
  }
}
