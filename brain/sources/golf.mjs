// candidateLeagues kind "golf": a tour's ESPN scoreboard (golf/pga, golf/lpga, golf/eur), one board entry per round:
// golf-<event id>-r<n>. A round starts at its first tee time when ESPN has one (completed rounds carry tee times in
// the scoreboard; the next round's come from the leaderboard feed, asked for only while an event is on or about to
// start). Otherwise the round's date is all that is known and the entry is `timeTbc`.
import { eventOf, channels, linksOf } from '../lib/normalize.mjs';
export const kind = 'golf';

const LEADERBOARD = 'https://site.web.api.espn.com/apis/site/v2/sports/golf/leaderboard';
const ZONES = { UTC: 0, GMT: 0, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

// ESPN writes scoreboard tee times as "Wed Nov 25 21:15:00 PST 2026". Returns a Date, or null.
export function parseTeeTime(s) {
  const m = /^\w{3} (\w{3}) (\d{1,2}) (\d{2}):(\d{2}):(\d{2}) ([A-Z]{3,4}) (\d{4})$/.exec(String(s || '').trim());
  if (!m || !(m[1] in MON) || !(m[6] in ZONES)) return null;
  return new Date(Date.UTC(+m[7], MON[m[1]], +m[2], +m[3] - ZONES[m[6]], +m[4], +m[5]));
}

const linescoreTee = (ls) => {
  for (const cat of ls?.statistics?.categories || []) for (const st of cat.stats || []) {
    const d = parseTeeTime(st.displayValue);
    if (d) return d;
  }
  return null;
};

// "-12", "E", "+3" -> number (E = 0); null if not a to-par figure.
const toPar = (s) => s === 'E' ? 0 : /^[+-]?\d+$/.test(String(s)) ? Number(s) : null;
const fmtPar = (n) => n === 0 ? 'E' : n > 0 ? `+${n}` : String(n);

// Leader(s) after a finished earlier round r, from each player's per-round to-par figures.
function leaderThrough(cs, r) {
  let best = null, names = [];
  for (const c of cs) {
    const pars = [];
    for (let i = 1; i <= r; i++) pars.push(toPar((c.linescores || []).find(l => l.period === i)?.displayValue));
    if (pars.some(p => p == null)) continue;
    const tot = pars.reduce((a, b) => a + b, 0);
    if (best == null || tot < best) { best = tot; names = [c.athlete?.displayName]; } else if (tot === best) names.push(c.athlete?.displayName);
  }
  return best == null ? null : { names: names.filter(Boolean), par: fmtPar(best) };
}

// The leaderboard as it stands (ESPN sorts players by position; `order` 1 is top). `alone`: the winner only,
// since a playoff loser shares the winning score.
function leaderNow(cs, alone) {
  const top = [...cs].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9))[0];
  if (!top?.score) return null;
  const names = alone ? [top.athlete?.displayName] : cs.filter(c => c.score === top.score).map(c => c.athlete?.displayName);
  return { names: names.filter(Boolean), par: top.score };
}

// A round with no tee time yet is known only by its date. ESPN dates rounds at midnight Eastern (05:00Z), which a
// viewer west of New York would see as the evening before; 17:00 UTC falls on the same calendar day from Hawaii
// to Asia, and the clients show the event as "TBC" anyway.
const dateOnly = (day0, n) => new Date(Date.UTC(day0.getUTCFullYear(), day0.getUTCMonth(), day0.getUTCDate() + n, 17));

// One ESPN golf tournament -> one board event per round. `teeTimes` maps round number -> Date (from the leaderboard).
export function golfRounds(ev, { league, teeTimes = new Map() }, cfg) {
  const comp = ev.competitions?.[0];
  if (!comp || !ev.date) return [];
  const cs = comp.competitors || [];
  const day0 = new Date(ev.date);
  const days = ev.endDate ? Math.round((new Date(ev.endDate) - day0) / 864e5) + 1 : 4;
  // Rounds: the periods players have lines for, not counting a playoff (value 0, "-") or ESPN's 400-range extras.
  const isRound = (l) => l.period >= 1 && l.period < 100 && !(l.value === 0 && l.displayValue === '-');
  const rounds = Math.max(...cs.map(c => (c.linescores || []).filter(isRound).length), 0) || Math.min(4, Math.max(days, 1));
  const evState = ev.status?.type?.state || 'pre';
  const cur = comp.status?.period || 0;
  const curState = comp.status?.type?.state || evState;
  const out = [];
  for (let r = 1; r <= rounds; r++) {
    const tees = cs.map(c => linescoreTee((c.linescores || []).find(l => l.period === r))).filter(Boolean);
    const tee = teeTimes.get(r) || (tees.length ? new Date(Math.min(...tees)) : null);
    const state = evState === 'post' ? 'post' : evState === 'pre' ? 'pre' : r < cur ? 'post' : r > cur ? 'pre' : curState;
    const label = r === rounds && rounds > 1 ? 'Final round' : `Round ${r}`;
    let statusText = label;
    if (state !== 'pre') {
      const final = state === 'post' && r === rounds;
      const lead = r >= cur || final ? leaderNow(cs, final) : leaderThrough(cs, r);
      const who = lead ? `${lead.names.slice(0, 2).join(', ')}${lead.names.length > 2 ? ' and others' : ''} (${lead.par})` : null;
      if (who) statusText = final ? `Won by ${who}` : `${label} · ${lead.names.length > 1 ? 'Leaders' : 'Leader'}: ${who}`;
    }
    out.push(eventOf({
      id: `golf-${ev.id}-r${r}`, sport: 'golf', league, title: ev.name, detail: label,
      start: tee || dateOnly(day0, r - 1), timeTbc: !tee,
      state, statusText, venue: ev.courses?.[0]?.name || null, links: linksOf(ev), chans: channels(comp),
    }, cfg));
  }
  return out.filter(Boolean);
}

// Earliest tee time per round from ESPN's leaderboard feed: every player's next tee time sits in status.teeTime.
export function teeTimesFrom(lb) {
  const out = new Map();
  for (const c of lb?.events?.[0]?.competitions?.[0]?.competitors || []) {
    const r = c.status?.period, t = c.status?.teeTime ? new Date(c.status.teeTime) : null;
    if (!r || !t || Number.isNaN(t.getTime())) continue;
    if (!out.has(r) || t < out.get(r)) out.set(r, t);
  }
  return out;
}

export async function collect(l, { get, base, months, now, cfg, add }) {
  const tour = l.path.split('/')[1];
  for (const m of months) {
    const j = await get(`${base}/${l.path}/scoreboard?dates=${m}&limit=500`);
    for (const ev of j?.events || []) {
      if (l.skip && new RegExp(l.skip, 'i').test(ev.name)) continue;
      const live = ev.status?.type?.state === 'in' || (ev.status?.type?.state === 'pre' && new Date(ev.date) - now < 3 * 864e5 && new Date(ev.date) > now - 864e5);
      const teeTimes = live ? teeTimesFrom(await get(`${LEADERBOARD}?league=${tour}&event=${ev.id}`)) : new Map();
      for (const e of golfRounds(ev, { league: l.league, teeTimes }, cfg)) add(e);
    }
  }
}
