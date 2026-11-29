import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, scoreOf, channels } from '../lib/normalize.mjs';
import { cfg, espnEvent } from './helpers.mjs';

const opts = { sport: 'soccer', league: 'Football', tier: 1, team: 'Arsenal' };

test('a fixture: ids, teams, ISO start, no score yet, links from the listing', () => {
  const e = normalize(espnEvent({ date: '2026-11-29T16:30Z' }), opts, cfg);
  assert.equal(e.id, 'soccer-1');
  assert.equal(e.start, '2026-11-29T16:30:00.000Z');
  assert.equal(e.home, 'Arsenal');
  assert.equal(e.awayAbbr, 'MAN');
  assert.equal(e.state, 'pre');
  assert.equal(e.score, null);
  assert.equal(e.venue, 'Emirates Stadium');
  assert.deepEqual(e.links, { gamecast: 'https://espn.test/game/1', highlights: null });
  assert.equal(e.detail, null);
});

test('scores: strings, numbers and { displayValue } objects', () => {
  assert.equal(scoreOf({ score: '2' }), '2');
  assert.equal(scoreOf({ score: 3 }), '3');
  assert.equal(scoreOf({ score: { displayValue: '145/6' } }), '145/6');
  assert.equal(scoreOf({}), null);
  assert.equal(scoreOf(undefined), null);
  const e = normalize(espnEvent({ state: 'post', homeScore: '1', awayScore: { displayValue: '2' } }), opts, cfg);
  assert.deepEqual(e.score, { home: '1', away: '2' });
});

test('hideScore: any football game a hideScoresFor team plays in, whatever tier or route', () => {
  assert.equal(normalize(espnEvent(), opts, cfg).hideScore, true);
  // Arsenal (at home in the default event) reached the board some other way: still hidden.
  assert.equal(normalize(espnEvent(), { ...opts, tier: 2 }, cfg).hideScore, true);
  assert.equal(normalize(espnEvent(), { ...opts, tier: 'candidate', team: null }, cfg).hideScore, true);
  assert.equal(normalize(espnEvent(), { ...opts, team: 'England' }, cfg).hideScore, true);
  assert.equal(normalize(espnEvent(), { ...opts, sport: 'rugby' }, cfg).hideScore, false);
  // Not playing, or a different team with a similar name: shown.
  const other = (name) => { const ev = espnEvent(); ev.competitions[0].competitors[0].team.displayName = name; return ev; };
  assert.equal(normalize(other('Chelsea'), { ...opts, tier: 'candidate', team: null }, cfg).hideScore, false);
  assert.equal(normalize(other('Arsenal Women'), { ...opts, tier: 'candidate', team: null }, cfg).hideScore, false);
});

test('timeTbc: ESPN timeValid false marks a placeholder kick-off time', () => {
  assert.equal(normalize(espnEvent(), opts, cfg).timeTbc, undefined);
  assert.equal(normalize({ ...espnEvent(), timeValid: false }, opts, cfg).timeTbc, true);
  const ev = espnEvent(); ev.competitions[0].timeValid = false;
  assert.equal(normalize(ev, opts, cfg).timeTbc, true);
  assert.equal(normalize({ ...espnEvent(), timeValid: true }, opts, cfg).timeTbc, undefined);
});

test('an unreadable date drops that event instead of throwing', () => {
  assert.equal(normalize({ ...espnEvent(), date: 'not a date' }, opts, cfg), null);
});

test('feed: the given scoreboard path, else the soccer league slug, else null', () => {
  assert.equal(normalize(espnEvent(), { ...opts, feed: 'soccer/eng.1' }, cfg).feed, 'soccer/eng.1');
  assert.equal(normalize(espnEvent({ league: { name: 'Premier League', slug: 'eng.1' } }), opts, cfg).feed, 'soccer/eng.1');
  assert.equal(normalize(espnEvent(), opts, cfg).feed, null);
  assert.equal(normalize(espnEvent({ league: { slug: 'x' } }), { ...opts, sport: 'rugby' }, cfg).feed, null);
});

test('league: the event\'s own league name wins over the source\'s', () => {
  assert.equal(normalize(espnEvent({ league: { name: 'FA Cup', slug: 'eng.fa' } }), opts, cfg).league, 'FA Cup');
  assert.equal(normalize(espnEvent(), opts, cfg).league, 'Football');
});

test('preseason from seasonType or season type 1', () => {
  assert.equal(normalize(espnEvent({ seasonType: 1 }), opts, cfg).preseason, true);
  assert.equal(normalize({ ...espnEvent(), season: { type: 1 } }, opts, cfg).preseason, true);
  assert.equal(normalize(espnEvent({ seasonType: 2 }), opts, cfg).preseason, false);
});

test('missing competitors or competitions do not throw', () => {
  const e = normalize(espnEvent({ competitors: [] }), opts, cfg);
  assert.equal(e.home, undefined);
  assert.equal(e.homeAbbr, null);
  assert.equal(e.title, 'Manchester City at Arsenal');
  assert.equal(normalize(espnEvent({ competitions: [] }), opts, cfg), null);
  assert.equal(normalize({ ...espnEvent(), date: undefined }, opts, cfg), null);
});

test('cricket detail is the first part of the description', () => {
  const e = normalize({ ...espnEvent(), description: '4th T20I, Sydney, November 29, 2026' }, { ...opts, sport: 'cricket' }, cfg);
  assert.equal(e.detail, '4th T20I');
});

test('channels: broadcast names and media short names, once each', () => {
  assert.deepEqual(channels({ broadcasts: [{ names: ['NBC', 'Peacock'] }], geoBroadcasts: [{ media: { shortName: 'NBC' } }] }), ['NBC', 'Peacock']);
  const e = normalize(espnEvent({ broadcasts: ['NBC'] }), opts, cfg);
  assert.deepEqual(e.watch.options.map(o => o.key), ['peacock', 'hulu']);
});
