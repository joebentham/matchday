import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchFor } from '../lib/watch.mjs';
import { cfg } from './helpers.mjs';

const keys = (w) => w.options.map(o => o.key);

test('a listed channel maps to its service', () => {
  const w = watchFor(cfg, ['ESPN+'], 'La Liga', 'soccer');
  assert.deepEqual(keys(w), ['espn']);
  assert.equal(w.source, 'listing');
  assert.deepEqual(w.options[0], { key: 'espn', name: 'ESPN+', owned: true, url: 'https://espn.test/' });
});

test('a simulcast channel maps to every service that carries it, standalone apps ahead of Hulu Live', () => {
  assert.deepEqual(keys(watchFor(cfg, ['NBC'], 'Premier League', 'soccer')), ['peacock', 'hulu']);
});

test('channels mapped to the same service are listed once; known-unavailable (null) channels add nothing', () => {
  assert.deepEqual(keys(watchFor(cfg, ['NBC', 'ESPN', 'ESPN Deportes'], 'NFL', 'football')), ['peacock', 'hulu']);
  const w = watchFor(cfg, ['ESPN Deportes'], 'Nowhere League', 'soccer');
  assert.deepEqual(keys(w), []);
  assert.equal(w.source, 'unknown');
});

test('New York blackout: ESPN+ is dropped when a New York regional network carries the game', () => {
  const w = watchFor(cfg, ['MSG', 'ESPN+'], 'NHL', 'hockey');
  assert.deepEqual(keys(w), ['msg']);
  assert.equal(w.note, 'Blacked out here');
  assert.equal(watchFor(cfg, ['ESPN+'], 'NHL', 'hockey').note, null, 'no regional network, no blackout');
});

test('editor watchKeys: used when nothing is listed, unknown keys ignored, source "editor"', () => {
  const w = watchFor(cfg, [], 'FIDE World Championship', 'chess', ['youtube', 'nonsense']);
  assert.deepEqual(keys(w), ['youtube']);
  assert.equal(w.source, 'editor');
  const both = watchFor(cfg, ['ESPN+'], 'X', 'darts', ['youtube']);
  assert.deepEqual(keys(both), ['espn', 'youtube']);
  assert.equal(both.source, 'listing');
  assert.equal(watchFor(cfg, [], 'Premier League', 'soccer', ['youtube']).note, null, 'editor keys replace the league rule');
});

test('league fallback by league name or sport when nothing is listed', () => {
  const pl = watchFor(cfg, [], 'English Premier League', 'soccer');
  assert.deepEqual(keys(pl), ['peacock', 'hulu']);
  assert.equal(pl.source, 'league-default');
  assert.equal(pl.note, 'Peacock or NBC');
  assert.deepEqual(keys(watchFor(cfg, [], 'Australia v England', 'cricket')), ['willow']);
});

test('team rules are tried before league rules, whatever their order in the config', () => {
  const reordered = { ...cfg, leagueFallback: [...cfg.leagueFallback].reverse() };
  for (const c of [cfg, reordered]) {
    assert.deepEqual(keys(watchFor(c, [], 'NBA', 'basketball', null, ['Boston Celtics', 'New York Knicks'])), ['msg']);
    assert.deepEqual(keys(watchFor(c, [], 'NBA', 'basketball', null, ['Boston Celtics', 'Miami Heat'])), ['leaguepass']);
  }
});

test('owned services first, then unknown (owned: null), then not owned', () => {
  const c = { ...cfg, channelToService: { A: 'fubo', B: 'willow', C: 'espn' } };
  assert.deepEqual(keys(watchFor(c, ['A', 'B', 'C'], 'X', 'soccer')), ['espn', 'willow', 'fubo']);
});
