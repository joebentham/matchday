// Formula 1 (sources/f1.mjs): ESPN sessions and results, clean names from jolpica, jolpica as the fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, f1FromEspn, f1FromJolpica } from '../sources/f1.mjs';
import { cfg, fixture, makeCtx, byId, keys } from './sources-ctx.mjs';

const now = new Date('2026-11-28T20:00:00Z');
const entry = cfg.candidateLeagues.find(l => l.kind === 'f1');
const ESPN = [['racing/f1/scoreboard?dates=202611', 'f1-espn-202611.json'], ['racing/f1/scoreboard?dates=202612', 'f1-espn-202612.json']];
const JOLPICA = [['api.jolpi.ca/ergast/f1/2026/races.json', 'f1-jolpica-2026.json']];

test('one entry per qualifying, sprint and race session; practice is skipped', () => {
  const ev = fixture('f1-espn-202611.json').events[0];
  const out = f1FromEspn(ev, { league: 'Formula 1', names: new Map([['20261129', 'Qatar Grand Prix']]) }, cfg);
  assert.deepEqual(out.map(e => e.id), ['f1-20261129-qual', 'f1-20261129-race']);
  const [q, r] = out;
  assert.equal(q.title, 'Qatar Grand Prix');
  assert.equal(q.detail, 'Qualifying');
  assert.equal(q.state, 'post');
  assert.equal(q.statusText, 'Qualifying: George Russell on pole');
  assert.equal(r.state, 'pre');
  assert.equal(r.start, '2026-11-29T16:00:00.000Z');
  assert.equal(r.venue, 'Lusail International Circuit');
  for (const e of out) {
    assert.equal(e.sport, 'f1');
    assert.equal(e.feed, null);
    assert.equal(e.home, null);
    assert.equal(e.score, null);
    assert.deepEqual(keys(e), ['appletv']);
    assert.equal(e.watch.source, 'listing');
  }
});

test('collect: without jolpicaNames only ESPN is asked, and its names stand', async () => {
  const { ctx, out, calls } = makeCtx({ now, routes: [...ESPN, ...JOLPICA] });
  await collect({ ...entry, jolpicaNames: false }, ctx);
  assert.ok(!calls.some(u => u.includes('jolpi.ca')), 'jolpica is not asked while ESPN works');
  const ids = byId(out);
  assert.equal(ids['f1-20261129-race'].title, 'Qatar Airways Qatar Grand Prix');
  assert.ok(ids['f1-20261206-qual']);
  assert.ok(!ids['f1-20261206-race']); // 6 Dec 13:00 is past the window's end
});

test('collect: with jolpicaNames, ESPN sessions get jolpica race names; a jolpica failure keeps ESPN names', async () => {
  assert.equal(entry.jolpicaNames, true, 'config.json asks jolpica for names (needs the fetcher\'s User-Agent)');
  const withNames = makeCtx({ now, routes: [...ESPN, ...JOLPICA] });
  await collect(entry, withNames.ctx);
  assert.equal(byId(withNames.out)['f1-20261129-race'].title, 'Qatar Grand Prix');
  assert.equal(byId(withNames.out)['f1-20261206-qual'].title, 'Abu Dhabi Grand Prix');
  const failed = makeCtx({ now, routes: ESPN });
  await collect(entry, failed.ctx);
  assert.equal(byId(failed.out)['f1-20261129-race'].title, 'Qatar Airways Qatar Grand Prix');
});

test('collect: when ESPN fails, jolpica supplies the same sessions under the same ids', async () => {
  const { ctx, out } = makeCtx({ now: new Date('2026-11-28T21:00:00Z'), routes: JOLPICA }); // qualifying (18:00) is over
  await collect(entry, ctx);
  const ids = byId(out);
  assert.deepEqual(Object.keys(ids).sort(), ['f1-20261129-qual', 'f1-20261129-race', 'f1-20261206-qual']);
  assert.equal(ids['f1-20261129-qual'].state, 'post');
  assert.equal(ids['f1-20261129-race'].state, 'pre');
  assert.equal(ids['f1-20261129-race'].watch.source, 'league-default');
  assert.deepEqual(keys(ids['f1-20261129-race']), ['appletv']);
});

test('jolpica sprint weekends give sprint qualifying and sprint entries', () => {
  const r = { raceName: 'Miami Grand Prix', date: '2026-05-03', time: '17:00:00Z', Circuit: { circuitName: 'Miami International Autodrome' },
    SprintQualifying: { date: '2026-05-01', time: '20:30:00Z' }, Sprint: { date: '2026-05-02', time: '16:00:00Z' }, Qualifying: { date: '2026-05-02', time: '20:00:00Z' } };
  const out = f1FromJolpica(r, { league: 'Formula 1', now: new Date('2026-04-30T00:00:00Z') }, cfg);
  assert.deepEqual(out.map(e => [e.id, e.detail, e.start]), [
    ['f1-20260503-sq', 'Sprint qualifying', '2026-05-01T20:30:00.000Z'],
    ['f1-20260503-sprint', 'Sprint', '2026-05-02T16:00:00.000Z'],
    ['f1-20260503-qual', 'Qualifying', '2026-05-02T20:00:00.000Z'],
    ['f1-20260503-race', 'Race', '2026-05-03T17:00:00.000Z'],
  ]);
});

test('both feeds failing adds nothing and does not throw', async () => {
  const { ctx, out } = makeCtx({ now });
  await collect(entry, ctx);
  assert.equal(out.length, 0);
});
