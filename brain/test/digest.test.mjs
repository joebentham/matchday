import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digestOf, digestText } from '../lib/digest.mjs';

const ev = (over = {}) => ({
  id: 'soccer-1', sport: 'soccer', league: 'Premier League', title: 'Brentford at Manchester United', detail: null,
  start: '2026-11-28T15:00:00.000Z', state: 'pre', statusText: '',
  watch: { source: 'listing', note: null, options: [{ key: 'peacock', owned: true }, { key: 'fubo', owned: false }, { key: 'willow', owned: null }] },
  ...over,
});

test('the editor sees New York time, owned services first, and nothing it does not need', () => {
  const d = digestOf(ev());
  assert.deepEqual(d, { id: 'soccer-1', sport: 'soccer', league: 'Premier League', title: 'Brentford at Manchester United',
    ny: 'Sat, Nov 28, 10:00 AM', watch: 'peacock, fubo (not owned), willow?' });
});

test('TBC times, live state, fallback rules and notes are spelled out', () => {
  const d = digestOf(ev({ start: '2026-12-20T05:00:00.000Z', timeTbc: true, state: 'in', statusText: '2nd Half',
    watch: { source: 'league-default', note: 'Selected games only', options: [] } }));
  assert.equal(d.ny, 'Sun, Dec 20, time TBC');
  assert.equal(d.state, 'in');
  assert.equal(d.statusText, '2nd Half');
  assert.equal(d.watch, 'unknown');
  assert.equal(d.watchFrom, 'league-default');
  assert.equal(d.watchNote, 'Selected games only');
});

test('the file is valid JSON with one event per line', () => {
  const text = digestText([ev(), ev({ id: 'soccer-2' })]);
  assert.equal(JSON.parse(text).length, 2);
  assert.equal(text.trim().split('\n').length, 4);
  assert.deepEqual(JSON.parse(digestText([])), []);
});
