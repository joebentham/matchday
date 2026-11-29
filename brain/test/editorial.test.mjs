import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanManual, cleanPicks, addManual, applyPicks } from '../lib/editorial.mjs';
import { createBoard } from '../lib/board.mjs';
import { cfg, boardEvent } from './helpers.mjs';

const manualEvent = (over = {}) => ({ id: 'manual-chess-g5', sport: 'chess', league: 'FIDE World Championship', title: 'Game 5',
  start: '2026-11-29T14:00:00Z', tier: 'wildcard', why: 'Game 5.', watchKeys: ['youtube'], ...over });

test('cleanManual: a file that is not an array is ignored with a problem, not a crash', () => {
  for (const raw of [{ events: [] }, 'oops', 7]) {
    const problems = [];
    assert.deepEqual(cleanManual(raw, problems), []);
    assert.deepEqual(problems, ['data/manual.json: not a JSON array; ignored']);
  }
  assert.deepEqual(cleanManual(null, []), [], 'missing file');
});

test('cleanManual: null, non-object and incomplete entries are skipped, the rest kept', () => {
  const problems = [];
  const out = cleanManual([null, 'x', [], manualEvent(), { title: 'no id', start: '2026-11-29T14:00:00Z' },
    manualEvent({ id: 'manual-b', title: '' }), manualEvent({ id: 'manual-c', start: 'next Tuesday' }), manualEvent({ id: 'manual-d', start: undefined })], problems);
  assert.deepEqual(out.map(e => e.id), ['manual-chess-g5']);
  assert.equal(problems.length, 7);
  assert.match(problems[0], /^data\/manual\.json\[0\]: not an object/);
  assert.match(problems[6], /manual-d.*start null is not a date/);
});

test('cleanManual: start is normalised to ISO 8601 UTC, so sorting by string is chronological', () => {
  const out = cleanManual([
    manualEvent({ id: 'manual-a', start: '2026-11-29T10:00:00-05:00' }), // 15:00Z
    manualEvent({ id: 'manual-b', start: '2026-11-29T14:30:00Z' }),
    manualEvent({ id: 'manual-c', start: '2026-11-29T14:00Z' }),
  ], []);
  assert.deepEqual(out.map(e => e.start), ['2026-11-29T15:00:00.000Z', '2026-11-29T14:30:00.000Z', '2026-11-29T14:00:00.000Z']);
  assert.deepEqual(out.sort((a, b) => a.start.localeCompare(b.start)).map(e => e.id), ['manual-c', 'manual-b', 'manual-a']);
});

test('addManual: fills defaults and works out where to watch from watchKeys', () => {
  const board = createBoard(() => true);
  addManual(cfg, board, cleanManual([manualEvent(), manualEvent({ id: 'manual-x', watchKeys: undefined, league: 'Somewhere' })], []));
  const e = board.events.get('manual-chess-g5');
  assert.equal(e.state, 'pre');
  assert.equal(e.score, null);
  assert.equal(e.hideScore, false);
  assert.equal(e.why, 'Game 5.');
  assert.deepEqual(e.watch.options.map(o => o.key), ['youtube']);
  assert.equal(e.watch.source, 'editor');
  assert.equal(board.events.get('manual-x').watch.source, 'unknown');
});

test('cleanPicks: keeps why and valid tiers, drops the rest with a problem', () => {
  const problems = [];
  const out = cleanPicks({ 'soccer-1': { why: 'Big game.' }, 'soccer-2': { tier: 'marquee', why: 'Derby.' },
    'soccer-3': { tier: 'Marquee', why: 'Typo.' }, 'soccer-4': null, 'soccer-5': { why: 5 } }, problems);
  assert.deepEqual(out, { 'soccer-1': { why: 'Big game.' }, 'soccer-2': { tier: 'marquee', why: 'Derby.' }, 'soccer-3': { why: 'Typo.' }, 'soccer-5': {} });
  assert.equal(problems.length, 2);
  const more = [];
  assert.deepEqual(cleanPicks([], more), {});
  assert.deepEqual(more, ['data/picks.json: not a JSON object; ignored']);
  assert.deepEqual(cleanPicks(null, []), {});
});

test('applyPicks: why on anything; a tier promotes a candidate but never demotes a team game', () => {
  const all = [boardEvent({ id: 'c' }), boardEvent({ id: 't2', tier: 2 }), boardEvent({ id: 't1', tier: 1 }), boardEvent({ id: 'none' })];
  applyPicks(all, { c: { tier: 'wildcard', why: 'Niche.' }, t2: { tier: 'marquee', why: 'Big.' }, t1: { why: 'Ours.' } });
  assert.deepEqual(all.map(e => [e.id, e.tier, e.pick, e.why]), [
    ['c', 'wildcard', 'wildcard', 'Niche.'], ['t2', 2, 'marquee', 'Big.'], ['t1', 1, undefined, 'Ours.'], ['none', 'candidate', undefined, undefined]]);
});
