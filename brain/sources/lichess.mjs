// candidateLeagues kind "lichess": elite over-the-board chess from Lichess's free broadcast API, one board entry per
// round: chess-<Lichess round id>. Only tournaments Lichess rates `minTier` or higher (5, its top tier: world
// championship matches, the Candidates, elite round-robins) are read. Every round is live on Lichess for free, so the
// watch listing is "Lichess", mapped through channelToService like any channel.
//   https://lichess.org/api/broadcast/top        current and upcoming broadcasts, one round each
//   https://lichess.org/api/broadcast/<tour id>  a tournament with all its rounds and start times
import { eventOf } from '../lib/normalize.mjs';
export const kind = 'lichess';

export const LICHESS = 'https://lichess.org/api/broadcast';

// A two-player match ("Gukesh Dommaraju vs Javokhir Sindarov") is titled with the players; anything else with the event.
const playersOf = (tour) => {
  const p = tour?.info?.players;
  if (tour?.info?.format !== 'Match' || !p) return null;
  const two = p.split(/\s+vs?\.?\s+/i);
  return two.length === 2 ? `${two[0].trim()} v ${two[1].trim()}` : null;
};

// One Lichess tournament (the /api/broadcast/<id> response) -> board events, one per round with a start time.
export function chessRounds(t, { now }, cfg) {
  const tour = t?.tour;
  if (!tour?.id) return [];
  const match = playersOf(tour);
  return (t.rounds || []).filter(r => r.id && r.startsAt).map(r => {
    const start = new Date(r.startsAt);
    // A round Lichess has not flagged finished counts as over 8 hours after its start (classical games run 4-7).
    const state = r.finished || now - start > 8 * 36e5 ? 'post' : r.ongoing || start <= now ? 'in' : 'pre';
    return eventOf({
      id: `chess-${r.id}`, sport: 'chess', league: tour.name,
      title: match || tour.name, detail: r.name || null, start, state,
      statusText: state === 'post' ? `${r.name}: finished` : state === 'in' ? `${r.name}: in play` : r.name || '',
      venue: tour.info?.location || null, links: r.url ? { gamecast: r.url, highlights: null } : null, chans: ['Lichess'],
    }, cfg);
  }).filter(Boolean);
}

// Side events Lichess rates in the same tier as the elite event they run alongside (the London Chess Classic's
// junior under-18 section, say). Not what the board is for.
export const SIDE_EVENT = /\b(junior|juniors|youth|under[- ]?\d{1,2}|u-?\d{1,2}|girls|boys|cadet|schools?|amateur|seniors?|open section)\b/i;

export async function collect(l, { get, now, cfg, add }) {
  const minTier = l.minTier ?? 5;
  const top = await get(`${LICHESS}/top`);
  const tours = new Map();
  for (const b of [...(top?.active || []), ...(top?.upcoming || [])]) {
    if (b?.tour?.id && (b.tour.tier ?? 0) >= minTier && !SIDE_EVENT.test(b.tour.name || '')) tours.set(b.tour.id, b.tour);
  }
  for (const id of tours.keys()) for (const e of chessRounds(await get(`${LICHESS}/${id}`), { now }, cfg)) add(e);
}
