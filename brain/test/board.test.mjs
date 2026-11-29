import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBoard } from '../lib/board.mjs';
import { boardEvent } from './helpers.mjs';

const listed = { channels: ['NBC'], source: 'listing', note: null, options: [{ key: 'peacock', name: 'Peacock', owned: true }] };

test('the same game from two feeds appears once, the highest tier winning either way round', () => {
  for (const order of [[2, 1], [1, 2], ['candidate', 1], [1, 'candidate'], ['candidate', 2]]) {
    const b = createBoard(() => true);
    for (const tier of order) b.add(boardEvent({ id: 'x', tier }));
    assert.equal(b.events.size, 1);
    assert.equal(b.events.get('x').tier, order.includes(1) ? 1 : 2, String(order));
  }
});

test('the winner keeps the loser\'s broadcast info when it has none', () => {
  const b = createBoard(() => true);
  b.add(boardEvent({ id: 'x', tier: 1, team: 'Arsenal' }));
  b.add(boardEvent({ id: 'x', tier: 'candidate', watch: listed }));
  const e = b.events.get('x');
  assert.equal(e.tier, 1);
  assert.equal(e.team, 'Arsenal');
  assert.deepEqual(e.watch, listed);
});

test('the winner\'s own broadcast info is not replaced', () => {
  const own = { ...listed, channels: ['ESPN+'], options: [{ key: 'espn', name: 'ESPN+', owned: true }] };
  const b = createBoard(() => true);
  b.add(boardEvent({ id: 'x', tier: 'candidate', watch: listed }));
  b.add(boardEvent({ id: 'x', tier: 1, watch: own }));
  assert.deepEqual(b.events.get('x').watch, own);
});

test('equal tiers: the first copy stays', () => {
  const b = createBoard(() => true);
  b.add(boardEvent({ id: 'x', tier: 2, title: 'first' }));
  b.add(boardEvent({ id: 'x', tier: 2, title: 'second' }));
  assert.equal(b.events.get('x').title, 'first');
});

test('events outside the window and nulls are ignored; keepTeam collects per team', () => {
  const b = createBoard((iso) => iso < '2026-12-01');
  b.add(null);
  b.add(boardEvent({ id: 'late', start: '2026-12-05T00:00:00.000Z' }));
  assert.equal(b.events.size, 0);
  const team = { name: 'Arsenal' };
  b.keepTeam(team, boardEvent({ id: 'a' }));
  b.keepTeam(team, null);
  b.keepTeam(team, boardEvent({ id: 'b', start: '2027-01-01T00:00:00.000Z' }));
  assert.deepEqual(b.teamEvents.get(team).map(e => e.id), ['a', 'b'], 'any date, for next-game');
});
