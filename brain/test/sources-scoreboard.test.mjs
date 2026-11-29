// League scoreboards (sources/scoreboard.mjs): the football and rugby competitions added as candidates,
// the onlyListed / skipStages filters, and the Tier 1 promotion (and spoiler rule) for your own teams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect } from '../sources/scoreboard.mjs';
import { runBuild } from '../lib/pipeline.mjs';
import { cfg, fixture, makeCtx, byId, keys } from './sources-ctx.mjs';

const now = new Date('2026-11-28T12:00:00Z');
const league = (path) => cfg.candidateLeagues.find(l => l.path === path);

test('Arsenal in the Europa League is promoted to Tier 1 with its score hidden', async () => {
  const { ctx, out } = makeCtx({ now, routes: [['uefa.europa/scoreboard', 'soccer-uel-202611.json']] });
  await collect(league('soccer/uefa.europa'), ctx);
  const ev = out.find(e => e.title === 'Real Sociedad at Arsenal');
  assert.equal(ev.tier, 1);
  assert.equal(ev.team, 'Arsenal');
  assert.equal(ev.hideScore, true);
  assert.deepEqual(keys(ev), ['paramount']);
  const other = out.find(e => e.title === 'Celtic at Torreense');
  assert.equal(other.tier, 'candidate');
  assert.equal(other.hideScore, false);
  assert.equal(other.feed, 'soccer/uefa.europa');
});

test('through the whole build, the Arsenal Europa League game is on the board and never a candidate', async () => {
  const small = { ...cfg, tier1: cfg.tier1.filter(t => t.name === 'Arsenal'), tier2: [], candidateLeagues: [league('soccer/uefa.europa')] };
  const uel = fixture('soccer-uel-202611.json');
  const get = async (url) => url.includes('uefa.europa/scoreboard') ? structuredClone(uel) : null;
  const { today, candidates } = await runBuild({ cfg: small, now, get });
  const ev = today.events.find(e => e.title === 'Real Sociedad at Arsenal');
  assert.equal(ev.tier, 1);
  assert.equal(ev.hideScore, true);
  assert.ok(!candidates.some(e => e.team === 'Arsenal'));
  assert.ok(candidates.some(e => e.title === 'Celtic at Torreense'));
});

test('onlyListed keeps the Championship games Paramount+ shows and drops the rest', async () => {
  const l = league('soccer/eng.2');
  assert.equal(l.onlyListed, true);
  const { ctx, out } = makeCtx({ now: new Date('2026-12-01T12:00:00Z'), routes: [['eng.2/scoreboard', 'soccer-eng2-202612.json']] });
  await collect(l, ctx);
  assert.deepEqual(out.map(e => e.title), ['Southampton at Wolverhampton Wanderers']);
  assert.equal(out[0].watch.source, 'listing');
  assert.deepEqual(keys(out[0]), ['paramount']);
});

test('skipStages keeps MLS playoff games and drops regular-season ones', async () => {
  const { ctx, out } = makeCtx({ now, routes: [['usa.1/scoreboard', 'soccer-mls-202611.json']] });
  await collect(league('soccer/usa.1'), ctx);
  assert.deepEqual(out.map(e => e.title), ['Chicago Fire FC at Charlotte FC']);
  assert.deepEqual(keys(out[0]), ['appletv']);
});

test('filters never drop your own teams\' games', async () => {
  const uel = fixture('soccer-uel-202611.json');
  for (const ev of uel.events) { ev.competitions[0].broadcasts = []; ev.competitions[0].geoBroadcasts = []; ev.season = { slug: 'league-phase' }; }
  const { ctx, out } = makeCtx({ now, routes: [['uefa.europa/scoreboard', uel]] });
  await collect({ path: 'soccer/uefa.europa', league: 'Europa League', onlyListed: true, skipStages: ['league-phase'] }, ctx);
  assert.deepEqual(out.map(e => e.title), ['Real Sociedad at Arsenal']);
});

test('club rugby: Premiership games are candidates, on FloRugby (not owned) by the league rule', async () => {
  const { ctx, out } = makeCtx({ now: new Date('2026-12-02T12:00:00Z'), routes: [['rugby/267979/scoreboard', 'rugby-prem-202612.json']] });
  await collect(league('rugby/267979'), ctx);
  const ev = byId(out)['rugby-' + fixture('rugby-prem-202612.json').events[0].id];
  assert.equal(ev.sport, 'rugby');
  assert.equal(ev.league, 'Premiership Rugby');
  assert.equal(ev.feed, 'rugby/267979');
  assert.equal(ev.watch.source, 'league-default');
  assert.deepEqual(ev.watch.options.map(o => [o.key, o.owned]), [['flo', false]]);
});

test('a failed scoreboard fetch adds nothing and does not throw', async () => {
  const { ctx, out, calls } = makeCtx({ now, routes: [] });
  await collect(league('soccer/eng.fa'), ctx);
  assert.equal(out.length, 0);
  assert.ok(calls.length > 0);
});
