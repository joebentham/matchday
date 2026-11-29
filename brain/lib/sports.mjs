// Per-sport facts. `hours` is how long an event usually runs: used for the calendar entry length and for how long a
// started game still counts as a team's "next" game. The clients keep their own copies of the emoji and lengths
// (index.html EMOJI/LEN, widget/matchday-widget.js, island main.swift, brain/send-brief.mjs, brain/brief-card.mjs);
// this table is the reference when a sport is added.
//   golf: one board entry per round day; f1: one per session (qualifying, sprint, race); tennis: a match, or a day of
//   play at a Slam; mma: a card from the main card on; chess: one round of a classical event.
export const SPORTS = {
  soccer: { emoji: '⚽️', label: 'Football', hours: 2 },
  football: { emoji: '🏈', label: 'American football', hours: 3.5 },
  baseball: { emoji: '⚾️', label: 'Baseball', hours: 3.5 },
  basketball: { emoji: '🏀', label: 'Basketball', hours: 2.5 },
  hockey: { emoji: '🏒', label: 'Hockey', hours: 2.5 },
  cricket: { emoji: '🏏', label: 'Cricket', hours: 8 },
  rugby: { emoji: '🏉', label: 'Rugby', hours: 2 },
  darts: { emoji: '🎯', label: 'Darts', hours: 4 },
  f1: { emoji: '🏎️', label: 'Formula 1', hours: 2 },
  golf: { emoji: '⛳️', label: 'Golf', hours: 10 },
  tennis: { emoji: '🎾', label: 'Tennis', hours: 3 },
  mma: { emoji: '🥋', label: 'MMA', hours: 3 },
  chess: { emoji: '♟️', label: 'Chess', hours: 6 },
};
export const HOURS = Object.fromEntries(Object.entries(SPORTS).map(([k, v]) => [k, v.hours]));
export const hoursFor = (sport, fallback) => HOURS[sport] || fallback;
