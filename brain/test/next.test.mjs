import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextByTeam } from '../lib/next.mjs';
import { cfg as base, boardEvent } from './helpers.mjs';

const now = new Date('2026-11-29T03:00:00Z');
const arsenal = { name: 'Arsenal', kind: 'soccerTeam', teamId: '359' };
const mets = { name: 'New York Mets', short: 'Mets', kind: 'teamSchedule', path: 'baseball/mlb', teamId: '21', league: 'MLB' };
const jets = { name: 'New York Jets', short: 'Jets', kind: 'teamSchedule', path: 'football/nfl', teamId: '20', league: 'NFL', offseason: 'Season over' };

function run(team, events) {
  const cfg = { ...base, tier1: [team] };
  const teamEvents = new Map([[team, events]]);
  return nextByTeam(cfg, { teamEvents, events: new Map(events.map(e => [e.id, e])) }, now)[0];
}

test('the next game, home or away, earliest first', () => {
  const n = run(arsenal, [
    boardEvent({ id: 'b', start: '2026-12-02T20:15:00.000Z', home: 'Brentford', away: 'Arsenal', awayAbbr: 'ARS', homeAbbr: 'BRE' }),
    boardEvent({ id: 'a', start: '2026-11-29T16:30:00.000Z', home: 'Arsenal', away: 'Manchester City', homeAbbr: 'ARS', awayAbbr: 'MNC' }),
    boardEvent({ id: 'a', start: '2026-11-29T16:30:00.000Z', home: 'Arsenal', away: 'Manchester City' }), // same game from another feed
  ]);
  assert.equal(n.id, 'a');
  assert.equal(n.text, 'Arsenal: v Manchester City');
  assert.equal(n.homeAway, 'home');
  assert.equal(n.opponentAbbr, 'MNC');
  assert.equal(n.offseason, false);
  assert.equal(run(arsenal, [boardEvent({ id: 'b', start: '2026-12-02T20:15:00.000Z', home: 'Brentford', away: 'Arsenal' })]).text, 'Arsenal: at Brentford');
});

test('finished games never count; a game that started within the sport\'s length still does', () => {
  const started = (h, state = 'pre') => boardEvent({ id: `s${h}`, state, start: new Date(now - h * 36e5).toISOString(), home: 'Arsenal', away: 'Spurs' });
  assert.equal(run(arsenal, [started(1)]).id, 's1', 'kicked off an hour ago, feed still says pre');
  assert.equal(run(arsenal, [started(2.5)]).offseason, true, 'soccer counts for 2 hours');
  assert.equal(run(arsenal, [started(5, 'in')]).state, 'in', 'still live, however long');
  assert.equal(run(arsenal, [boardEvent({ id: 'p', state: 'post', start: new Date(now - 36e5).toISOString() })]).offseason, true);
});

test('no fixtures: the team\'s own off-season note, or a default', () => {
  assert.deepEqual(run(arsenal, []), { team: 'Arsenal', label: 'Arsenal', sport: 'soccer', offseason: true, note: 'No fixtures listed yet', text: 'Arsenal: No fixtures listed yet' });
  assert.equal(run(jets, []).text, 'Jets: Season over');
});

test('preseason (team schedules): spring training for baseball, preseason otherwise', () => {
  const n = run(mets, [boardEvent({ id: 'm', sport: 'baseball', preseason: true, start: '2027-02-19T18:10:00.000Z', home: 'New York Mets', away: 'Houston Astros' })]);
  assert.equal(n.offseason, true);
  assert.equal(n.phase, 'Spring training');
  assert.equal(n.text, 'Mets: spring training from 19 Feb');
  const j = run(jets, [boardEvent({ id: 'j', sport: 'football', preseason: true, start: '2027-08-10T23:00:00.000Z', home: 'New York Jets', away: 'Giants' })]);
  assert.equal(j.text, 'Jets: preseason from 10 Aug');
});

test('more than 30 days away is the off-season, with the date it ends', () => {
  const n = run(jets, [boardEvent({ id: 'j', sport: 'football', start: '2027-01-15T18:00:00.000Z', home: 'Giants', away: 'New York Jets' })]);
  assert.equal(n.phase, 'Off-season');
  assert.equal(n.text, 'Jets: back 15 Jan');
  assert.equal(n.offseason, true);
  assert.equal(run(jets, [boardEvent({ id: 'k', sport: 'football', start: '2026-12-20T18:00:00.000Z', home: 'Giants', away: 'New York Jets' })]).offseason, false);
});

test('the board copy supplies watch info and time-TBC', () => {
  const cfg = { ...base, tier1: [arsenal] };
  const raw = boardEvent({ id: 'a', home: 'Arsenal', away: 'Chelsea' });
  const boardCopy = { ...raw, timeTbc: true, watch: { channels: ['NBC'], source: 'listing', note: null, options: [{ key: 'peacock' }] } };
  const n = nextByTeam(cfg, { teamEvents: new Map([[arsenal, [raw]]]), events: new Map([['a', boardCopy]]) }, now)[0];
  assert.equal(n.timeTbc, true);
  assert.deepEqual(n.watch.options, [{ key: 'peacock' }]);
});
