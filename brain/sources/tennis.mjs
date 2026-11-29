// candidateLeagues kind "tennis": the Slams (ESPN marks them `major`) and any tournament whose name matches
// `include` (a regex, e.g. the ATP/WTA Finals and the 1000s), from ESPN's tennis/atp or tennis/wta scoreboard.
//   - Singles from the quarterfinals on: one entry per match, tennis-<match id>, titled "Player v Player".
//   - Slams before that: one entry per day of play, tennis-<tournament id>-<YYYYMMDD>, titled with the tournament
//     and the rounds that day. A "day" is a run of singles matches with no gap over 8 hours between start times,
//     so a New York night session or a Melbourne morning stays in one day whatever the time zone.
// Slams appear in both the ATP and WTA feeds with every draw; the ids are the same, so the board keeps one copy.
import { eventOf, channels, linksOf } from '../lib/normalize.mjs';
export const kind = 'tennis';

const LATE = /^(quarterfinal|semifinal|final)s?$/i;
const DRAW = { 'mens-singles': "Men's", 'womens-singles': "Women's" };

const playerName = (c) => c.athlete?.displayName || c.team?.displayName || null;
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function matchEvent(t, g, c, league, cfg) {
  const cs = [...(c.competitors || [])].sort((a, b) => (a.order ?? 9) - (b.order ?? 9));
  const names = cs.map(playerName);
  if (names.length < 2 || names.some(n => !n)) return null;
  const round = c.round?.displayName || '';
  const st = c.status?.type || {};
  const state = st.state || 'pre';
  const note = (c.notes || []).find(n => n.text)?.text;
  return eventOf({
    id: `tennis-${c.id}`, sport: 'tennis', league, title: `${names[0]} v ${names[1]}`,
    detail: `${DRAW[g.grouping?.slug] || ''} ${lower(round)}`.trim(),
    start: c.date, timeTbc: c.timeValid === false, state,
    statusText: state === 'post' ? (note || 'Final') : state === 'in' ? (st.shortDetail || 'In progress') : round,
    venue: c.venue?.court || t.venue?.displayName || null, links: linksOf(t), chans: channels(c),
  }, cfg);
}

// Slam days before the quarterfinals: group the early-round singles matches into days of play.
function dayEvents(t, early, league, cfg) {
  const ms = early.filter(x => x.c.date).sort((a, b) => a.c.date.localeCompare(b.c.date));
  const days = [];
  for (const m of ms) {
    const last = days.at(-1);
    if (last && new Date(m.c.date) - new Date(last.at(-1).c.date) <= 8 * 36e5) last.push(m); else days.push([m]);
  }
  return days.map(day => {
    const first = day[0].c, states = day.map(m => m.c.status?.type?.state || 'pre');
    const state = states.every(s => s === 'post') ? 'post' : states.some(s => s !== 'pre') ? 'in' : 'pre';
    const rounds = [];
    for (const { g, c } of day) {
      const r = `${DRAW[g.grouping?.slug] || ''} ${lower(c.round?.displayName || '')}`.trim();
      if (r && !rounds.includes(r)) rounds.push(r);
    }
    const detail = rounds.join(', ') || null;
    return eventOf({
      id: `tennis-${t.id}-${first.date.slice(0, 10).replace(/-/g, '')}`, sport: 'tennis', league, title: t.name,
      detail, start: first.date, state, statusText: state === 'pre' ? (detail || '') : `${day.length} singles matches`,
      venue: t.venue?.displayName || null, links: linksOf(t), chans: [...new Set(day.flatMap(m => channels(m.c)))],
    }, cfg);
  });
}

// One ESPN tennis tournament -> board events (none unless it is a Slam or matches `include`).
export function tennisEvents(t, { include = null }, cfg) {
  const big = !!t.major || (include && new RegExp(include, 'i').test(t.name || ''));
  if (!big) return [];
  const league = t.name;
  const singles = (t.groupings || []).filter(g => DRAW[g.grouping?.slug]);
  const out = [], early = [];
  for (const g of singles) for (const c of g.competitions || []) {
    const round = c.round?.displayName || '';
    if (/qualifying/i.test(round)) continue;
    if (LATE.test(round)) out.push(matchEvent(t, g, c, league, cfg));
    else if (t.major) early.push({ g, c });
  }
  out.push(...dayEvents(t, early, league, cfg));
  return out.filter(Boolean);
}

export async function collect(l, { get, base, months, cfg, add }) {
  for (const m of months) {
    const j = await get(`${base}/${l.path}/scoreboard?dates=${m}&limit=500`);
    for (const t of j?.events || []) for (const e of tennisEvents(t, { include: l.include }, cfg)) add(e);
  }
}
