// Per-sport facts shared by the build. Hours is how long an event usually runs: used for the
// calendar entry length and for how long a started game still counts as a team's "next" game.
export const HOURS = { cricket: 8, football: 3.5, baseball: 3.5, darts: 4, soccer: 2, rugby: 2, basketball: 2.5, hockey: 2.5 };
export const hoursFor = (sport, fallback) => HOURS[sport] || fallback;
