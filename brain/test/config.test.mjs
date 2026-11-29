// Sanity checks on the real config.json, to catch typos before they reach the board: a service key that
// does not exist, a kind with no source, a spoiler rule naming a team that is not Tier 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { teamSources, leagueSources } from '../sources/index.mjs';

const cfg = JSON.parse(readFileSync(new URL('../../config.json', import.meta.url), 'utf8'));
const services = new Set(Object.keys(cfg.services || {}));
const teams = [...cfg.tier1, ...(cfg.tier2 || [])];

test('config.json has the top-level fields the build reads', () => {
  for (const k of ['windowDaysAhead', 'windowDaysBack']) assert.ok(Number.isFinite(cfg[k]) && cfg[k] >= 0, k);
  assert.ok(Array.isArray(cfg.tier1) && cfg.tier1.length, 'tier1');
  assert.ok(Array.isArray(cfg.hideScoresFor), 'hideScoresFor is a list');
  assert.ok(Array.isArray(cfg.leagueFallback), 'leagueFallback is a list');
  assert.equal(typeof cfg.channelToService, 'object');
  assert.ok(services.size, 'services');
});

test('every service has a name and a web address, and says whether it is owned', () => {
  for (const [k, s] of Object.entries(cfg.services)) {
    assert.equal(typeof s.name, 'string', `${k}.name`);
    assert.match(s.url, /^https:\/\//, `${k}.url`);
    assert.ok(s.owned === true || s.owned === false || s.owned === null, `${k}.owned is true, false or null`);
  }
});

test('channelToService only names services that exist (or null for a channel you cannot get)', () => {
  for (const [ch, v] of Object.entries(cfg.channelToService)) {
    if (v === null) continue;
    for (const k of [v].flat()) assert.ok(services.has(k), `channel "${ch}" -> unknown service "${k}"`);
  }
});

test('leagueFallback rules are well formed and only name services that exist', () => {
  for (const r of cfg.leagueFallback) {
    assert.ok(typeof r.match === 'string' && r.match, `rule ${JSON.stringify(r)} needs a match`);
    if (!r.match.startsWith('team:') && !r.match.startsWith('sport:'))
      assert.equal(r.match, r.match.toLowerCase(), `league match "${r.match}" must be lower case (league names are lower-cased before matching)`);
    assert.ok(Array.isArray(r.services) && r.services.length, `rule "${r.match}" needs services`);
    for (const k of r.services) assert.ok(services.has(k), `rule "${r.match}" -> unknown service "${k}"`);
  }
});

test('the New York blackout drops services that exist', () => {
  const bo = cfg.inMarketBlackout;
  if (!bo) return;
  assert.ok(Array.isArray(bo.whenChannels) && Array.isArray(bo.dropServices));
  for (const k of bo.dropServices) assert.ok(services.has(k), `inMarketBlackout drops unknown service "${k}"`);
});

test('every tier entry has a registered kind and the fields that kind needs', () => {
  const need = { soccerTeam: ['teamId'], teamSchedule: ['path', 'teamId', 'league'], cricket: [], rugby: ['leagues'], manual: [] };
  for (const t of teams) {
    assert.ok(typeof t.name === 'string' && t.name, `entry ${JSON.stringify(t)} needs a name`);
    assert.ok(teamSources[t.kind], `${t.name}: kind "${t.kind}" has no source in brain/sources/index.mjs`);
    for (const f of need[t.kind] || []) assert.ok(t[f] != null && t[f] !== '', `${t.name} (${t.kind}) needs "${f}"`);
    if (t.kind === 'teamSchedule') assert.match(t.path, /^[a-z]+\/[a-z0-9._-]+$/, `${t.name}: path like "football/nfl"`);
    if (t.kind === 'cricket') assert.ok(Array.isArray(t.knownSeries ?? []), `${t.name}: knownSeries is a list`);
    if (t.kind === 'rugby') assert.equal(typeof t.leagues, 'object', `${t.name}: leagues maps id -> name`);
  }
});

test('every candidate league has a registered kind', () => {
  for (const l of cfg.candidateLeagues || []) {
    assert.ok(leagueSources[l.kind || 'scoreboard'], `candidate league ${l.league}: kind "${l.kind}" has no source`);
    assert.ok(l.league, `candidate league ${JSON.stringify(l)} needs a league name`);
    if (!l.kind || l.kind === 'scoreboard') assert.match(l.path, /^[a-z]+\/[a-z0-9._-]+$/, `${l.league}: path like "soccer/eng.1"`);
  }
});

test('Tier 1 entries are told apart: the same name in two sports needs a label', () => {
  const seen = new Map();
  for (const t of cfg.tier1) {
    const key = t.label || t.name;
    assert.ok(!seen.has(key), `two Tier 1 entries are both "${key}": give them different labels`);
    seen.set(key, t);
  }
});

test('hideScoresFor names Tier 1 football teams', () => {
  for (const n of cfg.hideScoresFor) {
    const t = cfg.tier1.find(t => t.name === n);
    assert.ok(t, `hideScoresFor "${n}" is not a Tier 1 team, so its scores would not be hidden`);
    assert.equal(t.kind, 'soccerTeam', `hideScoresFor "${n}": scores are only hidden for football teams`);
  }
});
