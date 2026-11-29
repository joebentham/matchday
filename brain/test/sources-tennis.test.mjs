// Tennis (sources/tennis.mjs): Slam days and late-round matches, the `include` list, tennis where-to-watch rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, tennisEvents } from '../sources/tennis.mjs';
import { cfg, fixture, makeCtx, keys } from './sources-ctx.mjs';

const atp = cfg.candidateLeagues.find(l => l.path === 'tennis/atp');
const usOpen = () => fixture('tennis-atp-202609.json').events.find(e => e.major);

test('a Slam: one entry per early-round day, then one per singles match from the quarterfinals', () => {
  const out = tennisEvents(usOpen(), { include: atp.include }, cfg);
  const days = out.filter(e => e.title === 'US Open');
  const matches = out.filter(e => e.title !== 'US Open');
  assert.equal(days.length, 2);
  assert.match(days[0].id, /^tennis-189-2026-202608(30|31)$/);
  assert.notEqual(days[0].id, days[1].id);
  assert.equal(days[0].detail, "Men's round 1");
  assert.deepEqual(matches.map(e => e.detail).sort(), [
    "Men's final", "Men's quarterfinal", "Men's quarterfinal", "Men's quarterfinal", "Men's quarterfinal",
    "Men's semifinal", "Men's semifinal", "Women's final"]);
  assert.ok(!out.some(e => /qualifying|doubles/i.test(e.detail)));
  const final = matches.find(e => e.detail === "Men's final");
  assert.equal(final.title, 'Alexander Zverev v Ben Shelton');
  assert.equal(final.statusText, '(1) Alexander Zverev (GER) bt (8) Ben Shelton (USA) 6-3 7-6 (7-2) 5-7 6-2');
  for (const e of out) {
    assert.equal(e.sport, 'tennis');
    assert.equal(e.league, 'US Open');
    assert.equal(e.feed, null);
  }
  // Matches listed on ESPN or ABC map to Hulu Live; ESPN's own streaming tier is listed as "ESPN Unlmtd".
  assert.deepEqual(keys(final), ['hulu']);
  const day1 = days.find(e => e.watch.channels.join() === 'ESPN Unlmtd');
  assert.deepEqual(day1.watch.options.map(o => [o.key, o.owned]), [['espnunlimited', null]]);
  // With nothing listed, the US Open rule applies.
  const bare = usOpen();
  for (const g of bare.groupings) for (const c of g.competitions) { c.broadcasts = []; c.geoBroadcasts = []; }
  const fb = tennisEvents(bare, {}, cfg)[0];
  assert.deepEqual(keys(fb), ['hulu']);
  assert.equal(fb.watch.note, 'ESPN (on Hulu Live)');
});

test('the same Slam from the ATP and WTA feeds gives the same ids', () => {
  const a = tennisEvents(usOpen(), {}, cfg).map(e => e.id);
  const b = tennisEvents(usOpen(), { include: 'nothing' }, cfg).map(e => e.id);
  assert.deepEqual(a, b);
});

test('a tour event on the include list: quarterfinals on only, on Tennis Channel', () => {
  const paris = fixture('tennis-atp-202611.json').events[0];
  const out = tennisEvents(paris, { include: atp.include }, cfg);
  assert.deepEqual(out.map(e => e.detail).sort(), ["Men's final", "Men's quarterfinal", "Men's quarterfinal",
    "Men's quarterfinal", "Men's quarterfinal", "Men's semifinal", "Men's semifinal"]);
  assert.deepEqual(out[0].watch.options.map(o => [o.key, o.owned]), [['tennischannel', null]]);
});

test('tournaments that are neither Slams nor on the include list are skipped', () => {
  const chengdu = fixture('tennis-atp-202609.json').events.find(e => e.name === 'Chengdu Open');
  assert.deepEqual(tennisEvents(chengdu, { include: atp.include }, cfg), []);
});

test('collect keeps what falls in the window; a failed fetch adds nothing', async () => {
  const { ctx, out } = makeCtx({ now: new Date('2026-09-09T12:00:00Z'), routes: [['tennis/atp/scoreboard?dates=202609', 'tennis-atp-202609.json']] });
  await collect(atp, ctx);
  assert.ok(out.length > 0);
  assert.ok(out.every(e => e.start >= '2026-09-08'));
  const failed = makeCtx({ now: new Date('2026-09-09T12:00:00Z') });
  await collect(atp, failed.ctx);
  assert.equal(failed.out.length, 0);
});
