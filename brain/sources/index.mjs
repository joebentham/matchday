// Source registry. A source module exports `kind` and `async collect(entry, ctx)`; see brain/README.md.
// teamSources handle config.json tier1/tier2 entries by their `kind`;
// leagueSources handle candidateLeagues entries by their `kind` (default "scoreboard").
import * as soccerTeam from './soccer-team.mjs';
import * as teamSchedule from './team-schedule.mjs';
import * as cricket from './cricket.mjs';
import * as rugby from './rugby.mjs';
import * as manual from './manual.mjs';
import * as scoreboard from './scoreboard.mjs';

const byKind = (...mods) => Object.fromEntries(mods.map(m => [m.kind, m]));
export const teamSources = byKind(soccerTeam, teamSchedule, cricket, rugby, manual);
export const leagueSources = byKind(scoreboard);
