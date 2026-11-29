// UFC (sources/mma.mjs): one entry per card, starting with the main card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, mmaCard } from '../sources/mma.mjs';
import { cfg, fixture, makeCtx, keys } from './sources-ctx.mjs';

test('an upcoming card starts with the main card and says when the prelims begin', () => {
  const e = mmaCard(fixture('mma-ufc-202612.json').events[0], { league: 'UFC' }, cfg);
  assert.equal(e.id, 'mma-600062700');
  assert.equal(e.title, 'UFC Fight Night: Adesanya vs Magomedov');
  assert.equal(e.start, '2026-12-05T18:00:00.000Z');
  assert.equal(e.detail, 'Main card; prelims from 10:00 AM ET');
  assert.equal(e.statusText, 'Main event: Israel Adesanya v Shara Magomedov');
  assert.equal(e.venue, 'ANB Arena');
  assert.equal(e.feed, null);
  assert.equal(e.score, null);
  assert.deepEqual(keys(e), ['paramount']);
  assert.equal(e.watch.source, 'listing');
});

test('a finished card names the main event winner (the bout ESPN marks featured)', () => {
  const e = mmaCard(fixture('mma-ufc-202611.json').events[0], { league: 'UFC' }, cfg);
  assert.equal(e.state, 'post');
  assert.equal(e.statusText, 'Main event: Ciryl Gane beat Josh Hokit');
});

test('a card with no bouts listed gives nothing; a failed fetch adds nothing', async () => {
  assert.equal(mmaCard({ id: '1', name: 'UFC 999', competitions: [] }, { league: 'UFC' }, cfg), null);
  const { ctx, out } = makeCtx({ now: new Date('2026-12-01T12:00:00Z') });
  await collect(cfg.candidateLeagues.find(l => l.kind === 'mma'), ctx);
  assert.equal(out.length, 0);
});

test('collect adds the card in the window', async () => {
  const { ctx, out } = makeCtx({ now: new Date('2026-12-01T12:00:00Z'), routes: [['mma/ufc/scoreboard?dates=202612', 'mma-ufc-202612.json']] });
  await collect(cfg.candidateLeagues.find(l => l.kind === 'mma'), ctx);
  assert.deepEqual(out.map(e => e.id), ['mma-600062700']);
});
