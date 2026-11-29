// candidateLeagues kind "f1": Formula 1 qualifying, sprint and race sessions, one board entry each (practice is skipped).
// Sessions, results and US listings come from ESPN (`racing/f1`). The free jolpica API (Ergast-compatible) stands in
// for the whole schedule if ESPN's feed fails. With `jolpicaNames: true` it is also asked every build for clean race
// names ("Qatar Grand Prix", not ESPN's "Qatar Airways Qatar Grand Prix"). jolpica's Cloudflare refuses Node's
// default User-Agent ("node"), so this needs lib/fetch.mjs to send its own User-Agent; a refused request counts
// against the whole F1 source.
// Ids are keyed by the race date so both sources give the same id:
// f1-20261206-race, f1-20261206-qual, f1-20261206-sprint, f1-20261206-sq.
import { eventOf, channels, linksOf } from '../lib/normalize.mjs';
import { hoursFor } from '../lib/sports.mjs';
export const kind = 'f1';

export const JOLPICA = 'https://api.jolpi.ca/ergast/f1';
// ESPN session abbreviation -> [id suffix, label]. FP1-3 are left out.
const ESPN_SESSIONS = { Qual: ['qual', 'Qualifying'], SS: ['sq', 'Sprint qualifying'], SR: ['sprint', 'Sprint'], Race: ['race', 'Race'] };
// jolpica session field -> [id suffix, label]
const JOLPICA_SESSIONS = { SprintQualifying: ['sq', 'Sprint qualifying'], SprintShootout: ['sq', 'Sprint qualifying'], Sprint: ['sprint', 'Sprint'], Qualifying: ['qual', 'Qualifying'] };

const ymd = (iso) => String(iso).slice(0, 10).replace(/-/g, '');
const at = (date, time) => `${date}T${time || '00:00:00Z'}`;

// Who won (race, sprint) or took pole (qualifying), from a finished ESPN session.
function resultText(comp, label) {
  const first = (comp.competitors || []).find(c => c.winner) || (comp.competitors || []).find(c => c.order === 1);
  const name = first?.athlete?.displayName;
  if (!name) return label;
  return /qualifying/i.test(label) ? `${label}: ${name} on pole` : `${label}: won by ${name}`;
}

// One ESPN race weekend -> board events. `names` maps race date (YYYYMMDD) -> clean race name from jolpica.
export function f1FromEspn(ev, { league, names = new Map() }, cfg) {
  const race = (ev.competitions || []).find(c => c.type?.abbreviation === 'Race');
  if (!race) return [];
  const key = ymd(race.date);
  const title = names.get(key) || ev.name;
  const venue = ev.circuit?.fullName || null;
  const out = [];
  for (const c of ev.competitions) {
    const s = ESPN_SESSIONS[c.type?.abbreviation];
    if (!s) continue;
    const [suffix, label] = s;
    const st = c.status?.type || {};
    const state = st.state || 'pre';
    out.push(eventOf({
      id: `f1-${key}-${suffix}`, sport: 'f1', league, title, detail: label, start: c.date, state,
      statusText: state === 'post' ? resultText(c, label) : state === 'in' ? `${label}: ${st.shortDetail || 'live'}` : label,
      venue, links: linksOf(ev), chans: channels(c),
    }, cfg));
  }
  return out.filter(Boolean);
}

// One jolpica race -> board events (fallback when ESPN has nothing). No results or listings, so the state
// is only "pre" or, once a session's usual length (lib/sports.mjs) has passed, "post".
export function f1FromJolpica(r, { league, now }, cfg) {
  if (!r?.date) return [];
  const key = ymd(r.date);
  const venue = r.Circuit?.circuitName || null;
  const sessions = Object.entries(JOLPICA_SESSIONS).filter(([f]) => r[f]?.date).map(([f, s]) => [s, r[f]]);
  sessions.push([['race', 'Race'], { date: r.date, time: r.time }]);
  const seen = new Set();
  return sessions.filter(([[suffix]]) => !seen.has(suffix) && seen.add(suffix)).map(([[suffix, label], { date, time }]) => {
    const start = at(date, time);
    const past = now - new Date(start) > hoursFor('f1', 2) * 36e5;
    return eventOf({ id: `f1-${key}-${suffix}`, sport: 'f1', league, title: r.raceName, detail: label, start,
      timeTbc: !time, state: past ? 'post' : 'pre', statusText: label, venue, links: null }, cfg);
  }).filter(Boolean);
}

export async function collect(l, { get, base, months, now, cfg, add }) {
  const league = l.league || 'Formula 1';
  const years = [...new Set(months.map(m => m.slice(0, 4)))];
  const jolpica = async () => (await Promise.all(years.map(y => get(`${JOLPICA}/${y}/races.json?limit=100`))))
    .flatMap(j => j?.MRData?.RaceTable?.Races || []);
  const jol = l.jolpicaNames ? await jolpica() : null;
  const names = new Map((jol || []).map(r => [ymd(r.date), r.raceName]));
  let espnOk = false;
  for (const m of months) {
    const j = await get(`${base}/${l.path || 'racing/f1'}/scoreboard?dates=${m}`);
    if (!j) continue;
    espnOk = true;
    for (const ev of j.events || []) for (const e of f1FromEspn(ev, { league, names }, cfg)) add(e);
  }
  if (!espnOk) for (const r of jol || await jolpica()) for (const e of f1FromJolpica(r, { league, now }, cfg)) add(e);
}
