// Golf (sources/golf.mjs): one entry per round, tee times, leaders, and the tour where-to-watch rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, golfRounds, parseTeeTime, teeTimesFrom } from '../sources/golf.mjs';
import { cfg, fixture, makeCtx, byId, keys } from './sources-ctx.mjs';

const entry = (path) => cfg.candidateLeagues.find(l => l.path === path);

test('parseTeeTime reads ESPN\'s "Wed Nov 25 21:15:00 PST 2026" form', () => {
  assert.equal(parseTeeTime('Wed Nov 25 21:15:00 PST 2026').toISOString(), '2026-11-26T05:15:00.000Z');
  assert.equal(parseTeeTime('Thu Jul 16 06:35:00 PDT 2026').toISOString(), '2026-07-16T13:35:00.000Z');
  assert.equal(parseTeeTime('0'), null);
  assert.equal(parseTeeTime('Wed Nov 25 21:15:00 XYZ 2026'), null);
  assert.equal(parseTeeTime(undefined), null);
});

test('an event in progress: finished rounds have leaders, the next round its first tee time', () => {
  const ev = fixture('golf-eur.json').events[0];
  const teeTimes = teeTimesFrom(fixture('golf-leaderboard.json'));
  assert.equal(teeTimes.get(4).toISOString(), '2026-11-28T19:30:00.000Z');
  const out = golfRounds(ev, { league: 'DP World Tour', teeTimes }, cfg);
  assert.deepEqual(out.map(e => e.id), [1, 2, 3, 4].map(r => `golf-401921631-r${r}`));
  const [r1, , r3, r4] = out;
  assert.equal(r1.state, 'post');
  assert.equal(r1.timeTbc, undefined);
  assert.equal(r3.statusText, 'Round 3 · Leader: Nicolai von Dellingshausen (-16)');
  assert.equal(r4.detail, 'Final round');
  assert.equal(r4.state, 'pre');
  assert.equal(r4.start, '2026-11-28T19:30:00.000Z');
  for (const e of out) {
    assert.equal(e.title, 'BMW Australian PGA Championship');
    assert.equal(e.sport, 'golf');
    assert.equal(e.feed, null);
    assert.deepEqual(e.watch.channels, ['Golf Chnl']);
    assert.deepEqual(keys(e), ['hulu']);
  }
});

test('a finished event with a playoff has four rounds and a winner', () => {
  const ev = fixture('golf-pga-202611.json').events[0];
  const out = golfRounds(ev, { league: 'PGA Tour' }, cfg);
  assert.equal(out.length, 4);
  assert.ok(out.every(e => e.state === 'post'));
  assert.equal(out[3].statusText, 'Won by Marco Penge (-16)');
});

test('an event with no field yet: four round days, times to be confirmed', () => {
  const ev = fixture('golf-pga-202612.json').events[0];
  const out = golfRounds(ev, { league: 'PGA Tour' }, cfg);
  assert.deepEqual(out.map(e => [e.start.slice(0, 10), e.timeTbc, e.state]), [
    ['2026-12-03', true, 'pre'], ['2026-12-04', true, 'pre'], ['2026-12-05', true, 'pre'], ['2026-12-06', true, 'pre']]);
  assert.deepEqual(out[0].watch.channels, ['NBC', 'Golf Chnl', 'Peacock']);
  assert.deepEqual(keys(out[0]), ['peacock', 'hulu']);
});

test('with no listing, LPGA events get the LPGA rule, not the PGA Tour one', () => {
  const ev = fixture('golf-pga-202612.json').events[0];
  ev.competitions[0].broadcasts = []; ev.competitions[0].geoBroadcasts = [];
  const [lpga] = golfRounds(ev, { league: 'LPGA Tour' }, cfg);
  assert.equal(lpga.watch.source, 'league-default');
  assert.match(lpga.watch.note, /^Mostly Golf Channel/);
  const [pga] = golfRounds(ev, { league: 'PGA Tour' }, cfg);
  assert.deepEqual(keys(pga), ['espn', 'hulu']);
});

test('collect asks for the leaderboard only for events on or about to start, and survives it failing', async () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const { ctx, out, calls } = makeCtx({ now, routes: [['golf/eur/scoreboard?dates=202611', 'golf-eur.json']] });
  await collect(entry('golf/eur'), ctx);
  assert.equal(calls.filter(u => u.includes('/leaderboard')).length, 1);
  const r4 = byId(out)['golf-401921631-r4'];
  assert.equal(r4.timeTbc, true); // no leaderboard, so no tee time for the round to come
  assert.equal(r4.start, '2026-11-29T17:00:00.000Z'); // midday-ish UTC, so the date is the same across US time zones
});

test('a failed scoreboard adds nothing', async () => {
  const { ctx, out } = makeCtx({ now: new Date('2026-11-28T12:00:00Z') });
  await collect(entry('golf/pga'), ctx);
  assert.equal(out.length, 0);
});
