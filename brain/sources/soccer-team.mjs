// kind "soccerTeam": a club or national side's ESPN schedule (results and fixtures) across every competition.
export const kind = 'soccerTeam';
export async function collect(t, { tier, get, base, normalize, emit }) {
  for (const q of ['', '?fixture=true']) {
    const j = await get(`${base}/soccer/all/teams/${t.teamId}/schedule${q}`);
    for (const ev of j?.events || []) emit(normalize(ev, { sport: 'soccer', league: 'Football', tier, team: t.name }));
  }
}
