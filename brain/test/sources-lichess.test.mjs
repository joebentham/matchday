// Chess (sources/lichess.mjs): elite broadcasts from Lichess, one entry per round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, chessRounds, LICHESS, SIDE_EVENT } from '../sources/lichess.mjs';
import { cfg, fixture, makeCtx, byId, keys } from './sources-ctx.mjs';

const now = new Date('2026-11-28T20:00:00Z');
const entry = cfg.candidateLeagues.find(l => l.kind === 'lichess');
const ROUTES = [[`${LICHESS}/top`, 'lichess-top.json'], [`${LICHESS}/qfkdt8mn`, 'lichess-wcc.json'], [`${LICHESS}/wCiCBmw1`, 'lichess-lcc.json']];

test('a world championship match: titled with the players, one entry per game, free on Lichess', () => {
  const out = chessRounds(fixture('lichess-wcc.json'), { now }, cfg);
  const g5 = out.find(e => e.detail === 'Game 5');
  assert.equal(g5.id, 'chess-ueVpeXxW');
  assert.equal(g5.title, 'Gukesh Dommaraju v Javokhir Sindarov');
  assert.equal(g5.league, 'FIDE World Chess Championship 2026');
  assert.equal(g5.start, '2026-11-29T14:00:00.000Z');
  assert.equal(g5.state, 'pre');
  assert.equal(g5.links.gamecast, 'https://lichess.org/broadcast/fide-world-chess-championship-2026/game-5/ueVpeXxW');
  assert.equal(g5.feed, null);
  assert.deepEqual(g5.watch.options.map(o => [o.key, o.owned, o.free]), [['lichess', true, true]]);
  assert.equal(g5.watch.source, 'listing');
  assert.equal(out.find(e => e.detail === 'Game 4').state, 'post');
});

test('collect reads only top-tier tournaments and keeps rounds in the window', async () => {
  const { ctx, out, calls } = makeCtx({ now, routes: ROUTES });
  await collect(entry, ctx);
  assert.ok(!calls.some(u => u.endsWith('/dWMJHLju')), 'the tier-4 event is not read');
  const ids = byId(out);
  assert.ok(ids['chess-ueVpeXxW']);
  assert.ok(!ids['chess-MDkKXuQD'], 'Game 14 (11 Dec) is outside the window');
  assert.equal(out.filter(e => e.title === 'London Chess Classic 2026: Masters').length, 2);
  assert.ok(out.every(e => e.sport === 'chess' && keys(e)[0] === 'lichess'));
});

test('one tournament failing still leaves the others; the list failing adds nothing', async () => {
  const one = makeCtx({ now, routes: ROUTES.filter(([u]) => !u.endsWith('qfkdt8mn')) });
  await collect(entry, one.ctx);
  assert.ok(one.out.length > 0 && one.out.every(e => e.title.startsWith('London')));
  const none = makeCtx({ now });
  await collect(entry, none.ctx);
  assert.equal(none.out.length, 0);
});

test('junior and other side events in the top tier are skipped', async () => {
  const top = fixture('lichess-top.json');
  const lcc = [...top.active, ...top.upcoming].find(b => b.tour.id === 'wCiCBmw1');
  lcc.tour.name = 'London Chess Classic 2026: CSC Junior Grand Prix Under 18';
  const { ctx, calls } = makeCtx({ now, routes: [[`${LICHESS}/top`, top], ...ROUTES.slice(1)] });
  await collect(entry, ctx);
  assert.ok(!calls.some(u => u.endsWith('/wCiCBmw1')), 'the junior section is not read');
  assert.ok(calls.some(u => u.endsWith('/qfkdt8mn')), 'the world championship still is');
  for (const name of ['FIDE World Chess Championship 2026', 'London Chess Classic 2026: Masters', 'Tata Steel Masters 2027', 'Norway Chess 2027'])
    assert.equal(SIDE_EVENT.test(name), false, name);
  for (const name of ['World Junior Championship 2026', 'European Youth Championships', 'Girls U-18', 'Under 16 Section', 'World Seniors 2026'])
    assert.equal(SIDE_EVENT.test(name), true, name);
});
